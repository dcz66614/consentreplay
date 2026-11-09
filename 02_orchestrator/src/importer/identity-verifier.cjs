'use strict';
/**
 * P015-T004 PackageIdentityVerifier — Chrome extension identity.
 *
 * How Chrome derives an extension ID (Chromium `extension_id.cc` /
 * `crx_file.cc`): take the DER SubjectPublicKeyInfo, SHA-256 it, take the
 * first 16 bytes, and map each nibble to a letter 'a'..'p' (0 -> 'a', ...,
 * 15 -> 'p'). The result is the 32-character extension ID.
 * This is exactly the algorithm T003 verified against the S0 fixture ID
 * `ddajimppneepildllmanlkpighcfnhoj`; the unit tests below re-verify it
 * against all 8 T003 fixtures (manifest key AND CRX header public key).
 *
 * ID sources, in order of trust:
 *   1. manifest `key` (base64 DER) — present in packed extensions and in
 *      the T003 fixtures; stable across machines.
 *   2. CRX signed-header public key — present in .crx files; must agree
 *      with the manifest key when both are present (KEY_MISMATCH otherwise).
 *   3. Neither present — the ID is UNSTABLE (Chrome derives it from the
 *      install path for unpacked extensions without a key). Per FR03 /
 *      THREAT_MODEL.md §4 this is reported as UPDATE_ID_UNSTABLE: the pair
 *      is neither a match nor a mismatch — it cannot be verified at all,
 *      and the runner must not force a comparison.
 *
 * verifyPair(v1Package, v2Package) checks, in order:
 *   1. both packages have a stable ID (else UPDATE_ID_UNSTABLE),
 *   2. the IDs are equal (else IDENTITY_MISMATCH),
 *   3. V2 version is strictly greater than V1 version — Chrome will not
 *      deliver an "update" to an equal or lower version (else
 *      VERSION_NOT_INCREASING).
 *
 * Note (F-11, T013 — doc correction, no behaviour change): the old doc
 * listed a 4th verifyPair check, "manifest key agrees with CRX header
 * key, when both exist (else KEY_MISMATCH)". That check does NOT live in
 * verifyPair — it lives in resolveExtensionId(), which the importer
 * calls at IMPORT time (finalizePackage), BEFORE verifyPair ever runs.
 * The behaviour is therefore STRICTER than the old doc claimed: a
 * package whose manifest key disagrees with its CRX header key is
 * rejected at import (KEY_MISMATCH thrown), not merely failed at pair
 * verification. verifyPair re-invokes resolveExtensionId in check 1,
 * so the same throw applies there too if a package was constructed
 * without going through the importer.
 *
 * The verifier never reads the filesystem and never mutates its inputs.
 * A "Package" here is the object returned by PackageImporter.import().
 */
const crypto = require('node:crypto');
const { err } = require('./errors.cjs');
const { parseChromeVersion, compareParsedVersions } = require('./manifest-reader.cjs');
const { idBytesFromPublicKey } = require('./crx.cjs');

/** Map one byte to its two ID letters (high nibble, then low nibble). */
function byteToIdLetters(byte) {
  return String.fromCharCode(0x61 + (byte >> 4)) + String.fromCharCode(0x61 + (byte & 0x0f));
}

/** Derive the 32-char extension ID from a DER public key. */
function deriveExtensionId(publicKeyDer) {
  if (!Buffer.isBuffer(publicKeyDer) || publicKeyDer.length === 0) {
    throw err('MANIFEST_INVALID_KEY', 'cannot derive an extension ID from an empty public key');
  }
  const idBytes = idBytesFromPublicKey(publicKeyDer);
  let id = '';
  for (const b of idBytes) id += byteToIdLetters(b);
  return id;
}

/**
 * Resolve the stable extension ID for one imported package.
 * Returns { id: string|null, stable: boolean, source: 'manifest-key' |
 * 'crx-header' | 'none', keyDer: Buffer|null }.
 */
