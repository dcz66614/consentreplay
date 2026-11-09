'use strict';
/**
 * P015-T006 unit tests for ConsentProbe.
 *
 * Pure derivation + config validation + mocked service-worker paths.
 * No real Chrome, no network, no model calls.
 *
 * Usage:
 *   node 02_orchestrator/src/probes/consent/test-unit.cjs [consent]
 *   npm run test:unit -- consent   (via the importer test-unit.cjs
 *                                    dispatcher, which requires this file)
 *
 * Exit code: 0 = all pass; 1 = any failure; 2 = usage error.
 * Conventions (same as T002 test-contracts / T004 test-unit): PASS/FAIL
 * lines with a counter summary; exit non-zero on ANY failure.
 */
const {
  CONSENT_STATES,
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
} = require('./consent-probe.cjs');

const args = process.argv.slice(2);
const FILTER = args.find((a) => !a.startsWith('--'));
if (FILTER && FILTER !== 'consent' && FILTER !== 'all') {
  console.error('usage: node test-unit.cjs [consent]');
  process.exit(2);
}

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, label, detail) {
  if (cond) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function expectProbeError(fnOrPromise, code, label) {
  return Promise.resolve()
    .then(() => fnOrPromise)
    .then(
      () => check(false, label, `expected ConsentProbeError ${code}, but no error was thrown`),
      (e) => check(e instanceof ConsentProbeError && e.code === code, label, `expected ${code}, got ${e && e.code ? e.code : String(e)}`)
    );
}

/** Mock Playwright Worker: executes the probe's evaluate() closures against an in-memory chrome.storage.local. */
function makeMockSw(initial) {
  const store = new Map(Object.entries(initial || {}));
  const fakeChrome = {
    storage: {
      local: {
        get: async (keys) => {
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) if (store.has(k)) out[k] = store.get(k);
          return out;
        },
        set: async (obj) => {
          for (const [k, v] of Object.entries(obj)) {
            if (v === undefined) store.delete(k);
            else store.set(k, v);
          }
        },
        remove: async (k) => {
          store.delete(k);
        },
      },
    },
  };
  return {
    _store: store,
    evaluate: async (fn, arg) => {
      const prev = global.chrome;
      global.chrome = fakeChrome;
      try {
        return await fn(arg);
      } finally {
        global.chrome = prev;
      }
    },
  };
}

/** Mock Worker whose evaluate() always throws (dead service worker). */
function makeDeadSw() {
  return { evaluate: async () => { throw new Error('Evaluation failed: service worker not found'); } };
}

/** Mock Worker whose storage.get throws (permission denied). */
function makeDenyingSw() {
  return {
    evaluate: async (fn, arg) => {
      const prev = global.chrome;
      global.chrome = {
        storage: { local: { get: async () => { throw new Error('Permission denied'); }, set: async () => {}, remove: async () => {} } },
      };
      try {
        return await fn(arg);
      } finally {
        global.chrome = prev;
      }
    },
  };
}

/** Mock Worker whose set/remove are no-ops (write never sticks). */
function makeNoOpSw() {
  const store = new Map();
  return {
    evaluate: async (fn, arg) => {
      const prev = global.chrome;
      global.chrome = {
        storage: {
          local: {
            get: async (keys) => {
              const out = {};
              for (const k of (Array.isArray(keys) ? keys : [keys])) if (store.has(k)) out[k] = store.get(k);
              return out;
            },
            set: async () => {},
            remove: async () => {},
          },
        },
      };
      try {
        return await fn(arg);
      } finally {
        global.chrome = prev;
      }
    },
  };
}

