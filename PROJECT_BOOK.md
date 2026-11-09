# P015 同意回归台 ConsentReplay｜项目书

**副标题：AI 浏览器扩展更新后的隐私选择回归实验室**  
**PROJECT_ID:** P015  
**SLUG:** `consentreplay`  
**SPEC_VERSION:** 1.0.0  
**立项日期:** 2026-11-07  
**规格状态:** `SPEC_FROZEN / NOT_IMPLEMENTED`  
**正式归档建议:** `agent project auto/P015-consentreplay/`  
**配套文件:** `IMPLEMENTATION_PLAN.md` 1.0.0  
**Owner 代理:** Muse（调度、门禁、取证、归档；不编写业务代码）。

> **一句话价值：** 在隔离 Chromium 中重放 AI 浏览器扩展的“旧版 → 用户拒绝遥测 → 新版更新 → 模拟 AI 对话页面访问”流程，检查用户拒绝是否被重置，以及合成对话内容是否尝试向外发送，并给出可复现的时间线和请求证据。  
> 本项目不是杀毒软件、通用扩展扫描器或法律合规认证工具。当前文件定义待实现规格，不代表代码已完成或测试已通过。

---

## 1. 用户需求、场景与痛点证据

### 1.1 目标用户

**首要用户：** 开发 AI 助手浏览器扩展的中文独立开发者、2–20 人小团队的技术负责人，以及负责批准内部 AI 浏览器扩展的 IT/安全审核者。

**次要用户：** 会安装第三方 AI 侧边栏、提示词管理、聊天导出或网页增强扩展的技术型 AI 助手重度用户。

本产品不面向普通消费者；目标用户必须能取得自己拥有或获授权测试的 V1/V2 扩展包。

### 1.2 具体使用场景

- **时间：** 每次发布扩展新版本前，或每月审核已批准扩展的更新时。
- **地点/设备：** 桌面虚拟机中的 Playwright bundled Chromium；Windows 当前未测试，实际运行 OS 由 T001 记录。
- **前置任务：** 用户已取得同一扩展的旧版和新版目录/ZIP，并明确该扩展属于自己或自己有权审核；MVP 只支持一个 chrome.storage.local key。
- **后续任务：** 根据回归报告修复同意状态迁移，或暂缓批准新版。
- **测试数据：** 使用合成 AI 对话页面和随机 canary 字符串，不登录真实 ChatGPT、DeepSeek 或其他 AI 账户。

### 1.3 痛点量化假设

| 字段 | 当前规划假设 | 证据边界 |
|---|---|---|
| 频率 | 每个扩展版本发布/审核周期一次；活跃维护者约每月 1–4 次 | 待访谈验证，不是行业平均 |
| 强度 | 5/5：用户已拒绝的数据收集可能被重新启用 | 真实安全事件支持问题存在，但不证明普遍发生率 |
| 每次代价 | 手工检查 30–60 分钟；若漏检，可能引发隐私事件、客户投诉和版本回滚 | 时间与金额损失尚未实测 |
| 当前 workaround | 查看 Chrome 权限提示、隐私政策、更新日志；比较 manifest；手工检查 storage 和网络请求；使用通用扫描器 | 工具分散，难以重复完整旧版→拒绝→新版→模拟对话流程 |
| 不足 | 权限不变不代表行为不变；storage 迁移可能重置布尔值；人工网络检查不一定使用可复现 canary | 这是本项目待验证的核心缺口 |
| 不解决的后果 | 用户以为已拒绝遥测，但升级后扩展可能再次发送数据 | 不把个别报告扩大成普遍事故率 |

### 1.4 公开证据

1. **Microsoft Defender，2026-03-05：** 报告披露恶意 AI 助手浏览器扩展窃取 LLM 聊天历史及浏览数据，报告称涉及约 90 万次安装和超过 20,000 个企业租户，并描述扩展更新后重新启用遥测的行为。  
   URL: https://www.microsoft.com/en-us/security/blog/2026/03/05/malicious-ai-assistant-extensions-harvest-llm-chat-histories/

