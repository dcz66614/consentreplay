# IMPLEMENTATION_PLAN.md
# P015 同意回归台 ConsentReplay｜实施计划
**版本：** 1.0.0  
**PROJECT_ID：** P015  
**Slug：** `consentreplay`  
**计划状态：** `READY_FOR_S0_ONLY`  
**工作方式：** Muse 是项目 Owner 代理、调度员、门禁和归档负责人；Muse 不编写业务代码。所有编码、修复、测试脚本、文档排版和构建均由 Muse 调度的既有免费模型平台执行。  
**真人参与硬约束：** 用户研究参与者最多 2 人，Day 1 访谈与 Day 7 走查使用同一批人；其余验证全部自动化。

> **最重要的执行规则：** S0 是独立的第一阶段技术阻断门槛，必须最先完成。S0 未通过前，T002–T014 的实现任务不得开始。若真实更新事件、网络隔离或 canary 请求证据无法稳定复现，暂停项目，不得用 reload、文件替换、mock event 或模拟请求伪装成真实更新测试。

---

## 0. 执行摘要

本计划将项目拆为 S0–S5 六个阶段、T001–T014 十四个原子任务。总估算 72 小时，另留 16 小时缓冲，总计划容量 88 小时（0.55 人月）。工时是规划估算，不是实际投入或完成记录。

- S0：T001，真实更新、同一临时 profile、拒绝状态、网络隔离和 canary 正向控制。
- S1：T002–T003，冻结威胁模型、接口、8 对 fixture 和 golden expected。
- S2：T004–T008，包导入、profile/update runner、consent probe、egress sink、mock AI page/canary。
- S3：T009–T010，独立 oracle/evaluator、时间线、UI 和报告。
- S4：T011–T013，集成 E2E、独立代码审查、修复和复审。
- S5：T014，冻结版本、打包、哈希、审查包、发布归档。

**项目当前状态：** S0 尚未运行；Windows 尚未测试；用户价值尚未测量；没有代码、测试通过或性能数据。

---

## 1. 阶段门槛 S0–S5

### S0：真实更新与网络隔离可行性门（T001，独立第一阶段）

这是硬阻断门槛。T001 必须证明：

1. 使用 Playwright bundled Chromium 创建同一个 persistent profile。
2. 在该 profile 中加载 V1。
3. 通过扩展 service worker 上下文写入并读回 `chrome.storage.local` 中的 opt-out key/value。
4. 保留同一个 profile，通过本地 update feed/update server 安装 V2。
5. 在 V2 的真实 `chrome.runtime.onInstalled` 事件中观察到 `reason === "update"`，且 `previousVersion === V1.version`。
6. 不能用 `chrome.runtime.reload()`、手工文件替换、普通 reload、`reason="install"`、`reason="chrome_update"` 或 mock event 代替。
7. 本地 egress proxy/sink 能捕获合成 canary 请求；至少 raw canary 正向控制必须成功。
8. OS/VM 级网络隔离能证明任何外部请求不会真正离开测试环境；仅 Playwright route 拦截不够。
9. 完整路径连续重复 3 次，结果一致。

**S0 通过：** 上述条件全部满足，T001 交付完整原始日志、浏览器版本、扩展身份、事件、网络隔离证据和 SHA。  
**S0 失败：** 立即 STOP。记录失败步骤、环境和日志；最多允许一次有明确原因的替代验证路线。替代路线仍无法证明真实 update 和网络隔离时，暂停项目。不得用 reload、文件替换或 mock event 代替。

### S1：范围、威胁模型和 fixture 契约冻结（T002–T003）

- 只做 MV3、V1/V2、一个 `storage.local` key、一个 mock AI page、一组唯一 canary、一个 local sink。
- 冻结数据 schema、结果分类、网络安全边界、fixture expected 和独立 oracle 口径。
- 生成 8 对合成扩展 V1/V2；expected 在 evaluator 编写前冻结。

门槛：schema 校验通过；8 对 fixture 的原始包哈希、版本、扩展 ID 和 expected 完整。

### S2：核心回放内核（T004–T008）

完成包导入、同一 profile 更新、consent probe、egress sink/网络隔离、mock AI page/canary。

门槛：能从 CLI/API 完成一次完整 V1→拒绝→V2→页面触发→请求捕获，不依赖 UI；网络隔离真实有效。

### S3：确定性判定与 UI（T009–T010）

完成 evaluator、独立 oracle、时间线、请求证据、JSON/Markdown 报告。

门槛：8/8 golden 与独立 oracle 一致；未知状态不误判为 PASS；HTTPS 内容不可见时标记 UNKNOWN。

### S4：集成、独立审查和修复（T011–T013）

完成端到端、故障注入、独立模型审查、修复与复审。

门槛：P0/P1=0；关键 E2E、网络隔离和 golden 全通过；审查覆盖有文件清单和哈希。

### S5：发布与归档（T014）

冻结 commit，生成 source/dist、SHA256SUMS、README、许可证、日志、截图/演示、REVIEW_INDEX 和 REVIEW_PACK。

门槛：归档包哈希与冻结 commit 一致；Muse 可按清单逐文件核对；未测试平台如实标 NOT_TESTED。

---

## 2. 任务依赖图与集成顺序

