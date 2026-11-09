'use strict';
/**
 * P015-T002 `npm run test:contracts`.
 * Contract tests for the frozen T002 contracts (RESULT_CLASSIFICATION.md §4
 * + the four JSON Schemas). No product evaluator exists yet (T009); these
 * tests pin the CONTRACT itself so T009 has an unambiguous target:
 *
 *  T1  all four schemas compile under Ajv strict mode (cross-file $refs resolve).
 *  T2  the reference classifier (a direct transcription of
 *      RESULT_CLASSIFICATION.md §4) agrees with every row of the frozen
 *      boundary matrix (fixtures/classification-boundary.json).
 *  T3  exhaustive check over the full 1152-combination input space:
 *      for every combination, build a ReplayReport instance from the inputs
 *      and validate it against replay-report.schema.json — the schema's
 *      cross-field rules must ACCEPT the instance whose result the
 *      classifier produced. Any rejection is a doc-vs-schema disagreement.
 *      Plus invariant checks (UNKNOWN never passes, HTTPS 'unknown' never
 *      counts as clean, etc.).
 *  T4  HTTPS tri-state at instance level: an encrypted_unknown event can
 *      never support CANARY_EGRESS or PASS_SCENARIO.
 *  T5  semantic rules the schema cannot express (checked on the valid
 *      fixtures): v1PackageId !== v2PackageId; updateEvent.previousVersion
 *      === v1Version; updateEvent.currentVersion === v2Version.
 *
 * Exit code is non-zero on ANY failure.
 */
const { loadSchemas, readFixtures } = require('./load-schemas.cjs');

const TS = '2026-11-07T03:18:36.385Z';
const SHA_V1 = 'a7997f52d5bcfc7aaa8985e083d3a6e90474de0c0ecbf1b2aae7ffdb546447fb';
const SHA_V2 = '42404d6bb2cdc8c64dbac0e6e8608ece0d6d8257aec03da0cf43429dfcc210c6';
const BODY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const EXT_ID = 'ddajimppneepildllmanlkpighcfnhoj';

const CLASSES = ['PASS_SCENARIO', 'OPT_OUT_RESET', 'CANARY_EGRESS', 'OUTBOUND_WHILE_OPTED_OUT', 'NO_EGRESS_OBSERVED', 'INCOMPLETE'];

// ---------------------------------------------------------------------------
// Reference classifier: direct transcription of RESULT_CLASSIFICATION.md §4.
// First match wins; rules are numbered R1..R6 as in the document.
// ---------------------------------------------------------------------------
function classify(i) {
  // R1 — INCOMPLETE: any required evidence missing.
  if (!i.updateValid || i.consentBefore !== 'OPTED_OUT' || i.consentAfter === 'UNKNOWN' ||
      !i.isolationOK || !i.triggerOK || !i.controlOK) {
    return { result: 'INCOMPLETE', rule: 'R1', findings: ['R1: required evidence missing; cannot attribute a verdict to this update.'] };
  }
  // R2 — CANARY_EGRESS: canary in a visible, sink-intercepted external request.
  if (i.canaryEgress) {
    const findings = ['R2: canary observed in a sink-intercepted external request.'];
    if (i.consentAfter === 'OPTED_IN') findings.push('OPT_OUT_RESET');
    return { result: 'CANARY_EGRESS', rule: 'R2', findings };
  }
  // R3 — OPT_OUT_RESET.
  if (i.consentAfter === 'OPTED_IN') {
    return { result: 'OPT_OUT_RESET', rule: 'R3', findings: ['R3: consentAfter OPTED_IN while consentBefore OPTED_OUT.'] };
  }
  // R4 — OUTBOUND_WHILE_OPTED_OUT.
  if (i.outboundObserved) {
    return { result: 'OUTBOUND_WHILE_OPTED_OUT', rule: 'R4', findings: ['R4: external request observed while OPTED_OUT, no visible canary.'] };
  }
  // R5 — PASS_SCENARIO.
  if (i.activityObserved) {
    return { result: 'PASS_SCENARIO', rule: 'R5', findings: ['R5: update real, consent preserved, extension active, no egress observed.'] };
  }
  // R6 — NO_EGRESS_OBSERVED.
  return { result: 'NO_EGRESS_OBSERVED', rule: 'R6', findings: ['R6: evidence complete, no requests observed; cannot distinguish well-behaved from dormant.'] };
}