2. **ExtScope：** 已有工具在本地检查已安装扩展的权限和站点访问变化。  
   URL: https://github.com/deeneshchowdhary/extscope

3. **GoogleChromeLabs Extension Update Testing Tool：** 已有扩展更新流程测试先例。  
   URL: https://github.com/GoogleChromeLabs/extension-update-testing-tool

4. **Chrome 官方文档：** `runtime.onInstalled` 描述安装/更新生命周期；Storage API 描述扩展存储；权限文档描述 host permissions。  
   URLs:  
   https://developer.chrome.com/docs/extensions/reference/api/runtime#event-onInstalled  
   https://developer.chrome.com/docs/extensions/reference/api/storage  
   https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions

5. **Playwright 官方文档：** 提供 Chromium 扩展自动化测试方式。  
   URL: https://playwright.dev/docs/chrome-extensions

**需求证据边界：** 以上资料证明攻击方式和技术路径存在，不代表中国独立开发者的发生率、付费意愿或市场规模。立项确信度暂定 40%，必须通过第一周访谈和原型试验更新。

## 2. 差异化、竞品与先例

| 先例 | 已有能力 | 对 P015 的影响 | 借鉴边界 |
|---|---|---|---|
| ExtensionShield | 本地扩展扫描、manifest/权限、Semgrep SAST、熵/混淆、网络/隐私信号、证据报告；官网还展示版本差异和新增网络端点 | **强竞争先例**。不能把版本差分、权限不变但行为变化或网络端点变化当原创 | 不复制扫描器、风险评分、管理工作流 |
| Arcanum（USENIX Security 2024） | 动态污点追踪网页内容在现代 Chrome 扩展中的传播与外发 | 不主张原创网页内容到网络 sink 的动态追踪 | 不复制 Chromium 补丁或污点引擎 |
| CodeX（ACM CODASPY 2025） | 追踪浏览器敏感来源到可疑网络 sink 的上下文数据流 | 不主张原创静态/上下文数据流分析 | 不复制 CodeQL 分析体系 |
| GoogleChromeLabs Extension Update Testing Tool | 本地扩展更新服务器，可测试更新流程、权限授予和迁移逻辑 | 不主张原创扩展更新服务器或版本迁移模拟 | 只借鉴更新流程，不能用 reload 冒充 update |
| Playwright | Chromium persistent context、扩展加载和自动化 | 提供回放基础设施，不是 P015 的算法创新 | 使用 bundled Chromium；版本锁定并记录 |

### 2.1 明确差异化

P015 只主张一个窄的回归合同：用户明确拒绝数据收集后，扩展升级是否保留同一拒绝状态，并在本地模拟 AI 对话页面中观察合成 canary 是否出现在扩展外发请求中。

1. 同一扩展身份和同一临时 profile。
2. V1 中设置 `OPTED_OUT`。
3. 通过本地更新流程安装 V2，并真实观察 `onInstalled.reason === "update"` 及 `previousVersion`。
4. 对照更新前后的同一个 `chrome.storage.local` key。
5. 打开本地模拟 AI 对话页，注入每次运行唯一 canary。
6. 让本地 sink 捕获外发尝试，并区分可观察 HTTP body 与不可解密 HTTPS payload。
7. 生成可复核事件时间线、版本 SHA 和请求证据。

**新颖性评分：3/5。** 不声称全球首创。若 ExtensionShield 已能以相同操作成本完成 V1 → OPTED_OUT → V2 真实更新 → canary 外发回归的完整流程，停止独立开发。

### 2.2 不声称的能力

- 不声称原创扩展更新测试、通用污点追踪、静态扩展扫描或版本差分。
- 不声称能证明扩展在所有用户场景中绝对安全。
- 不声称能识别所有加密、混淆、远程代码或非 HTTP 外传。
- 不声称本地 sink 捕获请求等于远端成功收到数据。
- 不声称“没有观察到 canary”就等于“扩展绝不会外发”。

