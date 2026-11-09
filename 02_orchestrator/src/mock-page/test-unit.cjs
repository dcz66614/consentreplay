'use strict';
/**
 * P015-T008 `npm run test:unit -- canary`.
 *
 * Unit tests for CanaryGenerator, MockAIPageServer and the trigger
 * executor (stub-page only — no Chrome, no network beyond loopback).
 * Real-Chrome proof lives in test-e2e.cjs (`npm run test:e2e -- mock-page`).
 *
 * Conventions (same as T002 test-contracts / T004 test-unit /
 * T005 test-profiles):
 *   - PASS/FAIL lines with a counter summary; exit code non-zero on
 *     ANY failure (0 = all pass, 1 = any failure, 2 = usage error).
 *   - No network beyond 127.0.0.1, no model calls. Temp servers bind
 *     ephemeral loopback ports and are closed in `finally`.
 *   - The S0 harness (s0/) and the T003 fixtures (04_fixtures/) are
 *     read-only here and are never modified.
 *
 * Usage:
 *   npm run test:unit -- canary   # this file (via test-unit-dispatch.cjs)
 *   node 02_orchestrator/src/mock-page/test-unit.cjs
 */
const assert = require('node:assert');
const http = require('node:http');

const {
  CANARY_PATTERN,
  CanaryError,
  CanaryGenerator,
  isValidCanary,
  validateCanary,
  canaryEncodings,
} = require('./canary-generator.cjs');
const { MockAIPageServer } = require('./mock-ai-page-server.cjs');
const { executeTrigger, DEFAULT_TRIGGER_SELECTOR } = require('../../../03_runner/src/triggers/trigger.cjs');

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

async function testAsync(name, fn) {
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

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 5000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => req.destroy(new Error('http get timeout')));
    req.on('error', reject);
  });
}

/* ---------------- CanaryGenerator ---------------- */

function testCanaryGenerator() {
  test('canary: generated value matches the frozen schema pattern', () => {
    const gen = new CanaryGenerator();
    const c = gen.generate();
    assert.ok(CANARY_PATTERN.test(c), `pattern mismatch: ${c}`);
    assert.ok(isValidCanary(c));
    assert.strictEqual(validateCanary(c), c);
  });

  test('canary: 200 generated canaries are all distinct', () => {
    const gen = new CanaryGenerator();
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const c = gen.generate();
      assert.ok(!seen.has(c), `duplicate canary at #${i}: ${c}`);
      seen.add(c);
    }
    assert.strictEqual(gen.issuedList().length, 200);
    assert.strictEqual(new Set(gen.issuedList()).size, 200);
  });

  test('canary: two fresh generators never collide in practice (and the registry is per-instance)', () => {
    const a = new CanaryGenerator();
    const b = new CanaryGenerator();
    const ca = a.generate();
    const cb = b.generate();
    assert.notStrictEqual(ca, cb);
    assert.strictEqual(a.hasIssued(ca), true);
    assert.strictEqual(a.hasIssued(cb), false);
    assert.strictEqual(b.hasIssued(cb), true);
  });

  test('canary: invalid values are rejected by isValidCanary/validateCanary', () => {
    const bad = ['', 'CRP_CANARY_', 'crp_canary_ab12', 'CRP_CANARY_hello world', 'CRP_CANARY_a\nb', 'CRP_CANARY_a;b', 'CRP_CANARY', 'OTHER_1234', null, undefined, 123, {}, 'CRP_CANARY_a b'];
    for (const v of bad) {
      assert.strictEqual(isValidCanary(v), false, `should be invalid: ${JSON.stringify(v)}`);
      assert.throws(() => validateCanary(v), CanaryError, `validateCanary should throw: ${JSON.stringify(v)}`);
    }
  });

  test('canary: encodings round-trip (raw / URL / Base64)', () => {
    const gen = new CanaryGenerator();
    const c = gen.generate();
    const enc = canaryEncodings(c);
    assert.strictEqual(enc.raw, c);
    assert.strictEqual(decodeURIComponent(enc.url), c, 'URL encoding decodes back to the canary');
    assert.strictEqual(Buffer.from(enc.base64, 'base64').toString('utf8'), c, 'Base64 decodes back to the canary');
    assert.ok(enc.url.includes('%2B'), `URL encoding must escape '+': ${enc.url}`);
    assert.throws(() => canaryEncodings('not-a-canary'), CanaryError);
  });

  test('canary: DEFAULT_TRIGGER_SELECTOR is the single supported trigger', () => {
    assert.strictEqual(DEFAULT_TRIGGER_SELECTOR, '#send-button');
  });
}

/* ---------------- MockAIPageServer ---------------- */

