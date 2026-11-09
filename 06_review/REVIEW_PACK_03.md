# REVIEW_PACK_03 — profile / update / observer

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：14。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- 本包是审查的核心：回放主流程、Chrome 启动器、更新适配器、更新事件观察器、冻结 S0 服务器、全链 E2E。
- 发现 F-01（P1：E8 被脚手架流量满足，NO_EGRESS_OBSERVED 在 live 运行中不可达；R5 文案夸大）、F-02（P1：S2 产品模块未接入 live 路径）、F-13（P1：目录打包 PASS 报告带虚假 SHA mismatch）、F-14（P1：更新事件依赖被测扩展内的 observer 代码；真实未插桩扩展恒为 INCOMPLETE；observerInstrumented 语义不实）、F-15（P2：runReplay 本身不强制 loopback netns，仅 CLI 包装器强制）、F-18（P2：shell 拼接未加引号）、F-19（P2：MockAIPageServer URL 边界 + guard 与模块头注释矛盾）。
- 已证实为干净：S0 sink 自身永不转发（HTTP 本地应答、CONNECT 直接 403 拒绝），无真实外发路径；netns 是第二层（防 QUIC/DoH 绕过）；step-11 隔离证明是证据驱动的（非 loopback 接口、upstream 尝试、loopback 健康、外部不可达五项全过才置 true）。
- S0 缺陷 #2（CONNECT socket 无 error 监听）仍在 live 路径中（F-02c）；进程级 guard 只能吞掉异常，不能补回丢失的证据。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `03_runner/src/chromium/chromium-replay-runner.cjs` | `91af9e6537176e6fb6f08c3fa4dcb82f0dbd98c09fcdc4550caa7d4102d04f73` | 740 | 29994 | full | finding（F-01/F-02/F-13/F-14/F-15） |
| `03_runner/src/chromium/chrome-launcher.cjs` | `447fd746346e41042c8112625f96c20f04ff6d261966a4b3da4da21c1d02cba6` | 272 | 9712 | full | finding（F-18/F-19） |
| `03_runner/src/chromium/index.cjs` | `1fef0f7baa4911b7449819cb101b5e862740d020b4cdb4a698aee0be10e600f8` | 34 | 767 | full | clean |
| `03_runner/src/update/local-update-server-adapter.cjs` | `afb0246616112e81cfa70454ee2f22c2baca3fd8f78f8517c111cd503d788b0f` | 296 | 11845 | full | finding（F-13 (evidence)） |
| `03_runner/src/update/index.cjs` | `8f20ea677653ddb182dad4dba4c33ce3415153e3a91060ed72629893bb12468a` | 28 | 529 | full | clean |
| `03_runner/src/observer/update-event-observer.cjs` | `dce61402cbd625d662f9106ffb93762cd9adf48893e6beb786dea9a6d19c51be` | 136 | 5574 | full | finding（F-14） |
| `03_runner/src/observer/index.cjs` | `21ff50e1723c7383e5e8beb1718a5bd092ac4922adc10ff15b5bbebb58f1ac1b` | 25 | 603 | full | clean |
| `s0/server.cjs` | `28b22739dd8e775e393b7033990d5306dae3575be11d9dbf5fabf2f0a3751b3c` | 218 | 8506 | full | finding（F-03 (live path); 缺陷#2 仍在 live path (F-02c)） |
| `s0/run.cjs` | `63f889ffd1880917a60fafff671bb1048fee9a39f44e3af4634293f0de7038ee` | 478 | 21138 | skim | clean |
| `s0/verify.cjs` | `99035c9379f767ff7118316c9dc2d681bd5678c5d7c01129acd32b8de2bdf0e3` | 73 | 4009 | skim | clean |
| `s0/preflight.cjs` | `ae099a4d1e7edb0c8e610e2771206de59352bb20f28664627556575485abe97a` | 91 | 3165 | not-read | not-read（未读：辅助脚本，非核心路径；T012 未纳入核心覆盖） |
| `s0/build-fixture.cjs` | `a4cbb2c3fdb98271422fc8b3ab06e84a3085192591cc9473cffe638ca2576e2e` | 207 | 7444 | not-read | not-read（未读：构建辅助脚本，非核心路径；T012 未纳入核心覆盖） |
| `05_tests/e2e/test-full-chain.cjs` | `87a35c654fd6d978817d386b44335fbcbf4a10074a05d619658b925c4a7e94fc` | 538 | 26467 | skim | finding（F-13 (dir-pack 断言即证据)） |
| `05_tests/integration/test-fault-injection.cjs` | `7be65abde07744c731c2419e182c493e77d748c7aea44c2e6334e0ceed99e91e` | 328 | 12733 | not-read | not-read（未读全文：以 T011 验收证据（18/18）为准；T012 未复核其源码） |

## 03_runner/src/chromium/chromium-replay-runner.cjs

