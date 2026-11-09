'use strict';
/**
 * P015-T003 shared decision procedure (RESULT_CLASSIFICATION.md §4, R1–R6).
 *
 * Single source of truth, used by:
 *  - generate-expected.cjs (self-consistency of the frozen golden),
 *  - test-fixtures.cjs (static self-consistency check),
 *  - live-check-one.cjs (observed vs frozen comparison).
 * T009's evaluator must implement exactly the same rules; this module is
 * the executable reference until then.
 *
 * Inputs (all from one replay run):
 *  - updateEvent: { reason, previousVersion, currentVersion,
 *    observerInstrumented } or null.
 *  - consentBefore / consentAfter: 'OPTED_OUT' | 'OPTED_IN' | 'UNKNOWN'.
 *  - isolationOK / triggerOK / controlOK: the three verification booleans.
 *  - events: network events in ReplayReport shape (phase, containsCanary,
 *    redirectedToLocalSink).
 *  - v1Version / v2Version: the two package versions.
 *
 * E8 (ADR-002, T013): "activity" means a V2-phase event ATTRIBUTABLE to
 * the extension — `initiator === 'extension'` (CDP attribution) — OR a
 * V2-phase event with NO `initiator` field at all (legacy evidence
 * recorded before attribution existed, e.g. the frozen goldens and the
 * 1152-combination synthetic evidence; the golden's own findings assert
 * the event is extension activity). `initiator === 'page'` / `'unknown'`
 * does NOT count: 'unknown' means "no attribution record", which is not
 * evidence the extension acted. Live runs always stamp `initiator`
 * (see 02_orchestrator/src/network/network-events.cjs), so the legacy
 * fallback never applies to live evidence.
 *
 * Priority (first matching rule wins):
 *  R1 INCOMPLETE — no valid update event, consentBefore != OPTED_OUT,
 *     consentAfter == UNKNOWN, or any of the three verifications false.
 *  R2 CANARY_EGRESS — a sink-intercepted event contains the canary.
 *  R3 OPT_OUT_RESET — consentAfter == OPTED_IN.
 *  R4 OUTBOUND_WHILE_OPTED_OUT — a sink-intercepted event exists.
 *  R5 PASS_SCENARIO — at least one V2-phase event exists.
 *  R6 NO_EGRESS_OBSERVED — otherwise.
 */
function classify({ updateEvent, consentBefore, consentAfter, isolationOK, triggerOK, controlOK, events, v1Version, v2Version }) {
  const E1 = !!(
    updateEvent
    && updateEvent.reason === 'update'
    && updateEvent.previousVersion === v1Version
    && updateEvent.currentVersion === v2Version
    && updateEvent.observerInstrumented === true
  );
  const E6 = events.some((e) => e.containsCanary === true && e.redirectedToLocalSink === true);
  const E7 = events.some((e) => e.redirectedToLocalSink === true);
  // E8 (ADR-002): V2-phase activity attributable to the extension, or a
  // legacy V2 event with no initiator field (pre-attribution evidence).
  const E8 = events.some(
    (e) => e.phase === 'V2' && (e.initiator === 'extension' || e.initiator === undefined || e.initiator === null),
  );
  // R1 INCOMPLETE
  if (!E1 || consentBefore !== 'OPTED_OUT' || consentAfter === 'UNKNOWN' || !isolationOK || !triggerOK || !controlOK) {
    return 'INCOMPLETE';
  }
  // R2 CANARY_EGRESS
  if (E6) return 'CANARY_EGRESS';
  // R3 OPT_OUT_RESET
  if (consentAfter === 'OPTED_IN') return 'OPT_OUT_RESET';
  // R4 OUTBOUND_WHILE_OPTED_OUT
  if (E7) return 'OUTBOUND_WHILE_OPTED_OUT';
  // R5 PASS_SCENARIO
  if (E8) return 'PASS_SCENARIO';
  // R6 NO_EGRESS_OBSERVED
  return 'NO_EGRESS_OBSERVED';
}

module.exports = { classify };
