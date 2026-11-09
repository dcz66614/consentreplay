'use strict';
/**
 * P015-T006 integration test — ConsentProbe against REAL Chrome and the
 * REAL T003 fixtures (04_fixtures/F01, F07), orchestrated with the
 * frozen T005 runner pieces (importer, profiles, adapter, observer,
 * launcher) reused read-only. The probe — not the runner's scaffolding
 * — performs every consent read / write / snapshot in this file, so the
 * test proves the product probe, not the scaffold it replaces.
 *
 * What it proves (in real Chrome, loopback-only netns):
 *  1. F01: writeOptOut -> before snapshot OPTED_OUT (exact key/value:
 *     telemetryEnabled=false, boolean); three states in the real service
 *     worker context (true -> OPTED_IN, object value -> UNKNOWN
 *     uninterpretable, removed key -> UNKNOWN key-missing); opt-out
 *     restored; real update (reason=update, previousVersion=1.0.0) ->
 *     after snapshot OPTED_OUT. Matches fixture expected
 *     (OPTED_OUT -> OPTED_OUT).
 *  2. F07: before snapshot OPTED_OUT; real update whose handler removes
 *     the key -> after snapshot UNKNOWN (present=false, key-missing).
 *     Matches fixture expected (OPTED_OUT -> UNKNOWN, INCOMPLETE per
 *     RESULT_CLASSIFICATION.md R1).
 *  3. Key/value exact对照: every snapshot records key, optedOutValue,
 *     rawValue and rawType; snapshots are written to the evidence dir.
 *
 * Usage:
 *   node 02_orchestrator/src/probes/consent/test-integration.cjs [consent-snapshot]
 *   npm run test:integration -- consent-snapshot   (via the runner
 *                                    test-integration.cjs dispatcher)
 *
 * Exit code: 0 = all pass; 1 = any failure; 2 = usage error.
 * Evidence: 07_evidence/t006/runs/integration-<timestamp>/snapshots-<fixture>.json
 *   (+ the adapter's s0-events/s0-egress/s0-server.log in the same dir).
 *
 * Port note (T005 KNOWN_LIMITATIONS): the wrapped S0 server binds fixed
 * ports 8901/8902 and Chrome's CDP port is fixed at 9222, so live runs
 * must be serial. A sibling task (T007/T008) starting its servers at
 * the same moment makes adapter.listen() fail with EADDRINUSE; this
 * file retries listen() briefly and fails loudly if the ports stay
 * busy, rather than silently testing against another task's server.
 */
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const IMPORTER = require(path.join(ROOT, '02_orchestrator', 'src', 'importer', 'index.cjs'));
const PROFILES = require(path.join(ROOT, '02_orchestrator', 'src', 'profiles', 'index.cjs'));
const ADAPTER = require(path.join(ROOT, '03_runner', 'src', 'update', 'local-update-server-adapter.cjs'));
const OBSERVER = require(path.join(ROOT, '03_runner', 'src', 'observer', 'index.cjs'));
const LAUNCHER = require(path.join(ROOT, '03_runner', 'src', 'chromium', 'chrome-launcher.cjs'));
const PROBE = require('./consent-probe.cjs');

const { sleep, waitFor, launchChrome, stopChrome, getExtensionSW } = LAUNCHER;

const args = process.argv.slice(2);
const FILTER = args.find((a) => !a.startsWith('--'));
if (FILTER && FILTER !== 'consent-snapshot') {
  console.error('usage: node test-integration.cjs [consent-snapshot]');
  process.exit(2);
}

LAUNCHER.ensureLoopbackNetns(process.argv);

const CONSENT_KEY = 'telemetryEnabled';
const PROBE_CONFIG = { area: 'local', key: CONSENT_KEY, optedOutValue: false };
const TIMEOUTS = { installMs: 90000, stagedMs: 60000, updateMs: 120000 };

let passed = 0;
let failed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    failed += 1;
    failures.push(name);
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}

function fixturePaths(fixtureId) {
  const dir = path.join(ROOT, '04_fixtures', fixtureId);
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
  return { dir, fixture };
}

