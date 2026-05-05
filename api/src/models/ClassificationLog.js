/**
 * REVI API — ClassificationLog Model
 *
 * Stores individual chunk-level classification results
 * from the AI service. Used for audit trail & model retraining.
 */

'use strict';

const mongoose = require('mongoose');

const classificationLogSchema = new mongoose.Schema(
  {
    callId: { type: String, required: true, index: true },
    chunkSeq: { type: Number, required: true },

    emotion: {
      type: String,
      enum: ['normal', 'stress', 'panic', 'drunk', 'abusive', 'unknown'],
      required: true,
    },
    confidence: { type: Number, required: true, min: 0, max: 1 },
    severity: { type: Number, required: true, min: 0, max: 10 },

    // Raw model output probabilities
    probabilities: {
      normal: { type: Number, default: 0 },
      stress: { type: Number, default: 0 },
      panic: { type: Number, default: 0 },
      drunk: { type: Number, default: 0 },
      abusive: { type: Number, default: 0 },
    },

    // Processing metadata
    inferenceTimeMs: { type: Number, default: 0 },
    modelVersion: { type: String, default: 'v1.0' },
    workerId: { type: String, default: '' },

    processedAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
  }
);

// Compound index for time-series queries
classificationLogSchema.index({ callId: 1, chunkSeq: 1 });
classificationLogSchema.index({ processedAt: -1 });

module.exports = mongoose.model('ClassificationLog', classificationLogSchema);
