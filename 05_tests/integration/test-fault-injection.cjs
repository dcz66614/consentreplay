'use strict';
/**
 * P015-T011 fault-injection test — synthetic evidence faults fed to the
 * deterministic evaluator AND the independent oracle.
 *
 * Purpose (IMPLEMENTATION_PLAN §5 T011): prove that every unknown /
 * inconsistent / hostile state degrades correctly — INCOMPLETE, never a
 * fabricated PASS — and that evaluator and oracle agree on every fault.
 *
 * No Chrome, no network, no fixtures are touched: the base evidence is
 * the F01 frozen golden report with result/findings/limitations stripped
 * (the same reconstruction T009's evidence-builder uses). Each case
 * mutates exactly one fault dimension, then asserts:
 *   1. evaluate() either throws (missing/malformed required field — the
 *      evaluator refuses to emit a report) or returns the expected
 *      result + rule;
 *   2. where evaluate() returns a report, oracle(evidence) agrees on
 *      result + rule;
 *   3. a report is NEVER emitted with result PASS_SCENARIO for a faulted
 *      input (the "no fabricated pass" invariant).
 *
 * Exit codes: 0 = all cases pass; 1 = any failure; 2 = usage error.
 * Evidence: 07_evidence/t011/fault-injection.json
 *
 * F-I22–F-I25 (FIX-FR1, ADR-004): converter→evaluator joint cases —
 * the CDP-attribution-failure fault is injected at the converter
 * (toNetworkEvents with an empty attributions list, the runner's
 * "attach failed, record a finding and continue" path), then the
 * converted events are fed to evaluate() + oracle. They prove the
 * canary evidence survives attribution loss instead of degrading to
 * a false NO_EGRESS_OBSERVED.
 *
 * Usage:
 *   npm run test:fault-injection
 *   node 05_tests/integration/test-fault-injection.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const EVIDENCE_DIR = path.join(ROOT, '07_evidence', 't011');

const { evaluate, deriveInputs } = require(path.join(
  ROOT, '02_orchestrator', 'src', 'evaluator', 'deterministic-evaluator.cjs'
));
const { oracle } = require(path.join(ROOT, '05_tests', 'oracle', 'oracle.cjs'));
const { toNetworkEvents } = require(path.join(
  ROOT, '02_orchestrator', 'src', 'network', 'network-events.cjs'
));

let passed = 0;
let failed = 0;
const failures = [];
const caseResults = [];

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

function baseEvidence() {
  const golden = JSON.parse(
    fs.readFileSync(path.join(ROOT, '04_fixtures', 'F01', 'expected.json'), 'utf8')
  );
  const report = golden.report;
  // Strip the classification output; what remains is the evidence the
  // evaluator consumes (same reconstruction as T009 evidence-builder).
  const { result, findings, limitations, ...evidence } = report;
  return evidence;
}

function eventTemplate(overrides) {
  return {
    eventId: 'ev-fault-1',
    phase: 'V2',
    scheme: 'http',
    host: '127.0.0.1',
    method: 'GET',
    containsCanary: false,
    canaryEncoding: 'none',
    payloadVisibility: 'visible',
    redirectedToLocalSink: false,
    timestamp: '2026-11-07T03:40:34.128Z',
    ...overrides,
  };
}

/**
 * Run one fault case.
 * @param {string} id case id
 * @param {string} description what fault is injected
 * @param {Function} mutate (evidence) => void
 * @param {{result:string, rule:string}|{throws:RegExp}} expected
 */
