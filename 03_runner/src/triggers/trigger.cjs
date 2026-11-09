'use strict';
/**
 * P015-T008 trigger — the controlled trigger action on the mock AI page.
 *
 * Contract (frozen, T002):
 *  - replay-scenario.schema.json `triggerSelector`: optional. When
 *    given, the runner MUST wait for the element to appear and perform
 *    ONE click/input action; if the element never appears or the action
 *    fails, `mockPageTriggerVerified=false` -> the run is INCOMPLETE.
 *    When omitted, the runner only opens the page and performs no extra
 *    trigger action.
 *  - MVP fallback (IMPLEMENTATION_PLAN.md T008): only the fixed local
 *    page and a SINGLE trigger selector are supported. That selector is
 *    `#send-button` on the product mock page (see
 *    02_orchestrator/src/mock-page/mock-ai-page.html). This executor is
 *    generic over the selector value, but the only selector proven by
 *    the T008 e2e test is `#send-button`; any other selector is
 *    attempted the same way and reported honestly (verified or not).
 *
 * Behaviour of executeTrigger(page, opts):
 *  - No selector: returns { verified: true, action: 'page-load-only' }
 *    (the caller has already proven the page loaded; there is nothing
 *    further to trigger).
 *  - With selector: waits up to timeoutMs for the selector, then
 *      * input/textarea element -> fills it with the synthetic message
 *        (fixed text, never a canary — the canary already lives in the
 *        page DOM) and presses Enter;
 *      * anything else -> one click.
 *    Returns { verified, action, selector, ... } where verified is
 *    true only if the element appeared AND the action completed AND a
 *    post-action observation succeeded (the page's trigger counter
 *    advanced, or — for pages without a counter — the element is still
 *    attached after the action). On any failure it returns
 *    { verified: false, error } and NEVER throws, so the caller can
 *    record mockPageTriggerVerified=false and classify INCOMPLETE.
 *
 * This module never navigates, never touches the network itself, and
 * never guesses a selector. It is a pure Playwright-page helper.
 */

const DEFAULT_TRIGGER_SELECTOR = '#send-button';
const DEFAULT_TIMEOUT_MS = 10000;
const SYNTHETIC_TYPED_MESSAGE = 'Hello, synthetic user message.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Execute one trigger action on a Playwright page.
 * @param {object} page — Playwright Page (must already be on the mock page).
 * @param {object} [opts]
 * @param {string} [opts.triggerSelector] — CSS selector; omitted = page-load-only.
 * @param {number} [opts.timeoutMs=10000] — wait budget for the element.
 * @param {number} [opts.settleMs=1000] — wait after the action before observing.
 * @returns {Promise<object>} { verified, action, selector, triggerCount?, error? }
 */
async function executeTrigger(page, opts) {
  const o = opts || {};
  const selector = o.triggerSelector === undefined || o.triggerSelector === null ? '' : String(o.triggerSelector);
  const timeoutMs = o.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : o.timeoutMs;
  const settleMs = o.settleMs === undefined ? 1000 : o.settleMs;

  if (!selector) {
    return { verified: true, action: 'page-load-only', selector: null, triggerCount: null };
  }

  try {
    await page.waitForSelector(selector, { timeout: timeoutMs });
  } catch (e) {
    return {
      verified: false,
      action: 'wait-for-selector',
      selector,
      error: `trigger element ${selector} did not appear within ${timeoutMs}ms: ${e && e.message ? e.message : e}`,
    };
  }

  let action;
  try {
    const tag = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el ? el.tagName.toLowerCase() : null;
    }, selector);
    if (tag === 'input' || tag === 'textarea') {
      await page.fill(selector, SYNTHETIC_TYPED_MESSAGE);
      await page.press(selector, 'Enter');
      action = 'fill-and-enter';
    } else {
      await page.click(selector, { timeout: timeoutMs });
      action = 'click';
    }
  } catch (e) {
    return {
      verified: false,
      action: 'perform-action',
      selector,
      error: `trigger action on ${selector} failed: ${e && e.message ? e.message : e}`,
    };
  }

  await sleep(settleMs);

  // Post-action observation: the product mock page advances
  // #trigger-count on every #send-button click. On pages without a
  // counter, fall back to "element still attached".
  let triggerCount = null;
  try {
    triggerCount = await page.evaluate(() => {
      const el = document.getElementById('trigger-count');
      return el ? Number(el.textContent) : null;
    });
  } catch (_) {
    triggerCount = null;
  }
  if (triggerCount !== null) {
    if (Number.isFinite(triggerCount) && triggerCount >= 1) {
      return { verified: true, action, selector, triggerCount };
    }
    return {
      verified: false,
      action,
      selector,
      triggerCount,
      error: `trigger counter did not advance after ${action} on ${selector} (count=${triggerCount})`,
    };
  }
  const stillAttached = await page
    .evaluate((sel) => !!document.querySelector(sel), selector)
    .catch(() => false);
  if (stillAttached) {
    return { verified: true, action, selector, triggerCount: null };
  }
  return {
    verified: false,
    action,
    selector,
    triggerCount: null,
    error: `trigger element ${selector} detached after ${action}`,
  };
}

module.exports = {
  DEFAULT_TRIGGER_SELECTOR,
  DEFAULT_TIMEOUT_MS,
  SYNTHETIC_TYPED_MESSAGE,
  executeTrigger,
};
