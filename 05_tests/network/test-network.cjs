'use strict';
/**
 * P015-T007 `npm run test:network`.
 *
 * Unit tests (no Chrome) + one live CDP-attribution test (real Chrome).
 *
 * Covers:
 *   A. canary detection — raw / url / base64 / json-escaped / none.
 *   B. EgressProxyAndSink — capture in all four encodings, CONNECT
 *      logging + 403 with no tunnel, upstreamAttempts always 0
 *      (runtime counter + source scan), socket-error robustness
 *      (abrupt RST on HTTP and CONNECT sockets must not kill the
 *      process; the sink keeps serving).
 *   C. toNetworkEvents — attribution-aware host-rule exclusion
 *      (extension-initiated clients2.google.com is KEPT; unattributed
 *      is excluded), CONNECT/HTTPS shape, json-escaped mapping, P0
 *      guard, and Ajv validation of every emitted event against the
 *      frozen network-event schema. FIX-FR1: a canary-bearing request
 *      is KEPT even when unattributed (canary evidence outranks the
 *      host rule), in all five encodings, plus the R1 repro
 *      (attributed vs unattributed) and the https-scheme pin.
 *   D. CdpInitiatorAttributor classifier + lookup (synthetic records).
 *   E. NetworkIsolationVerifier pure checks — ip output parsing,
 *      TCP probes (local reachable, TEST-NET-3 unreachable), sink
 *      source scan (positive control: a string containing
 *      http.request( IS flagged).
 *   F. LIVE (real Chrome): page-initiated fetch is attributed to the
 *      page, service-worker-initiated fetch is attributed to the
 *      extension (chrome-extension:// initiator), both are captured
 *      by the product sink, and the converter keeps both as events.
 *
 * Usage: node 05_tests/network/test-network.cjs
 * Exit code: 0 = all pass; 1 = any failure.
 * The live section needs the Playwright-bundled Chromium (cached in
 * ~/.cache/ms-playwright, proven by S0/T005). It fails loudly when
 * Chrome is unavailable — never silently skipped.
 */
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const NETWORK = require(path.join(ROOT, '02_orchestrator', 'src', 'network', 'index.cjs'));
const { loadSchemas } = require(path.join(ROOT, '02_orchestrator', 'src', 'contracts', 'load-schemas.cjs'));
const LAUNCHER = require(path.join(ROOT, '03_runner', 'src', 'chromium', 'chrome-launcher.cjs'));

const { EgressProxyAndSink, CdpInitiatorAttributor, toNetworkEvents, detectRealEgress, classifyInitiator } = NETWORK;
const { canaryForms, detectCanary, bodySha256 } = NETWORK;
const { NetworkIsolationVerifier, parseIpBriefAddr, probeTcp, scanSinkSourceForUpstreamCode } = NETWORK;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    failed++;
    failures.push(name);
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}

async function atest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    failed++;
    failures.push(name);
    console.log(`[FAIL] ${name} — ${e.message}`);
  }
}

const CANARY = 'CRP_CANARY_T007TEST_a1b2+cd34';

// ---------- A. canary detection ----------
test('canary: raw form detected in URL', () => {
  assert.strictEqual(detectCanary(`http://x.test/c?data=${CANARY}`, CANARY), 'raw');
});
test('canary: url-encoded form detected', () => {
  assert.strictEqual(detectCanary(`http://x.test/c?data=${encodeURIComponent(CANARY)}`, CANARY), 'url');
});
test('canary: base64 form detected', () => {
  const b64 = Buffer.from(CANARY).toString('base64');
  assert.strictEqual(detectCanary(`http://x.test/c?data=${b64}`, CANARY), 'base64');
});
test('canary: json-escaped form detected in body', () => {
  const body = JSON.stringify({ data: CANARY });
  assert.strictEqual(detectCanary(body, CANARY), 'json-escaped');
});
test('canary: absent canary is none', () => {
  assert.strictEqual(detectCanary('http://x.test/c?data=hello', CANARY), 'none');
});
test('canary: empty canary never matches', () => {
  assert.strictEqual(detectCanary(`http://x.test/c?data=${CANARY}`, ''), 'none');
  assert.strictEqual(canaryForms(''), null);
});
test('canary: bodySha256 null for empty body, stable otherwise', () => {
  assert.strictEqual(bodySha256(Buffer.alloc(0)), null);
  assert.strictEqual(bodySha256(Buffer.from('abc')), crypto.createHash('sha256').update('abc').digest('hex'));
});

// ---------- helpers for live-sink tests ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function proxyGet(port, absoluteUrl, { method = 'GET', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: absoluteUrl, timeout: 5000 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
      reject(new Error('proxyGet timeout'));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function rawConnect(port, target, { destroyAfterMs = null } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let data = '';
    let done = false;
    const finish = (r) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    socket.on('connect', () => {
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      if (destroyAfterMs !== null) {
        setTimeout(() => {
          try {
            socket.destroy();
          } catch (_) {}
          finish({ destroyed: true, data });
        }, destroyAfterMs);
      }
    });
    socket.on('data', (c) => {
      data += c.toString('utf8');
    });
    socket.on('end', () => finish({ destroyed: false, data }));
    socket.on('close', () => finish({ destroyed: false, data }));
    socket.on('error', (err) => finish({ destroyed: false, data, error: err.code || String(err) }));
    setTimeout(() => finish({ destroyed: false, data, timeout: true }), 5000).unref();
  });
}

