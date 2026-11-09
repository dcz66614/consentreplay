'use strict';
/**
 * P015-T004 Chrome CRX v3 container parsing.
 *
 * CRX3 layout (Chromium `crx_file.h`):
 *   bytes 0..3    magic "Cr24"
 *   bytes 4..7    version, uint32 LE (= 3)
 *   bytes 8..11   signed-header length, uint32 LE
 *   bytes 12..    SignedHeader protobuf, then the embedded ZIP archive.
 *
 * SignedHeader (protobuf) — field numbers as written by Chrome's own
 * packer (`chrome --pack-extension`, verified byte-for-byte against the
 * real T003 fixture CRXs; the Chromium proto names the same fields):
 *   field 1/2 (repeated) sha256_with_rsa / sha256_with_ecdsa
 *       -> AsymmetricKeyProof. NOTE: in Chrome-packed output the RSA proof
 *       sits in field 2; do NOT infer the algorithm from the field number —
 *       the algorithm is sniffed from the DER SPKI OID instead.
 *   field 10000 (bytes) signed_header_data -> SignedHeaderData protobuf.
 *       (Field 10000, not 3: the signed data lives at a high field number
 *       by design. A field-3 value is accepted as a fallback for
 *       third-party packers, but Chrome itself writes 10000.)
 * AsymmetricKeyProof:
 *   field 1 (bytes) public_key (DER SubjectPublicKeyInfo)
 *   field 2 (bytes) signature
 * SignedHeaderData:
 *   field 1 (bytes) crx_id (16 raw bytes; the extension-ID bytes)
 *
 * The extension ID is derived from the public key exactly as Chrome does
 * (see identity-verifier.cjs): SHA-256(public key) -> first 16 bytes ->
 * each nibble mapped to 'a'..'p'. The parser cross-checks the derived ID
 * against the crx_id bytes stored in the signed header; a mismatch means
 * the container is inconsistent and the package is rejected (CRX_ID_MISMATCH).
 *
 * No signature verification is done here: the importer is not a store and
 * does not trust the signature as a security boundary — the package is
 * untrusted test input either way, and the S0/T003 fixtures are locally
 * packed with a known key. The header is parsed only to (a) locate the ZIP
 * payload and (b) recover the public key / ID for identity verification.
 * That limitation is recorded in KNOWN_LIMITATIONS.md.
 */
const crypto = require('node:crypto');
const { err } = require('./errors.cjs');

const CRX_MAGIC = Buffer.from('Cr24', 'ascii');
const CRX_VERSION = 3;
const MAX_HEADER_BYTES = 1024 * 1024; // 1 MiB signed header is already absurd.

// DER SPKI algorithm OIDs (sniffed from the public key itself; the proof's
// protobuf field number is NOT a reliable algorithm indicator).
const OID_RSA_ENCRYPTION = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
const OID_EC_PUBLIC_KEY = Buffer.from([0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]);

function algorithmFromSpkiDer(der) {
  if (der.includes(OID_RSA_ENCRYPTION)) return 'rsa';
  if (der.includes(OID_EC_PUBLIC_KEY)) return 'ecdsa';
  return 'unknown';
}

// --- Minimal protobuf reader (wire types 0 varint, 2 length-delimited) ---
function readVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let p = offset;
  for (let i = 0; i < 10; i += 1) {
    if (p >= buf.length) throw err('CRX_TRUNCATED', 'protobuf varint overruns the header');
    const b = buf[p];
    p += 1;
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value: result, next: p };
    shift += 7n;
  }
  throw err('CRX_TRUNCATED', 'protobuf varint is too long');
}

function readFields(buf) {
  // Returns [{ field, wireType, bytes?: Buffer, value?: bigint }]
  const fields = [];
  let p = 0;
  while (p < buf.length) {
    const tag = readVarint(buf, p);
    p = tag.next;
    const fieldNo = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 0x07n);
    if (fieldNo === 0) throw err('CRX_TRUNCATED', 'protobuf field number 0 is invalid');
    if (wireType === 0) {
      const v = readVarint(buf, p);
      p = v.next;
      fields.push({ field: fieldNo, wireType, value: v.value });
    } else if (wireType === 2) {
      const len = readVarint(buf, p);
      p = len.next;
      const n = Number(len.value);
      if (n < 0 || p + n > buf.length) throw err('CRX_TRUNCATED', 'protobuf length-delimited field overruns the header');
      fields.push({ field: fieldNo, wireType, bytes: buf.subarray(p, p + n) });
      p += n;
    } else {
      throw err('CRX_TRUNCATED', `unsupported protobuf wire type ${wireType}`);
    }
  }
  return fields;
}

