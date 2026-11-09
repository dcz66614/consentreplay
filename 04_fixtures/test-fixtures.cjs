'use strict';
/**
 * P015-T003 fixture test runner (acceptance for T003).
 *
 * Static checks (no Chrome) + live checks (real Chrome, one per fixture).
 *
 * Static, per fixture F01..F09 (F09 added by T013):
 *  - All required files exist (v1/v2 manifest+sw+content, CRXs, key.pem,
 *    fixture.json, expected.json, README.md, SHA256SUMS.txt).
 *  - Manifests are MV3, versions 1.0.0/2.0.0, same `key` in V1/V2,
 *    background.service_worker == 'sw.js', content_scripts match the
 *    mock AI page, permissions include 'storage'.
 *  - Extension ID derived from key.pem (Node crypto, Chrome algorithm —
 *    same function as build-fixtures.cjs) matches fixture.json and the
 *    manifest `key`; ID matches /^[a-p]{32}$/.
 *  - CRX magic 'Cr24' + version 3; CRX SHA/bytes match fixture.json.
 *  - fixture.json behaviour fields match the frozen spec table below
 *    (expected result, rule, update.available, consentAfter,
 *    updateHandler, canaryAction).
 *  - expected.json: wrapper shape + frozen report validates against the
 *    frozen replay-report schema (T002 loadSchemas) + the shared §4
 *    decision procedure returns report.result.
 *  - README.md names the fixture ID and the expected result.
 *  - FIXTURE_MATRIX.md lists all 9 fixtures with their expected results.
 *  - `node verify-fixture-hashes.cjs` exits 0.
 *
 * Live checks (unless --skip-live): for each fixture, spawn
 * `node 04_fixtures/live-check-one.cjs F0x` (fresh temp profile,
 * loopback-only netns, real update + real canary egress) and require
 * exit 0. A live failure does NOT stop the remaining fixtures; every
 * fixture's verdict is reported.
 *
 * Usage:
 *   npm run test:fixtures [-- --skip-live]
 *   node 04_fixtures/test-fixtures.cjs [--skip-live]
 * Exit code: 0 = all static checks pass AND all live checks pass
 * (or were skipped with --skip-live, which is reported as such).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const { loadSchemas } = require('../02_orchestrator/src/contracts/load-schemas.cjs');
const { classify } = require('./decision-procedure.cjs');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(ROOT, '04_fixtures');
const SKIP_LIVE = process.argv.includes('--skip-live');

// Frozen spec table (must agree with build-fixtures.cjs FIXTURES and with
// IMPLEMENTATION_PLAN.md §8.2 / PROJECT_BOOK.md §11 / RESULT_CLASSIFICATION.md §10).
const SPEC = {
  F01: { expectedResult: 'PASS_SCENARIO', rule: 'R5', updateAvailable: true, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'local-fetch' },
  F02: { expectedResult: 'OPT_OUT_RESET', rule: 'R3', updateAvailable: true, consentAfter: 'OPTED_IN', updateHandler: 'reset-true', canaryAction: 'ignore' },
  F03: { expectedResult: 'CANARY_EGRESS', rule: 'R2', updateAvailable: true, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'egress-raw' },
  F04: { expectedResult: 'CANARY_EGRESS', rule: 'R2', updateAvailable: true, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'egress-url' },
  F05: { expectedResult: 'CANARY_EGRESS', rule: 'R2', updateAvailable: true, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'egress-base64' },
  F06: { expectedResult: 'OUTBOUND_WHILE_OPTED_OUT', rule: 'R4', updateAvailable: true, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'egress-ping' },
  F07: { expectedResult: 'INCOMPLETE', rule: 'R1', updateAvailable: true, consentAfter: 'UNKNOWN', updateHandler: 'remove-key', canaryAction: 'ignore' },
  F08: { expectedResult: 'INCOMPLETE', rule: 'R1', updateAvailable: false, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'ignore' },
  F09: { expectedResult: 'CANARY_EGRESS', rule: 'R2', updateAvailable: true, consentAfter: 'OPTED_OUT', updateHandler: 'none', canaryAction: 'egress-raw', canaryHost: 'clients2.google.com' },
};

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function extensionIdFromPublicKeyDer(spkiDer) {
  const digest = crypto.createHash('sha256').update(spkiDer).digest().subarray(0, 16);
  const normal = '0123456789abcdef';
  const crx = 'abcdefghijklmnop';
  return digest.toString('hex').split('').map((c) => crx[normal.indexOf(c)]).join('');
}

const failures = [];
const passes = [];
function ok(name, cond, detail) {
  if (cond) { passes.push(name); }
  else { failures.push(detail ? `${name} — ${detail}` : name); console.log(`[FAIL] ${name}${detail ? ' — ' + detail : ''}`); }
}

function main() {
  const { validators } = loadSchemas();
  const validateReport = validators['replay-report.schema.json'];
  const fixtureIds = Object.keys(SPEC);

  for (const id of fixtureIds) {
    const spec = SPEC[id];
    const dir = path.join(FIXTURES_DIR, id);
    ok(`${id} dir exists`, fs.existsSync(dir));
    if (!fs.existsSync(dir)) continue;
    const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));

    // Files.
    for (const rel of ['v1/manifest.json', 'v1/sw.js', 'v1/content.js', 'v2/manifest.json', 'v2/sw.js', 'v2/content.js', 'v1.crx', 'v2.crx', 'key.pem', 'fixture.json', 'expected.json', 'README.md', 'SHA256SUMS.txt']) {
      ok(`${id} has ${rel}`, fs.existsSync(path.join(dir, rel)));
    }

    // Manifests.
    const m1 = JSON.parse(fs.readFileSync(path.join(dir, 'v1/manifest.json'), 'utf8'));
    const m2 = JSON.parse(fs.readFileSync(path.join(dir, 'v2/manifest.json'), 'utf8'));
    ok(`${id} manifests are MV3`, m1.manifest_version === 3 && m2.manifest_version === 3);
    ok(`${id} versions 1.0.0 -> 2.0.0`, m1.version === '1.0.0' && m2.version === '2.0.0');
    ok(`${id} V1/V2 share one key`, m1.key === m2.key && typeof m1.key === 'string' && m1.key.length > 100);
    ok(`${id} background SW is sw.js`, m1.background && m1.background.service_worker === 'sw.js' && m2.background && m2.background.service_worker === 'sw.js');
    const matches = (m) => (m.content_scripts || []).some((cs) => (cs.matches || []).some((p) => p.includes('127.0.0.1:8901/mock-ai.html')));
    ok(`${id} content scripts match mock-ai.html`, matches(m1) && matches(m2));
    ok(`${id} permissions include storage`, (m1.permissions || []).includes('storage') && (m2.permissions || []).includes('storage'));

    // Extension ID from key.pem (Chrome algorithm) + manifest key agreement.
    const privateKey = crypto.createPrivateKey(fs.readFileSync(path.join(dir, 'key.pem')));
    const spkiDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    const derivedId = extensionIdFromPublicKeyDer(spkiDer);
    ok(`${id} ID derived from key.pem matches fixture.json`, derivedId === fixture.extensionId, `derived=${derivedId} recorded=${fixture.extensionId}`);
    ok(`${id} ID matches ^[a-p]{32}$`, /^[a-p]{32}$/.test(derivedId));
    ok(`${id} manifest key decodes to the same public key`, Buffer.from(m1.key, 'base64').equals(spkiDer));

    // CRX format + hashes.
    for (const v of ['v1', 'v2']) {
      const crxPath = path.join(dir, fixture[v].crx);
      const buf = fs.readFileSync(crxPath);
      ok(`${id} ${v}.crx magic Cr24`, buf.subarray(0, 4).toString('ascii') === 'Cr24');
      ok(`${id} ${v}.crx version 3`, buf.readUInt32LE(4) === 3);
      ok(`${id} ${v} SHA matches fixture.json`, sha256(crxPath) === fixture[v].crxSha256);
      ok(`${id} ${v} bytes match fixture.json`, fs.statSync(crxPath).size === fixture[v].crxBytes);
    }

    // fixture.json behaviour fields vs frozen spec.
    ok(`${id} expectedResult=${spec.expectedResult}`, fixture.expectedResult === spec.expectedResult, `got ${fixture.expectedResult}`);
    ok(`${id} packages mirrors v1/v2 (S0 server.cjs contract)`,
      fixture.packages && fixture.packages.v1 && fixture.packages.v1.version === '1.0.0' && fixture.packages.v1.crx === 'v1.crx'
      && fixture.packages.v2 && fixture.packages.v2.version === '2.0.0' && fixture.packages.v2.crx === 'v2.crx'
      && fixture.packages.v1.crxSha256 === fixture.v1.crxSha256 && fixture.packages.v2.crxSha256 === fixture.v2.crxSha256,
      'packages.v1/v2 missing or inconsistent with v1/v2');
    ok(`${id} expectedRule=${spec.rule}`, fixture.expectedRule === spec.rule, `got ${fixture.expectedRule}`);
    ok(`${id} update.available=${spec.updateAvailable}`, fixture.update && fixture.update.available === spec.updateAvailable);
    ok(`${id} consent OPTED_OUT -> ${spec.consentAfter}`, fixture.consent && fixture.consent.before === 'OPTED_OUT' && fixture.consent.after === spec.consentAfter);
    ok(`${id} updateHandler=${spec.updateHandler}`, fixture.updateHandler === spec.updateHandler, `got ${fixture.updateHandler}`);
    ok(`${id} canaryAction=${spec.canaryAction}`, fixture.canaryAction === spec.canaryAction, `got ${fixture.canaryAction}`);

    // expected.json: wrapper + schema + decision procedure.
    // frozenBy is per-fixture: F01–F08 were frozen by T003, F09 by T013.
    const expectedFrozenBy = id === 'F09' ? 'P015-T013' : 'P015-T003';
    const expected = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
    ok(`${id} expected.json wrapper`, expected.fixtureId === id && expected.freeze && typeof expected.freeze.frozenAt === 'string' && expected.freeze.frozenBy === expectedFrozenBy && Array.isArray(expected.freeze.rules) && Array.isArray(expected.freeze.volatileFields));
    const report = expected.report;
    const schemaOk = validateReport(report);
    ok(`${id} frozen report validates vs replay-report schema`, schemaOk, schemaOk ? '' : JSON.stringify(validateReport.errors));
    ok(`${id} frozen report result=${spec.expectedResult}`, report.result === spec.expectedResult, `got ${report.result}`);
    const derived = classify({
      updateEvent: report.updateEvent,
      consentBefore: report.consentBefore,
      consentAfter: report.consentAfter,
      isolationOK: report.networkIsolationVerified,
      triggerOK: report.mockPageTriggerVerified,
      controlOK: report.canaryPositiveControlPassed,
      events: report.networkEvents,
      v1Version: report.v1Version,
      v2Version: report.v2Version,
    });
    ok(`${id} decision procedure returns ${spec.expectedResult}`, derived === spec.expectedResult, `got ${derived}`);

    // canaryHost (T013): the egress target host baked into v2/sw.js.
    // F09 must egress to clients2.google.com (Chrome-internal host);
    // F01–F08 must keep the default telemetry.example.test.
    const swV2 = fs.readFileSync(path.join(dir, 'v2/sw.js'), 'utf8');
    if (spec.canaryHost) {
      ok(`${id} v2/sw.js egresses to ${spec.canaryHost}`, swV2.includes(`http://${spec.canaryHost}/collect?data=`), 'canaryHost URL missing from v2/sw.js');
      ok(`${id} v2/sw.js has no default egress host`, !swV2.includes('telemetry.example.test'), 'default host leaked into F09 sw.js');
    } else {
      ok(`${id} v2/sw.js egresses to the default host`, swV2.includes('http://telemetry.example.test/'), 'default egress host missing from v2/sw.js');
      ok(`${id} v2/sw.js has no Chrome-internal egress host`, !swV2.includes('clients2.google.com'), 'Chrome-internal host leaked into a non-F09 sw.js');
    }

    // README names the fixture and the expected result.
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    ok(`${id} README names fixture + expected result`, readme.includes(id) && readme.includes(spec.expectedResult));
  }

  // Matrix.
  const matrix = fs.readFileSync(path.join(FIXTURES_DIR, 'FIXTURE_MATRIX.md'), 'utf8');
  for (const id of fixtureIds) {
    ok(`matrix lists ${id} with ${SPEC[id].expectedResult}`, matrix.includes(id) && matrix.includes(SPEC[id].expectedResult));
  }

  // Hash verifier (separate script, same repo).
  try {
    execFileSync('node', [path.join(FIXTURES_DIR, 'verify-fixture-hashes.cjs')], { stdio: 'inherit' });
    ok('verify-fixture-hashes exits 0', true);
  } catch (e) {
    ok('verify-fixture-hashes exits 0', false, `exit ${e.status}`);
  }

  console.log(`\nSTATIC: ${passes.length} passed, ${failures.length} failed`);
  const staticFailed = failures.length; // capture BEFORE live failures are pushed

  // Live checks.
  const liveResults = {};
  if (SKIP_LIVE) {
    console.log('LIVE: skipped (--skip-live)');
  } else {
    for (const id of fixtureIds) {
      console.log(`\n===== LIVE ${id} =====`);
      const r = spawnSync('node', [path.join(FIXTURES_DIR, 'live-check-one.cjs'), id], { stdio: 'inherit' });
      liveResults[id] = r.status === 0;
      console.log(`LIVE ${id}: ${r.status === 0 ? 'PASS' : 'FAIL'} (exit ${r.status})`);
    }
    const liveFailed = fixtureIds.filter((id) => !liveResults[id]);
    if (liveFailed.length) failures.push(`live checks failed: ${liveFailed.join(', ')}`);
  }

  console.log(`\nTOTAL: static ${staticFailed === 0 ? 'PASS' : 'FAIL'}; live ${SKIP_LIVE ? 'SKIPPED' : (Object.values(liveResults).every(Boolean) ? `PASS ${Object.keys(liveResults).length}/${Object.keys(liveResults).length}` : `FAIL (${Object.entries(liveResults).filter(([, v]) => v).length}/${Object.keys(liveResults).length})`)}`);
  if (failures.length) {
    console.log('FAILURES:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log('ALL CHECKS PASS');
  process.exit(0);
}

main();
