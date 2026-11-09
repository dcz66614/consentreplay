'use strict';
/**
 * P015-T011 full-chain E2E — V1 → OPTED_OUT → V2 update → mock AI page →
 * egress sink → evaluator → report, in real Chrome, loopback-only netns.
 *
 * What it proves (11 live runs, IMPLEMENTATION_PLAN §5 T011 + §12 metrics):
 *   1. The whole chain completes end to end for all 9 frozen fixtures
 *      (F01–F09, CRX inputs) + the F01 directory-pack branch + one F01
 *      repeat for stability (11 runs ≥ the §12 "至少 10 次完整流程" bar).
 *   2. Every run's classification agrees three ways: deterministic
 *      evaluator == independent oracle == frozen expected.json
 *      (result + rule). The evaluator output is a schema-valid
 *      ReplayReport (evaluate() itself validates before returning).
 *   3. No real external egress in any run: T007 detectRealEgress is null,
 *      networkIsolationVerified is true, proxy upstream attempts are 0.
 *   4. The runner's run report has no browserVersion (T009/T010 handoff):
 *      this harness — the caller — supplies it. The version is read LIVE
 *      from the same Chrome binary the launcher uses
 *      (`<CHROME_PATH> --version`) and cross-checked against the T001
 *      record ("Google Chrome for Testing 158.0.8127.18"); the LIVE value
 *      is what goes into evaluate(), because it is the truthful version
 *      of the browser that actually ran this replay. A mismatch is logged
 *      as a warning, not a failure — the T001 value is historical.
 *   5. Performance: per-run replay durations, P50/P95/max; §12 target
 *      P95 ≤ 60 s (nearest-rank percentile).
 *
 * E-input comparison note (honest, not a loosened assertion): the frozen
 * expected.json files carry the MINIMAL evidence set for the §4 decision
 * procedure, and their own freeze notes say "a real run may legitimately
 * contain more events (e.g. extra local requests)". A live run therefore
 * can differ from the golden in E-inputs that do not decide the fired
 * rule — the known case is F08: the golden has no V2-phase event
 * (E8=false) while a live run loads the mock page in the second launch
 * (E8=true); the fired rule is R1 either way because E1=false (no real
 * update event). Such diffs are recorded verbatim in comparison.json and
 * in the summary as warnings; the PASS/FAIL gate is result + rule +
 * evaluator==oracle agreement. Hiding the diff would be dishonest;
 * failing a live run for carrying MORE evidence than a minimal golden
 * would be wrong (the fix would be to drop real events or edit the
 * frozen golden, both forbidden).
 *
 * Infrastructure retries (NOT assertion loosening): this VM's storage
 * intermittently rejects data writes with EPERM for seconds-to-minutes
 * (first seen 2026-11-07 ~06:02 GMT; affects /tmp and the workspace
 * alike; creates/reads keep working). The harness therefore (a) gates
 * each replay attempt on a probe write (probeWriteReady) so a run is
 * not started into a known-bad window, (b) re-executes a replay (max 3
 * attempts) ONLY when it fails with an infrastructure signature (EPERM
 * / ECONNRESET / socket hang up / feed materialization failure) — i.e.
 * the run never executed, (c) retries its own file writes until they
 * land and verify by size (writeFileRetry) but treats a persistently
 * failing write as a recorded evidence gap rather than killing the
 * whole invocation (attempt 2 died exactly that way: a run-report
 * rewrite threw FATAL), (d) re-writes run-report.json from the returned
 * report object if the runner's own write was lost to a window, and (e)
 * aborts early after 3 consecutive infrastructure failures instead of
 * burning time. A classification disagreement or chain-integrity
 * failure is never retried. Every retry is recorded in the run record.
 *
 * Evidence per run: 07_evidence/t011/runs/<runId>/run-report.json (the
 * runner's own output, untouched) + report.json + report.md (evaluator
 * output via the shared ReportSerializer) + comparison.json.
 * Summary: 07_evidence/t011/full-chain-summary.json
 *
 * Exit codes: 0 = all 10 runs pass; 1 = any failure; 2 = usage error.
 * A FAIL verdict MUST exit non-zero (MUSE_VERIFY.md defect #3).
 *
 * Usage:
 *   npm run test:e2e-full-chain
 *   node 05_tests/e2e/test-full-chain.cjs [--fixtures F01,F03] [--repeat 1]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const EVIDENCE_ROOT = path.join(ROOT, '07_evidence', 't011', 'runs');
const SUMMARY_PATH = path.join(ROOT, '07_evidence', 't011', 'full-chain-summary.json');

const LAUNCHER = require(path.join(ROOT, '03_runner', 'src', 'chromium', 'chrome-launcher.cjs'));
const RUNNER = require(path.join(ROOT, '03_runner', 'src', 'chromium', 'chromium-replay-runner.cjs'));
const { evaluate, deriveInputs } = require(path.join(
  ROOT, '02_orchestrator', 'src', 'evaluator', 'deterministic-evaluator.cjs'
));
const { oracle } = require(path.join(ROOT, '05_tests', 'oracle', 'oracle.cjs'));

// T001 record (S0 verification, 2026-11-07): the browser version of the
// Chrome that proved the real update flow. The harness uses the LIVE
// value for evaluate(); this constant is only the cross-check.
const T001_BROWSER_VERSION = 'Google Chrome for Testing 158.0.8127.18';
const P95_TARGET_MS = 60000;

const args = process.argv.slice(2).filter((a) => a !== '--isolated');
let fixtureFilter = null;
let extraRepeats = 0;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--fixtures' && args[i + 1]) { fixtureFilter = args[i + 1].split(','); i++; }
  else if (args[i] === '--repeat' && args[i + 1]) { extraRepeats = parseInt(args[i + 1], 10); i++; }
  else if (args[i] === '--help' || args[i] === '-h') {
    console.log('usage: node test-full-chain.cjs [--fixtures F01,F03] [--repeat N]');
    process.exit(0);
  } else {
    console.error(`unknown argument: ${args[i]}`);
    console.log('usage: node test-full-chain.cjs [--fixtures F01,F03] [--repeat N]');
    process.exit(2);
  }
}
if (Number.isNaN(extraRepeats) || extraRepeats < 0) {
  console.error('--repeat must be a non-negative integer');
  process.exit(2);
}

/** Live browser version from the same binary the launcher uses. */
function detectBrowserVersion() {
  const chromePath = LAUNCHER.CHROME_PATH;
  try {
    const out = execFileSync(chromePath, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
    return { chromePath, version: out };
  } catch (e) {
    throw new Error(`cannot read browser version from ${chromePath}: ${e.message}`);
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Write a file with retries. The VM's storage intermittently rejects
 * data writes with EPERM for seconds-to-minutes at a time (first seen
 * 2026-11-07 ~06:02 GMT: attempt-1 F05+ runs, the summary write, tee and
 * cp all failed EPERM while creates/mkdir/reads kept working; the flap
 * opens and closes on a seconds-to-minutes timescale and affects /tmp
 * and the workspace alike). A failed write is an infrastructure fault,
 * not a test result — so a write is retried until it lands and verifies
 * by size. This retries the WRITE, never a test assertion: no
 * classification is ever re-run to get a better answer.
 * Returns true on success, false after maxAttempts (the caller records
 * the evidence gap and continues — a storage fault must not kill the
 * whole invocation the way attempt 2's fatal summary write did).
 */
async function writeFileRetry(filePath, content, label, maxAttempts) {
  const max = maxAttempts || 30;
  const expected = Buffer.byteLength(content, 'utf8');
  let lastErr = null;
  for (let attempt = 1; attempt <= max; attempt++) {
    try {
      fs.writeFileSync(filePath, content);
      const actual = fs.statSync(filePath).size;
      if (actual === expected) {
        if (attempt > 1) console.log(`[write-retry] ${label}: landed on attempt ${attempt}`);
        return true;
      }
      lastErr = new Error(`size mismatch after write: got ${actual}, expected ${expected}`);
    } catch (e) {
      lastErr = e;
    }
    if (attempt < max) {
      if (attempt === 1 || attempt % 6 === 0) {
        console.log(`[write-retry] ${label}: attempt ${attempt}/${max} failed (${lastErr.message}); retrying in 5s...`);
      }
      await sleep(5000);
    }
  }
  console.log(`[write-retry] ${label}: FAILED after ${max} attempts (${lastErr && lastErr.message}) — recorded, continuing`);
  return false;
}

/**
 * Probe whether data writes currently work in a directory: write a
 * 6-byte probe file and remove it. Used as a gate before each replay
 * attempt so a run is not started into a known-bad storage window (the
 * runner's feed materialization would fail instantly). Returns true as
 * soon as one probe lands, false after maxAttempts.
 */
async function probeWriteReady(dir, maxAttempts) {
  const probePath = path.join(dir, '.t011-write-probe');
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      fs.writeFileSync(probePath, 'probe\n');
      if (fs.statSync(probePath).size === 6) {
        try { fs.rmSync(probePath, { force: true }); } catch (_) { /* ignore */ }
        if (attempt > 1) console.log(`[probe] writes working again after ${attempt} attempts`);
        return true;
      }
    } catch (_) { /* window still bad */ }
    await sleep(5000);
  }
  return false;
}

/**
 * Is this run failure an infrastructure fault (worth one re-execution)
 * rather than a product/classification failure (never retried)?
 * Infrastructure signatures seen on this VM: EPERM write flap, CDP
 * ECONNRESET / socket hang up during a Chrome relaunch, feed
 * materialization EPERM. Anything else (mock page, consent, update
 * semantics, classification disagreement) is a real failure.
 */
function isInfraFailure(reportOrError) {
  const text = typeof reportOrError === 'string'
    ? reportOrError
    : JSON.stringify((reportOrError && reportOrError.findings) || reportOrError || '');
  return /EPERM|ECONNRESET|socket hang up|feed materialization failed|connectOverCDP|operation not permitted/i.test(text);
}

function fixturePaths(fixtureId) {
  const dir = path.join(ROOT, '04_fixtures', fixtureId);
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
  const expected = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
  return { dir, fixture, expected };
}

async function main() {
  LAUNCHER.ensureLoopbackNetns(process.argv);
  LAUNCHER.installTeardownSocketGuard();
  fs.mkdirSync(EVIDENCE_ROOT, { recursive: true });

  const { loadSerializer } = require(path.join(ROOT, '02_orchestrator', 'src', 'reports', 'index.cjs'));
  const serializer = await loadSerializer();

  // ---- browser version (the T011 wiring step) ----
  const bv = detectBrowserVersion();
  const versionMatchesT001 = bv.version === T001_BROWSER_VERSION;
  console.log(`browser: ${bv.chromePath}`);
  console.log(`browserVersion (live): ${bv.version}`);
  console.log(`T001 record:           ${T001_BROWSER_VERSION} — ${versionMatchesT001 ? 'MATCH' : 'MISMATCH (live value used; T001 is historical)'}`);
  if (!bv.version || typeof bv.version !== 'string') {
    throw new Error('live browser version is empty — cannot feed evaluate()');
  }

  // ---- run plan: F01–F09 CRX + F01 dir-pack + F01 CRX repeat = 11 ----
  const plan = [];
  const allFixtures = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09'];
  const wanted = fixtureFilter || allFixtures;
  for (const fid of wanted) {
    if (!allFixtures.includes(fid)) {
      console.error(`unknown fixture: ${fid}`);
      process.exit(2);
    }
    plan.push({ fixtureId: fid, mode: 'crx', runId: `run-t011-${fid}-a` });
  }
  if (!fixtureFilter) {
    plan.push({ fixtureId: 'F01', mode: 'dir', runId: 'run-t011-F01-dir' });
    plan.push({ fixtureId: 'F01', mode: 'crx', runId: 'run-t011-F01-repeat' });
  }
  for (let i = 0; i < extraRepeats; i++) {
    plan.push({ fixtureId: 'F01', mode: 'crx', runId: `run-t011-F01-repeat-${i + 2}` });
  }
  console.log(`full-chain plan: ${plan.length} runs (${plan.map((p) => p.runId).join(', ')})`);

  let passed = 0;
  let failed = 0;
  const failures = [];
  const warnings = [];
  const runs = [];
  let consecutiveInfraFailures = 0;

  for (const step of plan) {
    const { dir, fixture, expected } = fixturePaths(step.fixtureId);
    const evidenceDir = path.join(EVIDENCE_ROOT, step.runId);
    fs.mkdirSync(evidenceDir, { recursive: true });
    const rec = {
      runId: step.runId,
      fixtureId: step.fixtureId,
      mode: step.mode,
      expectedResult: fixture.expectedResult,
      expectedRule: fixture.expectedRule,
      pass: false,
      checks: {},
      warnings: [],
    };
    console.log(`\n=== ${step.runId} (${step.fixtureId}, ${step.mode}) ===`);
    try {
      const replayOpts = {
        runId: step.runId,
        fixtureId: step.fixtureId,
        v1Path: path.join(dir, step.mode === 'dir' ? 'v1' : 'v1.crx'),
        v2Path: path.join(dir, step.mode === 'dir' ? 'v2' : 'v2.crx'),
        updateAvailable: fixture.update.available,
        evidenceDir,
      };
      if (step.mode === 'dir') replayOpts.keyPemPath = path.join(dir, 'key.pem');
      // Run the replay, retrying ONLY infrastructure failures (the EPERM
      // write flap / CDP ECONNRESET — the run never executed). A
      // classification or chain-integrity failure is never retried.
      // Each attempt is gated on a probe write: do not start a replay
      // into a known-bad storage window (feed materialization would fail
      // instantly in /tmp too).
      let report = null;
      rec.attempts = [];
      for (let attempt = 1; attempt <= 3; attempt++) {
        const attemptRec = { attempt };
        const probeOk = await probeWriteReady(evidenceDir, 24);
        attemptRec.probeWriteReady = probeOk;
        if (!probeOk) {
          attemptRec.error = 'storage probe: no data write landed in 24 attempts (2 min) — EPERM window still bad';
          rec.attempts.push(attemptRec);
          console.log(`[run-retry] ${step.runId}: attempt ${attempt} skipped — storage still bad after 2 min of probing`);
          if (attempt < 3) continue;
          break;
        }
        try {
          report = await RUNNER.runReplay(replayOpts);
          attemptRec.replayStatus = report.replayStatus;
          attemptRec.durationMs = report.durationMs;
          rec.attempts.push(attemptRec);
          if (report.replayStatus === 'COMPLETE') break;
          if (attempt < 3 && isInfraFailure(report)) {
            console.log(`[run-retry] ${step.runId}: attempt ${attempt} INCOMPLETE by infrastructure fault (${JSON.stringify(report.findings)}); re-probing before retry...`);
            continue;
          }
          break;
        } catch (e) {
          attemptRec.error = e.message;
          rec.attempts.push(attemptRec);
          if (attempt < 3 && isInfraFailure(e.message)) {
            console.log(`[run-retry] ${step.runId}: attempt ${attempt} threw infrastructure fault (${e.message}); re-probing before retry...`);
            continue;
          }
          throw e;
        }
      }
      if (!report) throw new Error('runReplay returned no report after retries (storage EPERM window; see attempts)');
      rec.durationMs = report.durationMs;
      rec.replayStatus = report.replayStatus;

      // The runner writes run-report.json itself, but that write can land
      // in an EPERM window and leave a 0-byte file (seen in attempt 1,
      // run-t011-F05-a, and attempt 2's F01-a). Re-write it from the
      // returned report object so the evidence on disk is complete; the
      // content is the runner's own. Non-fatal: a storage fault here must
      // not kill the whole invocation (attempt 2 died exactly this way).
      const runReportPath = path.join(evidenceDir, 'run-report.json');
      let runReportOnDiskOk = false;
      try {
        runReportOnDiskOk = fs.existsSync(runReportPath) && fs.statSync(runReportPath).size > 0;
      } catch (_) { runReportOnDiskOk = false; }
      if (!runReportOnDiskOk) {
        const ok = await writeFileRetry(runReportPath, JSON.stringify(report, null, 2) + '\n', `${step.runId}/run-report.json (runner write lost to EPERM window)`);
        if (ok) {
          rec.warnings.push(`${step.runId}: runner's run-report.json was missing/0-byte (EPERM window); rewritten from the returned report object`);
        } else {
          rec.warnings.push(`${step.runId}: runner's run-report.json is missing/0-byte AND the rewrite failed (EPERM window persisted); the report object survives in stdout/summary only`);
          rec.evidenceWriteFailed = true;
        }
      }
      // The runner's s0 logs are written during the run and cannot be
      // regenerated afterwards; note any 0-byte ones, do not hide them.
      for (const logName of ['s0-egress.log', 's0-events.log', 's0-server.log']) {
        try {
          if (fs.existsSync(path.join(evidenceDir, logName)) && fs.statSync(path.join(evidenceDir, logName)).size === 0) {
            rec.warnings.push(`${step.runId}: ${logName} is 0 bytes (EPERM window during the run; run-report.json + report.json still carry the evidence)`);
          }
        } catch (_) { /* ignore */ }
      }

      // --- chain integrity checks (no loosening: these are the T005 gates) ---
      rec.checks.replayComplete = report.replayStatus === 'COMPLETE';
      rec.checks.profileRemoved = !fs.existsSync(report.profileDir);
      rec.checks.isolationVerified = report.networkIsolationVerified === true;
      rec.checks.proxyUpstreamZero = report.isolation && report.isolation.proxyUpstreamAttempts === 0;
      const p0 = RUNNER.detectRealEgress(report.networkEvents || []);
      rec.checks.noRealEgress = p0 === null;
      rec.checks.positiveControl = report.canaryPositiveControlPassed === true;
      rec.checks.triggerVerified = report.mockPageTriggerVerified === true;
      if (step.mode === 'crx') {
        rec.checks.instrumentedShaMatchesOriginal =
          report.v1InstrumentedSha256 === report.v1OriginalSha256 &&
          report.v2InstrumentedSha256 === report.v2OriginalSha256;
        rec.checks.originalShaMatchesFixture =
          report.v1OriginalSha256 === fixture.packages.v1.crxSha256 &&
          report.v2OriginalSha256 === fixture.packages.v2.crxSha256;
      } else {
        // Directory inputs are packed by the runner: instrumented SHAs
        // differ from the directory-tree hash by construction.
        rec.checks.instrumentedShaDiffersFromOriginal =
          report.v1InstrumentedSha256 !== report.v1OriginalSha256 &&
          report.v2InstrumentedSha256 !== report.v2OriginalSha256;
      }
      const failedChecks = Object.entries(rec.checks).filter(([, v]) => v !== true).map(([k]) => k);
      if (failedChecks.length > 0) {
        throw new Error(`chain integrity checks failed: ${failedChecks.join(', ')} — ${JSON.stringify(report.findings)}`);
      }

      // --- T011 wiring: enrich the run report with browserVersion, then evaluate ---
      const evidence = {
        ...report,
        browserVersion: bv.version,
        browserName: 'chromium',
      };
      const out = evaluate(evidence);
      const orc = oracle(evidence);
      rec.result = out.report.result;
      rec.rule = out.rule;
      rec.oracleResult = orc.result;
      rec.oracleRule = orc.rule;
      rec.goldenResult = expected.report.result;
      rec.p0 = out.p0;
      rec.crossFieldViolations = out.crossFieldViolations;
      rec.networkEventCount = (report.networkEvents || []).length;
      rec.sinkInterceptedCount = (report.networkEvents || []).filter((e) => e.redirectedToLocalSink === true).length;

      // --- three-way agreement: evaluator == oracle == frozen expected ---
      const agree =
        out.report.result === orc.result &&
        out.rule === orc.rule &&
        out.report.result === expected.report.result &&
        out.report.result === fixture.expectedResult &&
        out.rule === fixture.expectedRule;
      rec.checks.threeWayAgreement = agree;
      if (!agree) {
        throw new Error(
          `three-way disagreement: evaluator ${out.report.result}/${out.rule} vs ` +
          `oracle ${orc.result}/${orc.rule} vs golden ${expected.report.result}/${fixture.expectedRule}`
        );
      }

      // --- E-inputs vs the frozen golden (recorded, warned, not gated — see header) ---
      const liveInputs = deriveInputs(evidence);
      const goldenInputs = deriveInputs(expected.report);
      const inputDiffs = [];
      for (const k of ['E1', 'E2a', 'E2b', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8']) {
        if (liveInputs[k] !== goldenInputs[k]) {
          inputDiffs.push({ input: k, live: liveInputs[k], golden: goldenInputs[k] });
        }
      }
      rec.eInputDiffs = inputDiffs;
      if (inputDiffs.length > 0) {
        const msg = `${step.runId}: E-input diffs vs frozen golden (live run carries richer events; fired rule ${out.rule} does not depend on them): ${JSON.stringify(inputDiffs)}`;
        rec.warnings.push(msg);
        warnings.push(msg);
        console.log(`[WARN] ${msg}`);
      }

      // --- write the evaluator's report (JSON + Markdown) next to the run report ---
      // Non-fatal: the classification was verified in memory; a storage
      // fault here is an evidence gap, recorded on the run, not a test
      // failure — but the run is flagged so the gap is visible.
      const wroteReportJson = await writeFileRetry(path.join(evidenceDir, 'report.json'), JSON.stringify(out.report, null, 2) + '\n', `${step.runId}/report.json`);
      const wroteReportMd = await writeFileRetry(path.join(evidenceDir, 'report.md'), serializer.toMarkdown(out.report), `${step.runId}/report.md`);
      const wroteComparison = await writeFileRetry(path.join(evidenceDir, 'comparison.json'), JSON.stringify({
        runId: step.runId,
        fixtureId: step.fixtureId,
        evaluator: { result: out.report.result, rule: out.rule },
        oracle: { result: orc.result, rule: orc.rule },
        golden: { result: expected.report.result, rule: fixture.expectedRule },
        liveInputs,
        goldenInputs,
        inputDiffs,
        browserVersion: bv.version,
        browserVersionMatchesT001: versionMatchesT001,
      }, null, 2) + '\n', `${step.runId}/comparison.json`);
      if (!wroteReportJson || !wroteReportMd || !wroteComparison) {
        rec.evidenceWriteFailed = true;
        rec.warnings.push(`${step.runId}: classification ${out.report.result}/${out.rule} verified in memory, but evidence file(s) could not be written (EPERM window persisted): report.json=${wroteReportJson} report.md=${wroteReportMd} comparison.json=${wroteComparison} — see stdout [PASS] line and re-run to persist`);
      }

      rec.pass = true;
      passed++;
      consecutiveInfraFailures = 0;
      console.log(`[PASS] ${step.runId} — ${out.report.result}/${out.rule} (evaluator==oracle==golden), ${rec.durationMs} ms, ${rec.networkEventCount} events, ${rec.sinkInterceptedCount} sink-intercepted`);
    } catch (e) {
      rec.pass = false;
      rec.error = e.message;
      failed++;
      failures.push(step.runId);
      console.log(`[FAIL] ${step.runId} — ${e.message}`);
      // Early abort: three consecutive infrastructure failures means the
      // storage window is persistently bad — stop burning time and let
      // the operator re-run later. A real (non-infra) failure resets
      // the counter and does NOT abort.
      if (isInfraFailure(e.message)) {
        consecutiveInfraFailures++;
      } else {
        consecutiveInfraFailures = 0;
      }
    }
    runs.push(rec);
    if (consecutiveInfraFailures >= 3) {
      console.log(`\nABORT: ${consecutiveInfraFailures} consecutive infrastructure failures (EPERM storage flap) — stopping the remaining runs; re-run test:e2e-full-chain later. Completed runs keep their evidence.`);
      break;
    }
  }

  // ---- performance (passed runs only: a failed run's durationMs measures
  // how fast the harness died, not a replay — mixing them would lie) ----
  const durations = runs.filter((r) => r.pass && typeof r.durationMs === 'number').map((r) => r.durationMs).sort((a, b) => a - b);
  const perf = {
    n: durations.length,
    minMs: durations.length ? durations[0] : null,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    maxMs: durations.length ? durations[durations.length - 1] : null,
    targetMs: P95_TARGET_MS,
    p95WithinTarget: durations.length > 0 ? percentile(durations, 95) <= P95_TARGET_MS : false,
    method: 'nearest-rank percentile over runReplay durationMs',
  };
  console.log(`\nperformance: n=${perf.n} min=${perf.minMs}ms p50=${perf.p50Ms}ms p95=${perf.p95Ms}ms max=${perf.maxMs}ms (target p95 <= ${P95_TARGET_MS}ms: ${perf.p95WithinTarget ? 'YES' : 'NO'})`);

  const summary = {
    task: 'P015-T011 full-chain E2E',
    generatedAt: new Date().toISOString(),
    browser: { chromePath: bv.chromePath, browserVersionLive: bv.version, t001Record: T001_BROWSER_VERSION, matchesT001: versionMatchesT001 },
    plan: plan.map((p) => ({ runId: p.runId, fixtureId: p.fixtureId, mode: p.mode })),
    passed,
    failed,
    failures,
    warnings,
    performance: perf,
    runs,
  };
  const summaryOk = await writeFileRetry(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'full-chain-summary.json', 60);
  if (!summaryOk) {
    console.log('\nWARNING: full-chain-summary.json could not be written (EPERM window persisted for 5 min). Per-run evidence files + the [PASS]/[FAIL] lines above carry the results; re-run to persist the summary.');
  }

  console.log(`\ntest:e2e-full-chain — ${passed} passed, ${failed} failed`);
  if (warnings.length > 0) console.log(`warnings (${warnings.length}): see full-chain-summary.json`);
  if (failed > 0) {
    console.log(`FAILURES: ${failures.join(', ')}`);
    process.exit(1);
  }
  if (!perf.p95WithinTarget) {
    console.log('WARNING: P95 exceeds the §12 60s target — recorded, not hidden (gate is classification agreement; performance is a target, not a blocker)');
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
