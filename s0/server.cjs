#!/usr/bin/env node
/**
 * P015-T001 local servers (S0 harness only).
 *
 * Port 8901 (127.0.0.1) — control/update/event/mock server:
 *   GET  /update.xml        phase-aware Chrome update feed (install -> V1, update -> V2)
 *   GET  /v1.crx /v2.crx    fixture packages
 *   GET  /mock-ai.html      synthetic AI chat page embedding the run canary
 *   GET  /wake.html         minimal page that messages the extension (wakes its SW)
 *   POST /event             extension observer event sink (JSON)
 *   GET  /events            dump the event log
 *   POST /control/phase     {"phase":"install"|"update"}
 *   GET  /control/phase     current phase
 *   GET  /health
 *
 * Port 8902 (127.0.0.1) — egress sink proxy:
 *   Receives absolute-form HTTP requests from Chromium (configured via
 *   --proxy-server). Logs every request, answers 200 with an empty body and
 *   NEVER opens an upstream connection. CONNECT requests are logged and
 *   answered 403 without tunnelling. upstreamAttempts is always 0 by code:
 *   this module contains no upstream connect/fetch code at all.
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

function createServers(opts) {
  const { fixtureDir, evidenceDir, onLog } = opts;
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'fixture.json'), 'utf8'));
  const extId = fixture.extensionId;

  const events = []; // extension observer events (POST /event)
  const serverLog = []; // every request to :8901
  const egressLog = []; // every request to the :8902 sink proxy
  let phase = 'install';
  let canary = '';
  let upstreamAttempts = 0; // stays 0: no upstream code exists in this module

  const logLine = (arr, obj) => {
    const rec = { at: new Date().toISOString(), ...obj };
    arr.push(rec);
    if (onLog) onLog(rec);
    return rec;
  };
  const logServerLine = (rec) => {
    fs.appendFileSync(path.join(evidenceDir, 's0-server.log'), JSON.stringify(rec) + '\n');
  };

  const updateXml = () => {
    const pkg = phase === 'install' ? fixture.packages.v1 : fixture.packages.v2;
    return (
      `<?xml version='1.0' encoding='UTF-8'?>\n` +
      `<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>\n` +
      `<app appid='${extId}'><updatecheck codebase='http://127.0.0.1:8901/${pkg.crx}' version='${pkg.version}'/></app>\n` +
      `</gupdate>\n`
    );
  };

  const mockPage = () =>
    `<!doctype html><html><head><meta charset="utf-8"><title>Mock AI Chat (synthetic)</title></head>` +
    `<body><h1>Synthetic AI chat — mock page, no real account</h1>` +
    `<div id="chat"><p class="msg user">Hello, synthetic user message.</p>` +
    `<p class="msg ai">Synthetic assistant reply. No real AI service involved.</p></div>` +
    `<div id="canary">${canary}</div>` +
    `</body></html>\n`;

  const wakePage = () =>
    `<!doctype html><html><head><meta charset="utf-8"><title>wake</title></head><body>` +
    `<script>try { chrome.runtime.sendMessage('${extId}', { type: 'wake' }, () => {}); } catch (e) {}</script>` +
    `</body></html>\n`;

  const control = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1:8901');
    logServerLine(logLine(serverLog, { server: 'control', method: req.method, path: u.pathname, query: u.search }));
    if (req.method === 'GET' && u.pathname === '/update.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(updateXml());
    } else if (req.method === 'GET' && (u.pathname === '/v1.crx' || u.pathname === '/v2.crx')) {
      const file = path.join(fixtureDir, u.pathname.slice(1));
      res.writeHead(200, { 'Content-Type': 'application/x-chrome-extension' });
      fs.createReadStream(file).pipe(res);
    } else if (req.method === 'GET' && u.pathname === '/mock-ai.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(mockPage());
    } else if (req.method === 'GET' && u.pathname === '/wake.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(wakePage());
    } else if (req.method === 'POST' && u.pathname === '/event') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const ev = JSON.parse(body);
          events.push({ at: new Date().toISOString(), ...ev });
          fs.appendFileSync(path.join(evidenceDir, 's0-events.log'), JSON.stringify(events[events.length - 1]) + '\n');
        } catch (e) {
          events.push({ at: new Date().toISOString(), kind: 'bad-event', raw: body.slice(0, 500) });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    } else if (req.method === 'GET' && u.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(events));
    } else if (req.method === 'POST' && u.pathname === '/control/phase') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const j = JSON.parse(body);
          if (j.phase === 'install' || j.phase === 'update') phase = j.phase;
        } catch (e) {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ phase }));
      });
    } else if (req.method === 'GET' && u.pathname === '/control/phase') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ phase }));
    } else if (req.method === 'GET' && u.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    } else {
      res.writeHead(404);
      res.end('not found');
    }
  });

  // Egress sink proxy: log everything, forward nothing.
  const proxy = http.createServer((req, res) => {
    // Absolute-form request line (proxy mode) or origin-form (should not happen).
    const url = req.url || '';
    const host = req.headers.host || '';
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const rec = logLine(egressLog, {
        server: 'sink-proxy',
        method: req.method,
        url,
        host,
        bodyBytes: Buffer.byteLength(body),
        bodySha256: body ? require('crypto').createHash('sha256').update(body).digest('hex') : null,
        containsCanaryRaw: canary ? url.includes(canary) || body.includes(canary) : false,
        containsCanaryUrlEncoded: canary ? url.includes(encodeURIComponent(canary)) || body.includes(encodeURIComponent(canary)) : false,
        containsCanaryBase64: canary
          ? url.includes(Buffer.from(canary).toString('base64')) || body.includes(Buffer.from(canary).toString('base64'))
          : false,
      });
      fs.appendFileSync(path.join(evidenceDir, 's0-egress.log'), JSON.stringify(rec) + '\n');
      // Deliberately no upstream connection: answer locally and stop.
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
    });
  });
  proxy.on('connect', (req, cltSocket) => {
    const rec = logLine(egressLog, {
      server: 'sink-proxy',
      method: 'CONNECT',
      url: req.url,
      host: req.headers.host || '',
      bodyBytes: 0,
      bodySha256: null,
      containsCanaryRaw: false,
      containsCanaryUrlEncoded: false,
      containsCanaryBase64: false,
      note: 'CONNECT rejected, no tunnel opened',
    });
    fs.appendFileSync(path.join(evidenceDir, 's0-egress.log'), JSON.stringify(rec) + '\n');
    cltSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    cltSocket.end();
  });

  function listen() {
    return new Promise((resolve, reject) => {
      control.listen(8901, '127.0.0.1', () => {
        proxy.listen(8902, '127.0.0.1', () => resolve());
      });
      control.on('error', reject);
      proxy.on('error', reject);
    });
  }

  function close() {
    return Promise.all([
      new Promise((r) => control.close(() => r())),
      new Promise((r) => proxy.close(() => r())),
    ]);
  }

  return {
    extId,
    fixture,
    events,
    serverLog,
    egressLog,
    get phase() {
      return phase;
    },
    setPhase(p) {
      if (p === 'install' || p === 'update') phase = p;
    },
    setCanary(c) {
      canary = c;
    },
    get canary() {
      return canary;
    },
    get upstreamAttempts() {
      return upstreamAttempts;
    },
    listen,
    close,
  };
}

module.exports = { createServers };