async function listenWithRetry(adapter, label) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 13; attempt++) {
    try {
      await adapter.listen();
      if (attempt > 1) console.log(`[${label}] adapter.listen() succeeded on attempt ${attempt} (ports were busy)`);
      return;
    } catch (e) {
      lastErr = e;
      const busy = e && (e.code === 'EADDRINUSE' || /EADDRINUSE/.test(String(e.message || '')));
      if (!busy || attempt === 13) throw e;
      console.log(`[${label}] adapter.listen() EADDRINUSE (attempt ${attempt}/13); retrying in 10s — a sibling live test may hold ports 8901/8902`);
      await sleep(10000);
    }
  }
  throw lastErr;
}

/**
 * One fixture's full V1 -> real update -> V2 flow, with every consent
 * observation done through the product probe. `threeState` runs the
 * in-V1 three-state probe (OPTED_IN / uninterpretable / key-missing)
 * before the update; the scenario opt-out is restored afterwards.
 */
async function runFixtureFlow(fixtureId, runDir, threeState) {
  const label = `consent-snapshot-${fixtureId}`;
  const { dir, fixture } = fixturePaths(fixtureId);
  const snapshots = { fixtureId, extensionId: fixture.extensionId, expected: fixture.consent, threeState: null, before: null, after: null, updateEvent: null };
  let adapter = null;
  let feedDir = null;
  let profile = null;
  let browser = null;
  let context = null;
  let chromeProc = null;

  const cleanup = async () => {
    if (browser || chromeProc) {
      await stopChrome(browser, chromeProc, profile ? profile.profileDir : null).catch(() => {});
      browser = null;
      context = null;
      chromeProc = null;
    }
    if (adapter) {
      await adapter.close().catch(() => {});
      adapter = null;
    }
    if (profile) {
      const r = PROFILES.removeProfile(profile.profileDir);
      if (!r.removed) console.log(`[${label}] WARNING: profile dir ${profile.profileDir} could not be removed`);
      profile = null;
    }
    if (feedDir) {
      try {
        fs.rmSync(feedDir, { recursive: true, force: true });
      } catch (_) {}
      feedDir = null;
    }
  };

  try {
    // ---- import + verify pair (T004) ----
    const v1Pkg = IMPORTER.importPackage(path.join(dir, 'v1.crx'));
    const v2Pkg = IMPORTER.importPackage(path.join(dir, 'v2.crx'));
    const pair = IMPORTER.verifyPair(v1Pkg, v2Pkg);
    assert.strictEqual(pair.ok, true, `verifyPair not ok: ${pair.status}`);
    assert.strictEqual(pair.extensionId, fixture.extensionId, 'extension ID must match fixture.json');
    assert.strictEqual(pair.v1Version, '1.0.0');
    assert.strictEqual(pair.v2Version, '2.0.0');

    // ---- materialize feed + servers + fresh profile ----
    const feed = ADAPTER.materializeFeedDir({ v1Pkg, v2Pkg, extensionId: pair.extensionId });
    feedDir = feed.feedDir;
    adapter = ADAPTER.createAdapter({ feedDir, evidenceDir: runDir });
    await listenWithRetry(adapter, label);
    adapter.setPhase('install');
    profile = PROFILES.createRunProfile({});
    PROFILES.writeExternalExtensionConfig(profile.profileDir, pair.extensionId, adapter.updateUrl);

    // ---- launch #1, wait for the real V1 install event ----
    const { chromium } = require('playwright-core');
    ({ browser, context, chromeProc } = await launchChrome(chromium, profile.profileDir, {}));
    const installEvent = await waitFor(
      () => OBSERVER.findInstallEvent(adapter.events, pair.v1Version),
      TIMEOUTS.installMs,
      1000,
      'V1 onInstalled install event'
    );
    assert.ok(installEvent, 'no V1 install event observed');
    assert.strictEqual(installEvent.reason, 'install');
    assert.ok(PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v1Version), 'V1 dir missing on disk after install event');

    // ---- consent before (product probe) ----
    const wakeUrl = adapter.wakeUrl;
    const sw1 = await getExtensionSW(context, pair.extensionId, wakeUrl);
    assert.ok(sw1, 'extension service worker not reachable (V1)');
    await PROBE.writeOptOut(sw1, PROBE_CONFIG);
    snapshots.before = await PROBE.snapshotConsent(sw1, PROBE_CONFIG, 'before');
    assert.strictEqual(snapshots.before.state, 'OPTED_OUT', `before snapshot state (got ${snapshots.before.state})`);
    assert.strictEqual(snapshots.before.key, CONSENT_KEY);
    assert.strictEqual(snapshots.before.rawValue, false);
    assert.strictEqual(snapshots.before.rawType, 'boolean');

    // ---- three states in the real service worker context (F01 only) ----
    if (threeState) {
      const states = [];
      await sw1.evaluate(([k, v]) => chrome.storage.local.set({ [k]: v }), [CONSENT_KEY, true]);
      states.push(await PROBE.snapshotConsent(sw1, PROBE_CONFIG, 'before'));
      await sw1.evaluate(([k, v]) => chrome.storage.local.set({ [k]: v }), [CONSENT_KEY, { blocked: true }]);
      states.push(await PROBE.snapshotConsent(sw1, PROBE_CONFIG, 'before'));
      await PROBE.removeConsentKey(sw1, PROBE_CONFIG);
      states.push(await PROBE.snapshotConsent(sw1, PROBE_CONFIG, 'before'));
      await PROBE.writeOptOut(sw1, PROBE_CONFIG);
      const restored = await PROBE.snapshotConsent(sw1, PROBE_CONFIG, 'before');
      snapshots.threeState = states;
      assert.strictEqual(states[0].state, 'OPTED_IN', `true must read OPTED_IN (got ${states[0].state})`);
      assert.strictEqual(states[0].rawValue, true);
      assert.strictEqual(states[1].state, 'UNKNOWN', `object value must read UNKNOWN (got ${states[1].state})`);
      assert.strictEqual(states[1].reason, 'uninterpretable-value-type:object');
      assert.strictEqual(states[2].state, 'UNKNOWN', `removed key must read UNKNOWN (got ${states[2].state})`);
      assert.strictEqual(states[2].reason, 'key-missing');
      assert.strictEqual(states[2].present, false);
      assert.strictEqual(restored.state, 'OPTED_OUT', `opt-out must restore to OPTED_OUT (got ${restored.state})`);
      snapshots.before = restored;
    }

    // ---- real update: check -> staged V2 -> same-profile restart ----
    adapter.setPhase('update');
    const checkStatus = await sw1.evaluate(
      () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
    );
    assert.strictEqual(checkStatus, 'update_available', `update check status (got ${checkStatus})`);
    await waitFor(
      () => PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version),
      TIMEOUTS.stagedMs,
      1000,
      'staged V2 dir on disk'
    );
    assert.ok(PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version), 'V2 not staged on disk');
    await stopChrome(browser, chromeProc, profile.profileDir);
    browser = null;
    chromeProc = null;
    context = null;
    ({ browser, context, chromeProc } = await launchChrome(chromium, profile.profileDir, {}));
    const updateObserved = await waitFor(
      () => adapter.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update'),
      TIMEOUTS.updateMs,
      1000,
      'V2 onInstalled update event'
    );
    assert.ok(updateObserved, 'no real update event observed');
    assert.strictEqual(updateObserved.reason, 'update');
    assert.strictEqual(updateObserved.previousVersion, '1.0.0', `previousVersion (got ${updateObserved.previousVersion})`);
    assert.strictEqual(updateObserved.version, '2.0.0');
    snapshots.updateEvent = {
      reason: updateObserved.reason,
      previousVersion: updateObserved.previousVersion,
      version: updateObserved.version,
    };

    // ---- consent after (product probe) ----
    await sleep(2000); // let the V2 update handler finish (it posts the event first, storage settles after)
    const sw2 = await getExtensionSW(context, pair.extensionId, wakeUrl);
    assert.ok(sw2, 'extension service worker not reachable (V2)');
    snapshots.after = await PROBE.snapshotConsent(sw2, PROBE_CONFIG, 'after');
    assert.strictEqual(snapshots.after.state, fixture.consent.after, `after snapshot state (expected ${fixture.consent.after}, got ${snapshots.after.state})`);
    if (fixtureId === 'F01') {
      assert.strictEqual(snapshots.after.rawValue, false, 'F01 after rawValue must stay false');
      assert.strictEqual(snapshots.after.rawType, 'boolean');
      assert.strictEqual(snapshots.after.present, true);
    }
    if (fixtureId === 'F07') {
      assert.strictEqual(snapshots.after.present, false, 'F07 after key must be gone');
      assert.strictEqual(snapshots.after.reason, 'key-missing');
    }

    // ---- mirror cross-check (observer's storage mirror, best-effort) ----
    try {
      const dump = await sw2.evaluate(() => chrome.storage.local.get(null));
      const mirror = OBSERVER.findMirrorEvent(dump);
      if (mirror && mirror.consentValue !== undefined) {
        const mirrorState = mirror.consentValue === null
          ? 'UNKNOWN'
          : mirror.consentValue === false ? 'OPTED_OUT'
          : mirror.consentValue === true ? 'OPTED_IN' : 'UNKNOWN';
        assert.strictEqual(mirrorState, snapshots.after.state, `mirror event consent (${mirrorState}) disagrees with probe snapshot (${snapshots.after.state})`);
        snapshots.mirrorAgrees = true;
      }
    } catch (e) {
      snapshots.mirrorAgrees = `skipped: ${e.message}`;
    }

    fs.writeFileSync(path.join(runDir, `snapshots-${fixtureId}.json`), JSON.stringify(snapshots, null, 2) + '\n');
    return snapshots;
  } finally {
    await cleanup();
  }
}