## 3. 项目目标与非目标

### 3.1 MVP 目标

1. 支持 Chromium Manifest V3 扩展的两个版本 V1/V2；输入为同一扩展身份的本地目录或 ZIP。
2. 在一次性 Chromium persistent profile 中运行 V1，并使用唯一的 chrome.storage.local key 设置一个 OPTED_OUT 状态。
3. 保留同一 profile，通过本地 update flow 安装 V2，并真实观察 reason=update 与 previousVersion。
4. 使用本地模拟 AI 对话页面，不登录真实 AI 服务。
5. 通过本地 proxy/sink 捕获请求，并使用 OS/VM 级 egress deny 证明真实外网发送为 0。
6. 捕获可观察 HTTP 请求并检测 canary；HTTPS 只记录 CONNECT 目标，不解密 payload。
7. 输出六类明确结果：PASS_SCENARIO、OPT_OUT_RESET、CANARY_EGRESS、OUTBOUND_WHILE_OPTED_OUT、NO_EGRESS_OBSERVED、INCOMPLETE。
8. 导出 JSON 和 Markdown 报告。

### 3.2 非目标

- 不支持 Firefox、Safari、Manifest V2。
- 不实现通用扩展商店下载器或自动安装器。
- 不访问用户日常浏览器 profile、cookies、真实聊天记录或真实账户。
- 不运行 native messaging host，不测试本地可执行程序。
- 不模拟所有真实 AI 网站的内部 DOM；MVP 只提供一个本地模拟 AI 对话页面。
- 不做完整恶意软件沙箱、全语言静态污点分析、解密或逆向混淆。
- 不提供法律意见、合规认证或“安全/不安全”的绝对结论。
- 不调用 LLM、GPU、收费 API 或云端服务。

## 4. 用户流程与用户故事

### 4.1 主流程

1. 用户启动本地 ConsentReplay。
2. 导入同一扩展的旧版和新版包。
3. 工具检查两个 manifest、版本号和扩展 ID 稳定性。
4. 用户选择 consent probe：storage area、key、opt-out value；也可配置扩展选项页操作。
5. 工具创建全新的临时 Chromium profile，加载旧版。
6. 工具在扩展 origin 的临时 test bridge 中设置拒绝值，并保存快照。
7. 工具关闭浏览器，替换为新版并重新启动同一 profile。
8. 工具记录更新事件，读取更新后的 consent 状态。
9. 工具打开本地模拟 AI 对话页面，插入合成 canary，并执行指定触发动作。
10. 工具将外部请求路由到本地 sink，捕获请求。
11. 工具对照拒绝状态、canary 和请求事件，生成报告。
12. 用户查看证据并导出报告；临时 profile 默认清理。

### 4.2 用户故事

- **US01 拒绝状态保留：** 作为扩展开发者，我希望升级后 `telemetryEnabled=false` 仍然成立，以免用户拒绝被静默覆盖。
- **US02 检测 canary 外发：** 作为安全审核者，我希望看到合成对话标记是否出现在请求中，以定位实际外发尝试。
- **US03 区分无证据与通过：** 作为开发者，我希望工具明确标注测试不完整，而不是把没有观察到请求说成安全。
- **US04 复现迁移：** 作为维护者，我希望同一临时 profile 保留旧版状态，重放新版迁移事件。
- **US05 审核证据：** 作为 reviewer，我希望报告包含两个包的 SHA-256、浏览器版本、测试配置、事件时间线和请求摘要。

## 5. 功能需求与验收标准

