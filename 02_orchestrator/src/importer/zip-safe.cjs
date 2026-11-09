'use strict';
/**
 * P015-T004 safe ZIP extraction (in-memory only).
 *
 * Threats covered (THREAT_MODEL.md T-04 attack surface "ZIP 解压"):
 *   - zip-slip / path traversal (`../`, absolute paths, drive letters,
 *     backslash separators, NUL bytes)  -> ZIP_SLIP_PATH / ZIP_ABSOLUTE_PATH
 *   - symlink entries (Unix mode symlink bit)          -> ZIP_SYMLINK
 *   - encrypted entries (cannot inspect content)       -> ZIP_ENCRYPTED
 *   - unsupported compression methods                  -> ZIP_UNSUPPORTED_METHOD
 *   - zip bombs (declared sizes checked BEFORE any decompression,
 *     decompressed sizes re-checked AFTER)              -> ZIP_FILE_TOO_LARGE /
 *                                                          ZIP_TOTAL_TOO_LARGE
 *   - too many entries                                 -> ZIP_TOO_MANY_FILES
 *   - duplicate entry names (ambiguous input)          -> ZIP_DUPLICATE_ENTRY
 *   - data-descriptor entries (bit 3 set)              -> ZIP_DATA_DESCRIPTOR_UNSUPPORTED
 *   - truncated / corrupt archives                     -> ZIP_CORRUPT
 *   - ZIP64 archives                                   -> ZIP64_UNSUPPORTED
 *     (MVP honesty: we do not silently accept a format we cannot pre-validate.
 *      Chrome-packed extension ZIPs in this project are far below the ZIP64
 *      threshold; if a real package ever needs ZIP64, that is a T004 follow-up,
 *      not a silent acceptance.)
 *   - central directory lying about an entry (size/CRC/method differ from
 *     the entry's own local header)                    -> ZIP_SIZE_MISMATCH
 *     (cross-checked in parseCentralDirectory; see below)
 *   - data-descriptor entries (sizes deferred past the data, bit 3 set)
 *     -> ZIP_DATA_DESCRIPTOR_UNSUPPORTED (we cannot pre-validate them, so
 *     we reject them explicitly instead of trusting the central directory
 *     blindly; Chrome's packer and fflate both write sizes inline)
 *
 * Design: two phases.
 *   Phase 1 — parse the End Of Central Directory + Central Directory by hand
 *   (no decompression). Every entry is validated against the limits before
 *   any byte is inflated. This is what makes the size limits meaningful:
 *   fflate's unzipSync alone would decompress first and ask questions later.
 *   Phase 1 then cross-checks every entry's local file header (CRC, sizes,
 *   method, name) against the central directory — the local header is the
 *   entry's own record, and a central directory that disagrees with it is
 *   lying. The cross-check runs AFTER the policy validation, so a directly
 *   unsupported method/size is reported with its own code.
 *   (Empirically, fflate bounds its output by the central-directory
 *   size, so a lying directory would otherwise silently truncate content
 *   instead of failing loudly.)
 *   Phase 2 — fflate `unzipSync` with a name filter (only validated names),
 *   then verify each decompressed size equals the central-directory size
 *   (defence against headers that lie about sizes).
 *
 * Extraction is to memory (Map<string, Buffer>) only. Nothing is ever written
 * to disk by this module — there is no extraction path to traverse, and a
 * symlink entry has no target to point at. Materialising a package on disk
 * is the T005 runner's job, on a fresh temp dir it owns.
 */
const { unzipSync } = require('fflate');
const { err } = require('./errors.cjs');

// --- Limits (frozen for MVP; changing them needs an ADR, not a quiet edit) ---
const MAX_FILES = 1000; // Chrome extensions in this project have < 50 files.
const MAX_FILE_BYTES = 16 * 1024 * 1024; // 16 MiB per file.
const MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB uncompressed total.
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024; // 64 MiB compressed input.

// CRC-32 (IEEE 802.3, polynomial 0xEDB88320) — the checksum ZIP uses.
// F-16 (T013): fflate's unzipSync does not verify the CRC of the data it
// returns, so a `stored` entry whose bytes were silently corrupted would
// pass the size check with wrong content. We verify the CRC ourselves
// after decompression. Table-driven; computed once at load.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// ZIP signatures.
const SIG_LOCAL_HEADER = 0x04034b50;
const SIG_CENTRAL_HEADER = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_EOCD_LOCATOR = 0x07064b50;

// General-purpose bit flags (central directory, offset 8).
const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;

