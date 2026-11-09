'use strict';
/**
 * P015-T010 `npm run test:report-schema`.
 *
 * Verifies the ReportSerializer (02_orchestrator/src/reports/) against the
 * frozen replay-report schema and the §7 display mapping:
 *   1. For each of the 8 frozen golden reports (T003) + 1 synthetic
 *      NO_EGRESS_OBSERVED report (built by the T009 evaluator from the
 *      minimal E-input encoding — no frozen golden covers that result):
 *      toJson round-trips exactly; the JSON validates against the frozen
 *      replay-report schema (Ajv 2020 strict, T002 loadSchemas);
 *      toMarkdown contains the result, runId, consent states, update
 *      event, findings, limitations and the network-events table.
 *   2. Honesty wording: PASS_SCENARIO markdown says "仅限本次测试场景";
 *      NO_EGRESS_OBSERVED says "不是安全证明"; INCOMPLETE lists findings;
 *      no markdown contains a fabricated safety score ("安全分数"/"score").
 *   3. displayStatus mapping for all six results (RESULT_CLASSIFICATION.md §7):
 *      OPT_OUT_RESET + CANARY_EGRESS merge to FAIL; NO_EGRESS_OBSERVED is
 *      never shown as pass/safe; INCOMPLETE is never shown as pass/fail.
 *   4. Negative cases: shape-invalid reports are rejected by toJson /
 *      toMarkdown / parseReportText (missing field, wrong enum, https
 *      event with visible payload, containsCanary='unknown' with visible
 *      payload, PASS_SCENARIO with consentAfter OPTED_IN, INCOMPLETE with
 *      empty findings).
 *
 * Writes a JSON summary to 07_evidence/t010/ (override with
 * --out-dir <dir>). Exit 0 iff every check passes, else 1.
 * Exit codes are real (no pipe masking).
 */
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');
const { loadSchemas } = require('../contracts/load-schemas.cjs');
const { evaluate } = require('../evaluator/deterministic-evaluator.cjs');
const { evidenceFromInputs } = require('../../../05_tests/oracle/evidence-builder.cjs');

const ROOT = path.join(__dirname, '..', '..', '..');
const FIXTURE_IDS = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09'];

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { outDir: path.join(ROOT, '07_evidence', 't010') };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out-dir' && args[i + 1]) out.outDir = args[++i];
  }
  return out;
}

function readGolden(fixtureId) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, '04_fixtures', fixtureId, 'expected.json'), 'utf8')).report;
}

function buildSyntheticNoEgress() {
  // No frozen golden covers NO_EGRESS_OBSERVED (E8=false, no egress).
  // Build it through the T009 evaluator from the minimal E-input encoding
  // (same encoding as T002's buildReport / T009 evidenceFromInputs).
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
  return report;
}

