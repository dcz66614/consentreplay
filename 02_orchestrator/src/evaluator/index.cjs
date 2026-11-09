'use strict';
/**
 * P015-T009 DeterministicEvaluator — public API.
 * Re-exports the product evaluator and its pure helpers.
 */
const { evaluate, deriveInputs, checkCrossField, CONSENT_STATES } = require('./deterministic-evaluator.cjs');

module.exports = { evaluate, deriveInputs, checkCrossField, CONSENT_STATES };
