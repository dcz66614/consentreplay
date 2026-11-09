'use strict';
/**
 * P015-T005 Chrome launcher — direct Chrome launch + connectOverCDP.
 *
 * Reuse of the S0-proven path (s0/run.cjs, read-only, never modified):
 * Playwright's default launch cannot install extensions (its default
 * args include --disable-extensions and the old --headless shell), and
 * ignoreDefaultArgs hangs. So Chrome is launched DIRECTLY with the exact
 * args below (--headless=new) and Playwright drives it over CDP.
 *
 * Launch args are the S0-proven set, unchanged. In particular NO
 * --disable-background-networking: a probe (T005, 2026-11-07) showed it
 * breaks the External Extensions install (no install event in 25s), and
 * Chrome-internal background traffic to Google hosts is handled instead
 * by attribution in the runner (see chromium-replay-runner.cjs
 * CHROME_INTERNAL_HOSTS). Do not "optimise" these flags without
 * re-proving the full update flow.
 *
 * Teardown socket guard (MUSE_VERIFY.md defect #2): the frozen s0
 * server's sink proxy hands the raw CONNECT socket to its handler with
 * no 'error' listener, so a Chrome SIGTERM mid-CONNECT can raise an
 * uncaught ECONNRESET that kills the whole process. The runner cannot
 * patch s0/server.cjs (frozen evidence). Mitigation, same as
 * T003-FIX-01: installTeardownSocketGuard() swallows ONLY socket errors
 * with a teardown-race code (ECONNRESET/EPIPE/ECONNABORTED/ENOTCONN),
 * logs each one and records it in the run report. It cannot manufacture
 * a PASS: every verdict is evidence-based, so a reset that actually lost
 * evidence fails its own check. Every other uncaught exception still
 * exits 1.
 *
 * Exit codes: the CLI scripts own exit codes: 0 = PASS, 1 = FAIL verdict,
 * 2 = usage error. A FAIL verdict MUST exit non-zero (MUSE_VERIFY.md
 * defect #3: s0 run/verify exited 0 even on FAIL). Note (F-18, T013):
 * the old claim "this module never calls process.exit" was wrong —
 * `installTeardownSocketGuard` DOES call `process.exit(1)` for a
 * non-socket uncaught exception (any other uncaught exception still
 * exits 1); `ensureLoopbackNetns` also exits (it re-execs, or exits
 * with the child's status). The library functions (launch/stop/read)
 * never exit; only the guard and the netns re-exec do, and both are
 * documented at their definitions.
 */
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

const CHROME_PATH =
  process.env.CONSENTREPLAY_CHROME ||
  path.join(
    process.env.HOME || '/home/hatch',
    '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
  );
const CDP_PORT = 9222;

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

/**
 * Re-exec the current script under `unshare -rn` (loopback-only netns)
 * unless already isolated. Call at the top of a CLI entry point, before
 * doing any work. Returns true if execution continues in this process,
 * or never returns (the re-exec replaces this process).
 *
 * Shell quoting (F-18, T013): argv elements are single-quoted one by
 * one (embedded single quotes are escaped as '\''), so a path or flag
 * containing spaces, $ or backticks cannot break out of the `sh -c`
 * string. The old `rest.join(' ')` interpolated raw argv into the shell.
 */
function ensureLoopbackNetns(argv) {
  if (netnsIsLoopbackOnly()) return true;
  const script = path.resolve(argv[1]);
  const rest = argv.slice(2).filter((a) => a !== '--isolated');
  console.log('not in a loopback-only netns; re-execing under unshare -rn ...');
  const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const quoted = [script, '--isolated', ...rest].map(shellQuote).join(' ');
  const childArgs = ['-rn', 'sh', '-c', `ip link set lo up; exec node ${quoted}`];
  const r = spawnSync('unshare', childArgs, { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
  return false; // unreachable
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

// S0-proven launch args. Do not add suppression flags without re-proving
// the full update flow (see header comment).
function chromeArgs(profileDir, cdpPort, proxyPort) {
  return [
    '--no-sandbox',
    '--headless=new',
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${cdpPort}`,
    '--no-first-run',
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    '--proxy-bypass-list=127.0.0.1;localhost',
  ];
}

/**
 * Launch Chrome directly and connect over CDP.
 * @returns {Promise<{ browser, context, chromeProc }>}
 */
async function launchChrome(chromium, profileDir, opts) {
  const cdpPort = (opts && opts.cdpPort) || CDP_PORT;
  const proxyPort = (opts && opts.proxyPort) || 8902;
  const { spawn } = require('child_process');
  const chromeProc = spawn(CHROME_PATH, chromeArgs(profileDir, cdpPort, proxyPort), {
    stdio: 'ignore',
    detached: true,
  });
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

/**
 * Fully stop a directly-launched Chrome: disconnect CDP, SIGTERM the
 * process group, SIGKILL if it lingers, and wait until no chrome process
 * uses the profile dir any more (the profile lock must be released
 * before relaunch).
 */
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
      // F-18 (T013): the profile dir is single-quoted (embedded single
      // quotes escaped), so a profile path containing spaces, $ or
      // backticks cannot break out of the shell pipeline.
      const quoted = `'${String(profileDir).replace(/'/g, `'\\''`)}'`;
      const out = sh(`ps aux | grep "[c]hrome-linux64/chrome" | grep -F ${quoted} | wc -l`);
      if (out.trim() === '0') break;
      await sleep(500);
    }
    try {
      process.kill(-chromeProc.pid, 'SIGKILL');
    } catch (_) {}
    await sleep(1000);
  }
}

/**
 * Find the extension's service worker in the context, waking it via the
 * wake page if needed. Returns the Playwright Worker or null.
 */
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

/**
 * Read the whole chrome.storage.local area inside the service worker
 * context (used to find the observer's mirrored last-event record,
 * whose key name differs per fixture: s0_last_event,
 * consentReplayLastEvent, ...).
 */
async function readStorageAll(sw) {
  return sw.evaluate(() => chrome.storage.local.get(null));
}

// --- Teardown socket guard (MUSE_VERIFY.md defect #2) ---
const TEARDOWN_SOCKET_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN']);
let guardInstalled = false;

/**
 * Install the process-level teardown-socket guard. Safe to call more
 * than once (second call is a no-op). Returns the shared array that
 * collects swallowed errors: { at, code, message }.
 */
function installTeardownSocketGuard() {
  const errors = (installTeardownSocketGuard.errors = installTeardownSocketGuard.errors || []);
  if (guardInstalled) return errors;
  guardInstalled = true;
  process.on('uncaughtException', (err) => {
    if (err && TEARDOWN_SOCKET_CODES.has(err.code)) {
      const rec = { at: new Date().toISOString(), code: err.code, message: String(err.message || err) };
      errors.push(rec);
      console.error(`[teardown-socket-error] swallowed ${err.code}: ${err.message} (run continues; checks still decide PASS/FAIL)`);
      return;
    }
    console.error('uncaughtException:', err);
    process.exit(1);
  });
  return errors;
}

module.exports = {
  CHROME_PATH,
  CDP_PORT,
  sh,
  netnsIsLoopbackOnly,
  ensureLoopbackNetns,
  sleep,
  waitFor,
  chromeArgs,
  launchChrome,
  stopChrome,
  getExtensionSW,
  readStorageAll,
  TEARDOWN_SOCKET_CODES,
  installTeardownSocketGuard,
};
