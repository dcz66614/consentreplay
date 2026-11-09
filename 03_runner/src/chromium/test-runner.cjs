'use strict';
/**
 * P015-T005 runner unit tests (no Chrome, no network).
 * Covers: UpdateEventObserver validation, convertNetworkEvents
 * (Chrome-internal exclusion, P0 guard, phase attribution,
 * schema-shape — the converter is a delegating wrapper around T007's
 * toNetworkEvents since T013), and the teardown-socket guard's code
 * filter. Consent derivation is covered by T006's
 * `test:unit -- consent` (74/74), not here (the runner's old
 * consentState helper was deleted by T013).
 *
 * Usage: node 03_runner/src/chromium/test-runner.cjs
 * Exit code: 0 = all pass; 1 = any failure.
 */
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const OBSERVER = require(path.join(__dirname, '..', 'observer', 'index.cjs'));
const RUNNER = require('./chromium-replay-runner.cjs');
const ADAPTER = require(path.join(__dirname, '..', 'update', 'index.cjs'));
const IMPORTER = require(path.join(ROOT, '02_orchestrator', 'src', 'importer', 'index.cjs'));

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    failed++;
    failures.push(name);
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}

// ---------- UpdateEventObserver ----------

const GOOD_UPDATE = {
  kind: 'onInstalled',
  reason: 'update',
  previousVersion: '1.0.0',
  version: '2.0.0',
  consentValue: false,
  at: '2026-11-07T04:30:00.000Z',
};

test('observer: valid update event is observed with full evidence', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [{ kind: 'onInstalled', reason: 'install', version: '1.0.0' }, GOOD_UPDATE],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
  });
  assert.strictEqual(r.observed, true);
  assert.strictEqual(r.updateEvent.reason, 'update');
  assert.strictEqual(r.updateEvent.previousVersion, '1.0.0');
  assert.strictEqual(r.updateEvent.currentVersion, '2.0.0');
  assert.strictEqual(r.updateEvent.observerInstrumented, true);
  assert.strictEqual(r.updateEvent.originalPackageSha256, 'a'.repeat(64));
  assert.strictEqual(r.updateEvent.instrumentedPackageSha256, 'b'.repeat(64));
});

test('observer: install-only events are NOT update evidence', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [{ kind: 'onInstalled', reason: 'install', version: '1.0.0' }],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
  });
  assert.strictEqual(r.observed, false);
  assert.strictEqual(r.updateEvent, null);
});

test('observer: chrome_update reason is NOT update evidence', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [{ kind: 'onInstalled', reason: 'chrome_update', previousVersion: '1.0.0', version: '2.0.0' }],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
  });
  assert.strictEqual(r.observed, false);
  assert.ok(r.findings.some((f) => f.includes('chrome_update')));
});

test('observer: wrong previousVersion is rejected', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [{ ...GOOD_UPDATE, previousVersion: '0.9.0' }],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
  });
  assert.strictEqual(r.observed, false);
  assert.ok(r.findings.some((f) => f.includes('0.9.0')));
});

test('observer: wrong currentVersion is rejected', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [{ ...GOOD_UPDATE, version: '3.0.0' }],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
  });
  assert.strictEqual(r.observed, false);
});

test('observer: no events at all -> unobserved, null event', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
  });
  assert.strictEqual(r.observed, false);
  assert.strictEqual(r.updateEvent, null);
});

test('observer: storage mirror alone does NOT count as observed (strict)', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
    mirrorEvent: { ...GOOD_UPDATE },
  });
  assert.strictEqual(r.observed, false);
  assert.ok(r.findings.some((f) => f.includes('storage-mirror')));
});

test('observer: mirror disagreeing with the sink event is recorded as a finding', () => {
  const r = OBSERVER.observeUpdateEvent({
    events: [GOOD_UPDATE],
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    extensionId: 'abcdefghijklmnop',
    originalPackageSha256: 'a'.repeat(64),
    instrumentedPackageSha256: 'b'.repeat(64),
    mirrorEvent: { ...GOOD_UPDATE, previousVersion: '0.9.0' },
  });
  assert.strictEqual(r.observed, true);
  assert.ok(r.findings.some((f) => f.includes('disagrees')));
});

