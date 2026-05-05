/**
 * REVI API — Rate Limiter Middleware
 */

'use strict';

const rateLimit = require('express-rate-limit');

const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests',
    message: 'Rate limit exceeded. Try again in 1 minute.',
  },
  skip: (req) => req.path.startsWith('/health') || req.path === '/metrics',
});

module.exports = apiLimiter;
