/**
 * REVI API — RoutingRule Model
 *
 * Defines rules for routing calls based on emotion/severity
 * to specific departments or dispatcher queues.
 */

'use strict';

const mongoose = require('mongoose');

const routingRuleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    description: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    priority: { type: Number, default: 0 },  // Higher = evaluated first

    // Match conditions
    conditions: {
      emotions: [{
        type: String,
        enum: ['normal', 'stress', 'panic', 'drunk', 'abusive'],
      }],
      minSeverity: { type: Number, default: 0 },
      maxSeverity: { type: Number, default: 10 },
      consecutiveChunks: { type: Number, default: 1 },  // How many chunks must match
    },

    // Routing action
    action: {
      routeTo: { type: String, required: true },        // e.g., "emergency", "crisis_counselor", "general"
      callPriority: {
        type: String,
        enum: ['low', 'medium', 'high', 'critical'],
        default: 'medium',
      },
      autoEscalate: { type: Boolean, default: false },
      notifyDispatcher: { type: Boolean, default: true },
      recordingRequired: { type: Boolean, default: false },
    },
  },
  {
    timestamps: true,
  }
);

routingRuleSchema.index({ isActive: 1, priority: -1 });

module.exports = mongoose.model('RoutingRule', routingRuleSchema);
