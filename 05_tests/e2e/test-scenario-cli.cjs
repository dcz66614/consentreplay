'use strict';
/**
 * P015-FIX-FR2 `npm run test:scenario-cli` — end-to-end test for the
 * scenario CLI (03_runner/src/chromium/replay-scenario.cjs).
 *
 * Builds two CUSTOM synthetic V1/V2 pairs (NOT the frozen F01–F09:
 * fresh key.pem per pair -> fresh extension ID, custom extension name,
 * sources copied from F01 (PASS pair, local-fetch) and F03 (EGRESS
 * pair, egress-raw)), then drives the real CLI through the full loop:
 *   UI-exported scenario JSON -> CLI -> real replay -> evaluate() ->
 *   report.json + report.md.
 * Also covers the CLI's fail-fast validation (exit 2, nothing executed).
 *
 * Live runs need real Chrome + the loopback-only netns; the CLI
 * re-execs itself under `unshare -rn` (same pattern as
 * verify-update-event.cjs). Each live run takes ~20-30s.
 *
 * Exit code: 0 = all cases PASS; 1 = any case FAIL; 2 = usage error.
 * Evidence: 07_evidence/fix-fr2/scenario-cli-test.json (+ per-run
 * evidence dirs under 07_evidence/fix-fr2/scenario-runs/).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(ROOT, '03_runner', 'src', 'chromium', 'replay-scenario.cjs');
const EVIDENCE_ROOT = path.join(ROOT, '07_evidence', 'fix-fr2');
const PAIRS_ROOT = path.join(EVIDENCE_ROOT, 'custom-pairs');
const RUNS_ROOT = path.join(EVIDENCE_ROOT, 'scenario-runs');
const SUMMARY_PATH = path.join(EVIDENCE_ROOT, 'scenario-cli-test.json');

const RUN_TIMEOUT_MS = 300000;

// Same extension-ID algorithm as 04_fixtures/build-fixtures.cjs
// (Chrome's real algorithm, verified against the S0 fixture).
function extensionIdFromPublicKeyDer(spkiDer) {
  const digest = crypto.createHash('sha256').update(spkiDer).digest().subarray(0, 16);
  const normal = '0123456789abcdef';
  const crx = 'abcdefghijklmnop';
  return digest.toString('hex').split('').map((c) => crx[normal.indexOf(c)]).join('');
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function freshCanary() {
  const hex = crypto.randomBytes(32).toString('hex');
  return `CRP_CANARY_${hex.slice(0, 32)}+${hex.slice(32)}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Build one custom pair from a frozen fixture's SOURCES (never from its
 * frozen CRX): copy v1/ + v2/ dirs, generate a fresh key pair, embed
 * the fresh public key in both manifests, rename the extension. The
 * pair is a genuine new extension identity, not F01–F09.
 */
