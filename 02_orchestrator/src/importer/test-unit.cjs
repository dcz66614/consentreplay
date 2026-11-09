'use strict';
/**
 * P015-T004 `npm run test:unit [-- importer|manifest]`.
 *
 * Unit tests for PackageImporter / ManifestReader / PackageIdentityVerifier /
 * CRX parsing, run against the REAL T003 fixtures (04_fixtures/F01..F08)
 * plus synthetic packages built in-memory / in a temp dir.
 *
 * Conventions (same as T002 test-contracts / T003 test-fixtures):
 *   - PASS/FAIL lines with a counter summary; exit code non-zero on ANY failure.
 *   - No network, no model calls. Temp dirs live under os.tmpdir() and are
 *     removed in `finally`. The fixtures under 04_fixtures/ are read-only
 *     here and are never modified.
 *   - The importer itself never writes to disk; only this test file creates
 *     (and cleans up) temp files.
 *
 * Usage:
 *   npm run test:unit              # all importer unit tests
 *   npm run test:unit -- importer # importer + identity + CRX tests only
 *   npm run test:unit -- manifest # ManifestReader tests only
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { zipSync } = require('fflate');
const {
  importPackage, readManifest, parseChromeVersion, compareVersions,
  deriveExtensionId, verifyPair, parseCrx, ImporterError,
} = require('./index.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURES = path.join(ROOT, '04_fixtures');

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, label, detail) {
  if (cond) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function expectCode(fn, code, label) {
  try {
    fn();
    check(false, label, `expected ImporterError ${code}, but no error was thrown`);
  } catch (e) {
    check(e instanceof ImporterError && e.code === code, label, `expected ${code}, got ${e && e.code ? e.code : String(e)}`);
  }
}

function readFixtureJson(id) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, id, 'fixture.json'), 'utf8'));
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// --- Minimal protobuf encoder (test-only) for crafting CRX headers. ---
function pbVarint(n) {
  const out = [];
  let v = n;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return Buffer.from(out);
}
function pbBytes(fieldNo, bytes) {
  return Buffer.concat([pbVarint((fieldNo << 3) | 2), pbVarint(bytes.length), Buffer.from(bytes)]);
}
/** Build a minimal CRX3 file: header(proof + signed data) + embedded ZIP.
 *  Uses Chrome's real layout: proof in field 2, signed_header_data in
 *  field 10000 (see crx.cjs). */
function buildMinimalCrx(publicKeyDer, crxIdBytes, zipBytes) {
  const proof = Buffer.concat([pbBytes(1, publicKeyDer), pbBytes(2, Buffer.from('testsig'))]);
  const signedData = pbBytes(1, crxIdBytes);
  const header = Buffer.concat([pbBytes(2, proof), pbBytes(10000, signedData)]);
  const out = Buffer.alloc(12 + header.length + zipBytes.length);
  out.write('Cr24', 0, 'ascii');
  out.writeUInt32LE(3, 4);
  out.writeUInt32LE(header.length, 8);
  header.copy(out, 12);
  Buffer.from(zipBytes).copy(out, 12 + header.length);
  return out;
}

function minimalManifest(keyBase64, version) {
  return JSON.stringify({
    manifest_version: 3,
    name: 'Test Extension',
    version: version || '1.0.0',
    key: keyBase64,
    permissions: ['storage'],
    background: { service_worker: 'sw.js' },
  });
}

