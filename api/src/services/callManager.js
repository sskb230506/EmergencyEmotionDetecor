/**
 * REVI API — Call Manager Service
 *
 * Manages call lifecycle: creation, updates, completion, and queries.
 */

'use strict';

const Call = require('../models/Call');
const ClassificationLog = require('../models/ClassificationLog');
const { createLogger, format, transports } = require('winston');
const config = require('../config');

const logger = createLogger({
  level: config.logLevel,
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-call-manager' },
  transports: [new transports.Console()],
});

/**
 * Create a new call record.
 */
async function createCall(callData) {
  const call = await Call.create({
    callId: callData.callId,
    callerIp: callData.callerIp || '',
    callerAgent: callData.callerAgent || '',
    gatewayId: callData.gatewayId || '',
    status: 'active',
    startedAt: new Date(),
  });
  logger.info('Call created', { callId: call.callId });
  return call;
}

/**
 * End a call and compute final stats.
 */
async function endCall(callId) {
  const call = await Call.findOne({ callId });
  if (!call) return null;

  const now = new Date();
  call.status = 'completed';
  call.endedAt = now;
  call.durationMs = now.getTime() - call.startedAt.getTime();

  // Compute dominant emotion from full history
  if (call.emotionHistory.length > 0) {
    const counts = {};
    for (const entry of call.emotionHistory) {
      counts[entry.emotion] = (counts[entry.emotion] || 0) + 1;
    }
    call.dominantEmotion = Object.entries(counts)
      .sort(([, a], [, b]) => b - a)[0][0];
  }

  await call.save();
  logger.info('Call ended', {
    callId,
    duration: `${Math.round(call.durationMs / 1000)}s`,
    dominant: call.dominantEmotion,
    peak: call.peakSeverity,
  });
  return call;
}

/**
 * Get a single call by ID.
 */
async function getCall(callId) {
  return Call.findOne({ callId }).lean();
}

/**
 * List calls with filtering and pagination.
 */
async function listCalls(filters = {}) {
  const {
    status,
    emotion,
    minSeverity,
    priority,
    limit = 50,
    skip = 0,
    sortBy = 'startedAt',
    sortOrder = 'desc',
  } = filters;

  const query = {};
  if (status) query.status = status;
  if (emotion) query.currentEmotion = emotion;
  if (minSeverity) query.currentSeverity = { $gte: parseFloat(minSeverity) };
  if (priority) query.priority = priority;

  const sort = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

  const [calls, total] = await Promise.all([
    Call.find(query).sort(sort).skip(skip).limit(limit).lean(),
    Call.countDocuments(query),
  ]);

  return { calls, total, limit, skip };
}

/**
 * Get active calls (real-time dashboard).
 */
async function getActiveCalls() {
  return Call.find({ status: { $in: ['active', 'analyzing', 'routed'] } })
    .sort({ currentSeverity: -1 })
    .lean();
}

/**
 * Get classification history for a call.
 */
async function getCallHistory(callId) {
  return ClassificationLog.find({ callId })
    .sort({ chunkSeq: 1 })
    .lean();
}

/**
 * Get dashboard statistics.
 */
async function getDashboardStats() {
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 3600000);
  const oneDayAgo = new Date(now.getTime() - 86400000);

  const [
    activeCalls,
    totalToday,
    totalLastHour,
    severityBreakdown,
    emotionBreakdown,
    avgDuration,
  ] = await Promise.all([
    Call.countDocuments({ status: { $in: ['active', 'analyzing', 'routed'] } }),
    Call.countDocuments({ startedAt: { $gte: oneDayAgo } }),
    Call.countDocuments({ startedAt: { $gte: oneHourAgo } }),
    Call.aggregate([
      { $match: { startedAt: { $gte: oneDayAgo } } },
      { $group: { _id: '$priority', count: { $sum: 1 } } },
    ]),
    Call.aggregate([
      { $match: { startedAt: { $gte: oneDayAgo } } },
      { $group: { _id: '$dominantEmotion', count: { $sum: 1 } } },
    ]),
    Call.aggregate([
      { $match: { status: 'completed', durationMs: { $gt: 0 } } },
      { $group: { _id: null, avg: { $avg: '$durationMs' } } },
    ]),
  ]);

  return {
    activeCalls,
    totalToday,
    totalLastHour,
    avgDurationMs: avgDuration[0]?.avg || 0,
    severityBreakdown: Object.fromEntries(
      severityBreakdown.map((s) => [s._id || 'unknown', s.count])
    ),
    emotionBreakdown: Object.fromEntries(
      emotionBreakdown.map((e) => [e._id || 'unknown', e.count])
    ),
  };
}

module.exports = {
  createCall,
  endCall,
  getCall,
  listCalls,
  getActiveCalls,
  getCallHistory,
  getDashboardStats,
};