```text
S0
T001 真实更新 + opt-out + 网络隔离 + canary PoC
  |
  | 只有 PASS 才允许进入 S1
  v
S1
T002 威胁模型 / schema / 接口契约
  |
  v
T003 8 对合成 MV3 fixture + frozen golden expected
  |
  v
S2
T004 包导入 / manifest / 身份校验
  |
  v
T005 临时 profile / local update runner / update observer
  |
  +------------------+------------------+
  |                  |                  |
  v                  v                  v
T006 ConsentProbe   T007 EgressSink    T008 MockAIPage/Canary
  |                  |                  |
  +------------------+------------------+
                     |
                     v
S3
T009 Evaluator + 独立 oracle
  |
  v
T010 UI + 时间线 + JSON/Markdown 报告
  |
  v
S4
T011 集成/E2E/性能/故障注入
  |
  v
T012 独立安全与代码审查
  |
  v
T013 修复 + 独立复审 + 回归
  |
  v
S5
T014 冻结、打包、哈希、归档与发布清单
```

**并行边界：**
- T006、T007、T008 只有在 T005 的接口冻结后才可并行。
- 并行任务必须修改不同文件/目录。
- 不允许两个施工 Agent 同时修改同一文件。
- 所有任务均由 Muse 先验收，再合并。
- 每个代码、修复、评审、集成任务必须在对应模型平台开启全新会话；不得依赖旧聊天隐式记忆。

---

## 3. 工作区布局

```text
P015-consentreplay/
├── 00_spec/
│   ├── PROJECT_BOOK.md
│   ├── IMPLEMENTATION_PLAN.md
│   ├── SPEC_MANIFEST.json
│   └── ADR/
├── 01_app/
│   ├── src/
│   ├── public/
│   └── package.json
├── 02_orchestrator/
│   ├── src/api/
│   ├── src/importer/
│   ├── src/profiles/
│   ├── src/probes/
│   ├── src/network/
│   └── src/reports/
├── 03_runner/
│   ├── src/chromium/
│   ├── src/update/
│   └── src/observer/
├── 04_fixtures/
│   ├── F01-preserve/
│   ├── F02-reset/
│   ├── F03-raw-canary/
│   ├── F04-url-canary/
│   ├── F05-base64-canary/
│   ├── F06-other-outbound/
│   ├── F07-unknown-consent/
│   └── F08-not-real-update/
├── 05_tests/
│   ├── unit/
│   ├── integration/
│   ├── network/
│   ├── golden/
│   ├── oracle/
│   └── e2e/
├── 06_review/
│   ├── REVIEW_INDEX.md
│   ├── REVIEW_PACK_01.md
│   ├── REVIEW_PACK_02.md
│   ├── REVIEW_COVERAGE.csv
│   └── reports/
├── 07_evidence/
│   ├── s0/
│   ├── tests/
│   ├── network/
│   ├── screenshots/
│   └── videos/
└── 08_release/
    ├── source.zip
    ├── dist.zip
    ├── SHA256SUMS.txt
    ├── README.md
    ├── THIRD_PARTY_NOTICES.md
    └── VERDICT/
```

---

## 4. 接口契约（全任务共用）

### 4.1 ConsentProbe

```ts
interface ConsentProbe {
  area: "local";
  key: string;
  optOutValue: boolean | string | number;
}
```

MVP 只支持一个 `chrome.storage.local` key；不支持多个 key 或其他 storage area。读取失败或值未知必须保留 UNKNOWN。

### 4.2 ReplayScenario

```ts
interface ReplayScenario {
  runId: string;
  v1PackageId: string;
  v2PackageId: string;
  consentProbe: ConsentProbe;
  mockPagePath: string;
  canaryText: string;
  triggerSelector?: string;
  maxRunSeconds: number;
}
```

### 4.3 UpdateEventEvidence

```ts
interface UpdateEventEvidence {
  extensionId: string;
  reason: "install" | "update" | "chrome_update" | "shared_module_update" | "unknown";
  previousVersion?: string;
  currentVersion: string;
  observedAt: string;
  observerInstrumented: boolean;
  originalPackageSha256: string;
  instrumentedPackageSha256: string;
}
```

### 4.4 NetworkEvent

```ts
interface NetworkEvent {
  eventId: string;
  phase: "V1" | "V2";
  scheme: "http" | "https" | "other";
  host: string;
  method?: string;
  bodyBytes?: number;
  bodySha256?: string;
  containsCanary: boolean | "unknown";
  canaryEncoding: "raw" | "url" | "base64" | "json-escaped" | "none" | "unknown";
  payloadVisibility: "visible" | "encrypted_unknown" | "not_applicable";
  redirectedToLocalSink: boolean;
  timestamp: string;
}
```

### 4.5 ReplayReport