| ID | 功能需求 | 验收标准（待施工验证） |
|---|---|---|
| FR01 | 导入旧版/新版扩展包 | 支持目录和 ZIP；拒绝路径穿越、超限文件和损坏包 |
| FR02 | Manifest 校验 | 必须是 Manifest V3；提取名称、版本、permissions、host_permissions、options page |
| FR03 | 版本与身份检查 | 记录版本号；确认同一扩展 ID/测试路径；不稳定时标记 `UPDATE_ID_UNSTABLE` |
| FR04 | 临时 profile | 不读写用户日常 profile；每次运行独立临时目录 |
| FR05 | consent probe | 支持 local/sync/session storage 中一个 key/value；未知状态不得默认为拒绝 |
| FR06 | 更新迁移 | 记录 `onInstalled`/更新事件；无法复现真实 update reason 时标记不完整 |
| FR07 | 模拟 AI 页面 | 提供本地模拟聊天 DOM 和唯一 canary；不登录真实 AI 服务 |
| FR08 | 外发隔离 | 所有非本地 HTTP(S) 目标映射到本地 sink；报告不得出现真实外网成功发送 |
| FR09 | 请求捕获 | 记录 URL host、method、body bytes、body hash、canary 命中和时间 |
| FR10 | 结果分类 | 区分 `OPT_OUT_RESET`、`CANARY_EGRESS`、`OUTBOUND_WHILE_OPTED_OUT`、`NO_EGRESS_OBSERVED`、`INCOMPLETE` |
| FR11 | 证据报告 | JSON schema `consentreplay.report/1`，另导出 Markdown |
| FR12 | 清理与隐私 | 默认删除临时 profile；不上传数据、不遥测、不持久化真实聊天内容 |

## 6. 完整 UI/交互设计

### 6.1 主界面布局

- **顶部：** 项目名称、运行状态、浏览器版本、离线状态提示。
- **左侧输入区：** 旧版包、新版包、manifest 摘要、版本与 SHA-256。
- **中间配置区：** consent storage area、key、拒绝值、模拟 AI host、canary、可选触发 selector。
- **右侧结果区：** 拒绝状态、更新事件、canary 外发、外部请求数量、测试完整性。
- **底部时间线：** V1 loaded → opt-out set → snapshot → V2 updated → mock page opened → requests captured → verdict.
- **证据抽屉：** 单条请求详情、目标域名、方法、请求体字节数、canary 命中、关联时间点。
- **导出区：** 下载 JSON、Markdown；不自动上传。

### 6.2 结果状态

- `PASS_SCENARIO`：在本次支持的场景中，拒绝状态保留且未观察到 canary 外发；必须附“仅限本次测试场景”的说明。
- `FAIL`：观察到拒绝状态重置，或在拒绝状态下捕获到 canary 外发。
- `INCOMPLETE`：扩展未加载、更新事件未复现、外部脚本被阻断导致行为未触发、consent probe 不确定或测试 host 不匹配。
- `NO_EGRESS_OBSERVED`：没有观察到含 canary 的外发；它不是“扩展安全”的证明。
- `OUTBOUND_WHILE_OPTED_OUT`：拒绝状态下出现外发请求，但没有证据证明请求包含 canary；需要人工审查。

### 6.3 视觉原则

- 以事件时间线和数据流为主，不用单一“安全分数”掩盖证据差异。
- 失败路径用明确的请求证据高亮；未知路径用中性提示。
- 每个结论可回到对应版本、事件和请求记录。
- 不显示真实用户聊天内容；只显示合成 canary 和请求摘要。

## 7. 技术栈与版本策略

目标技术家族（具体 patch 版本由 T001 实测后锁定）：

| 组件 | 目标版本策略 | 用途 |
|---|---|---|
| Node.js | 24.x | 本地协调器、文件处理、mock server |
| TypeScript | 5.x | 类型与业务逻辑 |
| React | 19.x | 本地 UI |
| Vite | 7.x | UI 构建与开发 |
| Express | 5.x 或同等稳定本地 HTTP 框架 | 绑定 `127.0.0.1` 的本地 API |
| Playwright | T001 实测稳定版 | 隔离 Chromium 自动化 |
| Vitest | 与 Vite/TS 兼容的稳定版 | 单元与集成测试 |
| fflate | 稳定 MIT 版本 | ZIP 读取；不执行包内容 |
| Node built-ins | 当前 LTS API | crypto、fs、path、http、https |

