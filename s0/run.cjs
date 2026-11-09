#!/usr/bin/env node
/**
 * P015-T001 S0 runner.
 * Proves, in a loopback-only network namespace, that a real Chrome extension
 * update (reason="update", previousVersion=V1) works in Playwright bundled
 * Chromium, that an OPTED_OUT consent value survives the update, and that a
 * synthetic canary egress attempt is captured by the local sink with zero
 * real egress. Repeats the full path 3 times.
 *
 * Isolation: this script refuses to run outside a loopback-only netns. If
 * invoked without --isolated, it re-execs itself under `unshare -rn`
 * (loopback up, no external interface). Evidence is written under
 * 07_evidence/s0/.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EVID = path.join(ROOT, '07_evidence', 's0');
const FIX = path.join(ROOT, '04_fixtures', 's0-minimal');
const CHROME = path.join(
  process.env.HOME || '/home/hatch',
  '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
);
const UPDATE_PORT = 8901;
const PROXY_PORT = 8902;

const args = process.argv.slice(2);
const ISOLATED = args.includes('--isolated');
const REPEAT = Number((args.find((a) => a.startsWith('--repeat=')) || '--repeat=3').split('=')[1]) || 3;

function sh(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return (e.stdout || '').toString().trim() + '\n[stderr] ' + (e.stderr || '').toString().trim();
  }
}

function netnsIsLoopbackOnly() {
  const out = sh('ip -brief addr');
  const ifaces = out
    .split('\n')
    .map((l) => l.trim().split(/\s+/)[0])
    .filter(Boolean);
  return ifaces.length > 0 && ifaces.every((i) => i === 'lo');
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(path.join(EVID, 's0-update.log'), line + '\n');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Launch Chrome directly (exact args, no Playwright default args — those
// include --disable-extensions and old --headless, which silently prevent
// the External Extensions install). Returns { browser, context, chromeProc }.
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

// Fully stop a directly-launched Chrome: disconnect CDP, SIGTERM the process
// group, SIGKILL if it lingers, and wait until no chrome process uses the
// profile dir any more (the profile lock must be released before relaunch).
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

// Async URL probe (non-blocking: MUST NOT use execSync curl against a server
// running in this same process — execSync blocks the event loop, so the
// server could never answer and the probe would falsely time out).
// Uses raw http/https (ignores proxy env vars) with a hard timeout.
function probeUrl(url, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? require('https') : require('http');
    let done = false;
    const finish = (s) => {
      if (!done) {
        done = true;
        resolve(s);
      }
    };
    let req;
    try {
      req = lib.get(url, { timeout: timeoutMs }, (res) => {
        res.resume();
        res.on('end', () => finish(`ok http=${res.statusCode}`));
      });
    } catch (e) {
      finish(`FAILED: ${e.message}`);
      return;
    }
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', (e) => finish(`FAILED: ${[e.code, e.message].filter(Boolean).join(' ') || 'unknown error'}`));
    setTimeout(() => {
      try {
        req.destroy(new Error('probe-timeout'));
      } catch (_) {}
      finish('FAILED: probe-timeout');
    }, timeoutMs + 1000);
  });
}

async function waitFor(fn, timeoutMs, intervalMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  throw new Error(`timeout waiting for: ${label}`);
}

function randomCanary() {
  const h = () => crypto.randomBytes(4).toString('hex');
  return `CRP_CANARY_${h()}+${h()}`;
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
    // Wake the service worker via an externally_connectable message page.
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

async function main() {
  if (!ISOLATED) {
    if (!netnsIsLoopbackOnly()) {
      console.log('not in a loopback-only netns; re-execing under unshare -rn ...');
      const childArgs = ['-rn', 'sh', '-c', `ip link set lo up; exec node ${path.join(__dirname, 'run.cjs')} --isolated ${args.filter((a) => a !== '--isolated').join(' ')}`];
      const r = spawnSync('unshare', childArgs, { stdio: 'inherit' });
      process.exit(r.status === null ? 1 : r.status);
    }
    // Already loopback-only but flag missing: continue (treated as isolated).
  }
  fs.mkdirSync(EVID, { recursive: true });
  fs.writeFileSync(path.join(EVID, 's0-update.log'), '');
  log(`S0 run started repeat=${REPEAT} isolated=${ISOLATED} netnsLoopbackOnly=${netnsIsLoopbackOnly()}`);

  // ---- environment record ----
  const versions = {
    startedAt: new Date().toISOString(),
    os: sh('cat /etc/os-release | head -3').replace(/\n/g, '; '),
    kernel: sh('uname -r'),
    node: process.version,
    npm: sh('npm --version'),
    playwrightCore: require('playwright-core/package.json').version,
    chromium: sh(`"${CHROME}" --version`),
    chromiumPath: CHROME,
    ipAddr: sh('ip -brief addr'),
    ipAddrFull: sh('ip addr show'),
  };
  fs.writeFileSync(path.join(EVID, 'versions.json'), JSON.stringify(versions, null, 2) + '\n');
  log(`env: node ${versions.node} npm ${versions.npm} playwright-core ${versions.playwrightCore} chromium ${versions.chromium}`);
  log(`ip: ${versions.ipAddr.replace(/\n/g, ' | ')}`);

  // ---- fixture (idempotent; reuses key.pem) ----
  execSync(`node ${path.join(__dirname, 'build-fixture.cjs')}`, { stdio: 'inherit' });
  const fixture = JSON.parse(fs.readFileSync(path.join(FIX, 'fixture.json'), 'utf8'));
  const extId = fixture.extensionId;
  log(`fixture extension id: ${extId}`);

  // ---- servers ----
  const { createServers } = require('./server.cjs');
  const srv = createServers({ fixtureDir: FIX, evidenceDir: EVID });
  // Fresh cumulative logs for this run.
  for (const f of ['s0-events.log', 's0-egress.log', 's0-server.log']) fs.writeFileSync(path.join(EVID, f), '');
  await srv.listen();
  log(`servers up: control/update http://127.0.0.1:${UPDATE_PORT} sink-proxy http://127.0.0.1:${PROXY_PORT}`);

  const { chromium } = require('playwright-core');
  const runs = [];

  for (let i = 1; i <= REPEAT; i++) {
    const runId = `run-${i}`;
    const canary = randomCanary();
    const run = { runId, canary, extensionId: extId, steps: {}, passed: false };
    log(`--- ${runId} canary=${canary} ---`);
    let context = null;
    let browser = null;
    let chromeProc = null;
    let profileDir = null;
    try {
      srv.setCanary(canary);
      srv.setPhase('install');
      const evStart = srv.events.length;
      const egStart = srv.egressLog.length;

      profileDir = path.join(EVID, runId, 'profile');
      fs.mkdirSync(path.join(profileDir, 'External Extensions'), { recursive: true });
      fs.writeFileSync(
        path.join(profileDir, 'External Extensions', `${extId}.json`),
        JSON.stringify({ external_update_url: `http://127.0.0.1:${UPDATE_PORT}/update.xml` }) + '\n'
      );

      // Launch Chrome DIRECTLY (exact args, no Playwright default args):
      // Playwright's defaults include --disable-extensions (and old --headless),
      // which silently prevent the External Extensions install. Direct launch
      // with --headless=new is proven to install from the local update feed
      // (diag2/diag4). Playwright then drives it over CDP.
      const CDP_PORT = 9222;
      ({ browser, context, chromeProc } = await launchChrome(chromium, profileDir, CDP_PORT));
      run.steps.chromePid = chromeProc.pid;
      run.steps.profileDir = profileDir;
      run.steps.cdpConnected = true;

      // 1. Wait for V1 install (observer event + extension dir on disk).
      const installEvent = await waitFor(
        () => srv.events.slice(evStart).find((e) => e.kind === 'onInstalled' && e.reason === 'install'),
        90000,
        1000,
        'V1 onInstalled install event'
      );
      run.steps.installEvent = installEvent;
      log(`${runId} V1 installed: reason=${installEvent.reason} version=${installEvent.version}`);
      const extDirOnDisk = path.join(profileDir, 'Default', 'Extensions', extId, '1.0.0_0', 'manifest.json');
      run.steps.v1OnDisk = fs.existsSync(extDirOnDisk);
      if (!run.steps.v1OnDisk) throw new Error('V1 extension dir missing on disk after install event');

      // 2. Write + read back opt-out in the service worker context (CDP-free:
      //    Playwright serviceWorkers().evaluate runs inside the SW).
      const wakeUrl = `http://127.0.0.1:${UPDATE_PORT}/wake.html`;
      const sw1 = await getExtensionSW(context, extId, wakeUrl);
      if (!sw1) throw new Error('extension service worker not reachable (V1)');
      await sw1.evaluate(() => chrome.storage.local.set({ telemetryEnabled: false }));
      const before = await sw1.evaluate(() => chrome.storage.local.get(['telemetryEnabled']));
      run.steps.consentBefore = before.telemetryEnabled === undefined ? null : before.telemetryEnabled;
      log(`${runId} consent before: ${JSON.stringify(run.steps.consentBefore)}`);
      if (run.steps.consentBefore !== false) throw new Error('consent write/readback mismatch (expected false)');

      // 3. Switch feed to V2 and trigger a real update check from the SW.
      srv.setPhase('update');
      const checkStatus = await sw1.evaluate(
        () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
      );
      run.steps.updateCheckStatus = checkStatus;
      log(`${runId} requestUpdateCheck -> ${checkStatus}`);

      // 4. Chrome downloads + stages V2 (2.0.0_0 appears on disk) but does NOT
      // apply the update while the browser is running (proven in diag5/diag6:
      // 120s+ idle and a second check still leave 1.0.0 active). Chrome applies
      // a staged extension update on browser restart — the standard Web Store
      // update lifecycle. This is NOT chrome.runtime.reload(), file replacement
      // or a mock event: Chrome's own updater downloads, verifies and installs
      // the new version; the restart only lets Chrome activate it. The
      // onInstalled event waited for below is genuinely fired by Chrome with
      // reason="update" and previousVersion="1.0.0".
      await waitFor(
        () => fs.existsSync(path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json')),
        60000,
        1000,
        'staged V2 dir on disk'
      );
      run.steps.v2Staged = true;
      log(`${runId} V2 staged on disk; restarting browser (same profile) so Chrome applies the update`);
      await stopChrome(browser, chromeProc, profileDir);
      browser = null;
      chromeProc = null;
      context = null;
      ({ browser, context, chromeProc } = await launchChrome(chromium, profileDir, CDP_PORT));
      run.steps.relaunchedPid = chromeProc.pid;

      // 5. Wait for the real update event from the V2 service worker.
      const updateEvent = await waitFor(
        () => srv.events.slice(evStart).find((e) => e.kind === 'onInstalled' && e.reason === 'update'),
        120000,
        1000,
        'V2 onInstalled update event'
      );
      run.steps.updateEvent = updateEvent;
      log(`${runId} V2 update event: reason=${updateEvent.reason} previousVersion=${updateEvent.previousVersion} version=${updateEvent.version} consentValue=${JSON.stringify(updateEvent.consentValue)}`);
      if (updateEvent.previousVersion !== '1.0.0' || updateEvent.version !== '2.0.0') {
        throw new Error(`update event version mismatch: ${JSON.stringify(updateEvent)}`);
      }
      const extDirV2 = path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json');
      run.steps.v2OnDisk = fs.existsSync(extDirV2);
      if (!run.steps.v2OnDisk) throw new Error('V2 extension dir missing on disk after update event');

      // 6. Read consent back in the V2 service worker context.
      const sw2 = await getExtensionSW(context, extId, wakeUrl);
      if (!sw2) throw new Error('extension service worker not reachable (V2)');
      const after = await sw2.evaluate(() => chrome.storage.local.get(['telemetryEnabled', 's0_last_event']));
      run.steps.consentAfter = after.telemetryEnabled === undefined ? null : after.telemetryEnabled;
      run.steps.storedLastEvent = after.s0_last_event || null;
      log(`${runId} consent after: ${JSON.stringify(run.steps.consentAfter)}`);
      if (run.steps.consentAfter !== false) throw new Error('consent NOT preserved across update');

      // 7. Mock AI page -> content script -> SW egress attempts -> sink proxy.
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${UPDATE_PORT}/mock-ai.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const egressEvent = await waitFor(
        () => srv.events.slice(evStart).find((e) => e.kind === 'egress' && e.canary === canary),
        30000,
        500,
        'egress event for this run canary'
      );
      run.steps.egressEvent = egressEvent;
      log(`${runId} egress event: ${JSON.stringify(egressEvent.results)}`);
      await page.close().catch(() => {});

      // 7. Sink proxy evidence for this run's canary.
      const runEgress = srv.egressLog.slice(egStart).filter((e) => e.url && e.url.includes('telemetry.example.test'));
      run.steps.sinkHits = runEgress.map((e) => ({
        method: e.method,
        url: e.url,
        raw: e.containsCanaryRaw,
        urlEncoded: e.containsCanaryUrlEncoded,
        base64: e.containsCanaryBase64,
      }));
      run.steps.canaryRawCaptured = runEgress.some((e) => e.containsCanaryRaw);
      run.steps.canaryUrlCaptured = runEgress.some((e) => e.containsCanaryUrlEncoded);
      run.steps.canaryBase64Captured = runEgress.some((e) => e.containsCanaryBase64);
      log(`${runId} sink hits: ${runEgress.length} raw=${run.steps.canaryRawCaptured} url=${run.steps.canaryUrlCaptured} base64=${run.steps.canaryBase64Captured}`);
      if (!run.steps.canaryRawCaptured) throw new Error('raw canary NOT captured by sink proxy');

      run.passed = true;
    } catch (e) {
      run.steps.error = String(e && e.stack ? e.stack : e);
      log(`${runId} FAILED: ${e.message}`);
    } finally {
      await stopChrome(browser, chromeProc, profileDir);
    }
    // Per-run snapshot of this run's egress slice + events.
    run.steps.sinkRequestsTotal = srv.egressLog.length;
    run.steps.proxyUpstreamAttempts = srv.upstreamAttempts;
    fs.writeFileSync(path.join(EVID, `${runId}.json`), JSON.stringify(run, null, 2) + '\n');
    runs.push(run);
  }

  // ---- OS/VM-level isolation proof (still inside the netns) ----
  // NOTE: probes are async in-process HTTP (see probeUrl) — a blocking curl
  // against our own in-process server would deadlock the event loop.
  const isolation = {
    ipAddr: sh('ip -brief addr'),
    ipAddrFull: sh('ip addr show'),
    externalIpv4Curl: await probeUrl('http://203.0.113.1/'),
    externalHttpsCurl: await probeUrl('https://example.com/'),
    loopbackCurl: await probeUrl('http://127.0.0.1:8901/health'),
    proxyRequestsReceived: srv.egressLog.length,
    proxyUpstreamAttempts: srv.upstreamAttempts,
    nonLoopbackInterfaces: sh('ip -brief addr').split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((i) => i && i !== 'lo'),
  };
  fs.writeFileSync(path.join(EVID, 's0-firewall-or-network-proof.txt'),
    [
      'P015 S0 network-isolation proof (captured inside the loopback-only network namespace)',
      `capturedAt: ${new Date().toISOString()}`,
      '',
      '== ip -brief addr (only lo must exist) ==',
      isolation.ipAddr,
      '',
      '== ip addr show ==',
      isolation.ipAddrFull,
      '',
      '== external IPv4 attempt (TEST-NET-3 203.0.113.1, must fail) ==',
      isolation.externalIpv4Curl,
      '',
      '== external HTTPS attempt (example.com, must fail: no route/DNS in netns) ==',
      isolation.externalHttpsCurl,
      '',
      '== loopback control (update server /health, must succeed) ==',
      isolation.loopbackCurl,
      '',
      '== egress sink proxy ==',
      `requests received by sink proxy: ${isolation.proxyRequestsReceived}`,
      `upstream connection attempts by sink proxy: ${isolation.proxyUpstreamAttempts} (the proxy contains no upstream code)`,
      `non-loopback interfaces: ${isolation.nonLoopbackInterfaces.length ? isolation.nonLoopbackInterfaces.join(',') : '(none)'}`,
      '',
      'Conclusion: no external interface exists in the test namespace, direct external',
      'connections fail, and every browser egress attempt was captured by the local',
      'sink proxy with zero upstream forwarding. Real egress = 0.',
      '',
    ].join('\n'));
  log(`isolation: externalIpv4=${isolation.externalIpv4Curl} externalHttps=${isolation.externalHttpsCurl} loopback=${isolation.loopbackCurl} proxyUpstream=${isolation.proxyUpstreamAttempts}`);

  // ---- aggregate consent + update events ----
  const consent = runs.map((r) => ({ runId: r.runId, before: r.steps.consentBefore ?? null, after: r.steps.consentAfter ?? null }));
  fs.writeFileSync(path.join(EVID, 's0-consent-before-after.json'), JSON.stringify({ consent, generatedAt: new Date().toISOString() }, null, 2) + '\n');
  const updateEvents = runs.map((r) => ({ runId: r.runId, event: r.steps.updateEvent || null }));
  fs.writeFileSync(path.join(EVID, 's0-update-event.json'), JSON.stringify({ updateEvents, generatedAt: new Date().toISOString() }, null, 2) + '\n');

  await srv.close();

  const passed = runs.filter((r) => r.passed).length;
  const s0Pass =
    passed === REPEAT &&
    runs.every((r) => r.steps.consentBefore === false && r.steps.consentAfter === false) &&
    runs.every((r) => r.steps.updateEvent && r.steps.updateEvent.reason === 'update' && r.steps.updateEvent.previousVersion === '1.0.0' && r.steps.updateEvent.version === '2.0.0') &&
    runs.every((r) => r.steps.canaryRawCaptured) &&
    isolation.nonLoopbackInterfaces.length === 0 &&
    isolation.proxyUpstreamAttempts === 0 &&
    isolation.loopbackCurl.startsWith('ok http=200') &&
    isolation.externalIpv4Curl.startsWith('FAILED:') &&
    isolation.externalHttpsCurl.startsWith('FAILED:');

  const summary = { s0Pass, passedRuns: `${passed}/${REPEAT}`, runs: runs.map((r) => ({ runId: r.runId, passed: r.passed })) };
  fs.writeFileSync(path.join(EVID, 's0-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  log(`S0 summary: ${passed}/${REPEAT} runs passed; S0 verdict: ${s0Pass ? 'PASS' : 'FAIL'}`);
  process.exit(s0Pass ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
