'use strict';
/**
 * P015-T005 observer — public API.
 *
 *   const { observeUpdateEvent, findInstallEvent, findMirrorEvent } =
 *     require('./index.cjs');
 *
 * See update-event-observer.cjs and README.md. The observer only reads
 * events; it never modifies a package (THREAT_MODEL.md T-05) and never
 * classifies the replay result (that is T009's evaluator).
 */
const {
  VALID_REASONS,
  findInstallEvent,
  observeUpdateEvent,
  findMirrorEvent,
} = require('./update-event-observer.cjs');

module.exports = {
  VALID_REASONS,
  findInstallEvent,
  observeUpdateEvent,
  findMirrorEvent,
};
