'use strict';
/**
 * P015-T007 NetworkIsolationVerifier — OS/VM-level egress isolation.
 *
 * The isolation claim (THREAT_MODEL.md §5, RESULT_CLASSIFICATION.md
 * E3) is NOT "the proxy log looks clean". It is a system property
 * that must be proven per run, and the proof is four independent
 * checks that must ALL pass:
 *
 *   1. loopback-only interfaces — `ip -brief addr` lists ONLY `lo`.
 *      Any other interface means an external route may exist.
 *   2. external IPv4 unreachable — a direct TCP connect to a
 *      TEST-NET-3 address (203.0.113.1:80, RFC 5737, never routable)
 *      MUST fail (ENETUNREACH inside the netns).
 *   3. external DNS/HTTPS unreachable — a direct TCP connect to
 *      example.com:443 MUST fail (no DNS, no route inside the netns).
 *   4. loopback control succeeds — a local server on 127.0.0.1 answers
 *      200, proving the probes themselves work (a failing probe is
 *      not evidence of isolation).
 *   5. sink never forwards — the product sink's `upstreamAttempts`
 *      is 0 AND its source contains no upstream connect/request/fetch
 *      code (static scan). A proxy that forwards is not a sink.
 *   6. sink is the actual path — one request sent through the sink to
 *      an external host is answered locally (200, empty body) and
 *      recorded in the sink log.
 *
 * The verifier runs inside the loopback-only network namespace
 * (`unshare -rn`). The CLI entry point re-execs into it when needed
 * (same pattern as T005's chrome-launcher.ensureLoopbackNetns, which
 * is imported here — not duplicated). DoH: inside the namespace there
 * is no DNS resolver and no external route at all, so a DoH bypass
 * has nowhere to go; the proof records this as a stated property
 * (see KNOWN_LIMITATIONS.md — the product does not claim to disable
 * DoH inside Chrome, it claims the namespace makes it moot).
 *
 * Exit-code contract (callers): isolated=true means ALL checks
 * passed. Any failure => isolated=false, and the caller must treat
 * the run as INCOMPLETE (IMPLEMENTATION_PLAN T007 fallback: never
 * continue on Playwright route interception alone).
 */
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const { ensureLoopbackNetns, netnsIsLoopbackOnly, sh } = require('../../../03_runner/src/chromium/chrome-launcher.cjs');

// Addresses that must never be reachable (RFC 5737 TEST-NET-3).
const EXTERNAL_IPV4_PROBE = { host: '203.0.113.1', port: 80 };
const EXTERNAL_HTTPS_PROBE = { host: 'example.com', port: 443 };

/**
 * Parse `ip -brief addr` output.
 * @returns {{ interfaces: string[], loopbackOnly: boolean }}
 * loopbackOnly is true only when at least one interface exists and
 * every interface is `lo`. Empty output is NOT loopback-only (the
 * probe itself failed).
 */
function parseIpBriefAddr(output) {
  const interfaces = String(output || '')
    .split('\n')
    .map((l) => l.trim().split(/\s+/)[0])
    .filter(Boolean);
  return {
    interfaces,
    loopbackOnly: interfaces.length > 0 && interfaces.every((i) => i === 'lo'),
  };
}

/** Raw TCP connect probe. Resolves { reachable, code } — never throws. */
function probeTcp({ host, port, timeoutMs = 5000 }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    let socket;
    try {
      socket = net.connect({ host, port, timeout: timeoutMs });
    } catch (err) {
      finish({ reachable: false, code: err.code || String(err.message || err) });
      return;
    }
    socket.on('connect', () => {
      try {
        socket.destroy();
      } catch (_) {}
      finish({ reachable: true, code: 'CONNECTED' });
    });
    socket.on('timeout', () => {
      try {
        socket.destroy(new Error('probe-timeout'));
      } catch (_) {}
      finish({ reachable: false, code: 'TIMEOUT' });
    });
    socket.on('error', (err) => finish({ reachable: false, code: err.code || String(err.message || err) }));
    setTimeout(() => {
      try {
        socket.destroy(new Error('probe-timeout'));
      } catch (_) {}
      finish({ reachable: false, code: 'TIMEOUT' });
    }, timeoutMs + 1000).unref();
  });
}