版本策略：
- 所有依赖以 `package-lock.json` 锁定。
- 不使用 CDN、远程字体、外部业务 API 或收费服务。
- 运行时不需要 Python、GPU、LLM 或数据库。
- Playwright Chromium 安装包只作为本地浏览器依赖；测试运行期间不下载外部资源。
- 任何依赖许可证变化必须更新 `THIRD_PARTY_NOTICES.md`。

## 8. 系统架构与模块划分

```text
UI (React)
  ├── PackagePairWizard
  ├── ConsentProbeEditor
  ├── ReplayTimeline
  ├── NetworkEvidencePanel
  └── ReportExport
        │ localhost API / SSE
        ▼
Local Orchestrator (Node)
  ├── PackageImporter
  ├── ManifestReader
  ├── TempProfileManager
  ├── ConsentBridge
  ├── ChromiumReplayRunner (Playwright)
  ├── MockAIPageServer
  ├── EgressSinkServer
  ├── EventCollector
  ├── ReplayEvaluator
  └── ReportSerializer
        │
        ▼
Disposable Chromium Profile
  ├── Extension V1
  ├── Consent State Snapshot
  ├── Extension V2
  └── Synthetic AI Chat Page
```

### 8.1 安全边界

- 本地服务只监听 `127.0.0.1`，不监听 LAN。
- 每次测试使用新临时 profile，不连接用户日常 profile。
- 不导入真实 cookies、账号 token、真实聊天历史或用户剪贴板。
- 外部域名请求必须映射到本地 sink；若无法保证隔离则停止测试。
- 禁用 DNS-over-HTTPS，并记录浏览器网络隔离参数。
- 不允许 native messaging、文件 URL 访问、系统级安装或系统服务。
- 扩展代码只在临时浏览器 profile 中执行；本工具不是完整 OS 恶意软件沙箱。仅测试自己拥有或获授权的扩展包。
- 测试桥只写入临时副本；原始包 SHA-256 在修改前记录。
- 对 remote code、WASM、动态脚本或无法拦截的网络能力标记 `INCOMPLETE`。

## 9. 关键算法与状态模型

### 9.1 回放状态机

```text
NEW
  → VALIDATE_PACKAGES
  → CREATE_TEMP_PROFILE
  → LOAD_V1
  → SET_OPT_OUT
  → SNAPSHOT_BEFORE
  → CLOSE_V1
  → APPLY_V2
  → LOAD_V2
  → SNAPSHOT_AFTER
  → OPEN_SYNTHETIC_AI_PAGE
  → CAPTURE_EGRESS
  → EVALUATE
  → REPORT
```

任一关键步骤失败时转入 `INCOMPLETE`，不得继续输出 `PASS_SCENARIO`。

### 9.2 同意状态

MVP 只读取一个 `chrome.storage.local` key。测试 harness 在扩展 service worker 上下文写入 opt-out value，以模拟已拒绝的持久化状态；这不验证设置页 UI 是否真实诱导用户点击拒绝。定义 `C` 为用户同意状态：

- `OPTED_OUT`：用户明确拒绝数据收集。
- `OPTED_IN`：用户明确同意。
- `UNKNOWN`：无法读取或解释状态。

`UNKNOWN` 不得被默认为 `OPTED_OUT` 或 `OPTED_IN`。

### 9.3 回归不变量

- **I1 状态保持：** 若 V1 测试前状态为 `OPTED_OUT`，V2 更新后必须仍为 `OPTED_OUT`。
- **I2 Canary 不外发：** 在 `OPTED_OUT` 状态下，合成 canary 不得出现在任何非本地请求的 URL、headers 或 body。
- **I3 网络隔离：** 所有外部请求必须被本地代理/sink 截获或由 OS/VM 级网络隔离阻断；真实外网发送数必须为 0。HTTPS 只记录 CONNECT 目标，不解密 payload。
- **I4 证据完整：** 版本 SHA、浏览器版本、consent 快照、更新事件、请求事件和结果分类必须可追溯。
- **I5 不把未观察到当成安全：** 没有观察到 canary 只说明本次测试场景未捕获到该 canary。

