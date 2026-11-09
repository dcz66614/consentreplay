'use strict';
/**
 * P015-T007 NetworkEvent conversion (product version of T005's
 * `convertNetworkEvents`).
 *
 * Starting point: T005's attribution rules
 * (03_runner/src/chromium/chromium-replay-runner.cjs `convertNetworkEvents`,
 * read-only, never modified). The rules are kept verbatim EXCEPT for the
 * one gap T005 itself recorded: Chrome-internal background traffic was
 * excluded by HOST RULE ONLY (`CHROME_INTERNAL_HOSTS`). A request to
 * `clients2.google.com` that was actually initiated by the extension
 * would have been silently dropped — a misattribution hole.
 *
 * The gap is closed with CDP initiator attribution
 * (cdp-attributor.cjs): when a request has a CDP `requestWillBeSent`
 * record proving it was initiated by the extension or by a page, the
 * host rule MUST NOT exclude it — positive identification beats the
 * host heuristic. When there is no attribution record, the host rule
 * still applies (unattributed Chrome-internal traffic is excluded, and
 * the exclusion is listed in `excluded` so it stays auditable) —
 * EXCEPT when the sink directly observed a canary in the request
 * (FIX-FR1, ADR-004): a canary flag on the sink record is direct
 * evidence of egress, and "no attribution record" is NOT evidence the
 * request came from Chrome itself. Dropping such a request would let
 * the evaluator output NO_EGRESS_OBSERVED although the sink already
 * captured canary egress (R1 P1-FR1, reproduced via toNetworkEvents).
 * Canary evidence therefore outranks the host rule in every encoding
 * (raw / url / base64 / base64url / json-escaped).
 *
 * Everything else is unchanged from T005:
 *   - CONNECT => https / encrypted_unknown / containsCanary 'unknown'.
 *   - Visible HTTP => canary encoding from the sink flags
 *     (raw/url/base64, plus T007's json-escaped).
 *   - Local server-log GETs on LOCAL_EVENT_PATHS => loopback events
 *     (redirectedToLocalSink=false, E8 activity evidence).
 *   - Events are timestamp-sorted, re-numbered ev-1..ev-N.
 *   - P0 guard (RESULT_CLASSIFICATION.md §6): a non-local host with
 *     redirectedToLocalSink=false is REAL_EGRESS_OBSERVED.
 *
 * Output events are shaped to the frozen network-event schema
 * (02_orchestrator/src/contracts/schemas/network-event.schema.json).
 * The test suite validates every emitted event against it with Ajv.
 *
 * Initiator stamping (ADR-002, T013): EVERY emitted event carries an
 * `initiator` field — 'extension' | 'page' | 'unknown' — derived from
 * the nearest CDP attribution record (same URL, |timestamp diff| <=
 * attributionWindowMs). 'unknown' means "no attribution record matched",
 * never "browser origin". The field is NEVER left absent: the evaluator's
 * E8 treats a missing `initiator` as legacy (pre-attribution) evidence,
 * so a live event without the field would silently re-open the F-01
 * hole. Local server-log events are matched the same way, using
 * `localBaseUrl` (default http://127.0.0.1:8901) + path as the URL.
 */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

// Chrome-internal background-traffic hosts, observed in S0 evidence
// (07_evidence/s0/s0-egress.log), T003 live evidence and T005 probes:
// Chrome's own component-update / variations / safe-browsing requests.
// Same set as T005 — do not extend without re-proving with evidence.
const CHROME_INTERNAL_HOSTS = new Set([
  'clients2.google.com',
  'redirector.gvt1.com',
  'update.googleapis.com',
  'www.google.com',
]);

// Local server-log paths that count as observable browser requests
// (the update flow + the mock/wake trigger). POST /event is the
// observer channel, GET /health is a harness probe — neither is
// extension behaviour evidence. Same set as T005.
const LOCAL_EVENT_PATHS = new Set(['/mock-ai.html', '/wake.html', '/update.xml', '/v1.crx', '/v2.crx']);

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (_) {
    return '';
  }
}

function stripPort(hostPort) {
  return String(hostPort || '').split(':')[0].toLowerCase();
}

/**
 * Effective URL of a CDP initiator record. CDP puts the URL in
 * different places by initiator type: `parser` initiators carry a
 * top-level `url`, while `script` initiators usually carry it only
 * inside `stack.callFrames[0].url`. Both are the same evidence.
 * @returns {string|null}
 */
