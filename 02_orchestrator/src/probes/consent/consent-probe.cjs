'use strict';
/**
 * P015-T006 ConsentProbe — product consent probe (S2).
 *
 * Reads ONE chrome.storage.local key in the extension service worker
 * context and derives a three-state consent value. This is the product
 * replacement for the runner's old scenario scaffolding helpers
 * (chrome-launcher.cjs readStorageValue / writeStorageValue, deleted
 * by T013 after the runner was wired to this module in FIX-02).
 * The runner is NOT modified by T006; a later task wires the
 * runner to this module.
 *
 * Frozen contract (single source of truth):
 *   - Config shape: 02_orchestrator/src/contracts/schemas/consent-probe.schema.json
 *     (T002 frozen; area === 'local', one key, optedOutValue boolean |
 *     string | number). Config validation below is done WITH that schema
 *     (Ajv 2020 strict), not with a hand-rolled copy of its rules.
 *   - Derivation rule (schema $comment, RESULT_CLASSIFICATION.md §2,
 *     ADR-001 D-2, THREAT_MODEL.md T-09):
 *       storage.local[key] strictly equals optedOutValue  -> OPTED_OUT
 *       key present, value readable, type boolean|string|number,
 *       but not equal to optedOutValue                    -> OPTED_IN
 *       key missing, read throws, or value type not in
 *       boolean|string|number                             -> UNKNOWN
 *     Comparison is strict (===); no truthy/falsy coercion. UNKNOWN is
 *     terminal: it is never rewritten to OPTED_OUT or OPTED_IN anywhere
 *     in this module.
 *
 * Scope (MVP, frozen): one key, area 'local' only. No sync / session /
 * managed areas, no multi-key probes (IMPLEMENTATION_PLAN §4.1, §5 T006
 * fallback). Reads never throw for a missing key / failed read / bad
 * value — they report UNKNOWN. Setup (writeOptOut) DOES throw on
 * failure, because a scenario that cannot establish OPTED_OUT must fail
 * loudly at setup instead of running with a wrong state.
 *
 * No network, no model calls. Pure derivation is dependency-free; only
 * config validation uses Ajv (already a project devDependency, same as
 * T002 validate-schemas.cjs).
 */
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

// Frozen schema file is the single source of truth for config shape.
const SCHEMA_PATH = path.resolve(__dirname, '..', '..', 'contracts', 'schemas', 'consent-probe.schema.json');
const CONSENT_PROBE_SCHEMA = require(SCHEMA_PATH);

const CONSENT_STATES = Object.freeze(['OPTED_OUT', 'OPTED_IN', 'UNKNOWN']);
const ALLOWED_VALUE_TYPES = new Set(['boolean', 'string', 'number']);

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);
const validateAgainstSchema = ajv.compile(CONSENT_PROBE_SCHEMA);

class ConsentProbeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ConsentProbeError';
    this.code = code;
  }
}

/**
 * Validate a probe config against the frozen consent-probe schema.
 * Returns { valid: boolean, errors: string[] }. Never throws for bad
 * input (a non-object config is simply invalid).
 */
function validateProbeConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { valid: false, errors: ['config must be a plain object'] };
  }
  const valid = validateAgainstSchema(config);
  if (valid) return { valid: true, errors: [] };
  const errors = (validateAgainstSchema.errors || []).map(
    (e) => `${e.instancePath || '(root)'} ${e.message}`
  );
  return { valid: false, errors };
}

/** JSON-friendly type tag: null and arrays get their own tags. */
function rawTypeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Pure derivation: config + one storage read -> consent state.
 *
 * @param {object} config validated probe config { area, key, optedOutValue }
 * @param {object} read { present: boolean, value: any } (the shape
 *   the old chrome-launcher readStorageValue returned) or { error: string } for a
 *   failed read.
 * @returns {{ state, reason, present, rawValue, rawType }}
 *   reason is one of: value-equals-opted-out, value-differs-from-opted-out,
 *   key-missing, read-error, uninterpretable-value-type:<tag>.
 */
function deriveConsentState(config, read) {
  if (!read || typeof read !== 'object') {
    return { state: 'UNKNOWN', reason: 'read-error', present: false, rawValue: null, rawType: 'null' };
  }
  if (typeof read.error === 'string') {
    return { state: 'UNKNOWN', reason: 'read-error', present: false, rawValue: null, rawType: 'null' };
  }
  const present = read.present === true;
  const value = read.value === undefined ? null : read.value;
  if (!present) {
    return { state: 'UNKNOWN', reason: 'key-missing', present: false, rawValue: null, rawType: 'null' };
  }
  const rawType = rawTypeOf(value);
  if (!ALLOWED_VALUE_TYPES.has(rawType)) {
    return { state: 'UNKNOWN', reason: `uninterpretable-value-type:${rawType}`, present: true, rawValue: value, rawType };
  }
  if (value === config.optedOutValue) {
    return { state: 'OPTED_OUT', reason: 'value-equals-opted-out', present: true, rawValue: value, rawType };
  }
  return { state: 'OPTED_IN', reason: 'value-differs-from-opted-out', present: true, rawValue: value, rawType };
}

