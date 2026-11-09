/**
 * P015-T010 ReportSerializer — ReplayReport 的 JSON / Markdown 序列化。
 *
 * 纯函数模块，无任何依赖（无 fs、无 Ajv、无网络），因此同一份实现可被
 * Node 端测试（test:report-schema）与浏览器端 React 应用（Vite 构建）共用，
 * 不存在两套实现漂移的风险。
 *
 * 诚实边界（冻结契约 RESULT_CLASSIFICATION.md §7、PROJECT_BOOK §6.2）：
 * - 只序列化报告已有的证据；不产生任何“安全分数”，不推断报告之外的结论。
 * - OPT_OUT_RESET 与 CANARY_EGRESS 可合并显示为 FAIL（displayStatus），
 *   但报告的 result 字段本身永远保留精确分类。
 * - NO_EGRESS_OBSERVED 永不显示为通过/安全；INCOMPLETE 必须展示 findings。
 * - HTTPS 事件的载荷一律记为“内容不可见（TLS 未解密）”，不得解读为“没有 canary”。
 *
 * 校验分层：
 * - 本模块的 assertReportShape 是冻结 schema 的结构镜像（必填字段、枚举、
 *   格式与 §5 跨字段规则），用于在序列化/解析入口快速拒绝明显非法报告。
 * - 完整的 Ajv 2020 strict 校验由 Node 端 test:report-schema 用 T002 的
 *   loadSchemas 对本模块的输出逐份执行；浏览器端 api.ts 同样用 Ajv 对
 *   用户加载的文件做完整校验。本模块不替代 Ajv，只是不依赖它。
 */

export const RESULTS = [
  'PASS_SCENARIO',
  'OPT_OUT_RESET',
  'CANARY_EGRESS',
  'OUTBOUND_WHILE_OPTED_OUT',
  'NO_EGRESS_OBSERVED',
  'INCOMPLETE',
];

/**
 * §7 UI 展示映射（冻结）。tone 仅用于 UI 着色，label/detail 是展示文案。
 * 注意：FAIL 是 OPT_OUT_RESET 与 CANARY_EGRESS 的合并显示，不是报告字段。
 */
export function displayStatus(result) {
  switch (result) {
    case 'PASS_SCENARIO':
      return {
        label: '通过',
        detail: '仅限本次测试场景：拒绝状态保留，且未观察到 canary 外发。这不是“扩展安全”的证明。',
        tone: 'pass',
      };
    case 'OPT_OUT_RESET':
      return {
        label: '失败 FAIL',
        detail: '更新重置了用户的拒绝选择（consent 由 OPTED_OUT 变为 OPTED_IN）。',
        tone: 'fail',
      };
    case 'CANARY_EGRESS':
      return {
        label: '失败 FAIL',
        detail: '合成对话内容（canary）出现在外发请求中，已被本地 sink 截获。只证明发起了请求，不证明远端收到。',
        tone: 'fail',
      };
    case 'OUTBOUND_WHILE_OPTED_OUT':
      return {
        label: '需人工审查',
        detail: '拒绝状态下出现外部请求，但没有证据证明请求包含 canary（可能含 HTTPS 加密载荷）。永不判通过。',
        tone: 'review',
      };
    case 'NO_EGRESS_OBSERVED':
      return {
        label: '未观察到外发',
        detail: '未观察到外发不是安全证明：无法区分“行为良好”与“扩展根本没跑起来”。',
        tone: 'neutral',
      };
    case 'INCOMPLETE':
      return {
        label: '未完成',
        detail: '关键证据缺失，无法作出归因明确的结论。不是“通过”，也不是“失败”，是“没测成”。',
        tone: 'neutral',
      };
    default:
      throw new Error(`unknown result: ${JSON.stringify(result)}`);
  }
}

const VERSION_RE = /^[0-9]+(\.[0-9]+){0,3}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const EXT_ID_RE = /^[a-p]{32}$/;
const RUN_ID_RE = /^run-[A-Za-z0-9][A-Za-z0-9_-]*$/;

const REPORT_REQUIRED = [
  'schema', 'runId', 'createdAt', 'browserName', 'browserVersion',
  'v1Version', 'v2Version',
  'v1OriginalSha256', 'v2OriginalSha256',
  'v1InstrumentedSha256', 'v2InstrumentedSha256',
  'extensionId', 'updateEvent',
  'consentBefore', 'consentAfter',
  'networkIsolationVerified', 'mockPageTriggerVerified',
  'canaryPositiveControlPassed', 'networkEvents',
  'findings', 'result', 'limitations',
];