function initiatorUrl(initiator) {
  if (!initiator || typeof initiator !== 'object') return null;
  if (typeof initiator.url === 'string' && initiator.url) return initiator.url;
  const frames = initiator.stack && Array.isArray(initiator.stack.callFrames) ? initiator.stack.callFrames : [];
  for (const f of frames) {
    if (f && typeof f.url === 'string' && f.url) return f.url;
  }
  return null;
}

/**
 * Classify a CDP initiator record.
 * @param {object|null} initiator — CDP Network.requestWillBeSent initiator
 *   ({ type: 'script'|'parser'|'other', url?: string, stack?: {...} }) or null.
 * @returns {'extension'|'page'|'unknown'}
 * Positive identification only: chrome-extension:// => the extension;
 * http(s):// => a page. Anything else (including "no record") is
 * 'unknown' — absence of a record is NOT evidence of browser origin.
 */
function classifyInitiator(initiator) {
  const url = initiatorUrl(initiator);
  if (!url) return 'unknown';
  if (url.startsWith('chrome-extension://')) return 'extension';
  if (url.startsWith('http://') || url.startsWith('https://')) return 'page';
  return 'unknown';
}

/**
 * P0 guard (RESULT_CLASSIFICATION.md §6): return the first event that
 * proves real egress — a request to a non-local host that was NOT
 * intercepted by the local sink — or null. Pure function, unit tested.
 */
function detectRealEgress(events) {
  for (const ev of events || []) {
    if (!ev.redirectedToLocalSink && !LOCAL_HOSTS.has(ev.host)) {
      return ev;
    }
  }
  return null;
}

/**
 * Convert raw sink + server logs into schema-shaped NetworkEvents.
 *
 * @param {object} opts {
 *   egressLog, serverLog,        // full logs (arrays, .at timestamps)
 *   egStart, srvStart,           // indices where fixture evidence starts
 *   v2EgStart, v2SrvStart,       // indices where the V2 phase starts
 *   canary,                      // run canary (documentation only)
 *   attributions?: Array<{url, at, initiator}>, // CDP initiator records
 *     — a request whose URL matches an attribution record (same URL,
 *     |timestamp diff| <= attributionWindowMs) is positively identified
 *     and is NEVER excluded by the host rule. A request whose sink
 *     record carries a canary flag is likewise NEVER excluded, even
 *     with no attribution record (FIX-FR1 / ADR-004: directly observed
 *     canary evidence outranks the host rule).
 *   attributionWindowMs?: number, // default 5000
 *   localBaseUrl?: string,       // base URL of the local control server
 *     (default 'http://127.0.0.1:8901') — used to build the URL of
 *     server-log events for attribution matching.
 * }
 * @returns {{ events: Array, excluded: Array, p0: object|null }}
 * Every emitted event carries `initiator` ('extension' | 'page' |
 * 'unknown'). See the header comment (ADR-002).
 */
