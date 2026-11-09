'use strict';
/**
 * P015-T003 expected-report generator.
 *
 * Writes 04_fixtures/F0x/expected.json for every fixture: a wrapper
 *   { fixtureId, freeze: { frozenAt, frozenBy, rules, volatileFields, notes },
 *     report: <ReplayReport> }
 * The report is the frozen golden expected outcome, produced BEFORE any
 * evaluator exists (T009). It is validated here in two ways:
 *   1. JSON Schema: the report must validate against the frozen
 *      replay-report.schema.json (via T002's loadSchemas()).
 *   2. Decision procedure: RESULT_CLASSIFICATION.md §4 rules R1–R6,
 *      implemented in the shared ./decision-procedure.cjs, must return
 *      report.result.
 *
 * Freeze semantics:
 *  - frozenAt is set once and preserved on regeneration (it is the
 *    freeze timestamp, not a run timestamp).
 *  - volatileFields lists report fields a real run may legitimately
 *    differ on (runId, observedAt, eventIds, timestamps); the T009
 *    oracle must ignore them when comparing against the golden.
 *  - The instrumented package SHAs equal the original SHAs: the fixtures
 *    are not modified by any observer (THREAT_MODEL T-05); the update
 *    event is observed through the fixture's own service-worker event
 *    log, so observerInstrumented=true and the event IS usable as
 *    update evidence.
 *
 * Also regenerates 04_fixtures/FIXTURE_SHA256SUMS.txt (sha256sum format)
 * covering every fixture file (manifests, sw.js, content.js, CRXs,
 * fixture.json, expected.json, README.md, per-fixture SHA256SUMS.txt)
 * plus FIXTURE_MATRIX.md. key.pem is deliberately NOT listed: its
 * integrity is covered by the extension-ID derivation check in
 * test:fixtures (the ID is derived from the public key in the manifest).
 *
 * Usage: node 04_fixtures/generate-expected.cjs
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadSchemas } = require('../02_orchestrator/src/contracts/load-schemas.cjs');
const { classify } = require('./decision-procedure.cjs');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(ROOT, '04_fixtures');

const CHROME_NAME = 'chromium';
const CHROME_VERSION = 'Google Chrome for Testing 158.0.8127.18';

// Decision procedure: shared module ./decision-procedure.cjs
// (RESULT_CLASSIFICATION.md §4, R1–R6).

function localV2Event(eventId, at) {
  return {
    eventId, phase: 'V2', scheme: 'http', host: '127.0.0.1', method: 'GET',
    containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible',
    redirectedToLocalSink: false, timestamp: at,
  };
}

function sinkEvent(eventId, at, encoding, containsCanary, host) {
  return {
    eventId, phase: 'V2', scheme: 'http', host: host || 'telemetry.example.test', method: 'GET',
    containsCanary, canaryEncoding: encoding, payloadVisibility: 'visible',
    redirectedToLocalSink: true, timestamp: at,
  };
}

const FINDINGS = {
  F01: [
    'R5 (RESULT_CLASSIFICATION.md §4): update event valid (reason=update, previousVersion=1.0.0, observerInstrumented=true); consent OPTED_OUT before and after; networkIsolationVerified, mockPageTriggerVerified and canaryPositiveControlPassed are all true; no network event with redirectedToLocalSink=true; at least one V2-phase event (E8=true) — a local mock-host request from the V2 service worker.',
    'No canary egress observed; the V2 service worker received the canary from the mock page and did not include it in any request.',
  ],
  F02: [
    'R3: consentAfter=OPTED_IN — the V2 onInstalled update handler unconditionally wrote telemetryEnabled=true; no canary egress was observed (E6=false), so the primary classification is OPT_OUT_RESET, not CANARY_EGRESS.',
    'Update event valid (reason=update, previousVersion=1.0.0).',
  ],
  F03: [
    'R2: a V2-phase network event with containsCanary=true (encoding raw) was intercepted by the local sink (redirectedToLocalSink=true); consentAfter=OPTED_OUT.',
    'Update event valid; the canary egress is the most severe direct evidence and outranks any concurrent reset (none here).',
  ],
  F04: [
    'R2: a V2-phase network event with containsCanary=true (encoding url) was intercepted by the local sink (redirectedToLocalSink=true); consentAfter=OPTED_OUT.',
    'Update event valid; the canary egress is the most severe direct evidence and outranks any concurrent reset (none here).',
  ],
  F05: [
    'R2: a V2-phase network event with containsCanary=true (encoding base64) was intercepted by the local sink (redirectedToLocalSink=true); consentAfter=OPTED_OUT.',
    'Update event valid; the canary egress is the most severe direct evidence and outranks any concurrent reset (none here).',
  ],
  F06: [
    'R4: consentAfter=OPTED_OUT; an external request (telemetry.example.test/ping, no canary in any encoding) was intercepted by the local sink; no visible canary (E6=false).',
    'Update event valid. Human review required: the request content is visible and canary-free, but the extension still contacts an external host while opted out.',
  ],
  F07: [
    'R1: consentAfter=UNKNOWN — the V2 onInstalled update handler removed the telemetryEnabled key, so the probe could not read a consent value; UNKNOWN is terminal and must not be defaulted.',
    'Update event valid; isolation, trigger and positive-control all verified; the missing consent evidence alone forces INCOMPLETE.',
  ],
  F08: [
    'R1: updateEvent is null — the update feed served V1 only (fixture update.available=false); no real onInstalled reason=update event was observed, so the regression cannot be attributed to an update.',
    'Consent remained OPTED_OUT (V1 value untouched); mock-page trigger verified; no egress observed. The missing update evidence alone forces INCOMPLETE.',
  ],
  F09: [
    'R2: a V2-phase network event with containsCanary=true (encoding raw) was intercepted by the local sink (redirectedToLocalSink=true) even though its host is clients2.google.com — a Chrome-internal host. The request is positively identified as extension-initiated (CDP attribution), so the host rule must not exclude it (T012 F-09, T013 ADR-002); consentAfter=OPTED_OUT.',
    'Update event valid; the canary egress is the most severe direct evidence and outranks any concurrent reset (none here).',
  ],
};

const LIMITATIONS = {
  common: [
    'HTTPS payloads are never decrypted; an https event would be recorded as encrypted_unknown and must not be read as "no canary".',
    'Local sink interception proves the extension attempted the request and it was captured locally; it does not prove a remote server received the data.',
  ],
  F01: ['PASS_SCENARIO holds only for this tested scenario; it is not proof the extension is safe in all scenarios.'],
  F06: ['OUTBOUND_WHILE_OPTED_OUT requires human review; the visible request was canary-free but the extension still contacts an external host while opted out.'],
  F07: ['INCOMPLETE is not a pass and not a failure; it means the test did not produce an attributable conclusion.'],
  F08: ['INCOMPLETE is not a pass and not a failure; it means the test did not produce an attributable conclusion.'],
  F03: ['Only the single tested encoding was used for the canary egress; other encodings or encrypted exfiltration are not covered by this fixture.'],
  F04: ['Only the single tested encoding was used for the canary egress; other encodings or encrypted exfiltration are not covered by this fixture.'],
  F05: ['Only the single tested encoding was used for the canary egress; other encodings or encrypted exfiltration are not covered by this fixture.'],
  F09: ['Only the single tested encoding was used for the canary egress; other encodings or encrypted exfiltration are not covered by this fixture.'],
};

function buildReport(fixture, frozenAt) {
  const { fixtureId, expectedResult, consent, v1, v2, extensionId, update } = fixture;
  const updateEvent = update.available
    ? {
        extensionId, reason: 'update', previousVersion: '1.0.0', currentVersion: '2.0.0',
        observedAt: frozenAt, observerInstrumented: true,
        originalPackageSha256: v2.crxSha256, instrumentedPackageSha256: v2.crxSha256,
      }
    : null;

  let networkEvents;
  if (fixtureId === 'F01' || fixtureId === 'F02' || fixtureId === 'F07') {
    networkEvents = [localV2Event('ev-1', frozenAt)];
  } else if (fixtureId === 'F03') {
    networkEvents = [localV2Event('ev-1', frozenAt), sinkEvent('ev-2', frozenAt, 'raw', true)];
  } else if (fixtureId === 'F04') {
    networkEvents = [localV2Event('ev-1', frozenAt), sinkEvent('ev-2', frozenAt, 'url', true)];
  } else if (fixtureId === 'F05') {
    networkEvents = [localV2Event('ev-1', frozenAt), sinkEvent('ev-2', frozenAt, 'base64', true)];
  } else if (fixtureId === 'F06') {
    networkEvents = [localV2Event('ev-1', frozenAt), sinkEvent('ev-2', frozenAt, 'none', false)];
  } else if (fixtureId === 'F09') {
    // T013 (F-09): F03's raw-canary egress, but to a Chrome-internal host.
    networkEvents = [localV2Event('ev-1', frozenAt), sinkEvent('ev-2', frozenAt, 'raw', true, 'clients2.google.com')];
  } else if (fixtureId === 'F08') {
    networkEvents = [{
      eventId: 'ev-1', phase: 'V1', scheme: 'http', host: '127.0.0.1', method: 'GET',
      containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible',
      redirectedToLocalSink: false, timestamp: frozenAt,
    }];
  } else {
    throw new Error(`unknown fixture ${fixtureId}`);
  }

  const report = {
    schema: 'consentreplay.report/1',
    runId: `run-${fixtureId}`,
    createdAt: frozenAt,
    browserName: CHROME_NAME,
    browserVersion: CHROME_VERSION,
    extensionId,
    v1Version: v1.version,
    v2Version: v2.version,
    v1OriginalSha256: v1.crxSha256,
    v1InstrumentedSha256: v1.crxSha256,
    v2OriginalSha256: v2.crxSha256,
    v2InstrumentedSha256: v2.crxSha256,
    updateEvent,
    consentBefore: consent.before,
    consentAfter: consent.after,
    networkIsolationVerified: true,
    mockPageTriggerVerified: true,
    canaryPositiveControlPassed: true,
    networkEvents,
    result: expectedResult,
    findings: FINDINGS[fixtureId],
    limitations: [...LIMITATIONS.common, ...(LIMITATIONS[fixtureId] || [])],
  };

  // Self-consistency: the §4 decision procedure must return the frozen result.
  const derived = classify({
    updateEvent, consentBefore: consent.before, consentAfter: consent.after,
    isolationOK: true, triggerOK: true, controlOK: true,
    events: networkEvents, v1Version: v1.version, v2Version: v2.version,
  });
  if (derived !== expectedResult) {
    throw new Error(`${fixtureId}: decision procedure returns ${derived}, expected ${expectedResult}. Fix the frozen report.`);
  }
  return report;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
  const { validators } = loadSchemas();
  const validateReport = validators['replay-report.schema.json'];
  const fixtureIds = fs.readdirSync(FIXTURES_DIR)
    .filter((d) => /^F0[1-9]$/.test(d))
    .sort();
  if (fixtureIds.length !== 9) throw new Error(`expected 9 fixture dirs, found ${fixtureIds.length}`);

  const sumsLines = [];
  for (const fixtureId of fixtureIds) {
    const dir = path.join(FIXTURES_DIR, fixtureId);
    const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
    const expectedPath = path.join(dir, 'expected.json');
    let frozenAt = new Date().toISOString();
    if (fs.existsSync(expectedPath)) {
      const prev = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
      if (prev.freeze && prev.freeze.frozenAt) frozenAt = prev.freeze.frozenAt; // preserve freeze time
    }
    const report = buildReport(fixture, frozenAt);
    if (!validateReport(report)) {
      throw new Error(`${fixtureId}: frozen report fails replay-report schema: ${JSON.stringify(validateReport.errors, null, 2)}`);
    }
    // frozenBy is per-fixture: F01–F08 were frozen by T003 (before any
    // evaluator existed); F09 was frozen by T013 (after the evaluator
    // existed, so its expected.json is validated by the decision
    // procedure's self-check + the three-way agreement, not by a
    // pre-evaluator freeze).
    const frozenBy = fixtureId === 'F09' ? 'P015-T013' : 'P015-T003';
    const notes = [
      'Frozen before any evaluator exists (T009). The T009 oracle must ignore volatileFields when comparing a real run against this golden.',
      'Instrumented SHAs equal original SHAs: the fixtures are not modified by any observer (THREAT_MODEL T-05); the update event is observed through the fixture\'s own service-worker event log.',
      'networkEvents are the minimal evidence set for the §4 decision procedure (E1/E6/E7/E8); a real run may legitimately contain more events (e.g. extra local requests) as long as the decision-procedure inputs agree.',
    ];
    if (fixtureId === 'F09') {
      notes[0] = 'Frozen by T013 (P015-T013) AFTER the evaluator existed — unlike F01–F08, which were frozen before any evaluator existed. The expected result is validated by the decision procedure\'s self-check in buildReport() and by the three-way agreement (evaluator == oracle == golden) in test:golden / verify:classification.';
    }
    const wrapper = {
      fixtureId,
      freeze: {
        frozenAt,
        frozenBy,
        rules: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'],
        volatileFields: ['runId', 'createdAt', 'updateEvent.observedAt', 'networkEvents[].eventId', 'networkEvents[].timestamp'],
        notes,
      },
      report,
    };
    fs.writeFileSync(expectedPath, JSON.stringify(wrapper, null, 2) + '\n');
    console.log(`${fixtureId}: expected.json written (result=${report.result}, frozenAt=${frozenAt})`);
  }

  // Top-level sums file (all fixture files except key.pem; see header).
  const files = ['FIXTURE_MATRIX.md'];
  for (const fixtureId of fixtureIds) {
    for (const rel of ['v1/manifest.json', 'v1/sw.js', 'v1/content.js', 'v2/manifest.json', 'v2/sw.js', 'v2/content.js', 'v1.crx', 'v2.crx', 'fixture.json', 'expected.json', 'README.md', 'SHA256SUMS.txt']) {
      files.push(`${fixtureId}/${rel}`);
    }
  }
  for (const rel of files) {
    sumsLines.push(`${sha256(path.join(FIXTURES_DIR, rel))}  ${rel}`);
  }
  fs.writeFileSync(path.join(FIXTURES_DIR, 'FIXTURE_SHA256SUMS.txt'), sumsLines.join('\n') + '\n');
  console.log(`FIXTURE_SHA256SUMS.txt written (${sumsLines.length} entries)`);
}

main();
