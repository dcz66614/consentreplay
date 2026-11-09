'use strict';
/**
 * P015-T005 update server adapter — public API.
 *
 *   const { materializeFeedDir, createAdapter } = require('./index.cjs');
 *
 * See local-update-server-adapter.cjs and README.md.
 */
const {
  UPDATE_PORT,
  PROXY_PORT,
  sha256Hex,
  packExtension,
  materializePackage,
  materializeFeedDir,
  createAdapter,
} = require('./local-update-server-adapter.cjs');

module.exports = {
  UPDATE_PORT,
  PROXY_PORT,
  sha256Hex,
  packExtension,
  materializePackage,
  materializeFeedDir,
  createAdapter,
};