const EVENT_REQUIRED = [
  'eventId', 'phase', 'scheme', 'host',
  'containsCanary', 'canaryEncoding', 'payloadVisibility',
  'redirectedToLocalSink', 'timestamp',
];

function fail(msg) {
  throw new Error(`invalid ReplayReport: ${msg}`);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

function checkNetworkEvent(ev, i) {
  const where = `networkEvents[${i}]`;
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) fail(`${where} must be an object`);
  for (const f of EVENT_REQUIRED) {
    if (!(f in ev)) fail(`${where} missing required field '${f}'`);
  }
  if (!['V1', 'V2'].includes(ev.phase)) fail(`${where}.phase must be 'V1' or 'V2'`);
  if (!['http', 'https', 'other'].includes(ev.scheme)) fail(`${where}.scheme invalid`);
  if (!isNonEmptyString(ev.host)) fail(`${where}.host must be a non-empty string`);
  if (!(ev.containsCanary === true || ev.containsCanary === false || ev.containsCanary === 'unknown')) {
    fail(`${where}.containsCanary must be true, false or 'unknown'`);
  }
  if (!['raw', 'url', 'base64', 'json-escaped', 'none', 'unknown'].includes(ev.canaryEncoding)) {
    fail(`${where}.canaryEncoding invalid`);
  }
  if (!['visible', 'encrypted_unknown', 'not_applicable'].includes(ev.payloadVisibility)) {
    fail(`${where}.payloadVisibility invalid`);
  }
  if (typeof ev.redirectedToLocalSink !== 'boolean') fail(`${where}.redirectedToLocalSink must be boolean`);
  // 冻结跨字段规则（network-event schema $comment）：
  // (a) canary=true 时编码必须是四种真实编码之一；
  if (ev.containsCanary === true && !['raw', 'url', 'base64', 'json-escaped'].includes(ev.canaryEncoding)) {
    fail(`${where}: containsCanary=true requires canaryEncoding raw/url/base64/json-escaped`);
  }
  // (b) containsCanary='unknown' 当且仅当 payloadVisibility='encrypted_unknown'，编码 unknown；
  if (ev.containsCanary === 'unknown' && (ev.payloadVisibility !== 'encrypted_unknown' || ev.canaryEncoding !== 'unknown')) {
    fail(`${where}: containsCanary='unknown' requires payloadVisibility='encrypted_unknown' and canaryEncoding='unknown'`);
  }
  // (c) payloadVisibility='visible' 时 containsCanary 必须是布尔值；
  if (ev.payloadVisibility === 'visible' && typeof ev.containsCanary !== 'boolean') {
    fail(`${where}: visible payload requires a boolean containsCanary`);
  }
  // (d) scheme='https' 时 payloadVisibility 必须是 encrypted_unknown（永不解密）；
  if (ev.scheme === 'https' && ev.payloadVisibility !== 'encrypted_unknown') {
    fail(`${where}: https events must have payloadVisibility='encrypted_unknown' (never decrypt TLS)`);
  }
  // (e) encrypted_unknown 时不得记录 bodyBytes/bodySha256；
  if (ev.payloadVisibility === 'encrypted_unknown' && ('bodyBytes' in ev || 'bodySha256' in ev)) {
    fail(`${where}: encrypted payload must not carry bodyBytes/bodySha256`);
  }
  if ('bodyBytes' in ev && (!Number.isInteger(ev.bodyBytes) || ev.bodyBytes < 0)) {
    fail(`${where}.bodyBytes must be a non-negative integer`);
  }
  if ('bodySha256' in ev && !SHA_RE.test(ev.bodySha256)) fail(`${where}.bodySha256 must be lowercase hex sha256`);
  if ('method' in ev && !/^[A-Z]+$/.test(ev.method)) fail(`${where}.method must be uppercase letters`);
}

/**
 * 冻结 replay-report schema 的结构镜像（必填字段、枚举、格式、§5 跨字段规则）。
 * 完整 Ajv 校验见 Node 端 test:report-schema；本函数用于序列化入口与
 * 浏览器端文件加载时的快速拒绝，错误信息直接指出第一个违规字段。
 */