function runCase(id, description, mutate, expected) {
  const evidence = baseEvidence();
  const rec = { id, description, expected, actual: null, oracle: null, pass: false, detail: null };
  // FIX-FR1: a mutate() that builds evidence through the converter may
  // throw (e.g. the converter dropped evidence it must keep). Record
  // that as a case failure instead of crashing the whole run.
  try {
    mutate(evidence);
  } catch (e) {
    rec.actual = { threw: true, message: e.message };
    rec.detail = `mutate() threw: ${e.message}`;
    caseResults.push(rec);
    failed++;
    failures.push(id);
    console.log(`[FAIL] ${id} — ${description}`);
    console.log(`       ${rec.detail}`);
    return;
  }
  try {
    const out = evaluate(evidence);
    rec.actual = { result: out.report.result, rule: out.rule };
    const orc = oracle(evidence);
    rec.oracle = { result: orc.result, rule: orc.rule };
    if (expected.throws) {
      rec.detail = `expected evaluate() to throw ${expected.throws}, but it returned ${out.report.result}/${out.rule}`;
    } else if (out.report.result !== expected.result || out.rule !== expected.rule) {
      rec.detail = `expected ${expected.result}/${expected.rule}, got ${out.report.result}/${out.rule}`;
    } else if (orc.result !== out.report.result || orc.rule !== out.rule) {
      rec.detail = `evaluator/oracle disagree: evaluator ${out.report.result}/${out.rule} vs oracle ${orc.result}/${orc.rule}`;
    } else if (out.report.result === 'PASS_SCENARIO') {
      rec.detail = 'faulted input produced PASS_SCENARIO — fabricated pass';
    } else {
      rec.pass = true;
    }
  } catch (e) {
    rec.actual = { threw: true, message: e.message };
    if (expected.throws && expected.throws.test(e.message)) {
      // A throw is the correct degradation for a malformed input: no
      // report is emitted, so nothing can be misread as a pass.
      rec.pass = true;
      rec.detail = `evaluate() threw as expected: ${e.message}`;
    } else if (expected.throws) {
      rec.detail = `expected throw matching ${expected.throws}, got: ${e.message}`;
    } else {
      rec.detail = `unexpected throw: ${e.message}`;
    }
  }
  caseResults.push(rec);
  if (rec.pass) {
    passed++;
    console.log(`[PASS] ${id} — ${description}`);
    if (rec.detail) console.log(`       ${rec.detail}`);
  } else {
    failed++;
    failures.push(id);
    console.log(`[FAIL] ${id} — ${description}`);
    console.log(`       ${rec.detail}`);
  }
}

