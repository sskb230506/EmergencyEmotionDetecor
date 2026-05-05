/**
 * REVI API — Calls Routes
 *
 * CRUD endpoints for managing emergency calls.
 */

'use strict';

const { Router } = require('express');
const {
  getCall,
  listCalls,
  getActiveCalls,
  getCallHistory,
  endCall,
} = require('../services/callManager');

const router = Router();

/**
 * GET /calls
 * List calls with optional filtering.
 * Query params: status, emotion, minSeverity, priority, limit, skip, sortBy, sortOrder
 */
router.get('/', async (req, res, next) => {
  try {
    const result = await listCalls(req.query);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /calls/active
 * Get all currently active calls (real-time dashboard).
 */
router.get('/active', async (req, res, next) => {
  try {
    const calls = await getActiveCalls();
    res.json({ calls, count: calls.length });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /calls/:callId
 * Get a single call by ID.
 */
router.get('/:callId', async (req, res, next) => {
  try {
    const call = await getCall(req.params.callId);
    if (!call) {
      return res.status(404).json({ error: 'Call not found' });
    }
    res.json(call);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /calls/:callId/history
 * Get classification history for a call.
 */
router.get('/:callId/history', async (req, res, next) => {
  try {
    const history = await getCallHistory(req.params.callId);
    res.json({ callId: req.params.callId, history, count: history.length });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /calls/:callId/end
 * End an active call.
 */
router.post('/:callId/end', async (req, res, next) => {
  try {
    const call = await endCall(req.params.callId);
    if (!call) {
      return res.status(404).json({ error: 'Call not found' });
    }
    res.json({ message: 'Call ended', call });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
