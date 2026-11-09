# REVIEW_PACK_01 — package importer / ZIP safety

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：6。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- 导入器整体扎实：原包 SHA 优先记录、CD 预校验 + 本地头交叉核对、MV3-only、ID 推导与 Chrome 算法一致、无 key 不强行比对。
- 发现 F-05（importFile 先读后检）、F-06（./ 归一化后重名）、F-07（目录导入 TOCTOU）、F-09（lint 字面模式可绕过）、F-10（EOCD 假签名误拒）、F-16（解压后无 CRC32 校验）。均为 P2。
- fflate 0.8.3 的 unzipSync 不校验条目 CRC32（已核对 node_modules/fflate/lib/node.cjs unzipSync，2693–2726 行，无 CRC 比较）；zip-safe 只比对 CD 与本地头的 CRC 字段，不验证解压出的数据。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `02_orchestrator/src/importer/package-importer.cjs` | `94b836433d7a59d0a6224c00b23c4abf9a9fdb8cc020ccfbd8e7e694e0cfc510` | 234 | 9626 | full | finding（F-05/F-06/F-07） |
| `02_orchestrator/src/importer/zip-safe.cjs` | `160473394abed4ef141f719137bd9ed0ace97bc9b0b29084faa9770b882e93cd` | 311 | 15502 | full | finding（F-10/F-16） |
| `02_orchestrator/src/importer/lint.cjs` | `69ce703be89a0499c06d1fffd208b3870d266b7d8965af365fccd89f60ff48e3` | 120 | 4777 | full | finding（F-09） |
| `02_orchestrator/src/importer/errors.cjs` | `e6e1ab4d321db85bf2eb0ea0eb1dffc7935c66c1591039f4efd86626e47fdf05` | 31 | 1016 | full | clean |
| `02_orchestrator/src/importer/index.cjs` | `ee6bf17e2a02d8a151eaeeb326266e906784adec57d22212cc44e2cba1c09981` | 42 | 1444 | full | clean |
| `02_orchestrator/src/importer/README.md` | `df3aa3015ca046c6f99b556cab739d7d455197282e129aa38e0170bd2c0dff49` | 68 | 4448 | full | clean |

## 02_orchestrator/src/importer/package-importer.cjs

