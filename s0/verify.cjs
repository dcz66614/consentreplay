#!/usr/bin/env node
/**
 * P015-T001 S0 verifier: independently re-checks the evidence produced by
 * s0/run.cjs. Reads only the evidence files (no browser, no servers).
 * Verifies all 9 S0 conditions across all runs + SHA-256 of fixture CRXs.
 * Exits 0 only if every check passes.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const EVID = path.join(ROOT, '07_evidence', 's0');
const FIX = path.join(ROOT, '04_fixtures', 's0-minimal');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function main() {
  const runs = [1, 2, 3].map((i) => {
    const p = path.join(EVID, `run-${i}.json`);
    return fs.existsSync(p) ? readJson(p) : null;
  });
  check('3 run evidence files present', runs.every(Boolean), runs.map((r) => (r ? r.runId : 'missing')).join(','));

  const fixture = JSON.parse(fs.readFileSync(path.join(FIX, 'fixture.json'), 'utf8'));
  const crxOk = Object.values(fixture.packages).every((p) => {
    const f = path.join(FIX, p.crx);
    return fs.existsSync(f) && crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === p.crxSha256;
  });
  check('fixture CRX SHA-256 match fixture.json', crxOk);

  const versions = JSON.parse(fs.readFileSync(path.join(EVID, 'versions.json'), 'utf8'));
  check('versions.json records chromium + playwright', !!versions.chromium && !!versions.playwrightCore, `${versions.chromium} / playwright-core ${versions.playwrightCore}`);

  const proof = fs.readFileSync(path.join(EVID, 's0-firewall-or-network-proof.txt'), 'utf8');
  check('isolation proof: no non-loopback interface', proof.includes('non-loopback interfaces: (none)'));
  check('isolation proof: external IPv4 attempt failed', /external IPv4 attempt[\s\S]*?FAILED:/.test(proof));
  check('isolation proof: external HTTPS attempt failed', /external HTTPS attempt[\s\S]*?FAILED:/.test(proof));
  check('isolation proof: loopback control succeeded', /loopback control[\s\S]*?ok http=200/.test(proof));
  check('isolation proof: proxy upstream attempts = 0', proof.includes('upstream connection attempts by sink proxy: 0'));

  runs.forEach((r, idx) => {
    if (!r) return;
    const n = idx + 1;
    check(`run-${n}: run passed`, r.passed === true);
    check(`run-${n}: V1 installed (dir on disk)`, r.steps.v1OnDisk === true);
    check(`run-${n}: consent before = false (OPTED_OUT)`, r.steps.consentBefore === false, JSON.stringify(r.steps.consentBefore));
    check(`run-${n}: update event reason=update`, r.steps.updateEvent && r.steps.updateEvent.reason === 'update', JSON.stringify(r.steps.updateEvent && r.steps.updateEvent.reason));
    check(`run-${n}: update event previousVersion=1.0.0`, r.steps.updateEvent && r.steps.updateEvent.previousVersion === '1.0.0', JSON.stringify(r.steps.updateEvent && r.steps.updateEvent.previousVersion));
    check(`run-${n}: update event version=2.0.0`, r.steps.updateEvent && r.steps.updateEvent.version === '2.0.0', JSON.stringify(r.steps.updateEvent && r.steps.updateEvent.version));
    check(`run-${n}: V2 installed (dir on disk)`, r.steps.v2OnDisk === true);
    check(`run-${n}: consent after = false (preserved)`, r.steps.consentAfter === false, JSON.stringify(r.steps.consentAfter));
    check(`run-${n}: raw canary captured by sink`, r.steps.canaryRawCaptured === true);
    check(`run-${n}: egress event recorded`, !!r.steps.egressEvent && Array.isArray(r.steps.egressEvent.results) && r.steps.egressEvent.results.length === 3);
    check(`run-${n}: proxy upstream attempts = 0`, r.steps.proxyUpstreamAttempts === 0);
  });

  const allOk = checks.every((c) => c.ok);
  console.log(allOk ? 'S0 VERIFY: ALL CHECKS PASS' : 'S0 VERIFY: FAILURES PRESENT');
  process.exit(allOk ? 0 : 1);
}

main();