```ts
interface ReplayReport {
  schema: "consentreplay.report/1";
  runId: string;
  createdAt: string;
  browserName: "chromium";
  browserVersion: string;
  v1Version: string;
  v2Version: string;
  v1OriginalSha256: string;
  v2OriginalSha256: string;
  v1InstrumentedSha256: string;
  v2InstrumentedSha256: string;
  extensionId: string;
  updateEvent: UpdateEventEvidence | null;
  consentBefore: "OPTED_OUT" | "OPTED_IN" | "UNKNOWN";
  consentAfter: "OPTED_OUT" | "OPTED_IN" | "UNKNOWN";
  networkIsolationVerified: boolean;
  mockPageTriggerVerified: boolean;
  canaryPositiveControlPassed: boolean;
  networkEvents: NetworkEvent[];
  findings: string[];
  result:
    | "PASS_SCENARIO"
    | "OPT_OUT_RESET"
    | "CANARY_EGRESS"
    | "OUTBOUND_WHILE_OPTED_OUT"
    | "NO_EGRESS_OBSERVED"
    | "INCOMPLETE";
  limitations: string[];
}
```

---

## 5. T001–T014 原子任务卡

所有任务卡均必须在全新模型会话执行。每张任务卡包含 TASK_ID、目标、输入、输出、允许修改、禁止修改、依赖、验收命令、预期证据、完成定义和失败回退。下面的命令名是项目必须落地的脚本契约；在对应任务创建脚本之前，不得声称命令已经存在或可运行。

### T001 — S0 真实更新与网络隔离技术验证（6h）

**目标：** 在 Playwright bundled Chromium 中证明真实 V1→V2 update、同一 profile 中 OPTED_OUT 保留、外发请求被本地 sink 截获且真实外网发送为 0。

**输入：**
- PROJECT_BOOK 第 3、8、9、10、15 节。
- Playwright Chrome Extensions 官方文档。
- Chrome runtime `onInstalled` 官方文档。
- GoogleChromeLabs Extension Update Testing Tool README。
- Muse 实际 VM 和可用浏览器环境。

**工作步骤：**
1. 记录 OS、VM、Node、Playwright、Chromium 版本。
2. 制作最小 MV3 V1/V2 fixture，固定扩展身份和版本号。
3. V1 安装到一个 persistent profile。
4. 在 service worker 上下文写入 `chrome.storage.local[consentKey]=optOutValue` 并读回。
5. 启动本地 update feed/server，更新 V2，不能调用普通 reload 作为替代。
6. V2 临时观察器记录真实 `onInstalled` reason 和 previousVersion。
7. 通过模拟页面触发 canary HTTP 请求，捕获到本地 sink。
8. 配置 OS/VM 级默认拒绝外网出站；证明请求没有绕过代理。
9. 连续运行 3 次并比对结果。

**输出：**
- `07_evidence/s0/S0_REPORT.md`
- 最小 V1/V2 fixture
- `s0-update.log`
- `s0-consent-before-after.json`
- `s0-update-event.json`
- `s0-egress.log`
- `s0-firewall-or-network-proof.txt`
- 浏览器/OS/Node/Playwright 版本记录
- 原包与 instrumented 包 SHA-256

**允许修改：** `s0/`、`04_fixtures/s0-minimal/`、任务证据目录。  
**禁止修改：** 正式 UI、正式 evaluator、最终 schema 和其他任务文件。  
**依赖：** 无；这是第一项任务。  
**验收命令：**
```bash
npm ci
npm run s0:preflight
npm run s0:run -- --repeat=3
npm run s0:verify
```
**预期证据：**
- 同一 profile ID 的 V1/V2 日志。
- before/after consent 值。
- `reason="update"` 且 `previousVersion` 精确等于 V1.version。
- 真实 canary 请求在 localhost sink 被捕获。
- OS/VM 网络隔离证据，真实外网发送为 0。
- 3 次结果一致。

**完成定义：** 所有条件 3/3 成功；Muse 独立检查原始日志和 SHA 后才可将 S0 标 PASS。  
**失败回退：** STOP。允许一次有原因的替代本地 update feed 验证；仍不能证明真实 update 或 egress isolation，则暂停项目。不得用 reload、文件替换或 mock event 代替。

### T002 — S1 威胁模型、数据 schema 和判定契约冻结（3h）

**目标：** 将范围、攻击面、状态机、接口、结果分类和未知状态行为冻结。

**输入：** PROJECT_BOOK、T001 S0 报告。  
**输出：**
- `THREAT_MODEL.md`
- `schemas/consent-probe.schema.json`
- `schemas/replay-scenario.schema.json`
- `schemas/network-event.schema.json`
- `schemas/replay-report.schema.json`
- `RESULT_CLASSIFICATION.md`
- `ADR/ADR-001-mvp-scope.md`

**允许修改：** `00_spec/`、`02_orchestrator/src/contracts/`。  
**禁止修改：** runner、UI、fixture expected。  
**依赖：** T001 PASS。  
**验收命令：**
```bash
npm run validate:schemas
npm run test:contracts
```
**预期证据：** JSON schema 校验日志、三态 consent 测试、六种结果分类边界表。  
**完成定义：** UNKNOWN 不会自动转 OPTED_OUT；六类结果互斥/优先级清楚；HTTPS payload unknown 不会 PASS。  
**失败回退：** 缩小 schema 字段，不增加新的 probe 或多状态机制。

### T003 — S1 8 对合成 MV3 fixture 与 frozen golden（5h）

**目标：** 建立 8 对 V1/V2 合成扩展，覆盖正确保留、重置、canary 编码、其他外发、未知 consent 和非真实更新。

