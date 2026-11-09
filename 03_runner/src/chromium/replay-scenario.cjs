'use strict';
/**
 * P015-FIX-FR2 `npm run replay:scenario` — the formal scenario CLI.
 *
 * Closes final-review R1 P1-FR2: the UI could export a scenario JSON but
 * there was no formal entry point that runs a real replay from it and
 * produces a classified report, and the UI/runner field names disagreed.
 * This CLI is that entry point:
 *
 *   scenario JSON (UI export shape) -> validate -> map fields ->
 *   runReplay() (real Chrome, loopback-only netns) -> evaluate() ->
 *   consentreplay.report/1 JSON + Markdown.
 *
 * Usage:
 *   npm run replay:scenario -- <scenario.json> [--evidence-dir <dir>] [--key-pem <path>]
 *   node 03_runner/src/chromium/replay-scenario.cjs <scenario.json> [--evidence-dir <dir>] [--key-pem <path>]
 *
 * Both `--opt=value` and `--opt <value>` spellings are accepted for
 * --evidence-dir and --key-pem (R3-F-01: the USAGE text shows the space
 * form, so the parser must accept it; previously only `=` worked and a
 * space-form value was miscounted as a second positional argument).
 *
 * Field mapping (UI export -> runner; also spelled out in
 * 01_app/src/lib/scenario.ts as SCENARIO_TO_RUNNER_MAP and in ADR-005):
 *   runId                  -> runId
 *   v1PackageId            -> v1Path (resolved to a local directory / ZIP / CRX)
 *   v2PackageId            -> v2Path (resolved the same way)
 *   consentProbe.key       -> consentKey
 *   consentProbe.optedOutValue -> optedOutValue
 *   canaryText             -> canary
 *   maxRunSeconds          -> timeouts.installMs / stagedMs / updateMs
 *                            (each phase capped at maxRunSeconds seconds)
 *   (no UI field)          -> evidenceDir (default
 *                            07_evidence/scenario-runs/<runId>-<stamp>/,
 *                            overridable with --evidence-dir)
 *   triggerSelector        -> recorded only; the runner performs
 *                            page-load-only triggering (P2-03), no element
 *                            action is executed
 *   mockPagePath           -> validated local-only and recorded; the runner
 *                            serves its built-in S0 mock page (P2-03)
 *
 * Exit codes: 0 = a classified report was produced (any result class
 * except INCOMPLETE); 1 = INCOMPLETE / evaluation failed / no report
 * (the replay did not produce a trustworthy verdict); 2 = usage or
 * validation error (nothing was executed). A FAIL verdict MUST exit
 * non-zero; the result class is always printed so scripts can branch
 * on it (e.g. CANARY_EGRESS exits 0 — the detection worked — but the
 * extension failed the regression; check the printed result).
 *
 * This script owns process.exit (it is a CLI, not a library). The
 * runner library itself never calls process.exit.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNNER = require('./chromium-replay-runner.cjs');
const LAUNCHER = require('./chrome-launcher.cjs');
const { loadSchemas } = require(path.join(ROOT, '02_orchestrator', 'src', 'contracts', 'load-schemas.cjs'));
const { evaluate } = require(path.join(ROOT, '02_orchestrator', 'src', 'evaluator', 'index.cjs'));
const { loadSerializer } = require(path.join(ROOT, '02_orchestrator', 'src', 'reports', 'index.cjs'));

const USAGE =
  'usage: npm run replay:scenario -- <scenario.json> [--evidence-dir <dir>] [--key-pem <path>]\n' +
  '       node 03_runner/src/chromium/replay-scenario.cjs <scenario.json> [--evidence-dir <dir>] [--key-pem <path>]\n' +
  '  <scenario.json>   UI-exported scenario JSON (see 01_app/src/lib/scenario.ts:\n' +
  '                    runId, v1PackageId, v2PackageId, consentProbe{area,key,optedOutValue},\n' +
  '                    mockPagePath, canaryText, triggerSelector?, maxRunSeconds).\n' +
  '  --evidence-dir    where run-report.json / report.json / report.md /\n' +
  '                    cli-summary.json land (default\n' +
  '                    07_evidence/scenario-runs/<runId>-<stamp>/).\n' +
  '  --key-pem         key.pem for directory inputs when it cannot be found\n' +
  '                    next to the package dirs (CRX/ZIP inputs need no key).\n' +
  '  --help            print this help and exit 0.\n' +
  'exit codes: 0 = classified report produced (not INCOMPLETE); 1 = INCOMPLETE\n' +
  '  or evaluation failed; 2 = usage / validation error (nothing executed).';

function failUsage(message) {
  console.error(`replay:scenario: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

/**
 * Parse CLI args. --evidence-dir / --key-pem accept both spellings:
 * `--name=value` and `--name <value>` (R3-F-01). The space form consumes
 * the following token so it is not miscounted as a positional argument.
 * Unknown --flags are ignored, as before; a space-form flag with no
 * following value (or a following token that is itself a flag) is a
 * usage error. Returns { positional, evidenceDir, keyPem }.
 */
