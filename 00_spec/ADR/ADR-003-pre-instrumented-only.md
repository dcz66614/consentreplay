# ADR-003：产品只测试预插桩包（不实现自动插桩）

**状态：** 已接受（T013，2026-11-07）
**PROJECT_ID：** P015
**相关：** T012 REVIEW_REPORT_R1（F-14）、`THREAT_MODEL.md` T-05/T-06、`RESULT_CLASSIFICATION.md` §2（E1）、
`03_runner/src/observer/README.md`（观察器通道的真实机制）、`04_fixtures/FIXTURE_MATRIX.md`
（“fixtures 未被 observer 插桩……事件通过 fixture 自身 SW 的事件日志观测”）

---

## 背景

T012 F-14 指出三个事实：

1. **能力缺口：** 更新事件依赖被测扩展内的 observer 代码（fixture SW 含 `postEvent` 向
   `http://127.0.0.1:8901/event` POST onInstalled 事件、`chrome.storage.local` 写 `consentReplayLastEvent` 镜像、
   `onMessage` 处理 readConsent/writeConsent/requestUpdateCheck/canary）。没有任何代码实现插桩：
   CRX 输入字节拷贝、目录输入 Chrome 打包，均不注入代码。真实未插桩扩展在 runner 步骤 4（等 V1 install 事件）
   即超时 INCOMPLETE——产品无法测试真实未插桩扩展。
2. **语义不实：** replay-report schema 的 `observerInstrumented` 描述称
   “事件由 Harness 的观察器在扩展 service worker 上下文直接读取”，实际是扩展代码自报
   （POST /event，无来源、无认证、无形状校验）。`/event` 端点接受任意 JSON POST。
3. **取舍未说明：** 不插桩是刻意取舍（THREAT_MODEL T-05 禁止修改原包；FIXTURE_MATRIX 明确写 fixtures 未被插桩），
   但该取舍的后果未在任何用户可见处说明（UI、README、报告 limitations 均无）。

## 决定

### D-1：只支持预插桩包，不实现自动插桩

产品测试**预插桩包**：被测扩展须内含 ConsentReplay 观察器代码（其 SW 在 onInstalled 触发时向本地 `/event`
端点上报事件，并把最近一次事件镜像到 `chrome.storage.local`；完整契约见 `03_runner/src/observer/README.md`）。
未插桩扩展无法产生真实更新事件，运行以 INCOMPLETE 结束（步骤 4 超时）——这是产品边界，不是 bug。

**不实现自动插桩的理由（T-05）：**

- THREAT_MODEL T-05 将“观察器代码改写扩展包、注入脚本改变扩展逻辑”列为威胁“观察器污染被测行为”，
  并规定“观察器**不得修改原包**”。自动插桩（物化时向 SW 注入 observer 代码）正是该威胁描述的行为：
  注入代码在扩展的 SW 上下文中运行，带扩展的权限，发额外的网络请求、写额外的 storage——改变了被测行为。
  IMPLEMENTATION_PLAN §10 将“观察器改变被测行为”列为 P0。
- 注入还需解析并改写任意 MV3 扩展的 SW（结构未知、可能混淆、可能已有同名符号），是独立的研究课题，
  不是一次修复能安全完成的。注入失败会静默改变测试对象，比不测更坏。
- 原包与 instrumented 包的 SHA 分离记录（T-05）是为了**审计**差异，不是为了**授权** harness 制造差异。
  目录输入的 instrumented SHA 与原包不同，是因为 Chrome 打包（同一源码一次打包），不是因为 harness 改了代码。

### D-2：修正 `observerInstrumented` 的 schema 描述为真实机制

replay-report schema（`updateEventEvidence.observerInstrumented` 与 `$defs` 描述）改为：

> `observerInstrumented=true` 表示该更新事件通过观察器通道到达：扩展内嵌的观察器代码在 onInstalled 触发时
> 向本地 `/event` 端点上报，并与 storage 镜像及磁盘上的已暂存 V2 包交叉核对；
> `false` 表示事件来自不可靠来源（如日志转述），此时该事件不得作为 updateValid 的依据。

验证规则不变（E1 仍要求 `observerInstrumented === true`）。只改描述文字，不改任何校验语义。
evaluator 的 E1 detail 文案同步修正（“not read by the observer directly” → “did not arrive through the observer channel”）。

### D-3：用户可见处明示预插桩要求

- **报告：** evaluator 给每份报告加一条 standing limitation：
  “This product tests pre-instrumented packages only: the extension under test must contain the ConsentReplay
  observer code (its service worker posts onInstalled events to the local /event endpoint and mirrors the last
  event to chrome.storage.local); an uninstrumented extension cannot produce a real update event and the run
  ends INCOMPLETE. The observer code is part of the tested package, not injected by the harness.”
- **UI：** App.tsx footer 的诚实声明与 PackageWizard 的包说明中增加同一要求（中文）。
- **文档：** `03_runner/src/observer/README.md` 加 Scope 一节，指向本 ADR。

### D-4：伪造边界（已有缓解，保留）

恶意扩展可 POST 伪造 update 事件（/event 无认证）。已有缓解不变：
runner 在等事件前要求 V2 在磁盘 staged（步骤 7 先等 staged V2 目录），事件后复核 V2 在磁盘存在；
单靠伪造事件无法产生误判 PASS；F08 分支的反伪造检查（无更新时出现 stray update 事件 → INCOMPLETE）保留。
伪造仅在“V2 真 staged 但真实事件未触发”的窗口内改变流程，且 verdict 仍度量真实 V2 的行为。
给 /event 加认证不在 MVP 范围（本地 loopback-only 环境；端点只接受本机连接）。

## 影响

- 未插桩扩展的运行结果不变（INCOMPLETE），但现在是**有文档的、用户可见的产品边界**，而非未说明的取舍。
- 报告、UI、README 均明示该要求；`observerInstrumented` 的字面含义与实际机制一致。
- 插桩方案（自动注入 observer 代码）如未来需要，须另立 ADR，并解决 T-05 的冲突与注入的正确性证明；
  本 ADR 不预设其设计。

## 替代方案（已考虑，未采纳）

- **(i) 实现插桩（T012 原文的另一分支）：** 物化时注入 observer 代码，instrumented SHA 与原包 SHA 分离记录。
  未采纳：违反 T-05 与 §10 P0（见 D-1 理由）；注入任意 MV3 SW 的正确性无法在一次修复中证明。
- **只改 schema 描述，不加报告/UI 说明：** 未采纳：F-14 的核心是“取舍的后果未在任何用户可见处说明”；
  只改 schema 描述仍把取舍藏在技术文档里，用户看不到。
