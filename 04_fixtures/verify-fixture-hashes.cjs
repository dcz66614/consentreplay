'use strict';
/**
 * P015-T003 fixture hash verifier.
 *
 * Verifies, without touching Chrome:
 *  1. Every entry in 04_fixtures/FIXTURE_SHA256SUMS.txt: file exists and
 *     SHA-256 matches (sha256sum -c equivalent, but with an explicit
 *     failure list).
 *  2. Every per-fixture SHA256SUMS.txt (v1.crx / v2.crx lines).
 *  3. Every fixture.json: v1/v2 crxSha256 + crxBytes match the CRX files
 *     on disk, and every sourceFiles SHA matches the source file on disk.
 *
 * Usage: node 04_fixtures/verify-fixture-hashes.cjs
 * Exit code: 0 = all hashes match; 1 = any mismatch/missing file.
 * key.pem is deliberately NOT hashed (see generate-expected.cjs header);
 * its integrity is covered by the extension-ID derivation check in
 * test:fixtures.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(ROOT, '04_fixtures');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
  const failures = [];
  let checked = 0;

  // 1. Top-level sums file.
  const sumsPath = path.join(FIXTURES_DIR, 'FIXTURE_SHA256SUMS.txt');
  if (!fs.existsSync(sumsPath)) {
    console.log('FAIL: FIXTURE_SHA256SUMS.txt missing');
    process.exit(1);
  }
  for (const line of fs.readFileSync(sumsPath, 'utf8').split('\n').filter(Boolean)) {
    const m = line.match(/^([0-9a-f]{64})  (.+)$/);
    if (!m) { failures.push(`malformed sums line: ${line}`); continue; }
    const [, want, rel] = m;
    const file = path.join(FIXTURES_DIR, rel);
    if (!fs.existsSync(file)) { failures.push(`missing file listed in sums: ${rel}`); continue; }
    checked++;
    if (sha256(file) !== want) failures.push(`SHA mismatch: ${rel}`);
  }
  console.log(`top-level sums: ${checked} files checked`);

  // 2 + 3. Per-fixture checks.
  const fixtureIds = fs.readdirSync(FIXTURES_DIR).filter((d) => /^F0[1-9]$/.test(d)).sort();
  if (fixtureIds.length !== 9) failures.push(`expected 9 fixture dirs, found ${fixtureIds.length}`);
  for (const id of fixtureIds) {
    const dir = path.join(FIXTURES_DIR, id);
    const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
    // Per-fixture sums (CRX only).
    const local = path.join(dir, 'SHA256SUMS.txt');
    if (!fs.existsSync(local)) { failures.push(`${id}: SHA256SUMS.txt missing`); continue; }
    for (const line of fs.readFileSync(local, 'utf8').split('\n').filter(Boolean)) {
      const m = line.match(/^([0-9a-f]{64})  (.+)$/);
      if (!m) { failures.push(`${id}: malformed SHA256SUMS.txt line: ${line}`); continue; }
      const [, want, rel] = m;
      const file = path.join(dir, rel);
      if (!fs.existsSync(file)) { failures.push(`${id}: missing file listed in SHA256SUMS.txt: ${rel}`); continue; }
      checked++;
      if (sha256(file) !== want) failures.push(`${id}: SHA mismatch: ${rel}`);
    }
    // fixture.json CRX SHAs + sizes.
    for (const v of ['v1', 'v2']) {
      const crx = path.join(dir, fixture[v].crx);
      if (!fs.existsSync(crx)) { failures.push(`${id}: ${fixture[v].crx} missing`); continue; }
      checked++;
      if (sha256(crx) !== fixture[v].crxSha256) failures.push(`${id}: fixture.json ${v} crxSha256 mismatch`);
      if (fs.statSync(crx).size !== fixture[v].crxBytes) failures.push(`${id}: fixture.json ${v} crxBytes mismatch`);
    }
    // fixture.json source SHAs.
    for (const [rel, want] of Object.entries(fixture.sourceFiles || {})) {
      const file = path.join(dir, rel);
      if (!fs.existsSync(file)) { failures.push(`${id}: source file missing: ${rel}`); continue; }
      checked++;
      if (sha256(file) !== want) failures.push(`${id}: fixture.json sourceFiles SHA mismatch: ${rel}`);
    }
  }

  if (failures.length) {
    console.log(`FAIL: ${failures.length} hash problem(s) (${checked} files checked):`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(`OK: all hashes match (${checked} files checked)`);
  process.exit(0);
}

main();
