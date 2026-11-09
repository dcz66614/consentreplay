'use strict';
/**
 * P015-T008 MockAIPageServer — product version of the S0 mock AI page.
 *
 * What it replaces: the S0 harness served `/mock-ai.html` from the
 * frozen `s0/server.cjs` control server (:8901), with the run canary
 * embedded. That server is frozen evidence and must not be modified;
 * this module is the product server the runner will use instead
 * (integration point documented in README.md; the T005 runner still
 * reuses the S0 route until a later task wires this one in — this task
 * does not modify the runner).
 *
 * Contract (frozen, T002):
 *  - PROJECT_BOOK §9.4 / §11: one local synthetic AI chat DOM, one
 *    unique canary per run, no login to any real AI service.
 *  - THREAT_MODEL.md T-08: mockPagePath must be a local address
 *    (schema regex); this server binds 127.0.0.1 ONLY and refuses any
 *    non-loopback host in the constructor.
 *  - ADR-001 D-3: one local mock page + one canary group + one local
 *    sink; canary used once and discarded.
 *
 * Behaviour:
 *  - GET  /mock-ai.html — the synthetic chat page (template
 *    mock-ai-page.html) with the current canary injected. Served with
 *    `Cache-Control: no-store` so a rotated canary can never be served
 *    stale from cache.
 *  - GET  /health — `{"ok":true}` liveness probe.
 *  - Any other path — 404 `not found`.
 *  - Every request is appended to `requestLog` ({ at, method, path })
 *    — the evidence the runner uses to prove the mock page actually
 *    loaded (local GET /mock-ai.html >= 1).
 *  - `setCanary(canary)` validates against the frozen schema pattern
 *    and rotates the served canary; the previously served canary is
 *    never served again by this instance.
 *  - The rendered page contains NO external resources (unit-tested).
 *
 * No external network, no disk writes (template is read once at
 * construction), no model calls. Node built-ins only.
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { validateCanary } = require('./canary-generator.cjs');

const TEMPLATE_PATH = path.join(__dirname, 'mock-ai-page.html');
const CANARY_PLACEHOLDER = '{{CANARY}}';

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class MockAIPageServer {
  /**
   * @param {object} [opts]
   * @param {string} [opts.host='127.0.0.1'] — loopback only; anything
   *   else throws (T-08: the mock page must be a local address).
   * @param {number} [opts.port=0] — 0 = ephemeral port (recommended:
   *   parallel-safe, no fixed-port collisions with the T005 runner).
   * @param {string} [opts.canary=''] — initial canary ('' = page served
   *   with an empty canary slot until setCanary is called).
   */
  constructor(opts) {
    const o = opts || {};
    this.host = o.host || '127.0.0.1';
    if (this.host !== '127.0.0.1' && this.host !== 'localhost' && this.host !== '::1') {
      throw new Error(
        `MockAIPageServer refuses non-loopback host ${JSON.stringify(this.host)} ` +
          `(mock page must be a local address, THREAT_MODEL.md T-08)`
      );
    }
    this.port = o.port === undefined || o.port === null ? 0 : o.port;
    this.template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
    if (!this.template.includes(CANARY_PLACEHOLDER)) {
      throw new Error(`mock page template ${TEMPLATE_PATH} is missing the ${CANARY_PLACEHOLDER} placeholder`);
    }
    this.canary = '';
    if (o.canary !== undefined && o.canary !== null && o.canary !== '') {
      this.setCanary(o.canary);
    }
    this.requestLog = [];
    this.server = null;
    this.addressInfo = null;
  }

  /** Rotate the served canary (validated; the old value is never served again). */
  setCanary(canary) {
    validateCanary(canary, 'canary');
    this.canary = canary;
    return this.canary;
  }

  // F-19 (T013): bracket IPv6 addresses. `http://::1:8901/...` is not a
  // valid URL (the colons are ambiguous); it must be `http://[::1]:8901/...`.
  _hostForUrl() {
    const a = this.addressInfo.address;
    return a.includes(':') ? `[${a}]` : a;
  }

  get url() {
    if (!this.addressInfo) return null;
    return `http://${this._hostForUrl()}:${this.addressInfo.port}/mock-ai.html`;
  }

  get healthUrl() {
    if (!this.addressInfo) return null;
    return `http://${this._hostForUrl()}:${this.addressInfo.port}/health`;
  }

  renderPage() {
    const safe = escapeHtml(this.canary);
    return this.template.split(CANARY_PLACEHOLDER).join(safe);
  }

  listen() {
    if (this.server) return Promise.resolve(this.addressInfo);
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        let pathname = '/';
        try {
          pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
        } catch (_) {
          pathname = '/';
        }
        this.requestLog.push({ at: new Date().toISOString(), method: req.method, path: pathname });
        if (req.method === 'GET' && pathname === '/mock-ai.html') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(this.renderPage());
        } else if (req.method === 'GET' && pathname === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('not found');
        }
      });
      server.on('error', reject);
      server.listen(this.port, this.host, () => {
        this.server = server;
        this.addressInfo = server.address();
        resolve(this.addressInfo);
      });
    });
  }

  close() {
    if (!this.server) return Promise.resolve();
    const server = this.server;
    this.server = null;
    this.addressInfo = null;
    return new Promise((resolve) => {
      try {
        server.close(() => resolve());
      } catch (_) {
        resolve();
      }
    });
  }
}

module.exports = { MockAIPageServer, escapeHtml, CANARY_PLACEHOLDER };