function resolveExtensionId(pkg) {
  const manifestKeyDer = pkg.manifest && pkg.manifest.keyDer ? pkg.manifest.keyDer : null;
  const crxKeyDer = pkg.crxPublicKey ? pkg.crxPublicKey : null;
  if (manifestKeyDer && crxKeyDer && !manifestKeyDer.equals(crxKeyDer)) {
    throw err('KEY_MISMATCH', `package ${pkg.sourcePath}: manifest key and CRX header public key differ`);
  }
  const keyDer = manifestKeyDer || crxKeyDer;
  if (!keyDer) return { id: null, stable: false, source: 'none', keyDer: null };
  return {
    id: deriveExtensionId(keyDer),
    stable: true,
    source: manifestKeyDer ? 'manifest-key' : 'crx-header',
    keyDer,
  };
}

/**
 * Verify a V1/V2 package pair is the same extension, in the right order.
 * Returns a verdict object; `ok` is false exactly when a check failed.
 * Never throws for a verification failure (those are verdicts, not crashes);
 * throws only for malformed input (missing manifest metadata, bad version).
 */
function verifyPair(v1Package, v2Package) {
  const checks = [];
  const findings = [];
  const fail = (code, message) => ({ ok: false, status: code, checks, findings, error: { code, message } });

  if (!v1Package || !v1Package.manifest || !v2Package || !v2Package.manifest) {
    throw err('MANIFEST_MISSING_FIELD', 'verifyPair requires two imported packages with parsed manifests');
  }

  // Check 1 — stable IDs on both sides.
  const v1Id = resolveExtensionId(v1Package);
  const v2Id = resolveExtensionId(v2Package);
  if (!v1Id.stable || !v2Id.stable) {
    const missing = [!v1Id.stable ? 'V1' : null, !v2Id.stable ? 'V2' : null].filter(Boolean).join(' and ');
    checks.push({ code: 'UPDATE_ID_UNSTABLE', ok: false, detail: `${missing} has no public key; extension ID is unstable (path-derived) and cannot be verified` });
    findings.push(`UPDATE_ID_UNSTABLE: ${missing} package has no manifest key and no CRX header public key; Chrome would derive a path-dependent ID. Do not force-compare.`);
    return fail('UPDATE_ID_UNSTABLE', `${missing} has no stable extension ID`);
  }
  checks.push({ code: 'STABLE_ID', ok: true, detail: `V1 id ${v1Id.id} (from ${v1Id.source}), V2 id ${v2Id.id} (from ${v2Id.source})` });

  // Check 2 — same ID.
  if (v1Id.id !== v2Id.id) {
    checks.push({ code: 'IDENTITY_MISMATCH', ok: false, detail: `V1 extension ID ${v1Id.id} !== V2 extension ID ${v2Id.id}` });
    findings.push(`IDENTITY_MISMATCH: V1 and V2 are different extensions (${v1Id.id} vs ${v2Id.id}); they cannot be an update pair.`);
    return fail('IDENTITY_MISMATCH', `V1 extension ID ${v1Id.id} does not match V2 extension ID ${v2Id.id}`);
  }
  checks.push({ code: 'IDENTITY_MATCH', ok: true, detail: `both packages are extension ${v1Id.id}` });

  // Check 3 — versions parse and V2 > V1.
  const v1Version = parseChromeVersion(v1Package.manifest.version);
  const v2Version = parseChromeVersion(v2Package.manifest.version);
  const cmp = compareParsedVersions(v1Version, v2Version);
  if (cmp >= 0) {
    checks.push({ code: 'VERSION_NOT_INCREASING', ok: false, detail: `V2 version ${v2Package.manifest.version} is not greater than V1 version ${v1Package.manifest.version}; Chrome would not deliver an update` });
    findings.push(`VERSION_NOT_INCREASING: V2 (${v2Package.manifest.version}) must be strictly greater than V1 (${v1Package.manifest.version}).`);
    return fail('VERSION_NOT_INCREASING', `V2 version ${v2Package.manifest.version} is not greater than V1 version ${v1Package.manifest.version}`);
  }
  checks.push({ code: 'VERSION_INCREASING', ok: true, detail: `V1 ${v1Package.manifest.version} -> V2 ${v2Package.manifest.version}` });

  return {
    ok: true,
    status: 'MATCH',
    extensionId: v1Id.id,
    v1Version: v1Package.manifest.version,
    v2Version: v2Package.manifest.version,
    v1IdSource: v1Id.source,
    v2IdSource: v2Id.source,
    checks,
    findings,
  };
}

module.exports = {
  deriveExtensionId,
  resolveExtensionId,
  verifyPair,
};