- SHA-256：`94b836433d7a59d0a6224c00b23c4abf9a9fdb8cc020ccfbd8e7e694e0cfc510`
- 用途：统一导入入口：目录/ZIP/CRX，记录原包 SHA，目录 tree hash
- 对应需求：PROJECT_BOOK §9.2 / T004
- 相关测试/证据：test:unit (importer), test:security (zip)
- 阅读状态：full；结论：finding；关联：F-05/F-06/F-07

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 PackageImporter — safe import of V1/V2 extension packages.
   4|  *
   5|  * Inputs (PROJECT_BOOK §3.1): a local directory, a .zip, or a .crx file,
   6|  * all for the SAME extension identity. Output is an in-memory Package:
   7|  *
   8|  *   {
   9|  *     sourceType: 'directory' | 'zip' | 'crx',
  10|  *     sourcePath,                 // as given by the caller
  11|  *     originalSha256,             // SHA-256 of the ORIGINAL package bytes
  12|  *                                // (zip/crx file bytes) — or, for a directory,
  13|  *                                // the tree hash defined below. Recorded BEFORE
  14|  *                                // any parsing or modification (T-05: the
  15|  *                                // observer must never silently alter a package;
  16|  *                                // the original SHA is the evidence anchor).
  17|  *     files: Map<relPath, Buffer>, // regular files only, POSIX separators
  18|  *     filesSha256: Map<relPath, hex>,
  19|  *     fileCount, totalBytes,
  20|  *     manifest,                   // ManifestReader metadata
  21|  *     crxPublicKey: Buffer|null,  // CRX signed-header public key (crx only)
  22|  *     crxIdBytes: Buffer|null,    // CRX signed-header crx_id (crx only)
  23|  *     identity: { id, stable, source }, // resolved by identity-verifier
  24|  *   }
  25|  *
  26|  * Directory tree hash (for `originalSha256` of directory inputs):
  27|  *   SHA-256 over the UTF-8 lines "<relPath>\0<fileSha256Hex>\n", one line per
  28|  *   file, sorted by relPath. Deterministic, content-bound, and cheap to
  29|  *   recompute — the same definition T003 uses for per-file SHA lists
  30|  *   (FIXTURE_MATRIX.md / SHA256SUMS.txt), extended to a single digest.
  31|  *
  32|  * Safety invariants:
  33|  *   - The importer NEVER writes to disk. It only reads. (Enforced by lint:
  34|  *     no write APIs / createWriteStream in library files.)
  35|  *   - The original bytes' SHA is computed before any parsing. A CRX is never
  36|  *     re-packed and a ZIP is never re-written: "CRX 不得静默重打包"
  37|  *     (T003 handoff). If the runner needs a modified copy later, THAT copy
  38|  *     gets its own SHA (instrumentedPackageSha256) and the original is kept.
  39|  *   - ZIP/CRX extraction is in-memory via zip-safe.cjs (pre-validated central
  40|  *     directory, size/count limits, traversal/symlink/encryption rejection).
  41|  *   - Directory import does not follow symlinks; a symlink anywhere in the
  42|  *     tree is rejected (SYMLINK_ENTRY). Same limits as ZIP apply.
  43|  *   - manifest.json must sit at the package root (directory root / archive
  44|  *     root). A ZIP whose manifest hides under a wrapper directory is rejected
  45|  *     with MANIFEST_NOT_FOUND — the importer does not guess which directory
  46|  *     is "the" extension. (Documented limitation; see README.md.)
  47|  *   - No network, no child processes, no model calls.
  48|  */
  49| const fs = require('node:fs');
  50| const path = require('node:path');
  51| const crypto = require('node:crypto');
  52| const { err } = require('./errors.cjs');
  53| const { extractZipSafe, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES } = require('./zip-safe.cjs');
  54| const { parseCrx, idBytesFromPublicKey } = require('./crx.cjs');
  55| const { readManifest } = require('./manifest-reader.cjs');
  56| const { resolveExtensionId } = require('./identity-verifier.cjs');
  57| 
  58| const CRX_MAGIC = Buffer.from('Cr24', 'ascii');
  59| const ZIP_MAGIC = Buffer.from('PK\x03\x04', 'ascii');
  60| 
  61| function sha256Hex(buf) {
  62|   return crypto.createHash('sha256').update(buf).digest('hex');
  63| }
  64| 
  65| /** Tree hash for directory inputs (see module header for the definition). */
  66| function computeDirectoryTreeHash(filesSha256) {
  67|   const lines = [...filesSha256.entries()]
  68|     .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  69|     .map(([rel, hex]) => `${rel}\0${hex}\n`);
  70|   return sha256Hex(Buffer.from(lines.join(''), 'utf8'));
  71| }
  72| 
  73| function detectSourceType(buf) {
  74|   if (buf.length >= 4 && buf.subarray(0, 4).equals(CRX_MAGIC)) return 'crx';
  75|   if (buf.length >= 4 && buf.subarray(0, 4).equals(ZIP_MAGIC)) return 'zip';
  76|   return null;
  77| }
  78| 
  79| /** Strip leading "./" segments from an archive entry name. */
  80| function normalizeEntryName(name) {
  81|   let n = name;
  82|   while (n.startsWith('./')) n = n.slice(2);
  83|   return n;
  84| }
  85| 
  86| function buildFilesSha256(files) {
  87|   const out = new Map();
  88|   for (const [rel, data] of files) out.set(rel, sha256Hex(data));
  89|   return out;
  90| }
  91| 
  92| function finalizePackage(base, files) {
  93|   const filesSha256 = buildFilesSha256(files);
  94|   let totalBytes = 0;
  95|   for (const data of files.values()) totalBytes += data.length;
  96| 
  97|   const manifestBuf = files.get('manifest.json');
  98|   if (!manifestBuf) {
  99|     throw err('MANIFEST_NOT_FOUND', `package ${base.sourcePath}: manifest.json not found at the package root`);
 100|   }
 101|   const manifest = readManifest(manifestBuf, `${base.sourcePath} (manifest.json)`);
 102|   const pkg = { ...base, files, filesSha256, fileCount: files.size, totalBytes, manifest };
 103|   // Resolve the stable extension ID now (also cross-checks manifest key
 104|   // against the CRX header key when both exist; throws KEY_MISMATCH).
 105|   pkg.identity = resolveExtensionId(pkg);
 106|   return pkg;
 107| }
 108| 
 109| function importDirectory(dirPath) {
 110|   let stat;
 111|   try {
 112|     stat = fs.statSync(dirPath);
 113|   } catch {
 114|     throw err('PACKAGE_NOT_FOUND', `package path does not exist: ${dirPath}`);
 115|   }
 116|   if (!stat.isDirectory()) throw err('PACKAGE_NOT_FOUND', `package path is not a directory: ${dirPath}`);
 117| 
 118|   const files = new Map();
 119|   let totalBytes = 0;
 120|   const walk = (dir, relPrefix) => {
 121|     let entries;
 122|     try {
 123|       entries = fs.readdirSync(dir, { withFileTypes: true });
 124|     } catch (e) {
 125|       throw err('PACKAGE_NOT_FOUND', `cannot read directory ${dir}: ${e.message}`);
 126|     }
 127|     entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
 128|     for (const entry of entries) {
 129|       const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
 130|       const full = path.join(dir, entry.name);
 131|       let st;
 132|       try {
 133|         st = fs.lstatSync(full); // lstat: do NOT follow symlinks.
 134|       } catch (e) {
 135|         throw err('PACKAGE_NOT_FOUND', `cannot stat ${full}: ${e.message}`);
 136|       }
 137|       if (st.isSymbolicLink()) {
 138|         throw err('SYMLINK_ENTRY', `symlink entry rejected: ${rel} (importer never follows symlinks)`);
 139|       }
 140|       if (st.isDirectory()) {
 141|         walk(full, rel);
 142|       } else if (st.isFile()) {
 143|         if (files.size >= MAX_FILES) throw err('DIRECTORY_TOO_MANY_FILES', `directory has more than ${MAX_FILES} files`);
 144|         if (st.size > MAX_FILE_BYTES) throw err('DIRECTORY_FILE_TOO_LARGE', `file ${rel} is ${st.size} bytes, limit ${MAX_FILE_BYTES}`);
 145|         totalBytes += st.size;
 146|         if (totalBytes > MAX_TOTAL_BYTES) throw err('DIRECTORY_TOTAL_TOO_LARGE', `total size exceeds ${MAX_TOTAL_BYTES} bytes`);
 147|         files.set(rel, fs.readFileSync(full));
 148|       }
 149|       // Anything else (fifo, socket, device) is silently skipped: it cannot
 150|       // be part of an extension package. It is not counted as a file.
 151|     }
 152|   };
 153|   walk(dirPath, '');
 154| 
 155|   if (files.size === 0) throw err('MANIFEST_NOT_FOUND', `package ${dirPath}: directory is empty, no manifest.json`);
 156|   const filesSha256 = buildFilesSha256(files);
 157|   const originalSha256 = computeDirectoryTreeHash(filesSha256);
 158|   return finalizePackage(
 159|     { sourceType: 'directory', sourcePath: dirPath, originalSha256, crxPublicKey: null, crxIdBytes: null },
 160|     files,
 161|   );
 162| }
 163| 
 164| function importFile(filePath) {
 165|   let bytes;
 166|   try {
 167|     bytes = fs.readFileSync(filePath);
 168|   } catch {
 169|     throw err('PACKAGE_NOT_FOUND', `package file does not exist or is not readable: ${filePath}`);
 170|   }
 171|   // Original SHA is recorded FIRST, before any parsing or modification.
 172|   const originalSha256 = sha256Hex(bytes);
 173|   const sourceType = detectSourceType(bytes);
 174|   if (!sourceType) {
 175|     throw err('UNKNOWN_PACKAGE_FORMAT', `package ${filePath}: not a CRX ("Cr24") or ZIP ("PK\\x03\\x04") file`);
 176|   }
 177| 
 178|   if (sourceType === 'zip') {
 179|     const rawFiles = extractZipSafe(bytes);
 180|     const files = new Map();
 181|     for (const [name, data] of rawFiles) files.set(normalizeEntryName(name), data);
 182|     return finalizePackage(
 183|       { sourceType: 'zip', sourcePath: filePath, originalSha256, crxPublicKey: null, crxIdBytes: null },
 184|       files,
 185|     );
 186|   }
 187| 
 188|   // CRX.
 189|   const crx = parseCrx(bytes);
 190|   const derivedIdBytes = idBytesFromPublicKey(crx.publicKey);
 191|   if (crx.crxIdBytes && !derivedIdBytes.equals(crx.crxIdBytes)) {
 192|     throw err('CRX_ID_MISMATCH', `package ${filePath}: signed-header crx_id does not match the ID derived from the header public key`);
 193|   }
 194|   const rawFiles = extractZipSafe(Buffer.from(crx.zipData));
 195|   const files = new Map();
 196|   for (const [name, data] of rawFiles) files.set(normalizeEntryName(name), data);
 197|   return finalizePackage(
 198|     {
 199|       sourceType: 'crx',
 200|       sourcePath: filePath,
 201|       originalSha256,
 202|       crxPublicKey: crx.publicKey,
 203|       crxIdBytes: crx.crxIdBytes,
 204|     },
 205|     files,
 206|   );
 207| }
 208| 
 209| /**
 210|  * Import one extension package from a directory, .zip or .crx path.
 211|  * Synchronous; read-only; throws ImporterError (with .code) on any problem.
 212|  */
 213| function importPackage(sourcePath) {
 214|   if (typeof sourcePath !== 'string' || sourcePath.length === 0) {
 215|     throw err('PACKAGE_NOT_FOUND', 'importPackage requires a non-empty path string');
 216|   }
 217|   let stat;
 218|   try {
 219|     stat = fs.statSync(sourcePath);
 220|   } catch {
 221|     throw err('PACKAGE_NOT_FOUND', `package path does not exist: ${sourcePath}`);
 222|   }
 223|   if (stat.isDirectory()) return importDirectory(sourcePath);
 224|   if (stat.isFile()) return importFile(sourcePath);
 225|   throw err('PACKAGE_NOT_FOUND', `package path is neither a file nor a directory: ${sourcePath}`);
 226| }
 227| 
 228| module.exports = {
 229|   importPackage,
 230|   detectSourceType,
 231|   computeDirectoryTreeHash,
 232|   sha256Hex,
 233| };
