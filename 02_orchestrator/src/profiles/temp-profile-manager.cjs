'use strict';
/**
 * P015-T005 TempProfileManager — temporary Chrome profile lifecycle.
 *
 * One fresh profile per run. Never reuse a profile directory across runs:
 * MUSE_VERIFY.md defect #1 — a reused profile that already contains the
 * installed V2 blocks the V1 install event (Chrome will not downgrade to
 * V1), so a rerun fails 0/3 for the wrong reason. The fix is structural:
 * every run gets a brand-new mkdtemp directory, and it is removed in
 * `finally` (removeProfile), so no stale install can survive into the
 * next run. The acceptance suite proves this with "second invocation
 * still 3/3 PASS".
 *
 * A profile is identified by `profileId` (random, per run) plus its
 * absolute `profileDir`. Both Chrome launches of one run (V1 install and
 * the restart that activates V2) MUST use the identical profileDir —
 * that is what "same profile" means in the S0 gate. The runner records
 * the profileDir of each launch in the run report so the identity can
 * be audited.
 *
 * This module owns no browser process and no network: it only creates /
 * writes / removes directories. Chrome is launched by
 * 03_runner/src/chromium/chrome-launcher.cjs.
 *
 * Boundary: consent probing is T006 (02_orchestrator/src/probes/).
 * This module never reads or writes extension storage.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const PROFILE_PREFIX = 'consentreplay-profile-';

/**
 * Create a fresh, empty profile directory for one run.
 * @param {object} [opts]
 * @param {string} [opts.baseDir] parent directory (default os.tmpdir()).
 * @returns {{ profileDir: string, profileId: string, createdAt: string, cleanupLog: Array }}
 */
function createRunProfile(opts) {
  const baseDir = (opts && opts.baseDir) || os.tmpdir();
  const profileDir = fs.mkdtempSync(path.join(baseDir, PROFILE_PREFIX));
  const profileId = `prof-${crypto.randomBytes(4).toString('hex')}`;
  const createdAt = new Date().toISOString();
  return {
    profileDir,
    profileId,
    createdAt,
    cleanupLog: [{ at: createdAt, action: 'create', profileDir, profileId, ok: true }],
  };
}

/**
 * Write the External Extensions config that makes Chrome install the
 * extension from the local update feed on first launch.
 * @param {string} profileDir
 * @param {string} extensionId
 * @param {string} updateUrl e.g. http://127.0.0.1:8901/update.xml
 * @returns {string} absolute path of the config file written.
 */
function writeExternalExtensionConfig(profileDir, extensionId, updateUrl) {
  const dir = path.join(profileDir, 'External Extensions');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${extensionId}.json`);
  fs.writeFileSync(file, JSON.stringify({ external_update_url: updateUrl }) + '\n');
  return file;
}

/**
 * Does the profile contain an installed copy of `version` of the
 * extension on disk? (Default/Extensions/<id>/<version>_0/manifest.json)
 */
function profileHasVersion(profileDir, extensionId, version) {
  return fs.existsSync(
    path.join(profileDir, 'Default', 'Extensions', extensionId, `${version}_0`, 'manifest.json')
  );
}

/**
 * Remove a profile directory completely (recursive, force).
 * Safe to call twice: a missing directory is a no-op success.
 * @returns {{ removed: boolean, at: string, profileDir: string }}
 */
function removeProfile(profileDir) {
  const at = new Date().toISOString();
  if (!profileDir || typeof profileDir !== 'string') return { removed: false, at, profileDir: String(profileDir) };
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch (_) {
    // Best effort: report not-removed; the caller decides.
    return { removed: false, at, profileDir };
  }
  return { removed: !fs.existsSync(profileDir), at, profileDir };
}

/**
 * Verify a profile directory is gone (post-cleanup assertion).
 */
function verifyProfileRemoved(profileDir) {
  return !fs.existsSync(profileDir);
}

module.exports = {
  PROFILE_PREFIX,
  createRunProfile,
  writeExternalExtensionConfig,
  profileHasVersion,
  removeProfile,
  verifyProfileRemoved,
};