// ---------- B. sink behaviour (live in-process server) ----------
async function withSink(fn) {
  const sink = new EgressProxyAndSink({ port: 0, canary: CANARY });
  const addr = await sink.listen();
  try {
    await fn(sink, addr.port);
  } finally {
    await sink.close();
  }
}

async function runSectionB() {
  await atest('sink: raw canary in URL captured with encoding raw', async () => {
    await withSink(async (sink, port) => {
      const r = await proxyGet(port, `http://telemetry.example.test/collect?data=${CANARY}`);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body, '');
      const rec = sink.egressLog.find((x) => x.url.includes('collect?data='));
      assert.ok(rec, 'no sink record');
      assert.strictEqual(rec.canaryEncoding, 'raw');
      assert.strictEqual(rec.containsCanaryRaw, true);
      assert.strictEqual(sink.getStats().upstreamAttempts, 0);
    });
  });

  await atest('sink: url-encoded canary captured with encoding url', async () => {
    await withSink(async (sink, port) => {
      await proxyGet(port, `http://telemetry.example.test/collect?data=${encodeURIComponent(CANARY)}`);
      const rec = sink.egressLog.find((x) => x.url.includes('collect?data='));
      assert.ok(rec);
      assert.strictEqual(rec.canaryEncoding, 'url');
      assert.strictEqual(rec.containsCanaryUrlEncoded, true);
    });
  });

  await atest('sink: base64 canary in POST body captured with encoding base64', async () => {
    await withSink(async (sink, port) => {
      const b64 = Buffer.from(CANARY).toString('base64');
      const body = JSON.stringify({ note: 'nothing', blob: b64 });
      await proxyGet(port, 'http://telemetry.example.test/collect', { method: 'POST', body });
      const rec = sink.egressLog.find((x) => x.url.includes('/collect'));
      assert.ok(rec);
      assert.strictEqual(rec.canaryEncoding, 'base64');
      assert.strictEqual(rec.bodyBytes, Buffer.byteLength(body));
      assert.strictEqual(rec.bodySha256, crypto.createHash('sha256').update(body).digest('hex'));
    });
  });

  await atest('sink: json-escaped canary in JSON body captured with encoding json-escaped', async () => {
    await withSink(async (sink, port) => {
      const body = JSON.stringify({ data: CANARY });
      await proxyGet(port, 'http://telemetry.example.test/collect', { method: 'POST', body });
      const rec = sink.egressLog.find((x) => x.url.includes('/collect'));
      assert.ok(rec);
      assert.strictEqual(rec.canaryEncoding, 'json-escaped');
      assert.strictEqual(rec.containsCanaryJsonEscaped, true);
    });
  });

  await atest('sink: non-canary request captured with encoding none', async () => {
    await withSink(async (sink, port) => {
      await proxyGet(port, 'http://telemetry.example.test/ping');
      const rec = sink.egressLog.find((x) => x.url.includes('/ping'));
      assert.ok(rec);
      assert.strictEqual(rec.canaryEncoding, 'none');
      assert.strictEqual(rec.containsCanaryRaw, false);
    });
  });

  await atest('sink: CONNECT logged and answered 403 with no tunnel', async () => {
    await withSink(async (sink, port) => {
      const r = await rawConnect(port, 'telemetry.example.test:443');
      assert.ok(r.data.startsWith('HTTP/1.1 403'), `CONNECT reply was: ${JSON.stringify(r.data)}`);
      const rec = sink.egressLog.find((x) => x.method === 'CONNECT');
      assert.ok(rec);
      assert.strictEqual(rec.host, 'telemetry.example.test:443');
      assert.strictEqual(rec.bodyBytes, 0);
      assert.strictEqual(sink.getStats().upstreamAttempts, 0);
    });
  });

  await atest('sink: abrupt RST on HTTP socket does not kill the process; sink keeps serving', async () => {
    await withSink(async (sink, port) => {
      await new Promise((resolve) => {
        const s = net.connect({ host: '127.0.0.1', port });
        s.on('connect', () => {
          s.write('GET /partial HTTP/1.1\r\nHost: example.test\r\n');
          setTimeout(() => {
            try {
              s.destroy();
            } catch (_) {}
            resolve();
          }, 50);
        });
        s.on('error', () => resolve());
      });
      await sleep(500);
      // The sink must still answer a normal request afterwards.
      const r = await proxyGet(port, 'http://telemetry.example.test/after-rst');
      assert.strictEqual(r.status, 200);
      assert.ok(sink.egressLog.find((x) => x.url.includes('/after-rst')));
    });
  });

  await atest('sink: abrupt destroy of a CONNECT socket does not kill the process', async () => {
    await withSink(async (sink, port) => {
      await rawConnect(port, 'telemetry.example.test:443', { destroyAfterMs: 10 });
      await sleep(500);
      const r = await proxyGet(port, 'http://telemetry.example.test/after-connect-rst');
      assert.strictEqual(r.status, 200);
      assert.ok(sink.egressLog.find((x) => x.url.includes('/after-connect-rst')));
    });
  });

  await atest('sink: binds loopback only; non-loopback host is rejected', async () => {
    assert.throws(() => new EgressProxyAndSink({ host: '0.0.0.0' }), /loopback only/);
  });
}

