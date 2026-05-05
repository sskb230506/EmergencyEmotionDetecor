/**
 * REVI API — Result Consumer Service
 *
 * Continuously reads classification results from the Redis
 * "classification_results" stream and processes them:
 *   1. Updates the Call document in MongoDB
 *   2. Logs the classification to ClassificationLog
 *   3. Triggers the routing engine if severity threshold met
 *   4. Publishes real-time events via Redis Pub/Sub
 */

'use strict';

const Redis = require('ioredis');
const config = require('../config');
const Call = require('../models/Call');
const ClassificationLog = require('../models/ClassificationLog');
const { evaluateRouting } = require('./routingEngine');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: config.logLevel,
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-result-consumer' },
  transports: [new transports.Console()],
});

let redisStream = null;
let redisPub = null;
let isRunning = false;

const RESULTS_STREAM = config.redis.resultsStream;
const CONSUMER_GROUP = 'api_consumers';
const CONSUMER_NAME = `api-${process.pid}`;

/**
 * Initialize Redis clients and create consumer group.
 */
async function initConsumer() {
  const redisOpts = {
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    maxRetriesPerRequest: null,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  };

  redisStream = new Redis(redisOpts);
  redisPub = new Redis(redisOpts);

  // Create consumer group (idempotent)
  try {
    await redisStream.xgroup('CREATE', RESULTS_STREAM, CONSUMER_GROUP, '0', 'MKSTREAM');
    logger.info(`Created consumer group "${CONSUMER_GROUP}" on "${RESULTS_STREAM}"`);
  } catch (err) {
    if (!err.message.includes('BUSYGROUP')) {
      logger.error('Failed to create consumer group', { error: err.message });
      throw err;
    }
    // Group already exists — ok
  }

  logger.info('Result consumer initialized');
}

/**
 * Start the continuous consumer loop.
 */
async function startConsuming() {
  isRunning = true;
  logger.info('Starting result consumption loop');

  while (isRunning) {
    try {
      // Read new messages from the stream (blocking, 2s timeout)
      const results = await redisStream.xreadgroup(
        'GROUP', CONSUMER_GROUP, CONSUMER_NAME,
        'COUNT', '10',
        'BLOCK', '2000',
        'STREAMS', RESULTS_STREAM, '>'
      );

      if (!results) continue; // Timeout, no new messages

      for (const [stream, entries] of results) {
        for (const [entryId, fields] of entries) {
          try {
            await processResult(fieldsToObject(fields), entryId);
            // ACK the message
            await redisStream.xack(RESULTS_STREAM, CONSUMER_GROUP, entryId);
          } catch (err) {
            logger.error('Failed to process result', { entryId, error: err.message });
            // Don't ACK — will be retried or claimed by another consumer
          }
        }
      }
    } catch (err) {
      if (isRunning) {
        logger.error('Consumer loop error', { error: err.message });
        await sleep(2000); // Back off on errors
      }
    }
  }

  logger.info('Consumer loop stopped');
}

/**
 * Process a single classification result.
 */
async function processResult(data, entryId) {
  const {
    call_id,
    chunk_seq,
    emotion,
    confidence,
    severity,
    probabilities,
    inference_time_ms,
    model_version,
    worker_id,
  } = data;

  const confidenceNum = parseFloat(confidence) || 0;
  const severityNum = parseFloat(severity) || 0;
  const chunkSeqNum = parseInt(chunk_seq, 10) || 0;

  // 1. Log the classification
  await ClassificationLog.create({
    callId: call_id,
    chunkSeq: chunkSeqNum,
    emotion: emotion || 'unknown',
    confidence: confidenceNum,
    severity: severityNum,
    probabilities: probabilities ? JSON.parse(probabilities) : {},
    inferenceTimeMs: parseFloat(inference_time_ms) || 0,
    modelVersion: model_version || 'v1.0',
    workerId: worker_id || '',
  });

  // 2. Update the Call document
  const call = await Call.findOneAndUpdate(
    { callId: call_id },
    {
      $set: {
        currentEmotion: emotion || 'unknown',
        currentConfidence: confidenceNum,
        currentSeverity: severityNum,
        status: 'analyzing',
      },
      $push: {
        emotionHistory: {
          emotion: emotion || 'unknown',
          confidence: confidenceNum,
          severity: severityNum,
          chunkSeq: chunkSeqNum,
          timestamp: new Date(),
        },
      },
      $inc: { chunksProcessed: 1 },
      $max: { peakSeverity: severityNum },
    },
    { upsert: true, new: true }
  );

  // 3. Compute dominant emotion
  if (call.emotionHistory.length > 0) {
    const emotionCounts = {};
    for (const entry of call.emotionHistory) {
      emotionCounts[entry.emotion] = (emotionCounts[entry.emotion] || 0) + 1;
    }
    const dominant = Object.entries(emotionCounts)
      .sort(([, a], [, b]) => b - a)[0][0];
    call.dominantEmotion = dominant;
    await call.save();
  }

  // 4. Evaluate routing rules
  const routingDecision = await evaluateRouting(call);
  if (routingDecision && !call.routedTo) {
    await Call.findOneAndUpdate(
      { callId: call_id },
      {
        $set: {
          routedTo: routingDecision.routeTo,
          routedAt: new Date(),
          routingReason: routingDecision.reason,
          priority: routingDecision.priority,
          isEscalated: routingDecision.autoEscalate || false,
          status: 'routed',
        },
      }
    );

    logger.info('Call routed', {
      callId: call_id,
      routeTo: routingDecision.routeTo,
      priority: routingDecision.priority,
      reason: routingDecision.reason,
    });
  }

  // 5. Publish real-time event via Pub/Sub
  await redisPub.publish('revi:results', JSON.stringify({
    call_id,
    emotion: emotion || 'unknown',
    confidence: confidenceNum,
    severity: severityNum,
    routed_to: call.routedTo || null,
    priority: call.priority,
    timestamp: Date.now(),
  }));

  logger.debug('Result processed', { callId: call_id, emotion, severity: severityNum });
}

/**
 * Stop the consumer loop gracefully.
 */
async function stopConsuming() {
  isRunning = false;
  if (redisStream) await redisStream.quit().catch(() => {});
  if (redisPub) await redisPub.quit().catch(() => {});
  logger.info('Result consumer stopped');
}

/* --- Helpers --- */

function fieldsToObject(fields) {
  const obj = {};
  for (let i = 0; i < fields.length; i += 2) {
    obj[fields[i]] = fields[i + 1];
  }
  return obj;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { initConsumer, startConsuming, stopConsuming };