/** Mock Worker whose remove is a no-op but whose storage already holds a key (remove never sticks). */
function makeStickySw(initial) {
  const store = new Map(Object.entries(initial || {}));
  return {
    evaluate: async (fn, arg) => {
      const prev = global.chrome;
      global.chrome = {
        storage: {
          local: {
            get: async (keys) => {
              const out = {};
              for (const k of (Array.isArray(keys) ? keys : [keys])) if (store.has(k)) out[k] = store.get(k);
              return out;
            },
            set: async (obj) => {
              for (const [k, v] of Object.entries(obj)) store.set(k, v);
            },
            remove: async () => {},
          },
        },
      };
      try {
        return await fn(arg);
      } finally {
        global.chrome = prev;
      }
    },
  };
}

const CFG_BOOL = { area: 'local', key: 'telemetryEnabled', optedOutValue: false };
const CFG_STR = { area: 'local', key: 'telemetryEnabled', optedOutValue: 'off' };
const CFG_NUM = { area: 'local', key: 'telemetryEnabled', optedOutValue: 0 };
const CFG_EMPTY_STR = { area: 'local', key: 'telemetryEnabled', optedOutValue: '' };

async function run() {
  // ---------- 1. Config validation (frozen schema) ----------
  check(validateProbeConfig(CFG_BOOL).valid, 'config: boolean optedOutValue is valid');
  check(validateProbeConfig(CFG_STR).valid, 'config: string optedOutValue is valid');
  check(validateProbeConfig(CFG_NUM).valid, 'config: number optedOutValue is valid');
  check(validateProbeConfig(CFG_EMPTY_STR).valid, 'config: empty-string optedOutValue is valid');
  check(validateProbeConfig({ area: 'local', key: 'k'.repeat(256), optedOutValue: false }).valid, 'config: 256-char key is valid');
  check(!validateProbeConfig({ area: 'sync', key: 'telemetryEnabled', optedOutValue: false }).valid, 'config: area sync is rejected');
  check(!validateProbeConfig({ key: 'telemetryEnabled', optedOutValue: false }).valid, 'config: missing area is rejected');
  check(!validateProbeConfig({ area: 'local', key: '', optedOutValue: false }).valid, 'config: empty key is rejected');
  check(!validateProbeConfig({ area: 'local', key: 'k'.repeat(257), optedOutValue: false }).valid, 'config: 257-char key is rejected');
  check(!validateProbeConfig({ area: 'local', key: 'telemetryEnabled', optedOutValue: {} }).valid, 'config: object optedOutValue is rejected');
  check(!validateProbeConfig({ area: 'local', key: 'telemetryEnabled', optedOutValue: [] }).valid, 'config: array optedOutValue is rejected');
  check(!validateProbeConfig({ area: 'local', key: 'telemetryEnabled', optedOutValue: null }).valid, 'config: null optedOutValue is rejected');
  check(!validateProbeConfig({ area: 'local', key: 'telemetryEnabled' }).valid, 'config: missing optedOutValue is rejected');
  check(!validateProbeConfig({ area: 'local', key: 'telemetryEnabled', optedOutValue: false, extra: 1 }).valid, 'config: extra property is rejected (additionalProperties false)');
  check(!validateProbeConfig(null).valid, 'config: null config is rejected');
  check(!validateProbeConfig([]).valid, 'config: array config is rejected');
  check(!validateProbeConfig('local').valid, 'config: string config is rejected');
  check(validateProbeConfig(CFG_BOOL).errors.length === 0, 'config: valid config has no errors');
  check(validateProbeConfig({ area: 'sync', key: 'x', optedOutValue: false }).errors.length > 0, 'config: invalid config reports errors');

  // ---------- 2. rawTypeOf ----------
  check(rawTypeOf(null) === 'null', 'rawTypeOf: null -> null');
  check(rawTypeOf([1]) === 'array', 'rawTypeOf: array -> array');
  check(rawTypeOf('x') === 'string', 'rawTypeOf: string');
  check(rawTypeOf(0) === 'number', 'rawTypeOf: number');
  check(rawTypeOf(false) === 'boolean', 'rawTypeOf: boolean');
  check(rawTypeOf({}) === 'object', 'rawTypeOf: object');
  check(rawTypeOf(undefined) === 'undefined', 'rawTypeOf: undefined');

  // ---------- 3. Derivation matrix, optedOutValue=false ----------
  let d = deriveConsentState(CFG_BOOL, { present: false, value: null });
  check(d.state === 'UNKNOWN' && d.reason === 'key-missing' && d.present === false, 'derive: missing key -> UNKNOWN key-missing');
  d = deriveConsentState(CFG_BOOL, { present: false, value: false });
  check(d.state === 'UNKNOWN' && d.reason === 'key-missing', 'derive: present=false wins over value (UNKNOWN)');
  d = deriveConsentState(CFG_BOOL, { present: true, value: false });
  check(d.state === 'OPTED_OUT' && d.reason === 'value-equals-opted-out' && d.rawValue === false && d.rawType === 'boolean', 'derive: false === false -> OPTED_OUT');
  d = deriveConsentState(CFG_BOOL, { present: true, value: true });
  check(d.state === 'OPTED_IN' && d.reason === 'value-differs-from-opted-out', 'derive: true vs false -> OPTED_IN');
  d = deriveConsentState(CFG_BOOL, { present: true, value: 0 });
  check(d.state === 'OPTED_IN', 'derive: 0 vs false is OPTED_IN (strict ===, no falsy coercion)');
  d = deriveConsentState(CFG_BOOL, { present: true, value: 'false' });
  check(d.state === 'OPTED_IN', 'derive: "false" (string) vs false is OPTED_IN (strict ===)');
  d = deriveConsentState(CFG_BOOL, { present: true, value: '' });
  check(d.state === 'OPTED_IN', 'derive: "" vs false is OPTED_IN (strict ===)');
  d = deriveConsentState(CFG_BOOL, { present: true, value: null });
  check(d.state === 'UNKNOWN' && d.reason === 'uninterpretable-value-type:null', 'derive: null value -> UNKNOWN uninterpretable');
  d = deriveConsentState(CFG_BOOL, { present: true, value: undefined });
  check(d.state === 'UNKNOWN' && d.reason.startsWith('uninterpretable-value-type:'), 'derive: undefined value -> UNKNOWN uninterpretable');
  d = deriveConsentState(CFG_BOOL, { present: true, value: {} });
  check(d.state === 'UNKNOWN' && d.reason === 'uninterpretable-value-type:object', 'derive: object value -> UNKNOWN uninterpretable');
  d = deriveConsentState(CFG_BOOL, { present: true, value: [1, 2] });
  check(d.state === 'UNKNOWN' && d.reason === 'uninterpretable-value-type:array', 'derive: array value -> UNKNOWN uninterpretable');
  d = deriveConsentState(CFG_BOOL, { error: 'boom' });
  check(d.state === 'UNKNOWN' && d.reason === 'read-error' && d.present === false, 'derive: read error -> UNKNOWN read-error');
  d = deriveConsentState(CFG_BOOL, null);
  check(d.state === 'UNKNOWN' && d.reason === 'read-error', 'derive: null read -> UNKNOWN read-error');

  // ---------- 4. Derivation with string / number / empty-string opt-outs ----------
  check(deriveConsentState(CFG_STR, { present: true, value: 'off' }).state === 'OPTED_OUT', 'derive: "off" === "off" -> OPTED_OUT');
  check(deriveConsentState(CFG_STR, { present: true, value: 'on' }).state === 'OPTED_IN', 'derive: "on" vs "off" -> OPTED_IN');
  check(deriveConsentState(CFG_STR, { present: true, value: '' }).state === 'OPTED_IN', 'derive: "" vs "off" -> OPTED_IN');
  check(deriveConsentState(CFG_NUM, { present: true, value: 0 }).state === 'OPTED_OUT', 'derive: 0 === 0 -> OPTED_OUT');
  check(deriveConsentState(CFG_NUM, { present: true, value: '0' }).state === 'OPTED_IN', 'derive: "0" vs 0 -> OPTED_IN (strict ===)');
  check(deriveConsentState(CFG_NUM, { present: true, value: 1 }).state === 'OPTED_IN', 'derive: 1 vs 0 -> OPTED_IN');
  check(deriveConsentState(CFG_NUM, { present: true, value: false }).state === 'OPTED_IN', 'derive: false vs 0 -> OPTED_IN (strict ===)');
  check(deriveConsentState(CFG_EMPTY_STR, { present: true, value: '' }).state === 'OPTED_OUT', 'derive: "" === "" -> OPTED_OUT');
  check(deriveConsentState(CFG_EMPTY_STR, { present: true, value: 'x' }).state === 'OPTED_IN', 'derive: "x" vs "" -> OPTED_IN');

  // ---------- 5. Snapshot shape ----------
  const snap = snapshotFromRead(CFG_BOOL, { present: true, value: false }, 'before');
  check(
    snap.phase === 'before' && snap.area === 'local' && snap.key === 'telemetryEnabled' &&
    snap.optedOutValue === false && snap.state === 'OPTED_OUT' && snap.present === true &&
    snap.rawValue === false && snap.rawType === 'boolean' && typeof snap.at === 'string',
    'snapshot: before snapshot carries exact key/value/type/state'
  );
  const snapJson = JSON.parse(JSON.stringify(snap));
  check(snapJson.state === 'OPTED_OUT' && snapJson.rawValue === false, 'snapshot: JSON round-trip preserves state and raw value');
  const snapUnknown = snapshotFromRead(CFG_BOOL, { present: false, value: null }, 'after');
  check(snapUnknown.state === 'UNKNOWN' && snapUnknown.phase === 'after' && snapUnknown.present === false, 'snapshot: UNKNOWN is never rewritten (key-missing stays UNKNOWN)');
  await expectProbeError(
    Promise.resolve().then(() => snapshotFromRead(CFG_BOOL, { present: true, value: false }, 'middle')),
    'PROBE_INVALID_PHASE',
    'snapshot: bad phase throws PROBE_INVALID_PHASE'
  );

  // ---------- 6. createProbe ----------
  const probe = createProbe(CFG_BOOL);
  check(Object.isFrozen(probe.config) && probe.config.key === 'telemetryEnabled', 'createProbe: config frozen with exact key');
  check(typeof probe.read === 'function' && typeof probe.write === 'function' && typeof probe.remove === 'function' && typeof probe.snapshot === 'function', 'createProbe: bound methods exist');
  check(CONSENT_STATES.join(',') === 'OPTED_OUT,OPTED_IN,UNKNOWN', 'createProbe: CONSENT_STATES has exactly the three states');
  await expectProbeError(
    Promise.resolve().then(() => createProbe({ area: 'sync', key: 'x', optedOutValue: false })),
    'PROBE_INVALID_CONFIG',
    'createProbe: invalid config throws PROBE_INVALID_CONFIG'
  );

  // ---------- 7. Mocked service worker (async paths, no real Chrome) ----------
  const sw = makeMockSw({});
  let r = await readConsent(sw, CFG_BOOL);
  check(r.state === 'UNKNOWN' && r.reason === 'key-missing', 'mock-sw: fresh storage -> UNKNOWN key-missing');
  const w = await writeOptOut(sw, CFG_BOOL);
  check(w.written === true && w.verified === true && w.state === 'OPTED_OUT' && w.rawValue === false, 'mock-sw: writeOptOut writes false and verifies OPTED_OUT');
  r = await readConsent(sw, CFG_BOOL);
  check(r.state === 'OPTED_OUT' && r.rawValue === false && r.rawType === 'boolean', 'mock-sw: read after write -> OPTED_OUT, exact value false');
  await sw.evaluate(([k, v]) => chrome.storage.local.set({ [k]: v }), ['telemetryEnabled', true]);
  r = await readConsent(sw, CFG_BOOL);
  check(r.state === 'OPTED_IN' && r.rawValue === true, 'mock-sw: write true -> OPTED_IN');
  await sw.evaluate(([k, v]) => chrome.storage.local.set({ [k]: v }), ['telemetryEnabled', { blocked: true }]);
  r = await readConsent(sw, CFG_BOOL);
  check(r.state === 'UNKNOWN' && r.reason === 'uninterpretable-value-type:object', 'mock-sw: object value -> UNKNOWN uninterpretable (never guessed)');
  const rem = await removeConsentKey(sw, CFG_BOOL);
  check(rem.removed === true && rem.verified === true && rem.state === 'UNKNOWN', 'mock-sw: removeConsentKey removes key, verifies gone');
  r = await readConsent(sw, CFG_BOOL);
  check(r.state === 'UNKNOWN' && r.reason === 'key-missing' && r.present === false, 'mock-sw: read after remove -> UNKNOWN key-missing');
  const s2 = await snapshotConsent(sw, CFG_BOOL, 'after');
  check(s2.phase === 'after' && s2.state === 'UNKNOWN' && s2.key === 'telemetryEnabled' && s2.optedOutValue === false, 'mock-sw: snapshotConsent after remove -> UNKNOWN snapshot with exact key');
  await writeOptOut(sw, CFG_BOOL);
  const s3 = await snapshotConsent(sw, CFG_BOOL, 'before');
  check(s3.phase === 'before' && s3.state === 'OPTED_OUT' && s3.rawValue === false, 'mock-sw: snapshotConsent after rewrite -> OPTED_OUT before-snapshot');

  // Dead / denying / no-op workers.
  const dead = makeDeadSw();
  r = await readConsent(dead, CFG_BOOL);
  check(r.state === 'UNKNOWN' && r.reason === 'read-error', 'mock-sw: dead worker evaluate throws -> UNKNOWN read-error (no crash)');
  const denying = makeDenyingSw();
  r = await readConsent(denying, CFG_BOOL);
  check(r.state === 'UNKNOWN' && r.reason === 'read-error', 'mock-sw: permission-denied read -> UNKNOWN read-error');
  const noop = makeNoOpSw();
  await expectProbeError(writeOptOut(noop, CFG_BOOL), 'PROBE_SETUP_FAILED', 'mock-sw: write that never sticks throws PROBE_SETUP_FAILED');
  const sticky = makeStickySw({ telemetryEnabled: false });
  await expectProbeError(removeConsentKey(sticky, CFG_BOOL), 'PROBE_SETUP_FAILED', 'mock-sw: remove that never sticks throws PROBE_SETUP_FAILED');
  await expectProbeError(snapshotConsent(sw, CFG_BOOL, 'middle'), 'PROBE_INVALID_PHASE', 'mock-sw: snapshotConsent bad phase throws PROBE_INVALID_PHASE');

  // Argument validation (programmer errors throw TypeError, not UNKNOWN).
  let threwTypeError = false;
  try {
    await readConsent(null, CFG_BOOL);
  } catch (e) {
    threwTypeError = e instanceof TypeError;
  }
  check(threwTypeError, 'mock-sw: readConsent(null worker) throws TypeError');
  threwTypeError = false;
  try {
    await writeOptOut({}, CFG_BOOL);
  } catch (e) {
    threwTypeError = e instanceof TypeError;
  }
  check(threwTypeError, 'mock-sw: writeOptOut(worker without evaluate) throws TypeError');

  // Bound probe methods end-to-end on the mock.
  const sw2 = makeMockSw({});
  await probe.write(sw2);
  const pr = await probe.read(sw2);
  check(pr.state === 'OPTED_OUT', 'mock-sw: createProbe bound write+read -> OPTED_OUT');
  const ps = await probe.snapshot(sw2, 'after');
  check(ps.phase === 'after' && ps.state === 'OPTED_OUT', 'mock-sw: createProbe bound snapshot -> OPTED_OUT after-snapshot');

  console.log(`\ntest:unit (consent) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
    return 1;
  }
  return 0;
}

module.exports = { run };

if (require.main === module) {
  run()
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error('FATAL', e);
      process.exit(2);
    });
}
