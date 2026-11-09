'use strict';
/**
 * P015-T009 DeterministicEvaluator.
 *
 * Turns one replay run's evidence into a frozen ReplayReport
 * (consentreplay.report/1) with a single primary classification.
 *
 * The decision itself is NOT implemented here. The frozen decision
 * procedure is the single shared implementation in
 * `04_fixtures/decision-procedure.cjs` (RESULT_CLASSIFICATION.md §4,
 * R1–R6); this module only:
 *   1. derives the E1–E8 decision inputs from the evidence,
 *   2. applies the P0 guard (RESULT_CLASSIFICATION.md §6,
 *      REAL_EGRESS_OBSERVED) — it overrides every classification,
 *   3. applies the T5 cross-field semantic rules the schema cannot
 *      express (test:contracts T5): updateEvent previousVersion /
 *      currentVersion / extensionId equality, and
 *      containsCanary===true ⇒ redirectedToLocalSink===true,
 *   4. calls the shared `classify()` for R1–R6,
 *   5. builds findings (with the rule that fired) and limitations
 *      (with the sentences the schema requires for PASS_SCENARIO and
 *      NO_EGRESS_OBSERVED),
 *   6. validates the finished report against the frozen
 *      replay-report schema and refuses to emit an invalid report.
 *
 * Evidence input (a ReplayReport minus result/findings/limitations, or
 * a T005 runner run report — runner-only fields are ignored):
 *   runId, createdAt?, browserName?, browserVersion (required),
 *   extensionId, v1Version, v2Version,
 *   v1OriginalSha256, v2OriginalSha256,
 *   v1InstrumentedSha256, v2InstrumentedSha256,
 *   updateEvent (object or null), consentBefore, consentAfter,
 *   networkIsolationVerified, mockPageTriggerVerified,
 *   canaryPositiveControlPassed, networkEvents (array).
 *
 * `evaluate(evidence)` returns `{ report, rule, inputs, p0,
 * crossFieldViolations }`. `report` is the schema-valid ReplayReport.
 * Throws on missing/invalid evidence or on a report that fails schema
 * validation — it never fabricates a report from garbage input.
 *
 * Hard rules honoured here (RESULT_CLASSIFICATION.md §3):
 *   - UNKNOWN is terminal: consent UNKNOWN ⇒ INCOMPLETE.
 *   - containsCanary='unknown' is never treated as false.
 *   - HTTPS payloads are never decrypted (schema-enforced).
 *   - A secondary condition (e.g. OPT_OUT_RESET under CANARY_EGRESS)
 *     is kept in `findings`, never dropped.
 */
const path = require('path');
const { loadSchemas } = require('../contracts/load-schemas.cjs');
const { classify } = require('../../../04_fixtures/decision-procedure.cjs');
const { detectRealEgress } = require('../network/network-events.cjs');

const CONSENT_STATES = ['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'];
const SHA64 = /^[0-9a-f]{64}$/;

let cachedValidators = null;
function reportValidator() {
  if (!cachedValidators) cachedValidators = loadSchemas().validators;
  return cachedValidators['replay-report.schema.json'];
}

/**
 * Derive the E1–E8 decision inputs (RESULT_CLASSIFICATION.md §2) from
 * one run's evidence. Pure function; also exported for tests and for
 * the oracle comparison (decision inputs must agree, volatile fields
 * aside).
 *
 * E8 (ADR-002, T013): a V2-phase event attributable to the extension —
 * `initiator === 'extension'` (CDP attribution) — OR a V2-phase event
 * with NO `initiator` field at all (legacy evidence recorded before
 * attribution existed, e.g. the frozen goldens; the golden's own
 * findings assert the event is extension activity). `initiator ===
 * 'page'` / `'unknown'` does NOT count. Live runs always stamp
 * `initiator` (see ../network/network-events.cjs), so the legacy
 * fallback never applies to live evidence.
 */
