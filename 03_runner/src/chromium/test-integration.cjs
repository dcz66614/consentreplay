'use strict';
/**
 * P015-T005 integration test — real Chrome update replays.
 *
 * Usage:
 *   npm run test:integration -- update     (runs the update integration)
 *   npm run test:integration -- consent-snapshot   (P015-T006 consent probe snapshots, real Chrome + F01/F07)
 *   node 03_runner/src/chromium/test-integration.cjs [update|consent-snapshot]
 *
 * What it proves (in real Chrome, loopback-only netns):
 *  1. F01 (CRX inputs): full V1 -> real update -> V2 replay completes;
 *     the update event is real (reason=update, previousVersion=1.0.0,
 *     version=2.0.0); consent stays OPTED_OUT; both launches used the
 *     SAME profile dir; the profile is removed afterwards; instrumented
 *     SHAs equal original SHAs (CRX byte-copy); network isolation holds;
 *     the positive control passed; V2-phase local events exist (E8) and
 *     no sink-intercepted external event exists (E7 false).
 *  2. F08 (CRX inputs, update.available=false): no update event, no
 *     staged V2, replay still COMPLETE (absence by design).
 *  3. F01 directory inputs: the pack branch works (Chrome packer with
 *     the fixture key.pem), the packed CRX keeps the extension ID, and
 *     the replay completes.
 *
 * Exit code: 0 = all pass; 1 = any failure; 2 = usage error.
 * Evidence: 07_evidence/t005/runs/integration-<timestamp>/.
 */
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNNER = require('./chromium-replay-runner.cjs');
const LAUNCHER = require('./chrome-launcher.cjs');

const args = process.argv.slice(2);
const FILTER = args.find((a) => !a.startsWith('--'));
const ISOLATED = args.includes('--isolated');

LAUNCHER.ensureLoopbackNetns(process.argv);

if (FILTER && FILTER !== 'update' && FILTER !== 'consent-snapshot') {
  console.error('usage: node test-integration.cjs [update|consent-snapshot]');
  process.exit(2);
}

let passed = 0;
let failed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    failed++;
    failures.push(name);
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}

function fixturePaths(fixtureId) {
  const dir = path.join(ROOT, '04_fixtures', fixtureId);
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
  return { dir, fixture };
}

