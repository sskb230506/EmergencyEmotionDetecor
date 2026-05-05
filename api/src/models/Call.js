/**
 * REVI API — Call Model (MongoDB)
 *
 * Represents an active or completed emergency call with
 * classification history and routing decisions.
 */

'use strict';

const mongoose = require('mongoose');

const callSchema = new mongoose.Schema(
  {
    callId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    // Caller metadata
    callerIp: { type: String, default: '' },
    callerAgent: { type: String, default: '' },
    gatewayId: { type: String, default: '' },

    // Status lifecycle
    status: {
      type: String,
      enum: ['active', 'analyzing', 'routed', 'completed', 'dropped', 'error'],
      default: 'active',
      index: true,
    },

    // Current (latest) classification
    currentEmotion: {
      type: String,
      enum: ['normal', 'stress', 'panic', 'drunk', 'abusive', 'unknown'],
      default: 'unknown',
    },
    currentConfidence: { type: Number, default: 0 },
    currentSeverity: { type: Number, default: 0, index: true },

    // Aggregated stats over call lifetime
    emotionHistory: [{
      emotion: String,
      confidence: Number,
      severity: Number,
      chunkSeq: Number,
      timestamp: Date,
    }],

    peakSeverity: { type: Number, default: 0 },
    dominantEmotion: { type: String, default: 'unknown' },
    chunksProcessed: { type: Number, default: 0 },

    // Routing
    routedTo: { type: String, default: '' },       // Department/queue routed to
    routedAt: { type: Date, default: null },
    routingReason: { type: String, default: '' },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'low',
    },

    // Flags
    flaggedForReview: { type: Boolean, default: false },
    isEscalated: { type: Boolean, default: false },

    // Timing
    startedAt: { type: Date, default: Date.now },
    endedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
  }
);

// Indexes for dashboard queries
callSchema.index({ startedAt: -1 });
callSchema.index({ status: 1, currentSeverity: -1 });
callSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Call', callSchema);
