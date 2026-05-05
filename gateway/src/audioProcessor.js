/**
 * REVI Gateway — Audio Processor
 *
 * Validates incoming audio chunks and writes them to Redis Streams.
 * Handles backpressure when Redis is slow or down.
 */

'use strict';

const { writeAudioChunk } = require('./redisClient');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-audio-processor', pid: process.pid },
  transports: [new transports.Console()],
});

const MAX_CHUNK_SIZE = parseInt(process.env.WS_MAX_PAYLOAD, 10) || 131072; // 128KB
const BACKPRESSURE_LIMIT = parseInt(process.env.WS_BACKPRESSURE_THRESHOLD, 10) || 3;
const GATEWAY_ID = `gw-${process.pid}`;

// Per-call backpressure buffers
const backpressureBuffers = new Map();

/**
 * Parse a binary WebSocket frame into header + audio data.
 *
 * Protocol:
 *   Bytes 0-3:   Magic "REVI" (0x52455649)
 *   Bytes 4-7:   Chunk sequence number (uint32 BE)
 *   Bytes 8-15:  Timestamp (uint64 BE, ms since epoch)
 *   Bytes 16-51: Call ID (36-byte UUID string)
 *   Bytes 52+:   Audio data (raw PCM / WebM)
 *
 * @param {Buffer} data  Raw binary frame
 * @returns {Object|null} Parsed chunk or null if invalid
 */
function parseAudioFrame(data) {
  if (!Buffer.isBuffer(data)) {
    // If it's a string, try JSON parse (for browser compatibility)
    try {
      const json = JSON.parse(data.toString());
      return {
        callId: json.callId,
        chunkSeq: json.chunkSeq || 0,
        timestamp: json.timestamp || Date.now(),
        audioData: json.audioData, // Already base64
      };
    } catch {
      return null;
    }
  }

  // Binary protocol
  if (data.length < 52) return null;

  const magic = data.slice(0, 4).toString('ascii');
  if (magic !== 'REVI') {
    // Fallback: treat entire buffer as audio with metadata from connection
    return null;
  }

  const chunkSeq = data.readUInt32BE(4);
  const timestamp = Number(data.readBigUInt64BE(8));
  const callId = data.slice(16, 52).toString('ascii').replace(/\0/g, '');
  const audioData = data.slice(52).toString('base64');

  return { callId, chunkSeq, timestamp, audioData };
}

/**
 * Process an incoming audio chunk.
 *
 * @param {Buffer|string} rawData   Raw WebSocket message
 * @param {string} connectionCallId  Call ID from the WS connection (fallback)
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
async function processAudioChunk(rawData, connectionCallId) {
  // Size validation
  const size = Buffer.isBuffer(rawData) ? rawData.length : Buffer.byteLength(rawData);
  if (size > MAX_CHUNK_SIZE) {
    logger.warn('Chunk exceeds max size', { size, max: MAX_CHUNK_SIZE });
    return { success: false, error: 'CHUNK_TOO_LARGE' };
  }

  if (size < 100) {
    return { success: false, error: 'CHUNK_TOO_SMALL' };
  }

  // Parse frame
  let chunk = parseAudioFrame(rawData);

  if (!chunk && connectionCallId) {
    // Fallback: use connection-level callId, treat raw data as audio
    chunk = {
      callId: connectionCallId,
      chunkSeq: Date.now(),
      timestamp: Date.now(),
      audioData: Buffer.isBuffer(rawData) ? rawData.toString('base64') : rawData,
    };
  }

  if (!chunk || !chunk.callId) {
    return { success: false, error: 'INVALID_FRAME' };
  }

  // Write to Redis with backpressure handling
  try {
    await writeAudioChunk({
      callId: chunk.callId,
      chunkSeq: chunk.chunkSeq,
      audioData: chunk.audioData,
      gatewayId: GATEWAY_ID,
      timestamp: chunk.timestamp,
    });

    // Clear backpressure buffer on success
    if (backpressureBuffers.has(chunk.callId)) {
      backpressureBuffers.delete(chunk.callId);
    }

    return { success: true };
  } catch (err) {
    logger.error('Failed to write chunk to Redis', { callId: chunk.callId, error: err.message });

    // Backpressure: buffer up to N chunks per call
    if (!backpressureBuffers.has(chunk.callId)) {
      backpressureBuffers.set(chunk.callId, []);
    }

    const buffer = backpressureBuffers.get(chunk.callId);
    if (buffer.length < BACKPRESSURE_LIMIT) {
      buffer.push(chunk);
      logger.warn('Chunk buffered due to Redis failure', {
        callId: chunk.callId,
        buffered: buffer.length,
      });
      return { success: false, error: 'BUFFERED' };
    }

    // Drop oldest if buffer full
    buffer.shift();
    buffer.push(chunk);
    logger.warn('Backpressure buffer full, dropping oldest chunk', {
      callId: chunk.callId,
    });
    return { success: false, error: 'BACKPRESSURE' };
  }
}

/**
 * Flush any buffered chunks for a call (retry after Redis recovers).
 * @param {string} callId
 */
async function flushBuffer(callId) {
  const buffer = backpressureBuffers.get(callId);
  if (!buffer || buffer.length === 0) return;

  logger.info(`Flushing ${buffer.length} buffered chunks`, { callId });

  for (const chunk of buffer) {
    try {
      await writeAudioChunk({
        ...chunk,
        gatewayId: GATEWAY_ID,
      });
    } catch {
      logger.error('Failed to flush buffered chunk', { callId });
      return; // Stop flushing, Redis still down
    }
  }

  backpressureBuffers.delete(callId);
}

/**
 * Clean up buffers for a disconnected call.
 * @param {string} callId
 */
function cleanupCall(callId) {
  backpressureBuffers.delete(callId);
}

module.exports = {
  processAudioChunk,
  parseAudioFrame,
  flushBuffer,
  cleanupCall,
};