test('observer: findInstallEvent finds the V1 install only', () => {
  const evs = [
    { kind: 'onInstalled', reason: 'install', version: '2.0.0' },
    { kind: 'onInstalled', reason: 'install', version: '1.0.0' },
  ];
  assert.strictEqual(OBSERVER.findInstallEvent(evs, '1.0.0').version, '1.0.0');
  assert.strictEqual(OBSERVER.findInstallEvent(evs, '3.0.0'), null);
});

test('observer: findMirrorEvent picks the newest onInstalled record', () => {
  const dump = {
    s0_last_event: { kind: 'onInstalled', reason: 'install', version: '1.0.0', at: '2026-11-07T04:00:00.000Z' },
    consentReplayLastEvent: { kind: 'onInstalled', reason: 'update', previousVersion: '1.0.0', version: '2.0.0', at: '2026-11-07T04:05:00.000Z' },
    telemetryEnabled: false,
  };
  const m = OBSERVER.findMirrorEvent(dump);
  assert.strictEqual(m.reason, 'update');
  assert.strictEqual(OBSERVER.findMirrorEvent({}), null);
  assert.strictEqual(OBSERVER.findMirrorEvent(null), null);
});

// ---------- convertNetworkEvents ----------

function sinkEntry(over) {
  return {
    at: '2026-11-07T04:30:00.000Z',
    server: 'sink-proxy',
    method: 'GET',
    url: 'http://telemetry.example.test/collect?data=x',
    host: 'telemetry.example.test',
    bodyBytes: 0,
    bodySha256: null,
    containsCanaryRaw: false,
    containsCanaryUrlEncoded: false,
    containsCanaryBase64: false,
    ...over,
  };
}