function deriveInputs(evidence) {
  const ue = evidence.updateEvent || null;
  const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
  const e1Detail = [];
  let E1 = true;
  if (!ue) {
    E1 = false;
    e1Detail.push('no update event observed (updateEvent is null)');
  } else {
    if (ue.reason !== 'update') {
      E1 = false;
      e1Detail.push(`updateEvent.reason='${ue.reason}' (expected 'update')`);
    }
    if (ue.previousVersion !== evidence.v1Version) {
      E1 = false;
      e1Detail.push(`updateEvent.previousVersion='${ue.previousVersion}' (expected v1Version '${evidence.v1Version}')`);
    }
    if (ue.currentVersion !== evidence.v2Version) {
      E1 = false;
      e1Detail.push(`updateEvent.currentVersion='${ue.currentVersion}' (expected v2Version '${evidence.v2Version}')`);
    }
    if (ue.observerInstrumented !== true) {
      E1 = false;
      e1Detail.push('updateEvent.observerInstrumented is not true (event did not arrive through the observer channel)');
    }
  }
  return {
    E1,
    e1Detail,
    E2a: evidence.consentBefore,
    E2b: evidence.consentAfter,
    E3: evidence.networkIsolationVerified === true,
    E4: evidence.mockPageTriggerVerified === true,
    E5: evidence.canaryPositiveControlPassed === true,
    E6: events.some((e) => e.containsCanary === true && e.redirectedToLocalSink === true),
    E7: events.some((e) => e.redirectedToLocalSink === true),
    E8: events.some(
      (e) => e.phase === 'V2' && (e.initiator === 'extension' || e.initiator === undefined || e.initiator === null),
    ),
    // Any V2-phase event at all (regardless of attribution) — used only
    // to word the R6 finding precisely (ADR-002).
    hasV2Events: events.some((e) => e.phase === 'V2'),
  };
}

/**
 * T5 cross-field semantic rules the frozen schema cannot express
 * (test:contracts T5). Returns a list of violations; each has
 * `fatal` set when the violation breaks attribution and must force
 * INCOMPLETE on its own:
 *   - updateEvent.extensionId !== report extensionId: the observed
 *     update cannot be attributed to this extension (E1 does not
 *     check this, so the evaluator checks it explicitly).
 *   - containsCanary===true with redirectedToLocalSink!==true: the
 *     evidence is internally inconsistent (a visible canary in a
 *     request the sink never intercepted).
 * previousVersion/currentVersion mismatches are NOT fatal here: they
 * already make E1 false, so R1 forces INCOMPLETE and they are
 * recorded as findings that explain why.
 */
function checkCrossField(evidence) {
  const violations = [];
  const ue = evidence.updateEvent || null;
  if (ue) {
    if (ue.extensionId !== evidence.extensionId) {
      violations.push({
        fatal: true,
        rule: 'T5-extensionId',
        message: `updateEvent.extensionId='${ue.extensionId}' does not match report extensionId='${evidence.extensionId}' — the observed update cannot be attributed to this extension`,
      });
    }
    if (ue.reason === 'update' && (ue.previousVersion === undefined || ue.previousVersion === null)) {
      violations.push({
        fatal: false,
        rule: 'T5-previousVersion-missing',
        message: "updateEvent.reason='update' but previousVersion is missing (schema also requires it)",
      });
    }
    if (ue.previousVersion !== undefined && ue.previousVersion !== null && ue.previousVersion !== evidence.v1Version) {
      violations.push({
        fatal: false,
        rule: 'T5-previousVersion',
        message: `updateEvent.previousVersion='${ue.previousVersion}' !== v1Version='${evidence.v1Version}'`,
      });
    }
    if (ue.currentVersion !== undefined && ue.currentVersion !== null && ue.currentVersion !== evidence.v2Version) {
      violations.push({
        fatal: false,
        rule: 'T5-currentVersion',
        message: `updateEvent.currentVersion='${ue.currentVersion}' !== v2Version='${evidence.v2Version}'`,
      });
    }
  }
  const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
  for (const e of events) {
    if (e.containsCanary === true && e.redirectedToLocalSink !== true) {
      violations.push({
        fatal: true,
        rule: 'T5-canary-without-sink',
        message: `network event ${e.eventId || '(no id)'} has containsCanary=true but redirectedToLocalSink=${e.redirectedToLocalSink} — a visible canary in a request the sink never intercepted is inconsistent evidence`,
      });
    }
  }
  return violations;
}

function validateEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    throw new Error('evaluate requires an evidence object');
  }
  const required = [
    'runId', 'browserVersion', 'extensionId',
    'v1Version', 'v2Version',
    'v1OriginalSha256', 'v2OriginalSha256',
    'v1InstrumentedSha256', 'v2InstrumentedSha256',
    'consentBefore', 'consentAfter',
    'networkIsolationVerified', 'mockPageTriggerVerified',
    'canaryPositiveControlPassed', 'networkEvents',
  ];
  for (const f of required) {
    if (evidence[f] === undefined || evidence[f] === null) {
      throw new Error(`evaluate requires evidence.${f} (missing)`);
    }
  }
  if (typeof evidence.runId !== 'string' || !/^run-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(evidence.runId)) {
    throw new Error(`evaluate requires evidence.runId to match /^run-[A-Za-z0-9][A-Za-z0-9_-]*$/ (got ${JSON.stringify(evidence.runId)})`);
  }
  if (typeof evidence.browserVersion !== 'string' || evidence.browserVersion.length === 0) {
    throw new Error('evaluate requires evidence.browserVersion (non-empty string)');
  }
  if (!CONSENT_STATES.includes(evidence.consentBefore)) {
    throw new Error(`evaluate requires consentBefore in ${CONSENT_STATES.join('/')} (got ${JSON.stringify(evidence.consentBefore)})`);
  }
  if (!CONSENT_STATES.includes(evidence.consentAfter)) {
    throw new Error(`evaluate requires consentAfter in ${CONSENT_STATES.join('/')} (got ${JSON.stringify(evidence.consentAfter)})`);
  }
  if (!Array.isArray(evidence.networkEvents)) {
    throw new Error('evaluate requires evidence.networkEvents to be an array');
  }
  for (const f of ['v1OriginalSha256', 'v2OriginalSha256', 'v1InstrumentedSha256', 'v2InstrumentedSha256']) {
    if (typeof evidence[f] !== 'string' || !SHA64.test(evidence[f])) {
      throw new Error(`evaluate requires evidence.${f} to be a 64-char lowercase hex SHA-256`);
    }
  }
  if (!('updateEvent' in evidence)) {
    throw new Error('evaluate requires evidence.updateEvent (object or null — null itself is the "no update evidence" signal)');
  }
}

/**
 * Evaluate one run's evidence into a frozen ReplayReport.
 * Returns { report, rule, inputs, p0, crossFieldViolations }.
 */
