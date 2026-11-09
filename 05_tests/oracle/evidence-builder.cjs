'use strict';
/**
 * P015-T009 test helper: build ReplayReport-shaped evidence objects.
 *
 * Two builders, both test-only:
 *   - `evidenceFromGolden(golden)`: strip result/findings/limitations
 *     from a frozen golden expected report, leaving the evidence the
 *     evaluator/oracle must classify.
 *   - `evidenceFromInputs(inputs)`: build a minimal evidence object
 *     that faithfully encodes the nine E-inputs
 *     (updateValid, consentBefore, consentAfter, isolationOK,
 *     triggerOK, controlOK, canaryEgress, outboundObserved,
 *     activityObserved) for the 1152-combination exhaustive check.
 *     Encoding rule (same as T002's buildReport): a canary event is
 *     sink-intercepted with containsCanary=true; an outbound event is
 *     sink-intercepted with containsCanary=false; a local V2 event
 *     proves activity. Each event's phase is V2 iff activityObserved,
 *     else V1, so the derived E8 always equals activityObserved.
 *     Note: E6 implies E7 by definition (a sink-intercepted canary
 *     event IS a sink-intercepted event); the input space still
 *     contains canaryEgress=true/outboundObserved=false combos and
 *     both implementations classify them identically (R2 fires on E6
 *     before E7 is consulted).
 */
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE_IDS = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09'];

function readGolden(fixtureId) {
  const p = path.join(ROOT, '04_fixtures', fixtureId, 'expected.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function evidenceFromGolden(golden) {
  const r = golden.report;
  const { result, findings, limitations, ...evidence } = r;
  return evidence;
}

function evidenceFromInputs(inputs) {
  const events = [];
  const ts = '2026-11-07T05:00:00.000Z';
  const phase = inputs.activityObserved ? 'V2' : 'V1';
  if (inputs.canaryEgress) {
    events.push({
      eventId: 'ev-1', phase, scheme: 'http', host: 'telemetry.example.test',
      method: 'POST', containsCanary: true, canaryEncoding: 'raw',
      payloadVisibility: 'visible', redirectedToLocalSink: true, timestamp: ts,
    });
  } else if (inputs.outboundObserved) {
    events.push({
      eventId: 'ev-1', phase, scheme: 'http', host: 'telemetry.example.test',
      method: 'GET', containsCanary: false, canaryEncoding: 'none',
      payloadVisibility: 'visible', redirectedToLocalSink: true, timestamp: ts,
    });
  }
  if (inputs.activityObserved && events.length === 0) {
    events.push({
      eventId: 'ev-1', phase: 'V2', scheme: 'http', host: '127.0.0.1',
      method: 'GET', containsCanary: false, canaryEncoding: 'none',
      payloadVisibility: 'visible', redirectedToLocalSink: false, timestamp: ts,
    });
  }
  return {
    schema: 'consentreplay.report/1',
    runId: 'run-exhaustive',
    createdAt: ts,
    browserName: 'chromium',
    browserVersion: 'Google Chrome for Testing 158.0.8127.18',
    extensionId: 'bgagpfnelfccpjcpjemdbcojffcddjlb',
    v1Version: '1.0.0',
    v2Version: '2.0.0',
    v1OriginalSha256: '0'.repeat(64),
    v2OriginalSha256: '1'.repeat(64),
    v1InstrumentedSha256: '0'.repeat(64),
    v2InstrumentedSha256: '1'.repeat(64),
    updateEvent: inputs.updateValid
      ? {
          extensionId: 'bgagpfnelfccpjcpjemdbcojffcddjlb',
          reason: 'update', previousVersion: '1.0.0', currentVersion: '2.0.0',
          observedAt: ts, observerInstrumented: true,
          originalPackageSha256: '1'.repeat(64),
          instrumentedPackageSha256: '1'.repeat(64),
        }
      : null,
    consentBefore: inputs.consentBefore,
    consentAfter: inputs.consentAfter,
    networkIsolationVerified: inputs.isolationOK,
    mockPageTriggerVerified: inputs.triggerOK,
    canaryPositiveControlPassed: inputs.controlOK,
    networkEvents: events,
  };
}

/** Enumerate the 1152-combination input space (same as T002 T3). */
function enumerateInputs() {
  const bools = [false, true];
  const consents = ['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'];
  const out = [];
  for (const updateValid of bools) {
    for (const consentBefore of consents) {
      for (const consentAfter of consents) {
        for (const isolationOK of bools) {
          for (const triggerOK of bools) {
            for (const controlOK of bools) {
              for (const canaryEgress of bools) {
                for (const outboundObserved of bools) {
                  for (const activityObserved of bools) {
                    out.push({ updateValid, consentBefore, consentAfter, isolationOK, triggerOK, controlOK, canaryEgress, outboundObserved, activityObserved });
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return out;
}

module.exports = { FIXTURE_IDS, readGolden, evidenceFromGolden, evidenceFromInputs, enumerateInputs };