// ---------------------------------------------------------------------------
// Importer + identity + CRX tests (filter: importer)
// ---------------------------------------------------------------------------
function testImporter() {
  console.log('--- importer / identity / CRX ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-t004-importer-'));
  try {
    const f01 = readFixtureJson('F01');
    const f01KeyDer = Buffer.from(JSON.parse(fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'manifest.json'), 'utf8')).key, 'base64');

    // 1. Directory import of a real fixture.
    const v1dir = importPackage(path.join(FIXTURES, 'F01', 'v1'));
    check(v1dir.sourceType === 'directory', 'importer: F01 v1 directory sourceType');
    check(v1dir.manifest.name === 'ConsentReplay Fixture F01', 'importer: F01 v1 manifest name');
    check(v1dir.manifest.version === '1.0.0', 'importer: F01 v1 manifest version');
    check(v1dir.manifest.serviceWorker === 'sw.js', 'importer: F01 v1 service worker');
    check(v1dir.identity.stable === true && v1dir.identity.id === f01.extensionId, 'importer: F01 v1 identity from manifest key', `got ${v1dir.identity.id}`);
    check(v1dir.files.has('manifest.json') && v1dir.files.has('sw.js') && v1dir.files.has('content.js'), 'importer: F01 v1 files present');
    check(v1dir.filesSha256.get('v1/manifest.json') === undefined, 'importer: file keys are package-relative');
    // Directory tree hash is deterministic and content-bound.
    const v1dir2 = importPackage(path.join(FIXTURES, 'F01', 'v1'));
    check(v1dir2.originalSha256 === v1dir.originalSha256, 'importer: directory tree hash is deterministic');
    check(v1dir.filesSha256.get('manifest.json') === f01.sourceFiles['v1/manifest.json'], 'importer: per-file SHA matches fixture.json', `got ${v1dir.filesSha256.get('manifest.json')}`);

    // 2. CRX import of a real fixture; original SHA must equal the frozen one.
    const v1crx = importPackage(path.join(FIXTURES, 'F01', 'v1.crx'));
    check(v1crx.sourceType === 'crx', 'importer: F01 v1.crx sourceType');
    check(v1crx.originalSha256 === f01.v1.crxSha256, 'importer: F01 v1.crx original SHA equals frozen fixture.json SHA');
    check(v1crx.crxPublicKey !== null && v1crx.crxPublicKey.equals(f01KeyDer), 'importer: F01 v1.crx header public key equals manifest key');
    check(v1crx.identity.id === f01.extensionId, 'importer: F01 v1.crx identity from header key');
    const v2crx = importPackage(path.join(FIXTURES, 'F01', 'v2.crx'));
    check(v2crx.originalSha256 === f01.v2.crxSha256, 'importer: F01 v2.crx original SHA equals frozen fixture.json SHA');
    check(v2crx.manifest.version === '2.0.0', 'importer: F01 v2.crx manifest version');

    // 3. ZIP import (built in-memory from the fixture dir, then written to tmp).
    const zipBytes = Buffer.from(zipSync({
      'manifest.json': fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'manifest.json')),
      'sw.js': fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'sw.js')),
      'content.js': fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'content.js')),
    }));
    const zipPath = path.join(tmpRoot, 'f01-v1.zip');
    fs.writeFileSync(zipPath, zipBytes);
    const v1zip = importPackage(zipPath);
    check(v1zip.sourceType === 'zip', 'importer: ZIP sourceType');
    check(v1zip.originalSha256 === sha256Hex(zipBytes), 'importer: ZIP original SHA is the file-bytes SHA');
    check(v1zip.identity.id === f01.extensionId, 'importer: ZIP identity from manifest key');
    check(v1zip.manifest.version === '1.0.0', 'importer: ZIP manifest version');

    // 4. verifyPair on all 8 real fixtures (dir + CRX + ZIP mixes).
    const ids = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08'];
    for (const id of ids) {
      const fx = readFixtureJson(id);
      const a = importPackage(path.join(FIXTURES, id, 'v1'));
      const b = importPackage(path.join(FIXTURES, id, 'v2.crx'));
      const verdict = verifyPair(a, b);
      check(verdict.ok === true && verdict.status === 'MATCH' && verdict.extensionId === fx.extensionId,
        `identity: ${id} V1 dir + V2 CRX verifyPair MATCH`, JSON.stringify(verdict.error || verdict.status));
      check(verdict.v1Version === '1.0.0' && verdict.v2Version === '2.0.0', `identity: ${id} versions 1.0.0 -> 2.0.0`);
      const c = importPackage(path.join(FIXTURES, id, 'v1.crx'));
      const d = importPackage(path.join(FIXTURES, id, 'v2'));
      check(verifyPair(c, d).ok === true, `identity: ${id} V1 CRX + V2 dir verifyPair MATCH`);
    }

    // 5. Mismatch / ordering failures are verdicts, not crashes.
    const f02v2 = importPackage(path.join(FIXTURES, 'F02', 'v2.crx'));
    const mm = verifyPair(v1dir, f02v2);
    check(mm.ok === false && mm.status === 'IDENTITY_MISMATCH', 'identity: F01 V1 vs F02 V2 is IDENTITY_MISMATCH');
    const rev = verifyPair(v2crx, v1crx);
    check(rev.ok === false && rev.status === 'VERSION_NOT_INCREASING', 'identity: V2 -> V1 is VERSION_NOT_INCREASING');
    const same = verifyPair(v1dir, v1dir);
    check(same.ok === false && same.status === 'VERSION_NOT_INCREASING', 'identity: same version twice is VERSION_NOT_INCREASING');

    // 6. Unstable ID: manifest without a key.
    const noKeyDir = path.join(tmpRoot, 'nokey');
    fs.mkdirSync(noKeyDir);
    fs.writeFileSync(path.join(noKeyDir, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'No Key', version: '1.0.0',
      background: { service_worker: 'sw.js' },
    }));
    fs.writeFileSync(path.join(noKeyDir, 'sw.js'), '/* empty */');
    const noKey = importPackage(noKeyDir);
    check(noKey.identity.stable === false && noKey.identity.id === null, 'identity: manifest without key is unstable');
    const noKey2Dir = path.join(tmpRoot, 'nokey2');
    fs.mkdirSync(noKey2Dir);
    fs.writeFileSync(path.join(noKey2Dir, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'No Key 2', version: '2.0.0',
      background: { service_worker: 'sw.js' },
    }));
    fs.writeFileSync(path.join(noKey2Dir, 'sw.js'), '/* empty */');
    const unstable = verifyPair(noKey, importPackage(noKey2Dir));
    check(unstable.ok === false && unstable.status === 'UPDATE_ID_UNSTABLE', 'identity: two keyless packages are UPDATE_ID_UNSTABLE, not a forced match');

    // 7. CRX parsing edge cases.
    const crxBytes = fs.readFileSync(path.join(FIXTURES, 'F01', 'v1.crx'));
    const parsed = parseCrx(crxBytes);
    check(parsed.version === 3, 'crx: version 3');
    check(parsed.crxIdBytes !== null && parsed.crxIdBytes.length === 16, 'crx: signed-header crx_id is 16 bytes');
    check(parsed.crxIdBytes !== null && parsed.crxIdBytes.equals(crypto.createHash('sha256').update(parsed.publicKey).digest().subarray(0, 16)),
      'crx: crx_id equals first 16 bytes of SHA-256(public key)');
    check(parsed.keyAlgorithm === 'rsa', 'crx: key algorithm sniffed from DER OID is rsa');
    check(parsed.zipData.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004', 'crx: embedded ZIP payload present');
    check(deriveExtensionId(parsed.publicKey) === f01.extensionId, 'crx: ID derived from header public key equals fixture ID');
    const badMagic = Buffer.from(crxBytes);
    badMagic.write('XXXX', 0, 'ascii');
    expectCode(() => parseCrx(badMagic), 'CRX_BAD_MAGIC', 'crx: bad magic rejected');
    const badVersion = Buffer.from(crxBytes);
    badVersion.writeUInt32LE(2, 4);
    expectCode(() => parseCrx(badVersion), 'CRX_UNSUPPORTED_VERSION', 'crx: version 2 rejected');
    expectCode(() => parseCrx(crxBytes.subarray(0, 20)), 'CRX_TRUNCATED', 'crx: truncated header rejected');
    expectCode(() => parseCrx(Buffer.alloc(0)), 'CRX_BAD_MAGIC', 'crx: empty file rejected');

    // 8. Crafted CRX: correct crx_id imports fine; wrong crx_id is rejected.
    const goodZip = Buffer.from(zipSync({ 'manifest.json': Buffer.from(minimalManifest(f01KeyDer.toString('base64'), '1.0.0')), 'sw.js': Buffer.from('/* sw */') }));
    const goodId = crypto.createHash('sha256').update(f01KeyDer).digest().subarray(0, 16);
    const goodCrxPath = path.join(tmpRoot, 'good.crx');
    fs.writeFileSync(goodCrxPath, buildMinimalCrx(f01KeyDer, Buffer.from(goodId), goodZip));
    const goodCrx = importPackage(goodCrxPath);
    check(goodCrx.sourceType === 'crx' && goodCrx.identity.id === f01.extensionId, 'crx: crafted CRX with matching crx_id imports');
    const badCrxPath = path.join(tmpRoot, 'bad.crx');
    fs.writeFileSync(badCrxPath, buildMinimalCrx(f01KeyDer, Buffer.alloc(16, 0), goodZip));
    expectCode(() => importPackage(badCrxPath), 'CRX_ID_MISMATCH', 'crx: header crx_id not matching the public key is rejected');

    // 9. Format / existence failures.
    const textPath = path.join(tmpRoot, 'note.txt');
    fs.writeFileSync(textPath, 'hello, not a package');
    expectCode(() => importPackage(textPath), 'UNKNOWN_PACKAGE_FORMAT', 'importer: text file is UNKNOWN_PACKAGE_FORMAT');
    expectCode(() => importPackage(path.join(tmpRoot, 'does-not-exist')), 'PACKAGE_NOT_FOUND', 'importer: missing path is PACKAGE_NOT_FOUND');
    expectCode(() => importPackage(''), 'PACKAGE_NOT_FOUND', 'importer: empty path is PACKAGE_NOT_FOUND');

    // 10. Directory failures: no manifest, symlink, wrapper-dir ZIP.
    const emptyDir = path.join(tmpRoot, 'empty');
    fs.mkdirSync(emptyDir);
    fs.writeFileSync(path.join(emptyDir, 'sw.js'), '/* no manifest */');
    expectCode(() => importPackage(emptyDir), 'MANIFEST_NOT_FOUND', 'importer: directory without manifest.json is rejected');
    const linkDir = path.join(tmpRoot, 'linkdir');
    fs.mkdirSync(linkDir);
    fs.writeFileSync(path.join(linkDir, 'manifest.json'), minimalManifest(f01KeyDer.toString('base64'), '1.0.0'));
    fs.symlinkSync(path.join(linkDir, 'manifest.json'), path.join(linkDir, 'sw-link.js'));
    expectCode(() => importPackage(linkDir), 'SYMLINK_ENTRY', 'importer: directory containing a symlink is rejected');
    const wrappedZipPath = path.join(tmpRoot, 'wrapped.zip');
    fs.writeFileSync(wrappedZipPath, Buffer.from(zipSync({
      'myext/manifest.json': Buffer.from(minimalManifest(f01KeyDer.toString('base64'), '1.0.0')),
      'myext/sw.js': Buffer.from('/* sw */'),
    })));
    expectCode(() => importPackage(wrappedZipPath), 'MANIFEST_NOT_FOUND', 'importer: ZIP with manifest under a wrapper dir is rejected (no guessing)');

    // 11. Tree hash is content-bound: adding a file changes it.
    const copyDir = path.join(tmpRoot, 'copy');
    fs.mkdirSync(copyDir);
    fs.writeFileSync(path.join(copyDir, 'manifest.json'), fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'manifest.json')));
    fs.writeFileSync(path.join(copyDir, 'sw.js'), fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'sw.js')));
    const h1 = importPackage(copyDir).originalSha256;
    fs.writeFileSync(path.join(copyDir, 'extra.js'), '/* extra */');
    const h2 = importPackage(copyDir).originalSha256;
    check(h1 !== h2, 'importer: directory tree hash changes when a file is added');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// ManifestReader tests (filter: manifest)