```

## 02_orchestrator/src/importer/zip-safe.cjs

- SHA-256：`160473394abed4ef141f719137bd9ed0ace97bc9b0b29084faa9770b882e93cd`
- 用途：安全 ZIP 解压：CD 预校验 + 本地头交叉核对 + 解压后大小复核
- 对应需求：THREAT_MODEL T-04 / T004
- 相关测试/证据：test:security (zip) 25/25
- 阅读状态：full；结论：finding；关联：F-10/F-16

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 safe ZIP extraction (in-memory only).
   4|  *
   5|  * Threats covered (THREAT_MODEL.md T-04 attack surface "ZIP 解压"):
   6|  *   - zip-slip / path traversal (`../`, absolute paths, drive letters,
   7|  *     backslash separators, NUL bytes)  -> ZIP_SLIP_PATH / ZIP_ABSOLUTE_PATH
   8|  *   - symlink entries (Unix mode symlink bit)          -> ZIP_SYMLINK
   9|  *   - encrypted entries (cannot inspect content)       -> ZIP_ENCRYPTED
  10|  *   - unsupported compression methods                  -> ZIP_UNSUPPORTED_METHOD
  11|  *   - zip bombs (declared sizes checked BEFORE any decompression,
  12|  *     decompressed sizes re-checked AFTER)              -> ZIP_FILE_TOO_LARGE /
  13|  *                                                          ZIP_TOTAL_TOO_LARGE
  14|  *   - too many entries                                 -> ZIP_TOO_MANY_FILES
  15|  *   - duplicate entry names (ambiguous input)          -> ZIP_DUPLICATE_ENTRY
  16|  *   - data-descriptor entries (bit 3 set)              -> ZIP_DATA_DESCRIPTOR_UNSUPPORTED
  17|  *   - truncated / corrupt archives                     -> ZIP_CORRUPT
  18|  *   - ZIP64 archives                                   -> ZIP64_UNSUPPORTED
  19|  *     (MVP honesty: we do not silently accept a format we cannot pre-validate.
  20|  *      Chrome-packed extension ZIPs in this project are far below the ZIP64
  21|  *      threshold; if a real package ever needs ZIP64, that is a T004 follow-up,
  22|  *      not a silent acceptance.)
  23|  *   - central directory lying about an entry (size/CRC/method differ from
  24|  *     the entry's own local header)                    -> ZIP_SIZE_MISMATCH
  25|  *     (cross-checked in parseCentralDirectory; see below)
  26|  *   - data-descriptor entries (sizes deferred past the data, bit 3 set)
  27|  *     -> ZIP_DATA_DESCRIPTOR_UNSUPPORTED (we cannot pre-validate them, so
  28|  *     we reject them explicitly instead of trusting the central directory
  29|  *     blindly; Chrome's packer and fflate both write sizes inline)
  30|  *
  31|  * Design: two phases.
  32|  *   Phase 1 — parse the End Of Central Directory + Central Directory by hand
  33|  *   (no decompression). Every entry is validated against the limits before
  34|  *   any byte is inflated. This is what makes the size limits meaningful:
  35|  *   fflate's unzipSync alone would decompress first and ask questions later.
  36|  *   Phase 1 then cross-checks every entry's local file header (CRC, sizes,
  37|  *   method, name) against the central directory — the local header is the
  38|  *   entry's own record, and a central directory that disagrees with it is
  39|  *   lying. The cross-check runs AFTER the policy validation, so a directly
  40|  *   unsupported method/size is reported with its own code.
  41|  *   (Empirically, fflate bounds its output by the central-directory
  42|  *   size, so a lying directory would otherwise silently truncate content
  43|  *   instead of failing loudly.)
  44|  *   Phase 2 — fflate `unzipSync` with a name filter (only validated names),
  45|  *   then verify each decompressed size equals the central-directory size
  46|  *   (defence against headers that lie about sizes).
  47|  *
  48|  * Extraction is to memory (Map<string, Buffer>) only. Nothing is ever written
  49|  * to disk by this module — there is no extraction path to traverse, and a
  50|  * symlink entry has no target to point at. Materialising a package on disk
  51|  * is the T005 runner's job, on a fresh temp dir it owns.
  52|  */
  53| const { unzipSync } = require('fflate');
  54| const { err } = require('./errors.cjs');
  55| 
  56| // --- Limits (frozen for MVP; changing them needs an ADR, not a quiet edit) ---
  57| const MAX_FILES = 1000; // Chrome extensions in this project have < 50 files.
  58| const MAX_FILE_BYTES = 16 * 1024 * 1024; // 16 MiB per file.
  59| const MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB uncompressed total.
  60| const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024; // 64 MiB compressed input.
  61| 
  62| // ZIP signatures.
  63| const SIG_LOCAL_HEADER = 0x04034b50;
  64| const SIG_CENTRAL_HEADER = 0x02014b50;
  65| const SIG_EOCD = 0x06054b50;
  66| const SIG_ZIP64_EOCD_LOCATOR = 0x07064b50;
  67| 
  68| // General-purpose bit flags (central directory, offset 8).
  69| const FLAG_ENCRYPTED = 0x0001;
  70| const FLAG_UTF8 = 0x0800;
  71| 
  72| // Unix file-type bits in the external attributes (central directory, offset 38).
  73| const S_IFMT = 0o170000;
  74| const S_IFLNK = 0o120000;
  75| const S_IFREG = 0o100000;
  76| 
  77| // Compression methods we accept.
  78| const METHOD_STORED = 0;
  79| const METHOD_DEFLATE = 8;
  80| 
  81| function isSafeEntryName(name) {
  82|   // Reject: empty, NUL, absolute paths (POSIX or Windows), drive letters,
  83|   // backslash separators, any '..' path segment.
  84|   if (typeof name !== 'string' || name.length === 0) return { ok: false, code: 'ZIP_SLIP_PATH', why: 'empty entry name' };
  85|   if (name.includes('\0')) return { ok: false, code: 'ZIP_SLIP_PATH', why: 'NUL byte in entry name' };
  86|   if (name.startsWith('/') || name.startsWith('\\')) return { ok: false, code: 'ZIP_ABSOLUTE_PATH', why: `absolute path: ${name}` };
  87|   if (/^[A-Za-z]:/.test(name)) return { ok: false, code: 'ZIP_ABSOLUTE_PATH', why: `drive-letter path: ${name}` };
  88|   if (name.includes('\\')) return { ok: false, code: 'ZIP_SLIP_PATH', why: `backslash separator: ${name}` };
  89|   const segments = name.split('/');
  90|   for (const seg of segments) {
  91|     if (seg === '..') return { ok: false, code: 'ZIP_SLIP_PATH', why: `parent traversal: ${name}` };
  92|   }
  93|   return { ok: true };
  94| }
  95| 
  96| /**
  97|  * Parse the End Of Central Directory record and the Central Directory.
  98|  * Returns { entries: [{ name, method, flags, compressedSize, uncompressedSize,
  99|  *                         externalAttrs, isDirectory }], comment }.
 100|  * Throws ImporterError on any structural problem. Performs NO decompression.
 101|  */
 102| function parseCentralDirectory(buf) {
 103|   if (!Buffer.isBuffer(buf)) throw err('ZIP_CORRUPT', 'ZIP input is not a Buffer');
 104|   if (buf.length < 22) throw err('ZIP_CORRUPT', 'archive too small for an End Of Central Directory record');
 105|   if (buf.length > MAX_ARCHIVE_BYTES) throw err('ZIP_TOTAL_TOO_LARGE', `archive is ${buf.length} bytes, limit ${MAX_ARCHIVE_BYTES}`);
 106| 
 107|   // EOCD is at the end; the comment (0..65535 bytes) precedes it. Scan back
 108|   // at most 65557 bytes for the EOCD signature.
 109|   const scanStart = Math.max(0, buf.length - 22 - 65535);
 110|   let eocdOffset = -1;
 111|   for (let i = buf.length - 22; i >= scanStart; i -= 1) {
 112|     if (buf.readUInt32LE(i) === SIG_EOCD) { eocdOffset = i; break; }
 113|   }
 114|   if (eocdOffset === -1) throw err('ZIP_CORRUPT', 'End Of Central Directory record not found');
 115| 
 116|   // EOCD layout (22 bytes): 0 sig(4) 4 disk(2) 6 cd-start-disk(2)
 117|   // 8 entries-this-disk(2) 10 total-entries(2) 12 cd-size(4)
 118|   // 16 cd-offset(4) 20 comment-len(2).
 119|   const diskEntries = buf.readUInt16LE(eocdOffset + 8);
 120|   const totalEntries = buf.readUInt16LE(eocdOffset + 10);
 121|   const cdSize = buf.readUInt32LE(eocdOffset + 12);
 122|   const cdOffset = buf.readUInt32LE(eocdOffset + 16);
 123|   // ZIP64 markers: 0xFFFF / 0xFFFFFFFF mean "see ZIP64 records" — rejected.
 124|   if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
 125|     throw err('ZIP64_UNSUPPORTED', 'ZIP64 archives are not supported by the MVP importer');
 126|   }
 127|   if (totalEntries !== diskEntries) throw err('ZIP_CORRUPT', 'multi-disk archives are not supported');
 128|   // A ZIP64 EOCD locator anywhere near the EOCD is also a ZIP64 archive.
 129|   if (eocdOffset >= 20 && buf.readUInt32LE(eocdOffset - 20) === SIG_ZIP64_EOCD_LOCATOR) {
 130|     throw err('ZIP64_UNSUPPORTED', 'ZIP64 archives are not supported by the MVP importer');
 131|   }
 132|   if (cdOffset + cdSize > buf.length) throw err('ZIP_CORRUPT', 'Central Directory extends past end of archive');
 133| 
 134|   const entries = [];
 135|   let p = cdOffset;
 136|   for (let i = 0; i < totalEntries; i += 1) {
 137|     if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CENTRAL_HEADER) {
 138|       throw err('ZIP_CORRUPT', `Central Directory entry ${i} is truncated or has a bad signature`);
 139|     }
 140|     const flags = buf.readUInt16LE(p + 8);
 141|     const method = buf.readUInt16LE(p + 10);
 142|     const crc = buf.readUInt32LE(p + 16);
 143|     const compressedSize = buf.readUInt32LE(p + 20);
 144|     const uncompressedSize = buf.readUInt32LE(p + 24);
 145|     const nameLen = buf.readUInt16LE(p + 28);
 146|     const extraLen = buf.readUInt16LE(p + 30);
 147|     const commentLen = buf.readUInt16LE(p + 32);
 148|     const externalAttrs = buf.readUInt32LE(p + 38);
 149|     const localHeaderOffset = buf.readUInt32LE(p + 42);
 150|     const nameStart = p + 46;
 151|     const nameEnd = nameStart + nameLen;
 152|     if (nameEnd + extraLen + commentLen > buf.length) {
 153|       throw err('ZIP_CORRUPT', `Central Directory entry ${i} name/extra/comment overruns the archive`);
 154|     }
 155|     // ZIP64 extra field (0x0001) carrying real sizes -> reject, same as above.
 156|     let extraP = nameEnd;
 157|     const extraEnd = nameEnd + extraLen;
 158|     while (extraP + 4 <= extraEnd) {
 159|       const tag = buf.readUInt16LE(extraP);
 160|       const size = buf.readUInt16LE(extraP + 2);
 161|       if (tag === 0x0001) throw err('ZIP64_UNSUPPORTED', 'ZIP64 extra field present; not supported by the MVP importer');
 162|       extraP += 4 + size;
 163|     }
 164|     const nameBuf = buf.subarray(nameStart, nameEnd);
 165|     const name = (flags & FLAG_UTF8) !== 0
 166|       ? nameBuf.toString('utf8')
 167|       : nameBuf.toString('latin1');
 168|     entries.push({
 169|       name,
 170|       method,
 171|       flags,
 172|       crc,
 173|       compressedSize,
 174|       uncompressedSize,
 175|       externalAttrs,
 176|       localHeaderOffset,
 177|       isDirectory: name.endsWith('/'),
 178|     });
 179|     p = nameEnd + extraLen + commentLen;
 180|   }
 181|   if (entries.length !== totalEntries) throw err('ZIP_CORRUPT', 'Central Directory entry count mismatch');
 182|   return { entries };
 183| }
 184| 
 185| /**
 186|  * Cross-check every central-directory entry against its own local file
 187|  * header (the entry's own record, at the offset the CD itself declares).
 188|  * A central directory that disagrees with the local headers is lying, and
 189|  * the archive is rejected instead of being silently truncated or
 190|  * over-decompressed. Data-descriptor entries (flag bit 3: sizes deferred
 191|  * past the data) cannot be pre-validated and are rejected explicitly.
 192|  */
 193| function verifyLocalHeaders(buf, entries) {
 194|   for (const e of entries) {
 195|     const lo = e.localHeaderOffset;
 196|     if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== SIG_LOCAL_HEADER) {
 197|       throw err('ZIP_CORRUPT', `entry ${e.name}: local file header missing or bad signature at offset ${lo}`);
 198|     }
 199|     const lFlags = buf.readUInt16LE(lo + 6);
 200|     const lMethod = buf.readUInt16LE(lo + 8);
 201|     const lCrc = buf.readUInt32LE(lo + 14);
 202|     const lCSize = buf.readUInt32LE(lo + 18);
 203|     const lUSize = buf.readUInt32LE(lo + 22);
 204|     const lNameLen = buf.readUInt16LE(lo + 26);
 205|     const lExtraLen = buf.readUInt16LE(lo + 28);
 206|     if (lo + 30 + lNameLen + lExtraLen > buf.length) {
 207|       throw err('ZIP_CORRUPT', `entry ${e.name}: local file header name/extra overruns the archive`);
 208|     }
 209|     if ((lFlags & 0x0008) !== 0) {
 210|       throw err('ZIP_DATA_DESCRIPTOR_UNSUPPORTED', `entry ${e.name} uses a data descriptor (flag bit 3); sizes cannot be pre-validated`);
 211|     }
 212|     const lName = ((lFlags & FLAG_UTF8) !== 0
 213|       ? buf.subarray(lo + 30, lo + 30 + lNameLen).toString('utf8')
 214|       : buf.subarray(lo + 30, lo + 30 + lNameLen).toString('latin1'));
 215|     if (lName !== e.name) {
 216|       throw err('ZIP_CORRUPT', `entry ${e.name}: local header name ${JSON.stringify(lName)} differs from central directory name`);
 217|     }
 218|     if (lMethod !== e.method) {
 219|       throw err('ZIP_CORRUPT', `entry ${e.name}: local header method ${lMethod} differs from central directory method ${e.method}`);
 220|     }
 221|     if (lCrc !== e.crc || lCSize !== e.compressedSize || lUSize !== e.uncompressedSize) {
 222|       throw err('ZIP_SIZE_MISMATCH', `entry ${e.name}: local header (crc ${lCrc.toString(16)}, csize ${lCSize}, usize ${lUSize}) disagrees with central directory (crc ${e.crc.toString(16)}, csize ${e.compressedSize}, usize ${e.uncompressedSize})`);
 223|     }
 224|   }
 225| }
 226| 
 227| /**
 228|  * Validate every central-directory entry against the safety policy.
 229|  * Throws ImporterError on the first violation. No decompression happens here.
 230|  */
 231| function validateEntries(entries) {
 232|   if (entries.length === 0) throw err('ZIP_CORRUPT', 'archive contains no entries');
 233|   if (entries.length > MAX_FILES) throw err('ZIP_TOO_MANY_FILES', `${entries.length} entries, limit ${MAX_FILES}`);
 234|   const seenNames = new Set();
 235|   let total = 0;
 236|   for (const e of entries) {
 237|     if (e.isDirectory) continue; // Directories carry no content; still counted above.
 238|     if (seenNames.has(e.name)) throw err('ZIP_DUPLICATE_ENTRY', `duplicate entry name rejected: ${e.name}`);
 239|     seenNames.add(e.name);
 240|     const nameCheck = isSafeEntryName(e.name);
 241|     if (!nameCheck.ok) throw err(nameCheck.code, `unsafe entry name rejected`, nameCheck.why);
 242|     if ((e.flags & FLAG_ENCRYPTED) !== 0) throw err('ZIP_ENCRYPTED', `encrypted entry rejected: ${e.name}`);
 243|     if (e.method !== METHOD_STORED && e.method !== METHOD_DEFLATE) {
 244|       throw err('ZIP_UNSUPPORTED_METHOD', `entry ${e.name} uses compression method ${e.method} (only stored/deflate)`);
 245|     }
 246|     const unixMode = (e.externalAttrs >>> 16) & 0xffff;
 247|     if (unixMode !== 0) {
 248|       const fileType = unixMode & S_IFMT;
 249|       if (fileType === S_IFLNK) throw err('ZIP_SYMLINK', `symlink entry rejected: ${e.name}`);
 250|       if (fileType !== 0 && fileType !== S_IFREG) {
 251|         throw err('ZIP_UNSUPPORTED_METHOD', `entry ${e.name} is not a regular file (unix mode ${unixMode.toString(8)})`);
 252|       }
 253|     }
 254|     if (e.uncompressedSize > MAX_FILE_BYTES) {
 255|       throw err('ZIP_FILE_TOO_LARGE', `entry ${e.name} is ${e.uncompressedSize} bytes uncompressed, limit ${MAX_FILE_BYTES}`);
 256|     }
 257|     total += e.uncompressedSize;
 258|     if (total > MAX_TOTAL_BYTES) throw err('ZIP_TOTAL_TOO_LARGE', `total uncompressed size exceeds ${MAX_TOTAL_BYTES} bytes`);
 259|   }
 260|   return total;
 261| }
 262| 
 263| /**
 264|  * Safely extract a ZIP archive (Buffer) to an in-memory file map.
 265|  * Returns Map<string, Buffer> (regular files only; directory entries skipped).
 266|  * Throws ImporterError on any policy violation or corruption.
 267|  */
 268| function extractZipSafe(buf) {
 269|   const { entries } = parseCentralDirectory(buf);
 270|   validateEntries(entries);
 271|   // Cross-check local headers AFTER the policy validation, so that a
 272|   // directly unsupported method/size is reported with its own code
 273|   // (ZIP_UNSUPPORTED_METHOD / ZIP_FILE_TOO_LARGE) rather than as a generic
 274|   // inconsistency; a supported-but-lying archive is caught here.
 275|   verifyLocalHeaders(buf, entries);
 276|   const allowed = new Set(entries.filter((e) => !e.isDirectory).map((e) => e.name));
 277|   let out;
 278|   try {
 279|     out = unzipSync(new Uint8Array(buf), { filter: (file) => allowed.has(file.name) });
 280|   } catch (e) {
 281|     throw err('ZIP_CORRUPT', `fflate failed to decompress archive: ${e.message}`);
 282|   }
 283|   // Verify decompressed sizes match the central directory (headers must not lie).
 284|   const byName = new Map(entries.map((e) => [e.name, e]));
 285|   const result = new Map();
 286|   for (const [name, data] of Object.entries(out)) {
 287|     const expected = byName.get(name);
 288|     if (!expected) throw err('ZIP_CORRUPT', `decompressed unexpected entry: ${name}`);
 289|     if (data.length !== expected.uncompressedSize) {
 290|       throw err('ZIP_SIZE_MISMATCH', `entry ${name} decompressed to ${data.length} bytes, central directory says ${expected.uncompressedSize}`);
 291|     }
 292|     result.set(name, Buffer.from(data));
 293|   }
 294|   if (result.size !== allowed.size) {
 295|     throw err('ZIP_CORRUPT', `decompressed ${result.size} files, expected ${allowed.size}`);
 296|   }
 297|   return result;
 298| }
 299| 
 300| module.exports = {
 301|   MAX_FILES,
 302|   MAX_FILE_BYTES,
 303|   MAX_TOTAL_BYTES,
 304|   MAX_ARCHIVE_BYTES,
 305|   isSafeEntryName,
 306|   parseCentralDirectory,
 307|   validateEntries,
 308|   verifyLocalHeaders,
 309|   extractZipSafe,
 310| };
```