function buildCustomPair(pairDir, sourceFixtureId, displayName) {
  fs.rmSync(pairDir, { recursive: true, force: true });
  fs.mkdirSync(pairDir, { recursive: true });
  const srcDir = path.join(ROOT, '04_fixtures', sourceFixtureId);

  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyPemPath = path.join(pairDir, 'key.pem');
  fs.writeFileSync(keyPemPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const publicKey = crypto.createPublicKey(privateKey);
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyB64 = spkiDer.toString('base64');
  const extensionId = extensionIdFromPublicKeyDer(spkiDer);

  for (const side of ['v1', 'v2']) {
    const srcSide = path.join(srcDir, side);
    const dstSide = path.join(pairDir, side);
    fs.mkdirSync(dstSide, { recursive: true });
    for (const file of ['manifest.json', 'sw.js', 'content.js']) {
      const src = path.join(srcSide, file);
      const dst = path.join(dstSide, file);
      if (file === 'manifest.json') {
        const manifest = JSON.parse(fs.readFileSync(src, 'utf8'));
        manifest.name = displayName;
        manifest.key = publicKeyB64;
        manifest.description = `FIX-FR2 custom pair (sources copied from ${sourceFixtureId} ${side}; fresh key, fresh extension ID).`;
        fs.writeFileSync(dst, `${JSON.stringify(manifest, null, 2)}\n`);
      } else {
        fs.copyFileSync(src, dst);
      }
    }
  }
  fs.writeFileSync(
    path.join(pairDir, 'README.md'),
    `# Custom pair (FIX-FR2 test-only, NOT a frozen fixture)\n\n- **Sources copied from:** \`${sourceFixtureId}\` v1/ + v2/ (sw.js behaviour + content.js byte-identical to the source fixture).\n- **Extension ID:** \`${extensionId}\` (fresh key.pem at this dir's root; V1 and V2 share it).\n- **Name:** ${displayName}\n- **Versions:** V1 \`1.0.0\` → V2 \`2.0.0\`.\n- **Why custom:** the CLI test must prove the loop with a non-frozen pair; reusing a frozen F01–F09 CRX would only re-prove the fixtures.\n`
  );
  return { pairDir, extensionId, keyPemPath };
}

function writeScenario(pairDir, runId, canary) {
  const scenario = {
    runId,
    v1PackageId: 'v1',
    v2PackageId: 'v2',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '127.0.0.1:8901',
    canaryText: canary,
    triggerSelector: '#send-button',
    maxRunSeconds: 120,
  };
  const scenarioPath = path.join(pairDir, `${runId}.scenario.json`);
  fs.writeFileSync(scenarioPath, `${JSON.stringify(scenario, null, 2)}\n`);
  return { scenario, scenarioPath };
}

function isInfraFailure(text) {
  return /EPERM|ECONNRESET|socket hang up|feed materialization failed|connectOverCDP|operation not permitted/i.test(text || '');
}

function runCli(args, timeoutMs = RUN_TIMEOUT_MS) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  return {
    status: r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error ? String(r.error) : null,
  };
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, pass: !!ok, detail: detail || '' });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function liveCase(name, pair, runId, expectedResult, expectedRule, spaceForm = false) {
  const canary = freshCanary();
  const { scenario, scenarioPath } = writeScenario(pair.pairDir, runId, canary);
  const outDir = path.join(RUNS_ROOT, runId);
  let r = null;
  let attempts = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    attempts = attempt;
    // R3-F-01: the space form (--evidence-dir <dir>) must work exactly
    // like the = form; spaceForm=true exercises it end to end.
    const cliArgs = spaceForm
      ? [scenarioPath, '--evidence-dir', outDir]
      : [scenarioPath, `--evidence-dir=${outDir}`];
    r = runCli(cliArgs);
    if (r.status === 0) break;
    const combined = `${r.stdout}\n${r.stderr}`;
    if (attempt === 1 && isInfraFailure(combined)) {
      console.log(`[RETRY] ${name}: infra failure on attempt 1, retrying once`);
      await sleep(3000);
      continue;
    }
    break;
  }
  const prefix = `${name} (attempts=${attempts})`;
  if (r.status !== 0) {
    record(prefix, false, `CLI exit ${r.status} (expected 0); stderr: ${(r.stderr || '').split('\n').slice(-3).join(' | ').slice(0, 400)}`);
    return;
  }
  const reportJsonPath = path.join(outDir, 'report.json');
  const reportMdPath = path.join(outDir, 'report.md');
  const summaryPath = path.join(outDir, 'cli-summary.json');
  const runReportPath = path.join(outDir, 'run-report.json');
  if (!fs.existsSync(reportJsonPath) || !fs.existsSync(reportMdPath) || !fs.existsSync(summaryPath)) {
    record(prefix, false, 'missing report.json / report.md / cli-summary.json in evidence dir');
    return;
  }
  let report;
  let summary;
  try {
    report = JSON.parse(fs.readFileSync(reportJsonPath, 'utf8'));
    summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  } catch (e) {
    record(prefix, false, `cannot parse CLI outputs: ${e.message}`);
    return;
  }
  const { loadSchemas } = require(path.join(ROOT, '02_orchestrator', 'src', 'contracts', 'load-schemas.cjs'));
  const { validators } = loadSchemas();
  const schemaOk = validators['replay-report.schema.json'](report);
  if (!schemaOk) {
    record(prefix, false, `report.json fails the frozen replay-report schema: ${JSON.stringify(validators['replay-report.schema.json'].errors).slice(0, 400)}`);
    return;
  }
  const md = fs.readFileSync(reportMdPath, 'utf8');
  const runReport = JSON.parse(fs.readFileSync(runReportPath, 'utf8'));
  const checks = [
    [`result is ${expectedResult}`, report.result === expectedResult, `got ${report.result}`],
    [`rule is ${expectedRule}`, summary.rule === expectedRule, `got ${summary.rule}`],
    ['report passes the frozen replay-report schema', schemaOk, ''],
    ['report.md names the result', md.includes(expectedResult), ''],
    ['run-report replayStatus COMPLETE', runReport.replayStatus === 'COMPLETE', `got ${runReport.replayStatus}`],
    ['summary mapping: v1Path resolves inside the pair dir', summary.mapping.v1Path === path.join(pair.pairDir, 'v1'), `got ${summary.mapping.v1Path}`],
    ['summary mapping: v2Path resolves inside the pair dir', summary.mapping.v2Path === path.join(pair.pairDir, 'v2'), `got ${summary.mapping.v2Path}`],
    ['summary mapping: consentKey from consentProbe.key', summary.mapping.consentKey === 'telemetryEnabled', `got ${summary.mapping.consentKey}`],
    ['summary mapping: canary equals the scenario canaryText', summary.mapping.canary === canary, ''],
    ['summary mapping: mockPagePath normalized', summary.mapping.mockPagePathNormalized === 'http://127.0.0.1:8901/mock-ai.html', `got ${summary.mapping.mockPagePathNormalized}`],
    ['summary records the raw bare-host mockPagePath', summary.mapping.mockPagePathRaw === '127.0.0.1:8901', `got ${summary.mapping.mockPagePathRaw}`],
    ['extension ID matches the custom pair', report.extensionId === pair.extensionId, `got ${report.extensionId}, pair ${pair.extensionId}`],
    ['report runId matches the scenario', report.runId === runId, `got ${report.runId}`],
  ];
  if (expectedResult === 'CANARY_EGRESS') {
    const sinkLog = fs.existsSync(path.join(outDir, 'sink-egress.log'))
      ? fs.readFileSync(path.join(outDir, 'sink-egress.log'), 'utf8')
      : '';
    checks.push(['sink-egress.log contains the run canary (mapping really used)', sinkLog.includes(canary), 'canary not in sink log']);
  }
  const failed = checks.filter(([, ok]) => !ok);
  record(prefix, failed.length === 0, failed.length === 0
    ? `${report.result}/${summary.rule} in ${summary.durationMs}ms`
    : failed.map(([label, , detail]) => `${label} (${detail})`).join('; '));
}

