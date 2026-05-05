/**
 * REVI API — Express Application Entry Point
 *
 * Initializes Express, connects to MongoDB, starts the
 * Redis result consumer, and mounts all routes.
 */

'use strict';

require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const { createLogger, format, transports } = require('winston');

const config = require('./config');
const authMiddleware = require('./middleware/auth');
const rateLimiter = require('./middleware/rateLimit');
const errorHandler = require('./middleware/errorHandler');
const { metricsMiddleware, register } = require('./services/metricsCollector');
const { initConsumer, startConsuming, stopConsuming } = require('./services/resultConsumer');
const { initAlertManager, stopAlertManager } = require('./services/alertManager');

// Routes
const callsRouter = require('./routes/calls');
const routingRouter = require('./routes/routing');
const dashboardRouter = require('./routes/dashboard');
const healthRouter = require('./routes/health');
const alertsRouter = require('./routes/alerts');

const logger = createLogger({
  level: config.logLevel,
  format: format.combine(
    format.timestamp(),
    format.errors({ stack: true }),
    format.json()
  ),
  defaultMeta: { service: 'revi-api' },
  transports: [
    new transports.Console(),
    new transports.File({ filename: 'logs/api.log', maxsize: 10485760, maxFiles: 5 }),
    new transports.File({ filename: 'logs/errors.log', level: 'error', maxsize: 10485760, maxFiles: 5 }),
  ],
});

const app = express();

/* ========== Global Middleware ========== */
app.use(helmet());
app.use(cors({ origin: config.api.corsOrigins }));
app.use(express.json({ limit: '1mb' }));
app.use(metricsMiddleware);
app.use(rateLimiter);

/* ========== Public Routes (no auth) ========== */
app.use('/health', healthRouter);

// Prometheus metrics endpoint
app.get('/metrics', async (req, res) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    res.status(500).end(err.message);
  }
});

/* ========== Protected Routes ========== */
app.use('/calls', authMiddleware, callsRouter);
app.use('/routing', authMiddleware, routingRouter);
app.use('/dashboard', authMiddleware, dashboardRouter);
app.use('/alerts', authMiddleware, alertsRouter);

/* ========== Error Handler ========== */
app.use(errorHandler);

/* ========== Startup ========== */
async function start() {
  // 1. Connect to MongoDB
  try {
    await mongoose.connect(config.mongo.uri, {
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    });
    logger.info('Connected to MongoDB', { uri: config.mongo.uri.replace(/\/\/.*@/, '//<redacted>@') });
  } catch (err) {
    logger.error('MongoDB connection failed', { error: err.message });
    process.exit(1);
  }

  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB error', { error: err.message });
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });

  // 2. Initialize Redis result consumer
  try {
    await initConsumer();
    // Start consuming in the background (non-blocking)
    startConsuming().catch((err) => {
      logger.error('Result consumer crashed', { error: err.message });
    });
    logger.info('Result consumer started');
  } catch (err) {
    logger.error('Failed to initialize result consumer', { error: err.message });
    // Non-fatal: API can still serve requests, just won't process results
  }

  // 2b. Initialize alert manager
  try {
    await initAlertManager();
    logger.info('Alert manager started');
  } catch (err) {
    logger.error('Failed to initialize alert manager', { error: err.message });
  }

  // 3. Seed default routing rules if none exist
  try {
    await seedDefaultRules();
  } catch (err) {
    logger.warn('Failed to seed default rules', { error: err.message });
  }

  // 4. Start Express server
  const server = app.listen(config.api.port, () => {
    logger.info(`REVI API listening on :${config.api.port}`, {
      env: config.nodeEnv,
    });
  });

  // Graceful shutdown
  const shutdown = async (sig) => {
    logger.info(`Received ${sig}. Shutting down…`);
    await stopConsuming();
    await stopAlertManager();
    server.close(() => {
      mongoose.connection.close(false).then(() => {
        logger.info('Shutdown complete');
        process.exit(0);
      });
    });
    // Force exit after 10s
    setTimeout(() => process.exit(1), 10000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

/**
 * Seed default routing rules if the collection is empty.
 */
async function seedDefaultRules() {
  const RoutingRule = require('./models/RoutingRule');
  const count = await RoutingRule.countDocuments();
  if (count > 0) return;

  const defaults = [
    {
      name: 'Panic Emergency',
      description: 'Immediately route panic calls to emergency dispatch',
      priority: 100,
      conditions: { emotions: ['panic'], minSeverity: 7, consecutiveChunks: 1 },
      action: {
        routeTo: 'emergency_dispatch',
        callPriority: 'critical',
        autoEscalate: true,
        notifyDispatcher: true,
        recordingRequired: true,
      },
    },
    {
      name: 'Abusive Caller',
      description: 'Route abusive callers to security team',
      priority: 90,
      conditions: { emotions: ['abusive'], minSeverity: 6, consecutiveChunks: 1 },
      action: {
        routeTo: 'security_team',
        callPriority: 'high',
        autoEscalate: true,
        notifyDispatcher: true,
        recordingRequired: true,
      },
    },
    {
      name: 'Intoxicated Caller',
      description: 'Route drunk callers to welfare check after 2 consecutive detections',
      priority: 70,
      conditions: { emotions: ['drunk'], minSeverity: 4, consecutiveChunks: 2 },
      action: {
        routeTo: 'welfare_check',
        callPriority: 'high',
        autoEscalate: false,
        notifyDispatcher: true,
        recordingRequired: false,
      },
    },
    {
      name: 'Sustained Stress',
      description: 'Route stressed callers to crisis counselor after 3 consecutive chunks',
      priority: 50,
      conditions: { emotions: ['stress'], minSeverity: 3, consecutiveChunks: 3 },
      action: {
        routeTo: 'crisis_counselor',
        callPriority: 'medium',
        autoEscalate: false,
        notifyDispatcher: true,
        recordingRequired: false,
      },
    },
    {
      name: 'General Dispatch',
      description: 'Default routing for normal calls',
      priority: 10,
      conditions: { emotions: ['normal'], minSeverity: 0, consecutiveChunks: 1 },
      action: {
        routeTo: 'general_dispatcher',
        callPriority: 'low',
        autoEscalate: false,
        notifyDispatcher: false,
        recordingRequired: false,
      },
    },
  ];

  await RoutingRule.insertMany(defaults);
  logger.info(`Seeded ${defaults.length} default routing rules`);
}

start().catch((err) => {
  logger.error('Failed to start', { error: err.message });
  process.exit(1);
});

module.exports = app;
