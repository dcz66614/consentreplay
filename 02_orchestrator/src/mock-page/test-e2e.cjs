'use strict';
/**
 * P015-T008 `npm run test:e2e -- mock-page`.
 *
 * End-to-end proof with REAL Chromium (Playwright bundled Chromium,
 * direct launch + connectOverCDP — the S0/T005-proven route, reused
 * read-only from 03_runner/src/chromium/chrome-launcher.cjs):
 *  1. MockAIPageServer serves the product mock page on 127.0.0.1.
 *  2. Chrome opens it; the run canary is present in the DOM.
 *  3. executeTrigger clicks #send-button; a new chat message carrying
 *     the canary appears and the trigger counter advances to 1.
 *  4. A screenshot is saved as evidence.
 *  5. Every request the page made is loopback — no external resource
 *     was fetched.
 *  6. A second canary on a second server is served fresh (no reuse,
 *     no stale cache).
 *
 * Ports (fixed, documented, parallel-safe vs the T005 runner):
 *  - CDP 9223 (T005 uses 9222), proxy 8932 (nothing listens there on
 *    purpose: the mock page is 127.0.0.1, which is proxy-bypassed, so
 *    any non-loopback fetch fails fast instead of leaking).
 * The test does NOT run under the loopback-only netns — isolation is
 * T007's scope; this test only proves the mock page + canary +
 * trigger work in a real browser.
 *
 * Evidence: screenshot PNG + JSON record under
 * 07_evidence/t008/e2e/ (created if missing).
 *
 * Exit codes: 0 = all checks pass; 1 = any failure; 2 = usage error.
 * A FAIL verdict MUST exit non-zero (MUSE_VERIFY.md defect #3).
 *
 * Usage:
 *   npm run test:e2e -- mock-page
 *   node 02_orchestrator/src/mock-page/test-e2e.cjs [mock-page|all]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const EVIDENCE_DIR = path.join(ROOT, '07_evidence', 't008', 'e2e');

const { CanaryGenerator } = require('./canary-generator.cjs');
const { MockAIPageServer } = require('./mock-ai-page-server.cjs');
const { executeTrigger } = require('../../../03_runner/src/triggers/trigger.cjs');
const LAUNCHER = require('../../../03_runner/src/chromium/chrome-launcher.cjs');

const CDP_PORT = 9223;
const PROXY_PORT = 8932;

let passed = 0;
let failed = 0;
const failures = [];
const evidence = { checks: [] };

function check(cond, label, detail) {
  evidence.checks.push({ label, pass: !!cond, detail: detail || null });
  if (cond) {
    passed++;
    console.log(`[PASS] ${label}`);
  } else {
    failed++;
    failures.push(label);
    console.log(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function isLoopbackUrl(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch (_) {
    return false;
  }
}

async function main() {
  const filter = process.argv[2] || 'all';
  if (filter !== 'mock-page' && filter !== 'all') {
    console.log(`unknown filter: ${filter} (expected mock-page|all)`);
    process.exit(2);
  }
  LAUNCHER.installTeardownSocketGuard();
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  const gen = new CanaryGenerator();
  const canary = gen.generate();
  const canary2 = gen.generate();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runId = `e2e-${stamp}`;
  evidence.runId = runId;
  evidence.canary = canary;
  evidence.canary2 = canary2;

  const server = new MockAIPageServer({ canary });
  const server2 = new MockAIPageServer({ canary: canary2 });
  let profileDir = null;
  let chromeProc = null;
  let browser = null;
  try {
    await server.listen();
    await server2.listen();
    check(!!server.url, 'e2e: mock server 1 listening on 127.0.0.1', server.url);
    check(!!server2.url, 'e2e: mock server 2 listening on 127.0.0.1', server2.url);
    check(server.url !== server2.url, 'e2e: two servers use different ephemeral ports');

    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 't008-e2e-profile-'));
    const { chromium } = require('playwright-core');
    ({ browser, chromeProc } = await LAUNCHER.launchChrome(chromium, profileDir, {
      cdpPort: CDP_PORT,
      proxyPort: PROXY_PORT,
    }));
    const context = browser.contexts()[0];
    check(!!context, 'e2e: Chrome launched and connected over CDP');

    // ---- round 1: page + canary + trigger + screenshot ----
    const page = await context.newPage();
    const requestedUrls = [];
    page.on('request', (req) => requestedUrls.push(req.url()));
    await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    check(true, 'e2e: mock page loaded in real Chrome', server.url);

    const canaryInDom = await page.evaluate(() => document.getElementById('canary').textContent);
    check(canaryInDom === canary, 'e2e: run canary present in #canary element', `dom=${JSON.stringify(canaryInDom)}`);
    const bodyText = await page.evaluate(() => document.body.innerText);
    check(bodyText.includes(canary), 'e2e: run canary present in visible chat text');
    check(bodyText.includes('Synthetic AI chat'), 'e2e: synthetic banner visible');

    const trigger = await executeTrigger(page, { triggerSelector: '#send-button', timeoutMs: 10000 });
    check(trigger.verified === true, 'e2e: trigger #send-button verified', JSON.stringify(trigger));
    check(trigger.triggerCount === 1, 'e2e: trigger counter advanced to 1', `count=${trigger.triggerCount}`);
    const sent = await page.evaluate(() => {
      const el = document.querySelector('.msg.user.sent');
      return el ? el.textContent : null;
    });
    check(!!sent && sent.includes(canary), 'e2e: trigger appended a chat message carrying the canary', JSON.stringify(sent));

    const shotPath = path.join(EVIDENCE_DIR, `${runId}.png`);
    await page.screenshot({ path: shotPath });
    check(fs.existsSync(shotPath) && fs.statSync(shotPath).size > 0, 'e2e: screenshot saved as evidence', shotPath);
    evidence.screenshot = shotPath;

    const nonLoopback = requestedUrls.filter((u) => !isLoopbackUrl(u));
    check(requestedUrls.length >= 1, 'e2e: page made at least one (loopback) request', `n=${requestedUrls.length}`);
    check(nonLoopback.length === 0, 'e2e: no non-loopback request was made by the page', JSON.stringify(nonLoopback));
    evidence.requestedUrls = requestedUrls;

    const mockGets = server.requestLog.filter((r) => r.method === 'GET' && r.path === '/mock-ai.html').length;
    check(mockGets >= 1, 'e2e: server logged the mock page GET', `gets=${mockGets}`);
    await page.close();

    // ---- round 2: fresh canary, no reuse, no stale cache ----
    const page2 = await context.newPage();
    await page2.goto(server2.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    const canaryInDom2 = await page2.evaluate(() => document.getElementById('canary').textContent);
    check(canaryInDom2 === canary2, 'e2e: second server serves the second canary', `dom=${JSON.stringify(canaryInDom2)}`);
    check(canaryInDom2 !== canary, 'e2e: second page does NOT contain the first canary (no reuse/stale cache)');
    await page2.close();
  } catch (e) {
    check(false, 'e2e: unexpected exception', e && e.stack ? e.stack : String(e));
  } finally {
    if (browser || chromeProc) {
      await LAUNCHER.stopChrome(browser, chromeProc, profileDir).catch(() => {});
    }
    await server.close().catch(() => {});
    await server2.close().catch(() => {});
    if (profileDir) {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch (_) {}
    }
  }

  evidence.passed = passed;
  evidence.failed = failed;
  evidence.failures = failures;
  evidence.teardownSocketErrors = LAUNCHER.installTeardownSocketGuard.errors || [];
  const recordPath = path.join(EVIDENCE_DIR, `${runId}.json`);
  try {
    fs.writeFileSync(recordPath, JSON.stringify(evidence, null, 2) + '\n');
    console.log(`evidence record: ${recordPath}`);
  } catch (e) {
    console.log(`WARNING: could not write evidence record: ${e.message}`);
  }
  console.log(`\ntest:e2e (mock-page) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`test:e2e (mock-page) crashed: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
