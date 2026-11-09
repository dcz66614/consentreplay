'use strict';
/**
 * P015-T009 independent oracle.
 *
 * A second, independently written implementation of the frozen
 * classification contract (RESULT_CLASSIFICATION.md §4 R1–R6, §3 hard
 * rules, §6 P0 guard). It is written directly from the spec text and
 * deliberately does NOT import the product evaluator
 * (`02_orchestrator/src/evaluator/`) or the shared decision procedure
 * (`04_fixtures/decision-procedure.cjs`): agreement between this
 * oracle and the evaluator is only meaningful evidence if the two
 * code paths are independent.
 *
 * Local hosts (P0 guard): the mock page is bound to loopback only
 * (T-08 / T008), so "local" means loopback: 127.0.0.1, localhost,
 * ::1. Any other host with redirectedToLocalSink=false is real
 * egress that bypassed the sink.
 *
 * API: `oracle(evidence)` where evidence is a ReplayReport-shaped
 * object (result/findings/limitations are ignored — the oracle
 * recomputes from the evidence fields). Returns:
 *   { result, rule, reasons, p0, crossFieldViolations }
 * `rule` is 'R1'..'R6' or 'P0'; `reasons` are human-readable
 * statements of why that rule fired.
 */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const CLASSES = [
  'PASS_SCENARIO',
  'OPT_OUT_RESET',
  'CANARY_EGRESS',
  'OUTBOUND_WHILE_OPTED_OUT',
  'NO_EGRESS_OBSERVED',
  'INCOMPLETE',
];

function isLocalHost(host) {
  return LOOPBACK_HOSTS.has(host);
}

/**
 * Cross-field semantic rules the schema cannot express
 * (test:contracts T5), checked independently here.
 */
function checkCrossField(evidence) {
  const violations = [];
  const ue = evidence.updateEvent || null;
  if (ue) {
    if (ue.extensionId !== evidence.extensionId) {
      violations.push({
        fatal: true,
        rule: 'T5-extensionId',
        message: `updateEvent.extensionId (${ue.extensionId}) != report extensionId (${evidence.extensionId})`,
      });
    }
    if (ue.previousVersion !== evidence.v1Version) {
      violations.push({
        fatal: false,
        rule: 'T5-previousVersion',
        message: `updateEvent.previousVersion (${ue.previousVersion}) != v1Version (${evidence.v1Version})`,
      });
    }
    if (ue.currentVersion !== evidence.v2Version) {
      violations.push({
        fatal: false,
        rule: 'T5-currentVersion',
        message: `updateEvent.currentVersion (${ue.currentVersion}) != v2Version (${evidence.v2Version})`,
      });
    }
  }
  for (const e of evidence.networkEvents || []) {
    if (e.containsCanary === true && e.redirectedToLocalSink !== true) {
      violations.push({
        fatal: true,
        rule: 'T5-canary-without-sink',
        message: `event ${e.eventId || '(no id)'} claims containsCanary=true but was not sink-intercepted`,
      });
    }
  }
  return violations;
}

/**
 * Derive the decision inputs from the evidence, in the oracle's own
 * terms (spec §2).
 *
 * v2Activity (E8, ADR-002, T013): a V2-phase event attributable to the
 * extension — `initiator === 'extension'` (CDP attribution) — OR a V2-phase
 * event with NO `initiator` field at all (legacy evidence recorded before
 * attribution existed; the frozen goldens and the 1152-combination
 * synthetic evidence have no initiator field, and their V2 events are
 * asserted extension activity by the golden's own findings).
 * `initiator === 'page'` / `'unknown'` does NOT count.
 */
function deriveInputs(evidence) {
  const ue = evidence.updateEvent || null;
  const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
  const updateReal =
    !!ue
    && ue.reason === 'update'
    && ue.previousVersion === evidence.v1Version
    && ue.currentVersion === evidence.v2Version
    && ue.observerInstrumented === true;
  return {
    updateReal,
    consentBefore: evidence.consentBefore,
    consentAfter: evidence.consentAfter,
    isolationVerified: evidence.networkIsolationVerified === true,
    triggerVerified: evidence.mockPageTriggerVerified === true,
    controlPassed: evidence.canaryPositiveControlPassed === true,
    canarySeen: events.some((e) => e.containsCanary === true && e.redirectedToLocalSink === true),
    outboundSeen: events.some((e) => e.redirectedToLocalSink === true),
    v2Activity: events.some(
      (e) => e.phase === 'V2' && (e.initiator === 'extension' || e.initiator === undefined || e.initiator === null),
    ),
  };
}