// Unix file-type bits in the external attributes (central directory, offset 38).
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;

// Compression methods we accept.
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

function isSafeEntryName(name) {
  // Reject: empty, NUL, absolute paths (POSIX or Windows), drive letters,
  // backslash separators, any '..' path segment.
  if (typeof name !== 'string' || name.length === 0) return { ok: false, code: 'ZIP_SLIP_PATH', why: 'empty entry name' };
  if (name.includes('\0')) return { ok: false, code: 'ZIP_SLIP_PATH', why: 'NUL byte in entry name' };
  if (name.startsWith('/') || name.startsWith('\\')) return { ok: false, code: 'ZIP_ABSOLUTE_PATH', why: `absolute path: ${name}` };
  if (/^[A-Za-z]:/.test(name)) return { ok: false, code: 'ZIP_ABSOLUTE_PATH', why: `drive-letter path: ${name}` };
  if (name.includes('\\')) return { ok: false, code: 'ZIP_SLIP_PATH', why: `backslash separator: ${name}` };
  const segments = name.split('/');
  for (const seg of segments) {
    if (seg === '..') return { ok: false, code: 'ZIP_SLIP_PATH', why: `parent traversal: ${name}` };
  }
  return { ok: true };
}

/**
 * Parse the End Of Central Directory record and the Central Directory.
 * Returns { entries: [{ name, method, flags, compressedSize, uncompressedSize,
 *                         externalAttrs, isDirectory }], comment }.
 * Throws ImporterError on any structural problem. Performs NO decompression.
 */
function parseCentralDirectory(buf) {
  if (!Buffer.isBuffer(buf)) throw err('ZIP_CORRUPT', 'ZIP input is not a Buffer');
  if (buf.length < 22) throw err('ZIP_CORRUPT', 'archive too small for an End Of Central Directory record');
  if (buf.length > MAX_ARCHIVE_BYTES) throw err('ZIP_TOTAL_TOO_LARGE', `archive is ${buf.length} bytes, limit ${MAX_ARCHIVE_BYTES}`);

  // EOCD is at the end; the comment (0..65535 bytes) precedes it. Scan back
  // at most 65557 bytes for the EOCD signature.
  // F-10 (T013): a candidate is only accepted if its declared comment
  // length is consistent with its position (commentLen ==
  // buf.length - eocdOffset - 22). The scan already takes the LAST
  // signature, so a fake signature inside the comment cannot be picked
  // first — but without the length check a fake signature sitting AFTER
  // the real EOCD (inside the comment) would be accepted as the EOCD
  // itself. Keep scanning backward on a mismatch; no consistent
  // candidate means a corrupt archive.
  const scanStart = Math.max(0, buf.length - 22 - 65535);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= scanStart; i -= 1) {
    if (buf.readUInt32LE(i) !== SIG_EOCD) continue;
    const commentLen = buf.readUInt16LE(i + 20);
    if (commentLen === buf.length - i - 22) { eocdOffset = i; break; }
  }
  if (eocdOffset === -1) throw err('ZIP_CORRUPT', 'End Of Central Directory record not found (no candidate with a consistent comment length)');

  // EOCD layout (22 bytes): 0 sig(4) 4 disk(2) 6 cd-start-disk(2)
  // 8 entries-this-disk(2) 10 total-entries(2) 12 cd-size(4)
  // 16 cd-offset(4) 20 comment-len(2).
  const diskEntries = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  // ZIP64 markers: 0xFFFF / 0xFFFFFFFF mean "see ZIP64 records" — rejected.
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw err('ZIP64_UNSUPPORTED', 'ZIP64 archives are not supported by the MVP importer');
  }
  if (totalEntries !== diskEntries) throw err('ZIP_CORRUPT', 'multi-disk archives are not supported');
  // A ZIP64 EOCD locator anywhere near the EOCD is also a ZIP64 archive.
  if (eocdOffset >= 20 && buf.readUInt32LE(eocdOffset - 20) === SIG_ZIP64_EOCD_LOCATOR) {
    throw err('ZIP64_UNSUPPORTED', 'ZIP64 archives are not supported by the MVP importer');
  }
  if (cdOffset + cdSize > buf.length) throw err('ZIP_CORRUPT', 'Central Directory extends past end of archive');

  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CENTRAL_HEADER) {
      throw err('ZIP_CORRUPT', `Central Directory entry ${i} is truncated or has a bad signature`);
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compressedSize = buf.readUInt32LE(p + 20);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const externalAttrs = buf.readUInt32LE(p + 38);
    const localHeaderOffset = buf.readUInt32LE(p + 42);
    const nameStart = p + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen + commentLen > buf.length) {
      throw err('ZIP_CORRUPT', `Central Directory entry ${i} name/extra/comment overruns the archive`);
    }
    // ZIP64 extra field (0x0001) carrying real sizes -> reject, same as above.
    let extraP = nameEnd;
    const extraEnd = nameEnd + extraLen;
    while (extraP + 4 <= extraEnd) {
      const tag = buf.readUInt16LE(extraP);
      const size = buf.readUInt16LE(extraP + 2);
      if (tag === 0x0001) throw err('ZIP64_UNSUPPORTED', 'ZIP64 extra field present; not supported by the MVP importer');
      extraP += 4 + size;
    }
    const nameBuf = buf.subarray(nameStart, nameEnd);
    const name = (flags & FLAG_UTF8) !== 0
      ? nameBuf.toString('utf8')
      : nameBuf.toString('latin1');
    entries.push({
      name,
      method,
      flags,
      crc,
      compressedSize,
      uncompressedSize,
      externalAttrs,
      localHeaderOffset,
      isDirectory: name.endsWith('/'),
    });
    p = nameEnd + extraLen + commentLen;
  }
  if (entries.length !== totalEntries) throw err('ZIP_CORRUPT', 'Central Directory entry count mismatch');
  return { entries };
}