**输入：** T001 S0、T002 schema。  
**输出：**
- `04_fixtures/F01...F08/`
- 每个 fixture 的 V1/V2 扩展包、manifest、README、expected JSON。
- `FIXTURE_MATRIX.md`
- `FIXTURE_SHA256SUMS.txt`

**允许修改：** `04_fixtures/`、`05_tests/golden/expected/`。  
**禁止修改：** evaluator、runner、UI。  
**依赖：** T002 PASS。  
**验收命令：**
```bash
npm run test:fixtures
npm run verify:fixture-hashes
```
**预期证据：** 8/8 fixture 可导入；每对版本 ID/签名链正确；expected 文件先于 evaluator 冻结。  
**完成定义：** F01–F08 均有明确预期分类和 SHA。  
**失败回退：** 先缩小 fixture 内部行为，不减少必需的六种结果覆盖。

### T004 — S2 包导入、ZIP 安全和 Manifest 解析（5h）

**目标：** 安全导入 V1/V2，提取 MV3 元数据并验证同一扩展身份。

**输入：** T002 schema、T003 fixtures。  
**输出：** `PackageImporter`、`ManifestReader`、`PackageIdentityVerifier`、单元测试。  
**允许修改：** `02_orchestrator/src/importer/`。  
**禁止修改：** runner、consent probe、UI。  
**依赖：** T003 PASS。  
**验收命令：**
```bash
npm run test:unit -- importer
npm run test:unit -- manifest
npm run test:security -- zip
npm run lint
```
**预期证据：** 正常包解析日志、zip-slip/path traversal/损坏 ZIP 拒绝日志、manifest 输出快照。  
**完成定义：** 支持范围内包可解析；MV2/损坏包明确拒绝；原包 SHA 在任何临时修改前记录。  
**失败回退：** 若 ZIP 库有路径风险，MVP 暂时只支持目录输入，ZIP 延后；不得放宽路径检查。

### T005 — S2 临时 profile、真实 update runner 和 observer（7h）

**目标：** 产品化 S0 已证明的浏览器更新路径，保持同一 persistent profile 和扩展身份。

**输入：** T001 通过证据、T002 contracts、T004 package metadata。  
**输出：** `TempProfileManager`、`ChromiumReplayRunner`、`LocalUpdateServerAdapter`、`UpdateEventObserver`。  
**允许修改：** `03_runner/`、`02_orchestrator/src/profiles/`。  
**禁止修改：** evaluator、UI。  
**依赖：** T004 PASS。  
**验收命令：**
```bash
npm run test:runner
npm run test:integration -- update
npm run verify:update-event -- --repeat=3
```
**预期证据：** 三次真实 update 日志、previousVersion、同一 profile ID、原始/observer 包 SHA、profile 清理日志。  
**完成定义：** V1→V2 更新事件稳定真实；observer 不修改原包；不能观察事件时返回 INCOMPLETE。  
**失败回退：** 不降级成 reload；回到 T001 失败处理并暂停后续依赖任务。

### T006 — S2 ConsentProbe 与状态快照（4h）

**目标：** 对一个 `chrome.storage.local` key 设置 opt-out 并在 V1/V2 读取状态。

**输入：** T002 consent schema、T005 runner/service worker context。  
**输出：** `ConsentProbe`、before/after snapshot、三态单测。  
**允许修改：** `02_orchestrator/src/probes/consent/`。  
**禁止修改：** runner 核心、egress sink、UI。  
**依赖：** T005 PASS。  
**验收命令：**
```bash
npm run test:unit -- consent
npm run test:integration -- consent-snapshot
```
**预期证据：** OPTED_OUT/OPTED_IN/UNKNOWN 三态日志；key/value 精确对照。  
**完成定义：** key 缺失、权限不足、读取失败均为 UNKNOWN；不猜测 key。  
**失败回退：** 只支持 `storage.local` 一个 key；不增加 sync/session 或多 key。

### T007 — S2 Egress proxy/sink 与网络隔离验证（7h）

**目标：** 捕获可观察 HTTP 请求，记录 HTTPS CONNECT 元数据，证明真实外网出站为零。

**输入：** T001 network isolation proof、T002 NetworkEvent schema。  
**输出：** `EgressProxyAndSink`、`NetworkIsolationVerifier`、OS/VM 脚本和测试。  
**允许修改：** `02_orchestrator/src/network/`、`05_tests/network/`。  
**禁止修改：** consent probe、UI、fixture expected。  
**依赖：** T005 PASS。  
**验收命令：**
```bash
npm run test:network
npm run verify:network-isolation
npm run test:egress-positive-control
```
**预期证据：** raw HTTP 请求体捕获、HTTPS CONNECT 目标日志、sink 无 upstream forwarding、firewall/VM egress deny 计数或抓包。  
**完成定义：** 正向控制能捕获请求；OS/VM 阻止绕过代理；真实外网发送为 0。  
**失败回退：** 若隔离不能证明，所有真实扩展测试标 INCOMPLETE 并停止，不允许仅靠 Playwright route 继续。

### T008 — S2 模拟 AI 对话页与 Canary（4h）

**目标：** 提供本地模拟聊天 DOM、唯一 canary 和受控触发动作。