## 02_orchestrator/src/importer/lint.cjs

- SHA-256：`69ce703be89a0499c06d1fffd208b3870d266b7d8965af365fccd89f60ff48e3`
- 用途：语法 + 禁用模式检查（npm run lint，125/125）
- 对应需求：T004
- 相关测试/证据：npm run lint
- 阅读状态：full；结论：finding；关联：F-09

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 `npm run lint`.
   4|  *
   5|  * A small, honest lint gate for the importer module (there is no ESLint
   6|  * config in this project yet, and inventing a full lint setup is out of
   7|  * T004's scope). It checks every `.cjs` file under
   8|  * `02_orchestrator/src/importer/` for:
   9|  *   1. Syntax validity (`node --check`).
  10|  *   2. `'use strict'` present at the top.
  11|  *   3. A task header comment naming the module's purpose.
  12|  *   4. Forbidden patterns in LIBRARY files (everything except the test and
  13|  *      lint scripts themselves):
  14|  *        - `fs.writeFile*` / `createWriteStream` / `appendFile*` — the
  15|  *          importer is read-only by design (THREAT_MODEL.md T-05: the
  16|  *          observer must never silently alter a package).
  17|  *        - `child_process` / `execSync` / `spawn(` — no subprocesses.
  18|  *        - `eval(` / `new Function(` — no dynamic code execution.
  19|  *        - `process.exit(` — library code must throw, not exit.
  20|  *        - `http.request` / `fetch(` / `net.connect` — no network.
  21|  *   5. Test scripts (test-*.cjs) are allowed the filesystem writes they need
  22|  *      for temp fixtures, but are still syntax-checked and must not contain
  23|  *      `eval(`/`new Function(`/network calls.
  24|  *      The lint script itself (lint.cjs) is exempt from the pattern checks:
  25|  *      it DEFINES the forbidden patterns, so its own source trivially
  26|  *      contains them as data. It is still syntax-checked and header-checked.
  27|  *
  28|  * Exit code is non-zero on ANY violation. Logs go to stdout.
  29|  */
  30| const fs = require('node:fs');
  31| const path = require('node:path');
  32| const { execFileSync } = require('node:child_process');
  33| 
  34| const DIR = __dirname;
  35| 
  36| const FORBIDDEN_LIBRARY = [
  37|   { pattern: /\bfs\.writeFile(Sync)?\b/, label: 'fs.writeFile (importer is read-only)' },
  38|   { pattern: /\bfs\.appendFile(Sync)?\b/, label: 'fs.appendFile (importer is read-only)' },
  39|   { pattern: /\bcreateWriteStream\b/, label: 'createWriteStream (importer is read-only)' },
  40|   { pattern: /\bchild_process\b/, label: 'child_process' },
  41|   { pattern: /\bexecSync\b/, label: 'execSync' },
  42|   { pattern: /\bspawn\s*\(/, label: 'spawn(' },
  43|   { pattern: /\beval\s*\(/, label: 'eval(' },
  44|   { pattern: /\bnew Function\s*\(/, label: 'new Function(' },
  45|   { pattern: /\bprocess\.exit\s*\(/, label: 'process.exit(' },
  46|   { pattern: /\bhttp\.request\b/, label: 'http.request' },
  47|   { pattern: /\bnet\.connect\b/, label: 'net.connect' },
  48|   { pattern: /(?<![\w$.])fetch\s*\(/, label: 'fetch(' },
  49| ];
  50| 
  51| const FORBIDDEN_TEST = [
  52|   { pattern: /\beval\s*\(/, label: 'eval(' },
  53|   { pattern: /\bnew Function\s*\(/, label: 'new Function(' },
  54|   { pattern: /\bhttp\.request\b/, label: 'http.request' },
  55|   { pattern: /\bnet\.connect\b/, label: 'net.connect' },
  56|   { pattern: /(?<![\w$.])fetch\s*\(/, label: 'fetch(' },
  57| ];
  58| 
  59| let passed = 0;
  60| let failed = 0;
  61| const failures = [];
  62| 
  63| function check(cond, label, detail) {
  64|   if (cond) {
  65|     passed += 1;
  66|     console.log(`PASS ${label}`);
  67|   } else {
  68|     failed += 1;
  69|     failures.push(label);
  70|     console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  71|   }
  72| }
  73| 
  74| function main() {
  75|   const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.cjs')).sort();
  76|   check(files.length > 0, 'lint: importer directory contains .cjs files', `found ${files.length}`);
  77|   for (const file of files) {
  78|     const full = path.join(DIR, file);
  79|     const src = fs.readFileSync(full, 'utf8');
  80|     const isTest = file.startsWith('test-');
  81| 
  82|     // 1. Syntax.
  83|     try {
  84|       execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
  85|       check(true, `lint: ${file} syntax OK`);
  86|     } catch (e) {
  87|       check(false, `lint: ${file} syntax OK`, String(e.stderr || e.message).split('\n')[0]);
  88|       continue;
  89|     }
  90| 
  91|     // 2. 'use strict'.
  92|     check(/^'use strict';/m.test(src), `lint: ${file} has 'use strict'`);
  93| 
  94|     // 3. Header comment naming the module.
  95|     check(src.includes('P015-T004'), `lint: ${file} has a P015-T004 header comment`);
  96| 
  97|     // 4/5. Forbidden patterns. Comments are stripped first: a linter checks
  98|     // CODE, and documentation that names a forbidden API (e.g. this file's
  99|     // own rule list) must not false-positive. lint.cjs itself is exempt:
 100|     // it defines the patterns, so its source trivially contains them as data.
 101|     const codeOnly = src
 102|       .replace(/\/\*[\s\S]*?\*\//g, '')
 103|       .replace(/(^|[^:])\/\/.*$/gm, '$1');
 104|     if (file !== 'lint.cjs') {
 105|       const rules = isTest ? FORBIDDEN_TEST : FORBIDDEN_LIBRARY;
 106|       for (const rule of rules) {
 107|         check(!rule.pattern.test(codeOnly), `lint: ${file} contains no ${rule.label}`);
 108|       }
 109|     }
 110|   }
 111| 
 112|   console.log(`\nlint — ${passed} passed, ${failed} failed`);
 113|   if (failed > 0) {
 114|     console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
 115|     process.exit(1);
 116|   }
 117| }
 118| 
 119| main();
```

## 02_orchestrator/src/importer/errors.cjs

- SHA-256：`e6e1ab4d321db85bf2eb0ea0eb1dffc7935c66c1591039f4efd86626e47fdf05`
- 用途：ImporterError 稳定错误码
- 对应需求：T004
- 相关测试/证据：test:unit
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 package importer — typed error codes.
   4|  *
   5|  * Every failure raised by the importer modules carries a stable `code`
   6|  * (and a human-readable `message`). Callers (T005 runner, T009 evaluator,
   7|  * tests) branch on `code`, never on message text.
   8|  *
   9|  * Codes are grouped by layer:
  10|  *   PACKAGE_*   import source / format detection
  11|  *   DIRECTORY_* unpacked-directory import limits
  12|  *   ZIP_*       safe ZIP extraction (zip-slip, bombs, corruption)
  13|  *   CRX_*       Chrome CRX container parsing
  14|  *   MANIFEST_*  manifest.json parsing and MV3 validation
  15|  *   IDENTITY_*  V1/V2 identity and version verification
  16|  */
  17| class ImporterError extends Error {
  18|   constructor(code, message, detail) {
  19|     super(detail ? `${message} (${detail})` : message);
  20|     this.name = 'ImporterError';
  21|     this.code = code;
  22|     if (detail !== undefined) this.detail = detail;
  23|   }
  24| }
  25| 
  26| function err(code, message, detail) {
  27|   return new ImporterError(code, message, detail);
  28| }
  29| 
  30| module.exports = { ImporterError, err };
```

## 02_orchestrator/src/importer/index.cjs

- SHA-256：`ee6bf17e2a02d8a151eaeeb326266e906784adec57d22212cc44e2cba1c09981`
- 用途：importer 公共 API 出口
- 对应需求：T004
- 相关测试/证据：test:unit
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 package importer — public API.
   4|  *
   5|  *   const { importPackage, verifyPair, readManifest, extractZipSafe } =
   6|  *     require('./index.cjs');
   7|  *
   8|  *   const v1 = importPackage('04_fixtures/F01/v1');        // directory
   9|  *   const v2 = importPackage('04_fixtures/F01/v2.crx');    // CRX file
  10|  *   const verdict = verifyPair(v1, v2);                     // { ok, status, ... }
  11|  *
  12|  * All modules are synchronous, read-only, and dependency-free apart from
  13|  * fflate (ZIP decompression) and node:crypto. No network, no child
  14|  * processes, no disk writes.
  15|  */
  16| const { importPackage, detectSourceType, computeDirectoryTreeHash, sha256Hex } = require('./package-importer.cjs');
  17| const { readManifest, parseChromeVersion, compareVersions } = require('./manifest-reader.cjs');
  18| const { deriveExtensionId, resolveExtensionId, verifyPair } = require('./identity-verifier.cjs');
  19| const { parseCrx, idBytesFromPublicKey } = require('./crx.cjs');
  20| const { extractZipSafe, parseCentralDirectory, validateEntries } = require('./zip-safe.cjs');
  21| const { ImporterError, err } = require('./errors.cjs');
  22| 
  23| module.exports = {
  24|   importPackage,
  25|   detectSourceType,
  26|   computeDirectoryTreeHash,
  27|   sha256Hex,
  28|   readManifest,
  29|   parseChromeVersion,
  30|   compareVersions,
  31|   deriveExtensionId,
  32|   resolveExtensionId,
  33|   verifyPair,
  34|   parseCrx,
  35|   idBytesFromPublicKey,
  36|   extractZipSafe,
  37|   parseCentralDirectory,
  38|   validateEntries,
  39|   ImporterError,
  40|   err,
  41| };
```

## 02_orchestrator/src/importer/README.md

- SHA-256：`df3aa3015ca046c6f99b556cab739d7d455197282e129aa38e0170bd2c0dff49`
- 用途：importer 设计决策与验收命令
- 对应需求：T004
- 相关测试/证据：—
- 阅读状态：full；结论：clean

```markdown
   1| # P015-T004 Package Importer
   2| 
   3| S2 包导入：安全导入 V1/V2 扩展包（本地目录 / ZIP / CRX），提取 MV3 元数据，
   4| 验证同一扩展身份。只读、同步、无网络、无子进程、不写磁盘。
   5| 
   6| ## 模块
   7| 
   8| | 文件 | 职责 |
   9| |---|---|
  10| | `errors.cjs` | `ImporterError`（带稳定 `code`）与错误码分组 |
  11| | `zip-safe.cjs` | 安全 ZIP 解压：先手写解析 Central Directory 预校验（大小/数量/名称/加密/方法/符号链接），再用 fflate 解压，最后核对解压后大小与目录一致。只解到内存。 |
  12| | `crx.cjs` | CRX v3 解析：magic/version/header 长度、最小 protobuf 读数器、取签名头里的公钥与 crx_id。 |
  13| | `manifest-reader.cjs` | `manifest.json` 解析与 MV3 校验：只接受 `manifest_version: 3`；提取名称/版本/permissions/host_permissions/options page/service worker/update_url/key；Chrome 版本格式校验（1–4 段，每段 0–65535）。 |
  14| | `identity-verifier.cjs` | Chrome 扩展 ID 推导（SHA-256(公钥) 前 16 字节，每 nibble 映射 a–p）；V1/V2 配对验证：稳定 ID → 同一 ID → V2 版本严格大于 V1。无 key 时报 `UPDATE_ID_UNSTABLE`，不强行比对。 |
  15| | `package-importer.cjs` | `importPackage(path)`：目录 / ZIP / CRX 统一入口。原包 SHA-256 在任何解析/修改前记录；CRX 永不静默重打包；目录导入不跟随符号链接；manifest 必须在包根目录。 |
  16| | `index.cjs` | 公共 API 出口。 |
  17| | `test-unit.cjs` | 单元测试（`npm run test:unit [-- importer|manifest]`）。 |
  18| | `test-zip-security.cjs` | ZIP 安全测试（`npm run test:security -- zip`）。 |
  19| | `lint.cjs` | 语法 + 禁用模式检查（`npm run lint`）。 |
  20| 
  21| ## 关键设计决策（冻结口径的落地）
  22| 
  23| - **原包 SHA 优先**：ZIP/CRX 取文件字节 SHA-256；目录取 tree hash（按 relPath 排序的
  24|   `"<relPath>\0<fileSha256Hex>\n"` 行拼接后 SHA-256）。SHA 在解析前记录；instrumented
  25|   包的 SHA 由 T005 另行记录，两者分开（THREAT_MODEL.md T-05）。
  26| - **MV3 only**：`manifest_version !== 3` 一律拒绝（MV2 报
  27|   `MANIFEST_VERSION_UNSUPPORTED`）。Firefox/Safari 不在范围。
  28| - **ID 不稳定不强行比对**：无 `key` 且无 CRX 公钥时，`verifyPair` 返回
  29|   `UPDATE_ID_UNSTABLE`（既非 MATCH 也非 MISMATCH），runner 不得据此放行。
  30| - **V2 版本必须严格大于 V1**：Chrome 不会向等于或更低版本“更新”；违反报
  31|   `VERSION_NOT_INCREASING`。
  32| - **ZIP 安全两阶段**：先解析 Central Directory 预校验（fflate 解压前），再解压，
  33|   再核对解压后大小。拒绝：zip-slip/`..`/绝对路径/盘符/反斜杠/NUL、符号链接、
  34|   加密条目、stored/deflate 以外的方法、ZIP64、超限（>1000 文件、单文件 >16 MiB、
  35|   总计 >64 MiB、压缩包 >64 MiB）、损坏/截断。
  36| - **不猜测包结构**：manifest 必须在包根目录；ZIP 里包了一层 wrapper 目录时不自动
  37|   剥离，报 `MANIFEST_NOT_FOUND`。CRX 不做签名验证（importer 不是商店；包本身即
  38|   不可信测试输入；签名验证的缺失已记入 KNOWN_LIMITATIONS.md）。
  39| - **不写磁盘**：importer 只读；物化到临时目录是 T005 runner 的事。lint 会检查
  40|   库文件里没有 `fs.write*` / `createWriteStream` / `child_process` / `eval`。
  41| 
  42| ## 验收命令
  43| 
  44| ```bash
  45| npm run test:unit -- importer   # PackageImporter + 身份校验 + CRX 解析
  46| npm run test:unit -- manifest   # ManifestReader
  47| npm run test:security -- zip    # ZIP 安全（zip-slip、炸弹、损坏、加密、符号链接…）
  48| npm run lint                    # 语法 + 禁用模式
  49| ```
  50| 
  51| 回归（T002/T003 不得被破坏）：
  52| 
  53| ```bash
  54| npm run validate:schemas        # 52/52
  55| npm run test:contracts          # 46/46
  56| npm run verify:fixture-hashes   # 177 文件全匹配
  57| npm run test:fixtures           # 静态 353/353 + live 8/8
  58| ```
  59| 
  60| ## 给 T005 的依赖（T004 不实现）
  61| 
  62| - runner 须每次运行前清理 profile 目录（S0 缺陷 #1 仍未修）。
  63| - runner 须 honour `fixture.json` 的 `update.available=false`（F08）。
  64| - runner 须记录 V2 阶段本地请求（E8，否则 F01 误判 NO_EGRESS_OBSERVED）。
  65| - oracle 比较须忽略 `freeze.volatileFields` 且只比 §4 判定输入。
  66| - 本模块返回的 `Package.files` 是内存 Map；需要落盘时由 runner 在自己拥有的
  67|   临时目录内物化，并记录 instrumented SHA；不得改动原包文件。
```
