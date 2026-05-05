/**
 * REVI API — Alert Manager
 *
 * Centralized alerting system that monitors Redis Pub/Sub for alert events
 * and dispatches notifications via configurable channels:
 *   - Console (always)
 *   - Webhook (Slack, Discord, PagerDuty)
 *   - Redis alert log (for dashboard consumption)
 *
 * Alert sources:
 *   - AI circuit breaker open/close
 *   - Queue depth exceeding thresholds
 *   - Error rate spikes
 *   - Worker unresponsive
 *   - Latency SLA violations (>2s)
 *   - Call severity escalations
 */

'use strict';

const Redis = require('ioredis');
const https = require('node:https');
const http = require('node:http');
const config = require('../config');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: 'info',
  format: format.combine(
    format.timestamp(),
    format.errors({ stack: true }),
    format.json()
  ),
  defaultMeta: { service: 'revi-alert-manager' },
  transports: [
    new transports.Console(),
    // File transport for audit trail
    new transports.File({ filename: 'logs/alerts.log', maxsize: 10485760, maxFiles: 5 }),
  ],
});

// Alert severity levels
const SEVERITY = { INFO: 'info', WARNING: 'warning', CRITICAL: 'critical' };

// Deduplication window — don't re-fire same alert type within this period
const DEDUP_WINDOW_MS = 60000; // 1 minute
const recentAlerts = new Map(); // alertKey → lastFiredTimestamp

// Queue depth thresholds
const QUEUE_THRESHOLDS = {
  warning: parseInt(process.env.ALERT_QUEUE_WARNING, 10) || 5000,
  critical: parseInt(process.env.ALERT_QUEUE_CRITICAL, 10) || 20000,
};

// Error rate thresholds (per minute)
const ERROR_RATE_THRESHOLDS = {
  warning: parseInt(process.env.ALERT_ERROR_RATE_WARNING, 10) || 50,
  critical: parseInt(process.env.ALERT_ERROR_RATE_CRITICAL, 10) || 200,
};

// Webhook URL for external notifications
const WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL || '';
const WEBHOOK_ENABLED = !!WEBHOOK_URL;

let redisSub = null;
let redisClient = null;
let monitorInterval = null;

// Error rate tracking
let errorCountWindow = [];

/**
 * Initialize the alert manager.
 */
async function initAlertManager() {
  const redisOpts = {
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    maxRetriesPerRequest: null,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  };

  redisSub = new Redis(redisOpts);
  redisClient = new Redis(redisOpts);

  // Subscribe to alert channel from AI workers
  redisSub.subscribe('revi:alerts', (err) => {
    if (err) {
      logger.error('Failed to subscribe to alerts channel', { error: err.message });
      return;
    }
    logger.info('Alert manager subscribed to revi:alerts');
  });

  redisSub.on('message', (channel, message) => {
    if (channel === 'revi:alerts') {
      try {
        const alert = JSON.parse(message);
        handleAlert(alert);
      } catch (e) {
        logger.error('Failed to parse alert', { error: e.message });
      }
    }
  });

  // Start proactive monitoring loop
  monitorInterval = setInterval(() => proactiveMonitor(), 15000);

  logger.info('Alert manager initialized', {
    webhookEnabled: WEBHOOK_ENABLED,
    queueThresholds: QUEUE_THRESHOLDS,
  });
}

/**
 * Handle an incoming alert event.
 */
async function handleAlert(alert) {
  const alertKey = `${alert.type}:${alert.severity}`;

  // Deduplication check
  const lastFired = recentAlerts.get(alertKey);
  if (lastFired && Date.now() - lastFired < DEDUP_WINDOW_MS) {
    logger.debug('Alert deduplicated', { type: alert.type });
    return;
  }
  recentAlerts.set(alertKey, Date.now());

  // Format alert
  const formatted = {
    id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: alert.type,
    severity: alert.severity || SEVERITY.WARNING,
    message: alert.message,
    source: alert.worker || alert.source || 'system',
    timestamp: new Date(alert.timestamp ? alert.timestamp * 1000 : Date.now()).toISOString(),
    metadata: alert.metadata || {},
  };

  // Log to console
  const logMethod = formatted.severity === 'critical' ? 'error'
    : formatted.severity === 'warning' ? 'warn' : 'info';
  logger[logMethod]('🚨 ALERT', formatted);

  // Store in Redis list for dashboard
  try {
    await redisClient.lpush('revi:alert_log', JSON.stringify(formatted));
    await redisClient.ltrim('revi:alert_log', 0, 999); // Keep last 1000
  } catch (e) {
    logger.error('Failed to store alert in Redis', { error: e.message });
  }

  // Fire webhook
  if (WEBHOOK_ENABLED && formatted.severity !== 'info') {
    await fireWebhook(formatted);
  }
}