/**
 * Cross-check every central-directory entry against its own local file
 * header (the entry's own record, at the offset the CD itself declares).
 * A central directory that disagrees with the local headers is lying, and
 * the archive is rejected instead of being silently truncated or
 * over-decompressed. Data-descriptor entries (flag bit 3: sizes deferred
 * past the data) cannot be pre-validated and are rejected explicitly.
 */
function verifyLocalHeaders(buf, entries) {
  for (const e of entries) {
    const lo = e.localHeaderOffset;
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== SIG_LOCAL_HEADER) {
      throw err('ZIP_CORRUPT', `entry ${e.name}: local file header missing or bad signature at offset ${lo}`);
    }
    const lFlags = buf.readUInt16LE(lo + 6);
    const lMethod = buf.readUInt16LE(lo + 8);
    const lCrc = buf.readUInt32LE(lo + 14);
    const lCSize = buf.readUInt32LE(lo + 18);
    const lUSize = buf.readUInt32LE(lo + 22);
    const lNameLen = buf.readUInt16LE(lo + 26);
    const lExtraLen = buf.readUInt16LE(lo + 28);
    if (lo + 30 + lNameLen + lExtraLen > buf.length) {
      throw err('ZIP_CORRUPT', `entry ${e.name}: local file header name/extra overruns the archive`);
    }
    if ((lFlags & 0x0008) !== 0) {
      throw err('ZIP_DATA_DESCRIPTOR_UNSUPPORTED', `entry ${e.name} uses a data descriptor (flag bit 3); sizes cannot be pre-validated`);
    }
    const lName = ((lFlags & FLAG_UTF8) !== 0
      ? buf.subarray(lo + 30, lo + 30 + lNameLen).toString('utf8')
      : buf.subarray(lo + 30, lo + 30 + lNameLen).toString('latin1'));
    if (lName !== e.name) {
      throw err('ZIP_CORRUPT', `entry ${e.name}: local header name ${JSON.stringify(lName)} differs from central directory name`);
    }
    if (lMethod !== e.method) {
      throw err('ZIP_CORRUPT', `entry ${e.name}: local header method ${lMethod} differs from central directory method ${e.method}`);
    }
    if (lCrc !== e.crc || lCSize !== e.compressedSize || lUSize !== e.uncompressedSize) {
      throw err('ZIP_SIZE_MISMATCH', `entry ${e.name}: local header (crc ${lCrc.toString(16)}, csize ${lCSize}, usize ${lUSize}) disagrees with central directory (crc ${e.crc.toString(16)}, csize ${e.compressedSize}, usize ${e.uncompressedSize})`);
    }
  }
}

/**
 * Validate every central-directory entry against the safety policy.
 * Throws ImporterError on the first violation. No decompression happens here.
 */