function parseCliArgs(args) {
  const positional = [];
  let evidenceDir = null;
  let keyPem = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--evidence-dir' || a === '--key-pem') {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) {
        failUsage(`${a} requires a value (e.g. ${a}=<dir> or ${a} <dir>)`);
      }
      if (a === '--evidence-dir') evidenceDir = value;
      else keyPem = value;
      i++; // consume the value so it is not counted as a positional
      continue;
    }
    if (a.startsWith('--evidence-dir=')) {
      evidenceDir = a.slice('--evidence-dir='.length);
      continue;
    }
    if (a.startsWith('--key-pem=')) {
      keyPem = a.slice('--key-pem='.length);
      continue;
    }
    if (a.startsWith('--')) continue; // unknown flag: ignored, as before
    positional.push(a);
  }
  return { positional, evidenceDir, keyPem };
}

/**
 * The VM's storage intermittently rejects writes with EPERM for
 * seconds at a time (first seen 2026-11-07 ~06:02; same jitter that
 * truncated the bridge token.json). Retry small evidence writes
 * instead of failing the whole run on a transient rejection.
 */
function writeFileRetry(filePath, data, attempts = 5) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      fs.writeFileSync(filePath, data);
      return;
    } catch (e) {
      lastError = e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
  throw lastError;
}

/**
 * Normalize the UI's bare-host mockPagePath form ('127.0.0.1',
 * '127.0.0.1:8901') to the URL form the frozen replay-scenario schema
 * requires ('http://<host>/mock-ai.html'). Values already in URL or
 * file:// form pass through unchanged. Anything else is rejected by
 * the caller. The normalized value is what gets schema-validated; the
 * raw value is recorded in the CLI summary.
 */
function normalizeMockPagePath(raw) {
  if (typeof raw !== 'string') return { normalized: raw, changed: false };
  if (/^https?:\/\//.test(raw) || raw.startsWith('file://')) return { normalized: raw, changed: false };
  const m = /^(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/.exec(raw.trim());
  if (!m) return { normalized: raw, changed: false, invalid: true };
  const suffix = m[3] || '/mock-ai.html';
  return { normalized: `http://${m[1]}${m[2] || ''}${suffix}`, changed: true };
}

/**
 * Resolve a UI package field to an existing local path. The UI collects
 * filesystem paths (wizard label "V1/V2 包路径"); the frozen schema
 * calls the same field a package ID. This CLI resolves it as a path:
 * as given (relative to cwd), then relative to the scenario file's
 * directory. Returns the absolute path or throws naming every location
 * that was tried.
 */
function resolvePackagePath(value, scenarioDir, field) {
  const candidates = [];
  if (path.isAbsolute(value)) {
    candidates.push(value);
  } else {
    candidates.push(path.resolve(scenarioDir, value));
    candidates.push(path.resolve(process.cwd(), value));
  }
  for (const candidate of candidates) {
    let st = null;
    try {
      st = fs.statSync(candidate);
    } catch (_) {
      // Not here; try the next candidate.
    }
    if (!st) continue;
    if (st.isDirectory()) return candidate;
    if (st.isFile() && /\.(zip|crx)$/i.test(candidate)) return candidate;
    throw new Error(
      `${field} resolves to ${candidate}, which is neither a directory nor a .zip/.crx file`
    );
  }
  throw new Error(
    `${field} ${JSON.stringify(value)} does not exist (tried: ${candidates.join(', ')})`
  );
}

/**
 * Resolve key.pem for directory inputs. Candidates, in order:
 * --key-pem flag; <v1dir>/key.pem; <parent-of-v1dir>/key.pem (fixture
 * layout: key.pem sits next to v1/ and v2/); same two for v2. CRX/ZIP
 * inputs carry their identity and need no key. If v1 and v2 yield
 * different keys, refuse — one pair shares one identity.
 */
function resolveKeyPem(v1Path, v2Path, flagKeyPem) {
  if (flagKeyPem) {
    const resolved = path.isAbsolute(flagKeyPem)
      ? flagKeyPem
      : path.resolve(process.cwd(), flagKeyPem);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`--key-pem ${JSON.stringify(flagKeyPem)} does not exist (resolved: ${resolved})`);
    }
    return resolved;
  }
  const candidates = [];
  for (const p of [v1Path, v2Path]) {
    let st = null;
    try {
      st = fs.statSync(p);
    } catch (_) {
      // Already validated to exist by the caller.
    }
    if (st && st.isDirectory()) {
      candidates.push(path.join(p, 'key.pem'));
      candidates.push(path.join(path.dirname(p), 'key.pem'));
    }
  }
  const found = [...new Set(candidates.filter((c) => {
    try {
      return fs.statSync(c).isFile();
    } catch (_) {
      return false;
    }
  }))];
  if (found.length === 0) return null;
  if (found.length > 1) {
    const contents = found.map((f) => fs.readFileSync(f));
    if (!contents.every((b) => b.equals(contents[0]))) {
      throw new Error(`v1 and v2 resolve to different key.pem files (${found.join(', ')}); one pair shares one identity`);
    }
  }
  return found[0];
}