async function main() {
  const { outDir } = parseArgs();
  const { displayStatus, toJson, toMarkdown, parseReportText, summarizeReport } =
    await import('./report-serializer.mjs');
  const validate = loadSchemas().validators['replay-report.schema.json'];

  let passed = 0;
  let failed = 0;
  const failures = [];
  function check(ok, label, detail) {
    if (ok) {
      passed += 1;
    } else {
      failed += 1;
      failures.push(`${label}${detail ? ` (${detail})` : ''}`);
      console.log(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
    }
  }

  const reports = [];
  for (const id of FIXTURE_IDS) reports.push({ id, report: readGolden(id) });
  reports.push({ id: 'SYN-NO-EGRESS', report: buildSyntheticNoEgress() });

  for (const { id, report } of reports) {
    // 1. JSON round-trip is exact.
    const json = toJson(report);
    let parsed;
    try {
      parsed = JSON.parse(json);
      assert.deepStrictEqual(parsed, report);
      check(true, `${id} toJson round-trips exactly`);
    } catch (err) {
      check(false, `${id} toJson round-trips exactly`, err.message);
      continue;
    }
    // 1b. Output validates against the frozen schema (Ajv 2020 strict).
    const ok = validate(parsed);
    check(ok, `${id} JSON validates against frozen replay-report schema`, ok ? '' : JSON.stringify(validate.errors));
    // 1c. Markdown contains the evidence traceability fields.
    const md = toMarkdown(report);
    check(md.includes(report.result), `${id} markdown contains result ${report.result}`);
    check(md.includes(report.runId), `${id} markdown contains runId`);
    check(md.includes(report.extensionId), `${id} markdown contains extensionId`);
    check(md.includes(`更新前：${report.consentBefore}`), `${id} markdown contains consentBefore`);
    check(md.includes(`更新后：${report.consentAfter}`), `${id} markdown contains consentAfter`);
    for (const f of report.findings) check(md.includes(f.slice(0, 40)), `${id} markdown contains finding text`);
    for (const f of report.limitations) check(md.includes(f.slice(0, 40)), `${id} markdown contains limitation text`);
    for (const ev of report.networkEvents) {
      check(md.includes(ev.host), `${id} markdown lists network host ${ev.host}`);
    }
    check(md.includes('网络隔离已验证'), `${id} markdown lists network isolation flag`);
    check(md.includes('模拟页面触发已验证'), `${id} markdown lists mock-page trigger flag`);
    check(md.includes('canary 正向控制通过'), `${id} markdown lists canary positive-control flag`);
    // 2. Honesty wording per result.
    if (report.result === 'PASS_SCENARIO') {
      check(md.includes('仅限本次测试场景'), `${id} PASS markdown states scope limit`);
    }
    if (report.result === 'NO_EGRESS_OBSERVED') {
      check(md.includes('不是安全证明'), `${id} NO_EGRESS markdown states not-proof-of-safety`);
      check(!/通过/.test(md.split('## 结果')[1].split('\n')[0]), `${id} NO_EGRESS heading is not shown as pass`);
    }
    if (report.result === 'INCOMPLETE') {
      check(md.includes('未完成'), `${id} INCOMPLETE markdown shows 未完成`);
      check(md.includes('缺失的证据') || md.includes('证据缺失'), `${id} INCOMPLETE markdown points at missing evidence`);
    }
    if (report.result === 'CANARY_EGRESS' || report.result === 'OPT_OUT_RESET') {
      check(md.includes('失败 FAIL'), `${id} ${report.result} markdown shows 失败 FAIL`);
    }
    check(!md.includes('安全分数') && !/score/i.test(md), `${id} markdown contains no fabricated safety score`);
    // 1d. Summary counts agree with the report.
    const s = summarizeReport(report);
    check(s.totalEvents === report.networkEvents.length, `${id} summary totalEvents matches`);
    check(s.canaryEvents === report.networkEvents.filter((e) => e.containsCanary === true).length, `${id} summary canaryEvents matches`);
    check(s.sinkEvents === report.networkEvents.filter((e) => e.redirectedToLocalSink === true).length, `${id} summary sinkEvents matches`);
  }

  // 3. displayStatus mapping for all six results (§7).
  const expected = {
    PASS_SCENARIO: { label: '通过', tone: 'pass' },
    OPT_OUT_RESET: { label: '失败 FAIL', tone: 'fail' },
    CANARY_EGRESS: { label: '失败 FAIL', tone: 'fail' },
    OUTBOUND_WHILE_OPTED_OUT: { label: '需人工审查', tone: 'review' },
    NO_EGRESS_OBSERVED: { label: '未观察到外发', tone: 'neutral' },
    INCOMPLETE: { label: '未完成', tone: 'neutral' },
  };
  for (const [result, exp] of Object.entries(expected)) {
    const got = displayStatus(result);
    check(got.label === exp.label && got.tone === exp.tone, `displayStatus(${result}) = ${exp.label}/${exp.tone}`);
  }
  check(displayStatus('NO_EGRESS_OBSERVED').label !== '通过', 'NO_EGRESS_OBSERVED is never labelled pass');
  check(!displayStatus('INCOMPLETE').label.includes('通过') && !displayStatus('INCOMPLETE').label.includes('失败'), 'INCOMPLETE is never labelled pass or fail');
  let threw = false;
  try {
    displayStatus('NOT_A_RESULT');
  } catch (err) {
    threw = true;
  }
  check(threw, 'displayStatus throws on unknown result');

  // 4. Negative cases: shape-invalid reports are rejected.
  const base = readGolden('F01');
  function expectThrow(label, mutate) {
    const bad = JSON.parse(JSON.stringify(base));
    mutate(bad);
    let t1 = false;
    let t2 = false;
    try {
      toJson(bad);
    } catch (err) {
      t1 = true;
    }
    try {
      toMarkdown(bad);
    } catch (err) {
      t2 = true;
    }
    check(t1 && t2, label);
  }
  expectThrow('reject: missing findings field', (r) => { delete r.findings; });
  expectThrow('reject: unknown result enum', (r) => { r.result = 'SAFE'; });
  expectThrow('reject: PASS_SCENARIO with consentAfter OPTED_IN', (r) => { r.consentAfter = 'OPTED_IN'; });
  expectThrow('reject: INCOMPLETE with empty findings', (r) => { r.result = 'INCOMPLETE'; r.findings = []; });
  expectThrow('reject: https event with visible payload (never decrypt)', (r) => {
    r.networkEvents = [{ eventId: 'ev-x', phase: 'V2', scheme: 'https', host: 'example.test', method: 'GET', containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible', redirectedToLocalSink: true, timestamp: '2026-11-07T05:00:00.000Z' }];
    r.result = 'OUTBOUND_WHILE_OPTED_OUT';
  });
  expectThrow("reject: containsCanary='unknown' with visible payload", (r) => {
    r.networkEvents = [{ eventId: 'ev-x', phase: 'V2', scheme: 'http', host: 'example.test', method: 'GET', containsCanary: 'unknown', canaryEncoding: 'unknown', payloadVisibility: 'visible', redirectedToLocalSink: true, timestamp: '2026-11-07T05:00:00.000Z' }];
    r.result = 'OUTBOUND_WHILE_OPTED_OUT';
  });
  expectThrow('reject: malformed extensionId', (r) => { r.extensionId = 'not-an-id'; });
  let p1 = false;
  try {
    parseReportText('this is not json');
  } catch (err) {
    p1 = true;
  }
  check(p1, 'parseReportText rejects non-JSON text');
  let p2 = false;
  try {
    parseReportText('{}');
  } catch (err) {
    p2 = true;
  }
  check(p2, 'parseReportText rejects empty object');
  const roundTripped = parseReportText(toJson(base));
  check(roundTripped.runId === base.runId && roundTripped.result === base.result, 'parseReportText accepts a valid report');

  console.log(`\ntest:report-schema — ${passed} passed, ${failed} failed`);
  if (failed > 0) console.log(`failures: ${failures.join(' | ')}`);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'report-schema-summary.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), passed, failed, failures }, null, 2)}\n`,
  );
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
