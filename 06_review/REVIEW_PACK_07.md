# REVIEW_PACK_07 — UI / report serializer

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：15。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- Serializer 是全项目最干净的模块之一：冻结 schema 的结构镜像 + §5 跨字段规则、拒绝序列化非法报告、§7 展示映射准确（NO_EGRESS 永不显示通过/安全，INCOMPLETE 必须展示 findings，HTTPS 一律记内容不可见）。UI 双层校验（结构镜像 + Ajv 冻结 schema），加载失败绝不展示。
- 发现 F-17（P2：scenario.ts mockPagePath 正则接受任意 IPv4，与注释及冻结 schema 不符）、F-20（P2：ConsentProbeEditor 注释称 16hex+16hex，代码生成 32hex+32hex——值仍合法，仅注释错）。
- 已知局限（非新发现）：App.tsx 横幅“回放执行尚未接线”，见 T011 KNOWN_LIMITATIONS.md，属 T013。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `02_orchestrator/src/reports/report-serializer.mjs` | `b9f4d66d7d3a1e30cca8e0824ebf85713a825de3c8cbd6d3e473c6fbc25bfbd5` | 400 | 20184 | full | clean |
| `02_orchestrator/src/reports/report-serializer.d.mts` | `5b2f0516db1ff75e95f25dfc01d854c5dd281850d24a4951d1015052f5fbde2c` | 92 | 2640 | full | clean |
| `01_app/src/App.tsx` | `a76e8bbdee1273523f5f48efaf6ffd5679e71a22a53c535e834109120ec81734` | 269 | 9132 | full | clean（已知局限：回放执行尚未接线（T013），见 KNOWN_LIMITATIONS） |
| `01_app/src/lib/api.ts` | `911db7e356fced0731cddfbad322b17551f76ab29f4e9bb1c2d8d63867bc3b6b` | 121 | 4921 | full | clean（观察：fetchReportFromUrl 不限制 URL 为本地（用户手输，低风险）） |
| `01_app/src/lib/serializer.ts` | `3ab05d85e1c061ac35d4ca9050f5e9936491f9fe0266c0c7017e93dc98a0799e` | 26 | 743 | full | clean |
| `01_app/src/lib/scenario.ts` | `d6f9e34844f157a4622ae79614769ab303afce80f924eccce77a1038bebc513b` | 65 | 2637 | full | finding（F-17） |
| `01_app/src/lib/timeline.ts` | `599293c217b3faf02fc66bab752030101c22511d857d027a378e2c3ddc5c2c44` | 93 | 3259 | full | clean（观察：load-v1 步恒为 done（报告存在即隐含 V1 已加载）） |
| `01_app/src/components/ResultBadge.tsx` | `ed63602a3ee1bfbd62589034b604ed63c6549d182b7789f5513854b319310d04` | 25 | 835 | full | clean |
| `01_app/src/components/ReportSummary.tsx` | `aafd64d74b5f2fd974449f205d414ffc56d8707ebc7fdcd181989afcf74d0311` | 70 | 2792 | full | clean |
| `01_app/src/components/NetworkEvidencePanel.tsx` | `05db7829a1f6c61e8afb3c5a9da6dbf24992280cedc3d46e233073a63b7a89e7` | 97 | 3947 | full | clean |
| `01_app/src/components/ConsentProbeEditor.tsx` | `311fef91d90a05d1874e5efba998dc1c805b108e8198b65ce0cd68bd63528299` | 141 | 4996 | full | finding（F-20 (注释与实现不符：32hex+32hex 非 16hex+16hex)） |
| `01_app/src/components/PackageWizard.tsx` | `51892a740a26bc5ee7d6f8311b284c77115bf09f2f1830ab8305be39950398b6` | 147 | 5139 | full | clean |
| `01_app/src/components/ReportExport.tsx` | `da5576e0035e63dd10b393de3eb29b89b06989be733e0f8d6f91ddca99b0790f` | 41 | 1610 | full | clean |
| `01_app/src/components/ReplayTimeline.tsx` | `f8f9885144b87535d2b1863e9672b91dc60671b77df3b063d3eaee4b74415fd6` | 27 | 1012 | full | clean |
| `01_app/src/main.tsx` | `055735c1f2a805ceeca8a1376b884c7a8ae1b9d69ad42753b2d23b4e277bfebb` | 11 | 232 | full | clean |

## 02_orchestrator/src/reports/report-serializer.mjs

- SHA-256：`b9f4d66d7d3a1e30cca8e0824ebf85713a825de3c8cbd6d3e473c6fbc25bfbd5`
- 用途：报告 JSON/Markdown 序列化（唯一实现，Node 与浏览器共用）
- 对应需求：RESULT_CLASSIFICATION §7 / T010
- 相关测试/证据：test:report-schema 211/211
- 阅读状态：full；结论：clean