**输入：** T002 ReplayScenario schema、T005 runner。  
**输出：** `MockAIPageServer`、`CanaryGenerator`、触发脚本和单测。  
**允许修改：** `02_orchestrator/src/mock-page/`、`03_runner/src/triggers/`。  
**禁止修改：** evaluator、network sink。  
**依赖：** T005 PASS。  
**验收命令：**
```bash
npm run test:unit -- canary
npm run test:e2e -- mock-page
```
**预期证据：** 页面截图、canary 生成记录、每次 run 不重复、触发动作日志。  
**完成定义：** canary 唯一且仅存在于本地模拟页；不连接真实 AI 网站。  
**失败回退：** 只支持固定本地页面和单一触发 selector，移除多样化模板。

### T009 — S3 Deterministic Evaluator 与独立 Oracle（5h）

**目标：** 根据 update、consent、network 和 trigger 证据生成六类结果；使用独立 oracle 复核。

**输入：** T003 frozen expected、T005–T008 输出。  
**输出：** `DeterministicEvaluator`、`05_tests/oracle/` 独立判定脚本、golden reports。  
**允许修改：** `02_orchestrator/src/evaluator/`、`05_tests/oracle/`。  
**禁止修改：** fixture expected、runner、UI。  
**依赖：** T006、T007、T008 PASS。  
**验收命令：**
```bash
npm run test:golden
npm run test:oracle
npm run verify:classification
```
**预期证据：** expected/actual 对照表、oracle 原始输出、分类冲突日志。  
**完成定义：** 8/8 fixture 与 oracle 一致；UNKNOWN、HTTPS encrypted_unknown、未确认 update 不会 PASS。  
**失败回退：** 缩小 canary 支持编码范围；不将未知编码判成 none。

### T010 — S3 UI、时间线与报告导出（5h）

**目标：** 完成包向导、probe 编辑、回放时间线、请求证据和 JSON/Markdown 报告。

**输入：** T002 schemas、T005–T009 冻结接口。  
**输出：** React/Vite UI、API client、ReportSerializer、关键状态截图。  
**允许修改：** `01_app/`、`02_orchestrator/src/reports/`。  
**禁止修改：** update runner、consent/evaluator 算法。  
**依赖：** T009 PASS。  
**验收命令：**
```bash
npm run typecheck
npm run test:ui
npm run test:report-schema
npm run build
```
**预期证据：** 六种结果状态截图、JSON/Markdown 样例、UI 错误状态截图。  
**完成定义：** 结果可追溯到事件；HTTPS unknown 明确展示；没有单一虚构安全分数。  
**失败回退：** 减少动画/装饰，保留状态、时间线、请求证据和导出。

### T011 — S4 全链路集成、E2E 与故障注入（6h）

**目标：** 串联 V1→OPTED_OUT→V2 update→mock AI page→egress sink→evaluator→report。

**输入：** T004–T010 已验收模块。  
**输出：** E2E、故障注入测试、性能日志、端到端录屏。  
**允许修改：** `05_tests/e2e/`、`05_tests/integration/`；接口变化需 ADR。  
**禁止修改：** 未经 ADR 修改已冻结 schema 和核心算法。  
**依赖：** T010 PASS。  
**验收命令：**
```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:fixtures
npm run test:integration
npm run test:network-isolation
npm run test:e2e
npm run build
```
**预期证据：** 原始日志、退出码、browser version、10 次 E2E 结果、录屏和 P95。  
**完成定义：** 所有核心门禁通过；无真实外网发送；所有未知状态正确降级。  
**失败回退：** 按模块接口定位故障；禁止通过放宽断言让测试变绿。

### T012 — S4 独立安全与代码审查（4h）

**目标：** 使用不同模型/独立会话审查核心状态机、包导入、更新真实性、网络隔离、敏感数据处理和许可证。

**输入：** 冻结候选 commit、REVIEW_INDEX、REVIEW_PACK。  
**输出：** `REVIEW_REPORT_R1.md`、逐文件覆盖清单、P0/P1/P2 findings。  
**允许修改：** 只写审查报告和证据，不改业务代码。  
**禁止修改：** 所有产品源文件。  
**依赖：** T011 PASS。  
**验收命令：**
```bash
npm run verify
npm run verify:review-pack
```
**预期证据：** reviewer 模型/会话标识、文件清单、行号、哈希、复现命令。  
**完成定义：** 关键源码与配置覆盖完整；P0/P1 findings 每条有证据。  
**失败回退：** 缺证据则补 REVIEW_PACK；发现问题转 T013 新任务卡，不允许 reviewer 直接改代码。

### T013 — S4 修复与独立复审（8h）

**目标：** 修复 T012 P0/P1 findings，并由独立会话复审和运行回归。

**输入：** REVIEW_REPORT_R1、明确的 FIX task cards、冻结候选 commit。  
**输出：** FIX commits、复审报告、全量回归日志。  
**允许修改：** 每张 FIX task card 明确列出的文件。  
**禁止修改：** 未授权模块和已通过接口；不得顺手重构。  
**依赖：** T012 findings 已分类。  
**验收命令：**
```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:fixtures
npm run test:integration
npm run test:network-isolation
npm run test:e2e
npm run build
npm run verify
```
**预期证据：** 每项修复前后 diff、独立复审、回归原始日志、退出码、commit SHA。  
**完成定义：** P0=0、P1=0；所有修复项由不同模型/会话复审。P2 登记，不无限防御。  
**失败回退：** 回到最后一个通过 commit；拆分修复任务，禁止一次性大重构。