function validationCase(name, scenarioObj, expectSubstrings, rawText) {
  const fileName = `bad-${name}.scenario.json`;
  const scenarioPath = path.join(EVIDENCE_ROOT, fileName);
  fs.writeFileSync(scenarioPath, rawText !== undefined ? rawText : `${JSON.stringify(scenarioObj, null, 2)}\n`);
  const outDir = path.join(RUNS_ROOT, `bad-${name}`);
  const r = runCli([scenarioPath, `--evidence-dir=${outDir}`], 60000);
  const combined = `${r.stdout}\n${r.stderr}`;
  const missing = expectSubstrings.filter((s) => !combined.includes(s));
  const noRunReport = !fs.existsSync(path.join(outDir, 'run-report.json'));
  record(
    `validation: ${name}`,
    r.status === 2 && missing.length === 0 && noRunReport,
    r.status !== 2
      ? `exit ${r.status} (expected 2); stderr: ${(r.stderr || '').split('\n').slice(0, 2).join(' | ').slice(0, 300)}`
      : missing.length > 0
        ? `stderr lacks: ${missing.join(', ')}`
        : !noRunReport ? 'a run-report.json was produced despite the validation failure' : 'exit 2, named error, no replay started'
  );
}

async function main() {
  fs.mkdirSync(EVIDENCE_ROOT, { recursive: true });
  fs.mkdirSync(PAIRS_ROOT, { recursive: true });
  fs.mkdirSync(RUNS_ROOT, { recursive: true });

  // ---- build the two custom pairs ----
  const passPair = buildCustomPair(path.join(PAIRS_ROOT, 'custom-pass'), 'F01', 'ConsentReplay Custom Pair PASS (FIX-FR2)');
  const egressPair = buildCustomPair(path.join(PAIRS_ROOT, 'custom-egress'), 'F03', 'ConsentReplay Custom Pair EGRESS (FIX-FR2)');
  console.log(`custom PASS pair: ${passPair.extensionId} (sources from F01, fresh key)`);
  console.log(`custom EGRESS pair: ${egressPair.extensionId} (sources from F03, fresh key)`);
  record('custom pairs have distinct fresh extension IDs', passPair.extensionId !== egressPair.extensionId, `${passPair.extensionId} vs ${egressPair.extensionId}`);
  record('custom pair IDs differ from the frozen fixtures', passPair.extensionId !== 'bgagpfnelfccpjcpjemdbcojffcddjlb', `PASS pair id ${passPair.extensionId}`);

  // ---- live loop cases ----
  await liveCase('live PASS_SCENARIO loop', passPair, 'run-fx2-pass', 'PASS_SCENARIO', 'R5');
  await liveCase('live CANARY_EGRESS loop', egressPair, 'run-fx2-egress', 'CANARY_EGRESS', 'R2');
  await liveCase('live PASS_SCENARIO loop (space-form flags)', passPair, 'run-r2-space-form', 'PASS_SCENARIO', 'R5', true);

  // ---- validation cases (exit 2, nothing executed) ----
  // Missing file: no file is written; the CLI must name the missing path.
  {
    const missingPath = path.join(EVIDENCE_ROOT, 'does-not-exist.scenario.json');
    const r = runCli([missingPath, '--evidence-dir=' + path.join(RUNS_ROOT, 'bad-missing-file')], 60000);
    const combined = `${r.stdout}\n${r.stderr}`;
    record('validation: missing-file', r.status === 2 && combined.includes('does not exist'), r.status !== 2 ? `exit ${r.status}` : 'exit 2, named error');
  }
  // Space-form --key-pem (R3-F-01): the scenario lives in the PASS pair
  // dir so v1/v2 resolve; a missing key file must produce the named
  // --key-pem error (exit 2), proving the space-form value was consumed
  // as the flag value and not miscounted as a second positional arg.
  {
    const scenario = {
      runId: 'run-r2-space-key-pem', v1PackageId: 'v1', v2PackageId: 'v2',
      consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
      mockPagePath: '127.0.0.1:8901', canaryText: freshCanary(), triggerSelector: '#send-button', maxRunSeconds: 120,
    };
    const scenarioPath = path.join(passPair.pairDir, 'run-r2-space-key-pem.scenario.json');
    fs.writeFileSync(scenarioPath, `${JSON.stringify(scenario, null, 2)}\n`);
    const outDir = path.join(RUNS_ROOT, 'bad-space-form-key-pem');
    const r = runCli([scenarioPath, '--key-pem', '/tmp/r2-space-form-no-such-key.pem', `--evidence-dir=${outDir}`], 60000);
    const combined = `${r.stdout}\n${r.stderr}`;
    const noRunReport = !fs.existsSync(path.join(outDir, 'run-report.json'));
    record('validation: space-form --key-pem missing file',
      r.status === 2 && combined.includes('--key-pem') && combined.includes('does not exist') && noRunReport,
      r.status !== 2 ? `exit ${r.status}; stderr: ${(r.stderr || '').split('\n').slice(0, 2).join(' | ').slice(0, 300)}` : 'exit 2, named --key-pem error, no replay started');
  }
  validationCase('malformed-json', null, ['not valid JSON'], '{ this is not json');
  validationCase('missing-canary', {
    runId: 'run-fx2-bad1', v1PackageId: 'v1', v2PackageId: 'v2',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '127.0.0.1:8901', triggerSelector: '#send-button', maxRunSeconds: 120,
  }, ['canaryText']);
  validationCase('same-package', {
    runId: 'run-fx2-bad2', v1PackageId: 'v1', v2PackageId: 'v1',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '127.0.0.1:8901', canaryText: freshCanary(), triggerSelector: '#send-button', maxRunSeconds: 120,
  }, ['identical']);
  validationCase('nonexistent-path', {
    runId: 'run-fx2-bad3', v1PackageId: 'no-such-dir-v1', v2PackageId: 'no-such-dir-v2',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '127.0.0.1:8901', canaryText: freshCanary(), triggerSelector: '#send-button', maxRunSeconds: 120,
  }, ['does not exist']);
  validationCase('bad-canary', {
    runId: 'run-fx2-bad4', v1PackageId: 'v1', v2PackageId: 'v2',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '127.0.0.1:8901', canaryText: 'not-a-canary', triggerSelector: '#send-button', maxRunSeconds: 120,
  }, ['canaryText']);
  validationCase('non-local-mock-page', {
    runId: 'run-fx2-bad5', v1PackageId: 'v1', v2PackageId: 'v2',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '8.8.8.8', canaryText: freshCanary(), triggerSelector: '#send-button', maxRunSeconds: 120,
  }, ['not a local address']);

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  const summary = {
    schema: 'consentreplay.scenario-cli-test/1',
    createdAt: new Date().toISOString(),
    passed,
    failed: failed.length,
    cases: results,
  };
  fs.writeFileSync(SUMMARY_PATH, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`\ntest:scenario-cli — ${passed} passed, ${failed.length} failed (summary: ${SUMMARY_PATH})`);
  if (failed.length > 0) {
    console.log(`FAILURES:\n  - ${failed.map((f) => `${f.name}: ${f.detail}`).join('\n  - ')}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`test:scenario-cli unexpected failure: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