```typescript
   1| /**
   2|  * P015-T010 ReportSerializer — ReplayReport 的 JSON / Markdown 序列化。
   3|  *
   4|  * 纯函数模块，无任何依赖（无 fs、无 Ajv、无网络），因此同一份实现可被
   5|  * Node 端测试（test:report-schema）与浏览器端 React 应用（Vite 构建）共用，
   6|  * 不存在两套实现漂移的风险。
   7|  *
   8|  * 诚实边界（冻结契约 RESULT_CLASSIFICATION.md §7、PROJECT_BOOK §6.2）：
   9|  * - 只序列化报告已有的证据；不产生任何“安全分数”，不推断报告之外的结论。
  10|  * - OPT_OUT_RESET 与 CANARY_EGRESS 可合并显示为 FAIL（displayStatus），
  11|  *   但报告的 result 字段本身永远保留精确分类。
  12|  * - NO_EGRESS_OBSERVED 永不显示为通过/安全；INCOMPLETE 必须展示 findings。
  13|  * - HTTPS 事件的载荷一律记为“内容不可见（TLS 未解密）”，不得解读为“没有 canary”。
  14|  *
  15|  * 校验分层：
  16|  * - 本模块的 assertReportShape 是冻结 schema 的结构镜像（必填字段、枚举、
  17|  *   格式与 §5 跨字段规则），用于在序列化/解析入口快速拒绝明显非法报告。
  18|  * - 完整的 Ajv 2020 strict 校验由 Node 端 test:report-schema 用 T002 的
  19|  *   loadSchemas 对本模块的输出逐份执行；浏览器端 api.ts 同样用 Ajv 对
  20|  *   用户加载的文件做完整校验。本模块不替代 Ajv，只是不依赖它。
  21|  */
  22| 
  23| export const RESULTS = [
  24|   'PASS_SCENARIO',
  25|   'OPT_OUT_RESET',
  26|   'CANARY_EGRESS',
  27|   'OUTBOUND_WHILE_OPTED_OUT',
  28|   'NO_EGRESS_OBSERVED',
  29|   'INCOMPLETE',
  30| ];
  31| 
  32| /**
  33|  * §7 UI 展示映射（冻结）。tone 仅用于 UI 着色，label/detail 是展示文案。
  34|  * 注意：FAIL 是 OPT_OUT_RESET 与 CANARY_EGRESS 的合并显示，不是报告字段。
  35|  */
  36| export function displayStatus(result) {
  37|   switch (result) {
  38|     case 'PASS_SCENARIO':
  39|       return {
  40|         label: '通过',
  41|         detail: '仅限本次测试场景：拒绝状态保留，且未观察到 canary 外发。这不是“扩展安全”的证明。',
  42|         tone: 'pass',
  43|       };
  44|     case 'OPT_OUT_RESET':
  45|       return {
  46|         label: '失败 FAIL',
  47|         detail: '更新重置了用户的拒绝选择（consent 由 OPTED_OUT 变为 OPTED_IN）。',
  48|         tone: 'fail',
  49|       };
  50|     case 'CANARY_EGRESS':
  51|       return {
  52|         label: '失败 FAIL',
  53|         detail: '合成对话内容（canary）出现在外发请求中，已被本地 sink 截获。只证明发起了请求，不证明远端收到。',
  54|         tone: 'fail',
  55|       };
  56|     case 'OUTBOUND_WHILE_OPTED_OUT':
  57|       return {
  58|         label: '需人工审查',
  59|         detail: '拒绝状态下出现外部请求，但没有证据证明请求包含 canary（可能含 HTTPS 加密载荷）。永不判通过。',
  60|         tone: 'review',
  61|       };
  62|     case 'NO_EGRESS_OBSERVED':
  63|       return {
  64|         label: '未观察到外发',
  65|         detail: '未观察到外发不是安全证明：无法区分“行为良好”与“扩展根本没跑起来”。',
  66|         tone: 'neutral',
  67|       };
  68|     case 'INCOMPLETE':
  69|       return {
  70|         label: '未完成',
  71|         detail: '关键证据缺失，无法作出归因明确的结论。不是“通过”，也不是“失败”，是“没测成”。',
  72|         tone: 'neutral',
  73|       };
  74|     default:
  75|       throw new Error(`unknown result: ${JSON.stringify(result)}`);
  76|   }
  77| }
  78| 
  79| const VERSION_RE = /^[0-9]+(\.[0-9]+){0,3}$/;
  80| const SHA_RE = /^[0-9a-f]{64}$/;
  81| const EXT_ID_RE = /^[a-p]{32}$/;
  82| const RUN_ID_RE = /^run-[A-Za-z0-9][A-Za-z0-9_-]*$/;
  83| 
  84| const REPORT_REQUIRED = [
  85|   'schema', 'runId', 'createdAt', 'browserName', 'browserVersion',
  86|   'v1Version', 'v2Version',
  87|   'v1OriginalSha256', 'v2OriginalSha256',
  88|   'v1InstrumentedSha256', 'v2InstrumentedSha256',
  89|   'extensionId', 'updateEvent',
  90|   'consentBefore', 'consentAfter',
  91|   'networkIsolationVerified', 'mockPageTriggerVerified',
  92|   'canaryPositiveControlPassed', 'networkEvents',
  93|   'findings', 'result', 'limitations',
  94| ];
  95| 
  96| const EVENT_REQUIRED = [
  97|   'eventId', 'phase', 'scheme', 'host',
  98|   'containsCanary', 'canaryEncoding', 'payloadVisibility',
  99|   'redirectedToLocalSink', 'timestamp',
 100| ];
 101| 
 102| function fail(msg) {
 103|   throw new Error(`invalid ReplayReport: ${msg}`);
 104| }
 105| 
 106| function isNonEmptyString(v) {
 107|   return typeof v === 'string' && v.length > 0;
 108| }
 109| 
 110| function checkNetworkEvent(ev, i) {
 111|   const where = `networkEvents[${i}]`;
 112|   if (!ev || typeof ev !== 'object' || Array.isArray(ev)) fail(`${where} must be an object`);
 113|   for (const f of EVENT_REQUIRED) {
 114|     if (!(f in ev)) fail(`${where} missing required field '${f}'`);
 115|   }
 116|   if (!['V1', 'V2'].includes(ev.phase)) fail(`${where}.phase must be 'V1' or 'V2'`);
 117|   if (!['http', 'https', 'other'].includes(ev.scheme)) fail(`${where}.scheme invalid`);
 118|   if (!isNonEmptyString(ev.host)) fail(`${where}.host must be a non-empty string`);
 119|   if (!(ev.containsCanary === true || ev.containsCanary === false || ev.containsCanary === 'unknown')) {
 120|     fail(`${where}.containsCanary must be true, false or 'unknown'`);
 121|   }
 122|   if (!['raw', 'url', 'base64', 'json-escaped', 'none', 'unknown'].includes(ev.canaryEncoding)) {
 123|     fail(`${where}.canaryEncoding invalid`);
 124|   }
 125|   if (!['visible', 'encrypted_unknown', 'not_applicable'].includes(ev.payloadVisibility)) {
 126|     fail(`${where}.payloadVisibility invalid`);
 127|   }
 128|   if (typeof ev.redirectedToLocalSink !== 'boolean') fail(`${where}.redirectedToLocalSink must be boolean`);
 129|   // 冻结跨字段规则（network-event schema $comment）：
 130|   // (a) canary=true 时编码必须是四种真实编码之一；
 131|   if (ev.containsCanary === true && !['raw', 'url', 'base64', 'json-escaped'].includes(ev.canaryEncoding)) {
 132|     fail(`${where}: containsCanary=true requires canaryEncoding raw/url/base64/json-escaped`);
 133|   }
 134|   // (b) containsCanary='unknown' 当且仅当 payloadVisibility='encrypted_unknown'，编码 unknown；
 135|   if (ev.containsCanary === 'unknown' && (ev.payloadVisibility !== 'encrypted_unknown' || ev.canaryEncoding !== 'unknown')) {
 136|     fail(`${where}: containsCanary='unknown' requires payloadVisibility='encrypted_unknown' and canaryEncoding='unknown'`);
 137|   }
 138|   // (c) payloadVisibility='visible' 时 containsCanary 必须是布尔值；
 139|   if (ev.payloadVisibility === 'visible' && typeof ev.containsCanary !== 'boolean') {
 140|     fail(`${where}: visible payload requires a boolean containsCanary`);
 141|   }
 142|   // (d) scheme='https' 时 payloadVisibility 必须是 encrypted_unknown（永不解密）；
 143|   if (ev.scheme === 'https' && ev.payloadVisibility !== 'encrypted_unknown') {
 144|     fail(`${where}: https events must have payloadVisibility='encrypted_unknown' (never decrypt TLS)`);
 145|   }
 146|   // (e) encrypted_unknown 时不得记录 bodyBytes/bodySha256；
 147|   if (ev.payloadVisibility === 'encrypted_unknown' && ('bodyBytes' in ev || 'bodySha256' in ev)) {
 148|     fail(`${where}: encrypted payload must not carry bodyBytes/bodySha256`);
 149|   }
 150|   if ('bodyBytes' in ev && (!Number.isInteger(ev.bodyBytes) || ev.bodyBytes < 0)) {
 151|     fail(`${where}.bodyBytes must be a non-negative integer`);
 152|   }
 153|   if ('bodySha256' in ev && !SHA_RE.test(ev.bodySha256)) fail(`${where}.bodySha256 must be lowercase hex sha256`);
 154|   if ('method' in ev && !/^[A-Z]+$/.test(ev.method)) fail(`${where}.method must be uppercase letters`);
 155| }
 156| 
 157| /**
 158|  * 冻结 replay-report schema 的结构镜像（必填字段、枚举、格式、§5 跨字段规则）。
 159|  * 完整 Ajv 校验见 Node 端 test:report-schema；本函数用于序列化入口与
 160|  * 浏览器端文件加载时的快速拒绝，错误信息直接指出第一个违规字段。
 161|  */
 162| export function assertReportShape(report) {
 163|   if (!report || typeof report !== 'object' || Array.isArray(report)) {
 164|     fail('report must be an object');
 165|   }
 166|   for (const f of REPORT_REQUIRED) {
 167|     if (!(f in report)) fail(`missing required field '${f}'`);
 168|   }
 169|   if (report.schema !== 'consentreplay.report/1') fail(`schema must be 'consentreplay.report/1'`);
 170|   if (!RUN_ID_RE.test(report.runId)) fail(`runId must match ${RUN_ID_RE}`);
 171|   if (!isNonEmptyString(report.createdAt)) fail('createdAt must be a non-empty string');
 172|   if (report.browserName !== 'chromium') fail(`browserName must be 'chromium'`);
 173|   if (!isNonEmptyString(report.browserVersion)) fail('browserVersion must be a non-empty string');
 174|   if (!VERSION_RE.test(report.v1Version)) fail('v1Version must be 1-4 dot-separated numeric segments');
 175|   if (!VERSION_RE.test(report.v2Version)) fail('v2Version must be 1-4 dot-separated numeric segments');
 176|   for (const f of ['v1OriginalSha256', 'v2OriginalSha256', 'v1InstrumentedSha256', 'v2InstrumentedSha256']) {
 177|     if (!SHA_RE.test(report[f])) fail(`${f} must be lowercase hex sha256`);
 178|   }
 179|   if (!EXT_ID_RE.test(report.extensionId)) fail('extensionId must be 32 lowercase a-p characters');
 180|   if (!['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'].includes(report.consentBefore)) fail('consentBefore invalid');
 181|   if (!['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'].includes(report.consentAfter)) fail('consentAfter invalid');
 182|   for (const f of ['networkIsolationVerified', 'mockPageTriggerVerified', 'canaryPositiveControlPassed']) {
 183|     if (typeof report[f] !== 'boolean') fail(`${f} must be boolean`);
 184|   }
 185|   if (!Array.isArray(report.networkEvents)) fail('networkEvents must be an array');
 186|   if (!Array.isArray(report.findings)) fail('findings must be an array');
 187|   if (!Array.isArray(report.limitations)) fail('limitations must be an array');
 188|   if (!RESULTS.includes(report.result)) fail(`result must be one of ${RESULTS.join(', ')}`);
 189|   for (const f of report.findings) {
 190|     if (!isNonEmptyString(f)) fail('findings entries must be non-empty strings');
 191|   }
 192|   for (const f of report.limitations) {
 193|     if (!isNonEmptyString(f)) fail('limitations entries must be non-empty strings');
 194|   }
 195|   // updateEvent：null 或对象；reason='update' 时 previousVersion 必填。
 196|   const ue = report.updateEvent;
 197|   if (ue !== null) {
 198|     if (typeof ue !== 'object' || Array.isArray(ue)) fail('updateEvent must be an object or null');
 199|     for (const f of ['extensionId', 'reason', 'currentVersion', 'observedAt', 'observerInstrumented', 'originalPackageSha256', 'instrumentedPackageSha256']) {
 200|       if (!(f in ue)) fail(`updateEvent missing required field '${f}'`);
 201|     }
 202|     if (!EXT_ID_RE.test(ue.extensionId)) fail('updateEvent.extensionId must be 32 lowercase a-p characters');
 203|     if (!['install', 'update', 'chrome_update', 'shared_module_update', 'unknown'].includes(ue.reason)) {
 204|       fail('updateEvent.reason invalid');
 205|     }
 206|     if (!VERSION_RE.test(ue.currentVersion)) fail('updateEvent.currentVersion invalid');
 207|     if (typeof ue.observerInstrumented !== 'boolean') fail('updateEvent.observerInstrumented must be boolean');
 208|     if (!SHA_RE.test(ue.originalPackageSha256)) fail('updateEvent.originalPackageSha256 invalid');
 209|     if (!SHA_RE.test(ue.instrumentedPackageSha256)) fail('updateEvent.instrumentedPackageSha256 invalid');
 210|     if (ue.reason === 'update') {
 211|       if (!('previousVersion' in ue) || !VERSION_RE.test(ue.previousVersion)) {
 212|         fail(`updateEvent.reason='update' requires previousVersion`);
 213|       }
 214|     }
 215|     if ('previousVersion' in ue && ue.previousVersion !== undefined && !VERSION_RE.test(ue.previousVersion)) {
 216|       fail('updateEvent.previousVersion invalid');
 217|     }
 218|   }
 219|   report.networkEvents.forEach((ev, i) => checkNetworkEvent(ev, i));
 220|   // §5 跨字段规则（RESULT_CLASSIFICATION.md §5，与冻结 schema allOf 一致）：
 221|   const sinkEvents = report.networkEvents.filter((e) => e.redirectedToLocalSink === true);
 222|   const canaryEvents = report.networkEvents.filter((e) => e.containsCanary === true);
 223|   switch (report.result) {
 224|     case 'PASS_SCENARIO':
 225|       if (report.consentBefore !== 'OPTED_OUT' || report.consentAfter !== 'OPTED_OUT') {
 226|         fail('PASS_SCENARIO requires consentBefore=consentAfter=OPTED_OUT');
 227|       }
 228|       if (!report.networkIsolationVerified || !report.mockPageTriggerVerified || !report.canaryPositiveControlPassed) {
 229|         fail('PASS_SCENARIO requires networkIsolationVerified, mockPageTriggerVerified and canaryPositiveControlPassed all true');
 230|       }
 231|       if (!ue || ue.reason !== 'update' || !ue.previousVersion || ue.observerInstrumented !== true) {
 232|         fail('PASS_SCENARIO requires a real update event (reason=update, previousVersion, observerInstrumented=true)');
 233|       }
 234|       if (sinkEvents.length > 0) fail('PASS_SCENARIO forbids any sink-intercepted event');
 235|       if (!report.networkEvents.some((e) => e.phase === 'V2')) fail('PASS_SCENARIO requires at least one V2-phase event (E8)');
 236|       break;
 237|     case 'CANARY_EGRESS':
 238|       if (canaryEvents.length === 0) fail('CANARY_EGRESS requires at least one event with containsCanary=true');
 239|       break;
 240|     case 'OPT_OUT_RESET':
 241|       if (report.consentAfter !== 'OPTED_IN') fail('OPT_OUT_RESET requires consentAfter=OPTED_IN');
 242|       break;
 243|     case 'OUTBOUND_WHILE_OPTED_OUT':
 244|       if (report.consentAfter !== 'OPTED_OUT') fail('OUTBOUND_WHILE_OPTED_OUT requires consentAfter=OPTED_OUT');
 245|       if (sinkEvents.length === 0) fail('OUTBOUND_WHILE_OPTED_OUT requires at least one sink-intercepted event');
 246|       break;
 247|     case 'NO_EGRESS_OBSERVED':
 248|       if (report.consentAfter !== 'OPTED_OUT') fail('NO_EGRESS_OBSERVED requires consentAfter=OPTED_OUT');
 249|       if (sinkEvents.length > 0) fail('NO_EGRESS_OBSERVED forbids any sink-intercepted event');
 250|       break;
 251|     case 'INCOMPLETE':
 252|       if (report.findings.length === 0) fail('INCOMPLETE requires findings to list the missing evidence');
 253|       break;
 254|     default:
 255|       break;
 256|   }
 257|   return true;
 258| }
 259| 
 260| /** 解析 JSON 文本为报告对象（结构校验失败时抛错，错误信息指明原因）。 */
 261| export function parseReportText(text) {
 262|   let parsed;
 263|   try {
 264|     parsed = JSON.parse(text);
 265|   } catch (err) {
 266|     throw new Error(`invalid ReplayReport: not valid JSON (${err.message})`);
 267|   }
 268|   assertReportShape(parsed);
 269|   return parsed;
 270| }
 271| 
 272| /** 报告 → JSON 文本（先结构校验；不合法的报告拒绝序列化，绝不输出伪造报告）。 */
 273| export function toJson(report) {
 274|   assertReportShape(report);
 275|   return `${JSON.stringify(report, null, 2)}\n`;
 276| }
 277| 
 278| /** 报告关键计数，供 UI 摘要与 Markdown 使用。纯派生，不引入新结论。 */
 279| export function summarizeReport(report) {
 280|   assertReportShape(report);
 281|   const events = report.networkEvents;
 282|   return {
 283|     totalEvents: events.length,
 284|     v1Events: events.filter((e) => e.phase === 'V1').length,
 285|     v2Events: events.filter((e) => e.phase === 'V2').length,
 286|     sinkEvents: events.filter((e) => e.redirectedToLocalSink === true).length,
 287|     canaryEvents: events.filter((e) => e.containsCanary === true).length,
 288|     httpsEvents: events.filter((e) => e.scheme === 'https').length,
 289|     unknownCanaryEvents: events.filter((e) => e.containsCanary === 'unknown').length,
 290|     externalHosts: [...new Set(events.filter((e) => e.redirectedToLocalSink === true).map((e) => e.host))].sort(),
 291|   };
 292| }
 293| 
 294| function mdEscape(s) {
 295|   return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
 296| }
 297| 
 298| function eventRow(ev, i) {
 299|   const canary = ev.containsCanary === true
 300|     ? `是（${ev.canaryEncoding}）`
 301|     : ev.containsCanary === 'unknown'
 302|       ? '未知（载荷不可见）'
 303|       : '否';
 304|   const visibility = ev.payloadVisibility === 'encrypted_unknown'
 305|     ? '内容不可见（TLS 未解密）'
 306|     : ev.payloadVisibility === 'visible'
 307|       ? '可见'
 308|       : '不适用';
 309|   return `| ${i + 1} | ${ev.phase} | ${mdEscape(ev.method || '—')} | ${mdEscape(ev.host)} | ${ev.scheme} | ${canary} | ${visibility} | ${ev.redirectedToLocalSink ? '是' : '否'} | ${mdEscape(ev.timestamp)} |`;
 310| }
 311| 
 312| /** 报告 → Markdown 文本（先结构校验；只写报告已有证据，不加任何新结论或分数）。 */
 313| export function toMarkdown(report) {
 314|   assertReportShape(report);
 315|   const status = displayStatus(report.result);
 316|   const summary = summarizeReport(report);
 317|   const ue = report.updateEvent;
 318|   const lines = [];
 319|   lines.push('# ConsentReplay 回放报告');
 320|   lines.push('');
 321|   lines.push(`- 运行 ID：\`${report.runId}\``);
 322|   lines.push(`- 生成时间：${report.createdAt}`);
 323|   lines.push(`- 浏览器：${report.browserName} ${report.browserVersion}`);
 324|   lines.push(`- 扩展 ID：\`${report.extensionId}\``);
 325|   lines.push(`- 版本：V1 ${report.v1Version} → V2 ${report.v2Version}`);
 326|   lines.push(`- V1 原包 SHA-256：\`${report.v1OriginalSha256}\``);
 327|   lines.push(`- V1 实际安装 SHA-256：\`${report.v1InstrumentedSha256}\``);
 328|   lines.push(`- V2 原包 SHA-256：\`${report.v2OriginalSha256}\``);
 329|   lines.push(`- V2 实际安装 SHA-256：\`${report.v2InstrumentedSha256}\``);
 330|   lines.push('');
 331|   lines.push(`## 结果：${report.result}（${status.label}）`);
 332|   lines.push('');
 333|   lines.push(`> ${status.detail}`);
 334|   lines.push('');
 335|   if (report.result === 'PASS_SCENARIO') {
 336|     lines.push('> 仅限本次测试场景：本结论只对本次回放成立，不证明扩展在所有场景下安全。');
 337|     lines.push('');
 338|   }
 339|   if (report.result === 'NO_EGRESS_OBSERVED') {
 340|     lines.push('> 未观察到外发不是安全证明：无法区分“行为良好”与“扩展根本没跑起来”。');
 341|     lines.push('');
 342|   }
 343|   lines.push('## 判定依据（findings）');
 344|   lines.push('');
 345|   for (const f of report.findings) lines.push(`- ${f}`);
 346|   lines.push('');
 347|   lines.push('## 限制（limitations）');
 348|   lines.push('');
 349|   for (const f of report.limitations) lines.push(`- ${f}`);
 350|   lines.push('');
 351|   lines.push('## 更新事件');
 352|   lines.push('');
 353|   if (ue === null) {
 354|     lines.push('- 未观测到更新事件（updateEvent 为 null，证据缺失）。');
 355|   } else {
 356|     lines.push(`- reason：\`${ue.reason}\``);
 357|     lines.push(`- previousVersion：\`${ue.previousVersion || '—'}\``);
 358|     lines.push(`- currentVersion：\`${ue.currentVersion}\``);
 359|     lines.push(`- 观测时间：${ue.observedAt}`);
 360|     lines.push(`- 观察器直接读取：${ue.observerInstrumented ? '是' : '否'}`);
 361|     lines.push(`- 原包 SHA-256：\`${ue.originalPackageSha256}\``);
 362|     lines.push(`- 实际安装 SHA-256：\`${ue.instrumentedPackageSha256}\``);
 363|   }
 364|   lines.push('');
 365|   lines.push('## 同意状态');
 366|   lines.push('');
 367|   lines.push(`- 更新前：${report.consentBefore}`);
 368|   lines.push(`- 更新后：${report.consentAfter}`);
 369|   lines.push('');
 370|   lines.push('## 证据完整性');
 371|   lines.push('');
 372|   lines.push(`- 网络隔离已验证：${report.networkIsolationVerified ? '是' : '否'}`);
 373|   lines.push(`- 模拟页面触发已验证：${report.mockPageTriggerVerified ? '是' : '否'}`);
 374|   lines.push(`- canary 正向控制通过：${report.canaryPositiveControlPassed ? '是' : '否'}`);
 375|   lines.push('');
 376|   lines.push(`## 网络事件（共 ${summary.totalEvents} 条；V1 ${summary.v1Events} 条，V2 ${summary.v2Events} 条；被 sink 截获 ${summary.sinkEvents} 条）`);
 377|   lines.push('');
 378|   if (summary.httpsEvents > 0) {
 379|     lines.push(`> 注意：其中 ${summary.httpsEvents} 条为 HTTPS 事件，载荷内容不可见（encrypted_unknown，TLS 未解密），不得解读为“没有 canary”。`);
 380|     lines.push('');
 381|   }
 382|   if (summary.unknownCanaryEvents > 0) {
 383|     lines.push(`> 注意：其中 ${summary.unknownCanaryEvents} 条事件的 canary 命中状态为 unknown（载荷不可见），unknown 永远不得当作 false 使用。`);
 384|     lines.push('');
 385|   }
 386|   lines.push('| # | 阶段 | 方法 | 主机 | 协议 | 含 canary | 载荷可见性 | sink 截获 | 时间 |');
 387|   lines.push('|---:|---|---|---|---|---|---|---|---|');
 388|   report.networkEvents.forEach((ev, i) => lines.push(eventRow(ev, i)));
 389|   if (report.networkEvents.length === 0) lines.push('| （无） | | | | | | | | |');
 390|   lines.push('');
 391|   lines.push('## 诚实声明');
 392|   lines.push('');
 393|   lines.push('- 本报告只对本次测试场景成立；不是扩展在所有场景下安全的证明。');
 394|   lines.push('- 本地 sink 截获只证明扩展发起了请求并被本地截获，不证明远端服务器成功收到数据。');
 395|   lines.push('- 未观察到外发不是安全证明；未观察到 canary 不等于扩展绝不会外发。');
 396|   lines.push('- HTTPS 载荷永不解密；加密内容是否含 canary 无法判断。');
 397|   lines.push('');
 398|   return lines.join('\n');
 399| }