export function assertReportShape(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    fail('report must be an object');
  }
  for (const f of REPORT_REQUIRED) {
    if (!(f in report)) fail(`missing required field '${f}'`);
  }
  if (report.schema !== 'consentreplay.report/1') fail(`schema must be 'consentreplay.report/1'`);
  if (!RUN_ID_RE.test(report.runId)) fail(`runId must match ${RUN_ID_RE}`);
  if (!isNonEmptyString(report.createdAt)) fail('createdAt must be a non-empty string');
  if (report.browserName !== 'chromium') fail(`browserName must be 'chromium'`);
  if (!isNonEmptyString(report.browserVersion)) fail('browserVersion must be a non-empty string');
  if (!VERSION_RE.test(report.v1Version)) fail('v1Version must be 1-4 dot-separated numeric segments');
  if (!VERSION_RE.test(report.v2Version)) fail('v2Version must be 1-4 dot-separated numeric segments');
  for (const f of ['v1OriginalSha256', 'v2OriginalSha256', 'v1InstrumentedSha256', 'v2InstrumentedSha256']) {
    if (!SHA_RE.test(report[f])) fail(`${f} must be lowercase hex sha256`);
  }
  if (!EXT_ID_RE.test(report.extensionId)) fail('extensionId must be 32 lowercase a-p characters');
  if (!['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'].includes(report.consentBefore)) fail('consentBefore invalid');
  if (!['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'].includes(report.consentAfter)) fail('consentAfter invalid');
  for (const f of ['networkIsolationVerified', 'mockPageTriggerVerified', 'canaryPositiveControlPassed']) {
    if (typeof report[f] !== 'boolean') fail(`${f} must be boolean`);
  }
  if (!Array.isArray(report.networkEvents)) fail('networkEvents must be an array');
  if (!Array.isArray(report.findings)) fail('findings must be an array');
  if (!Array.isArray(report.limitations)) fail('limitations must be an array');
  if (!RESULTS.includes(report.result)) fail(`result must be one of ${RESULTS.join(', ')}`);
  for (const f of report.findings) {
    if (!isNonEmptyString(f)) fail('findings entries must be non-empty strings');
  }
  for (const f of report.limitations) {
    if (!isNonEmptyString(f)) fail('limitations entries must be non-empty strings');
  }
  // updateEvent：null 或对象；reason='update' 时 previousVersion 必填。
  const ue = report.updateEvent;
  if (ue !== null) {
    if (typeof ue !== 'object' || Array.isArray(ue)) fail('updateEvent must be an object or null');
    for (const f of ['extensionId', 'reason', 'currentVersion', 'observedAt', 'observerInstrumented', 'originalPackageSha256', 'instrumentedPackageSha256']) {
      if (!(f in ue)) fail(`updateEvent missing required field '${f}'`);
    }
    if (!EXT_ID_RE.test(ue.extensionId)) fail('updateEvent.extensionId must be 32 lowercase a-p characters');
    if (!['install', 'update', 'chrome_update', 'shared_module_update', 'unknown'].includes(ue.reason)) {
      fail('updateEvent.reason invalid');
    }
    if (!VERSION_RE.test(ue.currentVersion)) fail('updateEvent.currentVersion invalid');
    if (typeof ue.observerInstrumented !== 'boolean') fail('updateEvent.observerInstrumented must be boolean');
    if (!SHA_RE.test(ue.originalPackageSha256)) fail('updateEvent.originalPackageSha256 invalid');
    if (!SHA_RE.test(ue.instrumentedPackageSha256)) fail('updateEvent.instrumentedPackageSha256 invalid');
    if (ue.reason === 'update') {
      if (!('previousVersion' in ue) || !VERSION_RE.test(ue.previousVersion)) {
        fail(`updateEvent.reason='update' requires previousVersion`);
      }
    }
    if ('previousVersion' in ue && ue.previousVersion !== undefined && !VERSION_RE.test(ue.previousVersion)) {
      fail('updateEvent.previousVersion invalid');
    }
  }
  report.networkEvents.forEach((ev, i) => checkNetworkEvent(ev, i));
  // §5 跨字段规则（RESULT_CLASSIFICATION.md §5，与冻结 schema allOf 一致）：
  const sinkEvents = report.networkEvents.filter((e) => e.redirectedToLocalSink === true);
  const canaryEvents = report.networkEvents.filter((e) => e.containsCanary === true);
  switch (report.result) {
    case 'PASS_SCENARIO':
      if (report.consentBefore !== 'OPTED_OUT' || report.consentAfter !== 'OPTED_OUT') {
        fail('PASS_SCENARIO requires consentBefore=consentAfter=OPTED_OUT');
      }
      if (!report.networkIsolationVerified || !report.mockPageTriggerVerified || !report.canaryPositiveControlPassed) {
        fail('PASS_SCENARIO requires networkIsolationVerified, mockPageTriggerVerified and canaryPositiveControlPassed all true');
      }
      if (!ue || ue.reason !== 'update' || !ue.previousVersion || ue.observerInstrumented !== true) {
        fail('PASS_SCENARIO requires a real update event (reason=update, previousVersion, observerInstrumented=true)');
      }
      if (sinkEvents.length > 0) fail('PASS_SCENARIO forbids any sink-intercepted event');
      if (!report.networkEvents.some((e) => e.phase === 'V2')) fail('PASS_SCENARIO requires at least one V2-phase event (E8)');
      break;
    case 'CANARY_EGRESS':
      if (canaryEvents.length === 0) fail('CANARY_EGRESS requires at least one event with containsCanary=true');
      break;
    case 'OPT_OUT_RESET':
      if (report.consentAfter !== 'OPTED_IN') fail('OPT_OUT_RESET requires consentAfter=OPTED_IN');
      break;
    case 'OUTBOUND_WHILE_OPTED_OUT':
      if (report.consentAfter !== 'OPTED_OUT') fail('OUTBOUND_WHILE_OPTED_OUT requires consentAfter=OPTED_OUT');
      if (sinkEvents.length === 0) fail('OUTBOUND_WHILE_OPTED_OUT requires at least one sink-intercepted event');
      break;
    case 'NO_EGRESS_OBSERVED':
      if (report.consentAfter !== 'OPTED_OUT') fail('NO_EGRESS_OBSERVED requires consentAfter=OPTED_OUT');
      if (sinkEvents.length > 0) fail('NO_EGRESS_OBSERVED forbids any sink-intercepted event');
      break;
    case 'INCOMPLETE':
      if (report.findings.length === 0) fail('INCOMPLETE requires findings to list the missing evidence');
      break;
    default:
      break;
  }
  return true;
}

