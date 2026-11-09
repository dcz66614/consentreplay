'use strict';
/**
 * P015-T010 `npm run test:ui` — Playwright UI acceptance for the S3 UI.
 *
 * Serves the built app (01_app/dist) with `vite preview` on 127.0.0.1:4173
 * and drives the bundled Chromium from ~/.cache/ms-playwright. Checks:
 *   1. All six result states render with the §7 display mapping, for all
 *      nine bundled samples (8 frozen goldens + 1 synthetic NO_EGRESS).
 *   2. Timeline (8 steps), evidence table row counts and summary fields
 *      agree with the sample report JSON.
 *   3. Evidence detail: clicking a canary row shows the record; an HTTPS
 *      row shows "内容不可见" (TLS is never decrypted).
 *   4. Error state (failing URL load) + recovery button back to F01.
 *   5. Report loading from a URL and from a local file (File API).
 *   6. Package wizard validation + scenario JSON download; canary
 *      generation shape; manifest.json summary reading.
 *   7. Export downloads: JSON equals the loaded report; Markdown contains
 *      the result and runId.
 *   8. The "回放执行尚未接线（T011）" honesty notice is visible.
 * Screenshots of the key states go to 07_evidence/t010/screenshots/.
 * Exit 0 iff every check passes, else 1. Exit codes are real.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..', '..');
const APP_DIR = path.join(ROOT, '01_app');
const DIST_DIR = path.join(APP_DIR, 'dist');
const SAMPLES_DIR = path.join(DIST_DIR, 'samples');
const OUT_DIR = path.join(ROOT, '07_evidence', 't010');
const SHOT_DIR = path.join(OUT_DIR, 'screenshots');
const PORT = 4173;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME_PATH = path.join(os.homedir(), '.cache', 'ms-playwright', 'chromium-1254', 'chrome-linux64', 'chrome');

const EXPECTED = {
  F01: { label: '通过', result: 'PASS_SCENARIO' },
  F02: { label: '失败 FAIL', result: 'OPT_OUT_RESET' },
  F03: { label: '失败 FAIL', result: 'CANARY_EGRESS' },
  F04: { label: '失败 FAIL', result: 'CANARY_EGRESS' },
  F05: { label: '失败 FAIL', result: 'CANARY_EGRESS' },
  F06: { label: '需人工审查', result: 'OUTBOUND_WHILE_OPTED_OUT' },
  F07: { label: '未完成', result: 'INCOMPLETE' },
  F08: { label: '未完成', result: 'INCOMPLETE' },
  'SYN-NO-EGRESS': { label: '未观察到外发', result: 'NO_EGRESS_OBSERVED' },
};

let passed = 0;
let failed = 0;
let watchdog = null;
const failures = [];
function check(ok, label, detail) {
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(`${label}${detail ? ` (${detail})` : ''}`);
    console.log(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function readSample(id) {
  return JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, `${id}.json`), 'utf8'));
}

function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    (function poll() {
      http.get(url, (res) => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() > deadline) reject(new Error(`server did not come up at ${url}`));
        else setTimeout(poll, 250);
      });
    })();
  });
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`bundled Chromium not found at ${CHROME_PATH}`);
  }
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('01_app/dist/index.html missing — run `npm run build` first');
  }
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: APP_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d.toString(); });
  server.stderr.on('data', (d) => { serverLog += d.toString(); });

  // --disable-dev-shm-usage: the VM's /dev/shm is only 794 MB and memory
  // is near-full; without this flag Chrome's renderer can die mid-run
  // (first observed 2026-11-07 ~05:28: browser gone after 5 screenshots,
  // Playwright hung on the half-open CDP socket). Chrome then uses /tmp.

  // Watchdog: never hang forever. If the browser dies again, abort loudly
  // instead of waiting on a half-open CDP socket.
  watchdog = setTimeout(() => {
    console.error('WATCHDOG: test-ui exceeded 300s — aborting (suspect browser died)');
    try { server.kill('SIGTERM'); } catch { /* already gone */ }
    process.exit(1);
  }, 300000);

  let expectDisconnect = false;

  async function launchBrowser() {
    // --single-process: one Chrome process uses less memory on this
    // near-full VM and a crash becomes a clean disconnect (fast-fail
    // below) instead of a half-open hang.
    const b = await chromium.launch({
      executablePath: CHROME_PATH,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--single-process'],
    });
    b.on('disconnected', () => {
      // An intentional browser.close() (planned relaunch between stages)
      // also fires this event — only abort on unexpected disconnects.
      if (expectDisconnect) return;
      console.error('BROWSER DISCONNECTED — aborting instead of hanging');
      clearTimeout(watchdog);
      try { server.kill('SIGTERM'); } catch { /* already gone */ }
      process.exit(1);
    });
    return b;
  }

  let browser = await launchBrowser();
  try {
    await waitForServer(`${BASE}/`, 30000);
    let context = await browser.newContext({ acceptDownloads: true });
    let page = await context.newPage();

    // 1–2. All nine samples: §7 mapping, timeline, evidence, summary.
    for (const [id, exp] of Object.entries(EXPECTED)) {
      const report = readSample(id);
      await page.goto(`${BASE}/?sample=${id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
      const label = (await page.textContent('[data-testid="result-label"]')) ?? '';
      const code = ((await page.textContent('[data-testid="result-code"]')) ?? '').trim();
      check(label.includes(exp.label), `${id} badge label is ${exp.label}`, `got "${label.trim()}"`);
      check(code === exp.result, `${id} badge code is ${exp.result}`, `got "${code}"`);
      const steps = await page.locator('[data-testid^="timeline-step-"]').count();
      check(steps === 8, `${id} timeline has 8 steps`, `got ${steps}`);
      const before = (await page.textContent('[data-testid="summary-consent-before"]')) ?? '';
      const after = (await page.textContent('[data-testid="summary-consent-after"]')) ?? '';
      check(before.includes(report.consentBefore), `${id} summary consentBefore ${report.consentBefore}`);
      check(after.includes(report.consentAfter), `${id} summary consentAfter ${report.consentAfter}`);
      if (report.networkEvents.length === 0) {
        const panel = (await page.textContent('[data-testid="network-evidence"]')) ?? '';
        check(panel.includes('未观测到任何请求'), `${id} evidence panel states no requests observed`);
      } else {
        const rows = await page.locator('[data-testid^="evidence-row-"]').count();
        check(rows === report.networkEvents.length, `${id} evidence rows = ${report.networkEvents.length}`, `got ${rows}`);
      }
      const notice = await page.locator('[data-testid="not-wired-notice"]').isVisible();
      check(notice, `${id} not-wired honesty notice is visible`);
    }

    // Screenshots of the key states (full page).
    for (const id of ['F01', 'F03', 'F06', 'F07', 'SYN-NO-EGRESS']) {
      await page.goto(`${BASE}/?sample=${id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
      await page.screenshot({ path: path.join(SHOT_DIR, `${id}.png`) });
      console.log(`screenshot: ${id}.png`);
    }

    // Fresh browser for the interactive stages: bounds renderer memory
    // growth from the 14 page loads + screenshots above (this VM is
    // near-full on memory; the previous browser died right after this
    // point in two runs).
    await context.close();
    expectDisconnect = true;
    await browser.close();
    browser = await launchBrowser();
    expectDisconnect = false;
    context = await browser.newContext({ acceptDownloads: true });
    page = await context.newPage();

    // 3. Evidence detail: canary row + HTTPS row.
    const f03 = readSample('F03');
    const canaryEv = f03.networkEvents.find((e) => e.containsCanary === true);
    await page.goto(`${BASE}/?sample=F03`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
    if (canaryEv) {
      await page.click(`[data-testid="evidence-row-${canaryEv.eventId}"]`);
      await page.waitForSelector('[data-testid="event-detail"]', { timeout: 5000 });
      const detail = (await page.textContent('[data-testid="event-detail"]')) ?? '';
      check(detail.includes(canaryEv.host), 'canary row detail shows the event host');
      check(detail.includes('是'), 'canary row detail says contains canary');
    } else {
      check(false, 'F03 has a canary event to click');
    }
    // HTTPS visibility wording: no bundled sample has an https event (all
    // golden events are http), so load a synthetic schema-valid report —
    // F06 with its sink event rewritten to https / encrypted_unknown /
    // containsCanary 'unknown' (exactly the TLS case: only the CONNECT
    // host is visible) — through the file input and check the wording.
    const httpsReport = readSample('F06');
    const sinkEv = httpsReport.networkEvents.find((e) => e.redirectedToLocalSink === true);
    if (!sinkEv) {
      check(false, 'F06 has a sink event to rewrite as https');
    } else {
      sinkEv.scheme = 'https';
      sinkEv.containsCanary = 'unknown';
      sinkEv.canaryEncoding = 'unknown';
      sinkEv.payloadVisibility = 'encrypted_unknown';
      const httpsReportPath = path.join(OUT_DIR, 'tmp-https-report.json');
      fs.writeFileSync(httpsReportPath, JSON.stringify(httpsReport, null, 2));
      await page.setInputFiles('[data-testid="report-file-input"]', httpsReportPath);
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="result-code"]')?.textContent ?? '').trim() === 'OUTBOUND_WHILE_OPTED_OUT',
        { timeout: 15000 },
      );
      check(true, 'synthetic https report loads and still validates (OUTBOUND_WHILE_OPTED_OUT)');
      await page.click(`[data-testid="evidence-row-${sinkEv.eventId}"]`);
      await page.waitForSelector('[data-testid="event-detail"]', { timeout: 5000 });
      const detail = (await page.textContent('[data-testid="event-detail"]')) ?? '';
      check(detail.includes('内容不可见'), 'HTTPS row detail says content is not visible (TLS never decrypted)');
      fs.unlinkSync(httpsReportPath);
    }

    // 4. Error state + recovery. An unknown ?sample= id intentionally
    // falls back to F01 in the app, so the error path is exercised
    // through a failing URL load instead.
    await page.goto(`${BASE}/?sample=F01`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
    await page.fill('[data-testid="report-url-input"]', '/samples/NOPE.json');
    await page.click('[data-testid="report-url-load"]');
    await page.waitForSelector('[data-testid="load-error"]', { timeout: 15000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'ERROR.png') });
    console.log('screenshot: ERROR.png');
    await page.getByText('加载 F01 示例').click();
    await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
    const codeAfterRecovery = ((await page.textContent('[data-testid="result-code"]')) ?? '').trim();
    check(codeAfterRecovery === 'PASS_SCENARIO', 'error recovery loads F01', `got "${codeAfterRecovery}"`);

    // 5a. Load from URL.
    await page.goto(`${BASE}/?sample=F01`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
    await page.fill('[data-testid="report-url-input"]', '/samples/F02.json');
    await page.click('[data-testid="report-url-load"]');
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="result-code"]')?.textContent ?? '').trim() === 'OPT_OUT_RESET',
      { timeout: 15000 },
    );
    check(true, 'URL load switches the report to F02 (OPT_OUT_RESET)');

    // 5b. Load from a local file.
    await page.setInputFiles('[data-testid="report-file-input"]', path.join(SAMPLES_DIR, 'F06.json'));
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="result-code"]')?.textContent ?? '').trim() === 'OUTBOUND_WHILE_OPTED_OUT',
      { timeout: 15000 },
    );
    check(true, 'file load switches the report to F06 (OUTBOUND_WHILE_OPTED_OUT)');

    // 6a. Wizard validation + scenario download.
    await page.goto(`${BASE}/?sample=F01`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
    const problemsBefore = await page.locator('[data-testid="scenario-problems"]').count();
    check(problemsBefore === 1, 'wizard shows validation problems while V1/V2 are empty');
    await page.fill('[data-testid="v1-path"]', '/tmp/ext-v1');
    await page.fill('[data-testid="v2-path"]', '/tmp/ext-v2');
    await page.waitForSelector('[data-testid="scenario-ok"]', { timeout: 5000 });
    check(true, 'wizard reports the scenario valid once V1/V2 paths are filled');
    const [scenarioDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('[data-testid="download-scenario"]'),
    ]);
    const scenarioPath = await scenarioDownload.path();
    const scenario = JSON.parse(fs.readFileSync(scenarioPath, 'utf8'));
    check(scenario.v1PackageId === '/tmp/ext-v1', 'downloaded scenario has the V1 path');
    check(scenario.v2PackageId === '/tmp/ext-v2', 'downloaded scenario has the V2 path');
    check(scenario.consentProbe.area === 'local', 'downloaded scenario probe area is local');
    check(scenario.triggerSelector === '#send-button', 'downloaded scenario trigger selector is #send-button');

    // 6a-bis. mockPagePath must be a local address (F-17, T013). The old
    // regex accepted any IPv4 address; 8.8.8.8 must now fail validation
    // and 127.0.0.1:8901 must pass.
    await page.fill('[data-testid="mock-page-path"]', '8.8.8.8');
    await page.waitForSelector('[data-testid="scenario-problems"]', { timeout: 5000 });
    check(true, 'mockPagePath 8.8.8.8 is rejected (not a local address)');
    const problemsText = (await page.textContent('[data-testid="scenario-problems"]')) ?? '';
    check(problemsText.includes('127.0.0.1'), 'mockPagePath rejection names the local-only rule', problemsText);
    await page.fill('[data-testid="mock-page-path"]', '127.0.0.1:8901');
    await page.waitForSelector('[data-testid="scenario-ok"]', { timeout: 5000 });
    check(true, 'mockPagePath 127.0.0.1:8901 is accepted');

    // 6b. Canary generation shape.
    await page.click('[data-testid="generate-canary"]');
    const canaryValue = await page.inputValue('[data-testid="canary-text"]');
    check(/^CRP_CANARY_[0-9a-f]{32}\+[0-9a-f]{32}$/.test(canaryValue), 'generated canary matches CRP_CANARY_<16hex>+<16hex>', `got "${canaryValue}"`);

    // 6c. Manifest summary reading.
    const manifestPath = path.join(OUT_DIR, 'tmp-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify({
      manifest_version: 3,
      name: 'Test Ext',
      version: '1.2.3',
      permissions: ['storage'],
      host_permissions: ['https://example.test/*'],
    }, null, 2));
    await page.setInputFiles('[data-testid="v1-manifest-file"]', manifestPath);
    await page.waitForSelector('[data-testid="manifest-v1"]', { timeout: 5000 });
    const manifestText = (await page.textContent('[data-testid="manifest-v1"]')) ?? '';
    check(manifestText.includes('Test Ext') && manifestText.includes('1.2.3'), 'manifest summary shows name and version');
    check(manifestText.includes('storage'), 'manifest summary shows permissions');
    fs.unlinkSync(manifestPath);

    // 7. Export downloads: JSON equals the loaded report; Markdown traces it.
    const f01 = readSample('F01');
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('[data-testid="export-json"]'),
    ]);
    const exportedJson = JSON.parse(fs.readFileSync(await jsonDownload.path(), 'utf8'));
    const deepEqual = JSON.stringify(exportedJson) === JSON.stringify(f01);
    check(deepEqual, 'exported JSON equals the loaded F01 report');
    const [mdDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('[data-testid="export-markdown"]'),
    ]);
    const exportedMd = fs.readFileSync(await mdDownload.path(), 'utf8');
    check(exportedMd.includes('PASS_SCENARIO') && exportedMd.includes(f01.runId), 'exported Markdown contains result and runId');
    check(exportedMd.includes('仅限本次测试场景'), 'exported PASS Markdown states the scope limit');
    check(!exportedMd.includes('安全分数'), 'exported Markdown contains no fabricated safety score');

    await context.close();
  } finally {
    expectDisconnect = true;
    await browser.close().catch(() => {});
    server.kill('SIGTERM');
  }

  console.log(`\ntest:ui — ${passed} passed, ${failed} failed`);
  if (failed > 0) console.log(`failures: ${failures.join(' | ')}`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'ui-summary.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), passed, failed, failures }, null, 2)}\n`,
  );
  clearTimeout(watchdog);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  console.error(`\ntest:ui — ${passed} passed, ${failed} failed (runner error)`);
  if (watchdog) clearTimeout(watchdog);
  process.exitCode = 1;
});
