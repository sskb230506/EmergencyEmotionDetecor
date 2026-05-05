/**
 * REVI API — Metrics Collector
 *
 * Prometheus metrics for monitoring the API service.
 */

'use strict';

const client = require('prom-client');

// Create a custom registry
const register = new client.Registry();

// Add default metrics (event loop lag, heap, etc.)
client.collectDefaultMetrics({ register });

// --- Custom Metrics ---

const httpRequestDuration = new client.Histogram({
  name: 'revi_api_http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

const httpRequestsTotal = new client.Counter({
  name: 'revi_api_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const activeCallsGauge = new client.Gauge({
  name: 'revi_active_calls',
  help: 'Number of currently active calls',
  registers: [register],
});

const classificationsTotal = new client.Counter({
  name: 'revi_classifications_total',
  help: 'Total classifications processed',
  labelNames: ['emotion', 'severity_level'],
  registers: [register],
});

const routingDecisionsTotal = new client.Counter({
  name: 'revi_routing_decisions_total',
  help: 'Total routing decisions made',
  labelNames: ['route_to', 'priority'],
  registers: [register],
});

const classificationLatency = new client.Histogram({
  name: 'revi_classification_latency_seconds',
  help: 'End-to-end classification latency (chunk received to result stored)',
  buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [register],
});

const redisStreamLength = new client.Gauge({
  name: 'revi_redis_stream_length',
  help: 'Current length of Redis streams',
  labelNames: ['stream'],
  registers: [register],
});

/**
 * Express middleware to track request metrics.
 */
function metricsMiddleware(req, res, next) {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationNs = Number(process.hrtime.bigint() - start);
    const durationS = durationNs / 1e9;
    const route = req.route?.path || req.path || 'unknown';

    httpRequestDuration.observe(
      { method: req.method, route, status_code: res.statusCode },
      durationS
    );
    httpRequestsTotal.inc(
      { method: req.method, route, status_code: res.statusCode }
    );
  });

  next();
}

module.exports = {
  register,
  metricsMiddleware,
  activeCallsGauge,
  classificationsTotal,
  routingDecisionsTotal,
  classificationLatency,
  redisStreamLength,
};
