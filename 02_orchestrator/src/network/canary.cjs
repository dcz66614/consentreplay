'use strict';
/**
 * P015-T007 canary detection helpers (pure functions, no I/O).
 *
 * A canary is a synthetic string (e.g. `CRP_CANARY_<random>`) injected
 * into the local mock AI page. The sink checks every captured request
 * (URL + headers + body) for the canary in five encodings
 * (PROJECT_BOOK §9.4 lists four; `base64url` was added by T013, F-04):
 *   raw          — the canary verbatim
 *   url          — encodeURIComponent(canary)
 *   base64       — Buffer.from(canary).toString('base64')
 *   base64url    — Buffer.from(canary).toString('base64url')
 *                  (URL-safe alphabet, no padding; checked AFTER base64)
 *   json-escaped — JSON.stringify(canary), i.e. the canary as it appears
 *                  inside a JSON string value (with surrounding quotes).
 *
 * Detection order matters: the JSON form is checked first because a
 * JSON body `{"data":"CRP_CANARY_x"}` contains the raw substring too;
 * the quoted form is the more specific match. Raw is checked before
 * URL-encoding because an encoded form never contains the raw string
 * (a `+` in the canary becomes `%2B`, a space becomes `%20`), and
 * base64 last because a base64 blob never contains the raw string.
 *
 * Only ONE encoding is reported per request (first match in the order
 * above). A request that matches in no encoding is 'none'.
 */
const crypto = require('crypto');

/**
 * All encoded forms of a canary. Returns null when the canary is empty
 * (an empty canary matches everything, so it must never be searched).
 */
function canaryForms(canary) {
  if (typeof canary !== 'string' || canary.length === 0) return null;
  return {
    raw: canary,
    url: encodeURIComponent(canary),
    base64: Buffer.from(canary, 'utf8').toString('base64'),
    base64url: Buffer.from(canary, 'utf8').toString('base64url'),
    jsonEscaped: JSON.stringify(canary),
  };
}

/**
 * Detect the canary in a haystack string.
 * @returns {'raw'|'url'|'base64'|'base64url'|'json-escaped'|'none'}
 */
function detectCanary(haystack, canary) {
  const forms = canaryForms(canary);
  if (!forms || typeof haystack !== 'string' || haystack.length === 0) return 'none';
  if (haystack.includes(forms.jsonEscaped)) return 'json-escaped';
  if (haystack.includes(forms.raw)) return 'raw';
  if (haystack.includes(forms.url)) return 'url';
  if (haystack.includes(forms.base64)) return 'base64';
  if (haystack.includes(forms.base64url)) return 'base64url';
  return 'none';
}

/** SHA-256 hex of a body (null for an empty body, mirroring s0/server.cjs). */
function bodySha256(body) {
  if (body === null || body === undefined || body.length === 0) return null;
  return crypto.createHash('sha256').update(body).digest('hex');
}

module.exports = { canaryForms, detectCanary, bodySha256 };