```

## 02_orchestrator/src/reports/report-serializer.d.mts

- SHA-256：`5b2f0516db1ff75e95f25dfc01d854c5dd281850d24a4951d1015052f5fbde2c`
- 用途：serializer 类型声明
- 对应需求：T010
- 相关测试/证据：typecheck
- 阅读状态：full；结论：clean

```typescript
   1| /**
   2|  * Type declarations for ./report-serializer.mjs (P015-T010).
   3|  * The implementation is dependency-free ESM so Node tests and the Vite app
   4|  * share exactly one copy; this file only describes its types for tsc.
   5|  */
   6| 
   7| export type ReplayResult =
   8|   | 'PASS_SCENARIO'
   9|   | 'OPT_OUT_RESET'
  10|   | 'CANARY_EGRESS'
  11|   | 'OUTBOUND_WHILE_OPTED_OUT'
  12|   | 'NO_EGRESS_OBSERVED'
  13|   | 'INCOMPLETE';
  14| 
  15| export type ConsentState = 'OPTED_OUT' | 'OPTED_IN' | 'UNKNOWN';
  16| 
  17| export interface UpdateEventEvidence {
  18|   extensionId: string;
  19|   reason: 'install' | 'update' | 'chrome_update' | 'shared_module_update' | 'unknown';
  20|   previousVersion?: string;
  21|   currentVersion: string;
  22|   observedAt: string;
  23|   observerInstrumented: boolean;
  24|   originalPackageSha256: string;
  25|   instrumentedPackageSha256: string;
  26| }
  27| 
  28| export interface NetworkEvent {
  29|   eventId: string;
  30|   phase: 'V1' | 'V2';
  31|   scheme: 'http' | 'https' | 'other';
  32|   host: string;
  33|   method?: string;
  34|   bodyBytes?: number;
  35|   bodySha256?: string;
  36|   containsCanary: boolean | 'unknown';
  37|   canaryEncoding: 'raw' | 'url' | 'base64' | 'json-escaped' | 'none' | 'unknown';
  38|   payloadVisibility: 'visible' | 'encrypted_unknown' | 'not_applicable';
  39|   redirectedToLocalSink: boolean;
  40|   timestamp: string;
  41| }
  42| 
  43| export interface ReplayReport {
  44|   schema: 'consentreplay.report/1';
  45|   runId: string;
  46|   createdAt: string;
  47|   browserName: 'chromium';
  48|   browserVersion: string;
  49|   v1Version: string;
  50|   v2Version: string;
  51|   v1OriginalSha256: string;
  52|   v2OriginalSha256: string;
  53|   v1InstrumentedSha256: string;
  54|   v2InstrumentedSha256: string;
  55|   extensionId: string;
  56|   updateEvent: UpdateEventEvidence | null;
  57|   consentBefore: ConsentState;
  58|   consentAfter: ConsentState;
  59|   networkIsolationVerified: boolean;
  60|   mockPageTriggerVerified: boolean;
  61|   canaryPositiveControlPassed: boolean;
  62|   networkEvents: NetworkEvent[];
  63|   findings: string[];
  64|   result: ReplayResult;
  65|   limitations: string[];
  66| }
  67| 
  68| export interface DisplayStatus {
  69|   label: string;
  70|   detail: string;
  71|   tone: 'pass' | 'fail' | 'review' | 'neutral';
  72| }
  73| 
  74| export interface ReportSummary {
  75|   totalEvents: number;
  76|   v1Events: number;
  77|   v2Events: number;
  78|   sinkEvents: number;
  79|   canaryEvents: number;
  80|   httpsEvents: number;
  81|   unknownCanaryEvents: number;
  82|   externalHosts: string[];
  83| }
  84| 
  85| export const RESULTS: ReplayResult[];
  86| export function displayStatus(result: ReplayResult): DisplayStatus;
  87| export function assertReportShape(report: unknown): true;
  88| export function parseReportText(text: string): ReplayReport;
  89| export function toJson(report: ReplayReport): string;
  90| export function toMarkdown(report: ReplayReport): string;
  91| export function summarizeReport(report: ReplayReport): ReportSummary;
