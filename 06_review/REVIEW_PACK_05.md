# REVIEW_PACK_05 — proxy / egress isolation

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：8。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- T007 产品模块本身实现干净：sink 无上游代码（源码扫描强制）、CONNECT 403 拒绝、socket 全加 guard、CDP 归因的 unknown 语义正确（无记录 ≠ 浏览器来源）、隔离验证器 fail-closed。
- 问题在接线而不在模块：上述模块没有 live 调用方（F-02）。live 路径用的是 S0 冻结 sink + runner 自带的 host-rule 转换器。
- 发现 F-03（P2：sink 无 body 大小上限）、F-04（P2：base64 仅匹配独立编码，base64url 未覆盖）。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `02_orchestrator/src/network/egress-sink.cjs` | `4300720b2da62a6001e7b4aca409fc7f7b163e752d20a2e7e552feffa10ab76e` | 274 | 10351 | full | finding（F-03） |
| `02_orchestrator/src/network/network-events.cjs` | `038f9bd89590915726d87431724a73ff25c378a8f12b445c3db0ce86cb9aae88` | 265 | 10304 | full | clean（模块本身干净；未接入 live 路径见 F-02） |
| `02_orchestrator/src/network/cdp-attributor.cjs` | `c5531de2e850388b19146ffcee1fa84f9c4863e589402849d46531d21d6b4bf6` | 296 | 10894 | full | clean（模块本身干净；未接入 live 路径见 F-02） |
| `02_orchestrator/src/network/isolation-verifier.cjs` | `21dc5875af4824e618577318faece9e39fc10131a223858124fbf78a6129faf1` | 314 | 12157 | skim | clean（仅读头部与关键段；以 test:network 运行证据为准） |
| `02_orchestrator/src/network/canary.cjs` | `3bb523f8b1b97c64f329224eb8a7a996b1727fd506e9bb9a87e932f81c1c9834` | 62 | 2459 | full | finding（F-04） |
| `02_orchestrator/src/network/README.md` | `ea31fa403c75eae57933a576fe6e810e42b90ee286f8e592cf5e64963f4c5a75` | 38 | 4566 | not-read | not-read（未读：文档，非核心路径） |
| `05_tests/network/test-network.cjs` | `4ff97ea3f7202b85b9f0e7c0a8b996096f87a2d5aa971e6ac4f05205a9cd066e` | 724 | 32607 | skim | clean（仅读头部与覆盖说明；以 test:network 运行证据为准） |
| `05_tests/network/verify-network-isolation.cjs` | `806f47a6480d676980680383dd3c4839549e5c7b5a2c8c1122537195a3f93f91` | 80 | 3102 | not-read | not-read（未读全文：以 verify:network-isolation 运行证据为准） |

## 02_orchestrator/src/network/egress-sink.cjs