async function main() {
  if (FILTER === 'consent-snapshot') {
    // P015-T006: the consent probe's own integration test lives in
    // 02_orchestrator/src/probes/consent/test-integration.cjs. This
    // dispatcher only forwards to it (additive branch; the update
    // integration below is unchanged).
    const consent = require(path.join(ROOT, '02_orchestrator', 'src', 'probes', 'consent', 'test-integration.cjs'));
    process.exit(await consent.run());
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseDir = path.join(ROOT, '07_evidence', 't005', 'runs', `integration-${stamp}`);
  fs.mkdirSync(baseDir, { recursive: true });

  // --- 1. F01 via CRX ---
  const f01 = fixturePaths('F01');
  const run1Dir = path.join(baseDir, 'F01-crx');
  const r1 = await RUNNER.runReplay({
    runId: 'integration-F01-crx',
    fixtureId: 'F01',
    v1Path: path.join(f01.dir, 'v1.crx'),
    v2Path: path.join(f01.dir, 'v2.crx'),
    updateAvailable: f01.fixture.update.available,
    evidenceDir: run1Dir,
  });
  await check('F01 (CRX): replay COMPLETE', () => {
    assert.strictEqual(r1.replayStatus, 'COMPLETE', JSON.stringify(r1.findings));
  });
  await check('F01 (CRX): real update event observed', () => {
    assert.strictEqual(r1.updateEventObserved, true);
    assert.ok(r1.updateEvent);
    assert.strictEqual(r1.updateEvent.reason, 'update');
    assert.strictEqual(r1.updateEvent.previousVersion, '1.0.0');
    assert.strictEqual(r1.updateEvent.currentVersion, '2.0.0');
    assert.strictEqual(r1.updateEvent.observerInstrumented, true);
    assert.strictEqual(r1.updateEvent.extensionId, f01.fixture.extensionId);
  });
  await check('F01 (CRX): consent OPTED_OUT before and after', () => {
    assert.strictEqual(r1.consentBefore, 'OPTED_OUT');
    assert.strictEqual(r1.consentAfter, 'OPTED_OUT');
  });
  await check('F01 (CRX): both launches used the SAME profile dir', () => {
    assert.strictEqual(r1.launchProfileDirs.length, 2);
    assert.strictEqual(r1.launchProfileDirs[0], r1.launchProfileDirs[1]);
    assert.strictEqual(r1.launchProfileDirs[0], r1.profileDir);
  });
  await check('F01 (CRX): profile removed after the run', () => {
    assert.strictEqual(fs.existsSync(r1.profileDir), false);
  });
  await check('F01 (CRX): instrumented SHA == original SHA (no repackaging)', () => {
    assert.strictEqual(r1.v1InstrumentedSha256, r1.v1OriginalSha256);
    assert.strictEqual(r1.v2InstrumentedSha256, r1.v2OriginalSha256);
    assert.strictEqual(r1.v1OriginalSha256, f01.fixture.packages.v1.crxSha256);
    assert.strictEqual(r1.v2OriginalSha256, f01.fixture.packages.v2.crxSha256);
  });
  await check('F01 (CRX): isolation verified, control passed, trigger verified', () => {
    assert.strictEqual(r1.networkIsolationVerified, true, JSON.stringify(r1.isolation));
    assert.strictEqual(r1.canaryPositiveControlPassed, true);
    assert.strictEqual(r1.mockPageTriggerVerified, true);
  });
  await check('F01 (CRX): V2 local activity exists (E8) and no sink-intercepted external event (E7 false)', () => {
    const v2Local = r1.networkEvents.filter((e) => e.phase === 'V2' && e.redirectedToLocalSink === false);
    assert.ok(v2Local.length >= 1, `expected >=1 V2 local event, got ${v2Local.length}`);
    // FIX-02 (T013, ADR-002): E8 requires a V2 event ATTRIBUTED to the
    // extension — a page-attributed / unattributed V2 event does not
    // count. And every live event must carry an `initiator` field.
    const v2Ext = r1.networkEvents.filter((e) => e.phase === 'V2' && e.initiator === 'extension');
    assert.ok(v2Ext.length >= 1, `expected >=1 V2 event with initiator='extension', got ${v2Ext.length} (events: ${JSON.stringify(r1.networkEvents)})`);
    for (const e of r1.networkEvents) {
      assert.ok(['extension', 'page', 'unknown'].includes(e.initiator), `live event ${e.eventId} missing initiator: ${JSON.stringify(e)}`);
    }
    const sinkHits = r1.networkEvents.filter((e) => e.redirectedToLocalSink === true);
    assert.strictEqual(sinkHits.length, 0, `expected 0 sink-intercepted events, got ${JSON.stringify(sinkHits)}`);
  });

  // --- 2. F08 via CRX (designed absence) ---
  const f08 = fixturePaths('F08');
  const run2Dir = path.join(baseDir, 'F08-crx');
  const r2 = await RUNNER.runReplay({
    runId: 'integration-F08-crx',
    fixtureId: 'F08',
    v1Path: path.join(f08.dir, 'v1.crx'),
    v2Path: path.join(f08.dir, 'v2.crx'),
    updateAvailable: f08.fixture.update.available,
    evidenceDir: run2Dir,
  });
  await check('F08 (CRX): replay COMPLETE with designed absence of an update', () => {
    assert.strictEqual(f08.fixture.update.available, false);
    assert.strictEqual(r2.replayStatus, 'COMPLETE', JSON.stringify(r2.findings));
    assert.strictEqual(r2.updateEventObserved, false);
    assert.strictEqual(r2.updateEvent, null);
    assert.ok(r2.findings.some((f) => f.includes('as designed')));
  });
  await check('F08 (CRX): consent OPTED_OUT, profile removed', () => {
    assert.strictEqual(r2.consentBefore, 'OPTED_OUT');
    assert.strictEqual(r2.consentAfter, 'OPTED_OUT');
    assert.strictEqual(fs.existsSync(r2.profileDir), false);
  });

  // --- 3. F01 via directories (pack branch) ---
  const run3Dir = path.join(baseDir, 'F01-dir');
  const r3 = await RUNNER.runReplay({
    runId: 'integration-F01-dir',
    fixtureId: 'F01',
    v1Path: path.join(f01.dir, 'v1'),
    v2Path: path.join(f01.dir, 'v2'),
    updateAvailable: f01.fixture.update.available,
    // The T003 fixtures keep one shared key.pem at the fixture root
    // (not inside v1//v2//); the pack branch needs it explicitly.
    keyPemPath: path.join(f01.dir, 'key.pem'),
    evidenceDir: run3Dir,
  });
  await check('F01 (dir): pack branch replay COMPLETE with the same extension ID', () => {
    assert.strictEqual(r3.replayStatus, 'COMPLETE', JSON.stringify(r3.findings));
    assert.strictEqual(r3.updateEventObserved, true);
    assert.strictEqual(r3.updateEvent.extensionId, f01.fixture.extensionId);
    assert.ok(r3.findings.some((f) => f.includes('packed from a directory')));
  });
  await check('F01 (dir): instrumented SHA differs from the directory tree hash (packed, by construction)', () => {
    assert.notStrictEqual(r3.v1InstrumentedSha256, r3.v1OriginalSha256);
    assert.notStrictEqual(r3.v2InstrumentedSha256, r3.v2OriginalSha256);
    assert.strictEqual(fs.existsSync(r3.profileDir), false);
  });

  console.log(`\ntest:integration (update) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES: ${failures.join(', ')}`);
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