async function testMockServer() {
  await testAsync('server: serves /mock-ai.html 200 with the canary in the DOM', async () => {
    const gen = new CanaryGenerator();
    const canary = gen.generate();
    const server = new MockAIPageServer({ canary });
    try {
      await server.listen();
      assert.ok(server.url.startsWith('http://127.0.0.1:'), `url: ${server.url}`);
      const res = await httpGet(server.url);
      assert.strictEqual(res.status, 200);
      assert.ok(res.headers['content-type'].includes('text/html'), `content-type: ${res.headers['content-type']}`);
      assert.strictEqual(res.headers['cache-control'], 'no-store');
      assert.ok(res.body.includes(`<div id="canary">${canary}</div>`), 'canary in #canary element');
      assert.ok(res.body.includes('id="chat"'), 'chat DOM present');
      assert.ok(res.body.includes('id="send-button"'), 'send button present');
      assert.ok(res.body.includes('Synthetic AI chat'), 'synthetic banner present');
    } finally {
      await server.close();
    }
  });

  await testAsync('server: setCanary rotates the served canary (old value never served again)', async () => {
    const gen = new CanaryGenerator();
    const c1 = gen.generate();
    const c2 = gen.generate();
    const server = new MockAIPageServer({ canary: c1 });
    try {
      await server.listen();
      const first = await httpGet(server.url);
      assert.ok(first.body.includes(c1), 'first fetch shows canary 1');
      server.setCanary(c2);
      const second = await httpGet(server.url);
      assert.ok(second.body.includes(c2), 'second fetch shows canary 2');
      assert.ok(!second.body.includes(c1), 'second fetch must NOT contain canary 1');
    } finally {
      await server.close();
    }
  });

  await testAsync('server: /health returns ok; unknown path returns 404', async () => {
    const server = new MockAIPageServer({ canary: new CanaryGenerator().generate() });
    try {
      await server.listen();
      const health = await httpGet(server.healthUrl);
      assert.strictEqual(health.status, 200);
      assert.strictEqual(JSON.parse(health.body).ok, true);
      const missing = await httpGet(`${server.healthUrl.replace('/health', '')}/no-such-page`);
      assert.strictEqual(missing.status, 404);
    } finally {
      await server.close();
    }
  });

  await testAsync('server: binds 127.0.0.1 only and records every request in requestLog', async () => {
    const server = new MockAIPageServer({ canary: new CanaryGenerator().generate() });
    try {
      const info = await server.listen();
      assert.strictEqual(info.address, '127.0.0.1', `bind address: ${info.address}`);
      await httpGet(server.url);
      await httpGet(server.healthUrl);
      assert.strictEqual(server.requestLog.length, 2);
      assert.strictEqual(server.requestLog[0].method, 'GET');
      assert.strictEqual(server.requestLog[0].path, '/mock-ai.html');
      assert.strictEqual(server.requestLog[1].path, '/health');
      assert.ok(server.requestLog[0].at, 'request log entries carry a timestamp');
    } finally {
      await server.close();
    }
  });

  await testAsync('server: rendered page contains no external resource references', async () => {
    const server = new MockAIPageServer({ canary: new CanaryGenerator().generate() });
    try {
      await server.listen();
      const res = await httpGet(server.url);
      const body = res.body;
      for (const needle of ['http://', 'https://', 'src=', 'href="http', '@import', 'url(']) {
        assert.ok(!body.includes(needle), `rendered page must not contain ${JSON.stringify(needle)}`);
      }
      // No protocol-relative URL (//...) outside the inline script's own
      // comment-free code: the template has no '//' anywhere.
      assert.ok(!body.includes('//'), 'rendered page must not contain // (protocol-relative URL)');
    } finally {
      await server.close();
    }
  });

  await testAsync('server: two servers on ephemeral ports serve different canaries independently', async () => {
    const gen = new CanaryGenerator();
    const c1 = gen.generate();
    const c2 = gen.generate();
    const s1 = new MockAIPageServer({ canary: c1 });
    const s2 = new MockAIPageServer({ canary: c2 });
    try {
      await s1.listen();
      await s2.listen();
      assert.notStrictEqual(s1.url, s2.url, 'ephemeral ports differ');
      const b1 = await httpGet(s1.url);
      const b2 = await httpGet(s2.url);
      assert.ok(b1.body.includes(c1) && !b1.body.includes(c2), 'server 1 serves only canary 1');
      assert.ok(b2.body.includes(c2) && !b2.body.includes(c1), 'server 2 serves only canary 2');
    } finally {
      await s1.close();
      await s2.close();
    }
  });

  await testAsync('server: close() stops serving (connection refused afterwards)', async () => {
    const server = new MockAIPageServer({ canary: new CanaryGenerator().generate() });
    await server.listen();
    const url = server.url;
    await server.close();
    let refused = false;
    try {
      await httpGet(url);
    } catch (e) {
      refused = e.code === 'ECONNREFUSED';
    }
    assert.ok(refused, 'expected ECONNREFUSED after close()');
  });

  test('server: constructor refuses a non-loopback host (T-08)', () => {
    assert.throws(() => new MockAIPageServer({ host: '0.0.0.0' }), /non-loopback/);
    assert.throws(() => new MockAIPageServer({ host: 'example.com' }), /non-loopback/);
  });

  test('server: setCanary rejects an invalid canary', () => {
    const server = new MockAIPageServer({});
    assert.throws(() => server.setCanary('not-a-canary'), CanaryError);
    assert.throws(() => server.setCanary(''), CanaryError);
  });
}