function detectBrowserVersion() {
  try {
    const out = execFileSync(LAUNCHER.CHROME_PATH, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
    if (!out) throw new Error('empty version string');
    return out;
  } catch (e) {
    throw new Error(`cannot read live browser version from ${LAUNCHER.CHROME_PATH}: ${e.message}`);
  }
}

async function main() {
  const t0 = Date.now();
  const rawArgs = process.argv.slice(2).filter((a) => a !== '--isolated');
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }
  const { positional, evidenceDir: evidenceDirFlag, keyPem: keyPemFlag } = parseCliArgs(rawArgs);
  if (positional.length !== 1) {
    failUsage(positional.length === 0 ? 'missing <scenario.json>' : `expected exactly one <scenario.json>, got ${positional.length}`);
  }
  const scenarioArg = positional[0];

  // The replay must run inside the loopback-only netns (runReplay throws
  // outside it). Re-exec under unshare -rn if needed, like
  // verify-update-event.cjs. Must happen before any Chrome launch, and
  // after --help so help works outside the netns.
  LAUNCHER.ensureLoopbackNetns(process.argv);

  // ---- 1. Read + parse the scenario file (exit 2 on any problem) ----
  const scenarioPath = path.isAbsolute(scenarioArg)
    ? scenarioArg
    : path.resolve(process.cwd(), scenarioArg);
  if (!fs.existsSync(scenarioPath) || !fs.statSync(scenarioPath).isFile()) {
    failUsage(`scenario file does not exist: ${scenarioArg} (resolved: ${scenarioPath})`);
  }
  let rawScenario;
  try {
    rawScenario = JSON.parse(fs.readFileSync(scenarioPath, 'utf8'));
  } catch (e) {
    failUsage(`scenario file is not valid JSON: ${scenarioPath}: ${e.message}`);
  }
  if (!rawScenario || typeof rawScenario !== 'object' || Array.isArray(rawScenario)) {
    failUsage(`scenario file must contain a JSON object (got ${Array.isArray(rawScenario) ? 'array' : typeof rawScenario})`);
  }
  const scenarioDir = path.dirname(scenarioPath);

  // ---- 2. Normalize mockPagePath, then validate against the frozen schema ----
  const mockRaw = rawScenario.mockPagePath;
  const mockNorm = normalizeMockPagePath(mockRaw);
  if (mockNorm.invalid) {
    failUsage(`mockPagePath ${JSON.stringify(mockRaw)} is not a local address (allowed: 127.0.0.1 / localhost, optional port/path, or an http(s)://127.0.0.1|localhost / file:// URL)`);
  }
  const scenario = { ...rawScenario, mockPagePath: mockNorm.normalized };
  const { validators } = loadSchemas();
  const validate = validators['replay-scenario.schema.json'];
  if (!validate(scenario)) {
    const details = (validate.errors || [])
      .map((e) => `  ${e.instancePath || '(root)'}: ${e.message} (${e.keyword})`)
      .join('\n');
    failUsage(`scenario fails the frozen replay-scenario schema:\n${details}`);
  }

  // ---- 3. CLI-level checks the schema cannot express (exit 2) ----
  if (scenario.v1PackageId.trim() === scenario.v2PackageId.trim()) {
    failUsage('v1PackageId and v2PackageId are identical — they must be two different versions of the same extension');
  }
  let v1Path;
  let v2Path;
  try {
    v1Path = resolvePackagePath(scenario.v1PackageId, scenarioDir, 'v1PackageId');
    v2Path = resolvePackagePath(scenario.v2PackageId, scenarioDir, 'v2PackageId');
  } catch (e) {
    failUsage(e.message);
  }
  if (v1Path === v2Path) {
    failUsage(`v1PackageId and v2PackageId resolve to the same path (${v1Path})`);
  }
  const needsKey = [v1Path, v2Path].some((p) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch (_) {
      return false;
    }
  });
  let keyPemPath = null;
  if (needsKey) {
    try {
      keyPemPath = resolveKeyPem(v1Path, v2Path, keyPemFlag);
    } catch (e) {
      failUsage(e.message);
    }
    if (!keyPemPath) {
      failUsage(
        'directory input needs a key.pem: none found in <v1dir>/key.pem, <parent-of-v1dir>/key.pem, <v2dir>/key.pem or <parent-of-v2dir>/key.pem — pass --key-pem <path>, put key.pem next to the package dirs, or provide CRX files instead'
      );
    }
  }

  // ---- 4. Map to runReplay() and run the real replay ----
  const runId = scenario.runId;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const evidenceDir = evidenceDirFlag
    ? path.resolve(process.cwd(), evidenceDirFlag)
    : path.join(ROOT, '07_evidence', 'scenario-runs', `${runId}-${stamp}`);
  fs.mkdirSync(evidenceDir, { recursive: true });
  const maxSeconds = scenario.maxRunSeconds;
  const mapping = {
    runId: scenario.runId,
    v1PackageId: scenario.v1PackageId,
    v1Path,
    v2PackageId: scenario.v2PackageId,
    v2Path,
    'consentProbe.key': scenario.consentProbe.key,
    consentKey: scenario.consentProbe.key,
    'consentProbe.optedOutValue': scenario.consentProbe.optedOutValue,
    optedOutValue: scenario.consentProbe.optedOutValue,
    canaryText: scenario.canaryText,
    canary: scenario.canaryText,
    maxRunSeconds: scenario.maxRunSeconds,
    timeouts: { installMs: maxSeconds * 1000, stagedMs: maxSeconds * 1000, updateMs: maxSeconds * 1000 },
    evidenceDir,
    keyPemPath,
    mockPagePathRaw: mockRaw,
    mockPagePathNormalized: scenario.mockPagePath,
    triggerSelector: scenario.triggerSelector || null,
  };
  const notes = [
    'triggerSelector is recorded but not executed: the runner performs page-load-only triggering (P2-03 known limitation); no element action was executed.',
    'mockPagePath is validated local-only and recorded, but the runner serves its built-in S0 mock page (P2-03 known limitation); it does not select the served page.',
    `maxRunSeconds=${maxSeconds} is applied as a per-phase ceiling (install/staged/update each capped at ${maxSeconds}s); no whole-run wall-clock kill — runReplay has no cancellation, and killing the process mid-run would leak Chrome and the temp profile.`,
    'updateAvailable is always true: the scenario contract has no update-availability field.',
  ];
  console.log(`[scenario-cli] runId=${runId}`);
  console.log(`[scenario-cli] v1 ${scenario.v1PackageId} -> ${v1Path}`);
  console.log(`[scenario-cli] v2 ${scenario.v2PackageId} -> ${v2Path}`);
  console.log(`[scenario-cli] consent ${scenario.consentProbe.key} optedOut=${JSON.stringify(scenario.consentProbe.optedOutValue)}`);
  console.log(`[scenario-cli] evidenceDir=${evidenceDir}`);
  for (const n of notes) console.log(`[scenario-cli] note: ${n}`);

  const summary = {
    schema: 'consentreplay.scenario-cli-summary/1',
    runId,
    scenarioPath,
    mapping,
    notes,
    keyPemPath,
    browserVersion: null,
    replayStatus: null,
    result: null,
    rule: null,
    p0: null,
    crossFieldViolations: null,
    reportPaths: {
      runReport: path.join(evidenceDir, 'run-report.json'),
      reportJson: path.join(evidenceDir, 'report.json'),
      reportMarkdown: path.join(evidenceDir, 'report.md'),
      cliSummary: path.join(evidenceDir, 'cli-summary.json'),
    },
    exitCode: 1,
    durationMs: 0,
  };
  const writeSummary = () => {
    summary.durationMs = Date.now() - t0;
    writeFileRetry(summary.reportPaths.cliSummary, `${JSON.stringify(summary, null, 2)}\n`);
  };

  let report;
  try {
    report = await RUNNER.runReplay({
      runId,
      fixtureId: null,
      v1Path,
      v2Path,
      keyPemPath: keyPemPath || undefined,
      updateAvailable: true,
      consentKey: scenario.consentProbe.key,
      optedOutValue: scenario.consentProbe.optedOutValue,
      canary: scenario.canaryText,
      evidenceDir,
      timeouts: mapping.timeouts,
    });
  } catch (e) {
    summary.replayStatus = 'ERROR';
    summary.error = `runReplay threw: ${e && e.message ? e.message : String(e)}`;
    console.error(`[scenario-cli] ${summary.error}`);
    writeSummary();
    console.error(`[scenario-cli] summary: ${summary.reportPaths.cliSummary}`);
    process.exit(1);
  }
  summary.replayStatus = report.replayStatus;

  if (report.replayStatus !== 'COMPLETE') {
    summary.error = `replay ended ${report.replayStatus} (see findings in ${summary.reportPaths.runReport}); no classified report was produced`;
    console.error(`[scenario-cli] ${summary.error}`);
    writeSummary();
    console.error(`[scenario-cli] summary: ${summary.reportPaths.cliSummary}`);
    process.exit(1);
  }

  // ---- 5. Evaluate + serialize ----
  let out;
  try {
    const browserVersion = detectBrowserVersion();
    summary.browserVersion = browserVersion;
    const evidence = { ...report, browserVersion, browserName: 'chromium' };
    out = evaluate(evidence);
  } catch (e) {
    summary.error = `evaluate failed: ${e && e.message ? e.message : String(e)}`;
    console.error(`[scenario-cli] ${summary.error}`);
    writeSummary();
    console.error(`[scenario-cli] summary: ${summary.reportPaths.cliSummary}`);
    process.exit(1);
  }
  summary.result = out.report.result;
  summary.rule = out.rule;
  summary.p0 = out.p0 || null;
  summary.crossFieldViolations = out.crossFieldViolations || [];
  if (out.p0) {
    summary.error = `P0 REAL_EGRESS_OBSERVED: ${JSON.stringify(out.p0)} — stopping, no trustworthy verdict`;
    console.error(`[scenario-cli] ${summary.error}`);
    writeSummary();
    process.exit(1);
  }

  let serializer;
  try {
    serializer = await loadSerializer();
    writeFileRetry(summary.reportPaths.reportJson, serializer.toJson(out.report));
    writeFileRetry(summary.reportPaths.reportMarkdown, serializer.toMarkdown(out.report));
  } catch (e) {
    summary.error = `report serialization failed: ${e && e.message ? e.message : String(e)}`;
    console.error(`[scenario-cli] ${summary.error}`);
    writeSummary();
    process.exit(1);
  }

  console.log(`[scenario-cli] result: ${out.report.result} (rule ${out.rule})`);
  console.log(`[scenario-cli] report: ${summary.reportPaths.reportJson}`);
  console.log(`[scenario-cli] markdown: ${summary.reportPaths.reportMarkdown}`);
  console.log(`[scenario-cli] summary: ${summary.reportPaths.cliSummary}`);

  if (out.report.result === 'INCOMPLETE') {
    summary.exitCode = 1;
    summary.error = 'result is INCOMPLETE (not measured); report was written but there is no trustworthy verdict';
    console.error(`[scenario-cli] ${summary.error}`);
    writeSummary();
    process.exit(1);
  }
  summary.exitCode = 0;
  writeSummary();
  process.exit(0);
}

main().catch((e) => {
  console.error(`[scenario-cli] unexpected failure: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