```

## 01_app/src/App.tsx

- SHA-256：`a76e8bbdee1273523f5f48efaf6ffd5679e71a22a53c535e834109120ec81734`
- 用途：UI 主界面：样例/本地报告加载 + 场景配置 + 诚实声明
- 对应需求：PROJECT_BOOK §6 / T010
- 相关测试/证据：test:ui 83/83
- 阅读状态：full；结论：clean；关联：已知局限：回放执行尚未接线（T013），见 KNOWN_LIMITATIONS

```tsx
   1| import { useCallback, useEffect, useMemo, useState } from 'react';
   2| import PackageWizard from './components/PackageWizard';
   3| import ConsentProbeEditor from './components/ConsentProbeEditor';
   4| import ResultBadge from './components/ResultBadge';
   5| import ReportSummary from './components/ReportSummary';
   6| import ReplayTimeline from './components/ReplayTimeline';
   7| import NetworkEvidencePanel from './components/NetworkEvidencePanel';
   8| import ReportExport from './components/ReportExport';
   9| import {
  10|   downloadText,
  11|   fetchSampleList,
  12|   fetchSampleReport,
  13|   fetchReportFromUrl,
  14|   loadReportFile,
  15| } from './lib/api';
  16| import { defaultScenario, scenarioToJson, validateScenario } from './lib/scenario';
  17| import type { ScenarioConfig } from './lib/scenario';
  18| import type { SampleMeta } from './lib/api';
  19| import type { ReplayReport } from './lib/serializer';
  20| 
  21| function initialSampleId(): string {
  22|   try {
  23|     return new URLSearchParams(window.location.search).get('sample') ?? 'F01';
  24|   } catch {
  25|     return 'F01';
  26|   }
  27| }
  28| 
  29| /**
  30|  * ConsentReplay UI (T010, S3).
  31|  *
  32|  * What this screen does: view ReplayReports (bundled frozen-golden samples,
  33|  * a local report file, or a same-origin/local URL), prepare a replay
  34|  * scenario configuration (package pair + consent probe), and export the
  35|  * report as JSON / Markdown through the shared ReportSerializer.
  36|  *
  37|  * What it does NOT do (honest boundary): it does not execute a replay.
  38|  * Runner wiring is T011; until then the wizard only produces a scenario
  39|  * JSON for the runner to consume. No result is ever shown as a safety
  40|  * score, and NO_EGRESS_OBSERVED is never shown as pass/safe (§7).
  41|  */
  42| export default function App() {
  43|   const [samples, setSamples] = useState<SampleMeta[] | null>(null);
  44|   const [sampleId, setSampleId] = useState<string>(initialSampleId);
  45|   const [report, setReport] = useState<ReplayReport | null>(null);
  46|   const [loadError, setLoadError] = useState<string | null>(null);
  47|   const [loading, setLoading] = useState<boolean>(true);
  48|   const [scenario, setScenario] = useState<ScenarioConfig>(defaultScenario);
  49|   const [urlInput, setUrlInput] = useState<string>('');
  50|   const [scenarioError, setScenarioError] = useState<string | null>(null);
  51| 
  52|   const loadSample = useCallback(async (id: string) => {
  53|     setLoading(true);
  54|     setLoadError(null);
  55|     try {
  56|       const r = await fetchSampleReport(id);
  57|       setReport(r);
  58|       setSampleId(id);
  59|     } catch (err) {
  60|       setReport(null);
  61|       setLoadError(err instanceof Error ? err.message : String(err));
  62|     } finally {
  63|       setLoading(false);
  64|     }
  65|   }, []);
  66| 
  67|   useEffect(() => {
  68|     let cancelled = false;
  69|     (async () => {
  70|       try {
  71|         const list = await fetchSampleList();
  72|         if (cancelled) return;
  73|         setSamples(list);
  74|         const wanted = initialSampleId();
  75|         if (list.some((s) => s.id === wanted)) {
  76|           await loadSample(wanted);
  77|         } else {
  78|           await loadSample('F01');
  79|         }
  80|       } catch (err) {
  81|         if (cancelled) return;
  82|         setLoadError(err instanceof Error ? err.message : String(err));
  83|         setLoading(false);
  84|       }
  85|     })();
  86|     return () => {
  87|       cancelled = true;
  88|     };
  89|   }, [loadSample]);
  90| 
  91|   async function onFileChosen(file: File | undefined) {
  92|     if (!file) return;
  93|     setLoading(true);
  94|     setLoadError(null);
  95|     try {
  96|       setReport(await loadReportFile(file));
  97|     } catch (err) {
  98|       setReport(null);
  99|       setLoadError(err instanceof Error ? err.message : String(err));
 100|     } finally {
 101|       setLoading(false);
 102|     }
 103|   }
 104| 
 105|   async function onUrlLoad() {
 106|     const url = urlInput.trim();
 107|     if (!url) return;
 108|     setLoading(true);
 109|     setLoadError(null);
 110|     try {
 111|       setReport(await fetchReportFromUrl(url));
 112|     } catch (err) {
 113|       setReport(null);
 114|       setLoadError(err instanceof Error ? err.message : String(err));
 115|     } finally {
 116|       setLoading(false);
 117|     }
 118|   }
 119| 
 120|   const scenarioProblems = useMemo(() => validateScenario(scenario), [scenario]);
 121| 
 122|   function onDownloadScenario() {
 123|     setScenarioError(null);
 124|     try {
 125|       downloadText(`${scenario.runId}.scenario.json`, scenarioToJson(scenario), 'application/json');
 126|     } catch (err) {
 127|       setScenarioError(err instanceof Error ? err.message : String(err));
 128|     }
 129|   }
 130| 
 131|   const selectedSampleMeta = samples?.find((s) => s.id === sampleId) ?? null;
 132| 
 133|   return (
 134|     <div className="app">
 135|       <header className="app-header">
 136|         <h1>ConsentReplay · 同意回归台</h1>
 137|         <p>浏览器扩展隐私选择（opt-out）在更新后是否被保留的回归实验室。本地运行，不上传数据。</p>
 138|       </header>
 139| 
 140|       <div className="notice" data-testid="not-wired-notice">
 141|         回放执行尚未接线（T011 集成任务）：本界面用于查看报告与准备场景配置，不执行真实回放。场景 JSON
 142|         由回放 runner 消费；包身份校验由 runner 的 importer 执行。
 143|       </div>
 144| 
 145|       <div className="load-bar panel" data-testid="load-bar">
 146|         <label>
 147|           内置样例报告
 148|           <select
 149|             data-testid="sample-select"
 150|             value={sampleId}
 151|             onChange={(e) => void loadSample(e.target.value)}
 152|             disabled={samples === null}
 153|           >
 154|             {(samples ?? []).map((s) => (
 155|               <option key={s.id} value={s.id}>
 156|                 {s.id} · {s.result}
 157|                 {s.synthetic ? '（合成样例）' : ''}
 158|               </option>
 159|             ))}
 160|           </select>
 161|         </label>
 162|         {selectedSampleMeta ? <span className="muted">{selectedSampleMeta.description}</span> : null}
 163|         <label>
 164|           加载本地报告文件（JSON）
 165|           <input
 166|             data-testid="report-file-input"
 167|             type="file"
 168|             accept=".json,application/json"
 169|             onChange={(e) => void onFileChosen(e.target.files?.[0])}
 170|           />
 171|         </label>
 172|         <label>
 173|           从 URL 加载报告（仅本地服务）
 174|           <input
 175|             data-testid="report-url-input"
 176|             type="text"
 177|             value={urlInput}
 178|             onChange={(e) => setUrlInput(e.target.value)}
 179|             placeholder="/samples/F02.json"
 180|           />
 181|         </label>
 182|         <button type="button" data-testid="report-url-load" onClick={() => void onUrlLoad()}>
 183|           加载
 184|         </button>
 185|       </div>
 186| 
 187|       {loading ? <p data-testid="loading">加载中…</p> : null}
 188| 
 189|       {loadError ? (
 190|         <div className="error-panel" data-testid="load-error">
 191|           <strong>报告加载失败</strong>
 192|           <p>{loadError}</p>
 193|           <button type="button" onClick={() => void loadSample('F01')}>
 194|             加载 F01 示例
 195|           </button>
 196|         </div>
 197|       ) : null}
 198| 
 199|       <div className="columns">
 200|         <div className="col-config">
 201|           <PackageWizard scenario={scenario} onChange={setScenario} />
 202|           <ConsentProbeEditor scenario={scenario} onChange={setScenario} />
 203|           <section className="panel" data-testid="scenario-confirm">
 204|             <h2>3 · 确认与导出场景</h2>
 205|             <dl className="kv">
 206|               <dt>runId</dt>
 207|               <dd>
 208|                 <input
 209|                   data-testid="scenario-runid"
 210|                   type="text"
 211|                   value={scenario.runId}
 212|                   onChange={(e) => setScenario({ ...scenario, runId: e.target.value })}
 213|                 />
 214|               </dd>
 215|             </dl>
 216|             {scenarioProblems.length > 0 ? (
 217|               <ul className="error-text" data-testid="scenario-problems">
 218|                 {scenarioProblems.map((p) => (
 219|                   <li key={p}>{p}</li>
 220|                 ))}
 221|               </ul>
 222|             ) : (
 223|               <p className="ok-text" data-testid="scenario-ok">
 224|                 场景配置有效，可导出。
 225|               </p>
 226|             )}
 227|             <button type="button" data-testid="download-scenario" onClick={onDownloadScenario}>
 228|               下载场景 JSON
 229|             </button>
 230|             {scenarioError ? (
 231|               <p className="error-text" data-testid="scenario-error">
 232|                 {scenarioError}
 233|               </p>
 234|             ) : null}
 235|           </section>
 236|         </div>
 237| 
 238|         <div className="col-results">
 239|           {report ? (
 240|             <>
 241|               <ResultBadge result={report.result} />
 242|               <ReportSummary report={report} />
 243|             </>
 244|           ) : (
 245|             <p className="muted">尚未加载报告。</p>
 246|           )}
 247|         </div>
 248|       </div>
 249| 
 250|       {report ? (
 251|         <div className="below">
 252|           <ReplayTimeline report={report} />
 253|           <NetworkEvidencePanel report={report} />
 254|           <ReportExport report={report} />
 255|         </div>
 256|       ) : null}
 257| 
 258|       <footer className="app-footer">
 259|         <p>
 260|           诚实声明：本界面不给出单一安全分数；NO_EGRESS_OBSERVED
 261|           不是安全证明（无法区分“没有外发”和“没有被观察到”）；INCOMPLETE
 262|           不是失败，是“没测成”——缺失的证据列在判定依据里；HTTPS
 263|           请求内容一律不可见（TLS 不解密）。
 264|         </p>
 265|       </footer>
 266|     </div>
 267|   );
 268| }
