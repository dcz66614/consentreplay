'use strict';
/**
 * P015-T005 profiles — public API.
 *
 *   const { createRunProfile, writeExternalExtensionConfig, removeProfile } =
 *     require('./index.cjs');
 *
 * One fresh profile per run (MUSE_VERIFY.md defect #1). See
 * temp-profile-manager.cjs and README.md.
 */
const {
  PROFILE_PREFIX,
  createRunProfile,
  writeExternalExtensionConfig,
  profileHasVersion,
  removeProfile,
  verifyProfileRemoved,
} = require('./temp-profile-manager.cjs');

module.exports = {
  PROFILE_PREFIX,
  createRunProfile,
  writeExternalExtensionConfig,
  profileHasVersion,
  removeProfile,
  verifyProfileRemoved,
};
