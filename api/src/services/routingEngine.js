/**
 * REVI API — Routing Engine
 *
 * Evaluates routing rules against call classification data
 * to determine where to route emergency calls.
 *
 * Rules are priority-ordered; the first matching rule wins.
 */

'use strict';

const RoutingRule = require('../models/RoutingRule');
const config = require('../config');
const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: config.logLevel,
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-routing-engine' },
  transports: [new transports.Console()],
});

// In-memory cache of routing rules (refreshed every 60s)
let cachedRules = [];
let lastRefresh = 0;
const CACHE_TTL = 60000; // 60 seconds

/**
 * Load active routing rules from MongoDB (with caching).
 */
async function loadRules() {
  const now = Date.now();
  if (cachedRules.length > 0 && now - lastRefresh < CACHE_TTL) {
    return cachedRules;
  }

  cachedRules = await RoutingRule.find({ isActive: true })
    .sort({ priority: -1 })
    .lean();

  lastRefresh = now;
  logger.debug(`Loaded ${cachedRules.length} routing rules`);
  return cachedRules;
}

/**
 * Evaluate routing rules against a call's current state.
 *
 * @param {Object} call  Mongoose Call document
 * @returns {{ routeTo: string, priority: string, reason: string, autoEscalate: boolean } | null}
 */
async function evaluateRouting(call) {
  const rules = await loadRules();

  // Fall back to default rule-based routing if no DB rules exist
  if (rules.length === 0) {
    return evaluateDefaultRouting(call);
  }

  for (const rule of rules) {
    if (matchesRule(call, rule)) {
      logger.info('Rule matched', { ruleName: rule.name, callId: call.callId });
      return {
        routeTo: rule.action.routeTo,
        priority: rule.action.callPriority,
        reason: `Rule: ${rule.name}`,
        autoEscalate: rule.action.autoEscalate,
      };
    }
  }

  // No rule matched — route to general
  return {
    routeTo: 'general_dispatcher',
    priority: 'low',
    reason: 'No matching rule — default routing',
    autoEscalate: false,
  };
}

/**
 * Check if a call matches a routing rule's conditions.
 */
function matchesRule(call, rule) {
  const { conditions } = rule;

  // Check emotion match
  if (conditions.emotions && conditions.emotions.length > 0) {
    if (!conditions.emotions.includes(call.currentEmotion)) {
      return false;
    }
  }

  // Check severity range
  if (call.currentSeverity < (conditions.minSeverity || 0)) {
    return false;
  }
  if (call.currentSeverity > (conditions.maxSeverity || 10)) {
    return false;
  }

  // Check consecutive chunk requirement
  if (conditions.consecutiveChunks > 1) {
    const recent = (call.emotionHistory || []).slice(-conditions.consecutiveChunks);
    if (recent.length < conditions.consecutiveChunks) return false;

    const allMatch = recent.every((entry) =>
      conditions.emotions.includes(entry.emotion)
    );
    if (!allMatch) return false;
  }

  return true;
}

/**
 * Default routing when no DB rules are configured.
 * Uses the severity thresholds from config.
 */
function evaluateDefaultRouting(call) {
  const { currentEmotion, currentSeverity, emotionHistory = [] } = call;
  const thresholds = config.severity.thresholds;
  const escalation = config.severity.escalation;

  // Immediate routing for panic/abusive
  if (currentEmotion === 'panic' && currentSeverity >= thresholds.panic) {
    return {
      routeTo: 'emergency_dispatch',
      priority: 'critical',
      reason: 'Panic detected — immediate escalation',
      autoEscalate: true,
    };
  }

  if (currentEmotion === 'abusive' && currentSeverity >= thresholds.abusive) {
    return {
      routeTo: 'security_team',
      priority: 'high',
      reason: 'Abusive behavior detected — security alert',
      autoEscalate: true,
    };
  }

  // Consecutive chunk checking for stress/drunk
  if (currentEmotion === 'drunk') {
    const recentDrunk = emotionHistory
      .slice(-escalation.drunk)
      .filter((e) => e.emotion === 'drunk').length;
    if (recentDrunk >= escalation.drunk) {
      return {
        routeTo: 'welfare_check',
        priority: 'high',
        reason: `Intoxication detected (${recentDrunk} consecutive chunks)`,
        autoEscalate: false,
      };
    }
  }

  if (currentEmotion === 'stress') {
    const recentStress = emotionHistory
      .slice(-escalation.stress)
      .filter((e) => e.emotion === 'stress').length;
    if (recentStress >= escalation.stress) {
      return {
        routeTo: 'crisis_counselor',
        priority: 'medium',
        reason: `Sustained stress detected (${recentStress} consecutive chunks)`,
        autoEscalate: false,
      };
    }
  }

  // Low severity or normal — no routing yet, continue monitoring
  if (currentSeverity <= 2) {
    return null; // Keep monitoring
  }

  return {
    routeTo: 'general_dispatcher',
    priority: 'low',
    reason: 'Default routing — moderate severity',
    autoEscalate: false,
  };
}

/**
 * Force refresh the rules cache.
 */
async function refreshRulesCache() {
  lastRefresh = 0;
  await loadRules();
}

module.exports = { evaluateRouting, refreshRulesCache, evaluateDefaultRouting };