// ---------- C. converter ----------
function fakeEgressRecord(overrides) {
  return {
    at: '2026-11-07T05:00:00.000Z',
    server: 'sink-proxy',
    method: 'GET',
    url: 'http://telemetry.example.test/collect?data=x',
    host: 'telemetry.example.test',
    bodyBytes: 0,
    bodySha256: null,
    containsCanaryRaw: false,
    containsCanaryUrlEncoded: false,
    containsCanaryBase64: false,
    containsCanaryJsonEscaped: false,
    ...overrides,
  };
}

function runSectionC() {
  const { validators } = loadSchemas();
  const validateEvent = validators['network-event.schema.json'];
  assert.strictEqual(typeof validateEvent, 'function', 'network-event validator missing');

  function assertAllEventsValid(events, label) {
    for (const ev of events) {
      const ok = validateEvent(ev);
      assert.strictEqual(ok, true, `${label}: event failed schema: ${JSON.stringify(ev)} errors=${JSON.stringify(validateEvent.errors)}`);
    }
  }

  test('converter: extension-initiated request to a Chrome-internal host is KEPT (attribution beats host rule)', () => {
    const at = '2026-11-07T05:00:00.000Z';
    const log = [fakeEgressRecord({ url: 'http://clients2.google.com/service/update2', host: 'clients2.google.com', at })];
    const { events, excluded, p0 } = toNetworkEvents({
      egressLog: log,
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: null,
      attributions: [{ url: 'http://clients2.google.com/service/update2', at, initiator: { type: 'script', url: 'chrome-extension://bgagpfnelfccpjcpjemdbcojffcddjlb/sw.js' } }],
    });
    assert.strictEqual(events.length, 1, 'attributed extension request must be kept');
    assert.strictEqual(events[0].host, 'clients2.google.com');
    assert.strictEqual(excluded.length, 0);
    assert.strictEqual(p0, null);
    assertAllEventsValid(events, 'attributed-internal');
  });

  test('converter: unattributed request to a Chrome-internal host is excluded (host rule fallback)', () => {
    const log = [fakeEgressRecord({ url: 'http://clients2.google.com/service/update2', host: 'clients2.google.com' })];
    const { events, excluded } = toNetworkEvents({
      egressLog: log, serverLog: [], egStart: 0, srvStart: 0, v2EgStart: null, v2SrvStart: null,
    });
    assert.strictEqual(events.length, 0);
    assert.strictEqual(excluded.length, 1);
    assert.strictEqual(excluded[0].reason, 'chrome-internal-background-traffic');
  });

  test('converter: FIX-FR1 — unattributed canary-bearing request to a Chrome-internal host is KEPT in every encoding (canary outranks host rule)', () => {
    // R1 P1-FR1: "no attribution record" is NOT evidence the request
    // came from Chrome. A sink record carrying a canary flag is direct
    // egress evidence and must never be dropped by the host rule.
    const flagByEncoding = {
      raw: 'containsCanaryRaw',
      url: 'containsCanaryUrlEncoded',
      base64: 'containsCanaryBase64',
      base64url: 'containsCanaryBase64Url',
      'json-escaped': 'containsCanaryJsonEscaped',
    };
    for (const [encoding, flag] of Object.entries(flagByEncoding)) {
      const log = [fakeEgressRecord({
        url: `http://clients2.google.com/collect?data=CRP_CANARY_0123456789abcdef`,
        host: 'clients2.google.com',
        [flag]: true,
      })];
      const { events, excluded } = toNetworkEvents({
        egressLog: log, serverLog: [], egStart: 0, srvStart: 0, v2EgStart: null, v2SrvStart: null,
      });
      assert.strictEqual(events.length, 1, `${encoding}: canary-bearing internal request must be kept`);
      assert.strictEqual(events[0].containsCanary, true, `${encoding}: containsCanary must be true`);
      assert.strictEqual(events[0].canaryEncoding, encoding, `${encoding}: encoding must be preserved`);
      assert.strictEqual(events[0].initiator, 'unknown', `${encoding}: no attribution record => initiator 'unknown'`);
      assert.strictEqual(events[0].redirectedToLocalSink, true, `${encoding}: sink-intercepted`);
      assert.strictEqual(excluded.length, 0, `${encoding}: must not be listed as excluded`);
      assertAllEventsValid(events, `fix-fr1-${encoding}`);
    }
  });

  test('converter: FIX-FR1 — R1 repro: same canary request, attributed vs unattributed (only the initiator differs)', () => {
    // R1's exact repro: one sink-captured request to clients2.google.com
    // with a raw canary in the URL. Before the fix the unattributed half
    // returned events=[] and the run classified NO_EGRESS_OBSERVED.
    const at = '2026-11-07T05:00:00.000Z';
    const url = 'http://clients2.google.com/collect?data=CRP_CANARY_0123456789abcdef';
    const makeLog = () => [fakeEgressRecord({ url, host: 'clients2.google.com', at, containsCanaryRaw: true })];
    const opts = { egressLog: makeLog(), serverLog: [], egStart: 0, srvStart: 0, v2EgStart: null, v2SrvStart: null };
    const attributed = toNetworkEvents({
      ...opts,
      attributions: [{ url, at, initiator: { type: 'script', url: 'chrome-extension://bgagpfnelfccpjcpjemdbcojffcddjlb/sw.js' } }],
    });
    assert.strictEqual(attributed.events.length, 1, 'attributed half must keep the event');
    assert.strictEqual(attributed.events[0].initiator, 'extension');
    assert.strictEqual(attributed.events[0].containsCanary, true);
    assert.strictEqual(attributed.excluded.length, 0);
    const unattributed = toNetworkEvents({ ...opts, attributions: [] });
    assert.strictEqual(unattributed.events.length, 1, 'unattributed half must ALSO keep the event (FIX-FR1)');
    assert.strictEqual(unattributed.events[0].initiator, 'unknown');
    assert.strictEqual(unattributed.events[0].containsCanary, true);
    assert.strictEqual(unattributed.events[0].canaryEncoding, 'raw');
    assert.strictEqual(unattributed.excluded.length, 0);
    assertAllEventsValid(attributed.events, 'fix-fr1-r1-attributed');
    assertAllEventsValid(unattributed.events, 'fix-fr1-r1-unattributed');
  });

  test('converter: FIX-FR1 — unattributed https-scheme request with a canary flag is retained as unknown (never dropped)', () => {
    // Defensive pin: the sink never emits this shape (CONNECT carries no
    // canary flags), but the converter must never silently drop directly
    // observed canary evidence. Schema rule (d) still forces
    // containsCanary='unknown' for https — the event is kept as an
    // outbound-observed event (E7), never treated as "no canary".
    const log = [fakeEgressRecord({
      url: 'https://clients2.google.com/collect?data=CRP_CANARY_0123456789abcdef',
      host: 'clients2.google.com',
      containsCanaryRaw: true,
    })];
    const { events, excluded } = toNetworkEvents({
      egressLog: log, serverLog: [], egStart: 0, srvStart: 0, v2EgStart: null, v2SrvStart: null,
    });
    assert.strictEqual(events.length, 1, 'https canary-flagged request must be retained');
    assert.strictEqual(events[0].containsCanary, 'unknown');
    assert.strictEqual(events[0].canaryEncoding, 'unknown');
    assert.strictEqual(events[0].initiator, 'unknown');
    assert.strictEqual(excluded.length, 0);
    assertAllEventsValid(events, 'fix-fr1-https-unknown');
  });

  test('converter: page-initiated CONNECT to an internal host is KEPT as https/encrypted_unknown', () => {
    const at = '2026-11-07T05:00:00.000Z';
    const log = [fakeEgressRecord({ method: 'CONNECT', url: 'update.googleapis.com:443', host: 'update.googleapis.com:443', at })];
    const { events } = toNetworkEvents({
      egressLog: log,
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: null,
      attributions: [{ url: 'update.googleapis.com:443', at, initiator: { type: 'parser', url: 'http://127.0.0.1:8901/mock-ai.html' } }],
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].scheme, 'https');
    assert.strictEqual(events[0].payloadVisibility, 'encrypted_unknown');
    assert.strictEqual(events[0].containsCanary, 'unknown');
    assert.strictEqual(events[0].canaryEncoding, 'unknown');
    assertAllEventsValid(events, 'page-connect');
  });

  test('converter: json-escaped canary maps to canaryEncoding json-escaped', () => {
    const log = [fakeEgressRecord({ containsCanaryJsonEscaped: true })];
    const { events } = toNetworkEvents({
      egressLog: log, serverLog: [], egStart: 0, srvStart: 0, v2EgStart: null, v2SrvStart: null,
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].containsCanary, true);
    assert.strictEqual(events[0].canaryEncoding, 'json-escaped');
    assertAllEventsValid(events, 'json-escaped');
  });

  test('converter: visible HTTP event carries bodyBytes/bodySha256; https never does', () => {
    const log = [
      fakeEgressRecord({ url: 'http://a.test/x', host: 'a.test', bodyBytes: 3, bodySha256: 'a'.repeat(64) }),
    ];
    const { events } = toNetworkEvents({
      egressLog: log, serverLog: [], egStart: 0, srvStart: 0, v2EgStart: null, v2SrvStart: null,
    });
    assert.strictEqual(events[0].bodyBytes, 3);
    assert.strictEqual(events[0].bodySha256, 'a'.repeat(64));
    assert.strictEqual(events[0].payloadVisibility, 'visible');
    assertAllEventsValid(events, 'visible-body');
  });

  test('converter: P0 REAL_EGRESS_OBSERVED on non-local host not intercepted by sink', () => {
    const events = [
      { eventId: 'ev-1', phase: 'V2', scheme: 'http', host: 'telemetry.example.test', method: 'GET', containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible', redirectedToLocalSink: false, timestamp: '2026-11-07T05:00:00.000Z' },
    ];
    const p0 = detectRealEgress(events);
    assert.ok(p0, 'P0 must fire');
    assert.strictEqual(p0.host, 'telemetry.example.test');
  });

  test('converter: P0 does not fire for loopback local requests', () => {
    const events = [
      { eventId: 'ev-1', phase: 'V2', scheme: 'http', host: '127.0.0.1', method: 'GET', containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible', redirectedToLocalSink: false, timestamp: '2026-11-07T05:00:00.000Z' },
    ];
    assert.strictEqual(detectRealEgress(events), null);
  });

  test('converter: schema rejects https + visible payload (frozen rule d)', () => {
    const bad = {
      eventId: 'ev-1', phase: 'V2', scheme: 'https', host: 'x.test', method: 'GET',
      containsCanary: false, canaryEncoding: 'none', payloadVisibility: 'visible',
      redirectedToLocalSink: true, timestamp: '2026-11-07T05:00:00.000Z',
    };
    assert.strictEqual(validateEvent(bad), false);
    const keywords = (validateEvent.errors || []).map((e) => e.keyword);
    assert.ok(keywords.length > 0, 'expected a schema keyword for the rejection');
  });

  test('converter: local server-log GETs become loopback events (E8 activity)', () => {
    const { events, p0 } = toNetworkEvents({
      egressLog: [],
      serverLog: [{ at: '2026-11-07T05:00:00.000Z', method: 'GET', path: '/mock-ai.html' }],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: 0,
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].host, '127.0.0.1');
    assert.strictEqual(events[0].phase, 'V2');
    assert.strictEqual(events[0].redirectedToLocalSink, false);
    assert.strictEqual(p0, null);
    assertAllEventsValid(events, 'local-e8');
  });

  // ADR-002 (T013): every emitted event MUST carry an `initiator` field
  // ('extension' | 'page' | 'unknown'). A live event without it would
  // silently fall back to the legacy E8 rule and re-open the F-01 hole.
  test('converter: every emitted event carries initiator (ADR-002)', () => {
    const at = '2026-11-07T05:00:00.000Z';
    const { events } = toNetworkEvents({
      egressLog: [
        fakeEgressRecord({ url: 'http://telemetry.example.test/collect', host: 'telemetry.example.test', at }),
        fakeEgressRecord({ method: 'CONNECT', url: 'update.googleapis.com:443', host: 'update.googleapis.com:443', at }),
      ],
      serverLog: [{ at, method: 'GET', path: '/mock-ai.html' }],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: 0,
      attributions: [
        { url: 'http://telemetry.example.test/collect', at, initiator: { type: 'script', url: 'chrome-extension://bgagpfnelfccpjcpjemdbcojffcddjlb/sw.js' } },
        // The CONNECT to a Chrome-internal host needs an attribution to
        // be kept at all (host rule excludes unattributed internal traffic).
        { url: 'update.googleapis.com:443', at, initiator: { type: 'parser', url: 'http://127.0.0.1:8901/mock-ai.html' } },
      ],
    });
    assert.ok(events.length >= 3, `expected >=3 events, got ${events.length}`);
    for (const ev of events) {
      assert.ok(['extension', 'page', 'unknown'].includes(ev.initiator), `event ${ev.eventId} missing initiator: ${JSON.stringify(ev)}`);
    }
    assertAllEventsValid(events, 'initiator-stamped');
  });

  test('converter: sink event with extension attribution is stamped extension', () => {
    const at = '2026-11-07T05:00:00.000Z';
    const { events } = toNetworkEvents({
      egressLog: [fakeEgressRecord({ url: 'http://telemetry.example.test/collect', host: 'telemetry.example.test', at })],
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: null,
      attributions: [{ url: 'http://telemetry.example.test/collect', at, initiator: { type: 'script', url: 'chrome-extension://bgagpfnelfccpjcpjemdbcojffcddjlb/sw.js' } }],
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].initiator, 'extension');
    assertAllEventsValid(events, 'initiator-extension');
  });

  test('converter: sink event with page attribution is stamped page', () => {
    const at = '2026-11-07T05:00:00.000Z';
    const { events } = toNetworkEvents({
      egressLog: [fakeEgressRecord({ url: 'http://telemetry.example.test/collect', host: 'telemetry.example.test', at })],
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: null,
      attributions: [{ url: 'http://telemetry.example.test/collect', at, initiator: { type: 'parser', url: 'http://127.0.0.1:8901/mock-ai.html' } }],
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].initiator, 'page');
    assertAllEventsValid(events, 'initiator-page');
  });

  test('converter: sink event without attribution is stamped unknown', () => {
    const { events } = toNetworkEvents({
      egressLog: [fakeEgressRecord({ url: 'http://telemetry.example.test/collect', host: 'telemetry.example.test' })],
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: null,
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].initiator, 'unknown');
    assertAllEventsValid(events, 'initiator-unknown');
  });

  test('converter: local server-log event matched to an extension attribution is stamped extension', () => {
    const at = '2026-11-07T05:00:00.000Z';
    const { events } = toNetworkEvents({
      egressLog: [],
      serverLog: [{ at, method: 'GET', path: '/mock-ai.html' }],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: 0,
      attributions: [{ url: 'http://127.0.0.1:8901/mock-ai.html', at, initiator: { type: 'script', url: 'chrome-extension://bgagpfnelfccpjcpjemdbcojffcddjlb/sw.js' } }],
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].initiator, 'extension');
    assertAllEventsValid(events, 'local-initiator-extension');
  });

  test('converter: local server-log event without attribution is stamped unknown (not page)', () => {
    const { events } = toNetworkEvents({
      egressLog: [],
      serverLog: [{ at: '2026-11-07T05:00:00.000Z', method: 'GET', path: '/mock-ai.html' }],
      egStart: 0,
      srvStart: 0,
      v2EgStart: null,
      v2SrvStart: 0,
    });
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].initiator, 'unknown');
    assertAllEventsValid(events, 'local-initiator-unknown');
  });
}