/**
 * Send alert to external webhook (Slack / Discord / PagerDuty compatible).
 */
async function fireWebhook(alert) {
  const payload = JSON.stringify({
    // Slack-compatible format
    text: `🚨 *REVI Alert [${alert.severity.toUpperCase()}]*`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${alert.type}*\n${alert.message}\n_Source: ${alert.source} | ${alert.timestamp}_`,
        },
      },
    ],
    // Generic webhook fields
    alert_type: alert.type,
    severity: alert.severity,
    message: alert.message,
    timestamp: alert.timestamp,
  });

  try {
    const url = new URL(WEBHOOK_URL);
    const transport = url.protocol === 'https:' ? https : http;

    await new Promise((resolve, reject) => {
      const req = transport.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        timeout: 5000,
      }, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Webhook timeout')); });
      req.write(payload);
      req.end();
    });

    logger.debug('Webhook fired', { type: alert.type });
  } catch (err) {
    logger.error('Webhook failed', { error: err.message, url: WEBHOOK_URL.slice(0, 50) });
  }
}

/**
 * Proactive monitoring — checks queue depths, worker health, error rates.
 */
async function proactiveMonitor() {
  try {
    // 1. Check queue depths
    const depths = {};
    for (const stream of ['audio:critical', 'audio:high', 'audio:normal']) {
      depths[stream] = await redisClient.xlen(stream).catch(() => 0);
    }
    const totalDepth = Object.values(depths).reduce((a, b) => a + b, 0);

    if (totalDepth >= QUEUE_THRESHOLDS.critical) {
      handleAlert({
        type: 'queue_overload_critical',
        severity: SEVERITY.CRITICAL,
        message: `Queue depth ${totalDepth} exceeds critical threshold (${QUEUE_THRESHOLDS.critical}). ` +
          `Critical: ${depths['audio:critical']}, High: ${depths['audio:high']}, Normal: ${depths['audio:normal']}`,
        metadata: depths,
      });
    } else if (totalDepth >= QUEUE_THRESHOLDS.warning) {
      handleAlert({
        type: 'queue_depth_warning',
        severity: SEVERITY.WARNING,
        message: `Queue depth ${totalDepth} exceeds warning threshold (${QUEUE_THRESHOLDS.warning})`,
        metadata: depths,
      });
    }

    // Publish depths for autoscaler
    await redisClient.set('revi:queue_depths', JSON.stringify({
      ...depths, total: totalDepth, timestamp: Date.now(),
    }));

    // 2. Check critical queue specifically
    if (depths['audio:critical'] > 100) {
      handleAlert({
        type: 'critical_queue_backlog',
        severity: SEVERITY.CRITICAL,
        message: `${depths['audio:critical']} critical-priority audio chunks pending. Emergency calls may be delayed.`,
      });
    }

    // 3. Prune old dedup entries
    const now = Date.now();
    for (const [key, ts] of recentAlerts) {
      if (now - ts > DEDUP_WINDOW_MS * 2) recentAlerts.delete(key);
    }

  } catch (err) {
    logger.error('Proactive monitor error', { error: err.message });
  }
}

/**
 * Record an error event for rate tracking.
 */
function recordError(source) {
  const now = Date.now();
  errorCountWindow.push(now);
  // Trim to last minute
  errorCountWindow = errorCountWindow.filter((t) => now - t < 60000);

  if (errorCountWindow.length >= ERROR_RATE_THRESHOLDS.critical) {
    handleAlert({
      type: 'error_rate_critical',
      severity: SEVERITY.CRITICAL,
      message: `Error rate ${errorCountWindow.length}/min exceeds critical threshold`,
      source,
    });
  } else if (errorCountWindow.length >= ERROR_RATE_THRESHOLDS.warning) {
    handleAlert({
      type: 'error_rate_warning',
      severity: SEVERITY.WARNING,
      message: `Error rate ${errorCountWindow.length}/min exceeds warning threshold`,
      source,
    });
  }
}

/**
 * Manually fire an alert (for use by other services).
 */
function fireAlert(type, severity, message, metadata = {}) {
  handleAlert({ type, severity, message, source: 'api', metadata });
}

/**
 * Get recent alerts for dashboard.
 */
async function getRecentAlerts(limit = 50) {
  try {
    const raw = await redisClient.lrange('revi:alert_log', 0, limit - 1);
    return raw.map((r) => JSON.parse(r));
  } catch {
    return [];
  }
}

/**
 * Stop the alert manager.
 */
async function stopAlertManager() {
  if (monitorInterval) clearInterval(monitorInterval);
  if (redisSub) await redisSub.quit().catch(() => {});
  if (redisClient) await redisClient.quit().catch(() => {});
  logger.info('Alert manager stopped');
}

module.exports = {
  initAlertManager, stopAlertManager,
  fireAlert, recordError, getRecentAlerts,
  SEVERITY,
};