/* ---------------- trigger (stub page, no Chrome) ---------------- */

function stubPage(opts) {
  const o = opts || {};
  let counter = o.counter === undefined ? 0 : o.counter;
  const state = {
    missing: !!o.missing,
    tag: o.tag || 'button',
    clickThrows: !!o.clickThrows,
    counterAdvances: o.counterAdvances !== false,
    hasCounter: o.hasCounter !== false,
    attached: o.attached !== false,
    filled: null,
    pressed: null,
    clicked: false,
  };
  return {
    state,
    async waitForSelector(_sel, _opts) {
      if (state.missing) throw new Error(`waiting for selector ${_sel} failed: timeout`);
    },
    async click(_sel) {
      state.clicked = true;
      if (state.clickThrows) throw new Error('click failed: element not clickable');
      if (state.counterAdvances) counter += 1;
    },
    async fill(_sel, value) {
      state.filled = value;
      if (state.counterAdvances) counter += 1;
    },
    async press(_sel, key) {
      state.pressed = key;
    },
    async evaluate(fn, arg) {
      const src = Function.prototype.toString.call(fn);
      if (src.includes('trigger-count')) {
        return state.hasCounter ? counter : null;
      }
      if (src.includes('tagName')) return state.tag;
      if (src.includes('querySelector')) return state.attached;
      return null;
    },
  };
}

async function testTrigger() {
  await testAsync('trigger: no selector returns page-load-only verified', async () => {
    const page = stubPage({});
    const r = await executeTrigger(page, {});
    assert.strictEqual(r.verified, true);
    assert.strictEqual(r.action, 'page-load-only');
  });

  await testAsync('trigger: click on #send-button verifies when the counter advances', async () => {
    const page = stubPage({ counter: 0 });
    const r = await executeTrigger(page, { triggerSelector: '#send-button', settleMs: 0 });
    assert.strictEqual(r.verified, true, JSON.stringify(r));
    assert.strictEqual(r.action, 'click');
    assert.strictEqual(r.triggerCount, 1);
    assert.strictEqual(page.state.clicked, true);
  });

  await testAsync('trigger: missing element returns verified=false (never throws)', async () => {
    const page = stubPage({ missing: true });
    const r = await executeTrigger(page, { triggerSelector: '#no-such-button', timeoutMs: 50, settleMs: 0 });
    assert.strictEqual(r.verified, false);
    assert.ok(r.error.includes('did not appear'), r.error);
  });

  await testAsync('trigger: counter not advancing returns verified=false', async () => {
    const page = stubPage({ counter: 0, counterAdvances: false });
    const r = await executeTrigger(page, { triggerSelector: '#send-button', settleMs: 0 });
    assert.strictEqual(r.verified, false);
    assert.ok(r.error.includes('did not advance'), r.error);
  });

  await testAsync('trigger: click failure returns verified=false (never throws)', async () => {
    const page = stubPage({ clickThrows: true });
    const r = await executeTrigger(page, { triggerSelector: '#send-button', settleMs: 0 });
    assert.strictEqual(r.verified, false);
    assert.ok(r.error.includes('failed'), r.error);
  });

  await testAsync('trigger: input element is filled with the synthetic message and Enter is pressed', async () => {
    const page = stubPage({ tag: 'input', counter: 0 });
    const r = await executeTrigger(page, { triggerSelector: '#chat-input', settleMs: 0 });
    assert.strictEqual(r.verified, true, JSON.stringify(r));
    assert.strictEqual(r.action, 'fill-and-enter');
    assert.strictEqual(page.state.filled, 'Hello, synthetic user message.');
    assert.strictEqual(page.state.pressed, 'Enter');
  });

  await testAsync('trigger: page without a counter falls back to still-attached check', async () => {
    const page = stubPage({ counter: 0, hasCounter: false, attached: true });
    const r = await executeTrigger(page, { triggerSelector: '#send-button', settleMs: 0 });
    assert.strictEqual(r.verified, true, JSON.stringify(r));
    assert.strictEqual(r.triggerCount, null);
  });
}

/* ---------------- main ---------------- */

async function main() {
  const filter = process.argv[2] || 'all';
  if (filter !== 'canary' && filter !== 'all') {
    console.log(`unknown filter: ${filter} (expected canary|all)`);
    process.exit(2);
  }
  testCanaryGenerator();
  await testMockServer();
  await testTrigger();
  console.log(`\ntest:unit (canary) — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`test:unit (canary) crashed: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