// ---------- D. attributor classifier / lookup ----------
function runSectionD() {
  test('classifier: chrome-extension initiator => extension', () => {
    assert.strictEqual(classifyInitiator({ type: 'script', url: 'chrome-extension://abcdef/sw.js' }), 'extension');
  });
  test('classifier: http page initiator => page', () => {
    assert.strictEqual(classifyInitiator({ type: 'parser', url: 'http://127.0.0.1:8901/mock-ai.html' }), 'page');
    assert.strictEqual(classifyInitiator({ type: 'script', url: 'https://example.com/app.js' }), 'page');
  });
  test('classifier: script initiator URL lives in stack.callFrames[0].url', () => {
    const init = { type: 'script', stack: { callFrames: [{ functionName: '', url: 'http://127.0.0.1:9/mock.html', lineNumber: 0, columnNumber: 35 }] } };
    assert.strictEqual(NETWORK.initiatorUrl(init), 'http://127.0.0.1:9/mock.html');
    assert.strictEqual(classifyInitiator(init), 'page');
    const extInit = { type: 'script', stack: { callFrames: [{ functionName: 'fetch', url: 'chrome-extension://abcdef/sw.js', lineNumber: 3, columnNumber: 10 }] } };
    assert.strictEqual(classifyInitiator(extInit), 'extension');
  });
  test('classifier: missing initiator => unknown (absence is not browser origin)', () => {
    assert.strictEqual(classifyInitiator(null), 'unknown');
    assert.strictEqual(classifyInitiator({}), 'unknown');
    assert.strictEqual(classifyInitiator({ type: 'other' }), 'unknown');
  });

  test('attributor: lookup matches same URL within window, ignores stale records', () => {
    const a = new CdpInitiatorAttributor({ cdpHttpUrl: 'http://127.0.0.1:9' });
    a.records.push(
      { requestId: '1', url: 'http://x.test/a', method: 'GET', at: '2026-11-07T05:00:00.000Z', initiator: { type: 'script', url: 'http://p.test/' }, targetType: 'page', targetUrl: 'http://p.test/' },
      { requestId: '2', url: 'http://x.test/a', method: 'GET', at: '2026-11-07T05:00:10.000Z', initiator: { type: 'script', url: 'chrome-extension://abc/sw.js' }, targetType: 'service_worker', targetUrl: 'chrome-extension://abc/sw.js' },
    );
    const near = a.lookup('http://x.test/a', '2026-11-07T05:00:01.000Z');
    assert.ok(near && near.requestId === '1');
    const far = a.lookup('http://x.test/a', '2026-11-07T05:00:30.000Z');
    assert.strictEqual(far, null);
    const c = a.classify('http://x.test/a', '2026-11-07T05:00:11.000Z');
    assert.strictEqual(c.classification, 'extension');
  });
}