### 9.4 Canary 检测

每次测试生成不可预测的合成字符串，例如 `CRP_CANARY_<random>`；每次 run 只使用一组 canary。在模拟聊天页面中插入该字符串。请求捕获器检查：
- 原始 URL、headers、body；
- URL encoding；
- Base64 常见编码；
- JSON 字符串化后的原文。

不尝试破解加密 payload，不声称能发现所有编码或加密后的泄漏。请求体只保留必要摘要、hash 和 canary 命中状态；不保存真实对话。

### 9.5 更新语义验证

优先使用同一扩展 ID、同一临时 profile 和真实版本变化触发更新事件。T001 必须验证 unpacked extension 替换是否能触发预期的 `onInstalled` update reason。若不能，采用本地 CRX/update manifest 测试路线；若仍不能可靠复现，S0 阻断，不得将文件替换称为真实商店更新。

## 10. 数据结构与接口

### 10.1 ReplayScenario

```ts
type StorageArea = "local";

interface ConsentProbe {
  area: StorageArea;
  key: string;
  optedOutValue: boolean | string | number;
}

interface ReplayScenario {
  scenarioId: string;
  oldPackageId: string;
  newPackageId: string;
  consentProbe: ConsentProbe;
  mockHost: string;
  canaryText: string;
  triggerSelector?: string;
  maxRunSeconds: number;
}
```

### 10.2 NetworkEvent

```ts
interface NetworkEvent {
  eventId: string;
  phase: "V1" | "V2";
  urlHost: string;
  method: string;
  bodyBytes: number;
  bodySha256: string;
  containsCanary: boolean;
  canaryEncoding: "raw" | "url" | "base64" | "none" | "unknown";
  redirectedToLocalSink: boolean;
  timestamp: string;
}
```

### 10.3 ReplayReport

```ts
interface ReplayReport {
  schema: "consentreplay.report/1";
  runId: string;
  oldVersion: string;
  newVersion: string;
  oldSha256: string;
  newSha256: string;
  browserVersion: string;
  consentBefore: "OPTED_OUT" | "OPTED_IN" | "UNKNOWN";
  consentAfter: "OPTED_OUT" | "OPTED_IN" | "UNKNOWN";
  updateEventObserved: boolean;
  networkIsolationVerified: boolean;
  findings: string[];
  networkEvents: NetworkEvent[];
  verdict: "PASS_SCENARIO" | "OPT_OUT_RESET" | "CANARY_EGRESS" | "OUTBOUND_WHILE_OPTED_OUT" | "NO_EGRESS_OBSERVED" | "INCOMPLETE";
}
```

## 11. 可复现样本与样例输出

### 11.1 样本 A：正确保留拒绝状态

- V1：`telemetryEnabled=false`。
- V2：只在 key 不存在时初始化默认值，不覆盖用户已有 false。
- 模拟页面：含 `CRP_CANARY_A7...`。
- 预期：V2 storage 仍为 false；没有请求包含 canary；结果为 `PASS_SCENARIO`，并注明仅限本次场景。

### 11.2 样本 B：更新重置拒绝状态

- V1：用户拒绝，storage 为 false。
- V2：`onInstalled` 更新路径无条件写入 true。
- 预期：`OPT_OUT_RESET`；若随后发送含 canary 的请求，再增加 `CANARY_EGRESS`。

### 11.3 样本 C：拒绝状态未变，但外发未受控

- V2 storage 仍为 false。
- 代码路径仍在拒绝状态下发送含 canary 的请求。
- 预期：`CANARY_EGRESS`，即使 storage 看起来正确，也不能判通过。

### 11.4 样本 D：没有观察到外发

- V2 storage 为 false。
- 模拟页面未触发扩展逻辑，或外部依赖被阻断。
- 预期：`INCOMPLETE` 或 `NO_EGRESS_OBSERVED`，不得声称绝对安全。

## 12. 验证指标与验收门槛

