/**
 * REVI API — Health Routes
 */

'use strict';

const { Router } = require('express');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const config = require('../config');

const router = Router();

let redisCheck = null;

function getRedisClient() {
  if (!redisCheck) {
    redisCheck = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      lazyConnect: true,
    });
  }
  return redisCheck;
}

/**
 * GET /health — Liveness probe
 */
router.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'revi-api',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /health/ready — Readiness probe
 */
router.get('/ready', async (req, res) => {
  const mongoOk = mongoose.connection.readyState === 1;

  let redisOk = false;
  try {
    const rc = getRedisClient();
    if (rc.status !== 'ready') await rc.connect();
    const pong = await rc.ping();
    redisOk = pong === 'PONG';
  } catch {
    redisOk = false;
  }

  const allOk = mongoOk && redisOk;

  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'ok' : 'degraded',
    dependencies: {
      mongodb: mongoOk ? 'connected' : 'disconnected',
      redis: redisOk ? 'connected' : 'disconnected',
    },
  });
});

/**
 * GET /health/deep — Deep health check
 */
router.get('/deep', async (req, res) => {
  const mongoOk = mongoose.connection.readyState === 1;

  let redisOk = false;
  let redisInfo = {};
  try {
    const rc = getRedisClient();
    if (rc.status !== 'ready') await rc.connect();
    const pong = await rc.ping();
    redisOk = pong === 'PONG';

    // Get stream lengths
    const audioLen = await rc.xlen(config.redis.audioStream).catch(() => 0);
    const resultsLen = await rc.xlen(config.redis.resultsStream).catch(() => 0);
    redisInfo = { audioStreamLength: audioLen, resultsStreamLength: resultsLen };
  } catch {
    redisOk = false;
  }

  const memUsage = process.memoryUsage();
  const allOk = mongoOk && redisOk;

  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'ok' : 'unhealthy',
    service: 'revi-api',
    uptime: Math.floor(process.uptime()),
    dependencies: {
      mongodb: mongoOk ? 'connected' : 'disconnected',
      redis: redisOk ? 'connected' : 'disconnected',
    },
    redis: redisInfo,
    memory: {
      rss: `${Math.round(memUsage.rss / 1024 / 1024)}MB`,
      heapUsed: `${Math.round(memUsage.heapUsed / 1024 / 1024)}MB`,
    },
  });
});

module.exports = router;