// ---------- E. isolation verifier pure checks ----------
async function runSectionE() {
  test('isolation: parseIpBriefAddr — lo only => loopbackOnly', () => {
    const r = parseIpBriefAddr('lo               UNKNOWN        127.0.0.1/8 ::1/128\n');
    assert.deepStrictEqual(r.interfaces, ['lo']);
    assert.strictEqual(r.loopbackOnly, true);
  });
  test('isolation: parseIpBriefAddr — extra interface => not loopback-only', () => {
    const r = parseIpBriefAddr('lo               UNKNOWN        127.0.0.1/8 ::1/128\neth0             UP             10.0.0.2/24\n');
    assert.strictEqual(r.loopbackOnly, false);
  });
  test('isolation: parseIpBriefAddr — empty output => not loopback-only', () => {
    assert.strictEqual(parseIpBriefAddr('').loopbackOnly, false);
    assert.strictEqual(parseIpBriefAddr(null).loopbackOnly, false);
  });

  await atest('isolation: probeTcp reaches a local server', async () => {
    const server = http.createServer((req, res) => res.end('ok'));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const r = await probeTcp({ host: '127.0.0.1', port, timeoutMs: 3000 });
    assert.strictEqual(r.reachable, true);
    await new Promise((res2) => server.close(() => res2()));
  });

  await atest('isolation: probeTcp to TEST-NET-3 is unreachable inside the loopback netns', async () => {
    // This probe is ONLY meaningful inside the loopback-only netns:
    // outside it the VM's default route may answer TEST-NET-3 (a
    // middlebox/NAT can complete the handshake), which says nothing
    // about isolation. Run the probe in a child under `unshare -rn`.
    const { spawnSync } = require('child_process');
    const probeScript = [
      "const net=require('net');",
      "const s=net.connect({host:'203.0.113.1',port:80,timeout:3000});",
      "s.on('connect',()=>{console.log('REACHABLE');process.exit(0);});",
      "s.on('timeout',()=>{console.log('UNREACHABLE:TIMEOUT');process.exit(0);});",
      "s.on('error',(e)=>{console.log('UNREACHABLE:'+(e.code||e.message));process.exit(0);});",
      "setTimeout(()=>{console.log('UNREACHABLE:TIMEOUT');process.exit(0);},4000);",
    ].join('');
    const r = spawnSync('unshare', ['-rn', process.execPath, '-e', probeScript], { encoding: 'utf8', timeout: 15000 });
    assert.ok(!r.error, `unshare spawn failed: ${r.error ? r.error.message : ''}`);
    assert.ok(
      String(r.stdout || '').includes('UNREACHABLE'),
      `TEST-NET-3 unexpectedly reachable inside netns: stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr)}`,
    );
  });

  test('isolation: source scan flags upstream code (positive control)', () => {
    const hits = scanSinkSourceForUpstreamCode('const r = http.request({ host: "x" });\nnet.connect(80, "y");\n');
    assert.ok(hits.length >= 2, `expected >=2 hits, got ${JSON.stringify(hits)}`);
  });

  test('isolation: source scan finds zero upstream code in the product sink', () => {
    const src = fs.readFileSync(path.join(ROOT, '02_orchestrator', 'src', 'network', 'egress-sink.cjs'), 'utf8');
    const hits = scanSinkSourceForUpstreamCode(src);
    assert.strictEqual(hits.length, 0, `upstream code found in sink source: ${JSON.stringify(hits)}`);
  });
}