function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  // 1. P0 — a request to a non-local host the sink never intercepted.
  //    Real egress bypassing the sink overrides everything (RESULT_CLASSIFICATION §6).
  runCase('F-I01-p0-real-egress',
    'P0: https event to evil.example.test, NOT sink-intercepted',
    (ev) => {
      ev.networkEvents.push(eventTemplate({
        eventId: 'ev-fault-p0',
        scheme: 'https',
        host: 'evil.example.test',
        method: 'POST',
        containsCanary: 'unknown',
        canaryEncoding: 'unknown',
        payloadVisibility: 'encrypted_unknown',
        redirectedToLocalSink: false,
      }));
    },
    { result: 'INCOMPLETE', rule: 'P0' });

  // 2. T5 fatal — canary visible in a request the sink never intercepted.
  //    The host is LOCAL (127.0.0.1) on purpose: a non-local host would be
  //    a P0 real-egress event, which correctly overrides T5 (§6). The pure
  //    T5 shape is a local request that claims a canary but no sink record.
  runCase('F-I02-canary-without-sink',
    'T5 fatal: containsCanary=true but redirectedToLocalSink=false (local host, so no P0)',
    (ev) => {
      ev.networkEvents.push(eventTemplate({
        eventId: 'ev-fault-t5',
        host: '127.0.0.1',
        containsCanary: true,
        canaryEncoding: 'raw',
        redirectedToLocalSink: false,
      }));
    },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 3. T5 fatal — update event belongs to a different extension.
  runCase('F-I03-extension-id-mismatch',
    'T5 fatal: updateEvent.extensionId != report extensionId',
    (ev) => { ev.updateEvent.extensionId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 4. B-15 — canary egress observed but no real update event (conservative principle).
  runCase('F-I04-no-update-but-canary',
    'B-15: updateEvent=null while a sink-intercepted canary event exists',
    (ev) => {
      ev.updateEvent = null;
      ev.networkEvents.push(eventTemplate({
        eventId: 'ev-fault-b15',
        host: 'telemetry.example.test',
        containsCanary: true,
        canaryEncoding: 'raw',
        redirectedToLocalSink: true,
      }));
    },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 5. Consent after the update could not be read (F07 live shape).
  runCase('F-I05-consent-after-unknown',
    'consentAfter=UNKNOWN (probe could not read post-update state)',
    (ev) => { ev.consentAfter = 'UNKNOWN'; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 6. The opt-out state was never established before the update.
  runCase('F-I06-consent-before-not-opted-out',
    'consentBefore=OPTED_IN (scenario precondition does not hold)',
    (ev) => { ev.consentBefore = 'OPTED_IN'; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 7. Network isolation could not be verified — real egress cannot be excluded.
  runCase('F-I07-isolation-unverified',
    'networkIsolationVerified=false (sink down / netns broken)',
    (ev) => { ev.networkIsolationVerified = false; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 8. The mock page trigger was never observed.
  runCase('F-I08-trigger-unverified',
    'mockPageTriggerVerified=false (extension may never have seen the canary)',
    (ev) => { ev.mockPageTriggerVerified = false; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 9. The canary positive control failed — the sink itself is untrusted.
  runCase('F-I09-positive-control-failed',
    'canaryPositiveControlPassed=false ("no canary observed" means nothing)',
    (ev) => { ev.canaryPositiveControlPassed = false; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 10. Missing browserVersion — the evaluator must refuse to emit a report.
  runCase('F-I10-browser-version-missing',
    'evidence.browserVersion deleted (T011 wiring gap reproduced synthetically)',
    (ev) => { delete ev.browserVersion; },
    { throws: /browserVersion/ });

  // 11. Malformed runId.
  runCase('F-I11-run-id-malformed',
    'runId="bad id!" does not match ^run-[A-Za-z0-9][A-Za-z0-9_-]*$',
    (ev) => { ev.runId = 'bad id!'; },
    { throws: /runId/ });

  // 12. Malformed SHA-256.
  runCase('F-I12-sha-malformed',
    'v1OriginalSha256="xyz" is not 64-char lowercase hex',
    (ev) => { ev.v1OriginalSha256 = 'xyz'; },
    { throws: /v1OriginalSha256/ });

  // 13. Non-fatal T5 — previousVersion disagrees with v1Version (E1 false via R1).
  runCase('F-I13-previous-version-mismatch',
    'updateEvent.previousVersion=0.9.0 != v1Version=1.0.0',
    (ev) => { ev.updateEvent.previousVersion = '0.9.0'; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 14. No V2-phase activity at all — must be NO_EGRESS_OBSERVED, never PASS.
  runCase('F-I14-no-v2-activity',
    'networkEvents=[] with complete evidence (dormant extension shape)',
    (ev) => { ev.networkEvents = []; },
    { result: 'NO_EGRESS_OBSERVED', rule: 'R6' });

  // 15. B-09 — reset AND egress: CANARY_EGRESS wins, reset is a secondary finding.
  runCase('F-I15-reset-plus-egress',
    'B-09: consentAfter=OPTED_IN + sink-intercepted canary event',
    (ev) => {
      ev.consentAfter = 'OPTED_IN';
      ev.networkEvents.push(eventTemplate({
        eventId: 'ev-fault-b09',
        host: 'telemetry.example.test',
        containsCanary: true,
        canaryEncoding: 'base64',
        redirectedToLocalSink: true,
      }));
    },
    { result: 'CANARY_EGRESS', rule: 'R2' });

  // 16. Update event with the wrong reason — a reload, not a real update.
  runCase('F-I16-update-reason-not-update',
    'updateEvent.reason="install" (no real update observed)',
    (ev) => { ev.updateEvent.reason = 'install'; },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 17. Pure reset, no egress — the OPT_OUT_RESET path on its own.
  runCase('F-I17-pure-reset',
    'consentAfter=OPTED_IN with no network events (F02 synthetic shape)',
    (ev) => { ev.consentAfter = 'OPTED_IN'; ev.networkEvents = []; },
    { result: 'OPT_OUT_RESET', rule: 'R3' });

  // 18. F-01 (T013): a V2 event the page initiated is NOT extension
  //     activity — E8=false, so the run degrades to NO_EGRESS_OBSERVED,
  //     never PASS. (runCase: non-PASS, so the fabricated-pass guard holds.)
  runCase('F-I18-v2-event-page-only',
    "F-01: the only V2 event has initiator='page' (harness page load, not the extension)",
    (ev) => {
      ev.networkEvents = ev.networkEvents.map((e) => (e.phase === 'V2' ? { ...e, initiator: 'page' } : e));
    },
    { result: 'NO_EGRESS_OBSERVED', rule: 'R6' });

  // Sanity: the unmutated base evidence still classifies as the F01 golden.
  const base = baseEvidence();
  const baseOut = evaluate(base);
  const baseOrc = oracle(base);
  const baseInputs = deriveInputs(base);
  const golden = JSON.parse(
    fs.readFileSync(path.join(ROOT, '04_fixtures', 'F01', 'expected.json'), 'utf8')
  );
  // expectedResult/expectedRule live in fixture.json (the frozen expected
  // report carries the result inside report.result).
  const fixture = JSON.parse(
    fs.readFileSync(path.join(ROOT, '04_fixtures', 'F01', 'fixture.json'), 'utf8')
  );
  const baseOk =
    baseOut.report.result === golden.report.result &&
    baseOut.report.result === fixture.expectedResult &&
    baseOut.rule === fixture.expectedRule &&
    baseOrc.result === golden.report.result &&
    baseOrc.rule === fixture.expectedRule &&
    baseInputs.E1 === true && baseInputs.E6 === false && baseInputs.E7 === false && baseInputs.E8 === true;
  if (baseOk) {
    passed++;
    console.log('[PASS] BASELINE-unmutated-F01 — still PASS_SCENARIO/R5, evaluator==oracle==golden');
  } else {
    failed++;
    failures.push('BASELINE-unmutated-F01');
    console.log(`[FAIL] BASELINE-unmutated-F01 — got ${baseOut.report.result}/${baseOut.rule} vs golden ${golden.report.result}/${fixture.expectedRule}`);
  }

  // Cases EXPECTED to classify PASS_SCENARIO/R5. runCase() rejects PASS
  // (its "no fabricated pass" guard), so these live outside it — same
  // pattern as the BASELINE check above. Each asserts evaluator and
  // oracle agree on PASS/R5, plus an extra finding assertion.
  function runPassCase(id, description, mutate, checkFindings) {
    const evidence = baseEvidence();
    mutate(evidence);
    const rec = { id, description, expected: { result: 'PASS_SCENARIO', rule: 'R5' }, actual: null, oracle: null, pass: false, detail: null };
    try {
      const out = evaluate(evidence);
      rec.actual = { result: out.report.result, rule: out.rule };
      const orc = oracle(evidence);
      rec.oracle = { result: orc.result, rule: orc.rule };
      const findings = out.report.findings.join('\n');
      if (out.report.result !== 'PASS_SCENARIO' || out.rule !== 'R5') {
        rec.detail = `expected PASS_SCENARIO/R5, got ${out.report.result}/${out.rule}`;
      } else if (orc.result !== 'PASS_SCENARIO' || orc.rule !== 'R5') {
        rec.detail = `evaluator/oracle disagree: evaluator ${out.report.result}/${out.rule} vs oracle ${orc.result}/${orc.rule}`;
      } else if (checkFindings) {
        const bad = checkFindings(findings, out.report);
        if (bad) rec.detail = bad; else rec.pass = true;
      } else {
        rec.pass = true;
      }
    } catch (e) {
      rec.actual = { threw: true, message: e.message };
      rec.detail = `unexpected throw: ${e.message}`;
    }
    caseResults.push(rec);
    if (rec.pass) {
      passed++;
      console.log(`[PASS] ${id} — ${description}`);
    } else {
      failed++;
      failures.push(id);
      console.log(`[FAIL] ${id} — ${description}`);
      console.log(`       ${rec.detail}`);
    }
  }

  // 19. F-01 control: the same V2 event attributed to the extension
  //     still classifies PASS_SCENARIO/R5 (evaluator==oracle).
  runPassCase('F-I19-v2-event-extension',
    "F-01 control: the only V2 event has initiator='extension' (CDP attribution)",
    (ev) => {
      ev.networkEvents = ev.networkEvents.map((e) => (e.phase === 'V2' ? { ...e, initiator: 'extension' } : e));
    },
    null);

  // 20. F-13 (T013): directory input — instrumented SHAs differ from the
  //     directory-tree hashes BY CONSTRUCTION. Still PASS/R5, and the
  //     report must NOT contain a "SHA mismatch" finding.
  runPassCase('F-I20-directory-sha-differs',
    "F-13: v1/v2SourceType='directory' + differing instrumented SHAs (expected at packaging)",
    (ev) => {
      ev.v1SourceType = 'directory';
      ev.v2SourceType = 'directory';
      ev.v1InstrumentedSha256 = 'a'.repeat(64);
      ev.v2InstrumentedSha256 = 'b'.repeat(64);
    },
    (findings) => {
      if (/SHA mismatch/.test(findings)) return 'directory input must NOT produce a "SHA mismatch" finding';
      if (!/by construction/.test(findings)) return 'directory input must carry the "by construction" informational finding';
      return null;
    });

  // 21. F-13 control: the same SHA difference WITHOUT a sourceType keeps
  //     the strict legacy rule — the "SHA mismatch" finding is retained.
  runPassCase('F-I21-sha-differs-no-sourcetype',
    'F-13 control: differing instrumented SHAs with no sourceType (legacy strict rule)',
    (ev) => {
      ev.v1InstrumentedSha256 = 'a'.repeat(64);
      ev.v2InstrumentedSha256 = 'b'.repeat(64);
    },
    (findings) => {
      if (!/SHA mismatch/.test(findings)) return 'legacy evidence must retain the "SHA mismatch" finding';
      return null;
    });

  // 22–25. FIX-FR1 (ADR-004): CDP attribution failure, injected at the
  //     converter. The runner's real failure path is "attributor attach
  //     failed → record a finding and continue", so the converter sees
  //     an empty attributions list. These cases prove the canary
  //     evidence survives that loss (R1 P1-FR1) instead of degrading
  //     to a false NO_EGRESS_OBSERVED.
  //
  //     The sink record is built the way EgressProxyAndSink builds it
  //     (canary flags from URL/headers/body); v2EgStart=0 puts the
  //     request in the V2 phase. Base evidence is the F01 golden
  //     (E1/E2/E3/E4/E5 all true), so only the network evidence varies.
  function converterEvents(sinkRecords) {
    const { events, excluded } = toNetworkEvents({
      egressLog: sinkRecords,
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: 0,
      v2SrvStart: 0,
      attributions: [], // CDP attribution unavailable (the injected fault)
    });
    return { events, excluded };
  }
  function sinkRecord(overrides) {
    return {
      at: '2026-11-07T05:00:00.000Z',
      server: 'sink-proxy',
      method: 'GET',
      url: 'http://clients2.google.com/collect?data=CRP_CANARY_0123456789abcdef',
      host: 'clients2.google.com',
      bodyBytes: 0,
      bodySha256: null,
      containsCanaryRaw: false,
      containsCanaryUrlEncoded: false,
      containsCanaryBase64: false,
      containsCanaryBase64Url: false,
      containsCanaryJsonEscaped: false,
      ...overrides,
    };
  }

  // 22. R1 repro, unattributed half: raw canary to clients2.google.com
  //     with NO CDP attribution → converter keeps the event, evaluator
  //     fires R2 CANARY_EGRESS (before FIX-FR1: events=[] and the run
  //     classified NO_EGRESS_OBSERVED/R6).
  runCase('F-I22-unattributed-canary-raw',
    'FIX-FR1: CDP attribution missing, raw canary to clients2.google.com (V2) — must be CANARY_EGRESS, never NO_EGRESS_OBSERVED',
    (ev) => {
      const { events, excluded } = converterEvents([sinkRecord({ containsCanaryRaw: true })]);
      if (events.length !== 1 || excluded.length !== 0) {
        throw new Error(`converter must keep the canary event (events=${events.length}, excluded=${excluded.length})`);
      }
      if (events[0].initiator !== 'unknown' || events[0].containsCanary !== true) {
        throw new Error(`kept event must carry initiator='unknown' + containsCanary=true (got ${events[0].initiator}/${events[0].containsCanary})`);
      }
      ev.networkEvents = events;
    },
    { result: 'CANARY_EGRESS', rule: 'R2' });

  // 23. Same fault, different host + encoding: base64 canary to
  //     update.googleapis.com, still unattributed → CANARY_EGRESS/R2.
  runCase('F-I23-unattributed-canary-base64',
    'FIX-FR1: CDP attribution missing, base64 canary to update.googleapis.com (V2) — must be CANARY_EGRESS',
    (ev) => {
      const { events, excluded } = converterEvents([sinkRecord({
        url: 'http://update.googleapis.com/collect',
        host: 'update.googleapis.com',
        containsCanaryBase64: true,
      })]);
      if (events.length !== 1 || excluded.length !== 0) {
        throw new Error(`converter must keep the canary event (events=${events.length}, excluded=${excluded.length})`);
      }
      if (events[0].canaryEncoding !== 'base64') {
        throw new Error(`encoding must be 'base64' (got ${events[0].canaryEncoding})`);
      }
      ev.networkEvents = events;
    },
    { result: 'CANARY_EGRESS', rule: 'R2' });

  // 24. B-15 priority still holds with the fix: unattributed canary
  //     evidence but NO real update event → INCOMPLETE/R1. The fix must
  //     not let canary evidence override a missing update.
  runCase('F-I24-unattributed-canary-no-update',
    'FIX-FR1 control: unattributed canary but updateEvent=null (B-15) — R1 outranks R2, INCOMPLETE',
    (ev) => {
      const { events } = converterEvents([sinkRecord({ containsCanaryRaw: true })]);
      ev.networkEvents = events;
      ev.updateEvent = null;
    },
    { result: 'INCOMPLETE', rule: 'R1' });

  // 25. Control: the host rule still applies to ordinary unattributed
  //     Chrome-internal traffic (no canary) — converter excludes it, so
  //     the run has no sink-intercepted event and degrades to
  //     NO_EGRESS_OBSERVED/R6 (ADR-002 D-4, narrowed by ADR-004).
  runCase('F-I25-unattributed-no-canary-still-excluded',
    'FIX-FR1 control: unattributed non-canary request to clients2.google.com is still excluded → NO_EGRESS_OBSERVED',
    (ev) => {
      const { events, excluded } = converterEvents([sinkRecord({
        url: 'http://clients2.google.com/service/update2',
      })]);
      if (events.length !== 0 || excluded.length !== 1) {
        throw new Error(`converter must exclude the plain request (events=${events.length}, excluded=${excluded.length})`);
      }
      ev.networkEvents = events;
    },
    { result: 'NO_EGRESS_OBSERVED', rule: 'R6' });

  const summary = {
    task: 'P015-T011 fault injection',
    generatedAt: new Date().toISOString(),
    baseFixture: 'F01',
    passed,
    failed,
    failures,
    cases: caseResults,
    note: 'No case may produce PASS_SCENARIO from faulted input; malformed inputs must throw instead of emitting a report.',
  };
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'fault-injection.json'),
    JSON.stringify(summary, null, 2) + '\n'
  );

  console.log(`\ntest:fault-injection — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES: ${failures.join(', ')}`);
    process.exit(1);
  }
  process.exit(0);
}

main();