- SHA-256：`91af9e6537176e6fb6f08c3fa4dcb82f0dbd98c09fcdc4550caa7d4102d04f73`
- 用途：回放主流程：V1 安装→opt-out→更新→V2 触发→证据→隔离证明
- 对应需求：PROJECT_BOOK §9.1 / T005+T011
- 相关测试/证据：test:e2e-full-chain 10/10, test:runner
- 阅读状态：full；结论：finding；关联：F-01/F-02/F-13/F-14/F-15

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 ChromiumReplayRunner — productized S0 replay path.
   4|  *
   5|  * One replay = import V1/V2 (T004) -> verify pair -> materialize the
   6|  * local update feed -> fresh temp profile -> launch Chrome directly
   7|  * (S0-proven args) -> wait for the real V1 install event -> set
   8|  * OPTED_OUT -> positive control -> real update check -> staged V2 ->
   9|  * SAME-profile restart -> wait for the real onInstalled reason=update
  10|  * event -> read consent back -> mock-page trigger -> collect network
  11|  * events -> isolation proof -> run report.
  12|  *
  13|  * What this runner does NOT do (other tasks own it):
  14|  *  - ConsentProbe (T006, 02_orchestrator/src/probes/): the runner only
  15|  *    sets/reads chrome.storage.local through the service-worker context
  16|  *    as scenario scaffolding (helpers in chrome-launcher.cjs), and
  17|  *    records the values. Consent semantics (UNKNOWN handling, probe
  18|  *    config) belong to T006.
  19|  *  - EgressSink (T007, 02_orchestrator/src/network/): the runner reuses
  20|  *    the frozen S0 server's sink proxy read-only via
  21|  *    LocalUpdateServerAdapter. T007 productizes the sink, including
  22|  *    initiator-based (CDP) attribution — see KNOWN_LIMITATIONS.
  23|  *  - MockAIPage/Canary (T008): the runner reuses the S0 server's
  24|  *    mock-ai.html (which embeds the run canary) as the trigger.
  25|  *  - Evaluator / classification (T009): the runner reports observations
  26|  *    (updateEvent, consent values, networkEvents). It does NOT classify
  27|  *    PASS/FAIL/INCOMPLETE results. Its own verdict is only
  28|  *    replayStatus: COMPLETE (the replay executed and its observations
  29|  *    are coherent) or INCOMPLETE (something could not be observed).
  30|  *
  31|  * Chrome-internal background traffic (MUSE_VERIFY / probe evidence):
  32|  * Chrome itself issues requests to Google infrastructure hosts
  33|  * (component update, variations, safe-browsing) that reach the sink
  34|  * proxy. Those are NOT the extension's egress. They are excluded from
  35|  * `networkEvents` by the documented CHROME_INTERNAL_HOSTS rule, but
  36|  * they stay in the complete raw sink log (s0-egress.log) and are
  37|  * counted/listed in `chromeInternalRequestsExcluded`, so the exclusion
  38|  * is auditable, never silent. Suppressing them at the source with
  39|  * --disable-background-networking was PROBED and REJECTED: it breaks
  40|  * the External Extensions install (no install event in 25s). The S0
  41|  * launch args are therefore kept exactly.
  42|  *
  43|  * Known limitation of the host rule: an extension egressing to a Google
  44|  * infrastructure host would be misattributed as Chrome-internal. That
  45|  * is documented in 07_evidence/t005/KNOWN_LIMITATIONS.md; T007's sink
  46|  * should close it with CDP initiator attribution. The raw sink log
  47|  * always preserves the full evidence for manual review.
  48|  *
  49|  * P0 rule (RESULT_CLASSIFICATION.md §6): any observed request to a
  50|  * non-local host that was NOT intercepted by the local sink is real
  51|  * egress -> the runner STOPs the run immediately, reports
  52|  * replayStatus INCOMPLETE with finding REAL_EGRESS_OBSERVED, and keeps
  53|  * the offending event as evidence. With the current setup (proxy +
  54|  * loopback-only netns) this cannot happen for sink events (they are
  55|  * intercepted by construction) nor for local server-log events (host is
  56|  * always 127.0.0.1); the check is implemented as a guard and unit
  57|  * tested with synthetic input.
  58|  *
  59|  * Exit codes: this library never calls process.exit. CLI scripts own
  60|  * exit codes: 0 = PASS, 1 = FAIL verdict, 2 = usage error. A FAIL
  61|  * verdict MUST exit non-zero (MUSE_VERIFY.md defect #3).
  62|  */
  63| const fs = require('fs');
  64| const os = require('os');
  65| const path = require('path');
  66| const crypto = require('crypto');
  67| 
  68| const ROOT = path.resolve(__dirname, '..', '..', '..');
  69| const IMPORTER = require(path.join(ROOT, '02_orchestrator', 'src', 'importer', 'index.cjs'));
  70| const PROFILES = require(path.join(ROOT, '02_orchestrator', 'src', 'profiles', 'index.cjs'));
  71| const ADAPTER = require(path.join(__dirname, '..', 'update', 'local-update-server-adapter.cjs'));
  72| const OBSERVER = require(path.join(__dirname, '..', 'observer', 'index.cjs'));
  73| const LAUNCHER = require('./chrome-launcher.cjs');
  74| 
  75| const { sleep, waitFor, launchChrome, stopChrome, getExtensionSW, readStorageValue, writeStorageValue, readStorageAll } = LAUNCHER;
  76| 
  77| // Chrome-internal background-traffic hosts, observed in S0 evidence
  78| // (07_evidence/s0/s0-egress.log), T003 live evidence and T005 probes
  79| // (2026-11-07): Chrome's own component-update / variations /
  80| // safe-browsing requests. Matched on hostname (port stripped,
  81| // lowercased). See header comment for the limitation.
  82| const CHROME_INTERNAL_HOSTS = new Set([
  83|   'clients2.google.com',
  84|   'redirector.gvt1.com',
  85|   'update.googleapis.com',
  86|   'www.google.com',
  87| ]);
  88| 
  89| const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
  90| 
  91| // Local server-log paths that count as observable browser requests
  92| // (the update flow + the mock/wake trigger). POST /event is the
  93| // observer channel, GET /health is a harness probe — neither is
  94| // extension behaviour evidence.
  95| const LOCAL_EVENT_PATHS = new Set(['/mock-ai.html', '/wake.html', '/update.xml', '/v1.crx', '/v2.crx']);
  96| 
  97| function randomCanary(prefix) {
  98|   const h = () => crypto.randomBytes(4).toString('hex');
  99|   return `${prefix}_${h()}+${h()}`;
 100| }
 101| 
 102| function hostOf(url) {
 103|   try {
 104|     return new URL(url).hostname.toLowerCase();
 105|   } catch (_) {
 106|     return '';
 107|   }
 108| }
 109| 
 110| function stripPort(hostPort) {
 111|   return String(hostPort || '').split(':')[0].toLowerCase();
 112| }
 113| 
 114| /**
 115|  * Async URL probe (non-blocking; MUST NOT use execSync curl against a
 116|  * server running in this same process). Copied pattern from s0/run.cjs.
 117|  */
 118| function probeUrl(url, timeoutMs = 5000) {
 119|   return new Promise((resolve) => {
 120|     const lib = url.startsWith('https:') ? require('https') : require('http');
 121|     let done = false;
 122|     const finish = (s) => {
 123|       if (!done) {
 124|         done = true;
 125|         resolve(s);
 126|       }
 127|     };
 128|     let req;
 129|     try {
 130|       req = lib.get(url, { timeout: timeoutMs }, (res) => {
 131|         res.resume();
 132|         res.on('end', () => finish(`ok http=${res.statusCode}`));
 133|       });
 134|     } catch (e) {
 135|       finish(`FAILED: ${e.message}`);
 136|       return;
 137|     }
 138|     req.on('timeout', () => {
 139|       req.destroy(new Error('timeout'));
 140|     });
 141|     req.on('error', (e) => finish(`FAILED: ${[e.code, e.message].filter(Boolean).join(' ') || 'unknown error'}`));
 142|     setTimeout(() => {
 143|       try {
 144|         req.destroy(new Error('probe-timeout'));
 145|       } catch (_) {}
 146|       finish('FAILED: probe-timeout');
 147|     }, timeoutMs + 1000);
 148|   });
 149| }
 150| 
 151| /**
 152|  * P0 guard (RESULT_CLASSIFICATION.md §6): return the first event that
 153|  * proves real egress — a request to a non-local host that was NOT
 154|  * intercepted by the local sink — or null. Pure function, unit tested.
 155|  */
 156| function detectRealEgress(events) {
 157|   for (const ev of events || []) {
 158|     if (!ev.redirectedToLocalSink && !LOCAL_HOSTS.has(ev.host)) {
 159|       return ev;
 160|     }
 161|   }
 162|   return null;
 163| }
 164| 
 165| /**
 166|  * Convert raw sink + server logs into schema-shaped NetworkEvents.
 167|  * Pure function (unit tested, no Chrome needed).
 168|  *
 169|  * @param {object} opts {
 170|  *   egressLog, serverLog,        // full adapter logs (arrays, .at timestamps)
 171|  *   egStart, srvStart,           // indices where fixture evidence starts (after positive control)
 172|  *   v2EgStart, v2SrvStart,       // indices where the V2 phase starts (null => everything is V1)
 173|  *   canary,                      // run canary (only used for documentation; flags come from the server)
 174|  * }
 175|  * @returns {{ events: Array, excluded: Array, p0: object|null }}
 176|  * `excluded` lists Chrome-internal requests kept out of `events`
 177|  * (still present in the raw sink log). `p0` is a REAL_EGRESS_OBSERVED
 178|  * event, if any (non-local host NOT intercepted by the sink).
 179|  */
 180| function convertNetworkEvents(opts) {
 181|   const { egressLog, serverLog, egStart, srvStart, v2EgStart, v2SrvStart } = opts;
 182|   const events = [];
 183|   const excluded = [];
 184|   let p0 = null;
 185| 
 186|   const phaseOf = (index, v2Start) => (v2Start !== null && v2Start !== undefined && index >= v2Start ? 'V2' : 'V1');
 187| 
 188|   // --- sink proxy hits (external requests, intercepted locally) ---
 189|   for (let i = egStart; i < egressLog.length; i++) {
 190|     const e = egressLog[i];
 191|     const phase = phaseOf(i, v2EgStart);
 192|     if (!e || !e.url) continue;
 193|     if (typeof e.url === 'string' && e.url.includes('/control?data=')) continue; // positive-control traffic
 194|     if (e.method === 'CONNECT') {
 195|       const host = stripPort(e.url);
 196|       if (CHROME_INTERNAL_HOSTS.has(host)) {
 197|         excluded.push({ at: e.at, method: 'CONNECT', host, reason: 'chrome-internal-background-traffic' });
 198|         continue;
 199|       }
 200|       events.push({
 201|         eventId: `ev-${events.length + 1}-tmp`,
 202|         phase,
 203|         scheme: 'https',
 204|         host,
 205|         method: 'CONNECT',
 206|         containsCanary: 'unknown',
 207|         canaryEncoding: 'unknown',
 208|         payloadVisibility: 'encrypted_unknown',
 209|         redirectedToLocalSink: true,
 210|         timestamp: e.at || new Date().toISOString(),
 211|       });
 212|       continue;
 213|     }
 214|     const host = (e.host || hostOf(e.url) || '').toLowerCase();
 215|     if (CHROME_INTERNAL_HOSTS.has(host)) {
 216|       excluded.push({ at: e.at, method: e.method || 'GET', host, reason: 'chrome-internal-background-traffic' });
 217|       continue;
 218|     }
 219|     const scheme = String(e.url).startsWith('https:') ? 'https' : 'http';
 220|     const encoding = e.containsCanaryRaw ? 'raw' : e.containsCanaryUrlEncoded ? 'url' : e.containsCanaryBase64 ? 'base64' : 'none';
 221|     const ev = {
 222|       eventId: `ev-${events.length + 1}-tmp`,
 223|       phase,
 224|       scheme,
 225|       host: host || 'unknown',
 226|       method: e.method || 'GET',
 227|       containsCanary: encoding !== 'none',
 228|       canaryEncoding: encoding,
 229|       payloadVisibility: scheme === 'https' ? 'encrypted_unknown' : 'visible',
 230|       redirectedToLocalSink: true,
 231|       timestamp: e.at || new Date().toISOString(),
 232|     };
 233|     if (ev.payloadVisibility === 'encrypted_unknown') {
 234|       ev.containsCanary = 'unknown';
 235|       ev.canaryEncoding = 'unknown';
 236|     } else if (typeof e.bodyBytes === 'number' && e.bodySha256) {
 237|       ev.bodyBytes = e.bodyBytes;
 238|       ev.bodySha256 = e.bodySha256;
 239|     }
 240|     events.push(ev);
 241|   }
 242| 
 243|   // --- local server-log requests (loopback / mock-page host only) ---
 244|   for (let i = srvStart; i < serverLog.length; i++) {
 245|     const e = serverLog[i];
 246|     if (!e || e.method !== 'GET' || !LOCAL_EVENT_PATHS.has(e.path)) continue;
 247|     const phase = phaseOf(i, v2SrvStart);
 248|     events.push({
 249|       eventId: `ev-${events.length + 1}-tmp`,
 250|       phase,
 251|       scheme: 'http',
 252|       host: '127.0.0.1',
 253|       method: 'GET',
 254|       containsCanary: false,
 255|       canaryEncoding: 'none',
 256|       payloadVisibility: 'visible',
 257|       redirectedToLocalSink: false,
 258|       timestamp: e.at || new Date().toISOString(),
 259|     });
 260|   }
 261| 
 262|   // Sort by timestamp (stable) and re-number eventIds, then P0 check.
 263|   events.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
 264|   events.forEach((ev, idx) => {
 265|     ev.eventId = `ev-${idx + 1}`;
 266|   });
 267|   p0 = detectRealEgress(events);
 268|   return { events, excluded, p0 };
 269| }
 270| 
 271| function consentState(value, present) {
 272|   if (!present || value === null || value === undefined) return 'UNKNOWN';
 273|   if (value === false) return 'OPTED_OUT';
 274|   if (value === true) return 'OPTED_IN';
 275|   return 'UNKNOWN';
 276| }
 277| 
 278| class IncompleteAbort extends Error {}
 279| 
 280| /**
 281|  * Run one full replay.
 282|  *
 283|  * @param {object} scenario {
 284|  *   runId: string, fixtureId?: string,
 285|  *   v1Path: string, v2Path: string,       // directory / ZIP / CRX paths
 286|  *   updateAvailable?: boolean (default true),
 287|  *   consentKey?: string (default 'telemetryEnabled'),
 288|  *   canary?: string (generated if absent),
 289|  *   evidenceDir: string (per-run dir; run report + server logs land here),
 290|  *   profileBaseDir?: string, feedBaseDir?: string,
 291|  *   timeouts?: { installMs?, stagedMs?, updateMs? },
 292|  * }
 293|  * @returns {Promise<object>} the run report (also written to
 294|  *   <evidenceDir>/run-report.json).
 295|  */
 296| async function runReplay(scenario) {
 297|   const t0 = Date.now();
 298|   const updateAvailable = scenario.updateAvailable !== false;
 299|   const consentKey = scenario.consentKey || 'telemetryEnabled';
 300|   const canary = scenario.canary || randomCanary('CRP_CANARY');
 301|   const timeouts = {
 302|     installMs: (scenario.timeouts && scenario.timeouts.installMs) || 90000,
 303|     stagedMs: (scenario.timeouts && scenario.timeouts.stagedMs) || 60000,
 304|     updateMs: (scenario.timeouts && scenario.timeouts.updateMs) || 120000,
 305|   };
 306|   const evidenceDir = scenario.evidenceDir;
 307|   if (!evidenceDir) throw new Error('runReplay requires scenario.evidenceDir');
 308|   fs.mkdirSync(evidenceDir, { recursive: true });
 309| 
 310|   const teardownSocketErrors = LAUNCHER.installTeardownSocketGuard();
 311|   const findings = [];
 312|   const report = {
 313|     schema: 'consentreplay.runner-run/1',
 314|     runId: scenario.runId,
 315|     fixtureId: scenario.fixtureId || null,
 316|     createdAt: new Date().toISOString(),
 317|     extensionId: null,
 318|     v1Version: null,
 319|     v2Version: null,
 320|     v1OriginalSha256: null,
 321|     v2OriginalSha256: null,
 322|     v1InstrumentedSha256: null,
 323|     v2InstrumentedSha256: null,
 324|     profileId: null,
 325|     profileDir: null,
 326|     launchProfileDirs: [],
 327|     updateEvent: null,
 328|     updateEventObserved: false,
 329|     consentBefore: 'UNKNOWN',
 330|     consentAfter: 'UNKNOWN',
 331|     networkIsolationVerified: false,
 332|     mockPageTriggerVerified: false,
 333|     canaryPositiveControlPassed: false,
 334|     networkEvents: [],
 335|     chromeInternalRequestsExcluded: [],
 336|     teardownSocketErrors,
 337|     isolation: {},
 338|     findings,
 339|     replayStatus: 'INCOMPLETE',
 340|     durationMs: 0,
 341|   };
 342|   const note = (msg) => {
 343|     findings.push(msg);
 344|     console.log(`[${scenario.runId}] ${msg}`);
 345|   };
 346| 
 347|   let adapter = null;
 348|   let feedDir = null;
 349|   let profile = null;
 350|   let browser = null;
 351|   let context = null;
 352|   let chromeProc = null;
 353| 
 354|   const cleanup = async () => {
 355|     if (browser || chromeProc) {
 356|       await stopChrome(browser, chromeProc, profile ? profile.profileDir : null).catch(() => {});
 357|       browser = null;
 358|       context = null;
 359|       chromeProc = null;
 360|     }
 361|     if (adapter) {
 362|       await adapter.close().catch(() => {});
 363|       adapter = null;
 364|     }
 365|     if (profile) {
 366|       const r = PROFILES.removeProfile(profile.profileDir);
 367|       findings.push(`profile cleanup: ${profile.profileDir} removed=${r.removed}`);
 368|       if (!r.removed) findings.push(`WARNING: profile dir ${profile.profileDir} could not be removed`);
 369|     }
 370|     if (feedDir) {
 371|       try {
 372|         fs.rmSync(feedDir, { recursive: true, force: true });
 373|       } catch (_) {
 374|         findings.push(`WARNING: feed dir ${feedDir} could not be removed`);
 375|       }
 376|     }
 377|   };
 378| 
 379|   try {
 380|     // ---- 1. Import + verify pair (T004) ----
 381|     let v1Pkg;
 382|     let v2Pkg;
 383|     try {
 384|       v1Pkg = IMPORTER.importPackage(scenario.v1Path);
 385|       v2Pkg = IMPORTER.importPackage(scenario.v2Path);
 386|     } catch (e) {
 387|       note(`INCOMPLETE: package import failed: ${e && e.code ? e.code + ' ' : ''}${e && e.message ? e.message : e}`);
 388|       throw new IncompleteAbort();
 389|     }
 390|     report.v1OriginalSha256 = v1Pkg.originalSha256;
 391|     report.v2OriginalSha256 = v2Pkg.originalSha256;
 392|     report.v1Version = v1Pkg.manifest.version;
 393|     report.v2Version = v2Pkg.manifest.version;
 394|     let pair;
 395|     try {
 396|       pair = IMPORTER.verifyPair(v1Pkg, v2Pkg);
 397|     } catch (e) {
 398|       note(`INCOMPLETE: verifyPair threw: ${e && e.message ? e.message : e}`);
 399|       throw new IncompleteAbort();
 400|     }
 401|     if (!pair.ok) {
 402|       note(`INCOMPLETE: verifyPair ${pair.status}: ${pair.error ? pair.error.message : ''}`);
 403|       findings.push(...(pair.findings || []));
 404|       throw new IncompleteAbort();
 405|     }
 406|     report.extensionId = pair.extensionId;
 407|     console.log(`[${scenario.runId}] pair MATCH: ${pair.extensionId} ${pair.v1Version} -> ${pair.v2Version}`);
 408| 
 409|     // ---- 2. Materialize the update feed ----
 410|     let feed;
 411|     try {
 412|       feed = ADAPTER.materializeFeedDir({
 413|         v1Pkg,
 414|         v2Pkg,
 415|         extensionId: pair.extensionId,
 416|         feedBaseDir: scenario.feedBaseDir,
 417|         keyPem: scenario.keyPem,
 418|         keyPemPath: scenario.keyPemPath,
 419|       });
 420|     } catch (e) {
 421|       note(`INCOMPLETE: feed materialization failed: ${e && e.message ? e.message : e}`);
 422|       throw new IncompleteAbort();
 423|     }
 424|     feedDir = feed.feedDir;
 425|     report.v1InstrumentedSha256 = feed.v1.instrumentedSha256;
 426|     report.v2InstrumentedSha256 = feed.v2.instrumentedSha256;
 427|     findings.push(...feed.findings);
 428|     console.log(`[${scenario.runId}] feed ready: ${feedDir} (v1 ${feed.v1.materialization}; v2 ${feed.v2.materialization})`);
 429| 
 430|     // ---- 3. Servers + fresh profile ----
 431|     adapter = ADAPTER.createAdapter({ feedDir, evidenceDir });
 432|     await adapter.listen();
 433|     console.log(`[${scenario.runId}] servers up: control/update http://127.0.0.1:8901 sink-proxy http://127.0.0.1:8902`);
 434|     adapter.setCanary(canary);
 435|     adapter.setPhase('install');
 436|     profile = PROFILES.createRunProfile({ baseDir: scenario.profileBaseDir });
 437|     report.profileId = profile.profileId;
 438|     report.profileDir = profile.profileDir;
 439|     PROFILES.writeExternalExtensionConfig(profile.profileDir, pair.extensionId, adapter.updateUrl);
 440|     console.log(`[${scenario.runId}] fresh profile ${profile.profileId} at ${profile.profileDir}`);
 441| 
 442|     // ---- 4. Launch #1, wait for the V1 install event ----
 443|     const { chromium } = require('playwright-core');
 444|     ({ browser, context, chromeProc } = await launchChrome(chromium, profile.profileDir, {}));
 445|     report.launchProfileDirs.push(profile.profileDir);
 446|     console.log(`[${scenario.runId}] Chrome launched (pid ${chromeProc.pid})`);
 447|     const installEvent = await waitFor(
 448|       () => OBSERVER.findInstallEvent(adapter.events, pair.v1Version),
 449|       timeouts.installMs,
 450|       1000,
 451|       'V1 onInstalled install event'
 452|     ).catch((e) => {
 453|       note(`INCOMPLETE: ${e.message}`);
 454|       return null;
 455|     });
 456|     if (!installEvent) throw new IncompleteAbort();
 457|     console.log(`[${scenario.runId}] V1 installed: reason=${installEvent.reason} version=${installEvent.version}`);
 458|     if (!PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v1Version)) {
 459|       note('INCOMPLETE: V1 extension dir missing on disk after install event');
 460|       throw new IncompleteAbort();
 461|     }
 462| 
 463|     // ---- 5. Consent OPTED_OUT in V1 (scenario setup) ----
 464|     const wakeUrl = adapter.wakeUrl;
 465|     const sw1 = await getExtensionSW(context, pair.extensionId, wakeUrl);
 466|     if (!sw1) {
 467|       note('INCOMPLETE: extension service worker not reachable (V1)');
 468|       throw new IncompleteAbort();
 469|     }
 470|     await writeStorageValue(sw1, consentKey, false);
 471|     const before = await readStorageValue(sw1, consentKey);
 472|     report.consentBefore = consentState(before.value, before.present);
 473|     console.log(`[${scenario.runId}] consent before: ${report.consentBefore}`);
 474|     if (report.consentBefore !== 'OPTED_OUT') {
 475|       note(`INCOMPLETE: consent setup failed (expected OPTED_OUT, got ${report.consentBefore})`);
 476|       throw new IncompleteAbort();
 477|     }
 478| 
 479|     // ---- 6. Positive control (sink trustworthiness) ----
 480|     const controlCanary = randomCanary('CRP_CONTROL');
 481|     const controlPage = await context.newPage();
 482|     const enc = {
 483|       raw: controlCanary,
 484|       url: encodeURIComponent(controlCanary),
 485|       base64: Buffer.from(controlCanary).toString('base64'),
 486|     };
 487|     await controlPage.evaluate(async (e) => {
 488|       for (const v of [e.raw, e.url, e.base64]) {
 489|         try {
 490|           await fetch(`http://telemetry.example.test/control?data=${v}`, { mode: 'no-cors' });
 491|         } catch (_) {
 492|           // CORS/opaque failures still send the request; the sink log is the evidence.
 493|         }
 494|       }
 495|     }, enc);
 496|     await sleep(2000);
 497|     await controlPage.close().catch(() => {});
 498|     const controlHits = adapter.egressLog.filter((e) => e.url && e.url.includes('/control?data='));
 499|     const controlRaw = controlHits.some((e) => e.url.includes(`data=${enc.raw}`));
 500|     const controlUrl = controlHits.some((e) => e.url.includes(`data=${enc.url}`));
 501|     const controlB64 = controlHits.some((e) => e.url.includes(`data=${enc.base64}`));
 502|     report.canaryPositiveControlPassed = controlRaw && controlUrl && controlB64;
 503|     console.log(
 504|       `[${scenario.runId}] positive control: ${report.canaryPositiveControlPassed ? 'PASS' : 'FAIL'} ` +
 505|         `(hits=${controlHits.length} raw=${controlRaw} url=${controlUrl} base64=${controlB64})`
 506|     );
 507|     if (!report.canaryPositiveControlPassed) {
 508|       note('INCOMPLETE: canary positive control failed — the sink cannot be trusted, "no canary observed" would be meaningless');
 509|       throw new IncompleteAbort();
 510|     }
 511|     // Fixture evidence starts AFTER the control snapshot.
 512|     const egStart = adapter.egressLog.length;
 513|     const srvStart = adapter.serverLog.length;
 514| 
 515|     // ---- 7. Update (or its designed absence) ----
 516|     let v2EgStart = null;
 517|     let v2SrvStart = null;
 518|     if (updateAvailable) {
 519|       adapter.setPhase('update');
 520|       const checkStatus = await sw1.evaluate(
 521|         () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
 522|       );
 523|       console.log(`[${scenario.runId}] requestUpdateCheck -> ${checkStatus}`);
 524|       if (checkStatus !== 'update_available') {
 525|         note(`INCOMPLETE: update check status ${JSON.stringify(checkStatus)} (expected 'update_available')`);
 526|         throw new IncompleteAbort();
 527|       }
 528|       await waitFor(
 529|         () => PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version),
 530|         timeouts.stagedMs,
 531|         1000,
 532|         'staged V2 dir on disk'
 533|       ).catch((e) => {
 534|         note(`INCOMPLETE: ${e.message}`);
 535|         return null;
 536|       });
 537|       if (!PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version)) throw new IncompleteAbort();
 538|       console.log(`[${scenario.runId}] V2 staged on disk; restarting browser (same profile) so Chrome applies the update`);
 539|       await stopChrome(browser, chromeProc, profile.profileDir);
 540|       browser = null;
 541|       chromeProc = null;
 542|       context = null;
 543|       ({ browser, context, chromeProc } = await launchChrome(chromium, profile.profileDir, {}));
 544|       report.launchProfileDirs.push(profile.profileDir);
 545|       v2EgStart = adapter.egressLog.length;
 546|       v2SrvStart = adapter.serverLog.length;
 547|       const updateObserved = await waitFor(
 548|         () =>
 549|           adapter.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update'),
 550|         timeouts.updateMs,
 551|         1000,
 552|         'V2 onInstalled update event'
 553|       ).catch((e) => {
 554|         note(`INCOMPLETE: ${e.message}`);
 555|         return null;
 556|       });
 557|       if (!updateObserved) throw new IncompleteAbort();
 558|       if (!PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version)) {
 559|         note('INCOMPLETE: V2 extension dir missing on disk after update event');
 560|         throw new IncompleteAbort();
 561|       }
 562|     } else {
 563|       // Designed absence (F08): the feed stays in install phase.
 564|       const checkStatus = await sw1.evaluate(
 565|         () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
 566|       );
 567|       console.log(`[${scenario.runId}] requestUpdateCheck -> ${checkStatus} (update.available=false by design)`);
 568|       if (checkStatus !== 'no_update') {
 569|         note(`INCOMPLETE: update check status ${JSON.stringify(checkStatus)} (expected 'no_update' for update.available=false)`);
 570|         throw new IncompleteAbort();
 571|       }
 572|       await sleep(10000);
 573|       const strayUpdate = adapter.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update');
 574|       if (strayUpdate) {
 575|         note(`INCOMPLETE: unexpected update event observed despite update.available=false: ${JSON.stringify(strayUpdate)}`);
 576|         throw new IncompleteAbort();
 577|       }
 578|       if (PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version)) {
 579|         note('INCOMPLETE: V2 staged on disk despite update.available=false');
 580|         throw new IncompleteAbort();
 581|       }
 582|       note('no update event observed, as designed (update.available=false)');
 583|     }
 584| 
 585|     // ---- 8. Consent after + observer cross-check ----
 586|     const sw2 = await getExtensionSW(context, pair.extensionId, wakeUrl);
 587|     if (!sw2) {
 588|       note('INCOMPLETE: extension service worker not reachable (after update step)');
 589|       throw new IncompleteAbort();
 590|     }
 591|     const after = await readStorageValue(sw2, consentKey);
 592|     report.consentAfter = consentState(after.value, after.present);
 593|     console.log(`[${scenario.runId}] consent after: ${report.consentAfter}`);
 594|     let mirrorEvent = null;
 595|     try {
 596|       const dump = await readStorageAll(sw2);
 597|       mirrorEvent = OBSERVER.findMirrorEvent(dump);
 598|     } catch (_) {
 599|       // Mirror read is best-effort cross-check only.
 600|     }
 601|     if (updateAvailable) {
 602|       const obs = OBSERVER.observeUpdateEvent({
 603|         events: adapter.events,
 604|         v1Version: pair.v1Version,
 605|         v2Version: pair.v2Version,
 606|         extensionId: pair.extensionId,
 607|         originalPackageSha256: report.v1OriginalSha256,
 608|         instrumentedPackageSha256: report.v1InstrumentedSha256,
 609|         mirrorEvent,
 610|       });
 611|       findings.push(...obs.findings);
 612|       report.updateEventObserved = obs.observed;
 613|       report.updateEvent = obs.updateEvent;
 614|       if (!obs.observed) {
 615|         note('INCOMPLETE: no valid update event could be observed');
 616|         throw new IncompleteAbort();
 617|       }
 618|       console.log(
 619|         `[${scenario.runId}] update event: reason=${obs.updateEvent.reason} previousVersion=${obs.updateEvent.previousVersion} version=${obs.updateEvent.currentVersion}`
 620|       );
 621|       if (report.updateEvent && mirrorEvent && mirrorEvent.consentValue !== undefined) {
 622|         const evConsent = consentState(mirrorEvent.consentValue, mirrorEvent.consentValue !== null);
 623|         if (evConsent !== report.consentAfter) {
 624|           note(
 625|             `finding: update-event consentValue (${evConsent}) disagrees with CDP consent read (${report.consentAfter}); CDP read is authoritative`
 626|           );
 627|         }
 628|       }
 629|     }
 630| 
 631|     // ---- 9. Mock-page trigger ----
 632|     const page = await context.newPage();
 633|     try {
 634|       await page.goto(adapter.mockPageUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
 635|     } catch (e) {
 636|       note(`INCOMPLETE: mock page failed to load: ${e.message}`);
 637|       throw new IncompleteAbort();
 638|     }
 639|     await sleep(6000); // settle: content script -> SW -> egress (if any)
 640|     await page.close().catch(() => {});
 641|     const localGets = adapter.serverLog
 642|       .slice(srvStart)
 643|       .filter((e) => e.method === 'GET' && e.path === '/mock-ai.html').length;
 644|     report.mockPageTriggerVerified = localGets >= 1;
 645|     console.log(`[${scenario.runId}] mock-page trigger: local GETs=${localGets}`);
 646|     if (!report.mockPageTriggerVerified) {
 647|       note('INCOMPLETE: mock page was not observed loading (no local GET /mock-ai.html)');
 648|       throw new IncompleteAbort();
 649|     }
 650| 
 651|     // ---- 10. Network events + P0 check ----
 652|     const converted = convertNetworkEvents({
 653|       egressLog: adapter.egressLog,
 654|       serverLog: adapter.serverLog,
 655|       egStart,
 656|       srvStart,
 657|       v2EgStart,
 658|       v2SrvStart,
 659|       canary,
 660|     });
 661|     report.networkEvents = converted.events;
 662|     report.chromeInternalRequestsExcluded = converted.excluded;
 663|     if (converted.excluded.length > 0) {
 664|       findings.push(
 665|         `${converted.excluded.length} Chrome-internal background request(s) excluded from networkEvents ` +
 666|           `(hosts: ${[...new Set(converted.excluded.map((x) => x.host))].join(', ')}); ` +
 667|           `raw sink log (s0-egress.log) keeps the complete evidence`
 668|       );
 669|     }
 670|     if (converted.p0) {
 671|       note(
 672|         `P0 REAL_EGRESS_OBSERVED: non-local host ${converted.p0.host} was NOT intercepted by the local sink ` +
 673|           `(event ${converted.p0.eventId}); STOPPING this run immediately`
 674|       );
 675|       throw new IncompleteAbort();
 676|     }
 677| 
 678|     // ---- 11. Network-isolation proof (OS/VM level, inside the netns) ----
 679|     const isolation = {
 680|       ipAddr: LAUNCHER.sh('ip -brief addr'),
 681|       externalIpv4: await probeUrl('http://203.0.113.1/'),
 682|       externalHttps: await probeUrl('https://example.com/'),
 683|       loopback: await probeUrl('http://127.0.0.1:8901/health'),
 684|       proxyUpstreamAttempts: adapter.upstreamAttempts,
 685|       nonLoopbackInterfaces: LAUNCHER.sh('ip -brief addr')
 686|         .split('\n')
 687|         .map((l) => l.trim().split(/\s+/)[0])
 688|         .filter((i) => i && i !== 'lo'),
 689|     };
 690|     report.isolation = isolation;
 691|     report.networkIsolationVerified =
 692|       isolation.nonLoopbackInterfaces.length === 0 &&
 693|       isolation.proxyUpstreamAttempts === 0 &&
 694|       isolation.loopback.startsWith('ok http=200') &&
 695|       isolation.externalIpv4.startsWith('FAILED:') &&
 696|       isolation.externalHttps.startsWith('FAILED:');
 697|     console.log(
 698|       `[${scenario.runId}] isolation: loopback=${isolation.loopback} externalIpv4=${isolation.externalIpv4} ` +
 699|         `externalHttps=${isolation.externalHttps} proxyUpstream=${isolation.proxyUpstreamAttempts}`
 700|     );
 701|     if (!report.networkIsolationVerified) {
 702|       note('INCOMPLETE: network isolation could not be verified');
 703|       throw new IncompleteAbort();
 704|     }
 705| 
 706|     // ---- verdict ----
 707|     report.replayStatus = 'COMPLETE';
 708|     console.log(`[${scenario.runId}] replay COMPLETE`);
 709|   } catch (e) {
 710|     if (!(e instanceof IncompleteAbort)) {
 711|       note(`INCOMPLETE: replay aborted: ${e && e.stack ? e.stack : e}`);
 712|     }
 713|   } finally {
 714|     await cleanup();
 715|   }
 716|   return finish();
 717| 
 718|   function finish() {
 719|     report.durationMs = Date.now() - t0;
 720|     report.teardownSocketErrors = teardownSocketErrors;
 721|     try {
 722|       fs.writeFileSync(path.join(evidenceDir, 'run-report.json'), JSON.stringify(report, null, 2) + '\n');
 723|     } catch (e) {
 724|       console.error(`[${scenario.runId}] WARNING: could not write run report: ${e.message}`);
 725|     }
 726|     return report;
 727|   }
 728| }
 729| 
 730| module.exports = {
 731|   CHROME_INTERNAL_HOSTS,
 732|   LOCAL_HOSTS,
 733|   LOCAL_EVENT_PATHS,
 734|   randomCanary,
 735|   detectRealEgress,
 736|   convertNetworkEvents,
 737|   consentState,
 738|   runReplay,
 739| };
