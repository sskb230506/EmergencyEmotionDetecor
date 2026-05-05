/**
 * REVI API — Dashboard Routes
 *
 * Real-time dashboard data endpoints.
 */

'use strict';

const { Router } = require('express');
const { getDashboardStats, getActiveCalls } = require('../services/callManager');

const router = Router();

/**
 * GET /dashboard/stats
 * Aggregated dashboard statistics.
 */
router.get('/stats', async (req, res, next) => {
  try {
    const stats = await getDashboardStats();
    res.json(stats);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /dashboard/live
 * Live active calls feed for real-time dashboard.
 */
router.get('/live', async (req, res, next) => {
  try {
    const calls = await getActiveCalls();
    res.json({
      timestamp: Date.now(),
      activeCalls: calls,
      count: calls.length,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
