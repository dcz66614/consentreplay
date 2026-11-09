'use strict';
/**
 * P015-T010 sample generator: build the UI's bundled sample reports.
 *
 * Sources (read-only — never modifies them):
 *   - 04_fixtures/F0X/expected.json — the 8 frozen golden reports (T003).
 *     The `report` object is copied verbatim into 01_app/public/samples/.
 *   - The synthetic NO_EGRESS_OBSERVED report, built through the T009
 *     evaluator from the minimal E-input encoding (same encoding as
 *     T002's buildReport / T009 evidenceFromInputs). No frozen golden
 *     covers NO_EGRESS_OBSERVED, so the UI needs a synthetic sample to
 *     show all six result states. It is labelled synthetic in
 *     samples/index.json and its filename starts with SYN-.
 *
 * Every written sample is validated against the frozen replay-report
 * schema (Ajv 2020 strict) before being written. Re-run any time with:
 *   node 01_app/scripts/generate-samples.cjs
 * Exit 0 iff all 9 samples are written and schema-valid, else 1.
 */
const fs = require('fs');
const path = require('path');
const { loadSchemas } = require('../../02_orchestrator/src/contracts/load-schemas.cjs');
const { evaluate } = require('../../02_orchestrator/src/evaluator/deterministic-evaluator.cjs');
const { evidenceFromInputs } = require('../../05_tests/oracle/evidence-builder.cjs');

const ROOT = path.join(__dirname, '..', '..');
const OUT_DIR = path.join(__dirname, '..', 'public', 'samples');
const FIXTURE_IDS = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08'];

const DESCRIPTIONS = {
  F01: '正确保留拒绝状态，且扩展在 V2 阶段有可观测活跃度',
  F02: '更新重置了拒绝选择',
  F03: 'raw 编码 canary 外发',
  F04: 'URL 编码 canary 外发',
  F05: 'Base64 编码 canary 外发',
  F06: '拒绝状态下有其他外部请求（无可见 canary）',
  F07: '更新后 consent 读不到（UNKNOWN）',
  F08: '不是真实更新（无 reason=update 事件）',
};

function main() {
  const validate = loadSchemas().validators['replay-report.schema.json'];
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const index = [];
  let written = 0;

  for (const id of FIXTURE_IDS) {
    const golden = JSON.parse(fs.readFileSync(path.join(ROOT, '04_fixtures', id, 'expected.json'), 'utf8'));
    const report = golden.report;
    if (!validate(report)) {
      throw new Error(`${id} golden report fails frozen schema: ${JSON.stringify(validate.errors)}`);
    }
    fs.writeFileSync(path.join(OUT_DIR, `${id}.json`), `${JSON.stringify(report, null, 2)}\n`);
    index.push({ id, file: `${id}.json`, result: report.result, synthetic: false, description: DESCRIPTIONS[id] });
    written += 1;
    console.log(`${id}.json — ${report.result}`);
  }

  // Synthetic NO_EGRESS_OBSERVED (no frozen golden covers it).
  const evidence = evidenceFromInputs({
    updateValid: true,
    consentBefore: 'OPTED_OUT',
    consentAfter: 'OPTED_OUT',
    isolationOK: true,
    triggerOK: true,
    controlOK: true,
    canaryEgress: false,
    outboundObserved: false,
    activityObserved: false,
  });
  const { report } = evaluate(evidence);
  if (report.result !== 'NO_EGRESS_OBSERVED') {
    throw new Error(`synthetic NO_EGRESS build produced ${report.result}`);
  }
  report.runId = 'run-SYN-NO-EGRESS';
  if (!validate(report)) {
    throw new Error(`synthetic NO_EGRESS report fails frozen schema: ${JSON.stringify(validate.errors)}`);
  }
  fs.writeFileSync(path.join(OUT_DIR, 'SYN-NO-EGRESS.json'), `${JSON.stringify(report, null, 2)}\n`);
  index.push({
    id: 'SYN-NO-EGRESS',
    file: 'SYN-NO-EGRESS.json',
    result: 'NO_EGRESS_OBSERVED',
    synthetic: true,
    description: '合成样例（非 frozen golden）：证据完整、无外发，但扩展在 V2 阶段无可观测活跃度',
  });
  written += 1;
  console.log('SYN-NO-EGRESS.json — NO_EGRESS_OBSERVED (synthetic)');

  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  console.log(`generate-samples — ${written} samples written to ${OUT_DIR}`);
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