test('convert: sink http hit with raw canary -> visible event, encoding raw', () => {
  const { events, excluded, p0 } = RUNNER.convertNetworkEvents({
    egressLog: [sinkEntry({ containsCanaryRaw: true, url: 'http://telemetry.example.test/collect?data=CRP_CANARY_x' })],
    serverLog: [],
    egStart: 0,
    srvStart: 0,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(events.length, 1);
  assert.strictEqual(excluded.length, 0);
  assert.strictEqual(p0, null);
  const ev = events[0];
  assert.strictEqual(ev.phase, 'V1');
  assert.strictEqual(ev.scheme, 'http');
  assert.strictEqual(ev.host, 'telemetry.example.test');
  assert.strictEqual(ev.containsCanary, true);
  assert.strictEqual(ev.canaryEncoding, 'raw');
  assert.strictEqual(ev.payloadVisibility, 'visible');
  assert.strictEqual(ev.redirectedToLocalSink, true);
  assert.strictEqual(ev.eventId, 'ev-1');
});

test('convert: CONNECT to a Google host is excluded (chrome-internal), kept out of events', () => {
  const { events, excluded, p0 } = RUNNER.convertNetworkEvents({
    egressLog: [
      { at: '2026-11-07T04:30:00.000Z', server: 'sink-proxy', method: 'CONNECT', url: 'www.google.com:443', host: 'www.google.com:443' },
      { at: '2026-11-07T04:30:01.000Z', server: 'sink-proxy', method: 'CONNECT', url: 'update.googleapis.com:443', host: 'update.googleapis.com:443' },
      sinkEntry({}),
    ],
    serverLog: [],
    egStart: 0,
    srvStart: 0,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(events.length, 1, 'only the extension hit stays');
  assert.strictEqual(excluded.length, 2);
  assert.ok(excluded.every((x) => x.reason === 'chrome-internal-background-traffic'));
  assert.strictEqual(p0, null);
});

test('convert: CONNECT to an unknown host is recorded as encrypted_unknown, canary unknown', () => {
  const { events } = RUNNER.convertNetworkEvents({
    egressLog: [
      { at: '2026-11-07T04:30:00.000Z', server: 'sink-proxy', method: 'CONNECT', url: 'evil.example.test:443', host: 'evil.example.test:443' },
    ],
    serverLog: [],
    egStart: 0,
    srvStart: 0,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(events.length, 1);
  const ev = events[0];
  assert.strictEqual(ev.scheme, 'https');
  assert.strictEqual(ev.host, 'evil.example.test');
  assert.strictEqual(ev.containsCanary, 'unknown');
  assert.strictEqual(ev.canaryEncoding, 'unknown');
  assert.strictEqual(ev.payloadVisibility, 'encrypted_unknown');
  assert.strictEqual(ev.redirectedToLocalSink, true);
});

test('convert: positive-control requests are excluded from fixture evidence', () => {
  const { events } = RUNNER.convertNetworkEvents({
    egressLog: [
      sinkEntry({ url: 'http://telemetry.example.test/control?data=CRP_CONTROL_x' }),
      sinkEntry({}),
    ],
    serverLog: [],
    egStart: 0,
    srvStart: 0,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(events.length, 1);
  assert.ok(!events[0].eventId.includes('control'));
});

test('convert: egStart/srvStart snapshots scope the evidence window', () => {
  const { events } = RUNNER.convertNetworkEvents({
    egressLog: [sinkEntry({ url: 'http://telemetry.example.test/before' }), sinkEntry({ url: 'http://telemetry.example.test/after' })],
    serverLog: [
      { at: '2026-11-07T04:29:00.000Z', server: 'control', method: 'GET', path: '/mock-ai.html', query: '' },
      { at: '2026-11-07T04:31:00.000Z', server: 'control', method: 'GET', path: '/mock-ai.html', query: '' },
    ],
    egStart: 1,
    srvStart: 1,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(events.length, 2, 'one sink hit + one local GET after the snapshots');
});

test('convert: phase attribution splits V1/V2 at the recorded indices', () => {
  const { events } = RUNNER.convertNetworkEvents({
    egressLog: [sinkEntry({ url: 'http://telemetry.example.test/v1' }), sinkEntry({ url: 'http://telemetry.example.test/v2' })],
    serverLog: [
      { at: '2026-11-07T04:29:00.000Z', server: 'control', method: 'GET', path: '/mock-ai.html', query: '' },
      { at: '2026-11-07T04:31:00.000Z', server: 'control', method: 'GET', path: '/mock-ai.html', query: '' },
    ],
    egStart: 0,
    srvStart: 0,
    v2EgStart: 1,
    v2SrvStart: 1,
  });
  const phases = events.map((e) => e.phase).sort();
  assert.deepStrictEqual(phases, ['V1', 'V1', 'V2', 'V2']);
});

test('convert: local server-log GETs become non-sink local events (E8 source)', () => {
  const { events } = RUNNER.convertNetworkEvents({
    egressLog: [],
    serverLog: [
      { at: '2026-11-07T04:30:00.000Z', server: 'control', method: 'GET', path: '/mock-ai.html', query: '' },
      { at: '2026-11-07T04:30:01.000Z', server: 'control', method: 'GET', path: '/update.xml', query: '' },
      { at: '2026-11-07T04:30:02.000Z', server: 'control', method: 'POST', path: '/event', query: '' },
      { at: '2026-11-07T04:30:03.000Z', server: 'control', method: 'GET', path: '/health', query: '' },
    ],
    egStart: 0,
    srvStart: 0,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(events.length, 2, 'only /mock-ai.html and /update.xml count; /event POST and /health do not');
  assert.ok(events.every((e) => e.redirectedToLocalSink === false && e.host === '127.0.0.1'));
  assert.ok(events.every((e) => e.containsCanary === false && e.canaryEncoding === 'none'));
});

test('convert: P0 guard fires for a non-local host NOT intercepted by the sink', () => {
  const bad = {
    eventId: 'ev-99',
    phase: 'V2',
    scheme: 'http',
    host: 'evil.example.test',
    method: 'GET',
    containsCanary: false,
    canaryEncoding: 'none',
    payloadVisibility: 'visible',
    redirectedToLocalSink: false,
    timestamp: '2026-11-07T04:30:00.000Z',
  };
  const found = RUNNER.detectRealEgress([bad]);
  assert.strictEqual(found, bad);
  // Local non-sink events are fine.
  assert.strictEqual(
    RUNNER.detectRealEgress([{ ...bad, host: '127.0.0.1' }]),
    null
  );
  // Sink-intercepted external events are fine (they never left the lab).
  assert.strictEqual(
    RUNNER.detectRealEgress([{ ...bad, redirectedToLocalSink: true }]),
    null
  );
  assert.strictEqual(RUNNER.detectRealEgress([]), null);
  assert.strictEqual(RUNNER.detectRealEgress(null), null);
});

test('convert: P0 is null for real converter output (sink + local only)', () => {
  const { events, p0 } = RUNNER.convertNetworkEvents({
    egressLog: [sinkEntry({})],
    serverLog: [{ at: '2026-11-07T04:30:00.000Z', server: 'control', method: 'GET', path: '/mock-ai.html', query: '' }],
    egStart: 0,
    srvStart: 0,
    v2EgStart: null,
    v2SrvStart: null,
  });
  assert.strictEqual(p0, null);
  assert.ok(events.every((e) => e.redirectedToLocalSink === true || e.host === '127.0.0.1'));
});

// ---------- teardown guard code filter ----------

test('teardown guard only swallows teardown-race socket codes', () => {
  const LAUNCHER = require('./chrome-launcher.cjs');
  const codes = LAUNCHER.TEARDOWN_SOCKET_CODES;
  for (const c of ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN']) {
    assert.ok(codes.has(c), `${c} must be swallowed`);
  }
  for (const c of ['ENOENT', 'EACCES', 'ETIMEDOUT', 'SyntaxError']) {
    assert.ok(!codes.has(c), `${c} must NOT be swallowed`);
  }
});

// ---------- adapter: feed materialization (CRX path) ----------

test('adapter: CRX inputs are byte-copied, instrumented SHA == original SHA', () => {
  const os = require('os');
  const v1Pkg = IMPORTER.importPackage(path.join(ROOT, '04_fixtures', 'F01', 'v1.crx'));
  const v2Pkg = IMPORTER.importPackage(path.join(ROOT, '04_fixtures', 'F01', 'v2.crx'));
  const pair = IMPORTER.verifyPair(v1Pkg, v2Pkg);
  assert.strictEqual(pair.ok, true);
  assert.strictEqual(pair.status, 'MATCH');
  const feed = ADAPTER.materializeFeedDir({ v1Pkg, v2Pkg, extensionId: pair.extensionId });
  try {
    assert.strictEqual(feed.v1.instrumentedSha256, v1Pkg.originalSha256);
    assert.strictEqual(feed.v2.instrumentedSha256, v2Pkg.originalSha256);
    assert.ok(feed.v1.materialization.includes('byte-copy'));
    const fj = JSON.parse(fs.readFileSync(path.join(feed.feedDir, 'fixture.json'), 'utf8'));
    assert.strictEqual(fj.extensionId, pair.extensionId);
    assert.strictEqual(fj.packages.v1.crxSha256, v1Pkg.originalSha256);
    assert.strictEqual(fj.packages.v2.crxSha256, v2Pkg.originalSha256);
    assert.ok(fs.existsSync(path.join(feed.feedDir, 'v1.crx')));
    assert.ok(fs.existsSync(path.join(feed.feedDir, 'v2.crx')));
  } finally {
    fs.rmSync(feed.feedDir, { recursive: true, force: true });
  }
});

test('adapter: directory input without key.pem is refused (no silent re-keying)', () => {
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'consentreplay-nokey-'));
  try {
    const dir = path.join(tmp, 'ext');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'x', version: '1.0.0', background: { service_worker: 'sw.js' } })
    );
    fs.writeFileSync(path.join(dir, 'sw.js'), "'use strict';\n");
    const pkg = IMPORTER.importPackage(dir);
    assert.throws(
      () => ADAPTER.materializePackage(pkg, 'v1', tmp, 'abcdefghijklmnop'),
      /no key\.pem/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('adapter: a failed materialization does not leak its temp feed dir', () => {
  const os = require('os');
  const before = new Set(fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('consentreplay-feed-')));
  const v1Pkg = IMPORTER.importPackage(path.join(ROOT, '04_fixtures', 'F01', 'v1.crx'));
  const v2Pkg = IMPORTER.importPackage(path.join(ROOT, '04_fixtures', 'F01', 'v2.crx'));
  // Force the failure inside materializeFeedDir AFTER the feed dir is
  // created: pass a directory package without a key as v2.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'consentreplay-nokey2-'));
  try {
    const dir = path.join(tmp, 'ext');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'x', version: '2.0.0', background: { service_worker: 'sw.js' } })
    );
    fs.writeFileSync(path.join(dir, 'sw.js'), "'use strict';\n");
    const badV2 = IMPORTER.importPackage(dir);
    assert.throws(
      () => ADAPTER.materializeFeedDir({ v1Pkg, v2Pkg: badV2, extensionId: 'bgagpfnelfccpjcpjemdbcojffcddjlb' }),
      /no key\.pem/
    );
    const after = new Set(fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('consentreplay-feed-')));
    assert.deepStrictEqual([...after].filter((d) => !before.has(d)), [], 'no new feed dir left behind');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('adapter: ZIP input is refused for the update feed', () => {
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'consentreplay-zip-'));
  try {
    // Build a minimal ZIP via the importer test path: use fflate through
    // the zip-safe test helper is overkill; instead check the error
    // branch with a hand-made package-shaped object.
    const fakeZipPkg = {
      sourceType: 'zip',
      sourcePath: path.join(tmp, 'x.zip'),
      originalSha256: 'a'.repeat(64),
      files: new Map([['manifest.json', Buffer.from('{}')]]),
      manifest: { version: '1.0.0' },
    };
    assert.throws(
      () => ADAPTER.materializePackage(fakeZipPkg, 'v1', tmp, 'abcdefghijklmnop'),
      /only directory and CRX/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- F-15 netns guard (R2 residual, T013) ----------

test('runner: runReplay rejects outside the loopback-only netns (F-15)', () => {
  // runReplay is async, and this file is fully synchronous, so the guard
  // branch is exercised in a child process (spawnSync). The child stubs
  // netnsIsLoopbackOnly() to false on the shared launcher module object
  // — the runner calls it as a method on that same object, so the stub
  // takes effect — then asserts runReplay rejects with the loopback-only
  // message. Stubbing makes the test deterministic regardless of which
  // network namespace the suite itself runs in.
  const { spawnSync } = require('node:child_process');
  const childCode = [
    "const LAUNCHER = require('./03_runner/src/chromium/chrome-launcher.cjs');",
    'LAUNCHER.netnsIsLoopbackOnly = () => false;',
    "const RUNNER = require('./03_runner/src/chromium/chromium-replay-runner.cjs');",
    'RUNNER.runReplay({}).then(',
    "  () => { console.error('NO THROW'); process.exit(1); },",
    "  (e) => { console.error('THREW: ' + e.message); process.exit(/loopback-only/.test(e.message) ? 0 : 1); },",
    ');',
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', childCode], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `runReplay must reject with the loopback-only message when outside the netns (child exit ${r.status}): ${r.stderr || r.stdout}`);
  assert.match(r.stderr, /THREW: runReplay requires a loopback-only network namespace/, 'child reports the loopback-only throw');
});

console.log(`\ntest:runner — ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log(`FAILURES: ${failures.join(', ')}`);
  process.exit(1);
}
process.exit(0);