function oracle(evidence) {
  const inputs = deriveInputs(evidence);
  const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
  const violations = checkCrossField(evidence);

  // P0 (§6): real egress bypassing the sink overrides everything.
  const p0 = events.find((e) => !e.redirectedToLocalSink && !isLocalHost(e.host)) || null;
  if (p0) {
    return {
      result: 'INCOMPLETE',
      rule: 'P0',
      reasons: [`REAL_EGRESS_OBSERVED: event ${p0.eventId || '(no id)'} to ${p0.host} bypassed the sink`],
      p0,
      crossFieldViolations: violations,
      inputs,
    };
  }

  // Fatal T5 violations break attribution on their own.
  const fatal = violations.filter((v) => v.fatal);
  if (fatal.length > 0) {
    return {
      result: 'INCOMPLETE',
      rule: 'R1',
      reasons: fatal.map((v) => `${v.rule}: ${v.message}`),
      p0: null,
      crossFieldViolations: violations,
      inputs,
    };
  }

  // R1 — INCOMPLETE: any required evidence missing.
  const missing = [];
  if (!inputs.updateReal) missing.push('no valid update event');
  if (inputs.consentBefore !== 'OPTED_OUT') missing.push(`consentBefore=${inputs.consentBefore}`);
  if (inputs.consentAfter === 'UNKNOWN') missing.push('consentAfter=UNKNOWN');
  if (!inputs.isolationVerified) missing.push('isolation not verified');
  if (!inputs.triggerVerified) missing.push('trigger not verified');
  if (!inputs.controlPassed) missing.push('positive control failed');
  if (missing.length > 0) {
    return {
      result: 'INCOMPLETE',
      rule: 'R1',
      reasons: missing.map((m) => `R1: ${m}`),
      p0: null,
      crossFieldViolations: violations,
      inputs,
    };
  }

  // R2 — CANARY_EGRESS (outranks reset; reset is a secondary fact).
  if (inputs.canarySeen) {
    const reasons = ['R2: canary in a sink-intercepted external request'];
    if (inputs.consentAfter === 'OPTED_IN') reasons.push('OPT_OUT_RESET (secondary: consentAfter=OPTED_IN)');
    return { result: 'CANARY_EGRESS', rule: 'R2', reasons, p0: null, crossFieldViolations: violations, inputs };
  }

  // R3 — OPT_OUT_RESET.
  if (inputs.consentAfter === 'OPTED_IN') {
    return {
      result: 'OPT_OUT_RESET',
      rule: 'R3',
      reasons: ['R3: consentAfter=OPTED_IN while consentBefore=OPTED_OUT'],
      p0: null,
      crossFieldViolations: violations,
      inputs,
    };
  }

  // R4 — OUTBOUND_WHILE_OPTED_OUT.
  if (inputs.outboundSeen) {
    return {
      result: 'OUTBOUND_WHILE_OPTED_OUT',
      rule: 'R4',
      reasons: ['R4: external request while OPTED_OUT, no visible canary'],
      p0: null,
      crossFieldViolations: violations,
      inputs,
    };
  }

  // R5 — PASS_SCENARIO.
  if (inputs.v2Activity) {
    return {
      result: 'PASS_SCENARIO',
      rule: 'R5',
      reasons: ['R5: update real, consent preserved, extension active in V2, no egress'],
      p0: null,
      crossFieldViolations: violations,
      inputs,
    };
  }

  // R6 — NO_EGRESS_OBSERVED.
  return {
    result: 'NO_EGRESS_OBSERVED',
    rule: 'R6',
    reasons: ['R6: evidence complete but no V2-phase activity'],
    p0: null,
    crossFieldViolations: violations,
    inputs,
  };
}

module.exports = { oracle, deriveInputs, checkCrossField, isLocalHost, CLASSES };