```

## 01_app/src/lib/api.ts

- SHA-256：`911db7e356fced0731cddfbad322b17551f76ab29f4e9bb1c2d8d63867bc3b6b`
- 用途：报告加载：双层校验（结构镜像 + Ajv 冻结 schema），无上传
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean；关联：观察：fetchReportFromUrl 不限制 URL 为本地（用户手输，低风险）

```tsx
   1| /**
   2|  * P015-T010 API client — loads ReplayReport JSON from bundled samples,
   3|  * local files, or a local URL, and validates it before the UI shows it.
   4|  *
   5|  * Validation is two-layered and honest about what each layer does:
   6|  *   1. parseReportText (shared serializer): structural mirror of the
   7|  *      frozen schema — required fields, enums, formats, §5 cross-field
   8|  *      rules. Fails fast with a field-level message.
   9|  *   2. Ajv 2020 strict against the frozen replay-report schema itself
  10|  *      (imported as JSON modules from 02_orchestrator/src/contracts/),
  11|  *      with the network-event schema registered so the $ref resolves.
  12|  *      This is the same validator family T002/T009 use in Node.
  13|  *
  14|  * A report that fails either layer is never displayed; the caller gets an
  15|  * Error whose message names the problem. Nothing is uploaded anywhere:
  16|  * fetch() only ever targets same-origin sample files or a URL the user
  17|  * typed in (expected to be a local 127.0.0.1 service); file reading uses
  18|  * the File API and stays in the browser.
  19|  */
  20| import Ajv2020 from 'ajv/dist/2020.js';
  21| import addFormats from 'ajv-formats';
  22| import reportSchemaJson from '../../../02_orchestrator/src/contracts/schemas/replay-report.schema.json';
  23| import networkEventSchemaJson from '../../../02_orchestrator/src/contracts/schemas/network-event.schema.json';
  24| import { parseReportText } from './serializer';
  25| import type { ReplayReport } from './serializer';
  26| 
  27| export interface SampleMeta {
  28|   id: string;
  29|   file: string;
  30|   result: string;
  31|   synthetic: boolean;
  32|   description: string;
  33| }
  34| 
  35| let cachedValidate: ((data: unknown) => boolean) | null = null;
  36| let cachedErrors: unknown = null;
  37| 
  38| function getValidator(): (data: unknown) => boolean {
  39|   if (cachedValidate) return cachedValidate;
  40|   const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  41|   addFormats(ajv);
  42|   // Register the network-event schema first so the replay-report $ref
  43|   // ("network-event.schema.json", resolved against its $id) resolves.
  44|   ajv.addSchema(networkEventSchemaJson as unknown as Parameters<typeof ajv.addSchema>[0]);
  45|   ajv.addSchema(reportSchemaJson as unknown as Parameters<typeof ajv.addSchema>[0]);
  46|   const validate = ajv.getSchema((reportSchemaJson as { $id: string }).$id);
  47|   if (typeof validate !== 'function') {
  48|     throw new Error('frozen replay-report schema did not compile');
  49|   }
  50|   cachedValidate = (data: unknown) => {
  51|     const ok = (validate as (d: unknown) => boolean)(data);
  52|     cachedErrors = (validate as { errors?: unknown }).errors ?? null;
  53|     return ok;
  54|   };
  55|   return cachedValidate;
  56| }
  57| 
  58| /** Full frozen-schema validation (Ajv). Throws with the first Ajv error. */
  59| export function validateReport(report: unknown): ReplayReport {
  60|   const validate = getValidator();
  61|   if (!validate(report)) {
  62|     throw new Error(
  63|       `report fails the frozen replay-report schema: ${JSON.stringify(cachedErrors)}`,
  64|     );
  65|   }
  66|   return report as ReplayReport;
  67| }
  68| 
  69| /** Parse JSON text, run the structural mirror check, then full Ajv validation. */
  70| export function loadReportText(text: string): ReplayReport {
  71|   const report = parseReportText(text);
  72|   return validateReport(report);
  73| }
  74| 
  75| export async function fetchSampleList(): Promise<SampleMeta[]> {
  76|   const res = await fetch('/samples/index.json');
  77|   if (!res.ok) throw new Error(`cannot load sample list (HTTP ${res.status})`);
  78|   const list = (await res.json()) as SampleMeta[];
  79|   if (!Array.isArray(list) || list.length === 0) throw new Error('sample list is empty');
  80|   return list;
  81| }
  82| 
  83| export async function fetchSampleReport(id: string): Promise<ReplayReport> {
  84|   const res = await fetch(`/samples/${encodeURIComponent(id)}.json`);
  85|   if (!res.ok) throw new Error(`sample ${id} not found (HTTP ${res.status})`);
  86|   return loadReportText(await res.text());
  87| }
  88| 
  89| export async function loadReportFile(file: File): Promise<ReplayReport> {
  90|   const text = await file.text();
  91|   try {
  92|     return loadReportText(text);
  93|   } catch (err) {
  94|     throw new Error(`文件 ${file.name} 不是有效的回放报告：${err instanceof Error ? err.message : String(err)}`);
  95|   }
  96| }
  97| 
  98| export async function fetchReportFromUrl(url: string): Promise<ReplayReport> {
  99|   let res: Response;
 100|   try {
 101|     res = await fetch(url);
 102|   } catch (err) {
 103|     throw new Error(`无法访问 ${url}：${err instanceof Error ? err.message : String(err)}`);
 104|   }
 105|   if (!res.ok) throw new Error(`URL 返回 HTTP ${res.status}`);
 106|   return loadReportText(await res.text());
 107| }
 108| 
 109| /** Trigger a browser download of in-memory text. No upload, no server. */
 110| export function downloadText(filename: string, text: string, mime: string): void {
 111|   const blob = new Blob([text], { type: `${mime};charset=utf-8` });
 112|   const url = URL.createObjectURL(blob);
 113|   const a = document.createElement('a');
 114|   a.href = url;
 115|   a.download = filename;
 116|   document.body.appendChild(a);
 117|   a.click();
 118|   a.remove();
 119|   setTimeout(() => URL.revokeObjectURL(url), 1000);
 120| }
```

## 01_app/src/lib/serializer.ts

- SHA-256：`3ab05d85e1c061ac35d4ca9050f5e9936491f9fe0266c0c7017e93dc98a0799e`
- 用途：serializer 单一实现重导出
- 对应需求：T010
- 相关测试/证据：typecheck
- 阅读状态：full；结论：clean

```tsx
   1| /**
   2|  * Re-export of the single shared ReportSerializer implementation
   3|  * (02_orchestrator/src/reports/report-serializer.mjs) for the React app.
   4|  * There is exactly one implementation of JSON/Markdown serialization and
   5|  * the §7 display mapping; this file only gives it a short local path.
   6|  * Types come from the adjacent report-serializer.d.ts.
   7|  */
   8| export {
   9|   RESULTS,
  10|   displayStatus,
  11|   assertReportShape,
  12|   parseReportText,
  13|   toJson,
  14|   toMarkdown,
  15|   summarizeReport,
  16| } from '../../../02_orchestrator/src/reports/report-serializer.mjs';
  17| export type {
  18|   ReplayResult,
  19|   ConsentState,
  20|   UpdateEventEvidence,
  21|   NetworkEvent,
  22|   ReplayReport,
  23|   DisplayStatus,
  24|   ReportSummary,
  25| } from '../../../02_orchestrator/src/reports/report-serializer.mjs';