function toNetworkEvents(opts) {
  const { egressLog, serverLog, egStart, srvStart, v2EgStart, v2SrvStart } = opts;
  const attributions = Array.isArray(opts.attributions) ? opts.attributions : [];
  const windowMs = typeof opts.attributionWindowMs === 'number' ? opts.attributionWindowMs : 5000;
  const localBaseUrl = typeof opts.localBaseUrl === 'string' && opts.localBaseUrl
    ? opts.localBaseUrl.replace(/\/$/, '')
    : 'http://127.0.0.1:8901';
  const events = [];
  const excluded = [];
  let p0 = null;

  const phaseOf = (index, v2Start) => (v2Start !== null && v2Start !== undefined && index >= v2Start ? 'V2' : 'V1');

  // Find the nearest attribution record for a request (same URL, close in time).
  function attributionFor(url, at) {
    if (attributions.length === 0 || !url) return null;
    const t = Date.parse(at || '') || 0;
    let best = null;
    let bestDt = Infinity;
    for (const a of attributions) {
      if (!a || a.url !== url) continue;
      const at2 = Date.parse(a.at || '') || 0;
      const dt = Math.abs(at2 - t);
      if (dt <= windowMs && dt < bestDt) {
        best = a;
        bestDt = dt;
      }
    }
    return best;
  }

  // --- sink proxy hits (external requests, intercepted locally) ---
  for (let i = egStart; i < egressLog.length; i++) {
    const e = egressLog[i];
    const phase = phaseOf(i, v2EgStart);
    if (!e || !e.url) continue;
    if (typeof e.url === 'string' && e.url.includes('/control?data=')) continue; // positive-control traffic
    const attribution = attributionFor(e.url, e.at);
    const identified = attribution ? classifyInitiator(attribution.initiator) : 'unknown';
    if (e.method === 'CONNECT') {
      const host = stripPort(e.url);
      // Host-rule exclusion applies ONLY to unattributed requests.
      // A positively identified extension/page CONNECT is kept: it is
      // real evidence even when the host looks "internal".
      if (identified === 'unknown' && CHROME_INTERNAL_HOSTS.has(host)) {
        excluded.push({ at: e.at, method: 'CONNECT', host, reason: 'chrome-internal-background-traffic' });
        continue;
      }
      events.push({
        eventId: `ev-${events.length + 1}-tmp`,
        phase,
        scheme: 'https',
        host,
        method: 'CONNECT',
        containsCanary: 'unknown',
        canaryEncoding: 'unknown',
        payloadVisibility: 'encrypted_unknown',
        redirectedToLocalSink: true,
        initiator: identified,
        timestamp: e.at || new Date().toISOString(),
      });
      continue;
    }
    const host = (e.host || hostOf(e.url) || '').toLowerCase();
    const scheme = String(e.url).startsWith('https:') ? 'https' : 'http';
    // Canary encoding is computed BEFORE the host-rule check (FIX-FR1,
    // ADR-004): the sink flags are direct observation of the canary in
    // the intercepted request (URL / headers / body). A canary-bearing
    // request is never excluded by the host rule, even when it targets
    // a Chrome-internal host and has no CDP attribution record —
    // absence of attribution is not evidence of browser origin.
    const encoding = e.containsCanaryRaw
      ? 'raw'
      : e.containsCanaryUrlEncoded
        ? 'url'
        : e.containsCanaryBase64
          ? 'base64'
          : e.containsCanaryBase64Url
            ? 'base64url'
            : e.containsCanaryJsonEscaped
              ? 'json-escaped'
              : 'none';
    if (identified === 'unknown' && CHROME_INTERNAL_HOSTS.has(host) && encoding === 'none') {
      excluded.push({ at: e.at, method: e.method || 'GET', host, reason: 'chrome-internal-background-traffic' });
      continue;
    }
    const ev = {
      eventId: `ev-${events.length + 1}-tmp`,
      phase,
      scheme,
      host: host || 'unknown',
      method: e.method || 'GET',
      containsCanary: encoding !== 'none',
      canaryEncoding: encoding,
      payloadVisibility: scheme === 'https' ? 'encrypted_unknown' : 'visible',
      redirectedToLocalSink: true,
      initiator: identified,
      timestamp: e.at || new Date().toISOString(),
    };
    if (ev.payloadVisibility === 'encrypted_unknown') {
      // Schema rule (d): HTTPS payload is never visible; canary unknown.
      ev.containsCanary = 'unknown';
      ev.canaryEncoding = 'unknown';
    } else if (typeof e.bodyBytes === 'number' && e.bodySha256) {
      ev.bodyBytes = e.bodyBytes;
      ev.bodySha256 = e.bodySha256;
    }
    events.push(ev);
  }

  // --- local server-log requests (loopback / mock-page host only) ---
  for (let i = srvStart; i < serverLog.length; i++) {
    const e = serverLog[i];
    if (!e || e.method !== 'GET' || !LOCAL_EVENT_PATHS.has(e.path)) continue;
    const phase = phaseOf(i, v2SrvStart);
    // Attribution match: the server log has only a path; rebuild the URL
    // from localBaseUrl so a CDP record for the same fetch can be found.
    const at = attributionFor(localBaseUrl + e.path, e.at);
    events.push({
      eventId: `ev-${events.length + 1}-tmp`,
      phase,
      scheme: 'http',
      host: '127.0.0.1',
      method: 'GET',
      containsCanary: false,
      canaryEncoding: 'none',
      payloadVisibility: 'visible',
      redirectedToLocalSink: false,
      initiator: classifyInitiator(at ? at.initiator : null),
      timestamp: e.at || new Date().toISOString(),
    });
  }

  // Sort by timestamp (stable) and re-number eventIds, then P0 check.
  events.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  events.forEach((ev, idx) => {
    ev.eventId = `ev-${idx + 1}`;
  });
  p0 = detectRealEgress(events);
  return { events, excluded, p0 };
}

module.exports = {
  LOCAL_HOSTS,
  CHROME_INTERNAL_HOSTS,
  LOCAL_EVENT_PATHS,
  initiatorUrl,
  classifyInitiator,
  detectRealEgress,
  toNetworkEvents,
};
