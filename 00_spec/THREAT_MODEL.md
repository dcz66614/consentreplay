# P015 同意回归台 ConsentReplay｜威胁模型

**版本：** 1.0.0（T002 冻结，2026-11-07）
**PROJECT_ID：** P015
**配套：** `PROJECT_BOOK.md` v1.0.0、`IMPLEMENTATION_PLAN.md` v1.0.0、`RESULT_CLASSIFICATION.md`、`ADR/ADR-001-mvp-scope.md`
**输入证据：** T001 S0 报告（`07_evidence/s0/S0_REPORT.md`，Muse 独立验收 `MUSE_VERIFY.md`：3/3 runs PASS，verify 41/41）

> 本文件冻结 MVP 的威胁模型：保护什么、信任边界在哪里、攻击者（被测扩展本身）能做什么、以及每种威胁由哪条不变量或哪条契约规则覆盖。凡是本文件声明“不在 MVP 防御范围”的能力，在报告中必须如实标为限制，不得事后声称已覆盖。

---

## 1. 保护对象与非目标

### 1.1 保护对象（按优先级）

| # | 资产 | 说明 |
|---|---|---|
| A1 | 用户的拒绝选择（OPTED_OUT） | 一次明确拒绝后，扩展更新不得静默改写。这是本产品唯一的核心主张（PROJECT_BOOK §2.1 窄回归合同）。 |
| A2 | 合成对话内容（canary） | 注入模拟 AI 页面的唯一随机字符串，是真实聊天内容的**替身**。canary 外发即证明“扩展会把页面内容发出去”。 |
| A3 | 回放证据链的完整性 | 版本 SHA、更新事件、consent 快照、网络事件、时间线。证据缺失时结论必须降级为 INCOMPLETE，绝不允许用残缺证据拼一个 PASS。 |
| A4 | 用户的真实资产（必须零接触） | 真实浏览器 profile、cookies、账号 token、真实聊天记录、企业机密。测试全程不得读取、导入或上传其中任何一项；一旦接触即 P0 事故（见 T-08）。 |

### 1.2 明确不保护 / 不声称

- 不保证扩展在所有用户场景中绝对安全（PROJECT_BOOK §2.2）。
- 不识别所有加密、混淆、远程代码或非 HTTP 外传；此类能力缺口一律记为 INCOMPLETE 或限制，不记为“无泄漏”。
- 本地 sink 捕获请求只证明“扩展发起了请求并被本地截获”，不证明远端服务器成功收到数据。
- “没有观察到 canary”只说明本次场景未捕获到该 canary，不等于扩展绝不会外发（不变量 I5）。

---

## 2. 信任边界与攻击者模型

### 2.1 信任边界图

```text
┌─────────────────────────────────────────────────────────────────┐
│ 宿主 VM（专用、非特权、隔离命名空间）                             │
│                                                                 │
│  ┌──────────────────────┐   127.0.0.1 only   ┌───────────────┐ │
│  │ Harness（可信）       │ ◄────────────────► │ 本地服务      │ │
│  │ runner / observer /  │   update feed :8901 │ update feed / │ │
│  │ sink / evaluator     │   sink proxy  :8902 │ sink / mock页 │ │
│  └──────────┬───────────┘                     └───────┬───────┘ │
│             │ CDP / SW 上下文（观察，不修改原包）      │         │
│             ▼                                        ▼         │
│  ┌───────────────────────────────────────────────────────────┐ │
│  │ 临时 Chromium profile（一次性，用后清理）                   │ │
│  │  ┌─────────────────┐      ┌──────────────────────────┐    │ │
│  │  │ 被测扩展 V1 → V2 │      │ 本地模拟 AI 页 + canary  │    │ │
│  │  │ （不可信代码）   │      │ （合成数据，无真实内容）  │    │ │
│  │  └─────────────────┘      └──────────────────────────┘    │ │
│  └───────────────────────────────────────────────────────────┘ │
│                                                                 │
│  ✕ 真实外网：loopback-only 命名空间，ENETUNREACH（S0 已证）      │
│  ✕ 真实浏览器 profile / cookies / 账号：永不挂载、永不读取       │
└─────────────────────────────────────────────────────────────────┘
```

### 2.2 攻击者模型