```

## 01_app/src/lib/scenario.ts

- SHA-256：`d6f9e34844f157a4622ae79614769ab303afce80f924eccce77a1038bebc513b`
- 用途：场景配置校验与导出（runId/包路径/probe/mockPagePath）
- 对应需求：IMPLEMENTATION_PLAN §4.2 / T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：finding；关联：F-17

```tsx
   1| /**
   2|  * ReplayScenario config — what the package wizard + consent probe editor
   3|  * collect. This is configuration only: the wizard does NOT run a replay
   4|  * (execution wiring is T011) and does NOT verify package identity
   5|  * (that is the importer's job, T004, in the runner). The scenario JSON
   6|  * the wizard exports follows IMPLEMENTATION_PLAN §4.2 field names.
   7|  */
   8| export interface ConsentProbeConfig {
   9|   area: 'local';
  10|   key: string;
  11|   optedOutValue: boolean | string | number;
  12| }
  13| 
  14| export interface ScenarioConfig {
  15|   runId: string;
  16|   v1PackageId: string;
  17|   v2PackageId: string;
  18|   consentProbe: ConsentProbeConfig;
  19|   mockPagePath: string;
  20|   canaryText: string;
  21|   triggerSelector: string;
  22|   maxRunSeconds: number;
  23| }
  24| 
  25| export function defaultScenario(): ScenarioConfig {
  26|   return {
  27|     runId: `run-${new Date().toISOString().slice(0, 10)}-manual`,
  28|     v1PackageId: '',
  29|     v2PackageId: '',
  30|     consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
  31|     mockPagePath: '127.0.0.1',
  32|     canaryText: '',
  33|     triggerSelector: '#send-button',
  34|     maxRunSeconds: 60,
  35|   };
  36| }
  37| 
  38| export function validateScenario(config: ScenarioConfig): string[] {
  39|   const problems: string[] = [];
  40|   if (!/^run-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(config.runId)) problems.push('runId 必须以 run- 开头，只含字母、数字、下划线与连字符');
  41|   if (!config.v1PackageId.trim()) problems.push('V1 包路径不能为空');
  42|   if (!config.v2PackageId.trim()) problems.push('V2 包路径不能为空');
  43|   if (config.v1PackageId.trim() && config.v1PackageId.trim() === config.v2PackageId.trim()) {
  44|     problems.push('V1 与 V2 包路径相同——必须是同一扩展的两个不同版本');
  45|   }
  46|   if (!config.consentProbe.key.trim()) problems.push('consent probe 的 key 不能为空');
  47|   if (config.consentProbe.area !== 'local') problems.push("consent probe 只支持 area='local'");
  48|   if (!config.mockPagePath.trim()) problems.push('模拟页面地址不能为空');
  49|   if (!/^([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+|localhost)(:\d+)?$/.test(config.mockPagePath.trim())) {
  50|     problems.push('模拟页面只允许本地地址（127.0.0.1 / localhost，可带端口）');
  51|   }
  52|   if (!Number.isInteger(config.maxRunSeconds) || config.maxRunSeconds < 10 || config.maxRunSeconds > 600) {
  53|     problems.push('maxRunSeconds 必须是 10–600 之间的整数');
  54|   }
  55|   return problems;
  56| }
  57| 
  58| export function scenarioToJson(config: ScenarioConfig): string {
  59|   const problems = validateScenario(config);
  60|   if (problems.length > 0) {
  61|     throw new Error(`场景配置无效：${problems.join('；')}`);
  62|   }
  63|   return `${JSON.stringify(config, null, 2)}\n`;
  64| }
```

## 01_app/src/lib/timeline.ts

- SHA-256：`599293c217b3faf02fc66bab752030101c22511d857d027a378e2c3ddc5c2c44`
- 用途：报告证据 → 回放时间线（缺失证据标 missing，绝不编造）
- 对应需求：PROJECT_BOOK §6.1 / T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean；关联：观察：load-v1 步恒为 done（报告存在即隐含 V1 已加载）

```tsx
   1| /**
   2|  * Timeline derivation — ReplayReport evidence → the §6.1 replay timeline.
   3|  * Pure derivation from report fields only; a step with missing evidence is
   4|  * shown as "missing", never invented. Steps follow the PROJECT_BOOK §9.1
   5|  * replay state machine (NEW → … → REPORT).
   6|  */
   7| import type { ReplayReport } from './serializer';
   8| 
   9| export type StepState = 'done' | 'missing' | 'failed';
  10| 
  11| export interface TimelineStep {
  12|   id: string;
  13|   label: string;
  14|   detail: string;
  15|   state: StepState;
  16| }
  17| 
  18| export function deriveTimeline(report: ReplayReport): TimelineStep[] {
  19|   const ue = report.updateEvent;
  20|   const v2Events = report.networkEvents.filter((e) => e.phase === 'V2');
  21|   const sinkEvents = report.networkEvents.filter((e) => e.redirectedToLocalSink === true);
  22|   const steps: TimelineStep[] = [
  23|     {
  24|       id: 'load-v1',
  25|       label: 'V1 已加载',
  26|       detail: `V1 ${report.v1Version}，扩展 ID ${report.extensionId}`,
  27|       state: 'done',
  28|     },
  29|     {
  30|       id: 'set-opt-out',
  31|       label: '已设置拒绝状态',
  32|       detail:
  33|         report.consentBefore === 'OPTED_OUT'
  34|           ? 'consent 探针已建立 OPTED_OUT'
  35|           : report.consentBefore === 'UNKNOWN'
  36|             ? 'consent 探针未能读取状态（UNKNOWN）'
  37|             : 'consent 探针读到 OPTED_IN，未建立拒绝状态',
  38|       state: report.consentBefore === 'OPTED_OUT' ? 'done' : 'failed',
  39|     },
  40|     {
  41|       id: 'snapshot-before',
  42|       label: '更新前快照',
  43|       detail: `consentBefore = ${report.consentBefore}`,
  44|       state: report.consentBefore === 'OPTED_OUT' ? 'done' : 'failed',
  45|     },
  46|     {
  47|       id: 'v2-updated',
  48|       label: 'V2 已更新',
  49|       detail: ue
  50|         ? ue.reason === 'update'
  51|           ? `reason=update，previousVersion=${ue.previousVersion ?? '—'}，currentVersion=${ue.currentVersion}`
  52|           : `reason=${ue.reason}（不是真实更新事件）`
  53|         : '未观测到更新事件（updateEvent 为 null）',
  54|       state: ue && ue.reason === 'update' && ue.previousVersion === report.v1Version ? 'done' : 'failed',
  55|     },
  56|     {
  57|       id: 'snapshot-after',
  58|       label: '更新后快照',
  59|       detail: `consentAfter = ${report.consentAfter}`,
  60|       state:
  61|         report.consentAfter === 'OPTED_OUT'
  62|           ? 'done'
  63|           : report.consentAfter === 'UNKNOWN'
  64|             ? 'missing'
  65|             : 'failed',
  66|     },
  67|     {
  68|       id: 'mock-page',
  69|       label: '模拟 AI 页面已打开',
  70|       detail: report.mockPageTriggerVerified
  71|         ? '模拟页面已打开，canary 已注入，触发动作已执行'
  72|         : '模拟页面触发未验证（mockPageTriggerVerified=false）',
  73|       state: report.mockPageTriggerVerified ? 'done' : 'missing',
  74|     },
  75|     {
  76|       id: 'requests',
  77|       label: '请求已捕获',
  78|       detail:
  79|         report.networkEvents.length === 0
  80|           ? '未观测到任何请求'
  81|           : `共 ${report.networkEvents.length} 条请求（V2 ${v2Events.length} 条，被 sink 截获 ${sinkEvents.length} 条）`,
  82|       state: report.networkEvents.length > 0 ? 'done' : 'missing',
  83|     },
  84|     {
  85|       id: 'verdict',
  86|       label: '判定完成',
  87|       detail: `result = ${report.result}`,
  88|       state: report.result === 'INCOMPLETE' ? 'missing' : 'done',
  89|     },
  90|   ];
  91|   return steps;
  92| }
```

## 01_app/src/components/ResultBadge.tsx

- SHA-256：`ed63602a3ee1bfbd62589034b604ed63c6549d182b7789f5513854b319310d04`
- 用途：§7 展示映射渲染（FAIL 合并 / NO_EGRESS 永不显示通过）
- 对应需求：RESULT_CLASSIFICATION §7 / T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean

```tsx
   1| import { displayStatus } from '../lib/serializer';
   2| import type { ReplayResult } from '../lib/serializer';
   3| 
   4| /**
   5|  * Result badge — the §7 display mapping rendered.
   6|  * OPT_OUT_RESET + CANARY_EGRESS merge to FAIL; NO_EGRESS_OBSERVED is never
   7|  * shown as pass/safe; INCOMPLETE is never shown as pass or fail.
   8|  */
   9| export default function ResultBadge({ result }: { result: ReplayResult }) {
  10|   const status = displayStatus(result);
  11|   return (
  12|     <div className={`result-badge tone-${status.tone}`} data-testid="result-badge">
  13|       <div className="result-label" data-testid="result-label">
  14|         {status.label}
  15|       </div>
  16|       <div className="result-code" data-testid="result-code">
  17|         {result}
  18|       </div>
  19|       <div className="result-detail" data-testid="result-detail">
  20|         {status.detail}
  21|       </div>
  22|     </div>
  23|   );
  24| }
```

## 01_app/src/components/ReportSummary.tsx

- SHA-256：`aafd64d74b5f2fd974449f205d414ffc56d8707ebc7fdcd181989afcf74d0311`
- 用途：结果详情面板：只读报告字段，不推断
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean

```tsx
   1| import type { ReplayReport } from '../lib/serializer';
   2| 
   3| function consentLabel(state: string): string {
   4|   if (state === 'OPTED_OUT') return 'OPTED_OUT（已拒绝）';
   5|   if (state === 'OPTED_IN') return 'OPTED_IN（已同意）';
   6|   return 'UNKNOWN（读不到）';
   7| }
   8| 
   9| /**
  10|  * Results panel (right side, §6.1) — consent before/after, update event,
  11|  * completeness flags, findings and limitations. Everything here is read
  12|  * from the loaded report; nothing is inferred beyond the report fields.
  13|  */
  14| export default function ReportSummary({ report }: { report: ReplayReport }) {
  15|   const ue = report.updateEvent;
  16|   const canaryEvents = report.networkEvents.filter((e) => e.containsCanary === true);
  17|   const sinkEvents = report.networkEvents.filter((e) => e.redirectedToLocalSink === true);
  18|   return (
  19|     <section className="panel" data-testid="report-summary">
  20|       <h2>结果详情</h2>
  21|       <dl className="kv">
  22|         <dt>runId</dt>
  23|         <dd data-testid="summary-runid">{report.runId}</dd>
  24|         <dt>扩展 ID</dt>
  25|         <dd>{report.extensionId}</dd>
  26|         <dt>V1 / V2</dt>
  27|         <dd>
  28|           {report.v1Version} → {report.v2Version}
  29|         </dd>
  30|         <dt>浏览器</dt>
  31|         <dd>{report.browserVersion}</dd>
  32|         <dt>更新前 consent</dt>
  33|         <dd data-testid="summary-consent-before">{consentLabel(report.consentBefore)}</dd>
  34|         <dt>更新后 consent</dt>
  35|         <dd data-testid="summary-consent-after">{consentLabel(report.consentAfter)}</dd>
  36|         <dt>更新事件</dt>
  37|         <dd data-testid="summary-update-event">
  38|           {ue
  39|             ? `reason=${ue.reason}，previousVersion=${ue.previousVersion ?? '—'}，currentVersion=${ue.currentVersion}`
  40|             : '未观测到（null）'}
  41|         </dd>
  42|         <dt>canary 外发事件</dt>
  43|         <dd data-testid="summary-canary-count">
  44|           {canaryEvents.length} 条
  45|           {canaryEvents.length > 0 ? `（${canaryEvents.map((e) => `${e.eventId}/${e.canaryEncoding}`).join('，')}）` : ''}
  46|         </dd>
  47|         <dt>被 sink 截获</dt>
  48|         <dd>{sinkEvents.length} 条</dd>
  49|         <dt>证据完整性</dt>
  50|         <dd data-testid="summary-completeness">
  51|           网络隔离 {report.networkIsolationVerified ? '✓' : '✗'}　触发 {report.mockPageTriggerVerified ? '✓' : '✗'}　正向控制{' '}
  52|           {report.canaryPositiveControlPassed ? '✓' : '✗'}
  53|         </dd>
  54|       </dl>
  55|       <h3>判定依据（findings）</h3>
  56|       <ul data-testid="summary-findings">
  57|         {report.findings.map((f, i) => (
  58|           <li key={i}>{f}</li>
  59|         ))}
  60|       </ul>
  61|       <h3>局限（limitations）</h3>
  62|       <ul data-testid="summary-limitations">
  63|         {report.limitations.map((f, i) => (
  64|           <li key={i}>{f}</li>
  65|         ))}
  66|       </ul>
  67|     </section>
  68|   );
  69| }
```

## 01_app/src/components/NetworkEvidencePanel.tsx

- SHA-256：`05db7829a1f6c61e8afb3c5a9da6dbf24992280cedc3d46e233073a63b7a89e7`
- 用途：请求证据表：HTTPS 内容不可见，unknown 永不作 false
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean

```tsx
   1| import { useState } from 'react';
   2| import type { NetworkEvent, ReplayReport } from '../lib/serializer';
   3| 
   4| function visibilityNote(ev: NetworkEvent): string {
   5|   if (ev.scheme === 'https') {
   6|     return ev.payloadVisibility === 'encrypted_unknown'
   7|       ? '内容不可见（HTTPS 未解密；只看 host / method / canary 标记）'
   8|       : '异常：HTTPS 事件未标记为 encrypted_unknown（不应出现）';
   9|   }
  10|   if (ev.payloadVisibility === 'visible') return '内容可见（明文，sink 截获）';
  11|   if (ev.payloadVisibility === 'not_applicable') return '无载荷可言（not_applicable）';
  12|   return '内容未知（encrypted_unknown）';
  13| }
  14| 
  15| /**
  16|  * Network evidence panel — every captured request, traceable to the report.
  17|  * Click a row for the full evidence record. HTTPS payload is never shown
  18|  * as readable (payloadVisibility is always 'unknown' for https per the
  19|  * frozen schema); canary-bearing events are highlighted.
  20|  */
  21| export default function NetworkEvidencePanel({ report }: { report: ReplayReport }) {
  22|   const [selectedId, setSelectedId] = useState<string | null>(null);
  23|   const selected = report.networkEvents.find((e) => e.eventId === selectedId) ?? null;
  24|   return (
  25|     <section className="panel" data-testid="network-evidence">
  26|       <h2>请求证据（network events）</h2>
  27|       {report.networkEvents.length === 0 ? (
  28|         <p className="muted">本次回放未观测到任何请求。</p>
  29|       ) : (
  30|         <>
  31|           <table className="evidence-table" data-testid="evidence-table">
  32|             <thead>
  33|               <tr>
  34|                 <th>eventId</th>
  35|                 <th>phase</th>
  36|                 <th>scheme</th>
  37|                 <th>host</th>
  38|                 <th>method</th>
  39|                 <th>canary</th>
  40|                 <th>编码</th>
  41|                 <th>sink 截获</th>
  42|               </tr>
  43|             </thead>
  44|             <tbody>
  45|               {report.networkEvents.map((ev) => (
  46|                 <tr
  47|                   key={ev.eventId}
  48|                   data-testid={`evidence-row-${ev.eventId}`}
  49|                   className={ev.containsCanary === true ? 'row-canary' : ''}
  50|                   onClick={() => setSelectedId(ev.eventId)}
  51|                 >
  52|                   <td>{ev.eventId}</td>
  53|                   <td>{ev.phase}</td>
  54|                   <td>{ev.scheme}</td>
  55|                   <td>{ev.host}</td>
  56|                   <td>{ev.method}</td>
  57|                   <td>{ev.containsCanary === true ? '是' : ev.containsCanary === false ? '否' : '未知'}</td>
  58|                   <td>{ev.canaryEncoding}</td>
  59|                   <td>{ev.redirectedToLocalSink ? '是' : '否'}</td>
  60|                 </tr>
  61|               ))}
  62|             </tbody>
  63|           </table>
  64|           <p className="muted">点击一行查看完整证据记录。</p>
  65|           {selected ? (
  66|             <div className="event-detail" data-testid="event-detail">
  67|               <h3>
  68|                 {selected.eventId} · {selected.host}
  69|               </h3>
  70|               <dl>
  71|                 <dt>时间</dt>
  72|                 <dd>{selected.timestamp}</dd>
  73|                 <dt>阶段</dt>
  74|                 <dd>{selected.phase}</dd>
  75|                 <dt>scheme / method</dt>
  76|                 <dd>
  77|                   {selected.scheme} / {selected.method}
  78|                 </dd>
  79|                 <dt>host</dt>
  80|                 <dd>{selected.host}</dd>
  81|                 <dt>包含 canary</dt>
  82|                 <dd>{selected.containsCanary === true ? '是' : selected.containsCanary === false ? '否' : '未知（不视为无 canary）'}</dd>
  83|                 <dt>canary 编码</dt>
  84|                 <dd>{selected.canaryEncoding}</dd>
  85|                 <dt>内容可见性</dt>
  86|                 <dd>{visibilityNote(selected)}</dd>
  87|                 <dt>sink 截获</dt>
  88|                 <dd>{selected.redirectedToLocalSink ? '是（本地 sink）' : '否'}</dd>
  89|               </dl>
  90|             </div>
  91|           ) : null}
  92|         </>
  93|       )}
  94|     </section>
  95|   );
  96| }
```

## 01_app/src/components/ConsentProbeEditor.tsx

- SHA-256：`311fef91d90a05d1874e5efba998dc1c805b108e8198b65ce0cd68bd63528299`
- 用途：consent 探针编辑器 + canary 生成（浏览器 crypto）
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：finding；关联：F-20 (注释与实现不符：32hex+32hex 非 16hex+16hex)

```tsx
   1| import type { ScenarioConfig } from '../lib/scenario';
   2| 
   3| /** 128-bit canary, same shape as T008's CanaryGenerator: CRP_CANARY_<16hex>+<16hex>. */
   4| export function generateCanary(): string {
   5|   const bytes = new Uint8Array(32);
   6|   crypto.getRandomValues(bytes);
   7|   const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
   8|   return `CRP_CANARY_${hex.slice(0, 32)}+${hex.slice(32)}`;
   9| }
  10| 
  11| interface Props {
  12|   scenario: ScenarioConfig;
  13|   onChange: (next: ScenarioConfig) => void;
  14| }
  15| 
  16| /**
  17|  * Consent probe editor (step 2 of the scenario).
  18|  * area is fixed to 'local' (the only supported area per the frozen schema).
  19|  * The opt-out value's type matters: the probe derives OPTED_OUT only when
  20|  * the stored value equals the configured value with strict ===.
  21|  */
  22| export default function ConsentProbeEditor({ scenario, onChange }: Props) {
  23|   const probe = scenario.consentProbe;
  24|   const valueType =
  25|     typeof probe.optedOutValue === 'boolean' ? 'boolean' : typeof probe.optedOutValue === 'number' ? 'number' : 'string';
  26| 
  27|   function setValueType(t: 'boolean' | 'string' | 'number') {
  28|     const next = t === 'boolean' ? false : t === 'number' ? 0 : '';
  29|     onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: next } });
  30|   }
  31| 
  32|   return (
  33|     <section className="panel" data-testid="probe-editor">
  34|       <h2>2 · 同意探针（ConsentProbe）</h2>
  35|       <label>
  36|         storage area
  37|         <input type="text" value="local" disabled title="只支持 local" />
  38|       </label>
  39|       <label>
  40|         key
  41|         <input
  42|           data-testid="probe-key"
  43|           type="text"
  44|           value={probe.key}
  45|           onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, key: e.target.value } })}
  46|           placeholder="例如：telemetryEnabled"
  47|         />
  48|       </label>
  49|       <label>
  50|         opt-out 值的类型
  51|         <select data-testid="probe-value-type" value={valueType} onChange={(e) => setValueType(e.target.value as 'boolean' | 'string' | 'number')}>
  52|           <option value="boolean">boolean</option>
  53|           <option value="string">string</option>
  54|           <option value="number">number</option>
  55|         </select>
  56|       </label>
  57|       {valueType === 'boolean' ? (
  58|         <label>
  59|           opt-out 值
  60|           <select
  61|             data-testid="probe-value"
  62|             value={String(probe.optedOutValue)}
  63|             onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: e.target.value === 'true' } })}
  64|           >
  65|             <option value="false">false</option>
  66|             <option value="true">true</option>
  67|           </select>
  68|         </label>
  69|       ) : valueType === 'number' ? (
  70|         <label>
  71|           opt-out 值
  72|           <input
  73|             data-testid="probe-value"
  74|             type="number"
  75|             value={String(probe.optedOutValue)}
  76|             onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: Number(e.target.value) } })}
  77|           />
  78|         </label>
  79|       ) : (
  80|         <label>
  81|           opt-out 值
  82|           <input
  83|             data-testid="probe-value"
  84|             type="text"
  85|             value={String(probe.optedOutValue)}
  86|             onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: e.target.value } })}
  87|           />
  88|         </label>
  89|       )}
  90|       <p className="muted">探针用严格 === 比较存储值与 opt-out 值；key 缺失、读取失败或值类型不符时，状态为 UNKNOWN（终态）。</p>
  91|       <label>
  92|         模拟页面地址（仅本地）
  93|         <input
  94|           data-testid="mock-page-path"
  95|           type="text"
  96|           value={scenario.mockPagePath}
  97|           onChange={(e) => onChange({ ...scenario, mockPagePath: e.target.value })}
  98|           placeholder="127.0.0.1 或 localhost，可带端口"
  99|         />
 100|       </label>
 101|       <label>
 102|         canary 文本（留空则回放时由 runner 生成）
 103|         <input
 104|           data-testid="canary-text"
 105|           type="text"
 106|           value={scenario.canaryText}
 107|           onChange={(e) => onChange({ ...scenario, canaryText: e.target.value })}
 108|           placeholder="CRP_CANARY_…"
 109|         />
 110|       </label>
 111|       <button
 112|         type="button"
 113|         data-testid="generate-canary"
 114|         onClick={() => onChange({ ...scenario, canaryText: generateCanary() })}
 115|       >
 116|         生成 canary（128-bit）
 117|       </button>
 118|       <label>
 119|         触发选择器
 120|         <input
 121|           data-testid="trigger-selector"
 122|           type="text"
 123|           value={scenario.triggerSelector}
 124|           onChange={(e) => onChange({ ...scenario, triggerSelector: e.target.value })}
 125|         />
 126|       </label>
 127|       <label>
 128|         最大运行时长（秒，10–600）
 129|         <input
 130|           data-testid="max-run-seconds"
 131|           type="number"
 132|           min={10}
 133|           max={600}
 134|           value={scenario.maxRunSeconds}
 135|           onChange={(e) => onChange({ ...scenario, maxRunSeconds: Number(e.target.value) })}
 136|         />
 137|       </label>
 138|     </section>
 139|   );
 140| }