// ---------------------------------------------------------------------------
function testManifest() {
  console.log('--- manifest ---');
  const f01v1 = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'manifest.json'), 'utf8'));
  const m = readManifest(fs.readFileSync(path.join(FIXTURES, 'F01', 'v1', 'manifest.json')), 'F01 v1');
  check(m.manifestVersion === 3, 'manifest: F01 v1 is MV3');
  check(m.name === 'ConsentReplay Fixture F01', 'manifest: F01 v1 name');
  check(m.version === '1.0.0' && m.versionCanonical === '1.0.0', 'manifest: F01 v1 version + canonical');
  check(JSON.stringify(m.permissions) === JSON.stringify(['storage']), 'manifest: F01 v1 permissions');
  check(JSON.stringify(m.hostPermissions) === JSON.stringify(['<all_urls>']), 'manifest: F01 v1 host_permissions');
  check(m.updateUrl === 'http://127.0.0.1:8901/update.xml', 'manifest: F01 v1 update_url');
  check(m.serviceWorker === 'sw.js', 'manifest: F01 v1 service_worker');
  check(m.optionsPage === null, 'manifest: F01 v1 has no options page');
  check(m.keyDer !== null && m.keyDer[0] === 0x30, 'manifest: F01 v1 key decodes to DER');
  check(m.keyBase64 === f01v1.key, 'manifest: F01 v1 key base64 preserved');

  // All 9 fixtures, both versions, parse as MV3 with the frozen update URL.
  for (const id of ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09']) {
    for (const v of ['v1', 'v2']) {
      const mm = readManifest(fs.readFileSync(path.join(FIXTURES, id, v, 'manifest.json')), `${id} ${v}`);
      check(mm.manifestVersion === 3 && mm.updateUrl === 'http://127.0.0.1:8901/update.xml', `manifest: ${id} ${v} parses as MV3 with frozen update_url`);
    }
  }

  const base = { manifest_version: 3, name: 'T', version: '1.0.0' };
  const withManifest = (patch) => Buffer.from(JSON.stringify({ ...base, ...patch }), 'utf8');

  // MV2 and missing version field.
  expectCode(() => readManifest(withManifest({ manifest_version: 2 }), 'mv2'), 'MANIFEST_VERSION_UNSUPPORTED', 'manifest: MV2 is rejected');
  expectCode(() => readManifest(withManifest({ manifest_version: 1 }), 'mv1'), 'MANIFEST_VERSION_UNSUPPORTED', 'manifest: MV1 is rejected');
  expectCode(() => readManifest(Buffer.from(JSON.stringify({ name: 'T', version: '1.0.0' })), 'no-mv'), 'MANIFEST_MISSING_FIELD', 'manifest: missing manifest_version is rejected');
  expectCode(() => readManifest(withManifest({ name: '' }), 'no-name'), 'MANIFEST_MISSING_FIELD', 'manifest: empty name is rejected');
  expectCode(() => readManifest(withManifest({ version: undefined }), 'no-version'), 'MANIFEST_MISSING_FIELD', 'manifest: missing version is rejected');

  // Invalid JSON / non-object.
  expectCode(() => readManifest(Buffer.from('{not json', 'utf8'), 'bad-json'), 'MANIFEST_INVALID_JSON', 'manifest: invalid JSON is rejected');
  expectCode(() => readManifest(Buffer.from('[1,2]', 'utf8'), 'array'), 'MANIFEST_INVALID_JSON', 'manifest: non-object JSON is rejected');
  expectCode(() => readManifest(Buffer.alloc(0), 'empty'), 'MANIFEST_INVALID_JSON', 'manifest: empty file is rejected');

  // Version grammar.
  for (const bad of ['1.2.3.4.5', 'a.b', '1.0.0-1', '65536.0', '', '1..2', 'v1.0']) {
    expectCode(() => readManifest(withManifest({ version: bad }), `ver-${bad}`), 'MANIFEST_INVALID_VERSION', `manifest: version ${JSON.stringify(bad)} is rejected`);
  }
  for (const good of ['1', '1.0', '1.0.0', '0.0.0.0', '65535.65535.65535.65535']) {
    check(readManifest(withManifest({ version: good }), `ver-${good}`).versionCanonical === good, `manifest: version ${good} is accepted`);
  }
  check(readManifest(withManifest({ version: '01.0' }), 'leading-zero').versionCanonical === '1.0', 'manifest: leading-zero version parses numerically (canonical 1.0)');

  // Version comparison.
  check(compareVersions('1.0.0', '2.0.0') === -1, 'manifest: 1.0.0 < 2.0.0');
  check(compareVersions('1.0', '1.0.0') === 0, 'manifest: 1.0 == 1.0.0');
  check(compareVersions('1.10', '1.9') === 1, 'manifest: 1.10 > 1.9 (numeric, not lexicographic)');
  check(compareVersions('1.0.0.1', '1.0.0') === 1, 'manifest: 1.0.0.1 > 1.0.0');
  check(parseChromeVersion('2.0.0').parts.join('.') === '2.0.0', 'manifest: parseChromeVersion parts');

  // Key validation.
  expectCode(() => readManifest(withManifest({ key: '!!!not-base64!!!' }), 'bad-key'), 'MANIFEST_INVALID_KEY', 'manifest: non-base64 key is rejected');
  expectCode(() => readManifest(withManifest({ key: Buffer.from('short').toString('base64') }), 'short-key'), 'MANIFEST_INVALID_KEY', 'manifest: short non-DER key is rejected');
  expectCode(() => readManifest(withManifest({ key: '' }), 'empty-key'), 'MANIFEST_INVALID_KEY', 'manifest: empty key is rejected');

  // update_url validation.
  expectCode(() => readManifest(withManifest({ update_url: 'not a url' }), 'bad-url'), 'MANIFEST_INVALID_FIELD', 'manifest: malformed update_url is rejected');
  expectCode(() => readManifest(withManifest({ update_url: 'ftp://example.test/x.xml' }), 'ftp-url'), 'MANIFEST_INVALID_FIELD', 'manifest: non-http(s) update_url is rejected');

  // Field types.
  expectCode(() => readManifest(withManifest({ permissions: 'storage' }), 'perm-str'), 'MANIFEST_INVALID_FIELD', 'manifest: permissions must be an array');
  expectCode(() => readManifest(withManifest({ permissions: ['storage', 7] }), 'perm-mixed'), 'MANIFEST_INVALID_FIELD', 'manifest: permissions entries must be strings');
  expectCode(() => readManifest(withManifest({ background: 'sw.js' }), 'bg-str'), 'MANIFEST_INVALID_FIELD', 'manifest: background must be an object');
  check(readManifest(withManifest({ options_ui: { page: 'options.html' } }), 'opts-ui').optionsPage === 'options.html', 'manifest: options page read from options_ui.page');
  check(readManifest(withManifest({ options_page: 'opts.html' }), 'opts-page').optionsPage === 'opts.html', 'manifest: options page read from options_page');

  // F-12 (T013): leading UTF-8 BOM is stripped before parsing (Chrome
  // tolerates a BOM in manifest.json; Node's JSON.parse does not).
  const bomManifest = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), withManifest({})]);
  check(readManifest(bomManifest, 'bom').manifestVersion === 3, 'manifest: leading UTF-8 BOM is stripped before JSON.parse');
  expectCode(() => readManifest(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{not json', 'utf8')]), 'bom-bad'), 'MANIFEST_INVALID_JSON', 'manifest: BOM + invalid JSON is still rejected');

  // F-12 (T013): content_scripts entries are validated structurally.
  const goodCs = [{ matches: ['https://example.test/*'], js: ['content.js'], run_at: 'document_idle' }];
  const csManifest = readManifest(withManifest({ content_scripts: goodCs }), 'cs-good');
  check(JSON.stringify(csManifest.contentScripts) === JSON.stringify(goodCs), 'manifest: valid content_scripts entry is preserved');
  check(readManifest(withManifest({ content_scripts: [{ matches: ['<all_urls>'] }] }), 'cs-matches-only').contentScripts.length === 1, 'manifest: content_scripts entry without js/run_at is accepted');
  expectCode(() => readManifest(withManifest({ content_scripts: 'x' }), 'cs-str'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts must be an array');
  expectCode(() => readManifest(withManifest({ content_scripts: [7] }), 'cs-num'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts entries must be objects');
  expectCode(() => readManifest(withManifest({ content_scripts: [{ js: ['c.js'] }] }), 'cs-no-matches'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts entry without matches is rejected');
  expectCode(() => readManifest(withManifest({ content_scripts: [{ matches: [] }] }), 'cs-empty-matches'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts entry with empty matches is rejected');
  expectCode(() => readManifest(withManifest({ content_scripts: [{ matches: ['https://a.test/*', 7] }] }), 'cs-bad-match'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts matches entries must be non-empty strings');
  expectCode(() => readManifest(withManifest({ content_scripts: [{ matches: ['https://a.test/*'], js: [] }] }), 'cs-empty-js'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts js, when present, must be a non-empty string array');
  expectCode(() => readManifest(withManifest({ content_scripts: [{ matches: ['https://a.test/*'], run_at: 7 }] }), 'cs-bad-runat'), 'MANIFEST_INVALID_JSON', 'manifest: content_scripts run_at, when present, must be a string');
}

function main() {
  const filter = process.argv[2] || 'all';
  if (filter === 'consent') {
    // P015-T006: the consent probe's own unit tests live in
    // 02_orchestrator/src/probes/consent/test-unit.cjs. This dispatcher
    // only forwards to them (additive branch; importer/manifest/all
    // behaviour is unchanged).
    const consent = require('../probes/consent/test-unit.cjs');
    consent.run().then((code) => process.exit(code)).catch((e) => {
      console.error('FATAL', e);
      process.exit(2);
    });
    return;
  }
  if (filter === 'importer' || filter === 'all') testImporter();
  if (filter === 'manifest' || filter === 'all') testManifest();
  if (filter !== 'importer' && filter !== 'manifest' && filter !== 'all') {
    console.log(`unknown filter: ${filter} (expected importer|manifest|consent|all)`);
    process.exit(2);
  }
  console.log(`\ntest:unit (${filter}) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
}

main();
