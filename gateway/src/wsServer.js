/**
 * REVI Gateway — WebSocket Server
 *
 * Manages WebSocket connections for real-time audio streaming.
 * Each connected client streams audio chunks that are validated,
 * parsed, and written to Redis Streams for AI processing.
 */

'use strict';

const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');
const { initRedis, subscribeResults, closeRedis, cleanupCallPriority } = require('./redisClient');
const { processAudioChunk, cleanupCall } = require('./audioProcessor');
const { CircuitBreaker, withCircuitBreaker } = require('./circuitBreaker');
const { setActiveConnections } = require('./healthCheck');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-ws-server', pid: process.pid },
  transports: [new transports.Console()],
});

const WS_PORT = parseInt(process.env.GATEWAY_PORT, 10) || 3001;
const HEARTBEAT_INTERVAL = parseInt(process.env.WS_HEARTBEAT_INTERVAL, 10) || 30000;
const MAX_PAYLOAD = parseInt(process.env.WS_MAX_PAYLOAD, 10) || 131072;

// Connection registry:  callId → WebSocket
const connections = new Map();

// Circuit breaker for Redis writes
const redisBreaker = new CircuitBreaker({
  name: 'redis-write',
  failureThreshold: 5,
  cooldownMs: 30000,
  windowMs: 30000,
});

/**
 * Start the WebSocket server.
 */
function startWSServer() {
  // Initialize Redis
  initRedis();

  const wss = new WebSocketServer({
    port: WS_PORT,
    maxPayload: MAX_PAYLOAD,
    perMessageDeflate: false, // Audio is already compressed
    clientTracking: true,
  });

  logger.info(`WebSocket server listening on :${WS_PORT}`);

  // ---------- Connection Handler ----------
  wss.on('connection', (ws, req) => {
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const callId = uuidv4();

    ws.isAlive = true;
    ws.callId = callId;
    ws.chunkCount = 0;
    ws.connectedAt = Date.now();

    connections.set(callId, ws);
    setActiveConnections(connections.size);

    logger.info('Client connected', { callId, clientIp, total: connections.size });

    // Send callId to client
    ws.send(JSON.stringify({
      type: 'session_init',
      callId,
      timestamp: Date.now(),
      message: 'Connected to REVI voice analysis. Start streaming audio.',
    }));

    // ---------- Message Handler (audio chunks) ----------
    ws.on('message', async (data, isBinary) => {
      ws.chunkCount++;

      try {
        await withCircuitBreaker(
          redisBreaker,
          () => processAudioChunk(data, callId),
          () => {
            // Fallback when circuit is open: notify client
            ws.send(JSON.stringify({
              type: 'warning',
              message: 'Analysis temporarily unavailable. Audio is being buffered.',
              timestamp: Date.now(),
            }));
            return { success: false, error: 'CIRCUIT_OPEN' };
          }
        );
      } catch (err) {
        logger.error('Error processing audio chunk', {
          callId,
          chunk: ws.chunkCount,
          error: err.message,
        });
      }
    });

    // ---------- Pong Handler (heartbeat) ----------
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // ---------- Close Handler ----------
    ws.on('close', (code, reason) => {
      connections.delete(callId);
      cleanupCall(callId);
      cleanupCallPriority(callId);
      setActiveConnections(connections.size);

      const duration = Math.floor((Date.now() - ws.connectedAt) / 1000);
      logger.info('Client disconnected', {
        callId,
        code,
        reason: reason?.toString(),
        duration: `${duration}s`,
        chunksReceived: ws.chunkCount,
        remaining: connections.size,
      });
    });

    // ---------- Error Handler ----------
    ws.on('error', (err) => {
      logger.error('WebSocket error', { callId, error: err.message });
      connections.delete(callId);
      cleanupCall(callId);
      cleanupCallPriority(callId);
      setActiveConnections(connections.size);
    });
  });

  // ---------- Server Error ----------
  wss.on('error', (err) => {
    logger.error('WSS server error', { error: err.message });
  });

  // ---------- Heartbeat (detect dead connections) ----------
  const heartbeatTimer = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) {
        logger.warn('Terminating dead connection', { callId: ws.callId });
        connections.delete(ws.callId);
        cleanupCall(ws.callId);
        cleanupCallPriority(ws.callId);
        setActiveConnections(connections.size);
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.ping();
    });
  }, HEARTBEAT_INTERVAL);

  // ---------- Subscribe to AI Results ----------
  subscribeResults((result) => {
    const { call_id, emotion, confidence, severity } = result;
    const ws = connections.get(call_id);

    if (ws && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({
        type: 'classification',
        callId: call_id,
        emotion,
        confidence,
        severity,
        timestamp: Date.now(),
      }));
    }
  });

  // ---------- Graceful Shutdown ----------
  const shutdown = async () => {
    logger.info('Shutting down WebSocket server…');
    clearInterval(heartbeatTimer);

    // Close all connections gracefully
    for (const [callId, ws] of connections) {
      ws.send(JSON.stringify({ type: 'shutdown', message: 'Server shutting down' }));
      ws.close(1001, 'Server shutdown');
      cleanupCall(callId);
    }
    connections.clear();

    wss.close(() => {
      logger.info('WSS closed');
    });

    await closeRedis();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return wss;
}

module.exports = { startWSServer };
