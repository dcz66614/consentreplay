'use strict';
/**
 * P015-T004 ManifestReader — manifest.json parsing and MV3 validation.
 *
 * Frozen scope (PROJECT_BOOK §5 FR02, THREAT_MODEL.md §4 "manifest (MV3)"):
 *   - Only Manifest V3 is accepted. MV2 (manifest_version 2) is explicitly
 *     rejected with MANIFEST_VERSION_UNSUPPORTED — never silently treated as V3.
 *   - Extracts: name, version, description, update_url, key, permissions,
 *     host_permissions, options page, background service worker, content scripts.
 *   - Version must be a valid Chrome version: 1-4 dot-separated integer parts,
 *     each 0..65535. Leading zeros are accepted (Chrome parses them numerically)
 *     but the canonical form is recorded without them.
 *   - `key`, when present, must be base64 decoding to a DER SubjectPublicKeyInfo
 *     (light structural check: non-empty, starts with the ASN.1 SEQUENCE tag
 *     0x30). The key is what the extension ID is derived from (see
 *     identity-verifier.cjs); a malformed key is rejected here, not later.
 *   - update_url, when present, must be a syntactically valid http(s) URL.
 *
 * The reader is pure: it takes a Buffer / string and returns metadata. It
 * never touches the filesystem and never mutates its input.
 */
const { err } = require('./errors.cjs');

const MAX_MANIFEST_BYTES = 1024 * 1024; // 1 MiB; real manifests are a few KiB.

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseChromeVersion(version) {
  // Returns { parts: number[], canonical: string } or throws.
  if (typeof version !== 'string' || version.length === 0) {
    throw err('MANIFEST_INVALID_VERSION', 'version must be a non-empty string');
  }
  if (!/^\d+(\.\d+){0,3}$/.test(version)) {
    throw err('MANIFEST_INVALID_VERSION', `version ${JSON.stringify(version)} is not 1-4 dot-separated integer parts`);
  }
  const parts = version.split('.').map((s) => Number(s));
  for (const p of parts) {
    if (!Number.isInteger(p) || p < 0 || p > 65535) {
      throw err('MANIFEST_INVALID_VERSION', `version part ${p} out of range 0..65535 in ${JSON.stringify(version)}`);
    }
  }
  return { parts, canonical: parts.join('.') };
}