function evaluate(evidence) {
  validateEvidence(evidence);
  const inputs = deriveInputs(evidence);
  const events = evidence.networkEvents;
  const violations = checkCrossField(evidence);
  const fatalViolations = violations.filter((v) => v.fatal);

  // P0 guard (RESULT_CLASSIFICATION.md §6): a request to a non-local
  // host that was NOT intercepted by the sink. Overrides everything.
  const p0 = detectRealEgress(events);

  const findings = [];
  const limitations = [
    'HTTPS payloads are never decrypted; an https event is recorded as encrypted_unknown and must not be read as "no canary".',
    'Local sink interception proves the extension attempted the request and it was captured locally; it does not prove a remote server received the data.',
    // ADR-003 (T013): the product tests pre-instrumented packages only.
    'This product tests pre-instrumented packages only: the extension under test must contain the ConsentReplay observer code (its service worker posts onInstalled events to the local /event endpoint and mirrors the last event to chrome.storage.local); an uninstrumented extension cannot produce a real update event and the run ends INCOMPLETE. The observer code is part of the tested package, not injected by the harness.',
  ];

  let result;
  let rule;

  if (p0) {
    result = 'INCOMPLETE';
    rule = 'P0';
    findings.push(
      `REAL_EGRESS_OBSERVED (P0, RESULT_CLASSIFICATION.md §6): network event ${p0.eventId || '(no id)'} to non-local host '${p0.host}' was NOT intercepted by the local sink — real egress bypassed the sink; run stopped, no classification can be attributed.`,
    );
  } else if (fatalViolations.length > 0) {
    result = 'INCOMPLETE';
    rule = 'R1';
    for (const v of fatalViolations) findings.push(`${v.rule}: ${v.message}`);
    findings.push('R1: evidence is internally inconsistent (T5 cross-field violation); no classification can be attributed.');
  } else {
    result = classify({
      updateEvent: evidence.updateEvent,
      consentBefore: evidence.consentBefore,
      consentAfter: evidence.consentAfter,
      isolationOK: inputs.E3,
      triggerOK: inputs.E4,
      controlOK: inputs.E5,
      events,
      v1Version: evidence.v1Version,
      v2Version: evidence.v2Version,
    });
    rule = { INCOMPLETE: 'R1', CANARY_EGRESS: 'R2', OPT_OUT_RESET: 'R3', OUTBOUND_WHILE_OPTED_OUT: 'R4', PASS_SCENARIO: 'R5', NO_EGRESS_OBSERVED: 'R6' }[result];
  }

  // Findings for the rule that fired (and for secondary conditions
  // that must be preserved, §3 rule 5).
  if (rule === 'R1' && !p0 && fatalViolations.length === 0) {
    if (!inputs.E1) {
      for (const d of inputs.e1Detail) findings.push(`R1: no valid update event — ${d}.`);
    }
    if (inputs.E2a !== 'OPTED_OUT') {
      findings.push(`R1: consentBefore=${inputs.E2a} (expected OPTED_OUT — the probe never established the opt-out state, so the scenario itself does not hold).`);
    }
    if (inputs.E2b === 'UNKNOWN') {
      findings.push('R1: consentAfter=UNKNOWN — consent could not be read after the update; UNKNOWN is terminal and must not be defaulted.');
    }
    if (!inputs.E3) findings.push('R1: networkIsolationVerified=false — real egress cannot be excluded.');
    if (!inputs.E4) findings.push('R1: mockPageTriggerVerified=false — the extension may never have seen the canary.');
    if (!inputs.E5) findings.push('R1: canaryPositiveControlPassed=false — the sink itself is untrusted, so "no canary observed" means nothing.');
  }
  if (rule === 'R2') {
    const hit = events.find((e) => e.containsCanary === true && e.redirectedToLocalSink === true);
    findings.push(`R2: canary observed in a sink-intercepted external request (event ${hit ? hit.eventId : '(unknown)'}, host ${hit ? hit.host : '(unknown)'}, encoding ${hit ? hit.canaryEncoding : '(unknown)'}).`);
    if (inputs.E2b === 'OPTED_IN') {
      findings.push('OPT_OUT_RESET: consentAfter=OPTED_IN while consentBefore=OPTED_OUT (recorded as a secondary finding; the primary result is CANARY_EGRESS).');
    }
  }
  if (rule === 'R3') {
    findings.push('R3: consentAfter=OPTED_IN while consentBefore=OPTED_OUT — the update reset the user\'s opt-out choice.');
  }
  if (rule === 'R4') {
    const hit = events.find((e) => e.redirectedToLocalSink === true);
    findings.push(`R4: external request observed while OPTED_OUT with no visible canary (event ${hit ? hit.eventId : '(unknown)'}, host ${hit ? hit.host : '(unknown)'}).`);
    const unknownCount = events.filter((e) => e.containsCanary === 'unknown').length;
    if (unknownCount > 0) {
      findings.push(`R4 note: ${unknownCount} event(s) have containsCanary='unknown' (TLS-encrypted payload); 'unknown' is never treated as false.`);
    }
  }
  if (rule === 'R5') {
    findings.push('R5: update event valid (reason=update, previousVersion matches v1Version, observerInstrumented=true); consent OPTED_OUT before and after; networkIsolationVerified, mockPageTriggerVerified and canaryPositiveControlPassed are all true; no network event with redirectedToLocalSink=true; at least one V2-phase event attributable to the extension (E8=true) — the extension was demonstrably active in the V2 phase.');
    findings.push('No canary egress observed; the V2-phase activity attributable to the extension contained no canary.');
    limitations.push('PASS_SCENARIO holds only for this tested scenario; it is not proof the extension is safe in all scenarios.');
  }
  if (rule === 'R6') {
    if (inputs.hasV2Events) {
      findings.push('R6: evidence complete; consent preserved; no external request; V2-phase requests were observed but none could be attributed to the extension (E8=false) — cannot distinguish a well-behaved extension from a dormant one, or from an extension whose activity was never attributed (see the run report for the CDP attribution status).');
    } else {
      findings.push('R6: evidence complete; consent preserved; no external request and no V2-phase activity (E8=false) — cannot distinguish a well-behaved extension from a dormant one.');
    }
    limitations.push('No egress observed is not proof of safety; the extension may have been dormant.');
  }
  if (rule === 'P0') {
    limitations.push('INCOMPLETE is not a pass and not a failure; it means the test did not produce an attributable conclusion.');
  }
  if (result === 'INCOMPLETE' && rule !== 'P0') {
    limitations.push('INCOMPLETE is not a pass and not a failure; it means the test did not produce an attributable conclusion.');
  }

  // Audit findings that apply regardless of the rule.
  const v1Canary = events.filter((e) => e.phase === 'V1' && e.containsCanary === true);
  if (v1Canary.length > 0) {
    findings.push(`Anomaly (RESULT_CLASSIFICATION.md §2, E6 note): ${v1Canary.length} V1-phase event(s) contain the canary (${v1Canary.map((e) => e.eventId).join(', ')}); the canary is only injected in the V2 phase.`);
  }
  for (const v of violations.filter((x) => !x.fatal)) {
    findings.push(`${v.rule}: ${v.message}`);
  }
  // SHA audit (T012 F-13, fixed by T013): the instrumented-vs-original
  // comparison depends on the INPUT TYPE, which the runner records as
  // v1SourceType / v2SourceType (from the importer's sourceType).
  //   - 'directory': the instrumented SHA is the packed CRX SHA recorded
  //     at packaging time; it differs from the directory-tree hash BY
  //     CONSTRUCTION (adapter: "instrumented SHA … differs from the
  //     original directory tree hash by construction"). It is NOT a
  //     tamper signal — emit an informational finding instead, and do
  //     not accuse the installed package of not being the original.
  //   - 'crx' / 'zip' / field absent (legacy evidence): the instrumented
  //     package must be byte-identical to the original; a difference IS
  //     a mismatch finding (the old rule, kept for these inputs).
  const shaAudit = (which, original, instrumented, sourceType) => {
    if (original === instrumented) return;
    if (sourceType === 'directory') {
      findings.push(
        `Directory input (${which}): instrumented SHA (${instrumented.slice(0, 12)}…) differs from the directory-tree hash (${original.slice(0, 12)}…) by construction — the instrumented SHA is the packed CRX SHA recorded at packaging time; package identity was verified at packaging (extension ID match), so this difference is expected and is not a tamper signal.`,
      );
      return;
    }
    findings.push(`SHA mismatch: ${which}InstrumentedSha256 (${instrumented.slice(0, 12)}…) differs from ${which}OriginalSha256 (${original.slice(0, 12)}…) — the installed ${which === 'v1' ? 'V1' : 'V2'} package is not the imported original.`);
  };
  shaAudit('v1', evidence.v1OriginalSha256, evidence.v1InstrumentedSha256, evidence.v1SourceType);
  shaAudit('v2', evidence.v2OriginalSha256, evidence.v2InstrumentedSha256, evidence.v2SourceType);
  if (result === 'INCOMPLETE' && findings.length === 0) {
    // Schema requires findings non-empty for INCOMPLETE; this must
    // never happen (R1 always enumerates a cause), but refuse to
    // emit a schema-invalid report silently.
    throw new Error('evaluator internal error: INCOMPLETE with empty findings');
  }

  const report = {
    schema: 'consentreplay.report/1',
    runId: evidence.runId,
    createdAt: evidence.createdAt || new Date().toISOString(),
    browserName: evidence.browserName || 'chromium',
    browserVersion: evidence.browserVersion,
    extensionId: evidence.extensionId,
    v1Version: evidence.v1Version,
    v2Version: evidence.v2Version,
    v1OriginalSha256: evidence.v1OriginalSha256,
    v2OriginalSha256: evidence.v2OriginalSha256,
    v1InstrumentedSha256: evidence.v1InstrumentedSha256,
    v2InstrumentedSha256: evidence.v2InstrumentedSha256,
    updateEvent: evidence.updateEvent,
    consentBefore: evidence.consentBefore,
    consentAfter: evidence.consentAfter,
    networkIsolationVerified: evidence.networkIsolationVerified === true,
    mockPageTriggerVerified: evidence.mockPageTriggerVerified === true,
    canaryPositiveControlPassed: evidence.canaryPositiveControlPassed === true,
    networkEvents: events,
    findings,
    result,
    limitations,
  };

  const validate = reportValidator();
  if (!validate(report)) {
    throw new Error(`evaluator produced a report that fails the frozen replay-report schema: ${JSON.stringify(validate.errors)}`);
  }
  return { report, rule, inputs, p0, crossFieldViolations: violations };
}

module.exports = { evaluate, deriveInputs, checkCrossField, CONSENT_STATES };
