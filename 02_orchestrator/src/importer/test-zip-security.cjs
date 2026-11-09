'use strict';
/**
 * P015-T004 `npm run test:security -- zip`.
 *
 * ZIP safety tests for zip-safe.cjs (and, for three cases, the full
 * importPackage() path). Every malicious archive is built IN MEMORY with
 * fflate or by byte-patching a valid archive — no fixture on disk is ever
 * modified, and no malicious file is ever written to a real directory.
 *
 * Attack cases (each must be REJECTED with the named code):
 *   ZIP_SLIP_PATH        ../ traversal, a/../../ traversal, backslash traversal
 *   ZIP_ABSOLUTE_PATH    /abs/path, C:/drive/path
 *   ZIP_SYMLINK          symlink entry (Unix mode bit)
 *   ZIP_ENCRYPTED        encrypted-flag entry
 *   ZIP_UNSUPPORTED_METHOD  bzip2 (method 12) entry
 *   ZIP_FILE_TOO_LARGE   one entry > 16 MiB uncompressed
 *   ZIP_TOTAL_TOO_LARGE  total > 64 MiB uncompressed
 *   ZIP_TOO_MANY_FILES   > 1000 entries
 *   ZIP_CORRUPT          random bytes, truncated archive, empty input
 *   ZIP_SIZE_MISMATCH    central directory lies about an entry's size
 *   ZIP_DUPLICATE_ENTRY  two entries with the same name
 *   ZIP64_UNSUPPORTED    EOCD total-entries field 0xFFFF
 *
 * Positive control: a well-formed ZIP extracts correctly, directory entries
 * are skipped, and decompressed sizes match the central directory.
 *
 * Exit code is non-zero on ANY failure.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zipSync } = require('fflate');
const { extractZipSafe, MAX_FILE_BYTES } = require('./zip-safe.cjs');
const { importPackage, ImporterError } = require('./index.cjs');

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
    check(false, label, `expected ${code}, but the archive was accepted`);
  } catch (e) {
    check(e instanceof ImporterError && e.code === code, label, `expected ${code}, got ${e && e.code ? e.code : String(e)}`);
  }
}

function makeZip(entries) {
  // entries: { name: string | Buffer }
  return Buffer.from(zipSync(entries));
}

// --- Hand-rolled stored (method 0) ZIP builder (test-only) -----------------
// Needed to craft inputs fflate cannot produce (duplicate entry names).
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildStoredZip(entries) {
  // entries: [{ name, data: Buffer }] — names may repeat (that is the point).
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flags: UTF-8
    local.writeUInt16LE(0, 8); // method: stored
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, e.data);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(0, 38); // external attrs: none (regular file)
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + e.data.length;
  }
  const cdStart = offset;
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  return Buffer.concat([...localParts, cd, eocd]);
}

// --- Byte patching helpers (central directory offsets) ---------------------
// Central file header: 0 sig(4) 4 made-by(2) 6 needed(2) 8 flags(2)
// 10 method(2) 12 time(2) 14 date(2) 16 crc(4) 20 csize(4) 24 usize(4)
// 28 namelen(2) 30 extralen(2) 32 commentlen(2) 34 disk(2) 36 intattr(2)
// 38 extattr(4) 42 localoffset(4) 46 name...
function findCentralDir(buf) {
  const idx = buf.indexOf(Buffer.from('PK\x01\x02', 'latin1'));
  if (idx === -1) throw new Error('test setup: no central directory found');
  return idx;
}
function patchCdU16(buf, fieldOffset, value) {
  const out = Buffer.from(buf);
  out.writeUInt16LE(value, findCentralDir(out) + fieldOffset);
  return out;
}
function patchCdU32(buf, fieldOffset, value) {
  const out = Buffer.from(buf);
  out.writeUInt32LE(value, findCentralDir(out) + fieldOffset);
  return out;
}

function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-t004-zipsecurity-'));
  try {
    // --- Positive control -------------------------------------------------
    const good = makeZip({
      'manifest.json': Buffer.from(JSON.stringify({ manifest_version: 3, name: 'T', version: '1.0.0' })),
      'sw.js': Buffer.from('/* sw */'),
      'dir/': new Uint8Array(0),
      'dir/nested.js': Buffer.from('/* nested */'),
    });
    const out = extractZipSafe(good);
    check(out instanceof Map && out.size === 3, 'zip: well-formed archive extracts 3 files (directory entry skipped)');
    check(out.get('dir/nested.js') && out.get('dir/nested.js').toString() === '/* nested */', 'zip: nested file content intact');

    // --- Traversal / absolute paths ---------------------------------------
    expectCode(() => extractZipSafe(makeZip({ '../evil.js': Buffer.from('x') })), 'ZIP_SLIP_PATH', 'zip: ../evil.js rejected');
    expectCode(() => extractZipSafe(makeZip({ 'a/../../evil.js': Buffer.from('x') })), 'ZIP_SLIP_PATH', 'zip: a/../../evil.js rejected');
    expectCode(() => extractZipSafe(makeZip({ '..\\evil.js': Buffer.from('x') })), 'ZIP_SLIP_PATH', 'zip: ..\\evil.js (backslash) rejected');
    expectCode(() => extractZipSafe(makeZip({ '/tmp/evil.js': Buffer.from('x') })), 'ZIP_ABSOLUTE_PATH', 'zip: /tmp/evil.js rejected');
    expectCode(() => extractZipSafe(makeZip({ 'C:/evil.js': Buffer.from('x') })), 'ZIP_ABSOLUTE_PATH', 'zip: C:/evil.js rejected');
    expectCode(() => extractZipSafe(makeZip({ 'C:\\evil.js': Buffer.from('x') })), 'ZIP_ABSOLUTE_PATH', 'zip: C:\\evil.js rejected');

    // --- Symlink / encrypted / unsupported method (CD-patched) ------------
    const base = makeZip({ 'link': Buffer.from('/etc/passwd'), 'manifest.json': Buffer.from('{}') });
    // Unix symlink mode 0o120777 in the high 16 bits of external attributes.
    // (Use multiplication, not `<< 16`: JS bit shifts are signed 32-bit and
    // would turn 0o120777 << 16 negative, tripping writeUInt32LE's range check.)
    expectCode(() => extractZipSafe(patchCdU32(base, 38, (0o120777 * 0x10000) >>> 0)), 'ZIP_SYMLINK', 'zip: symlink entry rejected');
    // Encrypted flag (general-purpose bit 0) in the central directory.
    expectCode(() => extractZipSafe(patchCdU16(base, 8, 0x0001)), 'ZIP_ENCRYPTED', 'zip: encrypted entry rejected');
    // Method 12 (bzip2).
    expectCode(() => extractZipSafe(patchCdU16(base, 10, 12)), 'ZIP_UNSUPPORTED_METHOD', 'zip: bzip2 method rejected');

    // --- Size limits -------------------------------------------------------
    const big = Buffer.alloc(MAX_FILE_BYTES + 1, 0); // 16 MiB + 1 of zeros.
    expectCode(() => extractZipSafe(makeZip({ 'big.bin': big, 'manifest.json': Buffer.from('{}') })), 'ZIP_FILE_TOO_LARGE', 'zip: single file over 16 MiB rejected');
    const chunks = {};
    for (let i = 0; i < 5; i += 1) chunks[`part${i}.bin`] = Buffer.alloc(13 * 1024 * 1024, 0);
    expectCode(() => extractZipSafe(makeZip(chunks)), 'ZIP_TOTAL_TOO_LARGE', 'zip: total over 64 MiB rejected');

    // --- Entry count -------------------------------------------------------
    const many = {};
    for (let i = 0; i < 1001; i += 1) many[`f${i}.txt`] = Buffer.from('x');
    expectCode(() => extractZipSafe(makeZip(many)), 'ZIP_TOO_MANY_FILES', 'zip: 1001 entries rejected');

    // --- Corruption --------------------------------------------------------
    expectCode(() => extractZipSafe(Buffer.from('this is not a zip at all, just text........', 'utf8')), 'ZIP_CORRUPT', 'zip: random bytes rejected');
    expectCode(() => extractZipSafe(Buffer.alloc(0)), 'ZIP_CORRUPT', 'zip: empty input rejected');
    expectCode(() => extractZipSafe(good.subarray(0, Math.floor(good.length / 2))), 'ZIP_CORRUPT', 'zip: truncated archive rejected');
    expectCode(() => extractZipSafe(makeZip({ 'a.txt': Buffer.from('1'), 'b.txt': Buffer.from('2') }).subarray(0, 10)), 'ZIP_CORRUPT', 'zip: 10-byte prefix rejected');
    // Duplicate entry names: a hand-rolled stored ZIP (method 0) can carry
    // two entries with the same name; the importer must reject the ambiguity
    // instead of silently letting the last copy win.
    expectCode(() => extractZipSafe(buildStoredZip([
      { name: 'dup.txt', data: Buffer.from('first') },
      { name: 'dup.txt', data: Buffer.from('second') },
    ])), 'ZIP_DUPLICATE_ENTRY', 'zip: duplicate entry names rejected');
    check(extractZipSafe(buildStoredZip([
      { name: 'a.txt', data: Buffer.from('hello') },
    ])).get('a.txt').toString() === 'hello', 'zip: hand-built stored ZIP extracts correctly');

    // --- Central directory lies about a size -------------------------------
    const honest = makeZip({ 'manifest.json': Buffer.from('{"a":1}'), 'sw.js': Buffer.from('1234567890') });
    // Patch the FIRST entry's uncompressed size to 1 (real size is 7).
    expectCode(() => extractZipSafe(patchCdU32(honest, 24, 1)), 'ZIP_SIZE_MISMATCH', 'zip: central directory lying about size is caught after decompression');

    // --- ZIP64 marker ------------------------------------------------------
    const eocd = good.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    const zip64 = Buffer.from(good);
    zip64.writeUInt16LE(0xffff, eocd + 10); // total entries = 0xFFFF -> ZIP64.
    expectCode(() => extractZipSafe(zip64), 'ZIP64_UNSUPPORTED', 'zip: ZIP64 marker rejected (honest limitation, not silent acceptance)');

    // --- Importer-level integration (malicious file on disk) ---------------
    const slipPath = path.join(tmpRoot, 'slip.zip');
    fs.writeFileSync(slipPath, makeZip({ '../evil.js': Buffer.from('x'), 'manifest.json': Buffer.from('{}') }));
    expectCode(() => importPackage(slipPath), 'ZIP_SLIP_PATH', 'importer: zip-slip file rejected at import');
    const encPath = path.join(tmpRoot, 'enc.zip');
    fs.writeFileSync(encPath, patchCdU16(base, 8, 0x0001));
    expectCode(() => importPackage(encPath), 'ZIP_ENCRYPTED', 'importer: encrypted zip file rejected at import');
    const corruptPath = path.join(tmpRoot, 'corrupt.zip');
    fs.writeFileSync(corruptPath, Buffer.from('PK\x03\x04garbagegarbagegarbage', 'latin1'));
    expectCode(() => importPackage(corruptPath), 'ZIP_CORRUPT', 'importer: corrupt zip file rejected at import');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`\ntest:security (zip) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
}

main();