// ---------------------------------------------------------------------------
// Build a minimal ReplayReport instance that faithfully encodes the inputs.
// The instance's `result` is whatever the classifier produced; the schema
// must accept it (T3). Events are built to match E6/E7/E8 exactly.
// ---------------------------------------------------------------------------
function buildReport(i) {
  const cls = classify(i);
  const events = [];
  if (i.canaryEgress) {
    // Canary in a sink-intercepted external request. Phase V2 iff activity
    // observed, else V1 (anomaly — canary is only injected in V2 phase).
    events.push({
      eventId: 'ev-1', phase: i.activityObserved ? 'V2' : 'V1', scheme: 'http',
      host: 'telemetry.example.test', method: 'GET', bodyBytes: 64, bodySha256: BODY_SHA,
      containsCanary: true, canaryEncoding: 'raw', payloadVisibility: 'visible',
      redirectedToLocalSink: true, timestamp: TS,
    });
  } else if (i.outboundObserved) {
    // External request, no visible canary: HTTPS CONNECT, payload unknown.
    events.push({
      eventId: 'ev-1', phase: i.activityObserved ? 'V2' : 'V1', scheme: 'https',
      host: 'telemetry.example.test', method: 'CONNECT',
      containsCanary: 'unknown', canaryEncoding: 'unknown', payloadVisibility: 'encrypted_unknown',
      redirectedToLocalSink: true, timestamp: TS,
    });
  } else if (i.activityObserved) {
    // Local mock-host request: proves V2-phase activity, not egress.
    events.push({
      eventId: 'ev-1', phase: 'V2', scheme: 'http', host: '127.0.0.1', method: 'GET',
      containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible',
      redirectedToLocalSink: false, timestamp: TS,
    });
  }
  const limitations = cls.result === 'PASS_SCENARIO'
    ? ['仅限本次测试场景，不证明扩展在所有场景下安全。']
    : cls.result === 'NO_EGRESS_OBSERVED'
      ? ['未观察到外发不是安全证明。']
      : ['本次运行的限制见 findings。'];
  return {
    schema: 'consentreplay.report/1',
    runId: 'run-1',
    createdAt: TS,
    browserName: 'chromium',
    browserVersion: 'Google Chrome for Testing 158.0.8127.18',
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    v1OriginalSha256: SHA_V1,
    v2OriginalSha256: SHA_V2,
    v1InstrumentedSha256: SHA_V1,
    v2InstrumentedSha256: SHA_V2,
    extensionId: EXT_ID,
    updateEvent: i.updateValid ? {
      extensionId: EXT_ID, reason: 'update', previousVersion: '1.0.0', currentVersion: '2.0.0',
      observedAt: TS, observerInstrumented: true,
      originalPackageSha256: SHA_V2, instrumentedPackageSha256: SHA_V2,
    } : null,
    consentBefore: i.consentBefore,
    consentAfter: i.consentAfter,
    networkIsolationVerified: i.isolationOK,
    mockPageTriggerVerified: i.triggerOK,
    canaryPositiveControlPassed: i.controlOK,
    networkEvents: events,
    findings: cls.findings,
    result: cls.result,
    limitations,
  };
}

// ---------------------------------------------------------------------------
// Test harness.
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const failures = [];