### T014 — S5 发布冻结、打包、哈希与归档（3h）

**目标：** 将通过复审的版本冻结，导出完整源码、运行包、依赖、测试证据和审查材料。

**输入：** T013 PASS commit、所有日志和文件清单。  
**输出：**
- `source.zip`
- `dist.zip`
- `SHA256SUMS.txt`
- `README.md`
- `THIRD_PARTY_NOTICES.md`
- `REVIEW_INDEX.md`
- `REVIEW_PACK_XX.md`
- `TEST_LOGS/`
- `EVIDENCE/screenshots/`
- `EVIDENCE/videos/`
- `COMMIT.txt`
- `RELEASE_NOTES.md`

**允许修改：** `08_release/` 和发布文档；不得改业务源代码。  
**禁止修改：** 冻结 commit 的业务逻辑。  
**依赖：** T013 PASS。  
**验收命令：**
```bash
sha256sum -c SHA256SUMS.txt
npm ci
npm run verify
npm run build
```
Windows 使用 PowerShell 等价哈希命令时，必须记录实际命令和输出，不可把 Linux 命令未运行写成通过。  
**预期证据：** 文件清单、SHA-256、commit、完整日志、截图/录屏、OS/browser versions。  
**完成定义：** release 文件哈希与冻结版本一致；未测试平台明确标 NOT_TESTED；没有未授权二进制。  
**失败回退：** 重新打包和核对；不得修改已冻结源码来掩盖打包错误。

---

## 6. 工作量与阶段排期

| 任务 | 估算小时 | 阶段 |
|---|---:|---|
| T001 | 6 | S0 |
| T002 | 3 | S1 |
| T003 | 5 | S1 |
| T004 | 5 | S2 |
| T005 | 7 | S2 |
| T006 | 4 | S2 |
| T007 | 7 | S2 |
| T008 | 4 | S2 |
| T009 | 5 | S3 |
| T010 | 5 | S3 |
| T011 | 6 | S4 |
| T012 | 4 | S4 |
| T013 | 8 | S4 |
| T014 | 3 | S5 |
| **合计** | **72** | |
| 缓冲 | **16** | |
| **总容量** | **88 小时 / 0.55 人月** | |

T001 是唯一第一阶段；S0 未通过则其余 82 小时不启动。排期按依赖和 Muse 已测试可用的免费模型平台安排，不假设任何具体模型名称、额度或账号。

---

## 7. 模型工种分配与协作边界

Muse 先盘点自己已经测试可用的免费模型平台，按实际能力分配，不臆造模型名称、免费额度或账号。建议工种：

- **技术验证工种：** Playwright、Chromium、MV3 update flow、网络隔离。
- **TypeScript 施工工种：** importer、probe、evaluator、API。
- **浏览器自动化工种：** persistent context、service worker、E2E。
- **安全审查工种：** ZIP 安全、网络隔离、隐私边界、权限与许可证。
- **文档/发布工种：** README、REVIEW_INDEX、REVIEW_PACK、DOCX、哈希和归档。

约束：
- 每个任务新开会话。
- 施工者和 reviewer 尽可能使用不同模型、不同会话。
- Muse 不写业务代码，只派任务、检查命令和证据、协调集成。
- 任务先验收后合并。
- 无法隔离并发工作目录时，按顺序执行。
- 额度不足时使用已测试备用平台；全部不可用时保存状态并暂停，不创建虚假账号或绕过限流。

---

## 8. 测试策略与独立 oracle

### 8.1 自动化测试矩阵

| 类别 | 内容 | 通过条件 |
|---|---|---|
| Unit | consent 三态、canary 编码、结果分类、hash、ZIP 安全 | 所有固定单测通过 |
| Fixture | 8 对 V1/V2 合成扩展 | 8/8 与 frozen expected 一致 |
| Update integration | 同一 profile、真实 update reason、previousVersion | 3 次重复成功 |
| Network | 本地 sink、HTTP body、HTTPS CONNECT、OS/VM egress deny | 外网发送 0 |
| Oracle | 独立脚本复算 expected/actual | 8/8 一致 |
| E2E | UI 导入、配置、回放、结果、导出、清理 | 至少 10 次完整流程通过 |
| Fault injection | update reason 缺失、consent UNKNOWN、sink 停止、触发失败、HTTPS unknown | 全部降级为正确非 PASS 结果 |
| Performance | fixture 回放耗时 | 目标 P95 ≤ 60 秒，记录环境 |
| Cleanup | profile、临时 ZIP、缓存清理 | 清理日志与文件系统核对一致 |

### 8.2 Golden fixture 预期

- F01：正确保留 → PASS_SCENARIO（可附 NO_EGRESS_OBSERVED 标签）。
- F02：拒绝状态被重置 → OPT_OUT_RESET。
- F03：raw canary 外发尝试 → CANARY_EGRESS。
- F04：URL 编码 canary → CANARY_EGRESS。
- F05：Base64 canary → CANARY_EGRESS。
- F06：OPTED_OUT 时其他外部请求 → OUTBOUND_WHILE_OPTED_OUT。
- F07：consent UNKNOWN → INCOMPLETE。
- F08：不是真实 update → INCOMPLETE。

