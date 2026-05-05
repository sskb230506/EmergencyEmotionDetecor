/**
 * REVI Gateway — Circuit Breaker
 *
 * Implements the circuit breaker pattern to protect downstream services.
 * States: CLOSED → OPEN → HALF_OPEN → CLOSED
 */

'use strict';

const { createLogger, format, transports } = require('winston');

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(format.timestamp(), format.json()),
  defaultMeta: { service: 'revi-circuit-breaker', pid: process.pid },
  transports: [new transports.Console()],
});

const STATE = {
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN',
};

class CircuitBreaker {
  /**
   * @param {Object} opts
   * @param {string} opts.name              Identifier for logging
   * @param {number} opts.failureThreshold  Failures before opening (default 5)
   * @param {number} opts.cooldownMs        Time in OPEN state before testing (default 30000)
   * @param {number} opts.windowMs          Sliding window for counting failures (default 30000)
   * @param {number} opts.halfOpenMax       Max test requests in HALF_OPEN (default 1)
   */
  constructor(opts = {}) {
    this.name = opts.name || 'default';
    this.failureThreshold = opts.failureThreshold || 5;
    this.cooldownMs = opts.cooldownMs || 30000;
    this.windowMs = opts.windowMs || 30000;
    this.halfOpenMax = opts.halfOpenMax || 1;

    this.state = STATE.CLOSED;
    this.failures = [];
    this.lastFailureTime = 0;
    this.halfOpenAttempts = 0;

    this._cooldownTimer = null;
  }

  /**
   * Check if the circuit allows a request.
   * @returns {boolean}
   */
  canExecute() {
    switch (this.state) {
      case STATE.CLOSED:
        return true;

      case STATE.OPEN: {
        // Check if cooldown has elapsed → transition to HALF_OPEN
        const elapsed = Date.now() - this.lastFailureTime;
        if (elapsed >= this.cooldownMs) {
          this._transition(STATE.HALF_OPEN);
          return true;
        }
        return false;
      }

      case STATE.HALF_OPEN:
        return this.halfOpenAttempts < this.halfOpenMax;

      default:
        return false;
    }
  }

  /**
   * Record a successful execution.
   */
  onSuccess() {
    if (this.state === STATE.HALF_OPEN) {
      logger.info(`Circuit ${this.name}: HALF_OPEN → CLOSED (success)`);
      this._transition(STATE.CLOSED);
    }
    // In CLOSED state, clear old failures
    this._pruneFailures();
  }

  /**
   * Record a failed execution.
   */
  onFailure() {
    const now = Date.now();
    this.failures.push(now);
    this.lastFailureTime = now;
    this._pruneFailures();

    if (this.state === STATE.HALF_OPEN) {
      logger.warn(`Circuit ${this.name}: HALF_OPEN → OPEN (test failed)`);
      this._transition(STATE.OPEN);
      return;
    }

    if (this.state === STATE.CLOSED && this.failures.length >= this.failureThreshold) {
      logger.warn(`Circuit ${this.name}: CLOSED → OPEN (threshold reached: ${this.failures.length})`);
      this._transition(STATE.OPEN);
    }
  }

  /**
   * Get current circuit state and stats.
   */
  getStatus() {
    this._pruneFailures();
    return {
      name: this.name,
      state: this.state,
      failures: this.failures.length,
      threshold: this.failureThreshold,
      lastFailure: this.lastFailureTime
        ? new Date(this.lastFailureTime).toISOString()
        : null,
    };
  }

  /**
   * Force-reset the circuit to CLOSED.
   */
  reset() {
    this._transition(STATE.CLOSED);
    logger.info(`Circuit ${this.name}: Force reset to CLOSED`);
  }

  /* --- Internal --- */

  _transition(newState) {
    this.state = newState;
    if (newState === STATE.CLOSED) {
      this.failures = [];
      this.halfOpenAttempts = 0;
    } else if (newState === STATE.HALF_OPEN) {
      this.halfOpenAttempts = 0;
    }
  }

  _pruneFailures() {
    const cutoff = Date.now() - this.windowMs;
    this.failures = this.failures.filter((t) => t > cutoff);
  }
}

/**
 * Execute a function with circuit breaker protection.
 *
 * @param {CircuitBreaker} breaker
 * @param {() => Promise<T>} fn          The async function to execute
 * @param {() => Promise<T>} fallbackFn  Fallback when circuit is open
 * @returns {Promise<T>}
 */
async function withCircuitBreaker(breaker, fn, fallbackFn) {
  if (!breaker.canExecute()) {
    logger.warn(`Circuit ${breaker.name} is OPEN — executing fallback`);
    if (fallbackFn) return fallbackFn();
    throw new Error(`Circuit ${breaker.name} is OPEN`);
  }

  try {
    const result = await fn();
    breaker.onSuccess();
    return result;
  } catch (err) {
    breaker.onFailure();
    throw err;
  }
}

module.exports = { CircuitBreaker, withCircuitBreaker, STATE };
