/**
 * REVI Gateway — Redis Client (v2 — Priority Queue Support)
 *
 * Manages Redis connections and writes audio chunks to priority-tiered streams:
 *   - audio:critical  — panic/abusive keywords detected, repeat callers
 *   - audio:high      — elevated stress indicators
 *   - audio:normal    — default stream
 *
 * AI workers drain critical → high → normal in strict priority order.
 */

'use strict';

const Redis = require('ioredis');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-gateway-redis', pid: process.pid },
  transports: [new transports.Console()],
});

const REDIS_OPTS = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT, 10) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
  retryStrategy: (times) => Math.min(times * 200, 5000),
  enableReadyCheck: true,
  lazyConnect: false,
};

// Priority-tiered streams
const STREAM_CRITICAL = 'audio:critical';
const STREAM_HIGH = 'audio:high';
const STREAM_NORMAL = 'audio:normal';
const PRIORITY_STREAMS = [STREAM_CRITICAL, STREAM_HIGH, STREAM_NORMAL];

const RESULTS_STREAM = process.env.REDIS_RESULTS_STREAM || 'classification_results';
const STREAM_MAXLEN = parseInt(process.env.REDIS_STREAM_MAXLEN, 10) || 50000;

let streamClient = null;
let pubsubClient = null;

// Track per-call priority escalation (set when first high-severity result arrives)
const callPriorities = new Map();

function initRedis() {
  streamClient = new Redis(REDIS_OPTS);
  pubsubClient = new Redis(REDIS_OPTS);

  streamClient.on('connect', () => logger.info('Redis stream client connected'));
  streamClient.on('error', (err) => logger.error('Redis stream error', { error: err.message }));
  pubsubClient.on('connect', () => logger.info('Redis pubsub client connected'));
  pubsubClient.on('error', (err) => logger.error('Redis pubsub error', { error: err.message }));

  return { stream: streamClient, pubsub: pubsubClient };
}

/**
 * Determine which priority stream to write to.
 *
 * @param {string} callId
 * @param {Object} chunk   Parsed audio chunk with optional priority hint
 * @returns {string} Stream name
 */
function resolveStream(callId, chunk) {
  // If a previous classification escalated this call, maintain priority
  const knownPriority = callPriorities.get(callId);
  if (knownPriority === 'critical') return STREAM_CRITICAL;
  if (knownPriority === 'high') return STREAM_HIGH;

  // Check for explicit priority hint from client
  if (chunk.priority === 'critical' || chunk.priority === 'emergency') return STREAM_CRITICAL;
  if (chunk.priority === 'high') return STREAM_HIGH;

  return STREAM_NORMAL;
}

/**
 * Escalate a call's priority (called when AI returns high severity).
 */
function escalateCallPriority(callId, priority) {
  const current = callPriorities.get(callId);
  const rank = { critical: 3, high: 2, normal: 1 };
  if (!current || (rank[priority] || 0) > (rank[current] || 0)) {
    callPriorities.set(callId, priority);
    logger.info('Call priority escalated', { callId, from: current || 'normal', to: priority });
  }
}

/**
 * Write an audio chunk to the appropriate priority stream.
 */
async function writeAudioChunk(chunk) {
  if (!streamClient) throw new Error('Redis not initialized');

  const stream = resolveStream(chunk.callId, chunk);

  const id = await streamClient.xadd(
    stream,
    'MAXLEN', '~', String(STREAM_MAXLEN),
    '*',
    'call_id', chunk.callId,
    'chunk_seq', String(chunk.chunkSeq),
    'audio_data', chunk.audioData,
    'gateway_id', chunk.gatewayId,
    'timestamp', String(chunk.timestamp),
    'priority', stream === STREAM_CRITICAL ? 'critical' : stream === STREAM_HIGH ? 'high' : 'normal'
  );

  logger.debug('Audio chunk written', { callId: chunk.callId, seq: chunk.chunkSeq, stream, streamId: id });
  return id;
}

/**
 * Get lengths of all priority streams (for monitoring/autoscaling).
 */
async function getQueueDepths() {
  if (!streamClient) return {};
  const [critical, high, normal] = await Promise.all([
    streamClient.xlen(STREAM_CRITICAL).catch(() => 0),
    streamClient.xlen(STREAM_HIGH).catch(() => 0),
    streamClient.xlen(STREAM_NORMAL).catch(() => 0),
  ]);
  return { critical, high, normal, total: critical + high + normal };
}

function subscribeResults(onResult) {
  if (!pubsubClient) throw new Error('Redis not initialized');
  const channel = 'revi:results';
  pubsubClient.subscribe(channel, (err) => {
    if (err) {
      logger.error('Failed to subscribe to results channel', { error: err.message });
      return;
    }
    logger.info(`Subscribed to ${channel}`);
  });
  pubsubClient.on('message', (ch, message) => {
    if (ch === channel) {
      try {
        const result = JSON.parse(message);
        // Auto-escalate future chunks for this call based on result
        if (result.severity >= 7) {
          escalateCallPriority(result.call_id, 'critical');
        } else if (result.severity >= 4) {
          escalateCallPriority(result.call_id, 'high');
        }
        onResult(result);
      } catch (e) {
        logger.error('Failed to parse result message', { error: e.message });
      }
    }
  });
}

async function isHealthy() {
  try {
    if (!streamClient) return false;
    return (await streamClient.ping()) === 'PONG';
  } catch { return false; }
}

async function closeRedis() {
  if (streamClient) await streamClient.quit().catch(() => {});
  if (pubsubClient) await pubsubClient.quit().catch(() => {});
  logger.info('Redis connections closed');
}

function cleanupCallPriority(callId) {
  callPriorities.delete(callId);
}

module.exports = {
  initRedis, writeAudioChunk, subscribeResults, isHealthy, closeRedis,
  getQueueDepths, escalateCallPriority, cleanupCallPriority,
  STREAM_CRITICAL, STREAM_HIGH, STREAM_NORMAL, PRIORITY_STREAMS, RESULTS_STREAM,
};
