'use strict';
/**
 * P015-T008 CanaryGenerator — one unique synthetic canary per run.
 *
 * Contract (frozen, T002):
 *  - PROJECT_BOOK §9.4: each run uses one unpredictable synthetic
 *    string, e.g. `CRP_CANARY_<random>`; one canary group per run, never
 *    reused.
 *  - replay-scenario.schema.json: canaryText MUST match
 *    `^CRP_CANARY_[A-Za-z0-9+/_-]+$` (random segment: letters, digits,
 *    `+`, `/`, `_`, `-` only, so URL / Base64 detection can restore it
 *    unambiguously).
 *  - ADR-001 D-3: one local mock page + one canary group + one local
 *    sink; canary is used once and discarded, never reused.
 *  - THREAT_MODEL.md T-02/T-07: the sink checks raw / URL / Base64 /
 *    JSON-escaped encodings; this module provides the three encodings
 *    the positive control needs (raw, URL, Base64). It does NOT claim
 *    to cover every possible encoding — that limitation is frozen.
 *
 * Shape: `CRP_CANARY_<16 hex>+<16 hex>` — the same shape the T005
 * runner's `randomCanary('CRP_CANARY')` produces (128 bits of entropy
 * from node:crypto), so existing sink detection (S0 server, T003 live
 * checks, T005 positive control) matches it without changes.
 *
 * Uniqueness guarantee: each CanaryGenerator instance keeps a registry
 * of every canary it has issued in this process and refuses to issue
 * the same value twice (regenerates on the astronomically unlikely
 * collision). Uniqueness ACROSS processes / runs is provided by the
 * 128-bit randomness, not by the registry — the registry is a
 * defence-in-depth record, and the issued list is part of the run
 * evidence (see `issued()`).
 *
 * No network, no disk writes, no model calls. Pure node:crypto.
 */
const crypto = require('node:crypto');

const CANARY_PREFIX = 'CRP_CANARY';
const CANARY_PATTERN = /^CRP_CANARY_[A-Za-z0-9+/_-]+$/;

class CanaryError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CanaryError';
    this.code = 'CANARY_INVALID';
  }
}

function isValidCanary(value) {
  return typeof value === 'string' && CANARY_PATTERN.test(value);
}

function validateCanary(value, label) {
  if (!isValidCanary(value)) {
    throw new CanaryError(
      `${label || 'canary'} is not a valid canary (expected CRP_CANARY_<random>, ` +
        `random segment [A-Za-z0-9+/_-]+): ${JSON.stringify(value)}`
    );
  }
  return value;
}

function randomSegment() {
  const hex = () => crypto.randomBytes(8).toString('hex');
  return `${hex()}+${hex()}`;
}

class CanaryGenerator {
  constructor() {
    this.issued = new Set();
  }

  /**
   * Generate one fresh canary. Never returns a value this instance has
   * already issued. The returned value always matches CANARY_PATTERN.
   */
  generate() {
    let canary;
    do {
      canary = `${CANARY_PREFIX}_${randomSegment()}`;
    } while (this.issued.has(canary));
    this.issued.add(canary);
    return canary;
  }

  /** All canaries this instance has issued, in order (run evidence). */
  issuedList() {
    return [...this.issued];
  }

  /** True iff this instance issued this exact canary before. */
  hasIssued(canary) {
    return this.issued.has(canary);
  }
}

/**
 * The three encodings the sink checks for a canary (PROJECT_BOOK §9.4
 * and the T005 positive control: raw, URL-encoded, Base64). The
 * `base64` form is the standard Base64 of the UTF-8 bytes, exactly as
 * the S0 sink computes it (`Buffer.from(canary).toString('base64')`).
 */
function canaryEncodings(canary) {
  validateCanary(canary, 'canary');
  return {
    raw: canary,
    url: encodeURIComponent(canary),
    base64: Buffer.from(canary, 'utf8').toString('base64'),
  };
}

/** Default process-wide generator (convenience; tests use fresh instances). */
const defaultGenerator = new CanaryGenerator();

module.exports = {
  CANARY_PREFIX,
  CANARY_PATTERN,
  CanaryError,
  CanaryGenerator,
  isValidCanary,
  validateCanary,
  canaryEncodings,
  generateCanary: () => defaultGenerator.generate(),
  defaultGenerator,
};
