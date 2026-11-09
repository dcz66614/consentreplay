'use strict';
/**
 * P015-T009 `npm run test:golden`.
 *
 * Runs the DeterministicEvaluator over the evidence of each of the 8
 * frozen golden expected reports (T003) and checks:
 *   1. evaluator result === frozen expected result (8/8),
 *   2. evaluator rule matches the rule the golden cites in its
 *      findings (e.g. "R5 ..."),
 *   3. decision inputs (E1–E8) derived from the evaluator's input
 *      agree with the inputs derived from the golden report itself,
 *   4. the produced report validates against the frozen
 *      replay-report schema,
 *   5. INCOMPLETE ⇒ findings non-empty; PASS_SCENARIO ⇒ limitations
 *      contain "only for this tested scenario"; NO_EGRESS_OBSERVED ⇒
 *      limitations contain "not proof of safety".
 *
 * Comparison is on decision inputs + result, NOT on volatile fields
 * (runId, createdAt, updateEvent.observedAt, networkEvents[].eventId,
 * networkEvents[].timestamp) — the oracle must ignore those when
 * comparing a real run against a golden (freeze.volatileFields).
 *
 * Writes golden-comparison.json to 07_evidence/t009/ (override with
 * --out-dir <dir>). Exit 0 iff every check passes, else 1.
 * Exit codes are real (no pipe masking).
 */
const fs = require('fs');
const path = require('path');
const { evaluate, deriveInputs } = require('../../02_orchestrator/src/evaluator/deterministic-evaluator.cjs');
const { loadSchemas } = require('../../02_orchestrator/src/contracts/load-schemas.cjs');
const { FIXTURE_IDS, readGolden, evidenceFromGolden } = require('./evidence-builder.cjs');

const ROOT = path.join(__dirname, '..', '..');

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { outDir: path.join(ROOT, '07_evidence', 't009') };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out-dir' && args[i + 1]) out.outDir = args[++i];
  }
  return out;
}

function inputsEqual(a, b) {
  for (const k of ['E1', 'E2a', 'E2b', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8']) {
    if (a[k] !== b[k]) return `${k}: evaluator=${a[k]} golden=${b[k]}`;
  }
  return null;
}

function main() {
  const { outDir } = parseArgs();
  const validate = loadSchemas().validators['replay-report.schema.json'];
  let passed = 0;
  let failed = 0;
  const failures = [];
  const rows = [];

  for (const fixtureId of FIXTURE_IDS) {
    const golden = readGolden(fixtureId);
    const expected = golden.report.result;
    const evidence = evidenceFromGolden(golden);
    const row = { fixture: fixtureId, expected, evaluator: null, rule: null, schemaValid: false, inputsMatch: false, checks: [] };
    const check = (ok, label, detail) => {
      row.checks.push({ label, ok, detail: detail || '' });
      if (ok) passed += 1;
      else { failed += 1; failures.push(`${fixtureId}: ${label}${detail ? ` (${detail})` : ''}`); }
    };
    let out;
    try {
      out = evaluate(evidence);
    } catch (err) {
      check(false, 'evaluate() throws', err.message);
      rows.push(row);
      continue;
    }
    row.evaluator = out.report.result;
    row.rule = out.rule;
    check(out.report.result === expected, 'result matches frozen expected', `got ${out.report.result}`);
    const goldenText = (golden.report.findings || []).join(' ');
    check(goldenText.includes(out.rule), 'rule cited by golden findings', `evaluator rule ${out.rule} not cited in golden findings`);
    const goldenInputs = deriveInputs(golden.report);
    const diff = inputsEqual(out.inputs, goldenInputs);
    row.inputsMatch = diff === null;
    check(diff === null, 'decision inputs (E1–E8) agree with golden', diff || '');
    const schemaOk = validate(out.report) === true;
    row.schemaValid = schemaOk;
    check(schemaOk, 'produced report validates against frozen replay-report schema', schemaOk ? '' : JSON.stringify(validate.errors));
    if (expected === 'INCOMPLETE') {
      check(out.report.findings.length >= 1, 'INCOMPLETE has non-empty findings', `findings=${out.report.findings.length}`);
    }
    if (expected === 'PASS_SCENARIO') {
      check(out.report.limitations.some((l) => l.includes('only for this tested scenario')), 'PASS_SCENARIO limitations state "only for this tested scenario"');
    }
    if (expected === 'NO_EGRESS_OBSERVED') {
      check(out.report.limitations.some((l) => l.includes('not proof of safety')), 'NO_EGRESS_OBSERVED limitations state "not proof of safety"');
    }
    rows.push(row);
  }

  console.log('fixture  expected              evaluator             rule  schema  inputs');
  for (const r of rows) {
    console.log(`${r.fixture.padEnd(8)} ${(r.expected || '-').padEnd(22)} ${(r.evaluator || '-').padEnd(22)} ${(r.rule || '-').padEnd(5)} ${r.schemaValid ? 'OK  ' : 'FAIL'} ${r.inputsMatch ? 'OK' : 'FAIL'}`);
  }
  console.log(`\ntest:golden — ${passed} passed, ${failed} failed`);
  if (failed > 0) console.log(`failures: ${failures.join(' | ')}`);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'golden-comparison.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), passed, failed, failures, rows }, null, 2)}\n`,
  );
  process.exitCode = failed > 0 ? 1 : 0;
}

main();