- SHA-256：`4300720b2da62a6001e7b4aca409fc7f7b163e752d20a2e7e552feffa10ab76e`
- 用途：产品 egress sink：HTTP 本地应答 + CONNECT 403 拒绝，无上游
- 对应需求：THREAT_MODEL T-01/T-02 / T007
- 相关测试/证据：test:network
- 阅读状态：full；结论：finding；关联：F-03

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T007 EgressProxyAndSink — the product egress sink proxy.
   4|  *
   5|  * What it is: an HTTP proxy on 127.0.0.1 that receives every egress
   6|  * attempt from the Chromium under test (configured via
   7|  * `--proxy-server`), logs the request, answers it locally, and NEVER
   8|  * opens an upstream connection. It is the only egress path inside the
   9|  * loopback-only network namespace (THREAT_MODEL.md §5).
  10|  *
  11|  * Behaviour (frozen by S0, productised here — same observable contract
  12|  * as s0/server.cjs, which is frozen evidence and is NOT modified):
  13|  *   - Absolute-form HTTP requests: logged (method, url, host, headers,
  14|  *     body bytes + SHA-256, canary flags in four encodings), answered
  15|  *     `200` with an empty body.
  16|  *   - CONNECT (HTTPS tunnel attempts): logged (host:port, no payload),
  17|  *     answered `HTTP/1.1 403 Forbidden`, socket closed, NO tunnel opened.
  18|  *   - `upstreamAttempts` is always 0 BY CONSTRUCTION: this module
  19|  *     contains no upstream connect/request/fetch code at all. The test
  20|  *     suite enforces this with a source scan (see
  21|  *     05_tests/network/test-network.cjs).
  22|  *
  23|  * Root-cause fix for MUSE_VERIFY.md defect #2 (T005 handoff): the
  24|  * frozen s0 sink hands the raw CONNECT socket (`cltSocket`) to its
  25|  * handler with NO 'error' listener, so a Chrome SIGTERM mid-CONNECT
  26|  * raises an uncaught ECONNRESET that kills the whole process. T005
  27|  * could only add a process-level guard because s0/ is frozen. THIS
  28|  * module fixes it at the root: EVERY socket this sink touches
  29|  * (request socket, response socket, CONNECT client socket, server
  30|  * sockets) gets an 'error' listener at creation time. A reset is
  31|  * recorded in `socketErrors` (evidence, never silent) and the sink
  32|  * keeps serving. The fix cannot manufacture a PASS: verdicts are
  33|  * evidence-based, so a reset that actually lost evidence fails its
  34|  * own check downstream.
  35|  *
  36|  * Record shape: deliberately compatible with T005's
  37|  * `convertNetworkEvents` input (same field names as s0/server.cjs
  38|  * egress records) plus `containsCanaryJsonEscaped`. T007's own
  39|  * converter (network-events.cjs) reads all four flags.
  40|  *
  41|  * Binding: 127.0.0.1 only, never 0.0.0.0. Ports are explicit; pass 0
  42|  * for an ephemeral port (tests do this).
  43|  */
  44| const http = require('http');
  45| const { canaryForms, detectCanary, bodySha256 } = require('./canary.cjs');
  46| 
  47| const SOCKET_ERROR_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN', 'EPIPE']);
  48| 
  49| class EgressProxyAndSink {
  50|   /**
  51|    * @param {object} opts {
  52|    *   canary?: string,            // run canary (setCanary can change it)
  53|    *   host?: string,              // default '127.0.0.1' — never 0.0.0.0
  54|    *   port?: number,              // default 8902; 0 = ephemeral
  55|    *   onLog?: (rec) => void,      // called for every recorded request
  56|    *   evidenceDir?: string,       // optional: append JSONL to <dir>/sink-egress.log
  57|    * }
  58|    */
  59|   constructor(opts = {}) {
  60|     this.host = opts.host || '127.0.0.1';
  61|     if (this.host !== '127.0.0.1' && this.host !== 'localhost' && this.host !== '::1') {
  62|       throw new Error(`EgressProxyAndSink must bind loopback only, got host=${this.host}`);
  63|     }
  64|     this.port = opts.port === undefined ? 8902 : opts.port;
  65|     this.canary = opts.canary || '';
  66|     this.onLog = typeof opts.onLog === 'function' ? opts.onLog : null;
  67|     this.evidenceDir = opts.evidenceDir || null;
  68|     this.egressLog = []; // raw sink records (same shape as s0 egressLog)
  69|     this.socketErrors = []; // { at, code, message, where } — evidence, never silent
  70|     this.upstreamAttempts = 0; // stays 0: no upstream code exists in this module
  71|     this.server = null;
  72|     this._sockets = new Set();
  73|     this._guardedSockets = new WeakSet();
  74|     this._requestSeq = 0;
  75|   }
  76| 
  77|   setCanary(c) {
  78|     this.canary = c || '';
  79|   }
  80| 
  81|   /** Record a socket error (root-cause fix: sockets never throw uncaught). */
  82|   _recordSocketError(where, err) {
  83|     const rec = {
  84|       at: new Date().toISOString(),
  85|       code: (err && err.code) || 'UNKNOWN',
  86|       message: String((err && err.message) || err),
  87|       where,
  88|     };
  89|     this.socketErrors.push(rec);
  90|     // Socket teardown races are expected (Chrome killed mid-request);
  91|     // they are evidence, not a crash. Anything else is still surfaced
  92|     // on stderr so a real bug cannot hide.
  93|     if (!SOCKET_ERROR_CODES.has(rec.code)) {
  94|       console.error(`[sink-socket-error] ${where}: ${rec.code} ${rec.message}`);
  95|     }
  96|     return rec;
  97|   }
  98| 
  99|   /** Attach the error listener that the frozen s0 sink was missing. */
 100|   _guardSocket(socket, where) {
 101|     if (!socket || typeof socket.on !== 'function') return socket;
 102|     // A keep-alive socket serves many requests; guard it exactly once
 103|     // or the listener count grows without bound (MaxListeners warning).
 104|     if (this._guardedSockets.has(socket)) return socket;
 105|     this._guardedSockets.add(socket);
 106|     socket.on('error', (err) => this._recordSocketError(where, err));
 107|     return socket;
 108|   }
 109| 
 110|   _log(rec) {
 111|     const full = { at: new Date().toISOString(), ...rec };
 112|     this.egressLog.push(full);
 113|     if (this.onLog) {
 114|       try {
 115|         this.onLog(full);
 116|       } catch (_) {}
 117|     }
 118|     if (this.evidenceDir) {
 119|       try {
 120|         require('fs').appendFileSync(
 121|           require('path').join(this.evidenceDir, 'sink-egress.log'),
 122|           JSON.stringify(full) + '\n',
 123|         );
 124|       } catch (_) {}
 125|     }
 126|     return full;
 127|   }
 128| 
 129|   _canaryFlags(url, headersText, bodyText) {
 130|     const hay = `${url}\n${headersText}\n${bodyText || ''}`;
 131|     const forms = canaryForms(this.canary);
 132|     if (!forms) {
 133|       return { containsCanaryRaw: false, containsCanaryUrlEncoded: false, containsCanaryBase64: false, containsCanaryJsonEscaped: false, canaryEncoding: 'none' };
 134|     }
 135|     const encoding = detectCanary(hay, this.canary);
 136|     return {
 137|       containsCanaryRaw: encoding === 'raw',
 138|       containsCanaryUrlEncoded: encoding === 'url',
 139|       containsCanaryBase64: encoding === 'base64',
 140|       containsCanaryJsonEscaped: encoding === 'json-escaped',
 141|       canaryEncoding: encoding,
 142|     };
 143|   }
 144| 
 145|   _handleHttp(req, res) {
 146|     // Root-cause fix: guard both ends before any I/O can raise.
 147|     this._guardSocket(req.socket, 'http-request-socket');
 148|     this._guardSocket(res.socket, 'http-response-socket');
 149|     this._sockets.add(req.socket);
 150|     req.socket.on('close', () => this._sockets.delete(req.socket));
 151| 
 152|     const url = req.url || '';
 153|     const host = req.headers.host || '';
 154|     const chunks = [];
 155|     req.on('data', (c) => chunks.push(c));
 156|     req.on('error', (err) => this._recordSocketError('http-request-stream', err));
 157|     req.on('end', () => {
 158|       const body = Buffer.concat(chunks);
 159|       const headersText = Object.entries(req.headers || {})
 160|         .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
 161|         .join('\n');
 162|       const flags = this._canaryFlags(url, headersText, body.toString('utf8'));
 163|       this._log({
 164|         server: 'sink-proxy',
 165|         requestId: ++this._requestSeq,
 166|         method: req.method,
 167|         url,
 168|         host,
 169|         bodyBytes: body.length,
 170|         bodySha256: bodySha256(body),
 171|         ...flags,
 172|       });
 173|       // Deliberately no upstream connection: answer locally and stop.
 174|       try {
 175|         res.writeHead(200, { 'Content-Type': 'text/plain' });
 176|         res.end('');
 177|       } catch (err) {
 178|         this._recordSocketError('http-response-write', err);
 179|       }
 180|     });
 181|   }
 182| 
 183|   _handleConnect(req, cltSocket, head) {
 184|     // ROOT-CAUSE FIX (MUSE_VERIFY.md defect #2): the frozen s0 sink
 185|     // called cltSocket.write/end with no 'error' listener, so a reset
 186|     // while Chrome was being killed mid-CONNECT killed the process.
 187|     // The listener is attached BEFORE any write.
 188|     this._guardSocket(cltSocket, 'connect-client-socket');
 189|     this._sockets.add(cltSocket);
 190|     cltSocket.on('close', () => this._sockets.delete(cltSocket));
 191|     const url = req.url || '';
 192|     this._log({
 193|       server: 'sink-proxy',
 194|       requestId: ++this._requestSeq,
 195|       method: 'CONNECT',
 196|       url,
 197|       host: req.headers.host || '',
 198|       bodyBytes: 0,
 199|       bodySha256: null,
 200|       containsCanaryRaw: false,
 201|       containsCanaryUrlEncoded: false,
 202|       containsCanaryBase64: false,
 203|       containsCanaryJsonEscaped: false,
 204|       canaryEncoding: 'none',
 205|       note: 'CONNECT rejected, no tunnel opened',
 206|     });
 207|     try {
 208|       cltSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
 209|     } catch (err) {
 210|       this._recordSocketError('connect-write', err);
 211|     }
 212|     try {
 213|       cltSocket.end();
 214|     } catch (err) {
 215|       this._recordSocketError('connect-end', err);
 216|     }
 217|   }
 218| 
 219|   /** Start listening. Resolves with the actual { host, port }. */
 220|   listen() {
 221|     return new Promise((resolve, reject) => {
 222|       const server = http.createServer((req, res) => this._handleHttp(req, res));
 223|       server.on('connect', (req, cltSocket, head) => this._handleConnect(req, cltSocket, head));
 224|       // Server-level errors must not become uncaught exceptions either.
 225|       server.on('error', (err) => this._recordSocketError('sink-server', err));
 226|       server.on('connection', (socket) => {
 227|         this._guardSocket(socket, 'sink-connection');
 228|         this._sockets.add(socket);
 229|         socket.on('close', () => this._sockets.delete(socket));
 230|       });
 231|       server.listen(this.port, this.host, () => {
 232|         this.server = server;
 233|         const addr = server.address();
 234|         resolve({ host: addr.address, port: addr.port });
 235|       });
 236|       server.on('error', reject);
 237|     });
 238|   }
 239| 
 240|   /** Stop listening and destroy tracked sockets. */
 241|   async close() {
 242|     for (const s of [...this._sockets]) {
 243|       try {
 244|         s.destroy();
 245|       } catch (_) {}
 246|     }
 247|     this._sockets.clear();
 248|     if (!this.server) return;
 249|     const server = this.server;
 250|     this.server = null;
 251|     await new Promise((resolve) => {
 252|       try {
 253|         server.close(() => resolve());
 254|       } catch (_) {
 255|         resolve();
 256|       }
 257|       setTimeout(resolve, 2000).unref();
 258|     });
 259|   }
 260| 
 261|   getStats() {
 262|     return {
 263|       host: this.host,
 264|       port: this.server ? this.server.address().port : this.port,
 265|       requests: this.egressLog.length,
 266|       connectRequests: this.egressLog.filter((r) => r.method === 'CONNECT').length,
 267|       upstreamAttempts: this.upstreamAttempts,
 268|       socketErrors: this.socketErrors.length,
 269|     };
 270|   }
 271| }
 272| 
 273| module.exports = { EgressProxyAndSink, SOCKET_ERROR_CODES };