/** Numeric comparison of two parsed Chrome versions: -1, 0, 1. */
function compareParsedVersions(a, b) {
  const len = Math.max(a.parts.length, b.parts.length);
  for (let i = 0; i < len; i += 1) {
    const x = a.parts[i] ?? 0;
    const y = b.parts[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function compareVersions(a, b) {
  return compareParsedVersions(parseChromeVersion(a), parseChromeVersion(b));
}

function readStringArray(manifest, field) {
  const v = manifest[field];
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    throw err('MANIFEST_INVALID_FIELD', `manifest field ${field} must be an array of strings`);
  }
  return [...v];
}

function readUpdateUrl(manifest) {
  const v = manifest.update_url;
  if (v === undefined) return null;
  if (typeof v !== 'string' || v.length === 0) {
    throw err('MANIFEST_INVALID_FIELD', 'manifest field update_url must be a non-empty string');
  }
  let u;
  try {
    u = new URL(v);
  } catch {
    throw err('MANIFEST_INVALID_FIELD', `manifest field update_url is not a valid URL: ${JSON.stringify(v)}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw err('MANIFEST_INVALID_FIELD', `manifest field update_url must be http(s): ${JSON.stringify(v)}`);
  }
  return v;
}

function readKey(manifest) {
  const v = manifest.key;
  if (v === undefined) return null;
  if (typeof v !== 'string' || v.length === 0) {
    throw err('MANIFEST_INVALID_KEY', 'manifest field key must be a non-empty base64 string');
  }
  let der;
  try {
    der = Buffer.from(v, 'base64');
  } catch {
    throw err('MANIFEST_INVALID_KEY', 'manifest field key is not valid base64');
  }
  // Re-encode check: base64 must round-trip (rejects stray characters/whitespace).
  if (der.toString('base64') !== v.replace(/\s+/g, '')) {
    throw err('MANIFEST_INVALID_KEY', 'manifest field key is not canonical base64');
  }
  if (der.length < 32 || der[0] !== 0x30) {
    throw err('MANIFEST_INVALID_KEY', 'manifest field key does not look like a DER SubjectPublicKeyInfo (expected ASN.1 SEQUENCE)');
  }
  return { base64: v, der };
}

function readOptionsPage(manifest) {
  // MV3: options_page (string) or options_ui.page (string).
  if (typeof manifest.options_page === 'string') return manifest.options_page;
  if (isPlainObject(manifest.options_ui) && typeof manifest.options_ui.page === 'string') {
    return manifest.options_ui.page;
  }
  return null;
}

function readServiceWorker(manifest) {
  if (manifest.background === undefined) return null;
  if (!isPlainObject(manifest.background)) {
    throw err('MANIFEST_INVALID_FIELD', 'manifest field background must be an object');
  }
  const sw = manifest.background.service_worker;
  if (sw === undefined) return null;
  if (typeof sw !== 'string' || sw.length === 0) {
    throw err('MANIFEST_INVALID_FIELD', 'manifest background.service_worker must be a non-empty string');
  }
  return sw;
}

/**
 * Parse and validate a manifest.json payload.
 * @param {Buffer|string} input — raw manifest.json bytes.
 * @param {string} sourceLabel — e.g. "F01 v1 (directory)" — used in error detail.
 * @returns metadata object (see below). Throws ImporterError on any problem.
 */
function readManifest(input, sourceLabel) {
  const label = sourceLabel || 'manifest.json';
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (buf.length === 0) throw err('MANIFEST_INVALID_JSON', `${label}: manifest is empty`);
  if (buf.length > MAX_MANIFEST_BYTES) throw err('MANIFEST_INVALID_JSON', `${label}: manifest is ${buf.length} bytes, limit ${MAX_MANIFEST_BYTES}`);
  let manifest;
  try {
    // F-12 (T013): strip a leading UTF-8 BOM (EF BB BF) before parsing.
    // Chrome tolerates a BOM in manifest.json; Node's JSON.parse does
    // not (it throws "Unexpected token ﻿"). A BOM is not a malformed
    // manifest — it is a common editor artifact.
    let text = buf.toString('utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    manifest = JSON.parse(text);
  } catch (e) {
    throw err('MANIFEST_INVALID_JSON', `${label}: manifest.json is not valid JSON: ${e.message}`);
  }
  if (!isPlainObject(manifest)) {
    throw err('MANIFEST_INVALID_JSON', `${label}: manifest.json must be a JSON object`);
  }

  if (manifest.manifest_version === undefined) {
    throw err('MANIFEST_MISSING_FIELD', `${label}: manifest field manifest_version is missing`);
  }
  if (manifest.manifest_version !== 3) {
    throw err(
      'MANIFEST_VERSION_UNSUPPORTED',
      `${label}: manifest_version ${JSON.stringify(manifest.manifest_version)} is not supported — MVP accepts Manifest V3 only (MV2/Firefox/Safari are out of scope)`,
    );
  }
  if (typeof manifest.name !== 'string' || manifest.name.length === 0) {
    throw err('MANIFEST_MISSING_FIELD', `${label}: manifest field name must be a non-empty string`);
  }
  if (manifest.version === undefined) {
    throw err('MANIFEST_MISSING_FIELD', `${label}: manifest field version is missing`);
  }
  const version = parseChromeVersion(manifest.version);

  // F-12 (T013): validate content_scripts structurally. Chrome requires
  // each entry to have a non-empty `matches` string array; `js`, when
  // present, must be a non-empty string array; `run_at`, when present,
  // must be a string. A malformed entry is a broken manifest, not a
  // shape the runner should silently accept and then fail on at runtime.
  if (manifest.content_scripts !== undefined) {
    if (!Array.isArray(manifest.content_scripts)) {
      throw err('MANIFEST_INVALID_JSON', `${label}: manifest field content_scripts must be an array`);
    }
    manifest.content_scripts.forEach((cs, i) => {
      if (!isPlainObject(cs)) {
        throw err('MANIFEST_INVALID_JSON', `${label}: content_scripts[${i}] must be an object`);
      }
      if (!Array.isArray(cs.matches) || cs.matches.length === 0 || cs.matches.some((m) => typeof m !== 'string' || m.length === 0)) {
        throw err('MANIFEST_INVALID_JSON', `${label}: content_scripts[${i}].matches must be a non-empty array of non-empty strings`);
      }
      if (cs.js !== undefined && (!Array.isArray(cs.js) || cs.js.length === 0 || cs.js.some((j) => typeof j !== 'string' || j.length === 0))) {
        throw err('MANIFEST_INVALID_JSON', `${label}: content_scripts[${i}].js, when present, must be a non-empty array of non-empty strings`);
      }
      if (cs.run_at !== undefined && typeof cs.run_at !== 'string') {
        throw err('MANIFEST_INVALID_JSON', `${label}: content_scripts[${i}].run_at, when present, must be a string`);
      }
    });
  }

  const key = readKey(manifest);
  const metadata = {
    manifestVersion: 3,
    name: manifest.name,
    version: manifest.version,
    versionCanonical: version.canonical,
    versionParts: version.parts,
    description: typeof manifest.description === 'string' ? manifest.description : null,
    updateUrl: readUpdateUrl(manifest),
    keyBase64: key ? key.base64 : null,
    keyDer: key ? key.der : null,
    permissions: readStringArray(manifest, 'permissions'),
    hostPermissions: readStringArray(manifest, 'host_permissions'),
    optionsPage: readOptionsPage(manifest),
    serviceWorker: readServiceWorker(manifest),
    contentScripts: Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [],
    raw: manifest,
  };
  return metadata;
}

module.exports = {
  MAX_MANIFEST_BYTES,
  readManifest,
  parseChromeVersion,
  compareVersions,
  compareParsedVersions,
};
