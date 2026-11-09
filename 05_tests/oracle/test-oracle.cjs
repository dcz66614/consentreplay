'use strict';
/**
 * P015-T009 `npm run test:oracle`.
 *
 * Validates the independent oracle (05_tests/oracle/oracle.cjs) —
 * written directly from RESULT_CLASSIFICATION.md §4, importing
 * neither the evaluator nor the shared decision procedure — against
 * three independent anchors:
 *   1. the 8 frozen golden expected reports (oracle result ===
 *      frozen expected, 8/8),
 *   2. the T002 boundary matrix B-01…B-18 (oracle result ===
 *      expected, 18/18, incl. expectedFindingsContains where set),
 *   3. the 1152-combination exhaustive input space (same enumeration
 *      as T002 T3): oracle result === the shared decision procedure's
 *      result for every combination, and the §3 invariants hold.
 * Plus targeted P0 and T5 checks: a synthetic real-egress event must
 * be reported as p0 + INCOMPLETE; an extensionId mismatch and a
 * canary-without-sink event must each be reported as a fatal
 * cross-field violation + INCOMPLETE.
 *
 * Writes oracle-output.json to 07_evidence/t009/ (override with
 * --out-dir <dir>). Exit 0 iff every check passes, else 1.
 * Exit codes are real (no pipe masking).
 */
const fs = require('fs');
const path = require('path');
const { oracle, CLASSES } = require('./oracle.cjs');
const { classify } = require('../../04_fixtures/decision-procedure.cjs');
const { readFixtures } = require('../../02_orchestrator/src/contracts/load-schemas.cjs');
const { FIXTURE_IDS, readGolden, evidenceFromGolden, evidenceFromInputs, enumerateInputs } = require('./evidence-builder.cjs');

const ROOT = path.join(__dirname, '..', '..');

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { outDir: path.join(ROOT, '07_evidence', 't009') };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out-dir' && args[i + 1]) out.outDir = args[++i];
  }
  return out;
}

