'use strict';
/**
 * P015-T007 EgressProxyAndSink — the product egress sink proxy.
 *
 * What it is: an HTTP proxy on 127.0.0.1 that receives every egress
 * attempt from the Chromium under test (configured via
 * `--proxy-server`), logs the request, answers it locally, and NEVER
 * opens an upstream connection. It is the only egress path inside the
 * loopback-only network namespace (THREAT_MODEL.md §5).
 *
 * Behaviour (frozen by S0, productised here — same observable contract
 * as s0/server.cjs, which is frozen evidence and is NOT modified):
 *   - Absolute-form HTTP requests: logged (method, url, host, headers,
 *     body bytes + SHA-256, canary flags in four encodings), answered
 *     `200` with an empty body.
 *   - CONNECT (HTTPS tunnel attempts): logged (host:port, no payload),
 *     answered `HTTP/1.1 403 Forbidden`, socket closed, NO tunnel opened.
 *   - `upstreamAttempts` is always 0 BY CONSTRUCTION: this module
 *     contains no upstream connect/request/fetch code at all. The test
 *     suite enforces this with a source scan (see
 *     05_tests/network/test-network.cjs).
 *
 * Root-cause fix for MUSE_VERIFY.md defect #2 (T005 handoff): the
 * frozen s0 sink hands the raw CONNECT socket (`cltSocket`) to its
 * handler with NO 'error' listener, so a Chrome SIGTERM mid-CONNECT
 * raises an uncaught ECONNRESET that kills the whole process. T005
 * could only add a process-level guard because s0/ is frozen. THIS
 * module fixes it at the root: EVERY socket this sink touches
 * (request socket, response socket, CONNECT client socket, server
 * sockets) gets an 'error' listener at creation time. A reset is
 * recorded in `socketErrors` (evidence, never silent) and the sink
 * keeps serving. The fix cannot manufacture a PASS: verdicts are
 * evidence-based, so a reset that actually lost evidence fails its
 * own check downstream.
 *
 * Record shape: deliberately compatible with T005's
 * `convertNetworkEvents` input (same field names as s0/server.cjs
 * egress records) plus `containsCanaryJsonEscaped`. T007's own
 * converter (network-events.cjs) reads all four flags.
 *
 * Binding: 127.0.0.1 only, never 0.0.0.0. Ports are explicit; pass 0
 * for an ephemeral port (tests do this).
 */
const http = require('http');
const { canaryForms, detectCanary, bodySha256 } = require('./canary.cjs');

// F-03 (T013): a request body is capped at 16 MiB (same per-file cap as
// the importer). An unbounded body is a memory-exhaustion vector: a
// hostile extension could POST gigabytes through the sink and OOM the
// harness. Past the cap the body is truncated and the record says so
// (bodyTruncated=true, bodyLimitBytes); the canary check runs on the
// kept prefix only, and the truncation is evidence, never silent.
// The S0 sink is frozen and has no cap — it is off the live path after
// T013 (the product sink is Chrome's real proxy).
const BODY_LIMIT_BYTES = 16 * 1024 * 1024;

const SOCKET_ERROR_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN', 'EPIPE']);

class EgressProxyAndSink {
  /**
   * @param {object} opts {
   *   canary?: string,            // run canary (setCanary can change it)
   *   host?: string,              // default '127.0.0.1' — never 0.0.0.0
   *   port?: number,              // default 8902; 0 = ephemeral
   *   onLog?: (rec) => void,      // called for every recorded request
   *   evidenceDir?: string,       // optional: append JSONL to <dir>/sink-egress.log
   * }
   */
  constructor(opts = {}) {
    this.host = opts.host || '127.0.0.1';
    if (this.host !== '127.0.0.1' && this.host !== 'localhost' && this.host !== '::1') {
      throw new Error(`EgressProxyAndSink must bind loopback only, got host=${this.host}`);
    }
    this.port = opts.port === undefined ? 8902 : opts.port;
    this.canary = opts.canary || '';
    this.onLog = typeof opts.onLog === 'function' ? opts.onLog : null;
    this.evidenceDir = opts.evidenceDir || null;
    this.egressLog = []; // raw sink records (same shape as s0 egressLog)
    this.socketErrors = []; // { at, code, message, where } — evidence, never silent
    this.upstreamAttempts = 0; // stays 0: no upstream code exists in this module
    this.server = null;
    this._sockets = new Set();
    this._guardedSockets = new WeakSet();
    this._requestSeq = 0;
  }

  setCanary(c) {
    this.canary = c || '';
  }

  /** Record a socket error (root-cause fix: sockets never throw uncaught). */
  _recordSocketError(where, err) {
    const rec = {
      at: new Date().toISOString(),
      code: (err && err.code) || 'UNKNOWN',
      message: String((err && err.message) || err),
      where,
    };
    this.socketErrors.push(rec);
    // Socket teardown races are expected (Chrome killed mid-request);
    // they are evidence, not a crash. Anything else is still surfaced
    // on stderr so a real bug cannot hide.
    if (!SOCKET_ERROR_CODES.has(rec.code)) {
      console.error(`[sink-socket-error] ${where}: ${rec.code} ${rec.message}`);
    }
    return rec;
  }

  /** Attach the error listener that the frozen s0 sink was missing. */
  _guardSocket(socket, where) {
    if (!socket || typeof socket.on !== 'function') return socket;
    // A keep-alive socket serves many requests; guard it exactly once
    // or the listener count grows without bound (MaxListeners warning).
    if (this._guardedSockets.has(socket)) return socket;
    this._guardedSockets.add(socket);
    socket.on('error', (err) => this._recordSocketError(where, err));
    return socket;
  }

