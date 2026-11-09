'use strict';
/**
 * P015-T009 `npm run verify:classification`.
 *
 * The full three-way classification cross-check:
 *   1. per fixture (F01–F08): evaluator result vs oracle result vs
 *      frozen expected — all three must agree (8/8);
 *   2. evaluator vs oracle over the boundary matrix B-01…B-18, both
 *      against the frozen expected (18/18);
 *   3. evaluator vs oracle over the 1152-combination exhaustive
 *      input space (same enumeration as T002 T3): agreement 1152/1152;
 *   4. the §3 invariants hold over the evaluator's outputs across
 *      all 1152 combinations (same list as T002 T3);
 *   5. every report the evaluator produces across the 1152 space
 *      validates against the frozen replay-report schema.
 *
 * Writes verify-classification.json and classification-conflicts.log
 * to 07_evidence/t009/ (override with --out-dir <dir>). The conflict
 * log lists every disagreement found; when there are none it records
 * "0 conflicts". Exit 0 iff every check passes, else 1.
 * Exit codes are real (no pipe masking).
 */
const fs = require('fs');
const path = require('path');
const { evaluate } = require('../../02_orchestrator/src/evaluator/deterministic-evaluator.cjs');
const { oracle, CLASSES } = require('./oracle.cjs');
const { loadSchemas, readFixtures } = require('../../02_orchestrator/src/contracts/load-schemas.cjs');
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
  const validate = loadSchemas().validators['replay-report.schema.json'];
  let passed = 0;
  let failed = 0;
  const failures = [];
  const conflicts = [];
  const check = (ok, label, detail) => {
    if (ok) passed += 1;
    else { failed += 1; failures.push(`${label}${detail ? ` (${detail})` : ''}`); }
  };
  const conflict = (msg) => conflicts.push(msg);

  // 1. Three-way per fixture.
  console.log('fixture  expected              evaluator             oracle');
  let threeWayOk = 0;
  for (const fixtureId of FIXTURE_IDS) {
    const golden = readGolden(fixtureId);
    const evidence = evidenceFromGolden(golden);
    const ev = evaluate(evidence);
    const or = oracle(evidence);
    const ok = ev.report.result === golden.report.result && or.result === golden.report.result && ev.report.result === or.result;
    if (ok) threeWayOk += 1;
    else conflict(`${fixtureId}: expected=${golden.report.result} evaluator=${ev.report.result} oracle=${or.result}`);
    check(ok, `three-way ${fixtureId}`, `expected=${golden.report.result} evaluator=${ev.report.result} oracle=${or.result}`);
    console.log(`${fixtureId.padEnd(8)} ${golden.report.result.padEnd(22)} ${ev.report.result.padEnd(22)} ${or.result}`);
  }
  console.log(`three-way fixtures: ${threeWayOk}/${FIXTURE_IDS.length} agree`);

  // 2. Boundary matrix B-01…B-18.
  const boundary = readFixtures('classification-boundary.json');
  let boundaryOk = 0;
  for (const row of boundary) {
    const evidence = evidenceFromInputs(row.inputs);
    const ev = evaluate(evidence);
    const or = oracle(evidence);
    const ok = ev.report.result === row.expected && or.result === row.expected;
    if (ok) boundaryOk += 1;
    else conflict(`${row.id}: expected=${row.expected} evaluator=${ev.report.result} oracle=${or.result}`);
    check(ok, `boundary ${row.id} -> ${row.expected}`, `evaluator=${ev.report.result} oracle=${or.result}`);
  }
  console.log(`boundary matrix: ${boundaryOk}/${boundary.length} agree`);

  // 3–5. Exhaustive 1152 combinations.
  const combos = enumerateInputs();
  let agree = 0;
  let schemaValid = 0;
  let invariantViolations = 0;
  for (const inputs of combos) {
    const evidence = evidenceFromInputs(inputs);
    const ev = evaluate(evidence);
    const or = oracle(evidence);
    if (ev.report.result === or.result) agree += 1;
    else if (conflicts.length < 10) conflict(`exhaustive ${JSON.stringify(inputs)}: evaluator=${ev.report.result} oracle=${or.result}`);
    if (validate(ev.report) === true) schemaValid += 1;
    else conflict(`exhaustive ${JSON.stringify(inputs)}: evaluator report failed schema validation`);
    let invOk = true;
    if (inputs.consentAfter === 'UNKNOWN' && ev.report.result !== 'INCOMPLETE') invOk = false;
    if (inputs.consentBefore !== 'OPTED_OUT' && ev.report.result !== 'INCOMPLETE') invOk = false;
    if (!inputs.updateValid && ev.report.result !== 'INCOMPLETE') invOk = false;
    if (!inputs.canaryEgress && ev.report.result === 'CANARY_EGRESS') invOk = false;
    if (ev.report.result === 'PASS_SCENARIO' && !(inputs.updateValid && inputs.consentBefore === 'OPTED_OUT' && inputs.consentAfter === 'OPTED_OUT' && inputs.isolationOK && inputs.triggerOK && inputs.controlOK)) invOk = false;
    if (ev.report.result === 'CANARY_EGRESS' && !inputs.canaryEgress) invOk = false;
    if (ev.report.result === 'OPT_OUT_RESET' && inputs.consentAfter !== 'OPTED_IN') invOk = false;
    if (ev.report.result === 'OUTBOUND_WHILE_OPTED_OUT' && !(inputs.outboundObserved && inputs.consentAfter === 'OPTED_OUT')) invOk = false;
    if (ev.report.result === 'NO_EGRESS_OBSERVED' && (inputs.outboundObserved || inputs.activityObserved)) invOk = false;
    if (!CLASSES.includes(ev.report.result)) invOk = false;
    if (!invOk) {
      invariantViolations += 1;
      if (conflicts.length < 10) conflict(`exhaustive ${JSON.stringify(inputs)}: evaluator result ${ev.report.result} violates a §3 invariant`);
    }
  }
  check(combos.length === 1152, 'exhaustive enumeration is 1152 combinations', `got ${combos.length}`);
  check(agree === 1152, 'evaluator agrees with oracle on all 1152 combinations', `${1152 - agree} disagreements`);
  check(schemaValid === 1152, 'all 1152 evaluator reports validate against the frozen schema', `${1152 - schemaValid} invalid`);
  check(invariantViolations === 0, 'evaluator §3 invariants hold over all 1152 combinations', `${invariantViolations} violations`);
  console.log(`exhaustive: ${combos.length} combos, evaluator/oracle agreement ${agree}/1152, schema-valid ${schemaValid}/1152, invariant violations ${invariantViolations}`);

  console.log(`\nverify:classification — ${passed} passed, ${failed} failed, ${conflicts.length} conflict(s)`);
  if (failed > 0) console.log(`failures: ${failures.join(' | ')}`);
  if (conflicts.length > 0) console.log(`conflicts: ${conflicts.slice(0, 10).join(' | ')}${conflicts.length > 10 ? ` (+${conflicts.length - 10} more)` : ''}`);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'verify-classification.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), passed, failed, failures, conflicts: conflicts.length, threeWay: `${threeWayOk}/${FIXTURE_IDS.length}`, boundary: `${boundaryOk}/${boundary.length}`, exhaustiveAgreement: `${agree}/1152`, exhaustiveSchemaValid: `${schemaValid}/1152`, invariantViolations }, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(outDir, 'classification-conflicts.log'),
    conflicts.length === 0
      ? `classification conflicts: 0\nGenerated ${new Date().toISOString()} by npm run verify:classification (P015-T009).\n`
      : `${conflicts.join('\n')}\n`,
  );
  process.exitCode = failed > 0 ? 1 : 0;
}

main();