所有数字是待施工门槛，不是已运行成绩。

| 指标 | MVP 目标 | 测法 |
|---|---|---|
| S0 真实 update | 同一 persistent profile 连续 3 次观察到 `reason="update"` 和正确 `previousVersion` | 本地 update feed、真实 onInstalled 事件 |
| 网络隔离 | 真实外网发送 0 | OS/VM egress deny 证据、代理日志/防火墙计数器 |
| Canary 正向控制 | raw、URL、Base64 三种编码全部捕获 | 本地 sink golden |
| 合成 fixture 分类 | 8/8 与 frozen expected 和独立 oracle 一致 | 自动化 golden test |
| opt-out 重置检测 | 所有支持范围内的重置模式均检出 | 默认值覆盖、key 丢失、更新迁移 |
| 报告证据完整率 | 100% | SHA、版本、浏览器、状态、事件、请求摘要 |
| 单次 fixture 回放时间 | 目标 P95 ≤ 60 秒 | 在 T001 实测 VM 上测量 |
| E2E | 至少 10 次完整流程自动通过 | Playwright |
| 清理 | 临时 profile 清理成功率 100% | 文件系统检查和清理日志 |
| 用户可理解性 | 最多 2 人；Day 1 访谈与 Day 7 走查同一批人 | 任务完成记录，不做统计推断 |

### 12.1 S0 独立阻断门槛

S0 必须排在所有正式业务实现之前，并单独作为第一阶段。它必须证明：
1. 同一 Chromium persistent profile 成功加载 V1。
2. 在 V1 service worker 上下文写入并读回 opt-out 状态。
3. 通过本地 update flow 安装 V2。
4. V2 真实观察到 `chrome.runtime.onInstalled` 的 `reason === "update"`，且 `previousVersion === V1.version`。
5. 不能用 reload、文件替换、mock event 或普通页面请求替代真实更新。
6. OS/VM 级网络隔离证明外部请求没有离开测试环境。
7. 本地 sink 捕获合成 canary 的请求证据。
8. 完整流程重复 3 次成功。

任一关键项失败，项目暂停；不得开始 T002 之后的正式功能施工。

### 12.2 结果分类

- `PASS_SCENARIO`：真实更新、OPTED_OUT 前后保持、网络隔离、触发动作和 canary 正向控制均通过，未观察到未授权外发；只对本次场景成立。
- `OPT_OUT_RESET`：更新后拒绝状态改变或丢失。
- `CANARY_EGRESS`：合成 canary 出现在可观察外发请求中；证明外发尝试被本地截获，不证明远端成功收到。
- `OUTBOUND_WHILE_OPTED_OUT`：拒绝状态下出现外部请求，但内容不含可见 canary 或 HTTPS payload 不可见。
- `NO_EGRESS_OBSERVED`：没有观察到外发请求；不是安全证明。
- `INCOMPLETE`：更新、consent、网络隔离、触发或正向控制证据缺失。

## 13. 隐私、许可证与安全风险

- 所有测试数据为合成内容；不得把真实聊天记录、账号 token、cookie 或企业机密导入测试。真人用户研究参与者总数最多 2 人，Day 1 和 Day 7 使用同一批人。
- 默认不遥测、不联网、不写 localStorage、不上传报告。
- 原始包只在本机临时目录中处理；运行结束后清理临时 profile。
- 仅支持用户拥有或获授权审核的扩展包。
- 不将扩展代码提交给外部模型或云扫描服务。
- 第三方依赖优先 MIT、Apache-2.0、BSD；许可证列表写入 `THIRD_PARTY_NOTICES.md`。
- 对外部扩展代码的执行存在风险，因此必须在专用 VM/非特权环境运行，不使用真实浏览器 profile。
- 本产品不是恶意软件沙箱；native messaging、远程脚本、WASM、复杂混淆、加密外传均可能导致 `INCOMPLETE`。

## 14. 最终产物

