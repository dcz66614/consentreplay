'use strict';
/**
 * P015-T004 PackageImporter — safe import of V1/V2 extension packages.
 *
 * Inputs (PROJECT_BOOK §3.1): a local directory, a .zip, or a .crx file,
 * all for the SAME extension identity. Output is an in-memory Package:
 *
 *   {
 *     sourceType: 'directory' | 'zip' | 'crx',
 *     sourcePath,                 // as given by the caller
 *     originalSha256,             // SHA-256 of the ORIGINAL package bytes
 *                                // (zip/crx file bytes) — or, for a directory,
 *                                // the tree hash defined below. Recorded BEFORE
 *                                // any parsing or modification (T-05: the
 *                                // observer must never silently alter a package;
 *                                // the original SHA is the evidence anchor).
 *     files: Map<relPath, Buffer>, // regular files only, POSIX separators
 *     filesSha256: Map<relPath, hex>,
 *     fileCount, totalBytes,
 *     manifest,                   // ManifestReader metadata
 *     crxPublicKey: Buffer|null,  // CRX signed-header public key (crx only)
 *     crxIdBytes: Buffer|null,    // CRX signed-header crx_id (crx only)
 *     identity: { id, stable, source }, // resolved by identity-verifier
 *   }
 *
 * Directory tree hash (for `originalSha256` of directory inputs):
 *   SHA-256 over the UTF-8 lines "<relPath>\0<fileSha256Hex>\n", one line per
 *   file, sorted by relPath. Deterministic, content-bound, and cheap to
 *   recompute — the same definition T003 uses for per-file SHA lists
 *   (FIXTURE_MATRIX.md / SHA256SUMS.txt), extended to a single digest.
 *
 * Safety invariants:
 *   - The importer NEVER writes to disk. It only reads. (Enforced by lint:
 *     no write APIs / createWriteStream in library files.)
 *   - The original bytes' SHA is computed before any parsing. A CRX is never
 *     re-packed and a ZIP is never re-written: "CRX 不得静默重打包"
 *     (T003 handoff). If the runner needs a modified copy later, THAT copy
 *     gets its own SHA (instrumentedPackageSha256) and the original is kept.
 *   - ZIP/CRX extraction is in-memory via zip-safe.cjs (pre-validated central
 *     directory, size/count limits, traversal/symlink/encryption rejection).
 *   - Directory import does not follow symlinks; a symlink anywhere in the
 *     tree is rejected (SYMLINK_ENTRY). Same limits as ZIP apply.
 *   - manifest.json must sit at the package root (directory root / archive
 *     root). A ZIP whose manifest hides under a wrapper directory is rejected
 *     with MANIFEST_NOT_FOUND — the importer does not guess which directory
 *     is "the" extension. (Documented limitation; see README.md.)
 *   - No network, no child processes, no model calls.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { err } = require('./errors.cjs');
const { extractZipSafe, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES } = require('./zip-safe.cjs');
const { parseCrx, idBytesFromPublicKey } = require('./crx.cjs');
const { readManifest } = require('./manifest-reader.cjs');
const { resolveExtensionId } = require('./identity-verifier.cjs');

const CRX_MAGIC = Buffer.from('Cr24', 'ascii');
const ZIP_MAGIC = Buffer.from('PK\x03\x04', 'ascii');

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** Tree hash for directory inputs (see module header for the definition). */
function computeDirectoryTreeHash(filesSha256) {
  const lines = [...filesSha256.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([rel, hex]) => `${rel}\0${hex}\n`);
  return sha256Hex(Buffer.from(lines.join(''), 'utf8'));
}

function detectSourceType(buf) {
  if (buf.length >= 4 && buf.subarray(0, 4).equals(CRX_MAGIC)) return 'crx';
  if (buf.length >= 4 && buf.subarray(0, 4).equals(ZIP_MAGIC)) return 'zip';
  return null;
}

/** Strip leading "./" segments from an archive entry name. */
function normalizeEntryName(name) {
  let n = name;
  while (n.startsWith('./')) n = n.slice(2);
  return n;
}