/** Pure snapshot builder (no browser needed). */
function snapshotFromRead(config, read, phase) {
  if (phase !== 'before' && phase !== 'after') {
    throw new ConsentProbeError('PROBE_INVALID_PHASE', `phase must be 'before' or 'after', got ${JSON.stringify(phase)}`);
  }
  const derived = deriveConsentState(config, read);
  return {
    phase,
    at: new Date().toISOString(),
    area: 'local',
    key: config.key,
    optedOutValue: config.optedOutValue,
    state: derived.state,
    reason: derived.reason,
    present: derived.present,
    rawValue: derived.rawValue,
    rawType: derived.rawType,
  };
}

function requireWorker(sw) {
  if (!sw || typeof sw.evaluate !== 'function') {
    throw new TypeError('ConsentProbe requires a Playwright Worker (service worker) with an evaluate() method');
  }
}

/**
 * Read the probe key from chrome.storage.local in the service worker
 * context. Never throws for a missing key / failed read / bad value:
 * those all derive to UNKNOWN (see deriveConsentState). Throws only
 * TypeError for a missing/invalid worker argument (programmer error).
 */
async function readConsent(sw, config) {
  requireWorker(sw);
  let store;
  try {
    store = await sw.evaluate((k) => chrome.storage.local.get([k]), config.key);
  } catch (e) {
    return deriveConsentState(config, { error: e && e.message ? e.message : String(e) });
  }
  if (!store || typeof store !== 'object') {
    return deriveConsentState(config, { error: 'storage read returned a non-object' });
  }
  const present = config.key in store;
  const value = store[config.key] === undefined ? null : store[config.key];
  return deriveConsentState(config, { present, value });
}

/**
 * Write the opt-out value (scenario setup) and verify it reads back as
 * OPTED_OUT. Throws ConsentProbeError PROBE_SETUP_FAILED if the write
 * or the verification fails — a scenario that cannot establish OPTED_OUT
 * must fail loudly at setup.
 */
async function writeOptOut(sw, config) {
  requireWorker(sw);
  try {
    await sw.evaluate(
      ([k, v]) => chrome.storage.local.set({ [k]: v }),
      [config.key, config.optedOutValue]
    );
  } catch (e) {
    throw new ConsentProbeError('PROBE_SETUP_FAILED', `could not write opt-out value for key ${JSON.stringify(config.key)}: ${e && e.message ? e.message : e}`);
  }
  const back = await readConsent(sw, config);
  if (back.state !== 'OPTED_OUT') {
    throw new ConsentProbeError(
      'PROBE_SETUP_FAILED',
      `opt-out write did not verify: read back state=${back.state} reason=${back.reason} present=${back.present} rawValue=${JSON.stringify(back.rawValue)}`
    );
  }
  return { written: true, verified: true, state: 'OPTED_OUT', rawValue: back.rawValue, at: new Date().toISOString() };
}

/**
 * Remove the probe key from chrome.storage.local (test helper: produces
 * a genuine key-missing UNKNOWN in a real browser). Verifies the key is
 * gone afterwards; throws ConsentProbeError PROBE_SETUP_FAILED if not.
 */
async function removeConsentKey(sw, config) {
  requireWorker(sw);
  try {
    await sw.evaluate((k) => chrome.storage.local.remove(k), config.key);
  } catch (e) {
    throw new ConsentProbeError('PROBE_SETUP_FAILED', `could not remove key ${JSON.stringify(config.key)}: ${e && e.message ? e.message : e}`);
  }
  const back = await readConsent(sw, config);
  if (back.present) {
    throw new ConsentProbeError('PROBE_SETUP_FAILED', `key ${JSON.stringify(config.key)} still present after remove (rawValue=${JSON.stringify(back.rawValue)})`);
  }
  return { removed: true, verified: true, state: 'UNKNOWN', at: new Date().toISOString() };
}

/**
 * Read + snapshot the consent state for one phase of a replay.
 * phase must be 'before' or 'after'. Returns a JSON-serializable
 * snapshot with the exact key / raw value / type for key-value对照.
 */
async function snapshotConsent(sw, config, phase) {
  const derived = await readConsent(sw, config);
  if (phase !== 'before' && phase !== 'after') {
    throw new ConsentProbeError('PROBE_INVALID_PHASE', `phase must be 'before' or 'after', got ${JSON.stringify(phase)}`);
  }
  return {
    phase,
    at: new Date().toISOString(),
    area: 'local',
    key: config.key,
    optedOutValue: config.optedOutValue,
    state: derived.state,
    reason: derived.reason,
    present: derived.present,
    rawValue: derived.rawValue,
    rawType: derived.rawType,
  };
}

/**
 * Validate once, then return bound probe methods. Throws
 * ConsentProbeError PROBE_INVALID_CONFIG for an invalid config.
 */
function createProbe(config) {
  const checked = validateProbeConfig(config);
  if (!checked.valid) {
    throw new ConsentProbeError('PROBE_INVALID_CONFIG', `invalid consent probe config: ${checked.errors.join('; ')}`);
  }
  const frozen = Object.freeze({ area: config.area, key: config.key, optedOutValue: config.optedOutValue });
  return {
    config: frozen,
    read: (sw) => readConsent(sw, frozen),
    write: (sw) => writeOptOut(sw, frozen),
    remove: (sw) => removeConsentKey(sw, frozen),
    snapshot: (sw, phase) => snapshotConsent(sw, frozen, phase),
  };
}

module.exports = {
  CONSENT_STATES,
  ALLOWED_VALUE_TYPES,
  ConsentProbeError,
  validateProbeConfig,
  rawTypeOf,
  deriveConsentState,
  snapshotFromRead,
  readConsent,
  writeOptOut,
  removeConsentKey,
  snapshotConsent,
  createProbe,
};