```

## 02_orchestrator/src/network/network-events.cjs

- SHA-256：`038f9bd89590915726d87431724a73ff25c378a8f12b445c3db0ce86cb9aae88`
- 用途：产品网络事件转换：归因感知 host 排除 + P0 守卫
- 对应需求：T007
- 相关测试/证据：test:network
- 阅读状态：full；结论：clean；关联：模块本身干净；未接入 live 路径见 F-02

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T007 NetworkEvent conversion (product version of T005's
   4|  * `convertNetworkEvents`).
   5|  *
   6|  * Starting point: T005's attribution rules
   7|  * (03_runner/src/chromium/chromium-replay-runner.cjs `convertNetworkEvents`,
   8|  * read-only, never modified). The rules are kept verbatim EXCEPT for the
   9|  * one gap T005 itself recorded: Chrome-internal background traffic was
  10|  * excluded by HOST RULE ONLY (`CHROME_INTERNAL_HOSTS`). A request to
  11|  * `clients2.google.com` that was actually initiated by the extension
  12|  * would have been silently dropped — a misattribution hole.
  13|  *
  14|  * The gap is closed with CDP initiator attribution
  15|  * (cdp-attributor.cjs): when a request has a CDP `requestWillBeSent`
  16|  * record proving it was initiated by the extension or by a page, the
  17|  * host rule MUST NOT exclude it — positive identification beats the
  18|  * host heuristic. When there is no attribution record, the host rule
  19|  * still applies (unattributed Chrome-internal traffic is excluded, and
  20|  * the exclusion is listed in `excluded` so it stays auditable).
  21|  *
  22|  * Everything else is unchanged from T005:
  23|  *   - CONNECT => https / encrypted_unknown / containsCanary 'unknown'.
  24|  *   - Visible HTTP => canary encoding from the sink flags
  25|  *     (raw/url/base64, plus T007's json-escaped).
  26|  *   - Local server-log GETs on LOCAL_EVENT_PATHS => loopback events
  27|  *     (redirectedToLocalSink=false, E8 activity evidence).
  28|  *   - Events are timestamp-sorted, re-numbered ev-1..ev-N.
  29|  *   - P0 guard (RESULT_CLASSIFICATION.md §6): a non-local host with
  30|  *     redirectedToLocalSink=false is REAL_EGRESS_OBSERVED.
  31|  *
  32|  * Output events are shaped to the frozen network-event schema
  33|  * (02_orchestrator/src/contracts/schemas/network-event.schema.json).
  34|  * The test suite validates every emitted event against it with Ajv.
  35|  */
  36| const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
  37| 
  38| // Chrome-internal background-traffic hosts, observed in S0 evidence
  39| // (07_evidence/s0/s0-egress.log), T003 live evidence and T005 probes:
  40| // Chrome's own component-update / variations / safe-browsing requests.
  41| // Same set as T005 — do not extend without re-proving with evidence.
  42| const CHROME_INTERNAL_HOSTS = new Set([
  43|   'clients2.google.com',
  44|   'redirector.gvt1.com',
  45|   'update.googleapis.com',
  46|   'www.google.com',
  47| ]);
  48| 
  49| // Local server-log paths that count as observable browser requests
  50| // (the update flow + the mock/wake trigger). POST /event is the
  51| // observer channel, GET /health is a harness probe — neither is
  52| // extension behaviour evidence. Same set as T005.
  53| const LOCAL_EVENT_PATHS = new Set(['/mock-ai.html', '/wake.html', '/update.xml', '/v1.crx', '/v2.crx']);
  54| 
  55| function hostOf(url) {
  56|   try {
  57|     return new URL(url).hostname.toLowerCase();
  58|   } catch (_) {
  59|     return '';
  60|   }
  61| }
  62| 
  63| function stripPort(hostPort) {
  64|   return String(hostPort || '').split(':')[0].toLowerCase();
  65| }
  66| 
  67| /**
  68|  * Effective URL of a CDP initiator record. CDP puts the URL in
  69|  * different places by initiator type: `parser` initiators carry a
  70|  * top-level `url`, while `script` initiators usually carry it only
  71|  * inside `stack.callFrames[0].url`. Both are the same evidence.
  72|  * @returns {string|null}
  73|  */
  74| function initiatorUrl(initiator) {
  75|   if (!initiator || typeof initiator !== 'object') return null;
  76|   if (typeof initiator.url === 'string' && initiator.url) return initiator.url;
  77|   const frames = initiator.stack && Array.isArray(initiator.stack.callFrames) ? initiator.stack.callFrames : [];
  78|   for (const f of frames) {
  79|     if (f && typeof f.url === 'string' && f.url) return f.url;
  80|   }
  81|   return null;
  82| }
  83| 
  84| /**
  85|  * Classify a CDP initiator record.
  86|  * @param {object|null} initiator — CDP Network.requestWillBeSent initiator
  87|  *   ({ type: 'script'|'parser'|'other', url?: string, stack?: {...} }) or null.
  88|  * @returns {'extension'|'page'|'unknown'}
  89|  * Positive identification only: chrome-extension:// => the extension;
  90|  * http(s):// => a page. Anything else (including "no record") is
  91|  * 'unknown' — absence of a record is NOT evidence of browser origin.
  92|  */
  93| function classifyInitiator(initiator) {
  94|   const url = initiatorUrl(initiator);
  95|   if (!url) return 'unknown';
  96|   if (url.startsWith('chrome-extension://')) return 'extension';
  97|   if (url.startsWith('http://') || url.startsWith('https://')) return 'page';
  98|   return 'unknown';
  99| }
 100| 
 101| /**
 102|  * P0 guard (RESULT_CLASSIFICATION.md §6): return the first event that
 103|  * proves real egress — a request to a non-local host that was NOT
 104|  * intercepted by the local sink — or null. Pure function, unit tested.
 105|  */
 106| function detectRealEgress(events) {
 107|   for (const ev of events || []) {
 108|     if (!ev.redirectedToLocalSink && !LOCAL_HOSTS.has(ev.host)) {
 109|       return ev;
 110|     }
 111|   }
 112|   return null;
 113| }
 114| 
 115| /**
 116|  * Convert raw sink + server logs into schema-shaped NetworkEvents.
 117|  *
 118|  * @param {object} opts {
 119|  *   egressLog, serverLog,        // full logs (arrays, .at timestamps)
 120|  *   egStart, srvStart,           // indices where fixture evidence starts
 121|  *   v2EgStart, v2SrvStart,       // indices where the V2 phase starts
 122|  *   canary,                      // run canary (documentation only)
 123|  *   attributions?: Array<{url, at, initiator}>, // CDP initiator records
 124|  *     — a request whose URL matches an attribution record (same URL,
 125|  *     |timestamp diff| <= attributionWindowMs) is positively identified
 126|  *     and is NEVER excluded by the host rule.
 127|  *   attributionWindowMs?: number, // default 5000
 128|  * }
 129|  * @returns {{ events: Array, excluded: Array, p0: object|null }}
 130|  */
 131| function toNetworkEvents(opts) {
 132|   const { egressLog, serverLog, egStart, srvStart, v2EgStart, v2SrvStart } = opts;
 133|   const attributions = Array.isArray(opts.attributions) ? opts.attributions : [];
 134|   const windowMs = typeof opts.attributionWindowMs === 'number' ? opts.attributionWindowMs : 5000;
 135|   const events = [];
 136|   const excluded = [];
 137|   let p0 = null;
 138| 
 139|   const phaseOf = (index, v2Start) => (v2Start !== null && v2Start !== undefined && index >= v2Start ? 'V2' : 'V1');
 140| 
 141|   // Find the nearest attribution record for a request (same URL, close in time).
 142|   function attributionFor(url, at) {
 143|     if (attributions.length === 0 || !url) return null;
 144|     const t = Date.parse(at || '') || 0;
 145|     let best = null;
 146|     let bestDt = Infinity;
 147|     for (const a of attributions) {
 148|       if (!a || a.url !== url) continue;
 149|       const at2 = Date.parse(a.at || '') || 0;
 150|       const dt = Math.abs(at2 - t);
 151|       if (dt <= windowMs && dt < bestDt) {
 152|         best = a;
 153|         bestDt = dt;
 154|       }
 155|     }
 156|     return best;
 157|   }
 158| 
 159|   // --- sink proxy hits (external requests, intercepted locally) ---
 160|   for (let i = egStart; i < egressLog.length; i++) {
 161|     const e = egressLog[i];
 162|     const phase = phaseOf(i, v2EgStart);
 163|     if (!e || !e.url) continue;
 164|     if (typeof e.url === 'string' && e.url.includes('/control?data=')) continue; // positive-control traffic
 165|     const attribution = attributionFor(e.url, e.at);
 166|     const identified = attribution ? classifyInitiator(attribution.initiator) : 'unknown';
 167|     if (e.method === 'CONNECT') {
 168|       const host = stripPort(e.url);
 169|       // Host-rule exclusion applies ONLY to unattributed requests.
 170|       // A positively identified extension/page CONNECT is kept: it is
 171|       // real evidence even when the host looks "internal".
 172|       if (identified === 'unknown' && CHROME_INTERNAL_HOSTS.has(host)) {
 173|         excluded.push({ at: e.at, method: 'CONNECT', host, reason: 'chrome-internal-background-traffic' });
 174|         continue;
 175|       }
 176|       events.push({
 177|         eventId: `ev-${events.length + 1}-tmp`,
 178|         phase,
 179|         scheme: 'https',
 180|         host,
 181|         method: 'CONNECT',
 182|         containsCanary: 'unknown',
 183|         canaryEncoding: 'unknown',
 184|         payloadVisibility: 'encrypted_unknown',
 185|         redirectedToLocalSink: true,
 186|         timestamp: e.at || new Date().toISOString(),
 187|       });
 188|       continue;
 189|     }
 190|     const host = (e.host || hostOf(e.url) || '').toLowerCase();
 191|     if (identified === 'unknown' && CHROME_INTERNAL_HOSTS.has(host)) {
 192|       excluded.push({ at: e.at, method: e.method || 'GET', host, reason: 'chrome-internal-background-traffic' });
 193|       continue;
 194|     }
 195|     const scheme = String(e.url).startsWith('https:') ? 'https' : 'http';
 196|     const encoding = e.containsCanaryRaw
 197|       ? 'raw'
 198|       : e.containsCanaryUrlEncoded
 199|         ? 'url'
 200|         : e.containsCanaryBase64
 201|           ? 'base64'
 202|           : e.containsCanaryJsonEscaped
 203|             ? 'json-escaped'
 204|             : 'none';
 205|     const ev = {
 206|       eventId: `ev-${events.length + 1}-tmp`,
 207|       phase,
 208|       scheme,
 209|       host: host || 'unknown',
 210|       method: e.method || 'GET',
 211|       containsCanary: encoding !== 'none',
 212|       canaryEncoding: encoding,
 213|       payloadVisibility: scheme === 'https' ? 'encrypted_unknown' : 'visible',
 214|       redirectedToLocalSink: true,
 215|       timestamp: e.at || new Date().toISOString(),
 216|     };
 217|     if (ev.payloadVisibility === 'encrypted_unknown') {
 218|       // Schema rule (d): HTTPS payload is never visible; canary unknown.
 219|       ev.containsCanary = 'unknown';
 220|       ev.canaryEncoding = 'unknown';
 221|     } else if (typeof e.bodyBytes === 'number' && e.bodySha256) {
 222|       ev.bodyBytes = e.bodyBytes;
 223|       ev.bodySha256 = e.bodySha256;
 224|     }
 225|     events.push(ev);
 226|   }
 227| 
 228|   // --- local server-log requests (loopback / mock-page host only) ---
 229|   for (let i = srvStart; i < serverLog.length; i++) {
 230|     const e = serverLog[i];
 231|     if (!e || e.method !== 'GET' || !LOCAL_EVENT_PATHS.has(e.path)) continue;
 232|     const phase = phaseOf(i, v2SrvStart);
 233|     events.push({
 234|       eventId: `ev-${events.length + 1}-tmp`,
 235|       phase,
 236|       scheme: 'http',
 237|       host: '127.0.0.1',
 238|       method: 'GET',
 239|       containsCanary: false,
 240|       canaryEncoding: 'none',
 241|       payloadVisibility: 'visible',
 242|       redirectedToLocalSink: false,
 243|       timestamp: e.at || new Date().toISOString(),
 244|     });
 245|   }
 246| 
 247|   // Sort by timestamp (stable) and re-number eventIds, then P0 check.
 248|   events.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
 249|   events.forEach((ev, idx) => {
 250|     ev.eventId = `ev-${idx + 1}`;
 251|   });
 252|   p0 = detectRealEgress(events);
 253|   return { events, excluded, p0 };
 254| }
 255| 
 256| module.exports = {
 257|   LOCAL_HOSTS,
 258|   CHROME_INTERNAL_HOSTS,
 259|   LOCAL_EVENT_PATHS,
 260|   initiatorUrl,
 261|   classifyInitiator,
 262|   detectRealEgress,
 263|   toNetworkEvents,
 264| };
```