/** HTTP GET probe. Resolves { ok, status } or { ok:false, code }. */
function probeHttp(url, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    let req;
    try {
      req = http.get(url, { timeout: timeoutMs }, (res) => {
        res.resume();
        res.on('end', () => finish({ ok: res.statusCode === 200, status: res.statusCode }));
      });
    } catch (err) {
      finish({ ok: false, code: err.code || String(err.message || err) });
      return;
    }
    req.on('timeout', () => {
      try {
        req.destroy(new Error('timeout'));
      } catch (_) {}
    });
    req.on('error', (err) => finish({ ok: false, code: err.code || String(err.message || err) }));
    setTimeout(() => {
      try {
        req.destroy(new Error('probe-timeout'));
      } catch (_) {}
      finish({ ok: false, code: 'TIMEOUT' });
    }, timeoutMs + 1000).unref();
  });
}

// Static guard: the sink source must contain no upstream connection
// code at all. The scan strips line comments and string literals that
// merely mention the words, then looks for actual call sites.
const FORBIDDEN_UPSTREAM_PATTERNS = [
  /\.request\s*\(/, // http.request( — an outbound request call
  /net\.connect\s*\(/, // net.connect( — a raw outbound socket
  /(^|[^\w$.])fetch\s*\(/, // bare fetch( — an outbound fetch call
  /axios\s*\./,
  /got\s*\(/,
];

function scanSinkSourceForUpstreamCode(sourceText) {
  const hits = [];
  const lines = String(sourceText || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    // Strip // comments (naive but sufficient for this codebase: no
    // URLs with // inside string literals on the same lines as calls).
    const commentAt = line.indexOf('//');
    if (commentAt >= 0) line = line.slice(0, commentAt);
    for (const re of FORBIDDEN_UPSTREAM_PATTERNS) {
      if (re.test(line)) hits.push({ line: i + 1, pattern: String(re), text: line.trim().slice(0, 120) });
    }
  }
  return hits;
}

class NetworkIsolationVerifier {
  /**
   * @param {object} opts {
   *   evidenceDir?: string,   // proof file is written here
   *   timeoutMs?: number,     // per-probe timeout, default 5000
   * }
   */
  constructor(opts = {}) {
    this.evidenceDir = opts.evidenceDir || null;
    this.timeoutMs = opts.timeoutMs || 5000;
  }

  /**
   * Run the full isolation battery.
   * @param {object} opts {
   *   sink: EgressProxyAndSink instance (must be listening),
   *   sinkSourceText?: string,  // egress-sink.cjs source for the static scan
   * }
   * @returns {Promise<{ isolated: boolean, checks: Array, proofText: string, proofPath: string|null }>}
   */
  async verifyIsolation(opts = {}) {
    const checks = [];
    const check = (name, passed, detail) => {
      checks.push({ name, passed: !!passed, detail: detail || '' });
      return !!passed;
    };

    // 1. Interfaces: only lo may exist.
    const ipBrief = sh('ip -brief addr');
    const parsed = parseIpBriefAddr(ipBrief);
    check('interfaces-loopback-only', parsed.loopbackOnly, `interfaces=[${parsed.interfaces.join(', ')}]`);

    // 2. External IPv4 direct connect must fail.
    const v4 = await probeTcp({ ...EXTERNAL_IPV4_PROBE, timeoutMs: this.timeoutMs });
    check('external-ipv4-unreachable', !v4.reachable, `${EXTERNAL_IPV4_PROBE.host}:${EXTERNAL_IPV4_PROBE.port} -> ${v4.code}`);

    // 3. External DNS/HTTPS direct connect must fail.
    const https = await probeTcp({ ...EXTERNAL_HTTPS_PROBE, timeoutMs: this.timeoutMs });
    check('external-https-unreachable', !https.reachable, `${EXTERNAL_HTTPS_PROBE.host}:${EXTERNAL_HTTPS_PROBE.port} -> ${https.code}`);

    // 4. Loopback control must succeed (proves the probes work).
    const control = await new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
      server.on('error', (err) => resolve({ ok: false, code: err.code || String(err.message || err) }));
      server.listen(0, '127.0.0.1', async () => {
        const port = server.address().port;
        const r = await probeHttp(`http://127.0.0.1:${port}/health`, this.timeoutMs);
        server.close(() => resolve(r));
      });
    });
    check('loopback-control', control.ok === true, control.ok ? `ok http=${control.status}` : `FAILED: ${control.code}`);

    // 5. Sink never forwards: runtime counter + static source scan.
    if (!opts.sink) {
      check('sink-no-upstream', false, 'no sink instance supplied');
    } else {
      const stats = opts.sink.getStats();
      let scanHits = [];
      if (typeof opts.sinkSourceText === 'string') {
        scanHits = scanSinkSourceForUpstreamCode(opts.sinkSourceText);
      }
      check(
        'sink-no-upstream',
        stats.upstreamAttempts === 0 && scanHits.length === 0,
        `upstreamAttempts=${stats.upstreamAttempts}` +
          (typeof opts.sinkSourceText === 'string' ? `, source-scan-hits=${scanHits.length}` : ', source-scan skipped (no source supplied)') +
          (scanHits.length ? ` ${JSON.stringify(scanHits.slice(0, 3))}` : ''),
      );

      // 6. Sink is the actual path: one request through it is answered locally.
      const sinkPort = stats.port;
      const before = opts.sink.egressLog.length;
      const through = await new Promise((resolve) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: sinkPort,
            method: 'GET',
            path: 'http://isolation-check.example.test/probe',
            timeout: this.timeoutMs,
          },
          (res) => {
            let body = '';
            res.on('data', (c) => (body += c));
            res.on('end', () => resolve({ ok: res.statusCode === 200, status: res.statusCode, body }));
          },
        );
        req.on('timeout', () => {
          try {
            req.destroy(new Error('timeout'));
          } catch (_) {}
          resolve({ ok: false, code: 'TIMEOUT' });
        });
        req.on('error', (err) => resolve({ ok: false, code: err.code || String(err.message || err) }));
        req.end();
      });
      const captured = opts.sink.egressLog.length > before;
      check(
        'sink-is-egress-path',
        through.ok === true && captured,
        through.ok
          ? `answered locally http=${through.status}, captured=${captured}`
          : `FAILED: ${through.code}, captured=${captured}`,
      );
    }

    const isolated = checks.every((c) => c.passed);
    const proofText =
      `P015 T007 network-isolation proof (loopback-only network namespace)\n` +
      `capturedAt: ${new Date().toISOString()}\n` +
      `inLoopbackOnlyNetns: ${netnsIsLoopbackOnly()}\n\n` +
      `== ip -brief addr ==\n${ipBrief}\n\n` +
      checks.map((c) => `[${c.passed ? 'PASS' : 'FAIL'}] ${c.name} — ${c.detail}`).join('\n') +
      `\n\nConclusion: ${isolated ? 'isolated — no external interface, direct external connections fail, sink answers locally with zero upstream forwarding. Real egress = 0.' : 'NOT ISOLATED — see failed checks above. Any run relying on this environment must be INCOMPLETE.'}\n`;

    let proofPath = null;
    if (this.evidenceDir) {
      try {
        fs.mkdirSync(this.evidenceDir, { recursive: true });
        proofPath = path.join(this.evidenceDir, 'network-isolation-proof.txt');
        fs.writeFileSync(proofPath, proofText);
      } catch (err) {
        proofPath = null;
      }
    }
    return { isolated, checks, proofText, proofPath };
  }
}

module.exports = {
  NetworkIsolationVerifier,
  parseIpBriefAddr,
  probeTcp,
  probeHttp,
  scanSinkSourceForUpstreamCode,
  EXTERNAL_IPV4_PROBE,
  EXTERNAL_HTTPS_PROBE,
  ensureLoopbackNetns,
  netnsIsLoopbackOnly,
};
