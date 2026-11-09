'use strict';
/**
 * P015-T008 MockAIPage / Canary — public API.
 *
 *   const { CanaryGenerator, generateCanary, isValidCanary,
 *     canaryEncodings, MockAIPageServer } =
 *     require('./index.cjs');
 *
 *   const gen = new CanaryGenerator();
 *   const canary = gen.generate();            // CRP_CANARY_<random>, unique per instance
 *   const server = new MockAIPageServer({ canary });
 *   await server.listen();                    // 127.0.0.1 only, ephemeral port
 *   const url = server.url;                   // http://127.0.0.1:<port>/mock-ai.html
 *
 * The trigger executor lives in 03_runner/src/triggers/ (it needs a
 * Playwright page); this package only owns the page + the canary.
 */
const {
  CANARY_PREFIX,
  CANARY_PATTERN,
  CanaryError,
  CanaryGenerator,
  isValidCanary,
  validateCanary,
  canaryEncodings,
  generateCanary,
  defaultGenerator,
} = require('./canary-generator.cjs');
const { MockAIPageServer, escapeHtml, CANARY_PLACEHOLDER } = require('./mock-ai-page-server.cjs');

module.exports = {
  CANARY_PREFIX,
  CANARY_PATTERN,
  CanaryError,
  CanaryGenerator,
  isValidCanary,
  validateCanary,
  canaryEncodings,
  generateCanary,
  defaultGenerator,
  MockAIPageServer,
  escapeHtml,
  CANARY_PLACEHOLDER,
};