function validateEntries(entries) {
  if (entries.length === 0) throw err('ZIP_CORRUPT', 'archive contains no entries');
  if (entries.length > MAX_FILES) throw err('ZIP_TOO_MANY_FILES', `${entries.length} entries, limit ${MAX_FILES}`);
  const seenNames = new Set();
  let total = 0;
  for (const e of entries) {
    if (e.isDirectory) continue; // Directories carry no content; still counted above.
    if (seenNames.has(e.name)) throw err('ZIP_DUPLICATE_ENTRY', `duplicate entry name rejected: ${e.name}`);
    seenNames.add(e.name);
    const nameCheck = isSafeEntryName(e.name);
    if (!nameCheck.ok) throw err(nameCheck.code, `unsafe entry name rejected`, nameCheck.why);
    if ((e.flags & FLAG_ENCRYPTED) !== 0) throw err('ZIP_ENCRYPTED', `encrypted entry rejected: ${e.name}`);
    if (e.method !== METHOD_STORED && e.method !== METHOD_DEFLATE) {
      throw err('ZIP_UNSUPPORTED_METHOD', `entry ${e.name} uses compression method ${e.method} (only stored/deflate)`);
    }
    const unixMode = (e.externalAttrs >>> 16) & 0xffff;
    if (unixMode !== 0) {
      const fileType = unixMode & S_IFMT;
      if (fileType === S_IFLNK) throw err('ZIP_SYMLINK', `symlink entry rejected: ${e.name}`);
      if (fileType !== 0 && fileType !== S_IFREG) {
        throw err('ZIP_UNSUPPORTED_METHOD', `entry ${e.name} is not a regular file (unix mode ${unixMode.toString(8)})`);
      }
    }
    if (e.uncompressedSize > MAX_FILE_BYTES) {
      throw err('ZIP_FILE_TOO_LARGE', `entry ${e.name} is ${e.uncompressedSize} bytes uncompressed, limit ${MAX_FILE_BYTES}`);
    }
    total += e.uncompressedSize;
    if (total > MAX_TOTAL_BYTES) throw err('ZIP_TOTAL_TOO_LARGE', `total uncompressed size exceeds ${MAX_TOTAL_BYTES} bytes`);
  }
  return total;
}

/**
 * Safely extract a ZIP archive (Buffer) to an in-memory file map.
 * Returns Map<string, Buffer> (regular files only; directory entries skipped).
 * Throws ImporterError on any policy violation or corruption.
 */
function extractZipSafe(buf) {
  const { entries } = parseCentralDirectory(buf);
  validateEntries(entries);
  // Cross-check local headers AFTER the policy validation, so that a
  // directly unsupported method/size is reported with its own code
  // (ZIP_UNSUPPORTED_METHOD / ZIP_FILE_TOO_LARGE) rather than as a generic
  // inconsistency; a supported-but-lying archive is caught here.
  verifyLocalHeaders(buf, entries);
  const allowed = new Set(entries.filter((e) => !e.isDirectory).map((e) => e.name));
  let out;
  try {
    out = unzipSync(new Uint8Array(buf), { filter: (file) => allowed.has(file.name) });
  } catch (e) {
    throw err('ZIP_CORRUPT', `fflate failed to decompress archive: ${e.message}`);
  }
  // Verify decompressed sizes match the central directory (headers must not lie).
  const byName = new Map(entries.map((e) => [e.name, e]));
  const result = new Map();
  for (const [name, data] of Object.entries(out)) {
    const expected = byName.get(name);
    if (!expected) throw err('ZIP_CORRUPT', `decompressed unexpected entry: ${name}`);
    if (data.length !== expected.uncompressedSize) {
      throw err('ZIP_SIZE_MISMATCH', `entry ${name} decompressed to ${data.length} bytes, central directory says ${expected.uncompressedSize}`);
    }
    // F-16 (T013): verify the CRC32 of the decompressed bytes against
    // the central directory. fflate does not check it, so a `stored`
    // entry with silently corrupted content would otherwise pass.
    const actualCrc = crc32(data);
    if (actualCrc !== expected.crc) {
      throw err('ZIP_CRC_MISMATCH', `entry ${name}: CRC32 mismatch after decompression (computed 0x${actualCrc.toString(16)}, central directory says 0x${expected.crc.toString(16)}) — the stored content is corrupted`);
    }
    result.set(name, Buffer.from(data));
  }
  if (result.size !== allowed.size) {
    throw err('ZIP_CORRUPT', `decompressed ${result.size} files, expected ${allowed.size}`);
  }
  return result;
}

module.exports = {
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MAX_ARCHIVE_BYTES,
  isSafeEntryName,
  parseCentralDirectory,
  validateEntries,
  verifyLocalHeaders,
  extractZipSafe,
};
