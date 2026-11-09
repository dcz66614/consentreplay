'use strict';
/**
 * P015-T007 CdpInitiatorAttributor — CDP initiator attribution.
 *
 * The gap it closes (T005 handoff): T005's `convertNetworkEvents`
 * excluded Chrome-internal background traffic by HOST RULE ONLY. A
 * request to `clients2.google.com` that was actually initiated by the
 * extension would have been silently dropped. Host matching cannot
 * tell who made a request; only the browser knows.
 *
 * This module asks the browser: it attaches to every page and
 * service-worker target exposed by Chrome's DevTools endpoint
 * (`GET /json`), opens a raw CDP WebSocket to each target (Node 24
 * built-in global WebSocket — no extra dependency), enables the
 * Network domain, and records `Network.requestWillBeSent` events,
 * which carry the `initiator` field:
 *   { type: 'script'|'parser'|'other', url?, lineNumber?, stack? }
 *   - initiator.url starting with `chrome-extension://` => the extension
 *   - initiator.url starting with `http(s)://`          => a page
 *   - no initiator record at all                        => 'unknown'
 *     (absence of a record is NOT evidence of browser origin).
 *
 * Why raw WebSocket instead of Playwright's CDP session: T005 proved
 * that `Network.enable` is NOT available on the browser-target session
 * (`'Network.enable' wasn't found`). Per-target sessions work, and
 * the extension service worker is only reachable as its own target
 * (type `service_worker` in `/json`) — Playwright exposes no CDP
 * session object for it. Raw CDP is the only path that reaches it.
 *
 * The attributor never modifies the browser: it only enables Network
 * (observe) and, for the explicit live test, evaluates a `fetch()` in
 * the service worker context via Runtime.evaluate.
 * Every WebSocket gets an 'error'/'close' handler at creation time —
 * a dropped debugger connection is recorded, never an uncaught throw
 * (same root-cause discipline as the sink, MUSE_VERIFY.md defect #2).
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpInitiatorAttributor {
  /**
   * @param {object} opts {
   *   cdpHttpUrl: string,   // e.g. 'http://127.0.0.1:9222'
   *   extensionId?: string, // if set, SW targets are matched by this id
   * }
   */
  constructor(opts = {}) {
    if (!opts.cdpHttpUrl) throw new Error('CdpInitiatorAttributor requires cdpHttpUrl');
    if (typeof WebSocket !== 'function') {
      throw new Error('CdpInitiatorAttributor requires the Node global WebSocket (Node >= 22)');
    }
    this.cdpHttpUrl = String(opts.cdpHttpUrl).replace(/\/$/, '');
    this.extensionId = opts.extensionId || null;
    this.records = []; // { requestId, url, method, at, initiator, targetType, targetUrl }
    this.sessions = new Map(); // targetId -> { ws, type, url, pending: Map }
    this.errors = []; // { at, code, message, where } — evidence, never silent
    this._msgId = 0;
    this._closed = false;
  }

  _recordError(where, err) {
    const rec = {
      at: new Date().toISOString(),
      code: (err && err.code) || 'UNKNOWN',
      message: String((err && err.message) || err),
      where,
    };
    this.errors.push(rec);
    return rec;
  }

  async _fetchJson(path) {
    const res = await fetch(`${this.cdpHttpUrl}${path}`);
    if (!res.ok) throw new Error(`CDP ${path} -> HTTP ${res.status}`);
    return res.json();
  }

  /** List page + service_worker targets from GET /json. */
  async discoverTargets() {
    const list = await this._fetchJson('/json');
    if (!Array.isArray(list)) throw new Error('CDP /json did not return a list');
    return list
      .filter((t) => t && (t.type === 'page' || t.type === 'service_worker') && t.webSocketDebuggerUrl)
      .map((t) => ({ id: t.id, type: t.type, url: t.url || '', webSocketDebuggerUrl: t.webSocketDebuggerUrl }));
  }

  _handleMessage(session, data) {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch (_) {
      return;
    }
    if (msg.id !== undefined && session.pending.has(msg.id)) {
      const { resolve, reject } = session.pending.get(msg.id);
      session.pending.delete(msg.id);
      if (msg.error) reject(new Error(`CDP error: ${JSON.stringify(msg.error)}`));
      else resolve(msg.result || {});
      return;
    }
    if (msg.method === 'Network.requestWillBeSent' && msg.params && msg.params.request) {
      const p = msg.params;
      const wallMs = typeof p.wallTime === 'number' ? Math.round(p.wallTime * 1000) : Date.now();
      this.records.push({
        requestId: p.requestId,
        url: p.request.url,
        method: p.request.method || '',
        at: new Date(wallMs).toISOString(),
        initiator: p.initiator || null,
        targetType: session.type,
        targetUrl: session.url,
      });
    }
  }

  _attachOne(target) {
    return new Promise((resolve) => {
      if (this.sessions.has(target.id) || this._closed) return resolve(false);
      let ws;
      try {
        ws = new WebSocket(target.webSocketDebuggerUrl);
      } catch (err) {
        this._recordError('cdp-websocket-create', err);
        return resolve(false);
      }
      const session = { ws, type: target.type, url: target.url, pending: new Map(), ready: false };
      this.sessions.set(target.id, session);
      const finish = (ok) => {
        session.ready = ok;
        resolve(ok);
      };
      ws.onopen = () => {
        // Enable Network first; Runtime as well so the SW target can
        // later evaluate (explicit live-test trigger only).
        this._send(session, 'Network.enable', {}).then(
          () => this._send(session, 'Runtime.enable', {}).then(
            () => finish(true),
            () => finish(true), // Runtime.enable failure is non-fatal
          ),
          () => finish(false),
        );
      };
      ws.onmessage = (ev) => this._handleMessage(session, ev.data);
      ws.onerror = (ev) => {
        this._recordError('cdp-websocket', new Error(`WebSocket error on ${target.type} ${target.url}`));
      };
      ws.onclose = () => {
        this.sessions.delete(target.id);
        for (const { reject } of session.pending.values()) {
          reject(new Error('CDP session closed'));
        }
        session.pending.clear();
      };
      // Never hang forever on a target that never answers.
      setTimeout(() => {
        if (!session.ready) finish(false);
      }, 10000).unref();
    });
  }

  _send(session, method, params) {
    return new Promise((resolve, reject) => {
      if (session.ws.readyState !== 1) return reject(new Error('CDP socket not open'));
      const id = ++this._msgId;
      const timer = setTimeout(() => {
        session.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      timer.unref();
      session.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        session.ws.send(JSON.stringify({ id, method, params: params || {} }));
      } catch (err) {
        session.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  /**
   * Attach to all page + service-worker targets, polling /json until
   * at least one target is attached or timeoutMs elapses. The SW
   * target registers late (after extension load), so polling matters.
   * After the first batch, a background poller keeps attaching to
   * targets that appear later (new tabs, late SW registration) until
   * close() is called — a target created after attach() must not stay
   * invisible.
   * @returns {Promise<number>} number of attached targets
   */
  async attach({ timeoutMs = 30000 } = {}) {
    const start = Date.now();
    let attached = 0;
    while (Date.now() - start < timeoutMs && !this._closed) {
      const n = await this._discoverAndAttach();
      attached += n;
      if (attached > 0) break;
      await sleep(1000);
    }
    // Background discovery for late-appearing targets.
    if (!this._discoveryTimer) {
      this._discoveryTimer = setInterval(() => {
        if (this._closed) return;
        this._discoverAndAttach().catch((err) => this._recordError('cdp-discover-bg', err));
      }, 2000);
      this._discoveryTimer.unref();
    }
    return attached;
  }

  async _discoverAndAttach() {
    let attached = 0;
    let targets = [];
    try {
      targets = await this.discoverTargets();
    } catch (err) {
      this._recordError('cdp-discover', err);
      return 0;
    }
    for (const t of targets) {
      if (this.sessions.has(t.id)) continue;
      // When an extensionId is given, only its SW target is relevant;
      // page targets are always attached (the mock page runs there).
      if (t.type === 'service_worker' && this.extensionId && !t.url.includes(this.extensionId)) continue;
      const ok = await this._attachOne(t);
      if (ok) attached++;
    }
    return attached;
  }

  /** Find the nearest initiator record for a request URL + time. */
  lookup(url, atIso, windowMs = 5000) {
    const t = Date.parse(atIso || '') || 0;
    let best = null;
    let bestDt = Infinity;
    for (const r of this.records) {
      if (r.url !== url) continue;
      const dt = Math.abs(Date.parse(r.at) - t);
      if (dt <= windowMs && dt < bestDt) {
        best = r;
        bestDt = dt;
      }
    }
    return best;
  }

  /** Classify a request by its CDP initiator record (or lack of one). */
  classify(url, atIso, windowMs = 5000) {
    const rec = this.lookup(url, atIso, windowMs);
    if (!rec) return { classification: 'unknown', initiator: null, record: null };
    const { classifyInitiator } = require('./network-events.cjs');
    return { classification: classifyInitiator(rec.initiator), initiator: rec.initiator, record: rec };
  }

  /** Evaluate an expression in the attached service-worker target. */
  async evaluateInServiceWorker(expression, { timeoutMs = 20000 } = {}) {
    const sw = [...this.sessions.values()].find((s) => s.type === 'service_worker' && s.ready);
    if (!sw) throw new Error('no attached service_worker CDP session');
    const result = await Promise.race([
      this._send(sw, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      sleep(timeoutMs).then(() => {
        throw new Error('Runtime.evaluate timeout');
      }),
    ]);
    return result;
  }

  attachedTargets() {
    return [...this.sessions.values()].filter((s) => s.ready).map((s) => ({ type: s.type, url: s.url }));
  }

  async close() {
    this._closed = true;
    if (this._discoveryTimer) {
      clearInterval(this._discoveryTimer);
      this._discoveryTimer = null;
    }
    for (const s of [...this.sessions.values()]) {
      try {
        s.ws.close();
      } catch (_) {}
    }
    this.sessions.clear();
  }
}

module.exports = { CdpInitiatorAttributor };