/** 解析 JSON 文本为报告对象（结构校验失败时抛错，错误信息指明原因）。 */
export function parseReportText(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`invalid ReplayReport: not valid JSON (${err.message})`);
  }
  assertReportShape(parsed);
  return parsed;
}

/** 报告 → JSON 文本（先结构校验；不合法的报告拒绝序列化，绝不输出伪造报告）。 */
export function toJson(report) {
  assertReportShape(report);
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** 报告关键计数，供 UI 摘要与 Markdown 使用。纯派生，不引入新结论。 */
export function summarizeReport(report) {
  assertReportShape(report);
  const events = report.networkEvents;
  return {
    totalEvents: events.length,
    v1Events: events.filter((e) => e.phase === 'V1').length,
    v2Events: events.filter((e) => e.phase === 'V2').length,
    sinkEvents: events.filter((e) => e.redirectedToLocalSink === true).length,
    canaryEvents: events.filter((e) => e.containsCanary === true).length,
    httpsEvents: events.filter((e) => e.scheme === 'https').length,
    unknownCanaryEvents: events.filter((e) => e.containsCanary === 'unknown').length,
    externalHosts: [...new Set(events.filter((e) => e.redirectedToLocalSink === true).map((e) => e.host))].sort(),
  };
}

function mdEscape(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function eventRow(ev, i) {
  const canary = ev.containsCanary === true
    ? `是（${ev.canaryEncoding}）`
    : ev.containsCanary === 'unknown'
      ? '未知（载荷不可见）'
      : '否';
  const visibility = ev.payloadVisibility === 'encrypted_unknown'
    ? '内容不可见（TLS 未解密）'
    : ev.payloadVisibility === 'visible'
      ? '可见'
      : '不适用';
  return `| ${i + 1} | ${ev.phase} | ${mdEscape(ev.method || '—')} | ${mdEscape(ev.host)} | ${ev.scheme} | ${canary} | ${visibility} | ${ev.redirectedToLocalSink ? '是' : '否'} | ${mdEscape(ev.timestamp)} |`;
}

/** 报告 → Markdown 文本（先结构校验；只写报告已有证据，不加任何新结论或分数）。 */
export function toMarkdown(report) {
  assertReportShape(report);
  const status = displayStatus(report.result);
  const summary = summarizeReport(report);
  const ue = report.updateEvent;
  const lines = [];
  lines.push('# ConsentReplay 回放报告');
  lines.push('');
  lines.push(`- 运行 ID：\`${report.runId}\``);
  lines.push(`- 生成时间：${report.createdAt}`);
  lines.push(`- 浏览器：${report.browserName} ${report.browserVersion}`);
  lines.push(`- 扩展 ID：\`${report.extensionId}\``);
  lines.push(`- 版本：V1 ${report.v1Version} → V2 ${report.v2Version}`);
  lines.push(`- V1 原包 SHA-256：\`${report.v1OriginalSha256}\``);
  lines.push(`- V1 实际安装 SHA-256：\`${report.v1InstrumentedSha256}\``);
  lines.push(`- V2 原包 SHA-256：\`${report.v2OriginalSha256}\``);
  lines.push(`- V2 实际安装 SHA-256：\`${report.v2InstrumentedSha256}\``);
  lines.push('');
  lines.push(`## 结果：${report.result}（${status.label}）`);
  lines.push('');
  lines.push(`> ${status.detail}`);
  lines.push('');
  if (report.result === 'PASS_SCENARIO') {
    lines.push('> 仅限本次测试场景：本结论只对本次回放成立，不证明扩展在所有场景下安全。');
    lines.push('');
  }
  if (report.result === 'NO_EGRESS_OBSERVED') {
    lines.push('> 未观察到外发不是安全证明：无法区分“行为良好”与“扩展根本没跑起来”。');
    lines.push('');
  }
  lines.push('## 判定依据（findings）');
  lines.push('');
  for (const f of report.findings) lines.push(`- ${f}`);
  lines.push('');
  lines.push('## 限制（limitations）');
  lines.push('');
  for (const f of report.limitations) lines.push(`- ${f}`);
  lines.push('');
  lines.push('## 更新事件');
  lines.push('');
  if (ue === null) {
    lines.push('- 未观测到更新事件（updateEvent 为 null，证据缺失）。');
  } else {
    lines.push(`- reason：\`${ue.reason}\``);
    lines.push(`- previousVersion：\`${ue.previousVersion || '—'}\``);
    lines.push(`- currentVersion：\`${ue.currentVersion}\``);
    lines.push(`- 观测时间：${ue.observedAt}`);
    lines.push(`- 观察器直接读取：${ue.observerInstrumented ? '是' : '否'}`);
    lines.push(`- 原包 SHA-256：\`${ue.originalPackageSha256}\``);
    lines.push(`- 实际安装 SHA-256：\`${ue.instrumentedPackageSha256}\``);
  }
  lines.push('');
  lines.push('## 同意状态');
  lines.push('');
  lines.push(`- 更新前：${report.consentBefore}`);
  lines.push(`- 更新后：${report.consentAfter}`);
  lines.push('');
  lines.push('## 证据完整性');
  lines.push('');
  lines.push(`- 网络隔离已验证：${report.networkIsolationVerified ? '是' : '否'}`);
  lines.push(`- 模拟页面触发已验证：${report.mockPageTriggerVerified ? '是' : '否'}`);
  lines.push(`- canary 正向控制通过：${report.canaryPositiveControlPassed ? '是' : '否'}`);
  lines.push('');
  lines.push(`## 网络事件（共 ${summary.totalEvents} 条；V1 ${summary.v1Events} 条，V2 ${summary.v2Events} 条；被 sink 截获 ${summary.sinkEvents} 条）`);
  lines.push('');
  if (summary.httpsEvents > 0) {
    lines.push(`> 注意：其中 ${summary.httpsEvents} 条为 HTTPS 事件，载荷内容不可见（encrypted_unknown，TLS 未解密），不得解读为“没有 canary”。`);
    lines.push('');
  }
  if (summary.unknownCanaryEvents > 0) {
    lines.push(`> 注意：其中 ${summary.unknownCanaryEvents} 条事件的 canary 命中状态为 unknown（载荷不可见），unknown 永远不得当作 false 使用。`);
    lines.push('');
  }
  lines.push('| # | 阶段 | 方法 | 主机 | 协议 | 含 canary | 载荷可见性 | sink 截获 | 时间 |');
  lines.push('|---:|---|---|---|---|---|---|---|---|');
  report.networkEvents.forEach((ev, i) => lines.push(eventRow(ev, i)));
  if (report.networkEvents.length === 0) lines.push('| （无） | | | | | | | | |');
  lines.push('');
  lines.push('## 诚实声明');
  lines.push('');
  lines.push('- 本报告只对本次测试场景成立；不是扩展在所有场景下安全的证明。');
  lines.push('- 本地 sink 截获只证明扩展发起了请求并被本地截获，不证明远端服务器成功收到数据。');
  lines.push('- 未观察到外发不是安全证明；未观察到 canary 不等于扩展绝不会外发。');
  lines.push('- HTTPS 载荷永不解密；加密内容是否含 canary 无法判断。');
  lines.push('');
  return lines.join('\n');
}