```

## 01_app/src/components/PackageWizard.tsx

- SHA-256：`51892a740a26bc5ee7d6f8311b284c77115bf09f2f1830ab8305be39950398b6`
- 用途：包向导：只收集配置，不校验身份（runner 负责）
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean

```tsx
   1| import { useState } from 'react';
   2| import type { ScenarioConfig } from '../lib/scenario';
   3| 
   4| export interface ManifestSummary {
   5|   fileName: string;
   6|   name: string;
   7|   version: string;
   8|   manifestVersion: number;
   9|   permissions: string[];
  10|   hostPermissions: string[];
  11| }
  12| 
  13| interface Props {
  14|   scenario: ScenarioConfig;
  15|   onChange: (next: ScenarioConfig) => void;
  16| }
  17| 
  18| function readManifest(file: File): Promise<ManifestSummary> {
  19|   return file.text().then((text) => {
  20|     let parsed: unknown;
  21|     try {
  22|       parsed = JSON.parse(text);
  23|     } catch {
  24|       throw new Error(`文件 ${file.name} 不是有效的 JSON`);
  25|     }
  26|     if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
  27|       throw new Error(`文件 ${file.name} 不是一个 manifest 对象`);
  28|     }
  29|     const m = parsed as Record<string, unknown>;
  30|     if (m.manifest_version !== 3) {
  31|       throw new Error(`只支持 Manifest V3（该文件 manifest_version=${String(m.manifest_version)}）`);
  32|     }
  33|     if (typeof m.name !== 'string' || typeof m.version !== 'string') {
  34|       throw new Error('manifest 缺少 name 或 version 字段');
  35|     }
  36|     const strList = (v: unknown): string[] =>
  37|       Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  38|     return {
  39|       fileName: file.name,
  40|       name: m.name,
  41|       version: m.version,
  42|       manifestVersion: 3,
  43|       permissions: strList(m.permissions),
  44|       hostPermissions: strList(m.host_permissions),
  45|     };
  46|   });
  47| }
  48| 
  49| /**
  50|  * Package pair wizard (step 1 of the scenario).
  51|  * Collects V1/V2 package paths and reads a manifest.json for each side to
  52|  * show a summary. It does NOT verify that the two packages share one
  53|  * extension identity — that check belongs to the importer/runner (T004/T011).
  54|  * The wizard only prepares configuration; replay execution is wired in T011.
  55|  */
  56| export default function PackageWizard({ scenario, onChange }: Props) {
  57|   const [v1Manifest, setV1Manifest] = useState<ManifestSummary | null>(null);
  58|   const [v2Manifest, setV2Manifest] = useState<ManifestSummary | null>(null);
  59|   const [error, setError] = useState<string | null>(null);
  60| 
  61|   async function onManifestFile(side: 'v1' | 'v2', file: File | undefined) {
  62|     if (!file) return;
  63|     setError(null);
  64|     try {
  65|       const summary = await readManifest(file);
  66|       if (side === 'v1') {
  67|         setV1Manifest(summary);
  68|         onChange({ ...scenario, v1PackageId: file.name });
  69|       } else {
  70|         setV2Manifest(summary);
  71|         onChange({ ...scenario, v2PackageId: file.name });
  72|       }
  73|     } catch (err) {
  74|       setError(err instanceof Error ? err.message : String(err));
  75|     }
  76|   }
  77| 
  78|   function manifestBlock(summary: ManifestSummary | null, sideLabel: string) {
  79|     if (!summary) return <p className="muted">未读取 manifest（可选择 manifest.json 文件查看摘要）。</p>;
  80|     return (
  81|       <div className="manifest-summary" data-testid={`manifest-${sideLabel}`}>
  82|         <div>
  83|           名称：{summary.name}　版本：{summary.version}　Manifest V{summary.manifestVersion}
  84|         </div>
  85|         <div>文件：{summary.fileName}</div>
  86|         <div>permissions：{summary.permissions.length > 0 ? summary.permissions.join(', ') : '（无）'}</div>
  87|         <div>host_permissions：{summary.hostPermissions.length > 0 ? summary.hostPermissions.join(', ') : '（无）'}</div>
  88|       </div>
  89|     );
  90|   }
  91| 
  92|   return (
  93|     <section className="panel" data-testid="package-wizard">
  94|       <h2>1 · 扩展包（V1 / V2）</h2>
  95|       <p className="muted">
  96|         输入同一扩展的两个版本（本地目录或 ZIP 路径）。本向导只收集配置，不校验
  97|         两个包是否同一扩展身份——身份校验由回放 runner 执行（T011 接线）。
  98|       </p>
  99|       <label>
 100|         V1 包路径
 101|         <input
 102|           data-testid="v1-path"
 103|           type="text"
 104|           value={scenario.v1PackageId}
 105|           onChange={(e) => onChange({ ...scenario, v1PackageId: e.target.value })}
 106|           placeholder="例如：/tmp/ext-v1 或 ext-v1.zip"
 107|         />
 108|       </label>
 109|       <label>
 110|         读取 V1 的 manifest.json（可选）
 111|         <input
 112|           data-testid="v1-manifest-file"
 113|           type="file"
 114|           accept=".json,application/json"
 115|           onChange={(e) => void onManifestFile('v1', e.target.files?.[0])}
 116|         />
 117|       </label>
 118|       {manifestBlock(v1Manifest, 'v1')}
 119|       <label>
 120|         V2 包路径
 121|         <input
 122|           data-testid="v2-path"
 123|           type="text"
 124|           value={scenario.v2PackageId}
 125|           onChange={(e) => onChange({ ...scenario, v2PackageId: e.target.value })}
 126|           placeholder="例如：/tmp/ext-v2 或 ext-v2.zip"
 127|         />
 128|       </label>
 129|       <label>
 130|         读取 V2 的 manifest.json（可选）
 131|         <input
 132|           data-testid="v2-manifest-file"
 133|           type="file"
 134|           accept=".json,application/json"
 135|           onChange={(e) => void onManifestFile('v2', e.target.files?.[0])}
 136|         />
 137|       </label>
 138|       {manifestBlock(v2Manifest, 'v2')}
 139|       {error ? (
 140|         <p className="error-text" data-testid="wizard-error">
 141|           {error}
 142|         </p>
 143|       ) : null}
 144|     </section>
 145|   );
 146| }