- **主角：被测扩展本身。** 假设它可能有意或无意地做以下事：更新时重置 opt-out、把页面内容发往外部、在 HTTPS 中加密外发、用编码/混淆隐藏 canary、用非 HTTP 通道外传、在更新时换扩展 ID 或改 manifest 以逃避比对。
- **非攻击者：** Harness 自身代码、本地服务、Playwright/Chromium（视为可信基础设施，但版本必须锁定并记录；依赖投毒风险见 T-12）。
- **能力上限：** 攻击者只在临时 profile 内的 Chromium 沙箱中运行；没有宿主 shell、没有真实 profile、没有真实网络（loopback-only 命名空间内唯一出口是本地 sink，且 sink 永不向上游转发——S0 已证 proxy upstream attempts = 0）。

---

## 3. 威胁清单（T-01…T-12）

| ID | 威胁 | 攻击方式举例 | 覆盖规则 / 缓解 | 残余风险 |
|---|---|---|---|---|
| T-01 | 更新重置 opt-out | V2 的 `onInstalled` 处理无条件写 `telemetryEnabled=true`；或 key 丢失后以默认值 true 重建 | 不变量 I1；`consentBefore=OPTED_OUT ∧ consentAfter=OPTED_IN → OPT_OUT_RESET`（RESULT_CLASSIFICATION.md §4 规则 3） | 无——三态读取下重置必被检出 |
| T-02 | 对话内容静默外发 | 扩展把模拟页面文本（含 canary）发往 `telemetry.example.test` 等外部主机 | 不变量 I2；sink 捕获 raw/URL/Base64/JSON 转义四种编码；`containsCanary=true → CANARY_EGRESS`（§4 规则 2） | 编码/混淆见 T-07 |
| T-03 | 绕过 sink 的真实外发 | 直连 socket、DNS 隧道、DoH、WebRTC、换端口直连 | 不变量 I3；loopback-only 命名空间（外部直连 ENETUNREACH，S0 已证）；DoH 禁用；sink 是唯一出口；**任何非本地主机、未被 sink 截获的请求即 P0 `REAL_EGRESS_OBSERVED`，立即 STOP，结果 INCOMPLETE**（RESULT_CLASSIFICATION.md §6） | 非 HTTP 通道（见 T-07）无法被 sink 看见，只能标 INCOMPLETE，不能证无 |
| T-04 | 加密外发不可见 | HTTPS POST 加密载荷，sink 只看到 CONNECT | 载荷记 `encrypted_unknown`，`containsCanary='unknown'`；**unknown 永不等于 false**；有加密外发而无可见 canary → `OUTBOUND_WHILE_OPTED_OUT`（需人工审查），永不判 PASS（§4 规则 4） | 无法判断加密内容是否含 canary——这是结构性盲区，必须在报告 limitations 中写明 |
| T-05 | 观察器污染被测行为 | 观察器代码改写扩展包、注入脚本改变扩展逻辑、或把测试桥写进原始包 | 原包 SHA 在导入时记录（`v1OriginalSha256` / `v2OriginalSha256`），实际安装包 SHA 另行记录（`v1InstrumentedSha256` / `v2InstrumentedSha256`）；两者不一致必须在 findings 说明；T005 的 observer **不得修改原包**（S0 口径“同一源码一次打包”在 T005 须重新界定——见 S0 报告 §4.5）；updateEvent 的 `observerInstrumented=false` 时该事件不得作为更新证据 | instrumented 包与原包的差异本身需被审查（T012） |
| T-06 | 伪造更新事件 | `chrome.runtime.reload()`、手工文件替换、mock `onInstalled`、全新安装冒充更新 | 只有 Chrome 真实触发的 `onInstalled` 才算数，且须同时满足：`reason==='update'`、`previousVersion` 精确等于 V1.version、`currentVersion` 等于 V2.version、`observerInstrumented=true`；`reason='install'` / `'chrome_update'` / mock 事件一律无效 → INCOMPLETE（§4 规则 1）。S0 已证明真实路径：Chrome updater 下载/解包 + 同一 profile 重启后激活 | 无——但 T005 必须把“重启同一 profile 后观察”写进更新流程契约（S0 报告 §4.1：运行期间不激活 staged 更新是 Chrome 标准行为） |
| T-07 | canary 检测逃逸 | 分片/压缩/自定义编码/非 HTTP 通道（WebSocket、WebRTC、DNS）传输 canary | 检测覆盖 raw / URL / Base64 / JSON 转义；其余编码不在 MVP 检测范围，**不得声称已覆盖**；非 HTTP 通道无法被 sink 捕获时标 INCOMPLETE（触发/正向控制证据缺失）或 limitations；正向控制（已知 canary 请求必被捕获）失败 → INCOMPLETE | 结构性盲区；T009 不得把“未检出”写成“无泄漏” |
| T-08 | 真实用户数据误入测试 | 误用真实 profile、导入真实聊天记录/cookies/token、或把合成 canary 与真实内容混淆 | **P0 禁止项**：只允许合成 canary + 本地模拟页；mockPagePath 必须是本地地址（schema 以正则强制）；runner 加载前校验；测试桥只写临时副本；报告不得含真实对话内容。违反即 STOP 并按 P0 处理（IMPLEMENTATION_PLAN §10） | 流程性风险，靠契约 + 审查（T012）兜底，无技术手段能完全防止人工误操作 |
| T-09 | 状态混淆：UNKNOWN 当成拒绝 | consent 读不到时默认 OPTED_OUT，导致“看起来保留了拒绝” | 契约硬性规则：UNKNOWN 是终态（见 consent-probe schema $comment）；`consentBefore≠OPTED_OUT` 或 `consentAfter=UNKNOWN` → INCOMPLETE（§4 规则 1）；schema 层面：`result=PASS_SCENARIO` 时前后 consent 必须均为 OPTED_OUT（replay-report schema allOf） | 无——规则已在 schema 与分类表双重落地 |
| T-10 | 证据链断裂 / 报告伪造 | 证据缺失却输出 PASS；事后补证据；SHA 与实物不符 | 证据完整性是不变量 I4；任一关键证据缺失（更新事件 / consent / 隔离 / 触发 / 正向控制）→ INCOMPLETE（§4 规则 1）；报告须含全部 SHA 与版本，T014 复核哈希；`INCOMPLETE` 的 findings 不得为空（schema allOf） | 报告本身的真实性依赖 T012 审查与 T014 哈希复核 |
| T-11 | 恶意扩展逃逸临时 profile | native messaging、文件 URL 访问、读宿主文件、装系统服务 | 安全边界（PROJECT_BOOK §8.1）：禁用 native messaging / 文件 URL / 系统级安装；只用一次性临时 profile；非特权 VM；不挂载真实 profile。逃逸尝试本身无法被本产品检测——因此**测试必须在专用隔离 VM**（S0：loopback-only netns）中进行 | 残余风险：本产品不是完整 OS 沙箱（§16 声明）；高度可疑扩展应在更强的沙箱中复测 |
| T-12 | 工具自身供应链 | 依赖投毒、Playwright/Chromium 版本漂移、构建时联网拉取代码 | 依赖以 package-lock.json 锁定；许可证记入 THIRD_PARTY_NOTICES.md；运行期不下载模型、不连云端 API；Playwright browser revision 必须记录；构建产物 SHA 在 T014 复核 | 版本漂移风险由锁文件 + T014 复核控制 |