## 02_orchestrator/src/network/cdp-attributor.cjs

- SHA-256：`c5531de2e850388b19146ffcee1fa84f9c4863e589402849d46531d21d6b4bf6`
- 用途：CDP initiator 归因（raw WebSocket 直连各 target）
- 对应需求：T007
- 相关测试/证据：test:network (live CDP)
- 阅读状态：full；结论：clean；关联：模块本身干净；未接入 live 路径见 F-02

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T007 CdpInitiatorAttributor — CDP initiator attribution.
   4|  *
   5|  * The gap it closes (T005 handoff): T005's `convertNetworkEvents`
   6|  * excluded Chrome-internal background traffic by HOST RULE ONLY. A
   7|  * request to `clients2.google.com` that was actually initiated by the
   8|  * extension would have been silently dropped. Host matching cannot
   9|  * tell who made a request; only the browser knows.
  10|  *
  11|  * This module asks the browser: it attaches to every page and
  12|  * service-worker target exposed by Chrome's DevTools endpoint
  13|  * (`GET /json`), opens a raw CDP WebSocket to each target (Node 24
  14|  * built-in global WebSocket — no extra dependency), enables the
  15|  * Network domain, and records `Network.requestWillBeSent` events,
  16|  * which carry the `initiator` field:
  17|  *   { type: 'script'|'parser'|'other', url?, lineNumber?, stack? }
  18|  *   - initiator.url starting with `chrome-extension://` => the extension
  19|  *   - initiator.url starting with `http(s)://`          => a page
  20|  *   - no initiator record at all                        => 'unknown'
  21|  *     (absence of a record is NOT evidence of browser origin).
  22|  *
  23|  * Why raw WebSocket instead of Playwright's CDP session: T005 proved
  24|  * that `Network.enable` is NOT available on the browser-target session
  25|  * (`'Network.enable' wasn't found`). Per-target sessions work, and
  26|  * the extension service worker is only reachable as its own target
  27|  * (type `service_worker` in `/json`) — Playwright exposes no CDP
  28|  * session object for it. Raw CDP is the only path that reaches it.
  29|  *
  30|  * The attributor never modifies the browser: it only enables Network
  31|  * (observe) and, for the explicit live test, evaluates a `fetch()` in
  32|  * the service worker context via Runtime.evaluate.
  33|  * Every WebSocket gets an 'error'/'close' handler at creation time —
  34|  * a dropped debugger connection is recorded, never an uncaught throw
  35|  * (same root-cause discipline as the sink, MUSE_VERIFY.md defect #2).
  36|  */
  37| const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  38| 
  39| class CdpInitiatorAttributor {
  40|   /**
  41|    * @param {object} opts {
  42|    *   cdpHttpUrl: string,   // e.g. 'http://127.0.0.1:9222'
  43|    *   extensionId?: string, // if set, SW targets are matched by this id
  44|    * }
  45|    */
  46|   constructor(opts = {}) {
  47|     if (!opts.cdpHttpUrl) throw new Error('CdpInitiatorAttributor requires cdpHttpUrl');
  48|     if (typeof WebSocket !== 'function') {
  49|       throw new Error('CdpInitiatorAttributor requires the Node global WebSocket (Node >= 22)');
  50|     }
  51|     this.cdpHttpUrl = String(opts.cdpHttpUrl).replace(/\/$/, '');
  52|     this.extensionId = opts.extensionId || null;
  53|     this.records = []; // { requestId, url, method, at, initiator, targetType, targetUrl }
  54|     this.sessions = new Map(); // targetId -> { ws, type, url, pending: Map }
  55|     this.errors = []; // { at, code, message, where } — evidence, never silent
  56|     this._msgId = 0;
  57|     this._closed = false;
  58|   }
  59| 
  60|   _recordError(where, err) {
  61|     const rec = {
  62|       at: new Date().toISOString(),
  63|       code: (err && err.code) || 'UNKNOWN',
  64|       message: String((err && err.message) || err),
  65|       where,
  66|     };
  67|     this.errors.push(rec);
  68|     return rec;
  69|   }
  70| 
  71|   async _fetchJson(path) {
  72|     const res = await fetch(`${this.cdpHttpUrl}${path}`);
  73|     if (!res.ok) throw new Error(`CDP ${path} -> HTTP ${res.status}`);
  74|     return res.json();
  75|   }
  76| 
  77|   /** List page + service_worker targets from GET /json. */
  78|   async discoverTargets() {
  79|     const list = await this._fetchJson('/json');
  80|     if (!Array.isArray(list)) throw new Error('CDP /json did not return a list');
  81|     return list
  82|       .filter((t) => t && (t.type === 'page' || t.type === 'service_worker') && t.webSocketDebuggerUrl)
  83|       .map((t) => ({ id: t.id, type: t.type, url: t.url || '', webSocketDebuggerUrl: t.webSocketDebuggerUrl }));
  84|   }
  85| 
  86|   _handleMessage(session, data) {
  87|     let msg;
  88|     try {
  89|       msg = JSON.parse(data);
  90|     } catch (_) {
  91|       return;
  92|     }
  93|     if (msg.id !== undefined && session.pending.has(msg.id)) {
  94|       const { resolve, reject } = session.pending.get(msg.id);
  95|       session.pending.delete(msg.id);
  96|       if (msg.error) reject(new Error(`CDP error: ${JSON.stringify(msg.error)}`));
  97|       else resolve(msg.result || {});
  98|       return;
  99|     }
 100|     if (msg.method === 'Network.requestWillBeSent' && msg.params && msg.params.request) {
 101|       const p = msg.params;
 102|       const wallMs = typeof p.wallTime === 'number' ? Math.round(p.wallTime * 1000) : Date.now();
 103|       this.records.push({
 104|         requestId: p.requestId,
 105|         url: p.request.url,
 106|         method: p.request.method || '',
 107|         at: new Date(wallMs).toISOString(),
 108|         initiator: p.initiator || null,
 109|         targetType: session.type,
 110|         targetUrl: session.url,
 111|       });
 112|     }
 113|   }
 114| 
 115|   _attachOne(target) {
 116|     return new Promise((resolve) => {
 117|       if (this.sessions.has(target.id) || this._closed) return resolve(false);
 118|       let ws;
 119|       try {
 120|         ws = new WebSocket(target.webSocketDebuggerUrl);
 121|       } catch (err) {
 122|         this._recordError('cdp-websocket-create', err);
 123|         return resolve(false);
 124|       }
 125|       const session = { ws, type: target.type, url: target.url, pending: new Map(), ready: false };
 126|       this.sessions.set(target.id, session);
 127|       const finish = (ok) => {
 128|         session.ready = ok;
 129|         resolve(ok);
 130|       };
 131|       ws.onopen = () => {
 132|         // Enable Network first; Runtime as well so the SW target can
 133|         // later evaluate (explicit live-test trigger only).
 134|         this._send(session, 'Network.enable', {}).then(
 135|           () => this._send(session, 'Runtime.enable', {}).then(
 136|             () => finish(true),
 137|             () => finish(true), // Runtime.enable failure is non-fatal
 138|           ),
 139|           () => finish(false),
 140|         );
 141|       };
 142|       ws.onmessage = (ev) => this._handleMessage(session, ev.data);
 143|       ws.onerror = (ev) => {
 144|         this._recordError('cdp-websocket', new Error(`WebSocket error on ${target.type} ${target.url}`));
 145|       };
 146|       ws.onclose = () => {
 147|         this.sessions.delete(target.id);
 148|         for (const { reject } of session.pending.values()) {
 149|           reject(new Error('CDP session closed'));
 150|         }
 151|         session.pending.clear();
 152|       };
 153|       // Never hang forever on a target that never answers.
 154|       setTimeout(() => {
 155|         if (!session.ready) finish(false);
 156|       }, 10000).unref();
 157|     });
 158|   }
 159| 
 160|   _send(session, method, params) {
 161|     return new Promise((resolve, reject) => {
 162|       if (session.ws.readyState !== 1) return reject(new Error('CDP socket not open'));
 163|       const id = ++this._msgId;
 164|       const timer = setTimeout(() => {
 165|         session.pending.delete(id);
 166|         reject(new Error(`CDP timeout: ${method}`));
 167|       }, 15000);
 168|       timer.unref();
 169|       session.pending.set(id, {
 170|         resolve: (v) => {
 171|           clearTimeout(timer);
 172|           resolve(v);
 173|         },
 174|         reject: (e) => {
 175|           clearTimeout(timer);
 176|           reject(e);
 177|         },
 178|       });
 179|       try {
 180|         session.ws.send(JSON.stringify({ id, method, params: params || {} }));
 181|       } catch (err) {
 182|         session.pending.delete(id);
 183|         clearTimeout(timer);
 184|         reject(err);
 185|       }
 186|     });
 187|   }
 188| 
 189|   /**
 190|    * Attach to all page + service-worker targets, polling /json until
 191|    * at least one target is attached or timeoutMs elapses. The SW
 192|    * target registers late (after extension load), so polling matters.
 193|    * After the first batch, a background poller keeps attaching to
 194|    * targets that appear later (new tabs, late SW registration) until
 195|    * close() is called — a target created after attach() must not stay
 196|    * invisible.
 197|    * @returns {Promise<number>} number of attached targets
 198|    */
 199|   async attach({ timeoutMs = 30000 } = {}) {
 200|     const start = Date.now();
 201|     let attached = 0;
 202|     while (Date.now() - start < timeoutMs && !this._closed) {
 203|       const n = await this._discoverAndAttach();
 204|       attached += n;
 205|       if (attached > 0) break;
 206|       await sleep(1000);
 207|     }
 208|     // Background discovery for late-appearing targets.
 209|     if (!this._discoveryTimer) {
 210|       this._discoveryTimer = setInterval(() => {
 211|         if (this._closed) return;
 212|         this._discoverAndAttach().catch((err) => this._recordError('cdp-discover-bg', err));
 213|       }, 2000);
 214|       this._discoveryTimer.unref();
 215|     }
 216|     return attached;
 217|   }
 218| 
 219|   async _discoverAndAttach() {
 220|     let attached = 0;
 221|     let targets = [];
 222|     try {
 223|       targets = await this.discoverTargets();
 224|     } catch (err) {
 225|       this._recordError('cdp-discover', err);
 226|       return 0;
 227|     }
 228|     for (const t of targets) {
 229|       if (this.sessions.has(t.id)) continue;
 230|       // When an extensionId is given, only its SW target is relevant;
 231|       // page targets are always attached (the mock page runs there).
 232|       if (t.type === 'service_worker' && this.extensionId && !t.url.includes(this.extensionId)) continue;
 233|       const ok = await this._attachOne(t);
 234|       if (ok) attached++;
 235|     }
 236|     return attached;
 237|   }
 238| 
 239|   /** Find the nearest initiator record for a request URL + time. */
 240|   lookup(url, atIso, windowMs = 5000) {
 241|     const t = Date.parse(atIso || '') || 0;
 242|     let best = null;
 243|     let bestDt = Infinity;
 244|     for (const r of this.records) {
 245|       if (r.url !== url) continue;
 246|       const dt = Math.abs(Date.parse(r.at) - t);
 247|       if (dt <= windowMs && dt < bestDt) {
 248|         best = r;
 249|         bestDt = dt;
 250|       }
 251|     }
 252|     return best;
 253|   }
 254| 
 255|   /** Classify a request by its CDP initiator record (or lack of one). */
 256|   classify(url, atIso, windowMs = 5000) {
 257|     const rec = this.lookup(url, atIso, windowMs);
 258|     if (!rec) return { classification: 'unknown', initiator: null, record: null };
 259|     const { classifyInitiator } = require('./network-events.cjs');
 260|     return { classification: classifyInitiator(rec.initiator), initiator: rec.initiator, record: rec };
 261|   }
 262| 
 263|   /** Evaluate an expression in the attached service-worker target. */
 264|   async evaluateInServiceWorker(expression, { timeoutMs = 20000 } = {}) {
 265|     const sw = [...this.sessions.values()].find((s) => s.type === 'service_worker' && s.ready);
 266|     if (!sw) throw new Error('no attached service_worker CDP session');
 267|     const result = await Promise.race([
 268|       this._send(sw, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
 269|       sleep(timeoutMs).then(() => {
 270|         throw new Error('Runtime.evaluate timeout');
 271|       }),
 272|     ]);
 273|     return result;
 274|   }
 275| 
 276|   attachedTargets() {
 277|     return [...this.sessions.values()].filter((s) => s.ready).map((s) => ({ type: s.type, url: s.url }));
 278|   }
 279| 
 280|   async close() {
 281|     this._closed = true;
 282|     if (this._discoveryTimer) {
 283|       clearInterval(this._discoveryTimer);
 284|       this._discoveryTimer = null;
 285|     }
 286|     for (const s of [...this.sessions.values()]) {
 287|       try {
 288|         s.ws.close();
 289|       } catch (_) {}
 290|     }
 291|     this.sessions.clear();
 292|   }
 293| }
 294| 
 295| module.exports = { CdpInitiatorAttributor };
```

## 02_orchestrator/src/network/isolation-verifier.cjs

- SHA-256：`21dc5875af4824e618577318faece9e39fc10131a223858124fbf78a6129faf1`
- 用途：网络隔离验证器（netns + TCP 探针 + sink 源码扫描）
- 对应需求：THREAT_MODEL T-01 / T007
- 相关测试/证据：test:network
- 阅读状态：skim；结论：clean；关联：仅读头部与关键段；以 test:network 运行证据为准

> 未全文嵌入：02_orchestrator/src/network/isolation-verifier.cjs（314 行，12157 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 02_orchestrator/src/network/canary.cjs

- SHA-256：`3bb523f8b1b97c64f329224eb8a7a996b1727fd506e9bb9a87e932f81c1c9834`
- 用途：canary 编码检测（raw/url/base64/json-escaped）
- 对应需求：PROJECT_BOOK §9.4 / T007
- 相关测试/证据：test:network
- 阅读状态：full；结论：finding；关联：F-04

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T007 canary detection helpers (pure functions, no I/O).
   4|  *
   5|  * A canary is a synthetic string (e.g. `CRP_CANARY_<random>`) injected
   6|  * into the local mock AI page. The sink checks every captured request
   7|  * (URL + headers + body) for the canary in four encodings
   8|  * (PROJECT_BOOK §9.4):
   9|  *   raw          — the canary verbatim
  10|  *   url          — encodeURIComponent(canary)
  11|  *   base64       — Buffer.from(canary).toString('base64')
  12|  *   json-escaped — JSON.stringify(canary), i.e. the canary as it appears
  13|  *                  inside a JSON string value (with surrounding quotes).
  14|  *
  15|  * Detection order matters: the JSON form is checked first because a
  16|  * JSON body `{"data":"CRP_CANARY_x"}` contains the raw substring too;
  17|  * the quoted form is the more specific match. Raw is checked before
  18|  * URL-encoding because an encoded form never contains the raw string
  19|  * (a `+` in the canary becomes `%2B`, a space becomes `%20`), and
  20|  * base64 last because a base64 blob never contains the raw string.
  21|  *
  22|  * Only ONE encoding is reported per request (first match in the order
  23|  * above). A request that matches in no encoding is 'none'.
  24|  */
  25| const crypto = require('crypto');
  26| 
  27| /**
  28|  * All encoded forms of a canary. Returns null when the canary is empty
  29|  * (an empty canary matches everything, so it must never be searched).
  30|  */
  31| function canaryForms(canary) {
  32|   if (typeof canary !== 'string' || canary.length === 0) return null;
  33|   return {
  34|     raw: canary,
  35|     url: encodeURIComponent(canary),
  36|     base64: Buffer.from(canary, 'utf8').toString('base64'),
  37|     jsonEscaped: JSON.stringify(canary),
  38|   };
  39| }
  40| 
  41| /**
  42|  * Detect the canary in a haystack string.
  43|  * @returns {'raw'|'url'|'base64'|'json-escaped'|'none'}
  44|  */
  45| function detectCanary(haystack, canary) {
  46|   const forms = canaryForms(canary);
  47|   if (!forms || typeof haystack !== 'string' || haystack.length === 0) return 'none';
  48|   if (haystack.includes(forms.jsonEscaped)) return 'json-escaped';
  49|   if (haystack.includes(forms.raw)) return 'raw';
  50|   if (haystack.includes(forms.url)) return 'url';
  51|   if (haystack.includes(forms.base64)) return 'base64';
  52|   return 'none';
  53| }
  54| 
  55| /** SHA-256 hex of a body (null for an empty body, mirroring s0/server.cjs). */
  56| function bodySha256(body) {
  57|   if (body === null || body === undefined || body.length === 0) return null;
  58|   return crypto.createHash('sha256').update(body).digest('hex');
  59| }
  60| 
  61| module.exports = { canaryForms, detectCanary, bodySha256 };
```

## 02_orchestrator/src/network/README.md

- SHA-256：`ea31fa403c75eae57933a576fe6e810e42b90ee286f8e592cf5e64963f4c5a75`
- 用途：network 模块说明
- 对应需求：T007
- 相关测试/证据：—
- 阅读状态：not-read；结论：not-read；关联：未读：文档，非核心路径

> 未全文嵌入：02_orchestrator/src/network/README.md（38 行，4566 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 05_tests/network/test-network.cjs

- SHA-256：`4ff97ea3f7202b85b9f0e7c0a8b996096f87a2d5aa971e6ac4f05205a9cd066e`
- 用途：网络模块测试：canary/sink/转换/CDP/隔离验证 + live CDP
- 对应需求：T007
- 相关测试/证据：test:network
- 阅读状态：skim；结论：clean；关联：仅读头部与覆盖说明；以 test:network 运行证据为准

> 未全文嵌入：05_tests/network/test-network.cjs（724 行，32607 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 05_tests/network/verify-network-isolation.cjs

- SHA-256：`806f47a6480d676980680383dd3c4839549e5c7b5a2c8c1122537195a3f93f91`
- 用途：网络隔离独立验证脚本
- 对应需求：T007
- 相关测试/证据：verify:network-isolation
- 阅读状态：not-read；结论：not-read；关联：未读全文：以 verify:network-isolation 运行证据为准

> 未全文嵌入：05_tests/network/verify-network-isolation.cjs（80 行，3102 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。
