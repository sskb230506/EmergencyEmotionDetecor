/**
 * REVI API — Routing Rules Routes
 *
 * CRUD endpoints for managing call routing rules.
 */

'use strict';

const { Router } = require('express');
const RoutingRule = require('../models/RoutingRule');
const { refreshRulesCache } = require('../services/routingEngine');

const router = Router();

/**
 * GET /routing/rules
 * List all routing rules.
 */
router.get('/rules', async (req, res, next) => {
  try {
    const rules = await RoutingRule.find()
      .sort({ priority: -1 })
      .lean();
    res.json({ rules, count: rules.length });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /routing/rules
 * Create a new routing rule.
 */
router.post('/rules', async (req, res, next) => {
  try {
    const rule = await RoutingRule.create(req.body);
    await refreshRulesCache();
    res.status(201).json(rule);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Rule name already exists' });
    }
    next(err);
  }
});

/**
 * PUT /routing/rules/:id
 * Update a routing rule.
 */
router.put('/rules/:id', async (req, res, next) => {
  try {
    const rule = await RoutingRule.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!rule) {
      return res.status(404).json({ error: 'Rule not found' });
    }
    await refreshRulesCache();
    res.json(rule);
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /routing/rules/:id
 * Delete a routing rule.
 */
router.delete('/rules/:id', async (req, res, next) => {
  try {
    const rule = await RoutingRule.findByIdAndDelete(req.params.id);
    if (!rule) {
      return res.status(404).json({ error: 'Rule not found' });
    }
    await refreshRulesCache();
    res.json({ message: 'Rule deleted', rule });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