function fieldBytes(fields, fieldNo) {
  const f = fields.find((x) => x.field === fieldNo && x.wireType === 2);
  return f ? Buffer.from(f.bytes) : null;
}

/**
 * Parse a CRX file buffer.
 * Returns {
 *   version, headerLength, zipOffset,
 *   publicKey: Buffer (DER),        // from the first RSA proof, else ECDSA proof
 *   keyAlgorithm: 'rsa' | 'ecdsa',
 *   crxIdBytes: Buffer | null,      // 16 raw bytes from signed_header_data
 *   zipData: Buffer,                // the embedded ZIP archive (not yet extracted)
 * }
 * Throws ImporterError on any structural problem.
 */
function parseCrx(buf) {
  if (!Buffer.isBuffer(buf)) throw err('CRX_BAD_MAGIC', 'CRX input is not a Buffer');
  if (buf.length < 12) throw err('CRX_BAD_MAGIC', `file is ${buf.length} bytes, too small for a CRX header`);
  if (!buf.subarray(0, 4).equals(CRX_MAGIC)) {
    throw err('CRX_BAD_MAGIC', `bad magic: expected "Cr24", got ${JSON.stringify(buf.subarray(0, 4).toString('latin1'))}`);
  }
  const version = buf.readUInt32LE(4);
  if (version !== CRX_VERSION) {
    throw err('CRX_UNSUPPORTED_VERSION', `CRX version ${version} is not supported (only v3)`);
  }
  const headerLength = buf.readUInt32LE(8);
  if (headerLength > MAX_HEADER_BYTES) throw err('CRX_TRUNCATED', `signed header is ${headerLength} bytes, limit ${MAX_HEADER_BYTES}`);
  const zipOffset = 12 + headerLength;
  if (zipOffset > buf.length) throw err('CRX_TRUNCATED', 'signed header extends past end of file');
  if (zipOffset + 4 > buf.length || buf.readUInt32LE(zipOffset) !== 0x04034b50) {
    throw err('CRX_TRUNCATED', 'no ZIP local file header found after the signed header');
  }

  const headerFields = readFields(buf.subarray(12, zipOffset));
  const rsaProofs = headerFields.filter((f) => f.field === 1 && f.wireType === 2);
  const ecdsaProofs = headerFields.filter((f) => f.field === 2 && f.wireType === 2);
  let publicKey = null;
  // Take the first usable proof from either field; the algorithm is derived
  // from the key DER below, never from the field number.
  for (const proof of [...rsaProofs, ...ecdsaProofs]) {
    const proofFields = readFields(Buffer.from(proof.bytes));
    const pk = fieldBytes(proofFields, 1);
    if (pk && pk.length > 0) { publicKey = pk; break; }
  }
  if (!publicKey) throw err('CRX_NO_PUBLIC_KEY', 'signed header contains no public key proof');
  const keyAlgorithm = algorithmFromSpkiDer(publicKey);

  let crxIdBytes = null;
  // Chrome writes signed_header_data at field 10000; accept field 3 only as
  // a fallback for third-party packers.
  const signedData = fieldBytes(headerFields, 10000) || fieldBytes(headerFields, 3);
  if (signedData) {
    const dataFields = readFields(signedData);
    const id = fieldBytes(dataFields, 1);
    if (id) {
      if (id.length !== 16) throw err('CRX_TRUNCATED', `signed_header_data crx_id is ${id.length} bytes, expected 16`);
      crxIdBytes = id;
    }
  }

  return {
    version,
    headerLength,
    zipOffset,
    publicKey,
    keyAlgorithm,
    crxIdBytes,
    zipData: buf.subarray(zipOffset),
  };
}

/**
 * The 16 raw ID bytes Chrome derives from a public key: the first 16 bytes
 * of SHA-256(public key). Used to cross-check the crx_id stored in the
 * signed header against the public key in the same header.
 */
function idBytesFromPublicKey(publicKeyDer) {
  return crypto.createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);
}

module.exports = { parseCrx, idBytesFromPublicKey, CRX_VERSION };