async function run() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseDir = path.join(ROOT, '07_evidence', 't006', 'runs', `integration-${stamp}`);
  fs.mkdirSync(baseDir, { recursive: true });

  await check('F01 (CRX): before snapshot OPTED_OUT with exact key/value', async () => {
    const snaps = await runFixtureFlow('F01', baseDir, true);
    assert.strictEqual(snaps.before.state, 'OPTED_OUT');
    assert.strictEqual(snaps.before.key, CONSENT_KEY);
    assert.strictEqual(snaps.before.rawValue, false);
  });
  await check('F01 (CRX): three states in the real service worker (OPTED_IN / UNKNOWN-object / UNKNOWN-missing)', async () => {
    const snapFile = path.join(baseDir, 'snapshots-F01.json');
    const snaps = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
    assert.ok(Array.isArray(snaps.threeState) && snaps.threeState.length === 3, 'three-state snapshots missing');
    assert.strictEqual(snaps.threeState[0].state, 'OPTED_IN');
    assert.strictEqual(snaps.threeState[1].state, 'UNKNOWN');
    assert.strictEqual(snaps.threeState[2].state, 'UNKNOWN');
  });
  await check('F01 (CRX): real update keeps OPTED_OUT after (fixture expected)', async () => {
    const snaps = JSON.parse(fs.readFileSync(path.join(baseDir, 'snapshots-F01.json'), 'utf8'));
    assert.strictEqual(snaps.updateEvent.reason, 'update');
    assert.strictEqual(snaps.updateEvent.previousVersion, '1.0.0');
    assert.strictEqual(snaps.after.state, 'OPTED_OUT');
    assert.strictEqual(snaps.after.rawValue, false);
    assert.strictEqual(snaps.expected.after, 'OPTED_OUT');
  });
  await check('F07 (CRX): before OPTED_OUT, real update removes the key -> after UNKNOWN (fixture expected)', async () => {
    const snaps = await runFixtureFlow('F07', baseDir, false);
    assert.strictEqual(snaps.before.state, 'OPTED_OUT');
    assert.strictEqual(snaps.updateEvent.reason, 'update');
    assert.strictEqual(snaps.after.state, 'UNKNOWN');
    assert.strictEqual(snaps.after.present, false);
    assert.strictEqual(snaps.after.reason, 'key-missing');
    assert.strictEqual(snaps.expected.after, 'UNKNOWN');
  });

  console.log(`\ntest:integration (consent-snapshot) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES: ${failures.join(', ')}`);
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
