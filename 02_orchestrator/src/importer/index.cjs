'use strict';
/**
 * P015-T004 package importer — public API.
 *
 *   const { importPackage, verifyPair, readManifest, extractZipSafe } =
 *     require('./index.cjs');
 *
 *   const v1 = importPackage('04_fixtures/F01/v1');        // directory
 *   const v2 = importPackage('04_fixtures/F01/v2.crx');    // CRX file
 *   const verdict = verifyPair(v1, v2);                     // { ok, status, ... }
 *
 * All modules are synchronous, read-only, and dependency-free apart from
 * fflate (ZIP decompression) and node:crypto. No network, no child
 * processes, no disk writes.
 */
const { importPackage, detectSourceType, computeDirectoryTreeHash, sha256Hex } = require('./package-importer.cjs');
const { readManifest, parseChromeVersion, compareVersions } = require('./manifest-reader.cjs');
const { deriveExtensionId, resolveExtensionId, verifyPair } = require('./identity-verifier.cjs');
const { parseCrx, idBytesFromPublicKey } = require('./crx.cjs');
const { extractZipSafe, parseCentralDirectory, validateEntries } = require('./zip-safe.cjs');
const { ImporterError, err } = require('./errors.cjs');

module.exports = {
  importPackage,
  detectSourceType,
  computeDirectoryTreeHash,
  sha256Hex,
  readManifest,
  parseChromeVersion,
  compareVersions,
  deriveExtensionId,
  resolveExtensionId,
  verifyPair,
  parseCrx,
  idBytesFromPublicKey,
  extractZipSafe,
  parseCentralDirectory,
  validateEntries,
  ImporterError,
  err,
};