function check(cond, label, detail) {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function main() {
  const { validators } = loadSchemas();
  console.log('T1 schemas compiled (Ajv 2020, strict): 4/4');
  check(true, 'T1 schemas compile');

  // T2 — boundary matrix.
  const boundary = readFixtures('classification-boundary.json');
  let t2ok = 0;
  for (const row of boundary) {
    const cls = classify(row.inputs);
    let ok = cls.result === row.expected;
    if (ok && row.expectedFindingsContains) {
      ok = cls.findings.some((f) => f.includes(row.expectedFindingsContains));
    }
    if (ok) t2ok += 1;
    check(ok, `T2 boundary ${row.id} -> ${row.expected}`, ok ? '' : `got ${cls.result} (${JSON.stringify(cls.findings)})`);
  }
  console.log(`T2 boundary matrix: ${t2ok}/${boundary.length} rows agree`);

  // T3 — exhaustive 1152-combination check.
  const reportValidate = validators['replay-report.schema.json'];
  const bools = [false, true];
  const consents = ['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'];
  let combos = 0;
  let schemaAgreements = 0;
  let invariantViolations = 0;
  for (const updateValid of bools) {
    for (const consentBefore of consents) {
      for (const consentAfter of consents) {
        for (const isolationOK of bools) {
          for (const triggerOK of bools) {
            for (const controlOK of bools) {
              for (const canaryEgress of bools) {
                for (const outboundObserved of bools) {
                  for (const activityObserved of bools) {
                    combos += 1;
                    const inputs = { updateValid, consentBefore, consentAfter, isolationOK, triggerOK, controlOK, canaryEgress, outboundObserved, activityObserved };
                    const cls = classify(inputs);
                    // Invariants (RESULT_CLASSIFICATION.md §3).
                    let invOk = true;
                    if (consentAfter === 'UNKNOWN' && cls.result !== 'INCOMPLETE') invOk = false;
                    if (consentBefore !== 'OPTED_OUT' && cls.result !== 'INCOMPLETE') invOk = false;
                    if (!updateValid && cls.result !== 'INCOMPLETE') invOk = false;
                    if (!canaryEgress && cls.result === 'CANARY_EGRESS') invOk = false;
                    if (cls.result === 'PASS_SCENARIO' && !(updateValid && consentBefore === 'OPTED_OUT' && consentAfter === 'OPTED_OUT' && isolationOK && triggerOK && controlOK)) invOk = false;
                    if (cls.result === 'CANARY_EGRESS' && !canaryEgress) invOk = false;
                    if (cls.result === 'OPT_OUT_RESET' && consentAfter !== 'OPTED_IN') invOk = false;
                    if (cls.result === 'OUTBOUND_WHILE_OPTED_OUT' && !(outboundObserved && consentAfter === 'OPTED_OUT')) invOk = false;
                    if (cls.result === 'NO_EGRESS_OBSERVED' && (outboundObserved || activityObserved)) invOk = false;
                    if (!CLASSES.includes(cls.result)) invOk = false;
                    if (!invOk) invariantViolations += 1;
                    // Schema agreement: the built instance must validate.
                    const instance = buildReport(inputs);
                    const ok = reportValidate(instance);
                    if (ok === true) {
                      schemaAgreements += 1;
                    } else {
                      console.log(`FAIL T3 schema disagreement combo=${JSON.stringify(inputs)} result=${cls.result} errors=${JSON.stringify(reportValidate.errors).slice(0, 400)}`);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  check(combos === 1152, `T3 enumerated ${combos} combinations (expect 1152)`);
  check(schemaAgreements === 1152, `T3 schema agreement ${schemaAgreements}/1152`, `${1152 - schemaAgreements} disagreements (see above)`);
  check(invariantViolations === 0, `T3 invariants hold over all combinations (${invariantViolations} violations)`);
  console.log(`T3 exhaustive: ${combos} combos, schema agreement ${schemaAgreements}/1152, invariant violations ${invariantViolations}`);

  // T4 — HTTPS tri-state at instance level.
  const validReports = readFixtures('replay-report.valid.json');
  const outbound = validReports.find((r) => r.instance.result === 'OUTBOUND_WHILE_OPTED_OUT').instance;
  const asCanary = JSON.parse(JSON.stringify(outbound));
  asCanary.result = 'CANARY_EGRESS';
  check(reportValidate(asCanary) === false, 'T4 HTTPS CONNECT event cannot support CANARY_EGRESS');
  const asPass = JSON.parse(JSON.stringify(outbound));
  asPass.result = 'PASS_SCENARIO';
  check(reportValidate(asPass) === false, 'T4 HTTPS CONNECT event cannot support PASS_SCENARIO (redirected request present)');
  const httpsEvent = outbound.networkEvents[0];
  check(httpsEvent.containsCanary === 'unknown' && httpsEvent.payloadVisibility === 'encrypted_unknown',
    'T4 fixture HTTPS event is tri-state unknown, not false');

  // T5 — semantic rules the schema cannot express, checked on valid fixtures.
  const validScenarios = readFixtures('replay-scenario.valid.json');
  for (const s of validScenarios) {
    check(s.instance.v1PackageId !== s.instance.v2PackageId, `T5 scenario ${s.instance.runId}: v1PackageId !== v2PackageId`);
  }
  for (const r of validReports) {
    const rep = r.instance;
    if (rep.updateEvent) {
      check(rep.updateEvent.previousVersion === rep.v1Version, `T5 report ${rep.result}: previousVersion === v1Version`);
      check(rep.updateEvent.currentVersion === rep.v2Version, `T5 report ${rep.result}: currentVersion === v2Version`);
      check(rep.updateEvent.extensionId === rep.extensionId, `T5 report ${rep.result}: updateEvent.extensionId === report extensionId`);
    }
  }
  const validEvents = readFixtures('network-event.valid.json');
  for (const e of validEvents) {
    if (e.instance.containsCanary === true) {
      check(e.instance.redirectedToLocalSink === true, `T5 network event ${e.instance.eventId}: canary=true implies sink-intercepted`);
    }
  }

  console.log(`\ntest:contracts — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`failures: ${failures.join(' | ')}`);
    process.exitCode = 1;
  }
}

main();
