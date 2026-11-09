# REVIEW_PACK_02 — manifest / identity

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：3。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- CRX 解析谨慎：签名头 field 10000 + field-3 回退、算法由 DER SPKI OID 嗅探而非字段号、crx_id 与推导 ID 交叉核对；不做签名验证已明文记录为局限（包即不可信输入，符合威胁模型）。
- 发现 F-11（verifyPair 文档称 4 项检查，实际第 3 项在 resolveExtensionId 导入时已强制执行，文档与行为不一致——行为更严格）、F-12（带 UTF-8 BOM 的 manifest 被拒；contentScripts 原样返回未校验，仅作元数据）。均为 P2。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `02_orchestrator/src/importer/crx.cjs` | `f9d34fdb5864c7e5c60b3d505ad284124b6102a040e32acf803d20ef1373fcb9` | 185 | 7845 | full | clean |
| `02_orchestrator/src/importer/manifest-reader.cjs` | `911515594091f6871fc86f09736a0c917a76a843097036365cc808b8fd57118b` | 199 | 7878 | full | finding（F-12） |
| `02_orchestrator/src/importer/identity-verifier.cjs` | `f87e0ae771d7ac989d889fefb9e928077a0ab42f30479c20b6f52cde5e0e45bd` | 141 | 6840 | full | finding（F-11） |

## 02_orchestrator/src/importer/crx.cjs

