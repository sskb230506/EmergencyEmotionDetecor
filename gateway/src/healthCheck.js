/**
 * REVI Gateway — Health Check Server
 *
 * Runs a lightweight HTTP server on a separate port (3002)
 * to expose liveness, readiness, and deep health probes.
 */

'use strict';

const http = require('node:http');
const { isHealthy: isRedisHealthy } = require('./redisClient');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-gateway-health', pid: process.pid },
  transports: [new transports.Console()],
});

const HEALTH_PORT = 3002;

// Track active connections count (set externally by wsServer)
let activeConnections = 0;
let serverStartTime = Date.now();

function setActiveConnections(count) {
  activeConnections = count;
}

function startHealthServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${HEALTH_PORT}`);

    switch (url.pathname) {
      /* --- Liveness: is the process alive? --- */
      case '/health':
      case '/health/live': {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'ok',
          service: 'revi-gateway',
          pid: process.pid,
          uptime: Math.floor((Date.now() - serverStartTime) / 1000),
        }));
        break;
      }

      /* --- Readiness: can it accept traffic? --- */
      case '/health/ready': {
        const redisOk = await isRedisHealthy();
        const status = redisOk ? 'ok' : 'degraded';
        const code = redisOk ? 200 : 503;

        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status,
          service: 'revi-gateway',
          dependencies: { redis: redisOk ? 'connected' : 'disconnected' },
          activeConnections,
        }));
        break;
      }

      /* --- Deep Health: full dependency check --- */
      case '/health/deep': {
        const redisOk = await isRedisHealthy();
        const memUsage = process.memoryUsage();

        const status = redisOk ? 'ok' : 'unhealthy';
        const code = redisOk ? 200 : 503;

        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status,
          service: 'revi-gateway',
          pid: process.pid,
          uptime: Math.floor((Date.now() - serverStartTime) / 1000),
          activeConnections,
          dependencies: { redis: redisOk ? 'connected' : 'disconnected' },
          memory: {
            rss: `${Math.round(memUsage.rss / 1024 / 1024)}MB`,
            heapUsed: `${Math.round(memUsage.heapUsed / 1024 / 1024)}MB`,
            heapTotal: `${Math.round(memUsage.heapTotal / 1024 / 1024)}MB`,
          },
        }));
        break;
      }

      default: {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      }
    }
  });

  server.listen(HEALTH_PORT, () => {
    logger.info(`Health check server listening on :${HEALTH_PORT}`);
  });

  return server;
}

module.exports = { startHealthServer, setActiveConnections };
