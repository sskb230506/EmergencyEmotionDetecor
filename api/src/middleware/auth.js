/**
 * REVI API — Auth Middleware
 *
 * Validates API key from the X-API-Key header or query param.
 */

'use strict';

const config = require('../config');

function authMiddleware(req, res, next) {
  // Skip auth for health endpoints
  if (req.path.startsWith('/health')) {
    return next();
  }

  // Skip auth for metrics endpoint
  if (req.path === '/metrics') {
    return next();
  }

  const apiKey = req.headers['x-api-key'] || req.query.apiKey;

  if (!apiKey) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing API key. Provide X-API-Key header.',
    });
  }

  if (apiKey !== config.api.apiKey) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Invalid API key.',
    });
  }

  next();
}

module.exports = authMiddleware;
