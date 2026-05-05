/**
 * REVI Gateway — Cluster Entry Point
 *
 * Forks worker processes based on GATEWAY_CLUSTER_WORKERS env var.
 * Each worker runs an independent WebSocket server sharing the same port
 * via the Node.js cluster module (kernel-level load balancing).
 */

'use strict';

require('dotenv').config();
const cluster = require('node:cluster');
const os = require('node:os');
const { createLogger, format, transports } = require('winston');

const WORKERS = parseInt(process.env.GATEWAY_CLUSTER_WORKERS, 10) || Math.min(os.cpus().length, 4);

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(
    format.timestamp(),
    format.errors({ stack: true }),
    format.json()
  ),
  defaultMeta: { service: 'revi-gateway', pid: process.pid },
  transports: [new transports.Console()],
});

/* ========== Primary Process ========== */
if (cluster.isPrimary) {
  logger.info(`Primary ${process.pid} starting ${WORKERS} workers`);

  // Fork workers
  for (let i = 0; i < WORKERS; i++) {
    cluster.fork();
  }

  // Restart crashed workers
  cluster.on('exit', (worker, code, signal) => {
    logger.warn(`Worker ${worker.process.pid} exited (code=${code}, signal=${signal}). Restarting…`);
    setTimeout(() => cluster.fork(), 1000);
  });

  // Graceful shutdown
  const shutdown = (sig) => {
    logger.info(`Primary received ${sig}. Shutting down workers…`);
    for (const id in cluster.workers) {
      cluster.workers[id].send('shutdown');
      cluster.workers[id].kill('SIGTERM');
    }
    setTimeout(() => process.exit(0), 5000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

/* ========== Worker Process ========== */
} else {
  const { startWSServer } = require('./wsServer');
  const { startHealthServer } = require('./healthCheck');

  logger.info(`Worker ${process.pid} starting`);

  startWSServer();
  startHealthServer();

  process.on('message', (msg) => {
    if (msg === 'shutdown') {
      logger.info(`Worker ${process.pid} received shutdown signal`);
      process.exit(0);
    }
  });
}