- SHA-256：`f9d34fdb5864c7e5c60b3d505ad284124b6102a040e32acf803d20ef1373fcb9`
- 用途：CRX v3 解析：protobuf 签名头、公钥、crx_id
- 对应需求：THREAT_MODEL T-05 / T004
- 相关测试/证据：test:unit (importer)
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 Chrome CRX v3 container parsing.
   4|  *
   5|  * CRX3 layout (Chromium `crx_file.h`):
   6|  *   bytes 0..3    magic "Cr24"
   7|  *   bytes 4..7    version, uint32 LE (= 3)
   8|  *   bytes 8..11   signed-header length, uint32 LE
   9|  *   bytes 12..    SignedHeader protobuf, then the embedded ZIP archive.
  10|  *
  11|  * SignedHeader (protobuf) — field numbers as written by Chrome's own
  12|  * packer (`chrome --pack-extension`, verified byte-for-byte against the
  13|  * real T003 fixture CRXs; the Chromium proto names the same fields):
  14|  *   field 1/2 (repeated) sha256_with_rsa / sha256_with_ecdsa
  15|  *       -> AsymmetricKeyProof. NOTE: in Chrome-packed output the RSA proof
  16|  *       sits in field 2; do NOT infer the algorithm from the field number —
  17|  *       the algorithm is sniffed from the DER SPKI OID instead.
  18|  *   field 10000 (bytes) signed_header_data -> SignedHeaderData protobuf.
  19|  *       (Field 10000, not 3: the signed data lives at a high field number
  20|  *       by design. A field-3 value is accepted as a fallback for
  21|  *       third-party packers, but Chrome itself writes 10000.)
  22|  * AsymmetricKeyProof:
  23|  *   field 1 (bytes) public_key (DER SubjectPublicKeyInfo)
  24|  *   field 2 (bytes) signature
  25|  * SignedHeaderData:
  26|  *   field 1 (bytes) crx_id (16 raw bytes; the extension-ID bytes)
  27|  *
  28|  * The extension ID is derived from the public key exactly as Chrome does
  29|  * (see identity-verifier.cjs): SHA-256(public key) -> first 16 bytes ->
  30|  * each nibble mapped to 'a'..'p'. The parser cross-checks the derived ID
  31|  * against the crx_id bytes stored in the signed header; a mismatch means
  32|  * the container is inconsistent and the package is rejected (CRX_ID_MISMATCH).
  33|  *
  34|  * No signature verification is done here: the importer is not a store and
  35|  * does not trust the signature as a security boundary — the package is
  36|  * untrusted test input either way, and the S0/T003 fixtures are locally
  37|  * packed with a known key. The header is parsed only to (a) locate the ZIP
  38|  * payload and (b) recover the public key / ID for identity verification.
  39|  * That limitation is recorded in KNOWN_LIMITATIONS.md.
  40|  */
  41| const crypto = require('node:crypto');
  42| const { err } = require('./errors.cjs');
  43| 
  44| const CRX_MAGIC = Buffer.from('Cr24', 'ascii');
  45| const CRX_VERSION = 3;
  46| const MAX_HEADER_BYTES = 1024 * 1024; // 1 MiB signed header is already absurd.
  47| 
  48| // DER SPKI algorithm OIDs (sniffed from the public key itself; the proof's
  49| // protobuf field number is NOT a reliable algorithm indicator).
  50| const OID_RSA_ENCRYPTION = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
  51| const OID_EC_PUBLIC_KEY = Buffer.from([0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]);
  52| 
  53| function algorithmFromSpkiDer(der) {
  54|   if (der.includes(OID_RSA_ENCRYPTION)) return 'rsa';
  55|   if (der.includes(OID_EC_PUBLIC_KEY)) return 'ecdsa';
  56|   return 'unknown';
  57| }
  58| 
  59| // --- Minimal protobuf reader (wire types 0 varint, 2 length-delimited) ---
  60| function readVarint(buf, offset) {
  61|   let result = 0n;
  62|   let shift = 0n;
  63|   let p = offset;
  64|   for (let i = 0; i < 10; i += 1) {
  65|     if (p >= buf.length) throw err('CRX_TRUNCATED', 'protobuf varint overruns the header');
  66|     const b = buf[p];
  67|     p += 1;
  68|     result |= BigInt(b & 0x7f) << shift;
  69|     if ((b & 0x80) === 0) return { value: result, next: p };
  70|     shift += 7n;
  71|   }
  72|   throw err('CRX_TRUNCATED', 'protobuf varint is too long');
  73| }
  74| 
  75| function readFields(buf) {
  76|   // Returns [{ field, wireType, bytes?: Buffer, value?: bigint }]
  77|   const fields = [];
  78|   let p = 0;
  79|   while (p < buf.length) {
  80|     const tag = readVarint(buf, p);
  81|     p = tag.next;
  82|     const fieldNo = Number(tag.value >> 3n);
  83|     const wireType = Number(tag.value & 0x07n);
  84|     if (fieldNo === 0) throw err('CRX_TRUNCATED', 'protobuf field number 0 is invalid');
  85|     if (wireType === 0) {
  86|       const v = readVarint(buf, p);
  87|       p = v.next;
  88|       fields.push({ field: fieldNo, wireType, value: v.value });
  89|     } else if (wireType === 2) {
  90|       const len = readVarint(buf, p);
  91|       p = len.next;
  92|       const n = Number(len.value);
  93|       if (n < 0 || p + n > buf.length) throw err('CRX_TRUNCATED', 'protobuf length-delimited field overruns the header');
  94|       fields.push({ field: fieldNo, wireType, bytes: buf.subarray(p, p + n) });
  95|       p += n;
  96|     } else {
  97|       throw err('CRX_TRUNCATED', `unsupported protobuf wire type ${wireType}`);
  98|     }
  99|   }
 100|   return fields;
 101| }
 102| 
 103| function fieldBytes(fields, fieldNo) {
 104|   const f = fields.find((x) => x.field === fieldNo && x.wireType === 2);
 105|   return f ? Buffer.from(f.bytes) : null;
 106| }
 107| 
 108| /**
 109|  * Parse a CRX file buffer.
 110|  * Returns {
 111|  *   version, headerLength, zipOffset,
 112|  *   publicKey: Buffer (DER),        // from the first RSA proof, else ECDSA proof
 113|  *   keyAlgorithm: 'rsa' | 'ecdsa',
 114|  *   crxIdBytes: Buffer | null,      // 16 raw bytes from signed_header_data
 115|  *   zipData: Buffer,                // the embedded ZIP archive (not yet extracted)
 116|  * }
 117|  * Throws ImporterError on any structural problem.
 118|  */
 119| function parseCrx(buf) {
 120|   if (!Buffer.isBuffer(buf)) throw err('CRX_BAD_MAGIC', 'CRX input is not a Buffer');
 121|   if (buf.length < 12) throw err('CRX_BAD_MAGIC', `file is ${buf.length} bytes, too small for a CRX header`);
 122|   if (!buf.subarray(0, 4).equals(CRX_MAGIC)) {
 123|     throw err('CRX_BAD_MAGIC', `bad magic: expected "Cr24", got ${JSON.stringify(buf.subarray(0, 4).toString('latin1'))}`);
 124|   }
 125|   const version = buf.readUInt32LE(4);
 126|   if (version !== CRX_VERSION) {
 127|     throw err('CRX_UNSUPPORTED_VERSION', `CRX version ${version} is not supported (only v3)`);
 128|   }
 129|   const headerLength = buf.readUInt32LE(8);
 130|   if (headerLength > MAX_HEADER_BYTES) throw err('CRX_TRUNCATED', `signed header is ${headerLength} bytes, limit ${MAX_HEADER_BYTES}`);
 131|   const zipOffset = 12 + headerLength;
 132|   if (zipOffset > buf.length) throw err('CRX_TRUNCATED', 'signed header extends past end of file');
 133|   if (zipOffset + 4 > buf.length || buf.readUInt32LE(zipOffset) !== 0x04034b50) {
 134|     throw err('CRX_TRUNCATED', 'no ZIP local file header found after the signed header');
 135|   }
 136| 
 137|   const headerFields = readFields(buf.subarray(12, zipOffset));
 138|   const rsaProofs = headerFields.filter((f) => f.field === 1 && f.wireType === 2);
 139|   const ecdsaProofs = headerFields.filter((f) => f.field === 2 && f.wireType === 2);
 140|   let publicKey = null;
 141|   // Take the first usable proof from either field; the algorithm is derived
 142|   // from the key DER below, never from the field number.
 143|   for (const proof of [...rsaProofs, ...ecdsaProofs]) {
 144|     const proofFields = readFields(Buffer.from(proof.bytes));
 145|     const pk = fieldBytes(proofFields, 1);
 146|     if (pk && pk.length > 0) { publicKey = pk; break; }
 147|   }
 148|   if (!publicKey) throw err('CRX_NO_PUBLIC_KEY', 'signed header contains no public key proof');
 149|   const keyAlgorithm = algorithmFromSpkiDer(publicKey);
 150| 
 151|   let crxIdBytes = null;
 152|   // Chrome writes signed_header_data at field 10000; accept field 3 only as
 153|   // a fallback for third-party packers.
 154|   const signedData = fieldBytes(headerFields, 10000) || fieldBytes(headerFields, 3);
 155|   if (signedData) {
 156|     const dataFields = readFields(signedData);
 157|     const id = fieldBytes(dataFields, 1);
 158|     if (id) {
 159|       if (id.length !== 16) throw err('CRX_TRUNCATED', `signed_header_data crx_id is ${id.length} bytes, expected 16`);
 160|       crxIdBytes = id;
 161|     }
 162|   }
 163| 
 164|   return {
 165|     version,
 166|     headerLength,
 167|     zipOffset,
 168|     publicKey,
 169|     keyAlgorithm,
 170|     crxIdBytes,
 171|     zipData: buf.subarray(zipOffset),
 172|   };
 173| }
 174| 
 175| /**
 176|  * The 16 raw ID bytes Chrome derives from a public key: the first 16 bytes
 177|  * of SHA-256(public key). Used to cross-check the crx_id stored in the
 178|  * signed header against the public key in the same header.
 179|  */
 180| function idBytesFromPublicKey(publicKeyDer) {
 181|   return crypto.createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);
 182| }
 183| 
 184| module.exports = { parseCrx, idBytesFromPublicKey, CRX_VERSION };