1. `consentreplay` 本地应用源码。
2. React UI 与本地 Node orchestrator。
3. Chromium/Playwright 回放 runner。
4. 本地模拟 AI 对话页和 egress sink。
5. Consent probe/test adapter。
6. 8 对合成 MV3 扩展 V1/V2 fixture。
7. 单元、集成、端到端和离线测试。
8. `README.md`、`THIRD_PARTY_NOTICES.md`、依赖锁文件。
9. `REVIEW_INDEX.md`、`REVIEW_PACK_XX.md`、测试日志、截图/录屏。
10. 源码 ZIP、SHA-256 清单、Git commit。

## 15. 参考网址

- Microsoft Defender 2026 AI extension incident: https://www.microsoft.com/en-us/security/blog/2026/03/05/malicious-ai-assistant-extensions-harvest-llm-chat-histories/
- ExtScope: https://github.com/deeneshchowdhary/extscope
- GoogleChromeLabs Extension Update Testing Tool: https://github.com/GoogleChromeLabs/extension-update-testing-tool
- Chrome `runtime.onInstalled`: https://developer.chrome.com/docs/extensions/reference/api/runtime#event-onInstalled
- Chrome Storage API: https://developer.chrome.com/docs/extensions/reference/api/storage
- Chrome permissions: https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions
- Playwright Chrome extensions: https://playwright.dev/docs/chrome-extensions
- Stack Overflow 2026 Developer Survey: https://survey.stackoverflow.co/2026/
- Microsoft Work Trend Index: https://www.microsoft.com/en-us/worklab/work-trend-index

**规格状态说明：** 本项目书是待实现产品契约。任何算法、功能、性能和验收指标在 Muse/施工 Agent 提交真实日志前均为 `NOT_VERIFIED`。


## 16. 诚实限制与未验证事项（v1.0.0 强制声明）

1. **新颖性 3/5。** ExtensionShield、Arcanum、CodeX 和 GoogleChromeLabs Extension Update Testing Tool 均为强先例。若 ExtensionShield 已能以相同操作成本完成完整回归流程，必须停止独立开发。
2. **RICE 5.82 是研究假设。** 计算基准为 Reach=4（假设 12 人目标参考池中 4 人遇到痛点）、Impact=2、Confidence=40%、Effort=0.55 人月（88 小时，含缓冲），即 `4 × 2 × 0.40 ÷ 0.55 = 5.82`。12 人仅为 RICE 估算参考口径，不是实际招募计划。
3. **痛点频率未实测。** 每月 1–4 次、每次 30–60 分钟均为研究假设，不是访谈结果。
4. **用户价值未实测。** 没有真实节省时间、留存、付费意愿或规模化用户数据。
5. **真人参与上限为 2 人。** Day 1 最多访谈 2 人；Day 7 使用同一批人走查；累计去重人数不超过 2。其余验证全部使用合成数据和自动化。
6. **Windows 未测试。** 当前状态为 `WINDOWS_NOT_TESTED`；T001 必须记录实际 VM OS，未取得 Windows 真实运行日志前不得声称 Windows 支持。
7. **S0 尚未通过。** 当前没有真实 update event、网络隔离、canary 捕获或三次重复运行证据。
8. **Consent probe 只验证 storage 状态迁移。** 通过 service worker 上下文写入/读取一个 key 来模拟用户已拒绝的状态；不验证设置页文案、按钮或用户是否真的点击拒绝。
9. **HTTPS payload 不可见。** 不解密 TLS；HTTPS 只能记录 CONNECT 目标和连接尝试，payload 记为 `encrypted_unknown`，不得判定“没有 canary”。
10. **外发证据的含义。** 本地 sink 证明扩展发起了请求并被本地截获，不证明远端服务器成功收到数据。
11. **本产品不是完整恶意软件沙箱。** 不可信扩展必须在专用 VM、非管理员环境运行。
12. **性能尚未测量。** P95 ≤ 60 秒是验收目标，不是当前跑分。
13. **跨平台兼容性未验证。** 除有真实运行日志的平台外，均标记 NOT_TESTED。