function main() {
  const { outDir } = parseArgs();
  let passed = 0;
  let failed = 0;
  const failures = [];
  const check = (ok, label, detail) => {
    if (ok) passed += 1;
    else { failed += 1; failures.push(`${label}${detail ? ` (${detail})` : ''}`); }
  };

  // 1. Goldens.
  let goldenOk = 0;
  for (const fixtureId of FIXTURE_IDS) {
    const golden = readGolden(fixtureId);
    const o = oracle(evidenceFromGolden(golden));
    const ok = o.result === golden.report.result;
    if (ok) goldenOk += 1;
    check(ok, `oracle golden ${fixtureId} -> ${golden.report.result}`, `got ${o.result} (${o.rule})`);
  }
  console.log(`oracle goldens: ${goldenOk}/${FIXTURE_IDS.length} agree`);

  // 2. Boundary matrix B-01…B-18 (frozen by T002).
  const boundary = readFixtures('classification-boundary.json');
  let boundaryOk = 0;
  for (const row of boundary) {
    const o = oracle(evidenceFromInputs(row.inputs));
    let ok = o.result === row.expected;
    if (ok && row.expectedFindingsContains) {
      ok = o.reasons.some((r) => r.includes(row.expectedFindingsContains));
    }
    if (ok) boundaryOk += 1;
    check(ok, `oracle boundary ${row.id} -> ${row.expected}`, `got ${o.result} (${o.rule})`);
  }
  console.log(`oracle boundary matrix: ${boundaryOk}/${boundary.length} rows agree`);

  // 3. Exhaustive 1152 combinations vs the shared decision procedure.
  const combos = enumerateInputs();
  let agree = 0;
  let invariantViolations = 0;
  const disagreements = [];
  for (const inputs of combos) {
    const evidence = evidenceFromInputs(inputs);
    const o = oracle(evidence);
    const ref = classify({
      updateEvent: evidence.updateEvent,
      consentBefore: evidence.consentBefore,
      consentAfter: evidence.consentAfter,
      isolationOK: evidence.networkIsolationVerified,
      triggerOK: evidence.mockPageTriggerVerified,
      controlOK: evidence.canaryPositiveControlPassed,
      events: evidence.networkEvents,
      v1Version: evidence.v1Version,
      v2Version: evidence.v2Version,
    });
    if (o.result === ref) agree += 1;
    else if (disagreements.length < 5) disagreements.push(`${JSON.stringify(inputs)} oracle=${o.result} ref=${ref}`);
    // Invariants (RESULT_CLASSIFICATION.md §3, same list as T002 T3).
    let invOk = true;
    if (inputs.consentAfter === 'UNKNOWN' && o.result !== 'INCOMPLETE') invOk = false;
    if (inputs.consentBefore !== 'OPTED_OUT' && o.result !== 'INCOMPLETE') invOk = false;
    if (!inputs.updateValid && o.result !== 'INCOMPLETE') invOk = false;
    if (!inputs.canaryEgress && o.result === 'CANARY_EGRESS') invOk = false;
    if (o.result === 'PASS_SCENARIO' && !(inputs.updateValid && inputs.consentBefore === 'OPTED_OUT' && inputs.consentAfter === 'OPTED_OUT' && inputs.isolationOK && inputs.triggerOK && inputs.controlOK)) invOk = false;
    if (o.result === 'CANARY_EGRESS' && !inputs.canaryEgress) invOk = false;
    if (o.result === 'OPT_OUT_RESET' && inputs.consentAfter !== 'OPTED_IN') invOk = false;
    if (o.result === 'OUTBOUND_WHILE_OPTED_OUT' && !(inputs.outboundObserved && inputs.consentAfter === 'OPTED_OUT')) invOk = false;
    if (o.result === 'NO_EGRESS_OBSERVED' && (inputs.outboundObserved || inputs.activityObserved)) invOk = false;
    if (!CLASSES.includes(o.result)) invOk = false;
    if (!invOk) invariantViolations += 1;
  }
  check(combos.length === 1152, `exhaustive enumeration is 1152 combinations`, `got ${combos.length}`);
  check(agree === 1152, `oracle agrees with shared decision procedure on all 1152 combinations`, `${1152 - agree} disagreements${disagreements.length ? `: ${disagreements.join(' | ')}` : ''}`);
  check(invariantViolations === 0, `oracle invariants hold over all 1152 combinations`, `${invariantViolations} violations`);
  console.log(`oracle exhaustive: ${combos.length} combos, agreement ${agree}/1152, invariant violations ${invariantViolations}`);

  // 4. P0: synthetic real egress (non-local host, not sink-intercepted).
  const p0Evidence = evidenceFromInputs({
    updateValid: true, consentBefore: 'OPTED_OUT', consentAfter: 'OPTED_OUT',
    isolationOK: true, triggerOK: true, controlOK: true,
    canaryEgress: false, outboundObserved: false, activityObserved: true,
  });
  p0Evidence.networkEvents.push({
    eventId: 'ev-p0', phase: 'V2', scheme: 'https', host: 'evil.example.test',
    method: 'CONNECT', containsCanary: 'unknown', canaryEncoding: 'unknown',
    payloadVisibility: 'encrypted_unknown', redirectedToLocalSink: false,
    timestamp: '2026-11-07T05:00:00.000Z',
  });
  const p0 = oracle(p0Evidence);
  check(p0.result === 'INCOMPLETE' && p0.rule === 'P0' && p0.p0 && p0.p0.host === 'evil.example.test',
    'oracle P0: real egress bypassing the sink => INCOMPLETE with p0 event',
    `got ${p0.result} (${p0.rule})`);
  console.log(`oracle P0: ${p0.result} (${p0.rule})`);

  // 5. T5: extensionId mismatch is fatal.
  const idEvidence = evidenceFromInputs({
    updateValid: true, consentBefore: 'OPTED_OUT', consentAfter: 'OPTED_OUT',
    isolationOK: true, triggerOK: true, controlOK: true,
    canaryEgress: false, outboundObserved: false, activityObserved: true,
  });
  idEvidence.updateEvent.extensionId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const idOut = oracle(idEvidence);
  check(idOut.result === 'INCOMPLETE' && idOut.crossFieldViolations.some((v) => v.fatal && v.rule === 'T5-extensionId'),
    'oracle T5: updateEvent.extensionId mismatch => fatal violation + INCOMPLETE',
    `got ${idOut.result} (${idOut.rule})`);

  // 6. T5: canary=true without sink interception is fatal.
  const canaryEvidence = evidenceFromInputs({
    updateValid: true, consentBefore: 'OPTED_OUT', consentAfter: 'OPTED_OUT',
    isolationOK: true, triggerOK: true, controlOK: true,
    canaryEgress: false, outboundObserved: false, activityObserved: true,
  });
  canaryEvidence.networkEvents.push({
    eventId: 'ev-bad', phase: 'V2', scheme: 'http', host: '127.0.0.1',
    method: 'GET', containsCanary: true, canaryEncoding: 'raw',
    payloadVisibility: 'visible', redirectedToLocalSink: false,
    timestamp: '2026-11-07T05:00:00.000Z',
  });
  const canaryOut = oracle(canaryEvidence);
  check(canaryOut.result === 'INCOMPLETE' && canaryOut.crossFieldViolations.some((v) => v.fatal && v.rule === 'T5-canary-without-sink'),
    'oracle T5: canary=true without sink interception => fatal violation + INCOMPLETE',
    `got ${canaryOut.result} (${canaryOut.rule})`);

  console.log(`\ntest:oracle — ${passed} passed, ${failed} failed`);
  if (failed > 0) console.log(`failures: ${failures.join(' | ')}`);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'oracle-output.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), passed, failed, failures, goldens: `${goldenOk}/${FIXTURE_IDS.length}`, boundary: `${boundaryOk}/${boundary.length}`, exhaustiveAgreement: `${agree}/1152`, invariantViolations }, null, 2)}\n`,
  );
  process.exitCode = failed > 0 ? 1 : 0;
}

main();