function buildFilesSha256(files) {
  const out = new Map();
  for (const [rel, data] of files) out.set(rel, sha256Hex(data));
  return out;
}

function finalizePackage(base, files) {
  const filesSha256 = buildFilesSha256(files);
  let totalBytes = 0;
  for (const data of files.values()) totalBytes += data.length;

  const manifestBuf = files.get('manifest.json');
  if (!manifestBuf) {
    throw err('MANIFEST_NOT_FOUND', `package ${base.sourcePath}: manifest.json not found at the package root`);
  }
  const manifest = readManifest(manifestBuf, `${base.sourcePath} (manifest.json)`);
  const pkg = { ...base, files, filesSha256, fileCount: files.size, totalBytes, manifest };
  // Resolve the stable extension ID now (also cross-checks manifest key
  // against the CRX header key when both exist; throws KEY_MISMATCH).
  pkg.identity = resolveExtensionId(pkg);
  return pkg;
}

function importDirectory(dirPath) {
  let stat;
  try {
    stat = fs.statSync(dirPath);
  } catch {
    throw err('PACKAGE_NOT_FOUND', `package path does not exist: ${dirPath}`);
  }
  if (!stat.isDirectory()) throw err('PACKAGE_NOT_FOUND', `package path is not a directory: ${dirPath}`);

  const files = new Map();
  let totalBytes = 0;
  const walk = (dir, relPrefix) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      throw err('PACKAGE_NOT_FOUND', `cannot read directory ${dir}: ${e.message}`);
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      let st;
      try {
        st = fs.lstatSync(full); // lstat: do NOT follow symlinks.
      } catch (e) {
        throw err('PACKAGE_NOT_FOUND', `cannot stat ${full}: ${e.message}`);
      }
      if (st.isSymbolicLink()) {
        throw err('SYMLINK_ENTRY', `symlink entry rejected: ${rel} (importer never follows symlinks)`);
      }
      if (st.isDirectory()) {
        walk(full, rel);
      } else if (st.isFile()) {
        if (files.size >= MAX_FILES) throw err('DIRECTORY_TOO_MANY_FILES', `directory has more than ${MAX_FILES} files`);
        if (st.size > MAX_FILE_BYTES) throw err('DIRECTORY_FILE_TOO_LARGE', `file ${rel} is ${st.size} bytes, limit ${MAX_FILE_BYTES}`);
        totalBytes += st.size;
        if (totalBytes > MAX_TOTAL_BYTES) throw err('DIRECTORY_TOTAL_TOO_LARGE', `total size exceeds ${MAX_TOTAL_BYTES} bytes`);
        // F-07 (T013): re-check the length AFTER the read. The stat
        // above and this read are two separate syscalls; a file that
        // changed size between them (TOCTOU) would silently corrupt
        // the totalBytes accounting and the tree hash. A package file
        // must be stable while it is imported.
        const data = fs.readFileSync(full);
        if (data.length !== st.size) {
          throw err('DIRECTORY_FILE_CHANGED', `file ${rel} changed size during import (stat ${st.size} bytes, read ${data.length} bytes); the package must be stable while it is imported`);
        }
        files.set(rel, data);
      }
      // Anything else (fifo, socket, device) is silently skipped: it cannot
      // be part of an extension package. It is not counted as a file.
    }
  };
  walk(dirPath, '');

  if (files.size === 0) throw err('MANIFEST_NOT_FOUND', `package ${dirPath}: directory is empty, no manifest.json`);
  const filesSha256 = buildFilesSha256(files);
  const originalSha256 = computeDirectoryTreeHash(filesSha256);
  return finalizePackage(
    { sourceType: 'directory', sourcePath: dirPath, originalSha256, crxPublicKey: null, crxIdBytes: null },
    files,
  );
}