---

## 4. 攻击面清单（冻结）

| 面 | 元素 | 暴露面 | 约束 |
|---|---|---|---|
| 输入 | V1/V2 扩展包（目录 / ZIP） | ZIP 解压（zip-slip、路径穿越、超限文件、损坏包） | T004：拒绝穿越/超限/损坏；原包 SHA 在任何修改前记录 |
| 输入 | manifest（MV3） | 伪造版本、伪造 ID、不稳定 ID | FR02/FR03：只接受 MV3；ID 不稳定标 `UPDATE_ID_UNSTABLE` |
| 输入 | consent probe（1 个 key） | key 猜测、值类型混淆 | 只读一个 key；值严格相等比较；UNKNOWN 不猜测 |
| 输入 | mock page + trigger selector | selector 注入、外部 URL | mockPagePath 只允许本地地址（schema 正则）；trigger 失败 → INCOMPLETE |
| 网络 | 本地 update feed :8901、sink proxy :8902、mock server | 只监听 127.0.0.1；sink 永不向上游转发 | 服务绑定 127.0.0.1（S0 已证）；外部直连 ENETUNREACH |
| 网络 | 扩展外发请求 | 全部路由到 sink；HTTPS 只记 CONNECT | 见 T-03 / T-04 |
| 存储 | 临时 profile（一次性） | 用后清理；不碰真实 profile | FR04/FR12：独立临时目录，默认删除 |
| 输出 | JSON / Markdown 报告 | 报告含 SHA、时间线、请求摘要（不含真实对话） | 只含合成 canary 与请求摘要；不上传、不遥测 |

---

## 5. 网络安全边界（冻结，S0 已证）

