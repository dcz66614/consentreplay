'use strict';
/**
 * P015-T008 trigger — public API.
 *
 *   const { executeTrigger, DEFAULT_TRIGGER_SELECTOR } =
 *     require('./index.cjs');
 *
 *   const result = await executeTrigger(page, { triggerSelector: '#send-button' });
 *   // { verified: true, action: 'click', selector: '#send-button', triggerCount: 1 }
 */
const {
  DEFAULT_TRIGGER_SELECTOR,
  DEFAULT_TIMEOUT_MS,
  SYNTHETIC_TYPED_MESSAGE,
  executeTrigger,
} = require('./trigger.cjs');

module.exports = {
  DEFAULT_TRIGGER_SELECTOR,
  DEFAULT_TIMEOUT_MS,
  SYNTHETIC_TYPED_MESSAGE,
  executeTrigger,
};
