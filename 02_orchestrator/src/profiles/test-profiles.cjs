'use strict';
/**
 * P015-T005 profile unit tests (no Chrome, no network).
 * Usage: node 02_orchestrator/src/profiles/test-profiles.cjs
 * Exit code: 0 = all pass; 1 = any failure.
 */
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const { createRunProfile, writeExternalExtensionConfig, profileHasVersion, removeProfile, verifyProfileRemoved } = require('./index.cjs');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    failed++;
    failures.push(name);
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}

test('createRunProfile returns a fresh empty directory with a profileId', () => {
  const p = createRunProfile({});
  assert.ok(fs.existsSync(p.profileDir), 'profile dir exists');
  assert.ok(fs.statSync(p.profileDir).isDirectory(), 'is a directory');
  assert.ok(/^prof-[0-9a-f]{8}$/.test(p.profileId), `profileId shape: ${p.profileId}`);
  assert.strictEqual(fs.readdirSync(p.profileDir).length, 0, 'fresh profile is empty');
  assert.ok(Array.isArray(p.cleanupLog) && p.cleanupLog.length === 1 && p.cleanupLog[0].action === 'create');
  removeProfile(p.profileDir);
});

test('two profiles are distinct directories with distinct ids', () => {
  const a = createRunProfile({});
  const b = createRunProfile({});
  assert.notStrictEqual(a.profileDir, b.profileDir);
  assert.notStrictEqual(a.profileId, b.profileId);
  removeProfile(a.profileDir);
  removeProfile(b.profileDir);
});

test('writeExternalExtensionConfig writes the exact update URL', () => {
  const p = createRunProfile({});
  const file = writeExternalExtensionConfig(p.profileDir, 'abcdefghijklmnop', 'http://127.0.0.1:8901/update.xml');
  assert.strictEqual(file, path.join(p.profileDir, 'External Extensions', 'abcdefghijklmnop.json'));
  const body = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(body.external_update_url, 'http://127.0.0.1:8901/update.xml');
  removeProfile(p.profileDir);
});

test('profileHasVersion detects a staged/installed version dir', () => {
  const p = createRunProfile({});
  assert.strictEqual(profileHasVersion(p.profileDir, 'abcdefghijklmnop', '1.0.0'), false);
  fs.mkdirSync(path.join(p.profileDir, 'Default', 'Extensions', 'abcdefghijklmnop', '2.0.0_0'), { recursive: true });
  fs.writeFileSync(path.join(p.profileDir, 'Default', 'Extensions', 'abcdefghijklmnop', '2.0.0_0', 'manifest.json'), '{}');
  assert.strictEqual(profileHasVersion(p.profileDir, 'abcdefghijklmnop', '2.0.0'), true);
  assert.strictEqual(profileHasVersion(p.profileDir, 'abcdefghijklmnop', '1.0.0'), false);
  removeProfile(p.profileDir);
});

test('removeProfile removes the directory and is safe to call twice', () => {
  const p = createRunProfile({});
  fs.writeFileSync(path.join(p.profileDir, 'junk.txt'), 'x');
  const r1 = removeProfile(p.profileDir);
  assert.strictEqual(r1.removed, true);
  assert.strictEqual(verifyProfileRemoved(p.profileDir), true);
  const r2 = removeProfile(p.profileDir);
  assert.strictEqual(r2.removed, true, 'second removal of a missing dir is a no-op success');
});

test('removeProfile never removes a path outside its own profile (guard: refuses empty path)', () => {
  const r = removeProfile('');
  assert.strictEqual(r.removed, false);
});

console.log(`\ntest:profiles — ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log(`FAILURES: ${failures.join(', ')}`);
  process.exit(1);
}
process.exit(0);
