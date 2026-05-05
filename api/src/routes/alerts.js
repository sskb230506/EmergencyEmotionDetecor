/**
 * REVI API — Alerts Routes
 *
 * Endpoints for querying and managing system alerts.
 */

'use strict';

const { Router } = require('express');
const { getRecentAlerts, fireAlert, SEVERITY } = require('../services/alertManager');

const router = Router();

/**
 * GET /alerts
 * Get recent system alerts.
 * Query params: limit (default 50)
 */
router.get('/', async (req, res, next) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const alerts = await getRecentAlerts(limit);
    res.json({ alerts, count: alerts.length });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /alerts/test
 * Fire a test alert (for webhook verification).
 */
router.post('/test', (req, res) => {
  fireAlert(
    'test_alert',
    SEVERITY.INFO,
    'This is a test alert from REVI alert manager.',
    { triggered_by: 'api' }
  );
  res.json({ message: 'Test alert fired' });
});

module.exports = router;