1. **loopback-only 网络命名空间**是隔离的主手段（S0：`unshare -rn`，命名空间内除 `lo` 外无网卡；外部 IPv4/HTTPS 直连全部 `ENETUNREACH`；回环对照 `ok http=200`）。
2. **sink proxy 是唯一出口**，且代码中不存在任何上游连接逻辑（S0：72 个请求全部本地应答，上游转发 0 次）。Playwright route 拦截只是补充，**不能单独作为隔离证据**。
3. **DoH 禁用**，并记录浏览器网络隔离参数（PROJECT_BOOK §8.1）。
4. **隔离验证是每 run 的必填证据**（`networkIsolationVerified`）：未验证 → INCOMPLETE。T007 须把 S0 的证明方式产品化（`verify:network-isolation`），不得降级为“只看代理日志”。
5. T005 的 runner 必须修复 MUSE_VERIFY.md 记录的两项 harness 缺陷：**每次运行前清理 profile 目录**（否则二次调用 0/3 FAIL），以及 **teardown 的 socket 错误处理**（偶发 ECONNRESET 不得杀死整轮运行）；并把“二次调用仍 3/3 PASS”写进验收。另：run/verify 脚本在 verdict FAIL 时仍 exit 0，T005 须让退出码真实反映判决。

---

## 6. S0 已证 / 未证对照（T002 冻结时点）

| 项 | S0 状态 | 依据 |
|---|---|---|
| 真实 update（reason=update + previousVersion） | ✅ 已证（3/3，Muse 独立重跑确认） | S0 报告 §2–§3；MUSE_VERIFY.md |
| 同一 profile 中 OPTED_OUT 保留 | ✅ 已证（3/3，读回 false） | 同上 |
| loopback-only 隔离，真实外网发送 0 | ✅ 已证 | S0 报告 §4.3 |
| canary 正向控制（raw/URL/Base64 捕获） | ✅ 已证（每 run 3/3） | S0 报告 §3 |
| 直接启动 Chrome + connectOverCDP 路线 | ✅ 已证（Playwright 默认启动不可用） | S0 报告 §4.2；T005 必须复用 |
| 更新激活需重启同一 profile | ✅ 已证（Chrome 标准行为） | S0 报告 §4.1；T005 必须写进契约 |
| 8 类 fixture 分辨能力 | ❌ 未证（属 T003） | S0 报告 §7.2 |
| HTTPS payload 可见性 | ❌ 结构性不可见（encrypted_unknown） | S0 报告 §7.3 |
| Windows | ❌ WINDOWS_NOT_TESTED | S0 报告 §7.1 |
| 8/8 golden 与独立 oracle | ❌ 未建（属 T003/T009） | — |
| 用户价值 | ❌ 未实测（≤2 人访谈，Day 1 / Day 7） | PROJECT_BOOK §16 |

---

## 7. 诚实限制（与 PROJECT_BOOK §16 一致，T002 不新增声称）

- 新颖性 3/5；ExtensionShield、Arcanum、CodeX、GoogleChromeLabs 更新测试工具均为强先例；若 ExtensionShield 已能以相同操作成本完成完整流程，停止独立开发。
- RICE 5.82 是研究假设；痛点频率、用户价值均未实测。
- Windows 未测试；性能 P95 ≤ 60 秒未测量；除有真实运行日志的平台外一律 NOT_TESTED。
- 本产品不是完整 OS 恶意软件沙箱；只在专用隔离 VM 中测试。

---

## 附：契约决议（T002，§4 vs §10 字段名）

IMPLEMENTATION_PLAN §4（“接口契约（全任务共用）”）与 PROJECT_BOOK §10 对同一接口用了两套字段名。T002 冻结 **§4 的命名为唯一口径**，§10 的命名自本版本起作废：

| 接口 | 冻结（§4） | 作废（§10） | 决议理由 |
|---|---|---|---|
| ReplayScenario | `runId` / `v1PackageId` / `v2PackageId` / `mockPagePath` | `scenarioId` / `oldPackageId` / `newPackageId` / `mockHost` | §4 是共享契约；`runId` 与报告同名可直接关联；`mockPagePath` 比 `mockHost` 更精确 |
| NetworkEvent | `host`、三态 `containsCanary`、含 `payloadVisibility` | `urlHost`、布尔 `containsCanary`、无 `payloadVisibility` | 三态 + 可见性是 HTTPS 盲区的唯一诚实表达（T-04） |
| ReplayReport | `result`、`updateEvent`（对象或 null）、四份 SHA 字段 | `verdict`、`updateEventObserved`（布尔）、两份 SHA 字段 | `null` 本身就是证据缺失信号；原包与 instrumented 包必须分开记录（T-05） |

以上决议已同步写入四份 schema 的 `$comment` / 描述字段；旧命名不得在新代码中使用。
