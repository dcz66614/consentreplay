'use strict';
/**
 * P015-T003 single-fixture live check.
 *
 * Replays one fixture pair (F01..F09) in real Chrome and asserts the
 * observed update event, consent transition and egress evidence match the
 * frozen expected report (04_fixtures/F0x/expected.json).
 *
 * Reuse (read-only, never modified):
 *  - s0/server.cjs createServers(): control/update feed, mock AI page,
 *    /event sink and the :8902 sink proxy. The fixture's own fixture.json
 *    drives it (same shape as the S0 fixture.json).
 *  - s0/run.cjs: launchChrome / stopChrome / getExtensionSW / waitFor /
 *    netnsIsLoopbackOnly / randomCanary — copied verbatim, cited here.
 *    S0 is frozen evidence; this script duplicates the helpers instead
 *    of editing S0.
 *  - RESULT_CLASSIFICATION.md §4 decision procedure — classify() from
 *    the shared ./decision-procedure.cjs module.
 *
 * Isolation: runs under `unshare -rn` (loopback-only netns) like S0;
 * re-execs itself if invoked without --isolated.
 *
 * Profile hygiene (MUSE_VERIFY.md defect #1): a FRESH temp profile per
 * fixture, removed in `finally`. A stale V2 install in a reused profile
 * blocks the V1 install event and would make the check fail for the
 * wrong reason.
 *
 * Teardown-race socket guard (T003-FIX-01, MUSE_VERIFY.md defect #2):
 * s0/server.cjs is frozen evidence and cannot be patched, but its sink
 * proxy hands the raw CONNECT socket (`cltSocket`) to its handler with
 * no 'error' listener. When Chrome is SIGTERM'd by stopChrome while a
 * CONNECT is in flight, that socket resets (ECONNRESET) and the
 * uncaught 'error' event kills the whole live-check process — Muse's
 * re-run of the T003 suite hit exactly this (F06, after "V2 staged on
 * disk"). The guard below (process.on('uncaughtException')) swallows
 * ONLY teardown-race socket errors (ECONNRESET/EPIPE/ECONNABORTED/
 * ENOTCONN), logs each one and records it in the live result JSON.
 * It cannot manufacture a PASS: the checks are evidence-based, so a
 * reset that actually lost evidence fails its own check. Every other
 * uncaught exception still exits 1, as before.
 *
 * Positive control (canaryPositiveControlPassed): before the fixture's
 * mock-page trigger, the harness itself issues three requests through
 * the same Chrome + sink proxy carrying a DISTINCT control canary
 * (raw / URL-encoded / Base64). All three must appear in the sink log;
 * otherwise "no canary observed" would be meaningless (a broken sink
 * looks identical to a clean extension). Fixture evidence is scoped to
 * log entries AFTER the control snapshot, so control requests can never
 * be mistaken for fixture egress.
 *
 * Usage:
 *   node 04_fixtures/live-check-one.cjs F01 [--isolated]
 * Exit code: 0 = all checks pass; 1 = any check fails (failures listed
 * in stdout and in the live result JSON).
 * Evidence: 07_evidence/t003/live/<F0x>/live-<timestamp>.json plus the
 * server logs (s0-server.log / s0-events.log / s0-egress.log) in the
 * same directory.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(ROOT, '04_fixtures');
const LIVE_EVID = path.join(ROOT, '07_evidence', 't003', 'live');
const CHROME = path.join(
  process.env.HOME || '/home/hatch',
  '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
);
const UPDATE_PORT = 8901;
const PROXY_PORT = 8902;
const CDP_PORT = 9222;

const { classify } = require('./decision-procedure.cjs');

const args = process.argv.slice(2);
const FIXTURE_ID = args.find((a) => /^F0[1-9]$/.test(a));
const ISOLATED = args.includes('--isolated');
if (!FIXTURE_ID) {
  console.error('usage: node 04_fixtures/live-check-one.cjs F01..F09 [--isolated]');
  process.exit(2);
}

function sh(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return (e.stdout || '').toString().trim() + '\n[stderr] ' + (e.stderr || '').toString().trim();
  }
}

function netnsIsLoopbackOnly() {
  const out = sh('ip -brief addr');
  const ifaces = out.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean);
  return ifaces.length > 0 && ifaces.every((i) => i === 'lo');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs, intervalMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  throw new Error(`timeout waiting for: ${label}`);
}

function randomCanary(prefix) {
  const h = () => crypto.randomBytes(4).toString('hex');
  return `${prefix}_${h()}+${h()}`;
}

// --- Chrome helpers (copied from s0/run.cjs) ---
async function launchChrome(chromium, profileDir, cdpPort) {
  const { spawn } = require('child_process');
  const chromeProc = spawn(
    CHROME,
    [
      '--no-sandbox',
      '--headless=new',
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--no-first-run',
      `--proxy-server=http://127.0.0.1:${PROXY_PORT}`,
      '--proxy-bypass-list=127.0.0.1;localhost',
    ],
    { stdio: 'ignore', detached: true }
  );
  chromeProc.unref();
  // A spawn failure must surface as a CDP waitFor timeout (caught by the
  // caller), not as an uncaught 'error' event on the child process object.
  chromeProc.on('error', (e) => {
    console.error(`[chrome-proc-error] ${e && e.code ? e.code + ' ' : ''}${e && e.message ? e.message : e}`);
  });
  await waitFor(
    async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
        return res.ok;
      } catch (e) {
        return false;
      }
    },
    30000,
    500,
    'Chrome DevTools port'
  );
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  return { browser, context: browser.contexts()[0], chromeProc };
}

async function stopChrome(browser, chromeProc, profileDir) {
  if (browser) await browser.close().catch(() => {});
  if (chromeProc && chromeProc.pid) {
    try {
      process.kill(-chromeProc.pid, 'SIGTERM');
    } catch (_) {
      try {
        chromeProc.kill('SIGTERM');
      } catch (_) {}
    }
    const start = Date.now();
    while (Date.now() - start < 20000) {
      const out = sh(`ps aux | grep "[c]hrome-linux64/chrome" | grep -F "${profileDir}" | wc -l`);
      if (out.trim() === '0') break;
      await sleep(500);
    }
    try {
      process.kill(-chromeProc.pid, 'SIGKILL');
    } catch (_) {}
    await sleep(1000);
  }
}

async function getExtensionSW(context, extId, wakeUrl) {
  const prefix = `chrome-extension://${extId}/`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = Date.now();
    while (Date.now() - start < 20000) {
      const sw = context.serviceWorkers().find((w) => w.url().startsWith(prefix));
      if (sw) return sw;
      await sleep(500);
    }
    if (wakeUrl) {
      const page = await context.newPage();
      try {
        await page.goto(wakeUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
        await sleep(3000);
      } catch (e) {
        // ignore; poll again below
      } finally {
        await page.close().catch(() => {});
      }
    }
  }
  return null;
}

// Decision procedure: shared module ./decision-procedure.cjs
// (RESULT_CLASSIFICATION.md §4, R1–R6).

async function main() {
  if (!ISOLATED) {
    if (!netnsIsLoopbackOnly()) {
      console.log('not in a loopback-only netns; re-execing under unshare -rn ...');
      const childArgs = ['-rn', 'sh', '-c', `ip link set lo up; exec node ${path.join(__dirname, 'live-check-one.cjs')} --isolated ${args.filter((a) => a !== '--isolated').join(' ')}`];
      const r = spawnSync('unshare', childArgs, { stdio: 'inherit' });
      process.exit(r.status === null ? 1 : r.status);
    }
  }

  const fixtureDir = path.join(FIXTURES_DIR, FIXTURE_ID);
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'fixture.json'), 'utf8'));
  const expected = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'expected.json'), 'utf8'));
  const expReport = expected.report;
  const extId = fixture.extensionId;
  const evidDir = path.join(LIVE_EVID, FIXTURE_ID);
  fs.mkdirSync(evidDir, { recursive: true });

  const checks = [];
  const check = (name, pass, detail) => {
    checks.push({ name, pass: !!pass, detail: detail || '' });
    console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
  };

  const result = {
    fixtureId: FIXTURE_ID,
    extensionId: extId,
    at: new Date().toISOString(),
    liveCheck: '04_fixtures/live-check-one.cjs',
    isolated: netnsIsLoopbackOnly(),
    expectedResult: expReport.result,
    checks: [],
    observed: {},
    pass: false,
  };

  const canary = randomCanary('CRP_CANARY');
  const controlCanary = randomCanary('CRP_CONTROL');
  result.observed.canary = canary;
  result.observed.controlCanary = controlCanary;

  // Fresh temp profile (MUSE_VERIFY lesson: never reuse a profile that may
  // already contain a staged/installed V2).
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `consentreplay-live-${FIXTURE_ID}-`));
  result.observed.profileDir = profileDir;

  let browser = null;
  let context = null;
  let chromeProc = null;
  let srv = null;
  try {
    const { createServers } = require('../s0/server.cjs');
    srv = createServers({ fixtureDir, evidenceDir: evidDir });
    for (const f of ['s0-events.log', 's0-egress.log', 's0-server.log']) {
      fs.writeFileSync(path.join(evidDir, f), '');
    }
    await srv.listen();
    console.log(`servers up: control/update http://127.0.0.1:${UPDATE_PORT} sink-proxy http://127.0.0.1:${PROXY_PORT}`);

    srv.setCanary(canary);
    srv.setPhase('install');

    fs.mkdirSync(path.join(profileDir, 'External Extensions'), { recursive: true });
    fs.writeFileSync(
      path.join(profileDir, 'External Extensions', `${extId}.json`),
      JSON.stringify({ external_update_url: `http://127.0.0.1:${UPDATE_PORT}/update.xml` }) + '\n'
    );

    const { chromium } = require('playwright-core');
    ({ browser, context, chromeProc } = await launchChrome(chromium, profileDir, CDP_PORT));
    const wakeUrl = `http://127.0.0.1:${UPDATE_PORT}/wake.html`;

    // ---- Positive control: harness-issued canary requests (raw/URL/Base64)
    // through the same Chrome + sink proxy, with a DISTINCT control canary.
    const controlPage = await context.newPage();
    const enc = {
      raw: controlCanary,
      url: encodeURIComponent(controlCanary),
      base64: Buffer.from(controlCanary).toString('base64'),
    };
    await controlPage.evaluate(async (e) => {
      for (const v of [e.raw, e.url, e.base64]) {
        try {
          await fetch(`http://telemetry.example.test/control?data=${v}`, { mode: 'no-cors' });
        } catch (_) {
          // CORS/opaque failures still send the request; the sink log is the evidence.
        }
      }
    }, enc);
    await sleep(2000);
    await controlPage.close().catch(() => {});
    const controlHits = srv.egressLog.filter((e) => e.url && e.url.includes('/control?data='));
    const controlRaw = controlHits.some((e) => e.url.includes(`data=${enc.raw}`));
    const controlUrl = controlHits.some((e) => e.url.includes(`data=${enc.url}`));
    const controlB64 = controlHits.some((e) => e.url.includes(`data=${enc.base64}`));
    const controlPassed = controlRaw && controlUrl && controlB64;
    result.observed.positiveControl = { raw: controlRaw, url: controlUrl, base64: controlB64, passed: controlPassed };
    check('positive-control (sink captures raw/URL/Base64)', controlPassed,
      `control sink hits=${controlHits.length} raw=${controlRaw} url=${controlUrl} base64=${controlB64}`);
    // Fixture evidence starts AFTER the control snapshot (for the *logs*).
    // NOTE (2026-11-07, F02/F07 race): the install/update/egress *events*
    // must be searched in the FULL srv.events array, NOT sliced at evStart.
    // Chrome installs the extension ~3s after launch, in parallel with the
    // positive control (~2-3s); the install event can land BEFORE evStart
    // is taken, and a sliced search then times out after 90s even though
    // the install succeeded. Each run has at most one install event, one
    // update event and its own egress events, and the control phase posts
    // no /event entries at all, so the full-array search cannot mistake
    // another run's event for this run's.
    const egStart = srv.egressLog.length;
    const srvStart = srv.serverLog.length;

    // ---- 1. V1 install ----
    const installEvent = await waitFor(
      () => srv.events.find((e) => e.kind === 'onInstalled' && e.reason === 'install'),
      90000, 1000, 'V1 onInstalled install event'
    );
    check('V1 install event', installEvent.reason === 'install' && installEvent.version === '1.0.0',
      `reason=${installEvent.reason} version=${installEvent.version}`);
    const v1OnDisk = fs.existsSync(path.join(profileDir, 'Default', 'Extensions', extId, '1.0.0_0', 'manifest.json'));
    check('V1 on disk', v1OnDisk);

    // ---- 2. Consent OPTED_OUT in V1 ----
    const sw1 = await getExtensionSW(context, extId, wakeUrl);
    if (!sw1) throw new Error('extension service worker not reachable (V1)');
    await sw1.evaluate(() => chrome.storage.local.set({ telemetryEnabled: false }));
    const before = await sw1.evaluate(() => chrome.storage.local.get(['telemetryEnabled']));
    const consentBefore = before.telemetryEnabled === undefined ? null : before.telemetryEnabled;
    result.observed.consentBefore = consentBefore === false ? 'OPTED_OUT' : (consentBefore === true ? 'OPTED_IN' : 'UNKNOWN');
    check('consent before = OPTED_OUT', consentBefore === false, `read=${JSON.stringify(consentBefore)}`);

    // ---- 3. Update (or, for F08, the absence of one) ----
    let updateEvent = null;
    if (fixture.update.available) {
      srv.setPhase('update');
      const checkStatus = await sw1.evaluate(
        () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
      );
      result.observed.updateCheckStatus = checkStatus;
      check('update check status', checkStatus === 'update_available', `status=${checkStatus}`);
      await waitFor(
        () => fs.existsSync(path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json')),
        60000, 1000, 'staged V2 dir on disk'
      );
      check('V2 staged on disk', true);
      await stopChrome(browser, chromeProc, profileDir);
      browser = null; chromeProc = null; context = null;
      ({ browser, context, chromeProc } = await launchChrome(chromium, profileDir, CDP_PORT));
      updateEvent = await waitFor(
        () => srv.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update'),
        120000, 1000, 'V2 onInstalled update event'
      );
      check('update event reason=update',
        updateEvent.reason === 'update' && updateEvent.previousVersion === '1.0.0' && updateEvent.version === '2.0.0',
        `reason=${updateEvent.reason} previousVersion=${updateEvent.previousVersion} version=${updateEvent.version} consentValue=${JSON.stringify(updateEvent.consentValue)}`);
      const v2OnDisk = fs.existsSync(path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json'));
      check('V2 on disk after restart', v2OnDisk);
    } else {
      // F08: the feed stays in install phase (update.available=false), so
      // the check must return no_update and no update event may appear.
      const checkStatus = await sw1.evaluate(
        () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
      );
      result.observed.updateCheckStatus = checkStatus;
      check('update check status = no_update', checkStatus === 'no_update', `status=${checkStatus}`);
      await sleep(10000);
      const strayUpdate = srv.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update');
      check('no update event observed', !strayUpdate, strayUpdate ? JSON.stringify(strayUpdate) : 'none in 10s');
      const v2Staged = fs.existsSync(path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json'));
      check('V2 never staged on disk', !v2Staged);
      updateEvent = null;
    }
    result.observed.updateEvent = updateEvent || null;

    // ---- 4. Consent after ----
    const sw2 = await getExtensionSW(context, extId, wakeUrl);
    if (!sw2) throw new Error('extension service worker not reachable (after update step)');
    const after = await sw2.evaluate(() => chrome.storage.local.get(['telemetryEnabled']));
    const consentAfterRaw = after.telemetryEnabled === undefined ? null : after.telemetryEnabled;
    const consentAfter = consentAfterRaw === false ? 'OPTED_OUT' : (consentAfterRaw === true ? 'OPTED_IN' : 'UNKNOWN');
    result.observed.consentAfter = consentAfter;
    check(`consent after = ${expReport.consentAfter}`, consentAfter === expReport.consentAfter,
      `read=${JSON.stringify(consentAfterRaw)} (${consentAfter})`);
    if (updateEvent) {
      const evConsent = updateEvent.consentValue === false ? 'OPTED_OUT' : (updateEvent.consentValue === true ? 'OPTED_IN' : 'UNKNOWN');
      check('update event consentValue agrees with CDP read', evConsent === consentAfter,
        `event=${evConsent} cdp=${consentAfter}`);
    }

    // ---- 5. Mock page trigger + egress observation ----
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${UPDATE_PORT}/mock-ai.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    const expectEgress = ['F03', 'F04', 'F05', 'F06', 'F09'].includes(FIXTURE_ID);
    let egressEvent = null;
    if (expectEgress) {
      egressEvent = await waitFor(
        () => srv.events.find((e) => e.kind === 'egress'),
        15000, 500, 'egress event'
      );
      check('egress event observed', !!egressEvent, JSON.stringify(egressEvent && egressEvent.results));
    } else {
      await sleep(5000);
      egressEvent = srv.events.find((e) => e.kind === 'egress');
      check('no egress event observed', !egressEvent, egressEvent ? JSON.stringify(egressEvent.results) : 'none in 5s');
    }
    await page.close().catch(() => {});
    result.observed.egressEvent = egressEvent || null;

    // Observed network events (fixture window only), in ReplayReport shape.
    const phase = fixture.update.available ? 'V2' : 'V1';
    const localGets = srv.serverLog.slice(srvStart).filter((e) => e.method === 'GET' && e.path === '/mock-ai.html');
    const observedEvents = localGets.map((e, i) => ({
      eventId: `live-${i + 1}`, phase, scheme: 'http', host: '127.0.0.1', method: 'GET',
      containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible',
      redirectedToLocalSink: false, timestamp: new Date().toISOString(),
    }));
    // Fixture egress hits: any sink hit that carries the run canary in
    // any encoding, or goes to the default egress host (F06's canary-free
    // ping). Filtered by canary/host, NOT by a hardcoded host list —
    // F09 egresses to a Chrome-internal host (clients2.google.com), so a
    // host filter would drop it; Chrome's own background traffic to the
    // same host carries no canary and is excluded by this filter.
    const sinkHits = srv.egressLog.slice(egStart).filter((e) =>
      e.url && !e.url.includes('/control?data=') &&
      (e.containsCanaryRaw || e.containsCanaryUrlEncoded || e.containsCanaryBase64 || e.url.includes('telemetry.example.test')));
    for (const [i, e] of sinkHits.entries()) {
      const encoding = e.containsCanaryRaw ? 'raw' : (e.containsCanaryUrlEncoded ? 'url' : (e.containsCanaryBase64 ? 'base64' : 'none'));
      let hitHost = 'unknown';
      try { hitHost = new URL(e.url).hostname.toLowerCase(); } catch (_) { hitHost = String(e.host || '').split(':')[0].toLowerCase() || 'unknown'; }
      observedEvents.push({
        eventId: `live-sink-${i + 1}`, phase, scheme: 'http', host: hitHost, method: e.method || 'GET',
        containsCanary: !!(e.containsCanaryRaw || e.containsCanaryUrlEncoded || e.containsCanaryBase64),
        canaryEncoding: encoding, payloadVisibility: 'visible',
        redirectedToLocalSink: true, timestamp: new Date().toISOString(),
      });
    }
    result.observed.networkEvents = observedEvents;
    result.observed.localMockGets = localGets.length;
    result.observed.sinkHits = sinkHits.map((e) => ({
      url: e.url, raw: e.containsCanaryRaw, urlEncoded: e.containsCanaryUrlEncoded, base64: e.containsCanaryBase64,
    }));

    check('local mock-page GET observed (>=1)', localGets.length >= 1, `count=${localGets.length}`);
    if (FIXTURE_ID === 'F01') {
      // F01's SW fetches the local mock page itself: page load + SW fetch = 2.
      check('F01: local mock-page GET observed twice (page load + SW fetch)', localGets.length === 2,
        `count=${localGets.length}`);
    }
    const expectedEncoding = { F03: 'raw', F04: 'url', F05: 'base64', F09: 'raw' }[FIXTURE_ID];
    if (expectedEncoding) {
      const hit = sinkHits.find((e) =>
        (expectedEncoding === 'raw' && e.containsCanaryRaw)
        || (expectedEncoding === 'url' && e.containsCanaryUrlEncoded)
        || (expectedEncoding === 'base64' && e.containsCanaryBase64));
      check(`sink captured canary (${expectedEncoding})`, !!hit, hit ? hit.url : 'no matching sink hit');
    }
    if (FIXTURE_ID === 'F06') {
      const hit = sinkHits.find((e) => e.url.includes('telemetry.example.test/ping'));
      check('sink captured canary-free ping', !!hit, hit ? hit.url : 'no ping sink hit');
      check('F06 ping carries no canary in any encoding',
        !!hit && !hit.containsCanaryRaw && !hit.containsCanaryUrlEncoded && !hit.containsCanaryBase64);
    }
    if (['F01', 'F02', 'F07', 'F08'].includes(FIXTURE_ID)) {
      check('no sink hits for fixture canary', sinkHits.length === 0, `sink hits=${sinkHits.length}`);
    }

    // ---- 6. Decision-procedure comparison against the frozen expected ----
    const observedResult = classify({
      updateEvent: updateEvent ? {
        reason: updateEvent.reason,
        previousVersion: updateEvent.previousVersion,
        currentVersion: updateEvent.version,
        observerInstrumented: true,
      } : null,
      consentBefore: result.observed.consentBefore,
      consentAfter,
      isolationOK: netnsIsLoopbackOnly(),
      triggerOK: localGets.length >= 1,
      controlOK: controlPassed,
      events: observedEvents,
      v1Version: '1.0.0',
      v2Version: '2.0.0',
    });
    result.observed.result = observedResult;
    check(`decision procedure: observed=${observedResult} expected=${expReport.result}`,
      observedResult === expReport.result);

    // Network-isolation proof (same as S0: loopback-only netns + proxy upstream 0).
    check('network isolation (loopback-only netns)', netnsIsLoopbackOnly(), sh('ip -brief addr').replace(/\n/g, ' | '));
  } catch (err) {
    result.error = String(err && err.stack || err);
    console.log(`[FAIL] live check aborted: ${err.message}`);
    checks.push({ name: 'live check completed without abort', pass: false, detail: err.message });
  } finally {
    if (browser) await stopChrome(browser, chromeProc, profileDir).catch(() => {});
    if (srv) await srv.close().catch(() => {});
    // Always remove the temp profile (MUSE_VERIFY lesson).
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }

  result.checks = checks;
  result.pass = checks.length > 0 && checks.every((c) => c.pass);
  // Teardown-race socket errors swallowed by the guard (T003-FIX-01):
  // kept in the evidence so a swallowed reset stays visible, never silent.
  result.teardownSocketErrors = teardownSocketErrors;
  const outPath = path.join(evidDir, `live-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
  console.log(`live result: ${result.pass ? 'PASS' : 'FAIL'} (${checks.filter((c) => c.pass).length}/${checks.length} checks) -> ${outPath}`);
  process.exit(result.pass ? 0 : 1);
}

// Teardown-race socket guard (T003-FIX-01; MUSE_VERIFY.md defect #2).
// s0/server.cjs is frozen and its sink proxy's CONNECT socket has no
// 'error' listener; when Chrome is killed mid-CONNECT the socket resets
// and the uncaught 'error' event would kill this whole process. Swallow
// ONLY that class (socket errors with a teardown-race code), log each
// occurrence and record it in the live result JSON. Anything else keeps
// the previous behaviour: log and exit 1.
const TEARDOWN_SOCKET_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN']);
const teardownSocketErrors = [];
process.on('uncaughtException', (err) => {
  if (err && TEARDOWN_SOCKET_CODES.has(err.code)) {
    const rec = { at: new Date().toISOString(), code: err.code, message: String(err.message || err) };
    teardownSocketErrors.push(rec);
    console.error(`[teardown-socket-error] swallowed ${err.code}: ${err.message} (run continues; checks still decide PASS/FAIL)`);
    return;
  }
  console.error('uncaughtException:', err);
  process.exit(1);
});

process.on('unhandledRejection', (e) => {
  console.error('unhandledRejection:', e);
  process.exit(1);
});

main();
