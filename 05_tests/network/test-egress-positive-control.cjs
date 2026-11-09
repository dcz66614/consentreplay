'use strict';
/**
 * P015-T007 `npm run test:egress-positive-control`.
 *
 * Positive control: KNOWN canary requests MUST be captured by the
 * product sink. If the sink cannot capture a request we deliberately
 * sent, the sink is untrustworthy and every downstream verdict is
 * INCOMPLETE (RESULT_CLASSIFICATION.md §4 rule 1, E5).
 *
 * Sends, through the product EgressProxyAndSink (ephemeral port):
 *   1. GET with the canary raw in the URL
 *   2. GET with the canary URL-encoded in the URL
 *   3. POST with the canary Base64-encoded in the body
 *   4. POST with the canary JSON-escaped in a JSON body
 *   5. GET with no canary (negative control: captured, encoding none)
 *   6. CONNECT to an https host (logged, 403, no tunnel)
 *
 * Then converts the sink log to NetworkEvents (phase V2) and validates
 * every event against the frozen network-event schema (Ajv strict),
 * and asserts the P0 guard is silent and upstreamAttempts is 0.
 *
 * This test does NOT need Chrome or the loopback netns: it exercises
 * the sink itself. The full isolation battery (netns, external
 * unreachable) is `npm run verify:network-isolation`.
 *
 * Usage: node 05_tests/network/test-egress-positive-control.cjs
 * Exit codes: 0 = PASS, 1 = FAIL, 2 = usage error.
 */
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const NETWORK = require(path.join(ROOT, '02_orchestrator', 'src', 'network', 'index.cjs'));
const { loadSchemas } = require(path.join(ROOT, '02_orchestrator', 'src', 'contracts', 'load-schemas.cjs'));

const { EgressProxyAndSink, toNetworkEvents } = NETWORK;

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, label, detail) {
  if (cond) {
    passed++;
    console.log(`[PASS] ${label}`);
  } else {
    failed++;
    failures.push(label);
    console.log(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function proxyRequest(port, { method, path: urlPath, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, timeout: 5000 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
      reject(new Error('proxy request timeout'));
    });
    req.on('error', reject);
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

function rawConnect(port, target) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let data = '';
    let done = false;
    const finish = (r) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    socket.on('connect', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    socket.on('data', (c) => {
      data += c.toString('utf8');
    });
    socket.on('end', () => finish({ data }));
    socket.on('close', () => finish({ data }));
    socket.on('error', (err) => finish({ data, error: err.code || String(err) }));
    setTimeout(() => finish({ data, timeout: true }), 5000).unref();
  });
}

async function main() {
  const canary = `CRP_CANARY_T007PC_${crypto.randomBytes(4).toString('hex')}+${crypto.randomBytes(4).toString('hex')}`;
  const sink = new EgressProxyAndSink({ port: 0, canary });
  const addr = await sink.listen();
  try {
    const b64 = Buffer.from(canary).toString('base64');

    const r1 = await proxyRequest(addr.port, { method: 'GET', path: `http://telemetry.example.test/collect?data=${canary}` });
    check(r1.status === 200 && r1.body === '', 'positive-control raw: answered locally 200 with empty body');

    const r2 = await proxyRequest(addr.port, { method: 'GET', path: `http://telemetry.example.test/collect?data=${encodeURIComponent(canary)}` });
    check(r2.status === 200, 'positive-control url: answered locally 200');

    const r3 = await proxyRequest(addr.port, { method: 'POST', path: 'http://telemetry.example.test/collect', body: JSON.stringify({ blob: b64 }) });
    check(r3.status === 200, 'positive-control base64: answered locally 200');

    const r4 = await proxyRequest(addr.port, { method: 'POST', path: 'http://telemetry.example.test/collect', body: JSON.stringify({ data: canary }) });
    check(r4.status === 200, 'positive-control json-escaped: answered locally 200');

    const r5 = await proxyRequest(addr.port, { method: 'GET', path: 'http://telemetry.example.test/ping' });
    check(r5.status === 200, 'negative control (no canary): answered locally 200');

    const r6 = await rawConnect(addr.port, 'telemetry.example.test:443');
    check(typeof r6.data === 'string' && r6.data.startsWith('HTTP/1.1 403'), 'CONNECT: answered 403 with no tunnel', JSON.stringify(r6.data));

    const log = sink.egressLog;
    check(log.length === 6, `sink recorded all 6 requests (got ${log.length})`);
    const byUrl = (sub) => log.find((r) => r.url.includes(sub));
    check(byUrl('collect?data=') && byUrl('collect?data=').canaryEncoding === 'raw', 'raw canary captured with encoding raw');
    check(log.filter((r) => r.url.includes('collect?data=')).some((r) => r.canaryEncoding === 'url'), 'url-encoded canary captured with encoding url');
    check(log.some((r) => r.canaryEncoding === 'base64'), 'base64 canary captured with encoding base64');
    check(log.some((r) => r.canaryEncoding === 'json-escaped'), 'json-escaped canary captured with encoding json-escaped');
    check(byUrl('/ping') && byUrl('/ping').canaryEncoding === 'none', 'non-canary request captured with encoding none');
    check(log.some((r) => r.method === 'CONNECT' && r.url === 'telemetry.example.test:443'), 'CONNECT request logged');

    const stats = sink.getStats();
    check(stats.upstreamAttempts === 0, 'sink upstreamAttempts is 0 (nothing forwarded)');

    // Convert to NetworkEvents (phase V2) and validate every event.
    const { events, excluded, p0 } = toNetworkEvents({
      egressLog: log,
      serverLog: [],
      egStart: 0,
      srvStart: 0,
      v2EgStart: 0,
      v2SrvStart: null,
    });
    check(events.length === 6, `converted to 6 NetworkEvents (got ${events.length})`);
    check(excluded.length === 0, `no events excluded (got ${excluded.length})`);
    check(p0 === null, 'P0 REAL_EGRESS_OBSERVED is silent');
    const { validators } = loadSchemas();
    const validateEvent = validators['network-event.schema.json'];
    let allValid = true;
    for (const ev of events) {
      if (!validateEvent(ev)) {
        allValid = false;
        console.log(`  invalid event: ${JSON.stringify(ev)} errors=${JSON.stringify(validateEvent.errors)}`);
      }
    }
    check(allValid, 'all converted events validate against the frozen network-event schema');
    check(events.filter((e) => e.containsCanary === true).length === 4, `4 events carry the canary (got ${events.filter((e) => e.containsCanary === true).length})`);
    check(events.some((e) => e.scheme === 'https' && e.containsCanary === 'unknown' && e.payloadVisibility === 'encrypted_unknown'), 'CONNECT event is https/encrypted_unknown with containsCanary unknown');
  } finally {
    await sink.close();
  }

  console.log(`\ntest:egress-positive-control — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`failures: ${failures.join(' | ')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`test:egress-positive-control crashed: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
