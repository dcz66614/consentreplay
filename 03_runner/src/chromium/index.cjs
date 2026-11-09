'use strict';
/**
 * P015-T005 chromium runner — public API.
 *
 *   const { runReplay } = require('./index.cjs');
 *
 * See chromium-replay-runner.cjs and README.md. The runner replays one
 * V1 -> V2 update in real Chrome and reports observations; it does NOT
 * classify results (T009's evaluator does that).
 */
const {
  CHROME_INTERNAL_HOSTS,
  LOCAL_HOSTS,
  LOCAL_EVENT_PATHS,
  detectRealEgress,
  convertNetworkEvents,
  runReplay,
} = require('./chromium-replay-runner.cjs');
const LAUNCHER = require('./chrome-launcher.cjs');

module.exports = {
  CHROME_INTERNAL_HOSTS,
  LOCAL_HOSTS,
  LOCAL_EVENT_PATHS,
  detectRealEgress,
  convertNetworkEvents,
  runReplay,
  launcher: LAUNCHER,
};