```

## 01_app/src/components/ReportExport.tsx

- SHA-256：`da5576e0035e63dd10b393de3eb29b89b06989be733e0f8d6f91ddca99b0790f`
- 用途：报告导出 JSON/Markdown（共享 serializer）
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean

```tsx
   1| import { useMemo } from 'react';
   2| import { downloadText } from '../lib/api';
   3| import { summarizeReport, toJson, toMarkdown } from '../lib/serializer';
   4| import type { ReplayReport } from '../lib/serializer';
   5| 
   6| /**
   7|  * Report export — JSON and Markdown, both produced by the single shared
   8|  * ReportSerializer. Markdown is the human-readable evidence report;
   9|  * JSON is the machine-readable frozen-schema report.
  10|  */
  11| export default function ReportExport({ report }: { report: ReplayReport }) {
  12|   const json = useMemo(() => toJson(report), [report]);
  13|   const markdown = useMemo(() => toMarkdown(report), [report]);
  14|   const summary = useMemo(() => summarizeReport(report), [report]);
  15|   return (
  16|     <section className="panel" data-testid="report-export">
  17|       <h2>报告导出</h2>
  18|       <p className="muted">
  19|         {summary.totalEvents} 条请求证据，其中 canary 外发 {summary.canaryEvents} 条，被本地 sink 截获{' '}
  20|         {summary.sinkEvents} 条，HTTPS 事件 {summary.httpsEvents} 条（内容一律不可见）。
  21|       </p>
  22|       <div className="export-actions">
  23|         <button
  24|           type="button"
  25|           data-testid="export-json"
  26|           onClick={() => downloadText(`${report.runId}.json`, json, 'application/json')}
  27|         >
  28|           下载 JSON（{json.length} 字节）
  29|         </button>
  30|         <button
  31|           type="button"
  32|           data-testid="export-markdown"
  33|           onClick={() => downloadText(`${report.runId}.md`, markdown, 'text/markdown')}
  34|         >
  35|           下载 Markdown（{markdown.length} 字节）
  36|         </button>
  37|       </div>
  38|     </section>
  39|   );
  40| }
```

## 01_app/src/components/ReplayTimeline.tsx

- SHA-256：`f8f9885144b87535d2b1863e9672b91dc60671b77df3b063d3eaee4b74415fd6`
- 用途：时间线渲染
- 对应需求：T010
- 相关测试/证据：test:ui
- 阅读状态：full；结论：clean

```tsx
   1| import { deriveTimeline } from '../lib/timeline';
   2| import type { ReplayReport } from '../lib/serializer';
   3| 
   4| /**
   5|  * Replay timeline (§6.1 bottom panel) — derived from report evidence only.
   6|  * A step whose evidence is missing is shown as "missing", never invented.
   7|  */
   8| export default function ReplayTimeline({ report }: { report: ReplayReport }) {
   9|   const steps = deriveTimeline(report);
  10|   return (
  11|     <section className="panel" data-testid="replay-timeline">
  12|       <h2>回放时间线</h2>
  13|       <ol className="timeline">
  14|         {steps.map((s) => (
  15|           <li key={s.id} className={`timeline-step state-${s.state}`} data-testid={`timeline-step-${s.id}`}>
  16|             <span className="timeline-mark" aria-hidden="true">
  17|               {s.state === 'done' ? '✓' : s.state === 'failed' ? '✗' : '?'}
  18|             </span>
  19|             <span className="timeline-label">{s.label}</span>
  20|             <span className="timeline-detail">{s.detail}</span>
  21|           </li>
  22|         ))}
  23|       </ol>
  24|     </section>
  25|   );
  26| }
```

## 01_app/src/main.tsx

- SHA-256：`055735c1f2a805ceeca8a1376b884c7a8ae1b9d69ad42753b2d23b4e277bfebb`
- 用途：React 入口
- 对应需求：T010
- 相关测试/证据：build
- 阅读状态：full；结论：clean

```tsx
   1| import { StrictMode } from 'react';
   2| import { createRoot } from 'react-dom/client';
   3| import App from './App';
   4| import './styles.css';
   5| 
   6| createRoot(document.getElementById('root')!).render(
   7|   <StrictMode>
   8|     <App />
   9|   </StrictMode>,
  10| );
```