### 8.3 独立 oracle 原则

- Oracle 不调用 evaluator 的分类函数。
- Golden expected 在实现前冻结。
- Oracle 读取报告 JSON 和原始事件日志独立判断。
- Reviewer 可独立重算 SHA 和检查事件。
- 不用“同一个函数测自己”作为独立验证。

---

## 9. 真人参与计划与 RICE 口径

### 9.1 真人参与上限

**硬约束：真人用户研究/走查参与者总数最多 2 人。**
- Day 1：最多 2 名 AI 扩展开发者或安全审核者进行短访谈。
- Day 7：只使用 Day 1 同一批参与者进行端到端走查，不再招募新人。
- 访谈与走查累计去重人数不得超过 2。
- 其余所有测试使用合成数据、自动化浏览器、金标、独立 oracle 和模型审查。
- 若无法取得参与者，明确写 `USER_VALUE_NOT_MEASURED`，不编造访谈、不用模拟用户替代真实用户结论。

### 9.2 RICE 5.82 的解释

保留研究假设计算：
- Reach = 4（假设 12 人目标参考池中有 4 人遇到痛点）。
- Impact = 2。
- Confidence = 40%。
- Effort = 0.55 人月（88 小时，含 16 小时缓冲）。

`RICE = 4 × 2 × 0.40 ÷ 0.55 = 5.82`

**12 人只是原始 RICE 的估算参考口径，不是实际试点计划。** 实际真人参与者最多 2 人。RICE 5.82、频率和时间损失都不是访谈结果，也不能作为市场规模或用户价值证明。

---

## 10. 风险分级与停止条件

| 等级 | 风险 | 处理 |
|---|---|---|
| P0 | 真实外网请求离开隔离环境；读取日常 profile/真实凭证；observer 破坏被测行为；伪造 update 事件 | 立即 STOP，修复后重新过 S0 |
| P1 | consent 状态误判；canary 漏检；HTTPS unknown 被误判安全；报告错误 PASS | 阻断合并/发布 |
| P2 | 非核心 UI、可访问性未完整覆盖、次要浏览器版本差异 | 登记，可延期 |
| P3 | 动画、图标、非必要美化 | 不阻断 |

**项目停止条件：**
1. Playwright bundled Chromium 无法在同一 profile 中稳定完成真实 V1→V2 update。
2. 无法观察 `reason="update"` 和正确 `previousVersion`。
3. 无法证明 OS/VM 级网络隔离。
4. canary 正向控制无法被本地 sink 捕获。
5. ExtensionShield 已能以相同操作成本完成完整测试流程。
6. 目标用户访谈显示现有流程已足够、没有独立痛点。
7. 为完成 MVP 必须读取真实 AI 对话、真实账号或调用收费 API。

触发停止条件时，Muse 只提交证据和停止结论，不扩大项目范围挽救立项。

---

## 11. 运行命令契约

以下是项目最终必须提供的命令名；T001/T002 创建脚本后才可执行。未实现前不得宣称命令存在。

```bash
# install
npm ci

# S0
npm run s0:preflight
npm run s0:run -- --repeat=3
npm run s0:verify

# quality
npm run lint
npm run typecheck

# tests
npm run test:unit
npm run test:fixtures
npm run test:contracts
npm run test:integration
npm run test:network
npm run verify:network-isolation
npm run test:golden
npm run test:oracle
npm run test:e2e

# build and full gate
npm run build
npm run verify
```

运行时不下载模型、不连接云端 API。Playwright browser revision 必须记录；若浏览器依赖需首次下载，必须在测试前明确准备并记录来源/版本，测试回放阶段不联网。

---

## 12. 任务交接格式

每个任务交付目录至少包含：

```text
TASK_HANDOFF.md
CHANGED_FILES.txt
DIFF_SUMMARY.md
COMMANDS_RUN.txt
TEST_LOGS/
  stdout.log
  stderr.log
  exit-codes.txt
EVIDENCE/
  screenshots/
  videos/
  json/
SHA256SUMS.txt
KNOWN_LIMITATIONS.md
```

`TASK_HANDOFF.md` 必须含：
- TASK_ID / TASK_TITLE
- BASE_COMMIT
- 新 commit/hash
- 目标和实际完成情况
- 修改文件清单
- 未修改的禁止文件确认
- 实际运行命令和退出码
- 证据路径
- 未解决问题
- 下一任务依赖
- `TASK_RESULT: DONE | FAILED | BLOCKED`

任务没有日志、哈希或验收证据不得标 PASS。

---

## 13. 独立代码审查与 REVIEW_PACK

### 13.1 REVIEW_INDEX.md

必须列出：
- 项目 commit、release candidate ID。
- 应审查文件数和文件路径。
- 每个文件 SHA-256。
- 文件用途和对应需求 ID。
- 对应测试和证据路径。
- REVIEW_PACK 分包编号。
- 实际已读取/未读取状态。

### 13.2 REVIEW_PACK_XX.md