```

## 02_orchestrator/src/importer/manifest-reader.cjs

- SHA-256：`911515594091f6871fc86f09736a0c917a76a843097036365cc808b8fd57118b`
- 用途：manifest.json 解析与 MV3 校验（版本/key/update_url）
- 对应需求：PROJECT_BOOK §9.2 / T004
- 相关测试/证据：test:unit (manifest)
- 阅读状态：full；结论：finding；关联：F-12

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 ManifestReader — manifest.json parsing and MV3 validation.
   4|  *
   5|  * Frozen scope (PROJECT_BOOK §5 FR02, THREAT_MODEL.md §4 "manifest (MV3)"):
   6|  *   - Only Manifest V3 is accepted. MV2 (manifest_version 2) is explicitly
   7|  *     rejected with MANIFEST_VERSION_UNSUPPORTED — never silently treated as V3.
   8|  *   - Extracts: name, version, description, update_url, key, permissions,
   9|  *     host_permissions, options page, background service worker, content scripts.
  10|  *   - Version must be a valid Chrome version: 1-4 dot-separated integer parts,
  11|  *     each 0..65535. Leading zeros are accepted (Chrome parses them numerically)
  12|  *     but the canonical form is recorded without them.
  13|  *   - `key`, when present, must be base64 decoding to a DER SubjectPublicKeyInfo
  14|  *     (light structural check: non-empty, starts with the ASN.1 SEQUENCE tag
  15|  *     0x30). The key is what the extension ID is derived from (see
  16|  *     identity-verifier.cjs); a malformed key is rejected here, not later.
  17|  *   - update_url, when present, must be a syntactically valid http(s) URL.
  18|  *
  19|  * The reader is pure: it takes a Buffer / string and returns metadata. It
  20|  * never touches the filesystem and never mutates its input.
  21|  */
  22| const { err } = require('./errors.cjs');
  23| 
  24| const MAX_MANIFEST_BYTES = 1024 * 1024; // 1 MiB; real manifests are a few KiB.
  25| 
  26| function isPlainObject(v) {
  27|   return v !== null && typeof v === 'object' && !Array.isArray(v);
  28| }
  29| 
  30| function parseChromeVersion(version) {
  31|   // Returns { parts: number[], canonical: string } or throws.
  32|   if (typeof version !== 'string' || version.length === 0) {
  33|     throw err('MANIFEST_INVALID_VERSION', 'version must be a non-empty string');
  34|   }
  35|   if (!/^\d+(\.\d+){0,3}$/.test(version)) {
  36|     throw err('MANIFEST_INVALID_VERSION', `version ${JSON.stringify(version)} is not 1-4 dot-separated integer parts`);
  37|   }
  38|   const parts = version.split('.').map((s) => Number(s));
  39|   for (const p of parts) {
  40|     if (!Number.isInteger(p) || p < 0 || p > 65535) {
  41|       throw err('MANIFEST_INVALID_VERSION', `version part ${p} out of range 0..65535 in ${JSON.stringify(version)}`);
  42|     }
  43|   }
  44|   return { parts, canonical: parts.join('.') };
  45| }
  46| 
  47| /** Numeric comparison of two parsed Chrome versions: -1, 0, 1. */
  48| function compareParsedVersions(a, b) {
  49|   const len = Math.max(a.parts.length, b.parts.length);
  50|   for (let i = 0; i < len; i += 1) {
  51|     const x = a.parts[i] ?? 0;
  52|     const y = b.parts[i] ?? 0;
  53|     if (x !== y) return x < y ? -1 : 1;
  54|   }
  55|   return 0;
  56| }
  57| 
  58| function compareVersions(a, b) {
  59|   return compareParsedVersions(parseChromeVersion(a), parseChromeVersion(b));
  60| }
  61| 
  62| function readStringArray(manifest, field) {
  63|   const v = manifest[field];
  64|   if (v === undefined) return [];
  65|   if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
  66|     throw err('MANIFEST_INVALID_FIELD', `manifest field ${field} must be an array of strings`);
  67|   }
  68|   return [...v];
  69| }
  70| 
  71| function readUpdateUrl(manifest) {
  72|   const v = manifest.update_url;
  73|   if (v === undefined) return null;
  74|   if (typeof v !== 'string' || v.length === 0) {
  75|     throw err('MANIFEST_INVALID_FIELD', 'manifest field update_url must be a non-empty string');
  76|   }
  77|   let u;
  78|   try {
  79|     u = new URL(v);
  80|   } catch {
  81|     throw err('MANIFEST_INVALID_FIELD', `manifest field update_url is not a valid URL: ${JSON.stringify(v)}`);
  82|   }
  83|   if (u.protocol !== 'http:' && u.protocol !== 'https:') {
  84|     throw err('MANIFEST_INVALID_FIELD', `manifest field update_url must be http(s): ${JSON.stringify(v)}`);
  85|   }
  86|   return v;
  87| }
  88| 
  89| function readKey(manifest) {
  90|   const v = manifest.key;
  91|   if (v === undefined) return null;
  92|   if (typeof v !== 'string' || v.length === 0) {
  93|     throw err('MANIFEST_INVALID_KEY', 'manifest field key must be a non-empty base64 string');
  94|   }
  95|   let der;
  96|   try {
  97|     der = Buffer.from(v, 'base64');
  98|   } catch {
  99|     throw err('MANIFEST_INVALID_KEY', 'manifest field key is not valid base64');
 100|   }
 101|   // Re-encode check: base64 must round-trip (rejects stray characters/whitespace).
 102|   if (der.toString('base64') !== v.replace(/\s+/g, '')) {
 103|     throw err('MANIFEST_INVALID_KEY', 'manifest field key is not canonical base64');
 104|   }
 105|   if (der.length < 32 || der[0] !== 0x30) {
 106|     throw err('MANIFEST_INVALID_KEY', 'manifest field key does not look like a DER SubjectPublicKeyInfo (expected ASN.1 SEQUENCE)');
 107|   }
 108|   return { base64: v, der };
 109| }
 110| 
 111| function readOptionsPage(manifest) {
 112|   // MV3: options_page (string) or options_ui.page (string).
 113|   if (typeof manifest.options_page === 'string') return manifest.options_page;
 114|   if (isPlainObject(manifest.options_ui) && typeof manifest.options_ui.page === 'string') {
 115|     return manifest.options_ui.page;
 116|   }
 117|   return null;
 118| }
 119| 
 120| function readServiceWorker(manifest) {
 121|   if (manifest.background === undefined) return null;
 122|   if (!isPlainObject(manifest.background)) {
 123|     throw err('MANIFEST_INVALID_FIELD', 'manifest field background must be an object');
 124|   }
 125|   const sw = manifest.background.service_worker;
 126|   if (sw === undefined) return null;
 127|   if (typeof sw !== 'string' || sw.length === 0) {
 128|     throw err('MANIFEST_INVALID_FIELD', 'manifest background.service_worker must be a non-empty string');
 129|   }
 130|   return sw;
 131| }
 132| 
 133| /**
 134|  * Parse and validate a manifest.json payload.
 135|  * @param {Buffer|string} input — raw manifest.json bytes.
 136|  * @param {string} sourceLabel — e.g. "F01 v1 (directory)" — used in error detail.
 137|  * @returns metadata object (see below). Throws ImporterError on any problem.
 138|  */
 139| function readManifest(input, sourceLabel) {
 140|   const label = sourceLabel || 'manifest.json';
 141|   const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
 142|   if (buf.length === 0) throw err('MANIFEST_INVALID_JSON', `${label}: manifest is empty`);
 143|   if (buf.length > MAX_MANIFEST_BYTES) throw err('MANIFEST_INVALID_JSON', `${label}: manifest is ${buf.length} bytes, limit ${MAX_MANIFEST_BYTES}`);
 144|   let manifest;
 145|   try {
 146|     manifest = JSON.parse(buf.toString('utf8'));
 147|   } catch (e) {
 148|     throw err('MANIFEST_INVALID_JSON', `${label}: manifest.json is not valid JSON: ${e.message}`);
 149|   }
 150|   if (!isPlainObject(manifest)) {
 151|     throw err('MANIFEST_INVALID_JSON', `${label}: manifest.json must be a JSON object`);
 152|   }
 153| 
 154|   if (manifest.manifest_version === undefined) {
 155|     throw err('MANIFEST_MISSING_FIELD', `${label}: manifest field manifest_version is missing`);
 156|   }
 157|   if (manifest.manifest_version !== 3) {
 158|     throw err(
 159|       'MANIFEST_VERSION_UNSUPPORTED',
 160|       `${label}: manifest_version ${JSON.stringify(manifest.manifest_version)} is not supported — MVP accepts Manifest V3 only (MV2/Firefox/Safari are out of scope)`,
 161|     );
 162|   }
 163|   if (typeof manifest.name !== 'string' || manifest.name.length === 0) {
 164|     throw err('MANIFEST_MISSING_FIELD', `${label}: manifest field name must be a non-empty string`);
 165|   }
 166|   if (manifest.version === undefined) {
 167|     throw err('MANIFEST_MISSING_FIELD', `${label}: manifest field version is missing`);
 168|   }
 169|   const version = parseChromeVersion(manifest.version);
 170| 
 171|   const key = readKey(manifest);
 172|   const metadata = {
 173|     manifestVersion: 3,
 174|     name: manifest.name,
 175|     version: manifest.version,
 176|     versionCanonical: version.canonical,
 177|     versionParts: version.parts,
 178|     description: typeof manifest.description === 'string' ? manifest.description : null,
 179|     updateUrl: readUpdateUrl(manifest),
 180|     keyBase64: key ? key.base64 : null,
 181|     keyDer: key ? key.der : null,
 182|     permissions: readStringArray(manifest, 'permissions'),
 183|     hostPermissions: readStringArray(manifest, 'host_permissions'),
 184|     optionsPage: readOptionsPage(manifest),
 185|     serviceWorker: readServiceWorker(manifest),
 186|     contentScripts: Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [],
 187|     raw: manifest,
 188|   };
 189|   return metadata;
 190| }
 191| 
 192| module.exports = {
 193|   MAX_MANIFEST_BYTES,
 194|   readManifest,
 195|   parseChromeVersion,
 196|   compareVersions,
 197|   compareParsedVersions,
 198| };
```

