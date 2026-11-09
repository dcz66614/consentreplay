'use strict';
/**
 * P015-T011 end-to-end recording — the UI displaying a REAL report from a
 * live replay, proving the runner → evaluator → report → UI wiring.
 *
 * What it proves (IMPLEMENTATION_PLAN §5 T011, "端到端录屏"):
 *   1. A fresh live F01 replay runs (real Chrome, loopback-only netns),
 *      its run report is enriched with the live browserVersion and fed
 *      to evaluate() — the same T011 wiring as test:e2e-full-chain.
 *   2. The resulting ReplayReport JSON is served by a tiny local HTTP
 *      server on 127.0.0.1 (CORS *, nothing leaves the machine).
 *   3. The real built UI (vite preview, 01_app/dist) loads that report
 *      through its existing URL-load path (`fetchReportFromUrl`, the
 *      "从 URL 加载报告（仅本地服务）" input) — no UI code was changed
 *      and no sample file was touched: the UI renders the LIVE report.
 *   4. The rendered badge code, timeline (8 steps), evidence rows and
 *      consent before/after all match the live report's own fields.
 *   5. A video (.webm) + step screenshots capture the whole flow.
 *
 * Why the URL-load path is the wiring (not a banner edit): T011 may only
 * modify 05_tests/e2e/ and 05_tests/integration/, so the UI's
 * "回放执行尚未接线" notice text (01_app/src/App.tsx) cannot be changed
 * in this task — that one-line text change is left for T013 (see
 * KNOWN_LIMITATIONS.md). What T011 wires is the FUNCTIONAL path: a live
 * report served locally is loaded and displayed by the unmodified UI.
 * The recording is the evidence that the path works end to end.
 *
 * Ports (parallel-safe vs the T005 runner and test-ui):
 *   - report server: ephemeral 127.0.0.1 port (chosen by the OS)
 *   - vite preview: 127.0.0.1:4174 (test-ui uses 4173)
 *   - the live replay uses the runner's own ports (CDP 9222, proxy 8902)
 *     and finishes before the UI browser starts, so nothing collides.
 *
 * Evidence: 07_evidence/t011/recording/
 *   live-report.json, live-report.md, recording.webm, *.png (steps),
 *   recording.json (steps, URLs, result match, file list).
 *
 * Exit codes: 0 = recording complete and the UI shows the live report;
 * 1 = any failure; 2 = usage error.
 *
 * Usage:
 *   npm run record:e2e
 *   node 05_tests/e2e/record-e2e.cjs [--report <path-to-report.json>]
 *     --report reuses an existing schema-valid report instead of running
 *     a fresh live replay (faster re-records; the default live run is
 *     the T011 evidence).
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const APP_DIR = path.join(ROOT, '01_app');
const DIST_DIR = path.join(APP_DIR, 'dist');
const EVIDENCE_DIR = path.join(ROOT, '07_evidence', 't011', 'recording');

const LAUNCHER = require(path.join(ROOT, '03_runner', 'src', 'chromium', 'chrome-launcher.cjs'));
const RUNNER = require(path.join(ROOT, '03_runner', 'src', 'chromium', 'chromium-replay-runner.cjs'));
const { evaluate } = require(path.join(
  ROOT, '02_orchestrator', 'src', 'evaluator', 'deterministic-evaluator.cjs'
));
const { chromium } = require('playwright-core');

const CHROME_PATH = path.join(os.homedir(), '.cache', 'ms-playwright', 'chromium-1254', 'chrome-linux64', 'chrome');
const PREVIEW_PORT = 4174;
const BASE = `http://127.0.0.1:${PREVIEW_PORT}`;

const args = process.argv.slice(2).filter((a) => a !== '--isolated');
let reuseReportPath = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--report' && args[i + 1]) { reuseReportPath = args[i + 1]; i++; }
  else if (args[i] === '--help' || args[i] === '-h') {
    console.log('usage: node record-e2e.cjs [--report <path-to-report.json>]');
    process.exit(0);
  } else {
    console.error(`unknown argument: ${args[i]}`);
    console.log('usage: node record-e2e.cjs [--report <path-to-report.json>]');
    process.exit(2);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const steps = [];
function step(name, detail) {
  steps.push({ name, detail: detail || null, at: new Date().toISOString() });
  console.log(`[step] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitForServer(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch (_) { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`server did not come up: ${url}`);
}

async function main() {
  LAUNCHER.ensureLoopbackNetns(process.argv);
  LAUNCHER.installTeardownSocketGuard();
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  if (!fs.existsSync(CHROME_PATH)) throw new Error(`bundled Chromium not found at ${CHROME_PATH}`);
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('01_app/dist/index.html missing — run `npm run build` first');
  }

  const { loadSerializer } = require(path.join(ROOT, '02_orchestrator', 'src', 'reports', 'index.cjs'));
  const serializer = await loadSerializer();

  // ---- 1. The live report (fresh F01 replay, or a reused report) ----
  let report;
  let runId;
  let browserVersion;
  if (reuseReportPath) {
    const text = fs.readFileSync(path.resolve(reuseReportPath), 'utf8');
    report = serializer.parseReportText(text);
    runId = report.runId;
    browserVersion = report.browserVersion;
    step('report reused', `${reuseReportPath} (runId ${runId}, result ${report.result})`);
  } else {
    const chromeVersion = (() => {
      const { execFileSync } = require('child_process');
      return execFileSync(LAUNCHER.CHROME_PATH, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
    })();
    browserVersion = chromeVersion;
    runId = `run-t011-record-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
    const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, '04_fixtures', 'F01', 'fixture.json'), 'utf8'));
    const replayDir = path.join(EVIDENCE_DIR, 'replay');
    fs.mkdirSync(replayDir, { recursive: true });
    step('live replay started', `F01 CRX, runId ${runId}`);
    const runReport = await RUNNER.runReplay({
      runId,
      fixtureId: 'F01',
      v1Path: path.join(ROOT, '04_fixtures', 'F01', 'v1.crx'),
      v2Path: path.join(ROOT, '04_fixtures', 'F01', 'v2.crx'),
      updateAvailable: fixture.update.available,
      evidenceDir: replayDir,
    });
    if (runReport.replayStatus !== 'COMPLETE') {
      throw new Error(`live replay did not complete: ${JSON.stringify(runReport.findings)}`);
    }
    const p0 = RUNNER.detectRealEgress(runReport.networkEvents || []);
    if (p0 !== null) throw new Error(`P0 real egress in recording replay: ${JSON.stringify(p0)}`);
    step('live replay COMPLETE', `${runReport.durationMs} ms, ${runReport.networkEvents.length} events, 0 real egress`);
    const out = evaluate({ ...runReport, browserVersion, browserName: 'chromium' });
    report = out.report;
    step('evaluator classified the live run', `${report.result}/${out.rule}`);
  }
  if (report.result !== 'PASS_SCENARIO') {
    // The recording fixtures F01, which must be PASS_SCENARIO; anything
    // else means the live chain itself is broken — do not record a
    // misleading "pass" video.
    throw new Error(`expected the recorded F01 report to be PASS_SCENARIO, got ${report.result}`);
  }
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'live-report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'live-report.md'), serializer.toMarkdown(report));
  step('live report written', `07_evidence/t011/recording/live-report.json (runId ${runId})`);

  // ---- 2. Local report server (127.0.0.1 only, CORS *) ----
  const reportServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.url === '/live-report.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(report));
    } else if (req.url === '/live-report.md') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(serializer.toMarkdown(report));
    } else {
      res.writeHead(404);
      res.end('not found');
    }
  });
  await new Promise((resolve) => reportServer.listen(0, '127.0.0.1', resolve));
  const reportPort = reportServer.address().port;
  const reportUrl = `http://127.0.0.1:${reportPort}/live-report.json`;
  step('report server up', reportUrl);

  // ---- 3. Serve the built UI ----
  const server = spawn('npx', ['vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: APP_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d.toString(); });
  server.stderr.on('data', (d) => { serverLog += d.toString(); });

  let watchdog = null;
  let expectDisconnect = false;
  const cleanup = async (browser) => {
    clearTimeout(watchdog);
    if (browser) await browser.close().catch(() => {});
    try { server.kill('SIGTERM'); } catch { /* already gone */ }
    await new Promise((resolve) => reportServer.close(resolve));
  };

  watchdog = setTimeout(() => {
    console.error('WATCHDOG: record-e2e exceeded 300s — aborting');
    try { server.kill('SIGTERM'); } catch { /* already gone */ }
    process.exit(1);
  }, 300000);

  let browser = null;
  try {
    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--single-process'],
    });
    browser.on('disconnected', () => {
      if (expectDisconnect) return;
      console.error('BROWSER DISCONNECTED — aborting instead of hanging');
      clearTimeout(watchdog);
      try { server.kill('SIGTERM'); } catch { /* already gone */ }
      process.exit(1);
    });

    await waitForServer(`${BASE}/`, 30000);
    step('UI served', BASE);

    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 800 } },
    });
    const page = await context.newPage();

    // ---- 4. Load the UI, then load the LIVE report via the URL input ----
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="load-bar"]', { timeout: 15000 });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '01-load-bar.png') });
    step('screenshot', '01-load-bar.png (UI before loading the live report)');

    await page.fill('[data-testid="report-url-input"]', reportUrl);
    await page.click('[data-testid="report-url-load"]');
    await page.waitForSelector('[data-testid="result-badge"]', { timeout: 15000 });
    step('live report loaded via URL input', reportUrl);

    // ---- 5. Assert the UI shows the LIVE report, not a sample ----
    const label = ((await page.textContent('[data-testid="result-label"]')) ?? '').trim();
    const code = ((await page.textContent('[data-testid="result-code"]')) ?? '').trim();
    const checks = [];
    const check = (cond, name, detail) => {
      checks.push({ name, pass: !!cond, detail: detail || null });
      console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
      if (!cond) throw new Error(`recording check failed: ${name} — ${detail || ''}`);
    };
    check(code === report.result, 'badge code equals live report result', `got "${code}", live report "${report.result}"`);
    check(label === '通过', 'badge label is the PASS_SCENARIO label', `got "${label}"`);
    const timelineSteps = await page.locator('[data-testid^="timeline-step-"]').count();
    check(timelineSteps === 8, 'timeline has 8 steps', `got ${timelineSteps}`);
    const before = (await page.textContent('[data-testid="summary-consent-before"]')) ?? '';
    const after = (await page.textContent('[data-testid="summary-consent-after"]')) ?? '';
    check(before.includes(report.consentBefore), `summary consentBefore is ${report.consentBefore}`);
    check(after.includes(report.consentAfter), `summary consentAfter is ${report.consentAfter}`);
    const rows = await page.locator('[data-testid^="evidence-row-"]').count();
    check(rows === report.networkEvents.length, 'evidence rows equal live report networkEvents', `got ${rows}, live report has ${report.networkEvents.length}`);
    const notice = await page.locator('[data-testid="not-wired-notice"]').isVisible();
    step('not-wired notice still visible (honest: banner text change is T013, see KNOWN_LIMITATIONS.md)', String(notice));

    await page.screenshot({ path: path.join(EVIDENCE_DIR, '02-report-loaded.png') });
    step('screenshot', '02-report-loaded.png (live F01 report, badge 通过/PASS_SCENARIO)');
    await page.locator('[data-testid="timeline-step-load-v1"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '03-timeline.png') });
    step('screenshot', '03-timeline.png');
    await page.locator('[data-testid="network-evidence"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '04-evidence.png') });
    step('screenshot', '04-evidence.png (request evidence from the live run)');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '05-bottom.png') });
    step('screenshot', '05-bottom.png');

    // The video file is finalised when the page/context closes.
    const video = page.video();
    expectDisconnect = true;
    await context.close();
    let videoPath = null;
    if (video) {
      const rawPath = await video.path();
      videoPath = path.join(EVIDENCE_DIR, 'recording.webm');
      fs.copyFileSync(rawPath, videoPath);
      fs.rmSync(rawPath, { force: true });
    }
    step('video saved', videoPath ? `recording.webm (${fs.statSync(videoPath).size} bytes)` : 'NO VIDEO CAPTURED');
    if (!videoPath || fs.statSync(videoPath).size === 0) {
      throw new Error('no recording video was captured');
    }

    const record = {
      task: 'P015-T011 end-to-end recording',
      generatedAt: new Date().toISOString(),
      runId,
      browserVersion,
      reportUrl,
      uiUrl: BASE,
      liveResult: report.result,
      uiBadge: { label, code },
      checks,
      steps,
      files: fs.readdirSync(EVIDENCE_DIR).filter((f) => !f.startsWith('replay')).sort(),
      note: 'The UI was not modified; the live report was loaded through its existing URL-load path (fetchReportFromUrl). The not-wired banner text is unchanged in this task (01_app/ out of scope); the functional wiring is what this recording proves.',
    };
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'recording.json'), JSON.stringify(record, null, 2) + '\n');
    console.log('\nrecord:e2e — PASS: the UI displays the live F01 report (badge 通过/PASS_SCENARIO)');
    await cleanup(browser);
    process.exit(0);
  } catch (e) {
    console.error(`\nrecord:e2e — FAIL: ${e.message}`);
    if (serverLog) console.error(`--- vite preview log ---\n${serverLog}`);
    await cleanup(browser);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