  _log(rec) {
    const full = { at: new Date().toISOString(), ...rec };
    this.egressLog.push(full);
    if (this.onLog) {
      try {
        this.onLog(full);
      } catch (_) {}
    }
    if (this.evidenceDir) {
      try {
        require('fs').appendFileSync(
          require('path').join(this.evidenceDir, 'sink-egress.log'),
          JSON.stringify(full) + '\n',
        );
      } catch (_) {}
    }
    return full;
  }

  _canaryFlags(url, headersText, bodyText) {
    const hay = `${url}\n${headersText}\n${bodyText || ''}`;
    const forms = canaryForms(this.canary);
    if (!forms) {
      return { containsCanaryRaw: false, containsCanaryUrlEncoded: false, containsCanaryBase64: false, containsCanaryBase64Url: false, containsCanaryJsonEscaped: false, canaryEncoding: 'none' };
    }
    const encoding = detectCanary(hay, this.canary);
    return {
      containsCanaryRaw: encoding === 'raw',
      containsCanaryUrlEncoded: encoding === 'url',
      containsCanaryBase64: encoding === 'base64',
      containsCanaryBase64Url: encoding === 'base64url',
      containsCanaryJsonEscaped: encoding === 'json-escaped',
      canaryEncoding: encoding,
    };
  }

  _handleHttp(req, res) {
    // Root-cause fix: guard both ends before any I/O can raise.
    this._guardSocket(req.socket, 'http-request-socket');
    this._guardSocket(res.socket, 'http-response-socket');
    this._sockets.add(req.socket);
    req.socket.on('close', () => this._sockets.delete(req.socket));

    const url = req.url || '';
    const host = req.headers.host || '';
    const chunks = [];
    let bodyBytesSeen = 0;
    let bodyTruncated = false;
    req.on('data', (c) => {
      // F-03: stop accumulating past the cap (keep the first 16 MiB).
      // The request is still answered locally; only the record is cut.
      if (bodyTruncated) return;
      const remaining = BODY_LIMIT_BYTES - bodyBytesSeen;
      if (c.length > remaining) {
        chunks.push(c.subarray(0, remaining));
        bodyBytesSeen += remaining;
        bodyTruncated = true;
      } else {
        chunks.push(c);
        bodyBytesSeen += c.length;
      }
    });
    req.on('error', (err) => this._recordSocketError('http-request-stream', err));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const headersText = Object.entries(req.headers || {})
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\n');
      const flags = this._canaryFlags(url, headersText, body.toString('utf8'));
      this._log({
        server: 'sink-proxy',
        requestId: ++this._requestSeq,
        method: req.method,
        url,
        host,
        bodyBytes: body.length,
        bodySha256: bodySha256(body),
        bodyTruncated,
        bodyLimitBytes: BODY_LIMIT_BYTES,
        ...flags,
      });
      // Deliberately no upstream connection: answer locally and stop.
      try {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('');
      } catch (err) {
        this._recordSocketError('http-response-write', err);
      }
    });
  }

  _handleConnect(req, cltSocket, head) {
    // ROOT-CAUSE FIX (MUSE_VERIFY.md defect #2): the frozen s0 sink
    // called cltSocket.write/end with no 'error' listener, so a reset
    // while Chrome was being killed mid-CONNECT killed the process.
    // The listener is attached BEFORE any write.
    this._guardSocket(cltSocket, 'connect-client-socket');
    this._sockets.add(cltSocket);
    cltSocket.on('close', () => this._sockets.delete(cltSocket));
    const url = req.url || '';
    this._log({
      server: 'sink-proxy',
      requestId: ++this._requestSeq,
      method: 'CONNECT',
      url,
      host: req.headers.host || '',
      bodyBytes: 0,
      bodySha256: null,
      containsCanaryRaw: false,
      containsCanaryUrlEncoded: false,
      containsCanaryBase64: false,
      containsCanaryBase64Url: false,
      containsCanaryJsonEscaped: false,
      canaryEncoding: 'none',
      note: 'CONNECT rejected, no tunnel opened',
    });
    try {
      cltSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    } catch (err) {
      this._recordSocketError('connect-write', err);
    }
    try {
      cltSocket.end();
    } catch (err) {
      this._recordSocketError('connect-end', err);
    }
  }

  /** Start listening. Resolves with the actual { host, port }. */
  listen() {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this._handleHttp(req, res));
      server.on('connect', (req, cltSocket, head) => this._handleConnect(req, cltSocket, head));
      // Server-level errors must not become uncaught exceptions either.
      server.on('error', (err) => this._recordSocketError('sink-server', err));
      server.on('connection', (socket) => {
        this._guardSocket(socket, 'sink-connection');
        this._sockets.add(socket);
        socket.on('close', () => this._sockets.delete(socket));
      });
      server.listen(this.port, this.host, () => {
        this.server = server;
        const addr = server.address();
        resolve({ host: addr.address, port: addr.port });
      });
      server.on('error', reject);
    });
  }

  /** Stop listening and destroy tracked sockets. */
  async close() {
    for (const s of [...this._sockets]) {
      try {
        s.destroy();
      } catch (_) {}
    }
    this._sockets.clear();
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise((resolve) => {
      try {
        server.close(() => resolve());
      } catch (_) {
        resolve();
      }
      setTimeout(resolve, 2000).unref();
    });
  }

  getStats() {
    return {
      host: this.host,
      port: this.server ? this.server.address().port : this.port,
      requests: this.egressLog.length,
      connectRequests: this.egressLog.filter((r) => r.method === 'CONNECT').length,
      upstreamAttempts: this.upstreamAttempts,
      socketErrors: this.socketErrors.length,
    };
  }
}

module.exports = { EgressProxyAndSink, SOCKET_ERROR_CODES, BODY_LIMIT_BYTES };