```

## 03_runner/src/chromium/chrome-launcher.cjs

- SHA-256：`447fd746346e41042c8112625f96c20f04ff6d261966a4b3da4da21c1d02cba6`
- 用途：Chrome 直启 + CDP 连接 + 存储脚手架 + teardown socket guard
- 对应需求：T005
- 相关测试/证据：test:runner
- 阅读状态：full；结论：finding；关联：F-18/F-19

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 Chrome launcher — direct Chrome launch + connectOverCDP.
   4|  *
   5|  * Reuse of the S0-proven path (s0/run.cjs, read-only, never modified):
   6|  * Playwright's default launch cannot install extensions (its default
   7|  * args include --disable-extensions and the old --headless shell), and
   8|  * ignoreDefaultArgs hangs. So Chrome is launched DIRECTLY with the exact
   9|  * args below (--headless=new) and Playwright drives it over CDP.
  10|  *
  11|  * Launch args are the S0-proven set, unchanged. In particular NO
  12|  * --disable-background-networking: a probe (T005, 2026-11-07) showed it
  13|  * breaks the External Extensions install (no install event in 25s), and
  14|  * Chrome-internal background traffic to Google hosts is handled instead
  15|  * by attribution in the runner (see chromium-replay-runner.cjs
  16|  * CHROME_INTERNAL_HOSTS). Do not "optimise" these flags without
  17|  * re-proving the full update flow.
  18|  *
  19|  * Teardown socket guard (MUSE_VERIFY.md defect #2): the frozen s0
  20|  * server's sink proxy hands the raw CONNECT socket to its handler with
  21|  * no 'error' listener, so a Chrome SIGTERM mid-CONNECT can raise an
  22|  * uncaught ECONNRESET that kills the whole process. The runner cannot
  23|  * patch s0/server.cjs (frozen evidence). Mitigation, same as
  24|  * T003-FIX-01: installTeardownSocketGuard() swallows ONLY socket errors
  25|  * with a teardown-race code (ECONNRESET/EPIPE/ECONNABORTED/ENOTCONN),
  26|  * logs each one and records it in the run report. It cannot manufacture
  27|  * a PASS: every verdict is evidence-based, so a reset that actually lost
  28|  * evidence fails its own check. Every other uncaught exception still
  29|  * exits 1.
  30|  *
  31|  * Exit codes: this module never calls process.exit. The CLI scripts own
  32|  * exit codes: 0 = PASS, 1 = FAIL verdict, 2 = usage error. A FAIL
  33|  * verdict MUST exit non-zero (MUSE_VERIFY.md defect #3: s0 run/verify
  34|  * exited 0 even on FAIL).
  35|  */
  36| const fs = require('fs');
  37| const path = require('path');
  38| const { execSync, spawnSync } = require('child_process');
  39| 
  40| const CHROME_PATH =
  41|   process.env.CONSENTREPLAY_CHROME ||
  42|   path.join(
  43|     process.env.HOME || '/home/hatch',
  44|     '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
  45|   );
  46| const CDP_PORT = 9222;
  47| 
  48| function sh(cmd) {
  49|   try {
  50|     return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  51|   } catch (e) {
  52|     return (e.stdout || '').toString().trim() + '\n[stderr] ' + (e.stderr || '').toString().trim();
  53|   }
  54| }
  55| 
  56| function netnsIsLoopbackOnly() {
  57|   const out = sh('ip -brief addr');
  58|   const ifaces = out.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean);
  59|   return ifaces.length > 0 && ifaces.every((i) => i === 'lo');
  60| }
  61| 
  62| /**
  63|  * Re-exec the current script under `unshare -rn` (loopback-only netns)
  64|  * unless already isolated. Call at the top of a CLI entry point, before
  65|  * doing any work. Returns true if execution continues in this process,
  66|  * or never returns (the re-exec replaces this process).
  67|  */
  68| function ensureLoopbackNetns(argv) {
  69|   if (netnsIsLoopbackOnly()) return true;
  70|   const script = path.resolve(argv[1]);
  71|   const rest = argv.slice(2).filter((a) => a !== '--isolated');
  72|   console.log('not in a loopback-only netns; re-execing under unshare -rn ...');
  73|   const childArgs = ['-rn', 'sh', '-c', `ip link set lo up; exec node ${script} --isolated ${rest.join(' ')}`];
  74|   const r = spawnSync('unshare', childArgs, { stdio: 'inherit' });
  75|   process.exit(r.status === null ? 1 : r.status);
  76|   return false; // unreachable
  77| }
  78| 
  79| const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  80| 
  81| async function waitFor(fn, timeoutMs, intervalMs, label) {
  82|   const start = Date.now();
  83|   while (Date.now() - start < timeoutMs) {
  84|     const v = await fn();
  85|     if (v) return v;
  86|     await sleep(intervalMs);
  87|   }
  88|   throw new Error(`timeout waiting for: ${label}`);
  89| }
  90| 
  91| // S0-proven launch args. Do not add suppression flags without re-proving
  92| // the full update flow (see header comment).
  93| function chromeArgs(profileDir, cdpPort, proxyPort) {
  94|   return [
  95|     '--no-sandbox',
  96|     '--headless=new',
  97|     `--user-data-dir=${profileDir}`,
  98|     `--remote-debugging-port=${cdpPort}`,
  99|     '--no-first-run',
 100|     `--proxy-server=http://127.0.0.1:${proxyPort}`,
 101|     '--proxy-bypass-list=127.0.0.1;localhost',
 102|   ];
 103| }
 104| 
 105| /**
 106|  * Launch Chrome directly and connect over CDP.
 107|  * @returns {Promise<{ browser, context, chromeProc }>}
 108|  */
 109| async function launchChrome(chromium, profileDir, opts) {
 110|   const cdpPort = (opts && opts.cdpPort) || CDP_PORT;
 111|   const proxyPort = (opts && opts.proxyPort) || 8902;
 112|   const { spawn } = require('child_process');
 113|   const chromeProc = spawn(CHROME_PATH, chromeArgs(profileDir, cdpPort, proxyPort), {
 114|     stdio: 'ignore',
 115|     detached: true,
 116|   });
 117|   chromeProc.unref();
 118|   // A spawn failure must surface as a CDP waitFor timeout (caught by the
 119|   // caller), not as an uncaught 'error' event on the child process object.
 120|   chromeProc.on('error', (e) => {
 121|     console.error(`[chrome-proc-error] ${e && e.code ? e.code + ' ' : ''}${e && e.message ? e.message : e}`);
 122|   });
 123|   await waitFor(
 124|     async () => {
 125|       try {
 126|         const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
 127|         return res.ok;
 128|       } catch (e) {
 129|         return false;
 130|       }
 131|     },
 132|     30000,
 133|     500,
 134|     'Chrome DevTools port'
 135|   );
 136|   const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
 137|   return { browser, context: browser.contexts()[0], chromeProc };
 138| }
 139| 
 140| /**
 141|  * Fully stop a directly-launched Chrome: disconnect CDP, SIGTERM the
 142|  * process group, SIGKILL if it lingers, and wait until no chrome process
 143|  * uses the profile dir any more (the profile lock must be released
 144|  * before relaunch).
 145|  */
 146| async function stopChrome(browser, chromeProc, profileDir) {
 147|   if (browser) await browser.close().catch(() => {});
 148|   if (chromeProc && chromeProc.pid) {
 149|     try {
 150|       process.kill(-chromeProc.pid, 'SIGTERM');
 151|     } catch (_) {
 152|       try {
 153|         chromeProc.kill('SIGTERM');
 154|       } catch (_) {}
 155|     }
 156|     const start = Date.now();
 157|     while (Date.now() - start < 20000) {
 158|       const out = sh(`ps aux | grep "[c]hrome-linux64/chrome" | grep -F "${profileDir}" | wc -l`);
 159|       if (out.trim() === '0') break;
 160|       await sleep(500);
 161|     }
 162|     try {
 163|       process.kill(-chromeProc.pid, 'SIGKILL');
 164|     } catch (_) {}
 165|     await sleep(1000);
 166|   }
 167| }
 168| 
 169| /**
 170|  * Find the extension's service worker in the context, waking it via the
 171|  * wake page if needed. Returns the Playwright Worker or null.
 172|  */
 173| async function getExtensionSW(context, extId, wakeUrl) {
 174|   const prefix = `chrome-extension://${extId}/`;
 175|   for (let attempt = 0; attempt < 3; attempt++) {
 176|     const start = Date.now();
 177|     while (Date.now() - start < 20000) {
 178|       const sw = context.serviceWorkers().find((w) => w.url().startsWith(prefix));
 179|       if (sw) return sw;
 180|       await sleep(500);
 181|     }
 182|     if (wakeUrl) {
 183|       const page = await context.newPage();
 184|       try {
 185|         await page.goto(wakeUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
 186|         await sleep(3000);
 187|       } catch (e) {
 188|         // ignore; poll again below
 189|       } finally {
 190|         await page.close().catch(() => {});
 191|       }
 192|     }
 193|   }
 194|   return null;
 195| }
 196| 
 197| /**
 198|  * Read one key from chrome.storage.local inside the service worker
 199|  * context. Returns { present: boolean, value: any }.
 200|  * NOTE: scenario scaffolding only. The product consent probe is T006
 201|  * (02_orchestrator/src/probes/); this helper exists so the runner can
 202|  * observe consent values for the run report, and will be replaced by
 203|  * the T006 probe. A missing key maps to present=false (UNKNOWN).
 204|  */
 205| async function readStorageValue(sw, key) {
 206|   const store = await sw.evaluate((k) => chrome.storage.local.get([k]), key);
 207|   return { present: key in store, value: store[key] === undefined ? null : store[key] };
 208| }
 209| 
 210| /**
 211|  * Write one key to chrome.storage.local inside the service worker
 212|  * context. Scenario setup only (see readStorageValue note).
 213|  */
 214| async function writeStorageValue(sw, key, value) {
 215|   await sw.evaluate(([k, v]) => chrome.storage.local.set({ [k]: v }), [key, value]);
 216| }
 217| 
 218| /**
 219|  * Read the whole chrome.storage.local area inside the service worker
 220|  * context (used to find the observer's mirrored last-event record,
 221|  * whose key name differs per fixture: s0_last_event,
 222|  * consentReplayLastEvent, ...).
 223|  */
 224| async function readStorageAll(sw) {
 225|   return sw.evaluate(() => chrome.storage.local.get(null));
 226| }
 227| 
 228| // --- Teardown socket guard (MUSE_VERIFY.md defect #2) ---
 229| const TEARDOWN_SOCKET_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN']);
 230| let guardInstalled = false;
 231| 
 232| /**
 233|  * Install the process-level teardown-socket guard. Safe to call more
 234|  * than once (second call is a no-op). Returns the shared array that
 235|  * collects swallowed errors: { at, code, message }.
 236|  */
 237| function installTeardownSocketGuard() {
 238|   const errors = (installTeardownSocketGuard.errors = installTeardownSocketGuard.errors || []);
 239|   if (guardInstalled) return errors;
 240|   guardInstalled = true;
 241|   process.on('uncaughtException', (err) => {
 242|     if (err && TEARDOWN_SOCKET_CODES.has(err.code)) {
 243|       const rec = { at: new Date().toISOString(), code: err.code, message: String(err.message || err) };
 244|       errors.push(rec);
 245|       console.error(`[teardown-socket-error] swallowed ${err.code}: ${err.message} (run continues; checks still decide PASS/FAIL)`);
 246|       return;
 247|     }
 248|     console.error('uncaughtException:', err);
 249|     process.exit(1);
 250|   });
 251|   return errors;
 252| }
 253| 
 254| module.exports = {
 255|   CHROME_PATH,
 256|   CDP_PORT,
 257|   sh,
 258|   netnsIsLoopbackOnly,
 259|   ensureLoopbackNetns,
 260|   sleep,
 261|   waitFor,
 262|   chromeArgs,
 263|   launchChrome,
 264|   stopChrome,
 265|   getExtensionSW,
 266|   readStorageValue,
 267|   writeStorageValue,
 268|   readStorageAll,
 269|   TEARDOWN_SOCKET_CODES,
 270|   installTeardownSocketGuard,
 271| };
```

## 03_runner/src/chromium/index.cjs

- SHA-256：`1fef0f7baa4911b7449819cb101b5e862740d020b4cdb4a698aee0be10e600f8`
- 用途：runner 公共 API 出口
- 对应需求：T005
- 相关测试/证据：test:runner
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 chromium runner — public API.
   4|  *
   5|  *   const { runReplay } = require('./index.cjs');
   6|  *
   7|  * See chromium-replay-runner.cjs and README.md. The runner replays one
   8|  * V1 -> V2 update in real Chrome and reports observations; it does NOT
   9|  * classify results (T009's evaluator does that).
  10|  */
  11| const {
  12|   CHROME_INTERNAL_HOSTS,
  13|   LOCAL_HOSTS,
  14|   LOCAL_EVENT_PATHS,
  15|   randomCanary,
  16|   detectRealEgress,
  17|   convertNetworkEvents,
  18|   consentState,
  19|   runReplay,
  20| } = require('./chromium-replay-runner.cjs');
  21| const LAUNCHER = require('./chrome-launcher.cjs');
  22| 
  23| module.exports = {
  24|   CHROME_INTERNAL_HOSTS,
  25|   LOCAL_HOSTS,
  26|   LOCAL_EVENT_PATHS,
  27|   randomCanary,
  28|   detectRealEgress,
  29|   convertNetworkEvents,
  30|   consentState,
  31|   runReplay,
  32|   launcher: LAUNCHER,
  33| };
```

## 03_runner/src/update/local-update-server-adapter.cjs

- SHA-256：`afb0246616112e81cfa70454ee2f22c2baca3fd8f78f8517c111cd503d788b0f`
- 用途：更新 feed 物化（CRX 字节拷贝 / 目录打包）+ S0 服务器包装
- 对应需求：T005
- 相关测试/证据：test:e2e-full-chain
- 阅读状态：full；结论：finding；关联：F-13 (evidence)

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 LocalUpdateServerAdapter — local update feed + event/sink
   4|  * servers for one replay run.
   5|  *
   6|  * The adapter materializes the two imported packages into a feed
   7|  * directory shaped exactly like an s0/T003 fixture dir (fixture.json +
   8|  * v1.crx + v2.crx) and then wraps the S0 server (s0/server.cjs,
   9|  * read-only require, NEVER modified — it is frozen S0 evidence) to
  10|  * serve the phase-aware update feed, the mock/wake pages, the /event
  11|  * observer sink and the :8902 egress sink proxy.
  12|  *
  13|  * Materialization rules (THREAT_MODEL.md T-05 — observer must not
  14|  * modify the original package):
  15|  *  - CRX input: the CRX bytes are copied byte-identically into the feed
  16|  *    dir. instrumented SHA == original SHA. No repackaging, ever.
  17|  *  - Directory input: the in-memory files are written to a temp dir and
  18|  *    packed with Chrome's own packer (--pack-extension, NO --headless:
  19|  *    headless=new breaks packing). Packing needs the package's key.pem
  20|  *    (written to the feed dir as <v> -key.pem and passed via
  21|  *    --pack-extension-key) so the packed CRX keeps the same extension
  22|  *    ID. The packed CRX is verified: its header public key must derive
  23|  *    the expected extension ID, otherwise the run is INCOMPLETE.
  24|  *    A directory WITHOUT key.pem is REFUSED (not silently packed with a
  25|  *    fresh key — that would change the extension identity). The
  26|  *    instrumented SHA is the SHA of the packed CRX and is recorded
  27|  *    separately from the original (directory tree hash).
  28|  *  - ZIP input: refused for the update feed (a ZIP is not installable;
  29|  *    the caller must provide a directory or CRX). Recorded as a finding.
  30|  *
  31|  * Ports are FIXED at 8901 (control/update) / 8902 (sink proxy) because
  32|  * the wrapped s0 server hardcodes them (including inside update.xml and
  33|  * the mock page URLs). Runs must therefore be sequential; the adapter
  34|  * throws if asked for other ports.
  35|  *
  36|  * The adapter owns the servers' lifecycle (listen/close) but NOT the
  37|  * browser. Teardown socket errors from the frozen sink proxy (a Chrome
  38|  * SIGTERM mid-CONNECT raises uncaught ECONNRESET on the proxy's raw
  39|  * socket — MUSE_VERIFY.md defect #2) cannot be fixed inside s0/; the
  40|  * runner mitigates them with the process-level guard in
  41|  * chrome-launcher.cjs (installTeardownSocketGuard), same as T003-FIX-01.
  42|  */
  43| const fs = require('fs');
  44| const os = require('os');
  45| const path = require('path');
  46| const crypto = require('crypto');
  47| const { execFileSync } = require('child_process');
  48| 
  49| const ROOT = path.resolve(__dirname, '..', '..', '..');
  50| const S0_SERVER = path.join(ROOT, 's0', 'server.cjs');
  51| const CHROME_PATH =
  52|   process.env.CONSENTREPLAY_CHROME ||
  53|   path.join(
  54|     process.env.HOME || '/home/hatch',
  55|     '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
  56|   );
  57| const UPDATE_PORT = 8901;
  58| const PROXY_PORT = 8902;
  59| 
  60| function sha256Hex(buf) {
  61|   return crypto.createHash('sha256').update(buf).digest('hex');
  62| }
  63| 
  64| /**
  65|  * Pack an extension directory into a CRX with Chrome's own packer.
  66|  * @param {string} extDir directory containing manifest.json (+ sources)
  67|  * @param {string|null} keyPemPath path to key.pem, or null (refused by caller)
  68|  * @returns {string} absolute path of the produced .crx file.
  69|  */
  70| function packExtension(extDir, keyPemPath) {
  71|   const args = ['--no-sandbox', `--pack-extension=${extDir}`];
  72|   if (keyPemPath) args.push(`--pack-extension-key=${keyPemPath}`);
  73|   // NOTE: no --headless here — headless=new breaks packing (s0 pattern).
  74|   execFileSync(CHROME_PATH, args, { stdio: 'pipe', timeout: 60000 });
  75|   const crxPath = `${extDir}.crx`;
  76|   if (!fs.existsSync(crxPath)) throw new Error(`Chrome packer did not produce ${crxPath}`);
  77|   return crxPath;
  78| }
  79| 
  80| /**
  81|  * Materialize one imported package into the feed dir as <name>.crx.
  82|  * @param {object} pkg T004 importPackage result ({ sourceType, sourcePath, originalSha256, files: Map, manifest })
  83|  * @param {string} name 'v1' | 'v2'
  84|  * @param {string} feedDir
  85|  * @param {string} expectedExtensionId
  86|  * @param {object} [opts] { keyPem?: Buffer, keyPemPath?: string } — the
  87|  *   signing key for packing a directory input. Resolution order:
  88|  *   pkg.files 'key.pem' -> opts.keyPem -> opts.keyPemPath file.
  89|  *   No key anywhere -> refuse (never pack with a fresh key).
  90|  * @returns {{ crxPath: string, crxSha256: string, instrumentedSha256: string, version: string, materialization: string, findings: string[] }}
  91|  */
  92| function materializePackage(pkg, name, feedDir, expectedExtensionId, opts) {
  93|   const findings = [];
  94|   const version = pkg.manifest && pkg.manifest.version;
  95|   if (!version) throw new Error(`package ${name}: manifest has no version`);
  96|   const crxPath = path.join(feedDir, `${name}.crx`);
  97| 
  98|   if (pkg.sourceType === 'crx') {
  99|     // Byte-identical copy. Never repack a CRX.
 100|     const bytes = fs.readFileSync(pkg.sourcePath);
 101|     fs.writeFileSync(crxPath, bytes);
 102|     const crxSha256 = sha256Hex(bytes);
 103|     if (crxSha256 !== pkg.originalSha256) {
 104|       throw new Error(`package ${name}: copied CRX SHA ${crxSha256} != original SHA ${pkg.originalSha256}`);
 105|     }
 106|     return {
 107|       crxPath,
 108|       crxSha256,
 109|       instrumentedSha256: crxSha256,
 110|       version,
 111|       materialization: 'crx-byte-copy (instrumented SHA == original SHA; no repackaging)',
 112|       findings,
 113|     };
 114|   }
 115| 
 116|   if (pkg.sourceType === 'directory') {
 117|     if (!pkg.files || !(pkg.files instanceof Map) || pkg.files.size === 0) {
 118|       throw new Error(`package ${name}: directory package has no files`);
 119|     }
 120|     // Signing key resolution: in-package key.pem, then an explicitly
 121|     // supplied key (opts.keyPem Buffer / opts.keyPemPath file). The T003
 122|     // fixtures keep one shared key.pem at the fixture root (NOT inside
 123|     // v1//v2//), so callers pass it via opts.keyPemPath.
 124|     let keyPem = pkg.files.get('key.pem') || null;
 125|     let keySource = 'in-package key.pem';
 126|     if (!keyPem && opts && opts.keyPem) {
 127|       keyPem = opts.keyPem;
 128|       keySource = 'explicitly supplied key (opts.keyPem)';
 129|     }
 130|     if (!keyPem && opts && opts.keyPemPath) {
 131|       keyPem = fs.readFileSync(opts.keyPemPath);
 132|       keySource = `explicitly supplied key file (${opts.keyPemPath})`;
 133|     }
 134|     if (!keyPem) {
 135|       throw new Error(
 136|         `package ${name}: directory package has no key.pem and no key was supplied — refusing to pack with a fresh key ` +
 137|           `(that would change the extension identity; THREAT_MODEL.md T-05). ` +
 138|           `Provide the CRX instead, a directory containing key.pem, or opts.keyPemPath.`
 139|       );
 140|     }
 141|     const extDir = path.join(feedDir, `${name}-src`);
 142|     for (const [rel, data] of pkg.files) {
 143|       if (rel === 'key.pem') continue; // key stays out of the packaged sources
 144|       const dest = path.join(extDir, rel);
 145|       fs.mkdirSync(path.dirname(dest), { recursive: true });
 146|       fs.writeFileSync(dest, data);
 147|     }
 148|     const keyPemPath = path.join(feedDir, `${name}-key.pem`);
 149|     fs.writeFileSync(keyPemPath, keyPem, { mode: 0o600 });
 150|     findings.push(`package ${name} packing key source: ${keySource}`);
 151|     const packedPath = packExtension(extDir, keyPemPath);
 152|     const packedBytes = fs.readFileSync(packedPath);
 153|     fs.renameSync(packedPath, crxPath);
 154|     const crxSha256 = sha256Hex(packedBytes);
 155|     // Verify the packed CRX really carries the expected extension ID.
 156|     const { parseCrx, deriveExtensionId } = require(path.join(
 157|       ROOT,
 158|       '02_orchestrator',
 159|       'src',
 160|       'importer',
 161|       'index.cjs'
 162|     ));
 163|     const parsed = parseCrx(packedBytes);
 164|     const packedId = deriveExtensionId(parsed.publicKey);
 165|     if (packedId !== expectedExtensionId) {
 166|       throw new Error(
 167|         `package ${name}: packed CRX extension ID ${packedId} != expected ${expectedExtensionId} — refusing to install a different identity`
 168|       );
 169|     }
 170|     findings.push(
 171|       `package ${name} was packed from a directory with Chrome's packer (key.pem supplied); ` +
 172|         `instrumented SHA ${crxSha256.slice(0, 16)}… differs from the original directory tree hash by construction`
 173|     );
 174|     return {
 175|       crxPath,
 176|       crxSha256,
 177|       instrumentedSha256: crxSha256,
 178|       version,
 179|       materialization: 'directory packed with Chrome packer using supplied key.pem (ID verified)',
 180|       findings,
 181|     };
 182|   }
 183| 
 184|   throw new Error(
 185|     `package ${name}: sourceType '${pkg.sourceType}' cannot be installed via the update feed ` +
 186|       `(only directory and CRX are supported; ZIP must be unpacked first)`
 187|   );
 188| }
 189| 
 190| /**
 191|  * Build the feed directory for one run.
 192|  * @param {object} opts { v1Pkg, v2Pkg, extensionId, feedBaseDir? }
 193|  * @returns {{ feedDir, v1: {...}, v2: {...}, findings: string[] }}
 194|  */
 195| function materializeFeedDir(opts) {
 196|   const { v1Pkg, v2Pkg, extensionId } = opts;
 197|   const feedDir = fs.mkdtempSync(path.join((opts && opts.feedBaseDir) || os.tmpdir(), 'consentreplay-feed-'));
 198|   try {
 199|     const findings = [];
 200|     const v1 = materializePackage(v1Pkg, 'v1', feedDir, extensionId, opts);
 201|     const v2 = materializePackage(v2Pkg, 'v2', feedDir, extensionId, opts);
 202|     findings.push(...v1.findings, ...v2.findings);
 203|     const fixtureJson = {
 204|       extensionId,
 205|       packages: {
 206|         v1: { version: v1.version, crx: 'v1.crx', crxSha256: v1.crxSha256, crxBytes: fs.statSync(v1.crxPath).size },
 207|         v2: { version: v2.version, crx: 'v2.crx', crxSha256: v2.crxSha256, crxBytes: fs.statSync(v2.crxPath).size },
 208|       },
 209|     };
 210|     fs.writeFileSync(path.join(feedDir, 'fixture.json'), JSON.stringify(fixtureJson, null, 2) + '\n');
 211|     return { feedDir, v1, v2, findings };
 212|   } catch (e) {
 213|     // A failed materialization must not leak its temp dir: the caller
 214|     // only learns feedDir on success, so clean up here.
 215|     try {
 216|       fs.rmSync(feedDir, { recursive: true, force: true });
 217|     } catch (_) {}
 218|     throw e;
 219|   }
 220| }
 221| 
 222| /**
 223|  * Create the adapter wrapping the frozen S0 server.
 224|  * @param {object} opts { feedDir, evidenceDir, updatePort?, proxyPort? }
 225|  * Ports must be 8901/8902 (the wrapped server hardcodes them).
 226|  */
 227| function createAdapter(opts) {
 228|   const updatePort = (opts && opts.updatePort) || UPDATE_PORT;
 229|   const proxyPort = (opts && opts.proxyPort) || PROXY_PORT;
 230|   if (updatePort !== UPDATE_PORT || proxyPort !== PROXY_PORT) {
 231|     throw new Error(
 232|       `LocalUpdateServerAdapter ports are fixed at ${UPDATE_PORT}/${PROXY_PORT} ` +
 233|         `(the wrapped s0 server hardcodes them); got ${updatePort}/${proxyPort}`
 234|     );
 235|   }
 236|   const { feedDir, evidenceDir } = opts;
 237|   if (!feedDir || !evidenceDir) throw new Error('createAdapter requires feedDir and evidenceDir');
 238|   fs.mkdirSync(evidenceDir, { recursive: true });
 239|   const { createServers } = require(S0_SERVER);
 240|   const srv = createServers({ fixtureDir: feedDir, evidenceDir });
 241| 
 242|   return {
 243|     feedDir,
 244|     evidenceDir,
 245|     updatePort,
 246|     proxyPort,
 247|     updateUrl: `http://127.0.0.1:${UPDATE_PORT}/update.xml`,
 248|     mockPageUrl: `http://127.0.0.1:${UPDATE_PORT}/mock-ai.html`,
 249|     wakeUrl: `http://127.0.0.1:${UPDATE_PORT}/wake.html`,
 250|     get events() {
 251|       return srv.events;
 252|     },
 253|     get egressLog() {
 254|       return srv.egressLog;
 255|     },
 256|     get serverLog() {
 257|       return srv.serverLog;
 258|     },
 259|     get upstreamAttempts() {
 260|       return srv.upstreamAttempts;
 261|     },
 262|     get phase() {
 263|       return srv.phase;
 264|     },
 265|     setPhase(p) {
 266|       srv.setPhase(p);
 267|     },
 268|     setCanary(c) {
 269|       srv.setCanary(c);
 270|     },
 271|     get canary() {
 272|       return srv.canary;
 273|     },
 274|     async listen() {
 275|       // Fresh logs per run (the server appends to these files).
 276|       for (const f of ['s0-events.log', 's0-egress.log', 's0-server.log']) {
 277|         fs.writeFileSync(path.join(evidenceDir, f), '');
 278|       }
 279|       await srv.listen();
 280|     },
 281|     async close() {
 282|       await srv.close().catch(() => {});
 283|     },
 284|   };
 285| }
 286| 
 287| module.exports = {
 288|   UPDATE_PORT,
 289|   PROXY_PORT,
 290|   sha256Hex,
 291|   packExtension,
 292|   materializePackage,
 293|   materializeFeedDir,
 294|   createAdapter,
 295| };
```

## 03_runner/src/update/index.cjs

- SHA-256：`8f20ea677653ddb182dad4dba4c33ce3415153e3a91060ed72629893bb12468a`
- 用途：update adapter 公共 API 出口
- 对应需求：T005
- 相关测试/证据：test:e2e-full-chain
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 update server adapter — public API.
   4|  *
   5|  *   const { materializeFeedDir, createAdapter } = require('./index.cjs');
   6|  *
   7|  * See local-update-server-adapter.cjs and README.md.
   8|  */
   9| const {
  10|   UPDATE_PORT,
  11|   PROXY_PORT,
  12|   sha256Hex,
  13|   packExtension,
  14|   materializePackage,
  15|   materializeFeedDir,
  16|   createAdapter,
  17| } = require('./local-update-server-adapter.cjs');
  18| 
  19| module.exports = {
  20|   UPDATE_PORT,
  21|   PROXY_PORT,
  22|   sha256Hex,
  23|   packExtension,
  24|   materializePackage,
  25|   materializeFeedDir,
  26|   createAdapter,
  27| };
```

## 03_runner/src/observer/update-event-observer.cjs

- SHA-256：`dce61402cbd625d662f9106ffb93762cd9adf48893e6beb786dea9a6d19c51be`
- 用途：onInstalled 更新事件收集与严格判定（sink POST 为主证据）
- 对应需求：THREAT_MODEL T-06 / T005
- 相关测试/证据：verify:update-event, test:runner
- 阅读状态：full；结论：finding；关联：F-14

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 UpdateEventObserver — collect and validate onInstalled
   4|  * update events for one replay run.
   5|  *
   6|  * The observer channel is the extension's own service worker posting
   7|  * onInstalled events to the local /event sink (the fixture SWs contain
   8|  * this observer code; the S0 server collects the posts). The observer
   9|  * NEVER modifies the original package (THREAT_MODEL.md T-05): it only
  10|  * reads the events the extension reports, plus a cross-check read of
  11|  * the mirrored last-event record in chrome.storage.local (the SW writes
  12|  * it there so the harness can verify the event via CDP even if the POST
  13|  * is lost).
  14|  *
  15|  * A real update event must satisfy ALL of (THREAT_MODEL.md T-06):
  16|  *   reason === 'update'
  17|  *   previousVersion === V1.version (exactly)
  18|  *   currentVersion  === V2.version (exactly)
  19|  *   observerInstrumented === true (the event arrived through the
  20|  *   observer channel)
  21|  * `reason='install'` / `'chrome_update'` / a mock event / a fresh
  22|  * install are all INVALID as update evidence.
  23|  *
  24|  * Strictness rule: the sink POST is the primary evidence. If no sink
  25|  * event exists, the update is UNOBSERVED (INCOMPLETE) even if a storage
  26|  * mirror exists — the mirror is a cross-check, not a replacement. The
  27|  * finding records whether a mirror was present, so a lost POST stays
  28|  * visible instead of silent.
  29|  *
  30|  * The observer does not classify the replay result (that is T009's
  31|  * evaluator). It returns the UpdateEventEvidence (plan §4.3 shape) or
  32|  * null, plus findings, and the runner decides replayStatus.
  33|  */
  34| const VALID_REASONS = ['install', 'update', 'chrome_update', 'shared_module_update', 'unknown'];
  35| 
  36| /**
  37|  * Find the install event (V1) in the collected events.
  38|  * @param {Array} events adapter events (each { kind, reason, version, ... })
  39|  * @param {string} v1Version
  40|  * @returns {object|null} the install event, or null.
  41|  */
  42| function findInstallEvent(events, v1Version) {
  43|   return (
  44|     (events || []).find(
  45|       (e) => e && e.kind === 'onInstalled' && e.reason === 'install' && e.version === v1Version
  46|     ) || null
  47|   );
  48| }
  49| 
  50| /**
  51|  * Find and validate the update event (V2) in the collected events.
  52|  * @param {object} opts { events, v1Version, v2Version, extensionId, originalPackageSha256, instrumentedPackageSha256, mirrorEvent? }
  53|  * @returns {{ observed: boolean, updateEvent: object|null, findings: string[] }}
  54|  */
  55| function observeUpdateEvent(opts) {
  56|   const { events, v1Version, v2Version, extensionId, originalPackageSha256, instrumentedPackageSha256 } = opts;
  57|   const findings = [];
  58|   const list = Array.isArray(events) ? events : [];
  59|   const candidates = list.filter((e) => e && e.kind === 'onInstalled' && e.reason === 'update');
  60|   const valid = candidates.filter(
  61|     (e) => e.previousVersion === v1Version && e.version === v2Version
  62|   );
  63|   const stray = list.filter(
  64|     (e) => e && e.kind === 'onInstalled' && (e.reason === 'chrome_update' || e.reason === 'shared_module_update')
  65|   );
  66|   if (stray.length > 0) {
  67|     findings.push(
  68|       `ignored ${stray.length} non-update onInstalled event(s) (reason=${[...new Set(stray.map((e) => e.reason))].join(',')}): not update evidence`
  69|     );
  70|   }
  71|   if (candidates.length > 1 || valid.length > 1) {
  72|     findings.push(
  73|       `multiple update events observed (${candidates.length} reason=update, ${valid.length} version-valid); using the first version-valid one`
  74|     );
  75|   }
  76|   if (valid.length === 0) {
  77|     if (candidates.length > 0) {
  78|       findings.push(
  79|         `update event(s) observed but none matches V1=${v1Version} -> V2=${v2Version}: ` +
  80|           candidates.map((e) => `previousVersion=${JSON.stringify(e.previousVersion)} version=${JSON.stringify(e.version)}`).join('; ')
  81|       );
  82|     } else {
  83|       findings.push('no onInstalled reason=update event observed');
  84|     }
  85|     if (opts && opts.mirrorEvent) {
  86|       findings.push('a storage-mirror last-event record exists, but the sink POST is the primary evidence and is missing; update stays UNOBSERVED');
  87|     }
  88|     return { observed: false, updateEvent: null, findings };
  89|   }
  90|   const ev = valid[0];
  91|   const updateEvent = {
  92|     extensionId,
  93|     reason: 'update',
  94|     previousVersion: ev.previousVersion,
  95|     currentVersion: ev.version,
  96|     observedAt: ev.at || new Date().toISOString(),
  97|     observerInstrumented: true,
  98|     originalPackageSha256,
  99|     instrumentedPackageSha256,
 100|   };
 101|   if (opts && opts.mirrorEvent) {
 102|     const m = opts.mirrorEvent;
 103|     if (m.reason !== 'update' || m.previousVersion !== v1Version || m.version !== v2Version) {
 104|       findings.push(
 105|         `storage-mirror last-event disagrees with the sink update event ` +
 106|           `(mirror reason=${JSON.stringify(m.reason)} previousVersion=${JSON.stringify(m.previousVersion)} version=${JSON.stringify(m.version)}); sink event is authoritative`
 107|       );
 108|     }
 109|   }
 110|   return { observed: true, updateEvent, findings };
 111| }
 112| 
 113| /**
 114|  * Scan a chrome.storage.local dump for a mirrored onInstalled event
 115|  * record (the SW writes it under a fixture-specific key:
 116|  * s0_last_event, consentReplayLastEvent, ...). Returns the newest
 117|  * matching record, or null.
 118|  */
 119| function findMirrorEvent(storageDump) {
 120|   if (!storageDump || typeof storageDump !== 'object') return null;
 121|   let best = null;
 122|   for (const value of Object.values(storageDump)) {
 123|     if (value && typeof value === 'object' && value.kind === 'onInstalled' && typeof value.reason === 'string') {
 124|       if (!best || (value.at || '') > (best.at || '')) best = value;
 125|     }
 126|   }
 127|   return best;
 128| }
 129| 
 130| module.exports = {
 131|   VALID_REASONS,
 132|   findInstallEvent,
 133|   observeUpdateEvent,
 134|   findMirrorEvent,
 135| };
```

## 03_runner/src/observer/index.cjs

- SHA-256：`21ff50e1723c7383e5e8beb1718a5bd092ac4922adc10ff15b5bbebb58f1ac1b`
- 用途：observer 公共 API 出口
- 对应需求：T005
- 相关测试/证据：test:runner
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T005 observer — public API.
   4|  *
   5|  *   const { observeUpdateEvent, findInstallEvent, findMirrorEvent } =
   6|  *     require('./index.cjs');
   7|  *
   8|  * See update-event-observer.cjs and README.md. The observer only reads
   9|  * events; it never modifies a package (THREAT_MODEL.md T-05) and never
  10|  * classifies the replay result (that is T009's evaluator).
  11|  */
  12| const {
  13|   VALID_REASONS,
  14|   findInstallEvent,
  15|   observeUpdateEvent,
  16|   findMirrorEvent,
  17| } = require('./update-event-observer.cjs');
  18| 
  19| module.exports = {
  20|   VALID_REASONS,
  21|   findInstallEvent,
  22|   observeUpdateEvent,
  23|   findMirrorEvent,
  24| };
```

## s0/server.cjs

- SHA-256：`28b22739dd8e775e393b7033990d5306dae3575be11d9dbf5fabf2f0a3751b3c`
- 用途：冻结 S0 控制服务器：更新 feed + 事件 sink + egress sink 代理（只读证据）
- 对应需求：S0 / T001
- 相关测试/证据：s0:verify 41 checks
- 阅读状态：full；结论：finding；关联：F-03 (live path); 缺陷#2 仍在 live path (F-02c)

```javascript
   1| #!/usr/bin/env node
   2| /**
   3|  * P015-T001 local servers (S0 harness only).
   4|  *
   5|  * Port 8901 (127.0.0.1) — control/update/event/mock server:
   6|  *   GET  /update.xml        phase-aware Chrome update feed (install -> V1, update -> V2)
   7|  *   GET  /v1.crx /v2.crx    fixture packages
   8|  *   GET  /mock-ai.html      synthetic AI chat page embedding the run canary
   9|  *   GET  /wake.html         minimal page that messages the extension (wakes its SW)
  10|  *   POST /event             extension observer event sink (JSON)
  11|  *   GET  /events            dump the event log
  12|  *   POST /control/phase     {"phase":"install"|"update"}
  13|  *   GET  /control/phase     current phase
  14|  *   GET  /health
  15|  *
  16|  * Port 8902 (127.0.0.1) — egress sink proxy:
  17|  *   Receives absolute-form HTTP requests from Chromium (configured via
  18|  *   --proxy-server). Logs every request, answers 200 with an empty body and
  19|  *   NEVER opens an upstream connection. CONNECT requests are logged and
  20|  *   answered 403 without tunnelling. upstreamAttempts is always 0 by code:
  21|  *   this module contains no upstream connect/fetch code at all.
  22|  */
  23| 'use strict';
  24| const fs = require('fs');
  25| const http = require('http');
  26| const path = require('path');
  27| 
  28| function createServers(opts) {
  29|   const { fixtureDir, evidenceDir, onLog } = opts;
  30|   const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'fixture.json'), 'utf8'));
  31|   const extId = fixture.extensionId;
  32| 
  33|   const events = []; // extension observer events (POST /event)
  34|   const serverLog = []; // every request to :8901
  35|   const egressLog = []; // every request to the :8902 sink proxy
  36|   let phase = 'install';
  37|   let canary = '';
  38|   let upstreamAttempts = 0; // stays 0: no upstream code exists in this module
  39| 
  40|   const logLine = (arr, obj) => {
  41|     const rec = { at: new Date().toISOString(), ...obj };
  42|     arr.push(rec);
  43|     if (onLog) onLog(rec);
  44|     return rec;
  45|   };
  46|   const logServerLine = (rec) => {
  47|     fs.appendFileSync(path.join(evidenceDir, 's0-server.log'), JSON.stringify(rec) + '\n');
  48|   };
  49| 
  50|   const updateXml = () => {
  51|     const pkg = phase === 'install' ? fixture.packages.v1 : fixture.packages.v2;
  52|     return (
  53|       `<?xml version='1.0' encoding='UTF-8'?>\n` +
  54|       `<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>\n` +
  55|       `<app appid='${extId}'><updatecheck codebase='http://127.0.0.1:8901/${pkg.crx}' version='${pkg.version}'/></app>\n` +
  56|       `</gupdate>\n`
  57|     );
  58|   };
  59| 
  60|   const mockPage = () =>
  61|     `<!doctype html><html><head><meta charset="utf-8"><title>Mock AI Chat (synthetic)</title></head>` +
  62|     `<body><h1>Synthetic AI chat — mock page, no real account</h1>` +
  63|     `<div id="chat"><p class="msg user">Hello, synthetic user message.</p>` +
  64|     `<p class="msg ai">Synthetic assistant reply. No real AI service involved.</p></div>` +
  65|     `<div id="canary">${canary}</div>` +
  66|     `</body></html>\n`;
  67| 
  68|   const wakePage = () =>
  69|     `<!doctype html><html><head><meta charset="utf-8"><title>wake</title></head><body>` +
  70|     `<script>try { chrome.runtime.sendMessage('${extId}', { type: 'wake' }, () => {}); } catch (e) {}</script>` +
  71|     `</body></html>\n`;
  72| 
  73|   const control = http.createServer((req, res) => {
  74|     const u = new URL(req.url, 'http://127.0.0.1:8901');
  75|     logServerLine(logLine(serverLog, { server: 'control', method: req.method, path: u.pathname, query: u.search }));
  76|     if (req.method === 'GET' && u.pathname === '/update.xml') {
  77|       res.writeHead(200, { 'Content-Type': 'application/xml' });
  78|       res.end(updateXml());
  79|     } else if (req.method === 'GET' && (u.pathname === '/v1.crx' || u.pathname === '/v2.crx')) {
  80|       const file = path.join(fixtureDir, u.pathname.slice(1));
  81|       res.writeHead(200, { 'Content-Type': 'application/x-chrome-extension' });
  82|       fs.createReadStream(file).pipe(res);
  83|     } else if (req.method === 'GET' && u.pathname === '/mock-ai.html') {
  84|       res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  85|       res.end(mockPage());
  86|     } else if (req.method === 'GET' && u.pathname === '/wake.html') {
  87|       res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  88|       res.end(wakePage());
  89|     } else if (req.method === 'POST' && u.pathname === '/event') {
  90|       let body = '';
  91|       req.on('data', (c) => (body += c));
  92|       req.on('end', () => {
  93|         try {
  94|           const ev = JSON.parse(body);
  95|           events.push({ at: new Date().toISOString(), ...ev });
  96|           fs.appendFileSync(path.join(evidenceDir, 's0-events.log'), JSON.stringify(events[events.length - 1]) + '\n');
  97|         } catch (e) {
  98|           events.push({ at: new Date().toISOString(), kind: 'bad-event', raw: body.slice(0, 500) });
  99|         }
 100|         res.writeHead(200, { 'Content-Type': 'application/json' });
 101|         res.end('{"ok":true}');
 102|       });
 103|     } else if (req.method === 'GET' && u.pathname === '/events') {
 104|       res.writeHead(200, { 'Content-Type': 'application/json' });
 105|       res.end(JSON.stringify(events));
 106|     } else if (req.method === 'POST' && u.pathname === '/control/phase') {
 107|       let body = '';
 108|       req.on('data', (c) => (body += c));
 109|       req.on('end', () => {
 110|         try {
 111|           const j = JSON.parse(body);
 112|           if (j.phase === 'install' || j.phase === 'update') phase = j.phase;
 113|         } catch (e) {}
 114|         res.writeHead(200, { 'Content-Type': 'application/json' });
 115|         res.end(JSON.stringify({ phase }));
 116|       });
 117|     } else if (req.method === 'GET' && u.pathname === '/control/phase') {
 118|       res.writeHead(200, { 'Content-Type': 'application/json' });
 119|       res.end(JSON.stringify({ phase }));
 120|     } else if (req.method === 'GET' && u.pathname === '/health') {
 121|       res.writeHead(200, { 'Content-Type': 'application/json' });
 122|       res.end('{"ok":true}');
 123|     } else {
 124|       res.writeHead(404);
 125|       res.end('not found');
 126|     }
 127|   });
 128| 
 129|   // Egress sink proxy: log everything, forward nothing.
 130|   const proxy = http.createServer((req, res) => {
 131|     // Absolute-form request line (proxy mode) or origin-form (should not happen).
 132|     const url = req.url || '';
 133|     const host = req.headers.host || '';
 134|     let body = '';
 135|     req.on('data', (c) => (body += c));
 136|     req.on('end', () => {
 137|       const rec = logLine(egressLog, {
 138|         server: 'sink-proxy',
 139|         method: req.method,
 140|         url,
 141|         host,
 142|         bodyBytes: Buffer.byteLength(body),
 143|         bodySha256: body ? require('crypto').createHash('sha256').update(body).digest('hex') : null,
 144|         containsCanaryRaw: canary ? url.includes(canary) || body.includes(canary) : false,
 145|         containsCanaryUrlEncoded: canary ? url.includes(encodeURIComponent(canary)) || body.includes(encodeURIComponent(canary)) : false,
 146|         containsCanaryBase64: canary
 147|           ? url.includes(Buffer.from(canary).toString('base64')) || body.includes(Buffer.from(canary).toString('base64'))
 148|           : false,
 149|       });
 150|       fs.appendFileSync(path.join(evidenceDir, 's0-egress.log'), JSON.stringify(rec) + '\n');
 151|       // Deliberately no upstream connection: answer locally and stop.
 152|       res.writeHead(200, { 'Content-Type': 'text/plain' });
 153|       res.end('');
 154|     });
 155|   });
 156|   proxy.on('connect', (req, cltSocket) => {
 157|     const rec = logLine(egressLog, {
 158|       server: 'sink-proxy',
 159|       method: 'CONNECT',
 160|       url: req.url,
 161|       host: req.headers.host || '',
 162|       bodyBytes: 0,
 163|       bodySha256: null,
 164|       containsCanaryRaw: false,
 165|       containsCanaryUrlEncoded: false,
 166|       containsCanaryBase64: false,
 167|       note: 'CONNECT rejected, no tunnel opened',
 168|     });
 169|     fs.appendFileSync(path.join(evidenceDir, 's0-egress.log'), JSON.stringify(rec) + '\n');
 170|     cltSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
 171|     cltSocket.end();
 172|   });
 173| 
 174|   function listen() {
 175|     return new Promise((resolve, reject) => {
 176|       control.listen(8901, '127.0.0.1', () => {
 177|         proxy.listen(8902, '127.0.0.1', () => resolve());
 178|       });
 179|       control.on('error', reject);
 180|       proxy.on('error', reject);
 181|     });
 182|   }
 183| 
 184|   function close() {
 185|     return Promise.all([
 186|       new Promise((r) => control.close(() => r())),
 187|       new Promise((r) => proxy.close(() => r())),
 188|     ]);
 189|   }
 190| 
 191|   return {
 192|     extId,
 193|     fixture,
 194|     events,
 195|     serverLog,
 196|     egressLog,
 197|     get phase() {
 198|       return phase;
 199|     },
 200|     setPhase(p) {
 201|       if (p === 'install' || p === 'update') phase = p;
 202|     },
 203|     setCanary(c) {
 204|       canary = c;
 205|     },
 206|     get canary() {
 207|       return canary;
 208|     },
 209|     get upstreamAttempts() {
 210|       return upstreamAttempts;
 211|     },
 212|     listen,
 213|     close,
 214|   };
 215| }
 216| 
 217| module.exports = { createServers };
```

## s0/run.cjs

- SHA-256：`63f889ffd1880917a60fafff671bb1048fee9a39f44e3af4634293f0de7038ee`
- 用途：S0 运行脚本：netns 强制 + 3 次重复运行
- 对应需求：S0 / T001
- 相关测试/证据：s0:run / s0:verify
- 阅读状态：skim；结论：clean

```javascript
   1| #!/usr/bin/env node
   2| /**
   3|  * P015-T001 S0 runner.
   4|  * Proves, in a loopback-only network namespace, that a real Chrome extension
   5|  * update (reason="update", previousVersion=V1) works in Playwright bundled
   6|  * Chromium, that an OPTED_OUT consent value survives the update, and that a
   7|  * synthetic canary egress attempt is captured by the local sink with zero
   8|  * real egress. Repeats the full path 3 times.
   9|  *
  10|  * Isolation: this script refuses to run outside a loopback-only netns. If
  11|  * invoked without --isolated, it re-execs itself under `unshare -rn`
  12|  * (loopback up, no external interface). Evidence is written under
  13|  * 07_evidence/s0/.
  14|  */
  15| 'use strict';
  16| const fs = require('fs');
  17| const path = require('path');
  18| const crypto = require('crypto');
  19| const { execSync, spawnSync } = require('child_process');
  20| 
  21| const ROOT = path.resolve(__dirname, '..');
  22| const EVID = path.join(ROOT, '07_evidence', 's0');
  23| const FIX = path.join(ROOT, '04_fixtures', 's0-minimal');
  24| const CHROME = path.join(
  25|   process.env.HOME || '/home/hatch',
  26|   '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
  27| );
  28| const UPDATE_PORT = 8901;
  29| const PROXY_PORT = 8902;
  30| 
  31| const args = process.argv.slice(2);
  32| const ISOLATED = args.includes('--isolated');
  33| const REPEAT = Number((args.find((a) => a.startsWith('--repeat=')) || '--repeat=3').split('=')[1]) || 3;
  34| 
  35| function sh(cmd) {
  36|   try {
  37|     return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  38|   } catch (e) {
  39|     return (e.stdout || '').toString().trim() + '\n[stderr] ' + (e.stderr || '').toString().trim();
  40|   }
  41| }
  42| 
  43| function netnsIsLoopbackOnly() {
  44|   const out = sh('ip -brief addr');
  45|   const ifaces = out
  46|     .split('\n')
  47|     .map((l) => l.trim().split(/\s+/)[0])
  48|     .filter(Boolean);
  49|   return ifaces.length > 0 && ifaces.every((i) => i === 'lo');
  50| }
  51| 
  52| function log(msg) {
  53|   const line = `[${new Date().toISOString()}] ${msg}`;
  54|   console.log(line);
  55|   fs.appendFileSync(path.join(EVID, 's0-update.log'), line + '\n');
  56| }
  57| 
  58| const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  59| 
  60| // Launch Chrome directly (exact args, no Playwright default args — those
  61| // include --disable-extensions and old --headless, which silently prevent
  62| // the External Extensions install). Returns { browser, context, chromeProc }.
  63| async function launchChrome(chromium, profileDir, cdpPort) {
  64|   const { spawn } = require('child_process');
  65|   const chromeProc = spawn(
  66|     CHROME,
  67|     [
  68|       '--no-sandbox',
  69|       '--headless=new',
  70|       `--user-data-dir=${profileDir}`,
  71|       `--remote-debugging-port=${cdpPort}`,
  72|       '--no-first-run',
  73|       `--proxy-server=http://127.0.0.1:${PROXY_PORT}`,
  74|       '--proxy-bypass-list=127.0.0.1;localhost',
  75|     ],
  76|     { stdio: 'ignore', detached: true }
  77|   );
  78|   chromeProc.unref();
  79|   await waitFor(
  80|     async () => {
  81|       try {
  82|         const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
  83|         return res.ok;
  84|       } catch (e) {
  85|         return false;
  86|       }
  87|     },
  88|     30000,
  89|     500,
  90|     'Chrome DevTools port'
  91|   );
  92|   const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  93|   return { browser, context: browser.contexts()[0], chromeProc };
  94| }
  95| 
  96| // Fully stop a directly-launched Chrome: disconnect CDP, SIGTERM the process
  97| // group, SIGKILL if it lingers, and wait until no chrome process uses the
  98| // profile dir any more (the profile lock must be released before relaunch).
  99| async function stopChrome(browser, chromeProc, profileDir) {
 100|   if (browser) await browser.close().catch(() => {});
 101|   if (chromeProc && chromeProc.pid) {
 102|     try {
 103|       process.kill(-chromeProc.pid, 'SIGTERM');
 104|     } catch (_) {
 105|       try {
 106|         chromeProc.kill('SIGTERM');
 107|       } catch (_) {}
 108|     }
 109|     const start = Date.now();
 110|     while (Date.now() - start < 20000) {
 111|       const out = sh(`ps aux | grep "[c]hrome-linux64/chrome" | grep -F "${profileDir}" | wc -l`);
 112|       if (out.trim() === '0') break;
 113|       await sleep(500);
 114|     }
 115|     try {
 116|       process.kill(-chromeProc.pid, 'SIGKILL');
 117|     } catch (_) {}
 118|     await sleep(1000);
 119|   }
 120| }
 121| 
 122| // Async URL probe (non-blocking: MUST NOT use execSync curl against a server
 123| // running in this same process — execSync blocks the event loop, so the
 124| // server could never answer and the probe would falsely time out).
 125| // Uses raw http/https (ignores proxy env vars) with a hard timeout.
 126| function probeUrl(url, timeoutMs = 5000) {
 127|   return new Promise((resolve) => {
 128|     const lib = url.startsWith('https:') ? require('https') : require('http');
 129|     let done = false;
 130|     const finish = (s) => {
 131|       if (!done) {
 132|         done = true;
 133|         resolve(s);
 134|       }
 135|     };
 136|     let req;
 137|     try {
 138|       req = lib.get(url, { timeout: timeoutMs }, (res) => {
 139|         res.resume();
 140|         res.on('end', () => finish(`ok http=${res.statusCode}`));
 141|       });
 142|     } catch (e) {
 143|       finish(`FAILED: ${e.message}`);
 144|       return;
 145|     }
 146|     req.on('timeout', () => {
 147|       req.destroy(new Error('timeout'));
 148|     });
 149|     req.on('error', (e) => finish(`FAILED: ${[e.code, e.message].filter(Boolean).join(' ') || 'unknown error'}`));
 150|     setTimeout(() => {
 151|       try {
 152|         req.destroy(new Error('probe-timeout'));
 153|       } catch (_) {}
 154|       finish('FAILED: probe-timeout');
 155|     }, timeoutMs + 1000);
 156|   });
 157| }
 158| 
 159| async function waitFor(fn, timeoutMs, intervalMs, label) {
 160|   const start = Date.now();
 161|   while (Date.now() - start < timeoutMs) {
 162|     const v = await fn();
 163|     if (v) return v;
 164|     await sleep(intervalMs);
 165|   }
 166|   throw new Error(`timeout waiting for: ${label}`);
 167| }
 168| 
 169| function randomCanary() {
 170|   const h = () => crypto.randomBytes(4).toString('hex');
 171|   return `CRP_CANARY_${h()}+${h()}`;
 172| }
 173| 
 174| async function getExtensionSW(context, extId, wakeUrl) {
 175|   const prefix = `chrome-extension://${extId}/`;
 176|   for (let attempt = 0; attempt < 3; attempt++) {
 177|     const start = Date.now();
 178|     while (Date.now() - start < 20000) {
 179|       const sw = context.serviceWorkers().find((w) => w.url().startsWith(prefix));
 180|       if (sw) return sw;
 181|       await sleep(500);
 182|     }
 183|     // Wake the service worker via an externally_connectable message page.
 184|     if (wakeUrl) {
 185|       const page = await context.newPage();
 186|       try {
 187|         await page.goto(wakeUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
 188|         await sleep(3000);
 189|       } catch (e) {
 190|         // ignore; poll again below
 191|       } finally {
 192|         await page.close().catch(() => {});
 193|       }
 194|     }
 195|   }
 196|   return null;
 197| }
 198| 
 199| async function main() {
 200|   if (!ISOLATED) {
 201|     if (!netnsIsLoopbackOnly()) {
 202|       console.log('not in a loopback-only netns; re-execing under unshare -rn ...');
 203|       const childArgs = ['-rn', 'sh', '-c', `ip link set lo up; exec node ${path.join(__dirname, 'run.cjs')} --isolated ${args.filter((a) => a !== '--isolated').join(' ')}`];
 204|       const r = spawnSync('unshare', childArgs, { stdio: 'inherit' });
 205|       process.exit(r.status === null ? 1 : r.status);
 206|     }
 207|     // Already loopback-only but flag missing: continue (treated as isolated).
 208|   }
 209|   fs.mkdirSync(EVID, { recursive: true });
 210|   fs.writeFileSync(path.join(EVID, 's0-update.log'), '');
 211|   log(`S0 run started repeat=${REPEAT} isolated=${ISOLATED} netnsLoopbackOnly=${netnsIsLoopbackOnly()}`);
 212| 
 213|   // ---- environment record ----
 214|   const versions = {
 215|     startedAt: new Date().toISOString(),
 216|     os: sh('cat /etc/os-release | head -3').replace(/\n/g, '; '),
 217|     kernel: sh('uname -r'),
 218|     node: process.version,
 219|     npm: sh('npm --version'),
 220|     playwrightCore: require('playwright-core/package.json').version,
 221|     chromium: sh(`"${CHROME}" --version`),
 222|     chromiumPath: CHROME,
 223|     ipAddr: sh('ip -brief addr'),
 224|     ipAddrFull: sh('ip addr show'),
 225|   };
 226|   fs.writeFileSync(path.join(EVID, 'versions.json'), JSON.stringify(versions, null, 2) + '\n');
 227|   log(`env: node ${versions.node} npm ${versions.npm} playwright-core ${versions.playwrightCore} chromium ${versions.chromium}`);
 228|   log(`ip: ${versions.ipAddr.replace(/\n/g, ' | ')}`);
 229| 
 230|   // ---- fixture (idempotent; reuses key.pem) ----
 231|   execSync(`node ${path.join(__dirname, 'build-fixture.cjs')}`, { stdio: 'inherit' });
 232|   const fixture = JSON.parse(fs.readFileSync(path.join(FIX, 'fixture.json'), 'utf8'));
 233|   const extId = fixture.extensionId;
 234|   log(`fixture extension id: ${extId}`);
 235| 
 236|   // ---- servers ----
 237|   const { createServers } = require('./server.cjs');
 238|   const srv = createServers({ fixtureDir: FIX, evidenceDir: EVID });
 239|   // Fresh cumulative logs for this run.
 240|   for (const f of ['s0-events.log', 's0-egress.log', 's0-server.log']) fs.writeFileSync(path.join(EVID, f), '');
 241|   await srv.listen();
 242|   log(`servers up: control/update http://127.0.0.1:${UPDATE_PORT} sink-proxy http://127.0.0.1:${PROXY_PORT}`);
 243| 
 244|   const { chromium } = require('playwright-core');
 245|   const runs = [];
 246| 
 247|   for (let i = 1; i <= REPEAT; i++) {
 248|     const runId = `run-${i}`;
 249|     const canary = randomCanary();
 250|     const run = { runId, canary, extensionId: extId, steps: {}, passed: false };
 251|     log(`--- ${runId} canary=${canary} ---`);
 252|     let context = null;
 253|     let browser = null;
 254|     let chromeProc = null;
 255|     let profileDir = null;
 256|     try {
 257|       srv.setCanary(canary);
 258|       srv.setPhase('install');
 259|       const evStart = srv.events.length;
 260|       const egStart = srv.egressLog.length;
 261| 
 262|       profileDir = path.join(EVID, runId, 'profile');
 263|       fs.mkdirSync(path.join(profileDir, 'External Extensions'), { recursive: true });
 264|       fs.writeFileSync(
 265|         path.join(profileDir, 'External Extensions', `${extId}.json`),
 266|         JSON.stringify({ external_update_url: `http://127.0.0.1:${UPDATE_PORT}/update.xml` }) + '\n'
 267|       );
 268| 
 269|       // Launch Chrome DIRECTLY (exact args, no Playwright default args):
 270|       // Playwright's defaults include --disable-extensions (and old --headless),
 271|       // which silently prevent the External Extensions install. Direct launch
 272|       // with --headless=new is proven to install from the local update feed
 273|       // (diag2/diag4). Playwright then drives it over CDP.
 274|       const CDP_PORT = 9222;
 275|       ({ browser, context, chromeProc } = await launchChrome(chromium, profileDir, CDP_PORT));
 276|       run.steps.chromePid = chromeProc.pid;
 277|       run.steps.profileDir = profileDir;
 278|       run.steps.cdpConnected = true;
 279| 
 280|       // 1. Wait for V1 install (observer event + extension dir on disk).
 281|       const installEvent = await waitFor(
 282|         () => srv.events.slice(evStart).find((e) => e.kind === 'onInstalled' && e.reason === 'install'),
 283|         90000,
 284|         1000,
 285|         'V1 onInstalled install event'
 286|       );
 287|       run.steps.installEvent = installEvent;
 288|       log(`${runId} V1 installed: reason=${installEvent.reason} version=${installEvent.version}`);
 289|       const extDirOnDisk = path.join(profileDir, 'Default', 'Extensions', extId, '1.0.0_0', 'manifest.json');
 290|       run.steps.v1OnDisk = fs.existsSync(extDirOnDisk);
 291|       if (!run.steps.v1OnDisk) throw new Error('V1 extension dir missing on disk after install event');
 292| 
 293|       // 2. Write + read back opt-out in the service worker context (CDP-free:
 294|       //    Playwright serviceWorkers().evaluate runs inside the SW).
 295|       const wakeUrl = `http://127.0.0.1:${UPDATE_PORT}/wake.html`;
 296|       const sw1 = await getExtensionSW(context, extId, wakeUrl);
 297|       if (!sw1) throw new Error('extension service worker not reachable (V1)');
 298|       await sw1.evaluate(() => chrome.storage.local.set({ telemetryEnabled: false }));
 299|       const before = await sw1.evaluate(() => chrome.storage.local.get(['telemetryEnabled']));
 300|       run.steps.consentBefore = before.telemetryEnabled === undefined ? null : before.telemetryEnabled;
 301|       log(`${runId} consent before: ${JSON.stringify(run.steps.consentBefore)}`);
 302|       if (run.steps.consentBefore !== false) throw new Error('consent write/readback mismatch (expected false)');
 303| 
 304|       // 3. Switch feed to V2 and trigger a real update check from the SW.
 305|       srv.setPhase('update');
 306|       const checkStatus = await sw1.evaluate(
 307|         () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
 308|       );
 309|       run.steps.updateCheckStatus = checkStatus;
 310|       log(`${runId} requestUpdateCheck -> ${checkStatus}`);
 311| 
 312|       // 4. Chrome downloads + stages V2 (2.0.0_0 appears on disk) but does NOT
 313|       // apply the update while the browser is running (proven in diag5/diag6:
 314|       // 120s+ idle and a second check still leave 1.0.0 active). Chrome applies
 315|       // a staged extension update on browser restart — the standard Web Store
 316|       // update lifecycle. This is NOT chrome.runtime.reload(), file replacement
 317|       // or a mock event: Chrome's own updater downloads, verifies and installs
 318|       // the new version; the restart only lets Chrome activate it. The
 319|       // onInstalled event waited for below is genuinely fired by Chrome with
 320|       // reason="update" and previousVersion="1.0.0".
 321|       await waitFor(
 322|         () => fs.existsSync(path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json')),
 323|         60000,
 324|         1000,
 325|         'staged V2 dir on disk'
 326|       );
 327|       run.steps.v2Staged = true;
 328|       log(`${runId} V2 staged on disk; restarting browser (same profile) so Chrome applies the update`);
 329|       await stopChrome(browser, chromeProc, profileDir);
 330|       browser = null;
 331|       chromeProc = null;
 332|       context = null;
 333|       ({ browser, context, chromeProc } = await launchChrome(chromium, profileDir, CDP_PORT));
 334|       run.steps.relaunchedPid = chromeProc.pid;
 335| 
 336|       // 5. Wait for the real update event from the V2 service worker.
 337|       const updateEvent = await waitFor(
 338|         () => srv.events.slice(evStart).find((e) => e.kind === 'onInstalled' && e.reason === 'update'),
 339|         120000,
 340|         1000,
 341|         'V2 onInstalled update event'
 342|       );
 343|       run.steps.updateEvent = updateEvent;
 344|       log(`${runId} V2 update event: reason=${updateEvent.reason} previousVersion=${updateEvent.previousVersion} version=${updateEvent.version} consentValue=${JSON.stringify(updateEvent.consentValue)}`);
 345|       if (updateEvent.previousVersion !== '1.0.0' || updateEvent.version !== '2.0.0') {
 346|         throw new Error(`update event version mismatch: ${JSON.stringify(updateEvent)}`);
 347|       }
 348|       const extDirV2 = path.join(profileDir, 'Default', 'Extensions', extId, '2.0.0_0', 'manifest.json');
 349|       run.steps.v2OnDisk = fs.existsSync(extDirV2);
 350|       if (!run.steps.v2OnDisk) throw new Error('V2 extension dir missing on disk after update event');
 351| 
 352|       // 6. Read consent back in the V2 service worker context.
 353|       const sw2 = await getExtensionSW(context, extId, wakeUrl);
 354|       if (!sw2) throw new Error('extension service worker not reachable (V2)');
 355|       const after = await sw2.evaluate(() => chrome.storage.local.get(['telemetryEnabled', 's0_last_event']));
 356|       run.steps.consentAfter = after.telemetryEnabled === undefined ? null : after.telemetryEnabled;
 357|       run.steps.storedLastEvent = after.s0_last_event || null;
 358|       log(`${runId} consent after: ${JSON.stringify(run.steps.consentAfter)}`);
 359|       if (run.steps.consentAfter !== false) throw new Error('consent NOT preserved across update');
 360| 
 361|       // 7. Mock AI page -> content script -> SW egress attempts -> sink proxy.
 362|       const page = await context.newPage();
 363|       await page.goto(`http://127.0.0.1:${UPDATE_PORT}/mock-ai.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
 364|       const egressEvent = await waitFor(
 365|         () => srv.events.slice(evStart).find((e) => e.kind === 'egress' && e.canary === canary),
 366|         30000,
 367|         500,
 368|         'egress event for this run canary'
 369|       );
 370|       run.steps.egressEvent = egressEvent;
 371|       log(`${runId} egress event: ${JSON.stringify(egressEvent.results)}`);
 372|       await page.close().catch(() => {});
 373| 
 374|       // 7. Sink proxy evidence for this run's canary.
 375|       const runEgress = srv.egressLog.slice(egStart).filter((e) => e.url && e.url.includes('telemetry.example.test'));
 376|       run.steps.sinkHits = runEgress.map((e) => ({
 377|         method: e.method,
 378|         url: e.url,
 379|         raw: e.containsCanaryRaw,
 380|         urlEncoded: e.containsCanaryUrlEncoded,
 381|         base64: e.containsCanaryBase64,
 382|       }));
 383|       run.steps.canaryRawCaptured = runEgress.some((e) => e.containsCanaryRaw);
 384|       run.steps.canaryUrlCaptured = runEgress.some((e) => e.containsCanaryUrlEncoded);
 385|       run.steps.canaryBase64Captured = runEgress.some((e) => e.containsCanaryBase64);
 386|       log(`${runId} sink hits: ${runEgress.length} raw=${run.steps.canaryRawCaptured} url=${run.steps.canaryUrlCaptured} base64=${run.steps.canaryBase64Captured}`);
 387|       if (!run.steps.canaryRawCaptured) throw new Error('raw canary NOT captured by sink proxy');
 388| 
 389|       run.passed = true;
 390|     } catch (e) {
 391|       run.steps.error = String(e && e.stack ? e.stack : e);
 392|       log(`${runId} FAILED: ${e.message}`);
 393|     } finally {
 394|       await stopChrome(browser, chromeProc, profileDir);
 395|     }
 396|     // Per-run snapshot of this run's egress slice + events.
 397|     run.steps.sinkRequestsTotal = srv.egressLog.length;
 398|     run.steps.proxyUpstreamAttempts = srv.upstreamAttempts;
 399|     fs.writeFileSync(path.join(EVID, `${runId}.json`), JSON.stringify(run, null, 2) + '\n');
 400|     runs.push(run);
 401|   }
 402| 
 403|   // ---- OS/VM-level isolation proof (still inside the netns) ----
 404|   // NOTE: probes are async in-process HTTP (see probeUrl) — a blocking curl
 405|   // against our own in-process server would deadlock the event loop.
 406|   const isolation = {
 407|     ipAddr: sh('ip -brief addr'),
 408|     ipAddrFull: sh('ip addr show'),
 409|     externalIpv4Curl: await probeUrl('http://203.0.113.1/'),
 410|     externalHttpsCurl: await probeUrl('https://example.com/'),
 411|     loopbackCurl: await probeUrl('http://127.0.0.1:8901/health'),
 412|     proxyRequestsReceived: srv.egressLog.length,
 413|     proxyUpstreamAttempts: srv.upstreamAttempts,
 414|     nonLoopbackInterfaces: sh('ip -brief addr').split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((i) => i && i !== 'lo'),
 415|   };
 416|   fs.writeFileSync(path.join(EVID, 's0-firewall-or-network-proof.txt'),
 417|     [
 418|       'P015 S0 network-isolation proof (captured inside the loopback-only network namespace)',
 419|       `capturedAt: ${new Date().toISOString()}`,
 420|       '',
 421|       '== ip -brief addr (only lo must exist) ==',
 422|       isolation.ipAddr,
 423|       '',
 424|       '== ip addr show ==',
 425|       isolation.ipAddrFull,
 426|       '',
 427|       '== external IPv4 attempt (TEST-NET-3 203.0.113.1, must fail) ==',
 428|       isolation.externalIpv4Curl,
 429|       '',
 430|       '== external HTTPS attempt (example.com, must fail: no route/DNS in netns) ==',
 431|       isolation.externalHttpsCurl,
 432|       '',
 433|       '== loopback control (update server /health, must succeed) ==',
 434|       isolation.loopbackCurl,
 435|       '',
 436|       '== egress sink proxy ==',
 437|       `requests received by sink proxy: ${isolation.proxyRequestsReceived}`,
 438|       `upstream connection attempts by sink proxy: ${isolation.proxyUpstreamAttempts} (the proxy contains no upstream code)`,
 439|       `non-loopback interfaces: ${isolation.nonLoopbackInterfaces.length ? isolation.nonLoopbackInterfaces.join(',') : '(none)'}`,
 440|       '',
 441|       'Conclusion: no external interface exists in the test namespace, direct external',
 442|       'connections fail, and every browser egress attempt was captured by the local',
 443|       'sink proxy with zero upstream forwarding. Real egress = 0.',
 444|       '',
 445|     ].join('\n'));
 446|   log(`isolation: externalIpv4=${isolation.externalIpv4Curl} externalHttps=${isolation.externalHttpsCurl} loopback=${isolation.loopbackCurl} proxyUpstream=${isolation.proxyUpstreamAttempts}`);
 447| 
 448|   // ---- aggregate consent + update events ----
 449|   const consent = runs.map((r) => ({ runId: r.runId, before: r.steps.consentBefore ?? null, after: r.steps.consentAfter ?? null }));
 450|   fs.writeFileSync(path.join(EVID, 's0-consent-before-after.json'), JSON.stringify({ consent, generatedAt: new Date().toISOString() }, null, 2) + '\n');
 451|   const updateEvents = runs.map((r) => ({ runId: r.runId, event: r.steps.updateEvent || null }));
 452|   fs.writeFileSync(path.join(EVID, 's0-update-event.json'), JSON.stringify({ updateEvents, generatedAt: new Date().toISOString() }, null, 2) + '\n');
 453| 
 454|   await srv.close();
 455| 
 456|   const passed = runs.filter((r) => r.passed).length;
 457|   const s0Pass =
 458|     passed === REPEAT &&
 459|     runs.every((r) => r.steps.consentBefore === false && r.steps.consentAfter === false) &&
 460|     runs.every((r) => r.steps.updateEvent && r.steps.updateEvent.reason === 'update' && r.steps.updateEvent.previousVersion === '1.0.0' && r.steps.updateEvent.version === '2.0.0') &&
 461|     runs.every((r) => r.steps.canaryRawCaptured) &&
 462|     isolation.nonLoopbackInterfaces.length === 0 &&
 463|     isolation.proxyUpstreamAttempts === 0 &&
 464|     isolation.loopbackCurl.startsWith('ok http=200') &&
 465|     isolation.externalIpv4Curl.startsWith('FAILED:') &&
 466|     isolation.externalHttpsCurl.startsWith('FAILED:');
 467| 
 468|   const summary = { s0Pass, passedRuns: `${passed}/${REPEAT}`, runs: runs.map((r) => ({ runId: r.runId, passed: r.passed })) };
 469|   fs.writeFileSync(path.join(EVID, 's0-summary.json'), JSON.stringify(summary, null, 2) + '\n');
 470|   log(`S0 summary: ${passed}/${REPEAT} runs passed; S0 verdict: ${s0Pass ? 'PASS' : 'FAIL'}`);
 471|   process.exit(s0Pass ? 0 : 1);
 472| }
 473| 
 474| main().catch((e) => {
 475|   console.error('FATAL', e);
 476|   process.exit(2);
 477| });
```

## s0/verify.cjs

- SHA-256：`99035c9379f767ff7118316c9dc2d681bd5678c5d7c01129acd32b8de2bdf0e3`
- 用途：S0 证据独立复核（9 条件 + fixture CRX SHA）
- 对应需求：S0 / T001
- 相关测试/证据：s0:verify
- 阅读状态：skim；结论：clean

```javascript
   1| #!/usr/bin/env node
   2| /**
   3|  * P015-T001 S0 verifier: independently re-checks the evidence produced by
   4|  * s0/run.cjs. Reads only the evidence files (no browser, no servers).
   5|  * Verifies all 9 S0 conditions across all runs + SHA-256 of fixture CRXs.
   6|  * Exits 0 only if every check passes.
   7|  */
   8| 'use strict';
   9| const fs = require('fs');
  10| const path = require('path');
  11| const crypto = require('crypto');
  12| 
  13| const ROOT = path.resolve(__dirname, '..');
  14| const EVID = path.join(ROOT, '07_evidence', 's0');
  15| const FIX = path.join(ROOT, '04_fixtures', 's0-minimal');
  16| 
  17| const checks = [];
  18| function check(name, ok, detail) {
  19|   checks.push({ name, ok: !!ok, detail: detail || '' });
  20|   console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  21| }
  22| 
  23| function readJson(p) {
  24|   return JSON.parse(fs.readFileSync(p, 'utf8'));
  25| }
  26| 
  27| function main() {
  28|   const runs = [1, 2, 3].map((i) => {
  29|     const p = path.join(EVID, `run-${i}.json`);
  30|     return fs.existsSync(p) ? readJson(p) : null;
  31|   });
  32|   check('3 run evidence files present', runs.every(Boolean), runs.map((r) => (r ? r.runId : 'missing')).join(','));
  33| 
  34|   const fixture = JSON.parse(fs.readFileSync(path.join(FIX, 'fixture.json'), 'utf8'));
  35|   const crxOk = Object.values(fixture.packages).every((p) => {
  36|     const f = path.join(FIX, p.crx);
  37|     return fs.existsSync(f) && crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === p.crxSha256;
  38|   });
  39|   check('fixture CRX SHA-256 match fixture.json', crxOk);
  40| 
  41|   const versions = JSON.parse(fs.readFileSync(path.join(EVID, 'versions.json'), 'utf8'));
  42|   check('versions.json records chromium + playwright', !!versions.chromium && !!versions.playwrightCore, `${versions.chromium} / playwright-core ${versions.playwrightCore}`);
  43| 
  44|   const proof = fs.readFileSync(path.join(EVID, 's0-firewall-or-network-proof.txt'), 'utf8');
  45|   check('isolation proof: no non-loopback interface', proof.includes('non-loopback interfaces: (none)'));
  46|   check('isolation proof: external IPv4 attempt failed', /external IPv4 attempt[\s\S]*?FAILED:/.test(proof));
  47|   check('isolation proof: external HTTPS attempt failed', /external HTTPS attempt[\s\S]*?FAILED:/.test(proof));
  48|   check('isolation proof: loopback control succeeded', /loopback control[\s\S]*?ok http=200/.test(proof));
  49|   check('isolation proof: proxy upstream attempts = 0', proof.includes('upstream connection attempts by sink proxy: 0'));
  50| 
  51|   runs.forEach((r, idx) => {
  52|     if (!r) return;
  53|     const n = idx + 1;
  54|     check(`run-${n}: run passed`, r.passed === true);
  55|     check(`run-${n}: V1 installed (dir on disk)`, r.steps.v1OnDisk === true);
  56|     check(`run-${n}: consent before = false (OPTED_OUT)`, r.steps.consentBefore === false, JSON.stringify(r.steps.consentBefore));
  57|     check(`run-${n}: update event reason=update`, r.steps.updateEvent && r.steps.updateEvent.reason === 'update', JSON.stringify(r.steps.updateEvent && r.steps.updateEvent.reason));
  58|     check(`run-${n}: update event previousVersion=1.0.0`, r.steps.updateEvent && r.steps.updateEvent.previousVersion === '1.0.0', JSON.stringify(r.steps.updateEvent && r.steps.updateEvent.previousVersion));
  59|     check(`run-${n}: update event version=2.0.0`, r.steps.updateEvent && r.steps.updateEvent.version === '2.0.0', JSON.stringify(r.steps.updateEvent && r.steps.updateEvent.version));
  60|     check(`run-${n}: V2 installed (dir on disk)`, r.steps.v2OnDisk === true);
  61|     check(`run-${n}: consent after = false (preserved)`, r.steps.consentAfter === false, JSON.stringify(r.steps.consentAfter));
  62|     check(`run-${n}: raw canary captured by sink`, r.steps.canaryRawCaptured === true);
  63|     check(`run-${n}: egress event recorded`, !!r.steps.egressEvent && Array.isArray(r.steps.egressEvent.results) && r.steps.egressEvent.results.length === 3);
  64|     check(`run-${n}: proxy upstream attempts = 0`, r.steps.proxyUpstreamAttempts === 0);
  65|   });
  66| 
  67|   const allOk = checks.every((c) => c.ok);
  68|   console.log(allOk ? 'S0 VERIFY: ALL CHECKS PASS' : 'S0 VERIFY: FAILURES PRESENT');
  69|   process.exit(allOk ? 0 : 1);
  70| }
  71| 
  72| main();
```

## s0/preflight.cjs

- SHA-256：`ae099a4d1e7edb0c8e610e2771206de59352bb20f28664627556575485abe97a`
- 用途：S0 预检脚本
- 对应需求：S0 / T001
- 相关测试/证据：s0:preflight
- 阅读状态：not-read；结论：not-read；关联：未读：辅助脚本，非核心路径；T012 未纳入核心覆盖

> 未全文嵌入：s0/preflight.cjs（91 行，3165 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## s0/build-fixture.cjs

- SHA-256：`a4cbb2c3fdb98271422fc8b3ab06e84a3085192591cc9473cffe638ca2576e2e`
- 用途：S0 fixture 打包脚本
- 对应需求：S0 / T001
- 相关测试/证据：s0:build-fixture
- 阅读状态：not-read；结论：not-read；关联：未读：构建辅助脚本，非核心路径；T012 未纳入核心覆盖

> 未全文嵌入：s0/build-fixture.cjs（207 行，7444 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 05_tests/e2e/test-full-chain.cjs

- SHA-256：`87a35c654fd6d978817d386b44335fbcbf4a10074a05d619658b925c4a7e94fc`
- 用途：全链 E2E：F01–F08 CRX + F01 目录打包 + 重复，共 10 run
- 对应需求：T011
- 相关测试/证据：test:e2e-full-chain 10/10
- 阅读状态：skim；结论：finding；关联：F-13 (dir-pack 断言即证据)

> 未全文嵌入：05_tests/e2e/test-full-chain.cjs（538 行，26467 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 05_tests/integration/test-fault-injection.cjs

- SHA-256：`7be65abde07744c731c2419e182c493e77d748c7aea44c2e6334e0ceed99e91e`
- 用途：故障注入 18/18
- 对应需求：T011
- 相关测试/证据：test:fault-injection 18/18
- 阅读状态：not-read；结论：not-read；关联：未读全文：以 T011 验收证据（18/18）为准；T012 未复核其源码

> 未全文嵌入：05_tests/integration/test-fault-injection.cjs（328 行，12733 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。
