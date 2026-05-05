/**
 * REVI API — Configuration
 *
 * Centralizes all environment variable access with defaults.
 */

'use strict';

require('dotenv').config();

module.exports = {
  nodeEnv: process.env.NODE_ENV || 'development',
  logLevel: process.env.LOG_LEVEL || 'info',

  api: {
    port: parseInt(process.env.API_PORT, 10) || 3000,
    apiKey: process.env.API_KEY || 'revi-dev-api-key-change-me',
    corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:80').split(','),
  },

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    resultsStream: process.env.REDIS_RESULTS_STREAM || 'classification_results',
    audioStream: process.env.REDIS_AUDIO_STREAM || 'audio_chunks',
    streamMaxlen: parseInt(process.env.REDIS_STREAM_MAXLEN, 10) || 50000,
  },

  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017/revi',
  },

  severity: {
    thresholds: {
      normal: 0,
      stress: 3,
      drunk: 5,
      abusive: 7,
      panic: 8,
    },
    escalation: {
      stress: 3,   // consecutive chunks before escalation
      drunk: 2,
      abusive: 1,  // immediate
      panic: 1,    // immediate
    },
  },
};