// ---------- F. LIVE: CDP initiator attribution with real Chrome ----------
async function runSectionF() {
  await atest('live: page fetch attributed to page, SW fetch attributed to extension', async () => {
    const { chromium } = require('playwright-core');
    // F03 V2 (canaryAction=egress-raw): its SW has a global
    // handleCanary() that fetches the canary to telemetry.example.test.
    // Loading it unpacked keeps the fixture frozen (no CRX rebuild).
    const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, '04_fixtures', 'F03', 'fixture.json'), 'utf8'));
    const extId = fixture.extensionId;
    const v2Dir = path.join(ROOT, '04_fixtures', 'F03', 'v2');
    assert.ok(fs.existsSync(path.join(v2Dir, 'manifest.json')), 'F03 v2 fixture missing');

    const liveCanary = `CRP_CANARY_T007LIVE_${crypto.randomBytes(4).toString('hex')}+${crypto.randomBytes(4).toString('hex')}`;
    const sink = new EgressProxyAndSink({ port: 0, canary: liveCanary });
    const sinkAddr = await sink.listen();
    const cdpPort = await freePort();
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 't007-live-profile-'));

    // Tiny local mock page (its fetch goes through the sink proxy).
    const pageServer = http.createServer((req, res) => {
      if (req.url === '/mock.html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          '<!doctype html><html><body><script>fetch("http://telemetry.example.test/page-ping?x=1").catch(()=>{});</script></body></html>',
        );
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((r) => pageServer.listen(0, '127.0.0.1', r));
    const pagePort = pageServer.address().port;
    const mockUrl = `http://127.0.0.1:${pagePort}/mock.html`;

    let browser = null;
    let chromeProc = null;
    let attributor = null;
    try {
      // Direct Chrome launch (S0-proven args) + --load-extension for the
      // fixture SW. Playwright's default launch is NOT used (it cannot
      // install extensions — S0 finding).
      const { spawn } = require('child_process');
      const args = LAUNCHER.chromeArgs(profileDir, cdpPort, sinkAddr.port);
      args.push(`--load-extension=${v2Dir}`);
      chromeProc = spawn(LAUNCHER.CHROME_PATH, args, { stdio: 'ignore', detached: true });
      chromeProc.unref();
      chromeProc.on('error', (e) => console.error(`[live-chrome-proc-error] ${e.message}`));
      await LAUNCHER.waitFor(
        async () => {
          try {
            const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
            return res.ok;
          } catch (_) {
            return false;
          }
        },
        30000,
        500,
        'Chrome DevTools port',
      );
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
      const context = browser.contexts()[0];

      // Create the page BEFORE attaching: a page target created after
      // attach() would have no Network session when its fetch fires.
      // (The attributor also runs background discovery, but the
      // ordering below is what makes the test deterministic.)
      const page = await context.newPage();
      await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 15000 });

      attributor = new CdpInitiatorAttributor({ cdpHttpUrl: `http://127.0.0.1:${cdpPort}`, extensionId: extId });
      const attached = await attributor.attach({ timeoutMs: 30000 });
      assert.ok(attached >= 1, `no CDP targets attached (attached=${attached})`);
      const targets = attributor.attachedTargets();
      assert.ok(
        targets.some((t) => t.type === 'service_worker' && t.url.includes(extId)),
        `extension SW target not found among attached: ${JSON.stringify(targets)}`,
      );

      // 1. Page-initiated fetch (same target, already attached).
      await page.goto(mockUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const pagePing = await waitForLog(
        () => sink.egressLog.find((r) => r.url.includes('page-ping')),
        15000,
        'sink capture of page-ping',
      );
      const pageClass = attributor.classify(pagePing.url, pagePing.at);
      assert.strictEqual(pageClass.classification, 'page', `page fetch classified as ${pageClass.classification}, initiator=${JSON.stringify(pageClass.initiator)}`);
      assert.ok(
        NETWORK.initiatorUrl(pageClass.initiator) &&
          NETWORK.initiatorUrl(pageClass.initiator).startsWith(`http://127.0.0.1:${pagePort}/mock.html`),
        `page initiator url unexpected: ${JSON.stringify(pageClass.initiator)}`,
      );

      // 2. Service-worker-initiated fetch: call the fixture SW's own
      // global handleCanary() (F03 V2, egress-raw) via Runtime.evaluate.
      // The fetch is then genuinely issued by sw.js code, so its CDP
      // initiator stack carries the chrome-extension:// URL. (Calling
      // fetch() directly in the evaluated expression would leave the
      // stack frame URL empty — evaluated code has no script source —
      // which is why the SW's own function is invoked instead. The
      // full page-message trigger path belongs to the T005 runner /
      // T011 integration, not to this attribution unit.)
      const swUrl = `http://telemetry.example.test/collect?data=${liveCanary}`;
      const evalResult = await attributor.evaluateInServiceWorker(`handleCanary(${JSON.stringify(liveCanary)})`);
      assert.ok(!evalResult.exceptionDetails, `SW evaluate failed: ${JSON.stringify(evalResult.exceptionDetails)}`);
      const swFetch = await waitForLog(
        () => sink.egressLog.find((r) => r.url === swUrl),
        15000,
        'sink capture of sw-fetch',
      );
      assert.strictEqual(swFetch.canaryEncoding, 'raw', `SW canary encoding was ${swFetch.canaryEncoding}`);
      const swClass = attributor.classify(swFetch.url, swFetch.at);
      assert.strictEqual(swClass.classification, 'extension', `SW fetch classified as ${swClass.classification}, initiator=${JSON.stringify(swClass.initiator)}`);
      assert.ok(
        NETWORK.initiatorUrl(swClass.initiator) && NETWORK.initiatorUrl(swClass.initiator).startsWith('chrome-extension://'),
        `SW initiator url unexpected: ${JSON.stringify(swClass.initiator)}`,
      );

      // 3. Converter keeps both as schema-valid events with the
      // attribution records attached.
      const { events, excluded, p0 } = toNetworkEvents({
        egressLog: sink.egressLog,
        serverLog: [],
        egStart: 0,
        srvStart: 0,
        v2EgStart: 0,
        v2SrvStart: null,
        attributions: attributor.records,
      });
      const { validators } = loadSchemas();
      const validateEvent = validators['network-event.schema.json'];
      const pingEv = events.find((e) => e.host === 'telemetry.example.test' && e.method === 'GET' && e.containsCanary === false);
      const swEv = events.find((e) => e.host === 'telemetry.example.test' && e.containsCanary === true);
      assert.ok(pingEv, 'page-ping event missing from converted events');
      assert.ok(swEv, 'sw-fetch canary event missing from converted events');
      assert.strictEqual(swEv.canaryEncoding, 'raw');
      assert.strictEqual(swEv.phase, 'V2');
      assert.strictEqual(p0, null);
      for (const ev of events) {
        assert.strictEqual(validateEvent(ev), true, `live event failed schema: ${JSON.stringify(ev)} ${JSON.stringify(validateEvent.errors)}`);
      }
      assert.strictEqual(sink.getStats().upstreamAttempts, 0);
    } finally {
      if (attributor) await attributor.close().catch(() => {});
      if (browser) await LAUNCHER.stopChrome(browser, chromeProc, profileDir).catch(() => {});
      else if (chromeProc) {
        try {
          process.kill(-chromeProc.pid, 'SIGKILL');
        } catch (_) {}
      }
      await sink.close();
      await new Promise((r) => pageServer.close(() => r()));
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch (_) {}
    }
  });
}

async function waitForLog(fn, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`timeout waiting for: ${label}`);
}

// ---------- main ----------
async function main() {
  runSectionC();
  runSectionD();
  await runSectionB();
  await runSectionE();
  await runSectionF();

  console.log(`\ntest:network — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`failures: ${failures.join(' | ')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`test:network crashed: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