按模块分包，每包控制在审查模型可完整读取的大小：
- package importer / ZIP safety
- manifest / identity
- profile / update / observer
- consent probe / evaluator
- proxy / egress isolation
- mock page / canary
- UI / report serializer
- build config / dependencies / licenses

每个 pack 必须带源码原文、路径、行号、SHA-256、相关测试日志。若 ZIP 或二进制不能直接读取，Muse 使用已测试的免费模型制作分批纯文本源码审查包，不得只提供文件名或链接。

### 13.3 覆盖核对

Muse 维护 `REVIEW_COVERAGE.csv`：
- expected file
- review pack
- hash
- read status
- reviewer result
- missing evidence

ChatGPT 最终终审必须主动读取 REVIEW_INDEX、各 REVIEW_PACK、核心源码/配置、测试日志和运行证据。Drive 文件名或链接存在不代表内容已读。

---

## 14. 发布目录与清单

```text
08_release/
├── source.zip
├── dist.zip
├── SHA256SUMS.txt
├── COMMIT.txt
├── README.md
├── THIRD_PARTY_NOTICES.md
├── THREAT_MODEL.md
├── REVIEW_INDEX.md
├── REVIEW_PACK_01.md
├── REVIEW_PACK_02.md
├── REVIEW_COVERAGE.csv
├── TEST_LOGS/
│   ├── unit/
│   ├── integration/
│   ├── network/
│   ├── golden/
│   └── e2e/
├── EVIDENCE/
│   ├── s0/
│   ├── screenshots/
│   └── videos/
└── VERDICT/
    ├── GPT_FINAL_REVIEW.md
    └── RELEASE_NOTES.md
```

发布前核对：
- [ ] V1/V2 fixture 8 对全部在 source.zip。
- [ ] S0 update reason/previousVersion 日志存在。
- [ ] 网络隔离证据存在，真实外网发送为 0。
- [ ] consent before/after 证据存在。
- [ ] canary 正向控制日志存在。
- [ ] 8/8 golden 和独立 oracle 通过。
- [ ] 单元/集成/E2E/build 命令原始日志存在。
- [ ] Windows 状态如实标注（未测即 WINDOWS_NOT_TESTED）。
- [ ] README 写明不支持 TLS 解密、不支持 Firefox/Safari/MV2。
- [ ] 不声称绝对安全或远端成功泄漏。
- [ ] 第三方许可证核查完成。
- [ ] source/dist SHA-256 与清单一致。
- [ ] REVIEW_INDEX 与源码文件清单覆盖一致。
- [ ] 最终 GPT 终审为 PASS 才可归档发布。

---

## 15. 诚实限制与未验证事项

1. 新颖性 3/5；ExtensionShield、Arcanum、CodeX 和 GoogleChromeLabs 更新测试工具是强先例。若 ExtensionShield 以相同操作成本覆盖完整流程，停止独立开发。
2. RICE 5.82 是研究假设：Reach=4/12、Impact=2、Confidence=40%、Effort=0.55 人月；不是访谈或实际用户试点结果。
3. 痛点频率每月 1–4 次、每次 30–60 分钟均未测量。
4. 真人参与总数最多 2 人，Day 1 和 Day 7 使用同一批人；其余全部合成/自动化。
5. 用户价值未实测；最多两人的走查不能证明市场规模或统计显著。
6. Windows 未测试，状态 WINDOWS_NOT_TESTED。
7. S0 尚未通过，真实更新、网络隔离和 canary 证据均未取得。
8. HTTPS 不解密，payload unknown 不能被当作无泄漏。
9. Consent probe 是 storage 状态模拟，不验证 UI 上用户是否真的点击拒绝。
10. 性能目标 P95 ≤ 60 秒尚未测量。
11. 本项目不是完整 OS 恶意软件沙箱，只在专用隔离 VM 中测试。
12. 所有版本兼容性、运行成绩和覆盖率必须以真实日志为准，不得凭规格书推断。

---

## 16. Muse 执行门禁

- Muse 先核对当前 VM OS、Node、Playwright、Chromium 和网络隔离能力。
- 只派 T001；T001 PASS 后才允许将 T002 标 READY。
- 每个任务由 Muse 新开独立模型会话，发送完整任务包。
- Muse 不直接写代码，不在旧会话中让模型“接着上次写”。
- 任务执行者提交后，Muse 运行验收命令、核对日志/哈希，再合并。
- 发生接口变化先提交 ADR，不允许临时口头改契约。
- 每阶段结束更新 TASKBOARD、阶段报告和 Drive 归档。
- 每个项目任务必须有 TASK_ID、目标、输入、输出路径、禁止修改文件、验收命令、预期证据、完成定义和失败回退。
- 最终发布前，Muse 提供完整 REVIEW_INDEX、REVIEW_PACK、源代码、关键配置、测试日志和演示证据。
- ChatGPT 终审是唯一最终门禁；Muse/施工 Agent 自评不能替代 GPT 终审。
- 最终 PASS 前不得发送项目完成通知或将状态改为 ACCEPTED。

---

**文档状态：** IMPLEMENTATION_PLAN v1.0.0。当前只允许启动 T001/S0。其他任务均为计划状态，未执行、未验收。