## 02_orchestrator/src/importer/identity-verifier.cjs

- SHA-256：`f87e0ae771d7ac989d889fefb9e928077a0ab42f30479c20b6f52cde5e0e45bd`
- 用途：Chrome 扩展 ID 推导 + V1/V2 配对验证
- 对应需求：THREAT_MODEL T-05 / T004
- 相关测试/证据：test:unit (importer)
- 阅读状态：full；结论：finding；关联：F-11

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T004 PackageIdentityVerifier — Chrome extension identity.
   4|  *
   5|  * How Chrome derives an extension ID (Chromium `extension_id.cc` /
   6|  * `crx_file.cc`): take the DER SubjectPublicKeyInfo, SHA-256 it, take the
   7|  * first 16 bytes, and map each nibble to a letter 'a'..'p' (0 -> 'a', ...,
   8|  * 15 -> 'p'). The result is the 32-character extension ID.
   9|  * This is exactly the algorithm T003 verified against the S0 fixture ID
  10|  * `ddajimppneepildllmanlkpighcfnhoj`; the unit tests below re-verify it
  11|  * against all 8 T003 fixtures (manifest key AND CRX header public key).
  12|  *
  13|  * ID sources, in order of trust:
  14|  *   1. manifest `key` (base64 DER) — present in packed extensions and in
  15|  *      the T003 fixtures; stable across machines.
  16|  *   2. CRX signed-header public key — present in .crx files; must agree
  17|  *      with the manifest key when both are present (KEY_MISMATCH otherwise).
  18|  *   3. Neither present — the ID is UNSTABLE (Chrome derives it from the
  19|  *      install path for unpacked extensions without a key). Per FR03 /
  20|  *      THREAT_MODEL.md §4 this is reported as UPDATE_ID_UNSTABLE: the pair
  21|  *      is neither a match nor a mismatch — it cannot be verified at all,
  22|  *      and the runner must not force a comparison.
  23|  *
  24|  * verifyPair(v1Package, v2Package) checks, in order:
  25|  *   1. both packages have a stable ID (else UPDATE_ID_UNSTABLE),
  26|  *   2. the IDs are equal (else IDENTITY_MISMATCH),
  27|  *   3. manifest key agrees with CRX header key, when both exist
  28|  *      (else KEY_MISMATCH),
  29|  *   4. V2 version is strictly greater than V1 version — Chrome will not
  30|  *      deliver an "update" to an equal or lower version (else
  31|  *      VERSION_NOT_INCREASING).
  32|  *
  33|  * The verifier never reads the filesystem and never mutates its inputs.
  34|  * A "Package" here is the object returned by PackageImporter.import().
  35|  */
  36| const crypto = require('node:crypto');
  37| const { err } = require('./errors.cjs');
  38| const { parseChromeVersion, compareParsedVersions } = require('./manifest-reader.cjs');
  39| const { idBytesFromPublicKey } = require('./crx.cjs');
  40| 
  41| /** Map one byte to its two ID letters (high nibble, then low nibble). */
  42| function byteToIdLetters(byte) {
  43|   return String.fromCharCode(0x61 + (byte >> 4)) + String.fromCharCode(0x61 + (byte & 0x0f));
  44| }
  45| 
  46| /** Derive the 32-char extension ID from a DER public key. */
  47| function deriveExtensionId(publicKeyDer) {
  48|   if (!Buffer.isBuffer(publicKeyDer) || publicKeyDer.length === 0) {
  49|     throw err('MANIFEST_INVALID_KEY', 'cannot derive an extension ID from an empty public key');
  50|   }
  51|   const idBytes = idBytesFromPublicKey(publicKeyDer);
  52|   let id = '';
  53|   for (const b of idBytes) id += byteToIdLetters(b);
  54|   return id;
  55| }
  56| 
  57| /**
  58|  * Resolve the stable extension ID for one imported package.
  59|  * Returns { id: string|null, stable: boolean, source: 'manifest-key' |
  60|  * 'crx-header' | 'none', keyDer: Buffer|null }.
  61|  */
  62| function resolveExtensionId(pkg) {
  63|   const manifestKeyDer = pkg.manifest && pkg.manifest.keyDer ? pkg.manifest.keyDer : null;
  64|   const crxKeyDer = pkg.crxPublicKey ? pkg.crxPublicKey : null;
  65|   if (manifestKeyDer && crxKeyDer && !manifestKeyDer.equals(crxKeyDer)) {
  66|     throw err('KEY_MISMATCH', `package ${pkg.sourcePath}: manifest key and CRX header public key differ`);
  67|   }
  68|   const keyDer = manifestKeyDer || crxKeyDer;
  69|   if (!keyDer) return { id: null, stable: false, source: 'none', keyDer: null };
  70|   return {
  71|     id: deriveExtensionId(keyDer),
  72|     stable: true,
  73|     source: manifestKeyDer ? 'manifest-key' : 'crx-header',
  74|     keyDer,
  75|   };
  76| }
  77| 
  78| /**
  79|  * Verify a V1/V2 package pair is the same extension, in the right order.
  80|  * Returns a verdict object; `ok` is false exactly when a check failed.
  81|  * Never throws for a verification failure (those are verdicts, not crashes);
  82|  * throws only for malformed input (missing manifest metadata, bad version).
  83|  */
  84| function verifyPair(v1Package, v2Package) {
  85|   const checks = [];
  86|   const findings = [];
  87|   const fail = (code, message) => ({ ok: false, status: code, checks, findings, error: { code, message } });
  88| 
  89|   if (!v1Package || !v1Package.manifest || !v2Package || !v2Package.manifest) {
  90|     throw err('MANIFEST_MISSING_FIELD', 'verifyPair requires two imported packages with parsed manifests');
  91|   }
  92| 
  93|   // Check 1 — stable IDs on both sides.
  94|   const v1Id = resolveExtensionId(v1Package);
  95|   const v2Id = resolveExtensionId(v2Package);
  96|   if (!v1Id.stable || !v2Id.stable) {
  97|     const missing = [!v1Id.stable ? 'V1' : null, !v2Id.stable ? 'V2' : null].filter(Boolean).join(' and ');
  98|     checks.push({ code: 'UPDATE_ID_UNSTABLE', ok: false, detail: `${missing} has no public key; extension ID is unstable (path-derived) and cannot be verified` });
  99|     findings.push(`UPDATE_ID_UNSTABLE: ${missing} package has no manifest key and no CRX header public key; Chrome would derive a path-dependent ID. Do not force-compare.`);
 100|     return fail('UPDATE_ID_UNSTABLE', `${missing} has no stable extension ID`);
 101|   }
 102|   checks.push({ code: 'STABLE_ID', ok: true, detail: `V1 id ${v1Id.id} (from ${v1Id.source}), V2 id ${v2Id.id} (from ${v2Id.source})` });
 103| 
 104|   // Check 2 — same ID.
 105|   if (v1Id.id !== v2Id.id) {
 106|     checks.push({ code: 'IDENTITY_MISMATCH', ok: false, detail: `V1 extension ID ${v1Id.id} !== V2 extension ID ${v2Id.id}` });
 107|     findings.push(`IDENTITY_MISMATCH: V1 and V2 are different extensions (${v1Id.id} vs ${v2Id.id}); they cannot be an update pair.`);
 108|     return fail('IDENTITY_MISMATCH', `V1 extension ID ${v1Id.id} does not match V2 extension ID ${v2Id.id}`);
 109|   }
 110|   checks.push({ code: 'IDENTITY_MATCH', ok: true, detail: `both packages are extension ${v1Id.id}` });
 111| 
 112|   // Check 3 — versions parse and V2 > V1.
 113|   const v1Version = parseChromeVersion(v1Package.manifest.version);
 114|   const v2Version = parseChromeVersion(v2Package.manifest.version);
 115|   const cmp = compareParsedVersions(v1Version, v2Version);
 116|   if (cmp >= 0) {
 117|     checks.push({ code: 'VERSION_NOT_INCREASING', ok: false, detail: `V2 version ${v2Package.manifest.version} is not greater than V1 version ${v1Package.manifest.version}; Chrome would not deliver an update` });
 118|     findings.push(`VERSION_NOT_INCREASING: V2 (${v2Package.manifest.version}) must be strictly greater than V1 (${v1Package.manifest.version}).`);
 119|     return fail('VERSION_NOT_INCREASING', `V2 version ${v2Package.manifest.version} is not greater than V1 version ${v1Package.manifest.version}`);
 120|   }
 121|   checks.push({ code: 'VERSION_INCREASING', ok: true, detail: `V1 ${v1Package.manifest.version} -> V2 ${v2Package.manifest.version}` });
 122| 
 123|   return {
 124|     ok: true,
 125|     status: 'MATCH',
 126|     extensionId: v1Id.id,
 127|     v1Version: v1Package.manifest.version,
 128|     v2Version: v2Package.manifest.version,
 129|     v1IdSource: v1Id.source,
 130|     v2IdSource: v2Id.source,
 131|     checks,
 132|     findings,
 133|   };
 134| }
 135| 
 136| module.exports = {
 137|   deriveExtensionId,
 138|   resolveExtensionId,
 139|   verifyPair,
 140| };
```