function importFile(filePath) {
  // F-05 (T013): stat the file size BEFORE reading it into memory.
  // readFileSync on an unbounded file is a memory-exhaustion vector;
  // a package file larger than the total allowed uncompressed size
  // (64 MiB) is rejected upfront.
  let fileStat;
  try {
    fileStat = fs.statSync(filePath);
  } catch {
    throw err('PACKAGE_NOT_FOUND', `package file does not exist or is not readable: ${filePath}`);
  }
  if (fileStat.size > MAX_TOTAL_BYTES) {
    throw err('PACKAGE_TOO_LARGE', `package file ${filePath} is ${fileStat.size} bytes, limit ${MAX_TOTAL_BYTES}`);
  }
  let bytes;
  try {
    bytes = fs.readFileSync(filePath);
  } catch {
    throw err('PACKAGE_NOT_FOUND', `package file does not exist or is not readable: ${filePath}`);
  }
  // Original SHA is recorded FIRST, before any parsing or modification.
  const originalSha256 = sha256Hex(bytes);
  const sourceType = detectSourceType(bytes);
  if (!sourceType) {
    throw err('UNKNOWN_PACKAGE_FORMAT', `package ${filePath}: not a CRX ("Cr24") or ZIP ("PK\\x03\\x04") file`);
  }

  if (sourceType === 'zip') {
    const rawFiles = extractZipSafe(bytes);
    const files = new Map();
    // F-06 (T013): de-duplicate AFTER stripping leading "./".
    // An archive containing both "manifest.json" and "./manifest.json"
    // would otherwise silently overwrite the first entry with the
    // second (or vice versa, depending on order) — a shadowed file.
    for (const [name, data] of rawFiles) {
      const normalized = normalizeEntryName(name);
      if (files.has(normalized)) {
        throw err('DUPLICATE_ENTRY', `archive contains duplicate entry for ${normalized} (also as ${name}); refusing to silently shadow a file`);
      }
      files.set(normalized, data);
    }
    return finalizePackage(
      { sourceType: 'zip', sourcePath: filePath, originalSha256, crxPublicKey: null, crxIdBytes: null },
      files,
    );
  }

  // CRX.
  const crx = parseCrx(bytes);
  const derivedIdBytes = idBytesFromPublicKey(crx.publicKey);
  if (crx.crxIdBytes && !derivedIdBytes.equals(crx.crxIdBytes)) {
    throw err('CRX_ID_MISMATCH', `package ${filePath}: signed-header crx_id does not match the ID derived from the header public key`);
  }
  const rawFiles = extractZipSafe(Buffer.from(crx.zipData));
  const files = new Map();
  // F-06 (T013): same de-duplication as the ZIP branch above.
  for (const [name, data] of rawFiles) {
    const normalized = normalizeEntryName(name);
    if (files.has(normalized)) {
      throw err('DUPLICATE_ENTRY', `archive contains duplicate entry for ${normalized} (also as ${name}); refusing to silently shadow a file`);
    }
    files.set(normalized, data);
  }
  return finalizePackage(
    {
      sourceType: 'crx',
      sourcePath: filePath,
      originalSha256,
      crxPublicKey: crx.publicKey,
      crxIdBytes: crx.crxIdBytes,
    },
    files,
  );
}

/**
 * Import one extension package from a directory, .zip or .crx path.
 * Synchronous; read-only; throws ImporterError (with .code) on any problem.
 */
function importPackage(sourcePath) {
  if (typeof sourcePath !== 'string' || sourcePath.length === 0) {
    throw err('PACKAGE_NOT_FOUND', 'importPackage requires a non-empty path string');
  }
  let stat;
  try {
    stat = fs.statSync(sourcePath);
  } catch {
    throw err('PACKAGE_NOT_FOUND', `package path does not exist: ${sourcePath}`);
  }
  if (stat.isDirectory()) return importDirectory(sourcePath);
  if (stat.isFile()) return importFile(sourcePath);
  throw err('PACKAGE_NOT_FOUND', `package path is neither a file nor a directory: ${sourcePath}`);
}

module.exports = {
  importPackage,
  detectSourceType,
  computeDirectoryTreeHash,
  sha256Hex,
};
