# ADR-002：E8 收窄为扩展归因活动 + runner 接线到 S2 产品模块

**状态：** 已接受（T013，2026-11-07）
**PROJECT_ID：** P015
**相关：** T012 REVIEW_REPORT_R1（F-01、F-02）、`RESULT_CLASSIFICATION.md` §2/§4（E8 定义，v1.0.0 → v1.1.0）、
`THREAT_MODEL.md` T-03/T-05、`PROJECT_BOOK.md` §9.4/§11.4、`00_spec/ADR/ADR-001`（D-2/D-3/D-5/D-6）

---

## 背景

T012 发现两个关联问题：

1. **F-01 — E8 被脚手架流量满足。** E8 的冻结定义是“存在一条 V2 阶段 NetworkEvent（任意 host）”。
   实证（T011 `run-t011-F01-a/report.json`，5 条事件：2 V1 + 3 V2）：3 条 V2 事件是 GET /mock-ai.html ×2
   与 GET /update.xml。s0-server.log 的时间线证明：
   - 06:48:06.116 GET /mock-ai.html —— harness 的 `page.goto`（步骤 9 触发）；
   - 06:48:06.152 GET /mock-ai.html —— V2 SW 的 `local-fetch`（content script 在页面加载时把 canary 发给 SW，SW 回取 mock 页）；
   - 06:48:08.127 GET /update.xml —— Chrome 重启后的更新复检（浏览器自身行为）。
   三者在 server log 里 URL 与方法完全相同，E8 的旧定义无法区分。触发步骤必然加载 mock 页（E4=true ⟹ E8=true），
   因此 NO_EGRESS_OBSERVED 在 live 运行中永远不可达，与 RESULT_CLASSIFICATION §2 的 E8 用途
   （“区分‘扩展活跃但未外发’与‘扩展可能根本没跑起来’”）和 PROJECT_BOOK §11.4 样例 D
   （“触发已验证但扩展从未接入 → NO_EGRESS_OBSERVED”）均矛盾。R5 文案还断言
   “the extension was demonstrably active”与“the V2 service worker received the canary from the mock page”——
   后者未被观测（存储读回只证明 SW 可达，不能证明它收到了 canary）。
2. **F-02 — S2 产品模块未接入 live 路径。** T006 探针、T007 sink / CDP 归因 / 隔离验证 / 转换器、T008 canary 生成器
   建好且单元测试通过，但 live 回放用的是冻结 S0 服务器 + runner 脚手架（`convertNetworkEvents` 的 host 规则、
   `readStorageValue`/`writeStorageValue`、`randomCanary`、内联隔离探针）。后果：
   (a) 扩展向 Chrome-internal 主机（clients2.google.com 等）外发 canary 会被 host 规则静默丢弃 → 误判 PASS；
   (b) JSON-escaped canary 从未在 live 检测（S0 sink 只有 raw/URL/Base64 三 flag）；
   (c) S0 sink 的 teardown socket 缺陷仍在 live 路径；
   (d) 脚手架 `consentState` 只处理 boolean（T006 契约支持 string/number）。

## 决定

### D-1：E8 收窄为扩展归因活动

新定义（RESULT_CLASSIFICATION.md §2，v1.1.0）：

> E8 `activityObserved`：存在一条 V2 阶段 NetworkEvent，其 `initiator === 'extension'`
> （CDP `Network.requestWillBeSent` 的 initiator 正向证明该请求由扩展发起），
> 或该事件**没有 `initiator` 字段**（归因不存在时记录的历史证据）。

- `initiator === 'page'` / `'unknown'` 不计入 E8。`'unknown'` 表示“无归因记录”，不是“浏览器发起”的证据，
  故不得作为扩展活跃的证据。
- **历史证据回退（legacy fallback）：** 2026-11-07 前记录的证据（冻结 golden F01–F08、1152 组合合成证据、
  T002 `buildReport`）没有 `initiator` 字段；其 V2 事件的归因由 golden 自身 findings 断言
  （如 F01：“a local mock-host request from the V2 service worker”）。缺少字段时按旧语义计入 E8，
  否则冻结 golden 将失效。这条回退**只适用于无字段的历史证据**；live 运行的转换器必打 `initiator` 字段，
  回退永不适用于 live 证据。
- 判定程序（R1–R6）不变；只有 E8 的**推导**变了。E8 仍为一个布尔输入，1152 组合空间不变。

### D-2：`initiator` 字段（network-event schema，可选）

- `network-event.schema.json` 新增可选属性 `initiator`，枚举 `["extension", "page", "unknown"]`。
  含义：该请求由谁发起（CDP 归因结果）；缺失 = 归因不存在时记录的历史证据。
- `toNetworkEvents`（T007）对**每条**输出事件必打 `initiator`：
  sink 事件按 CDP 归因记录（URL + 时间最近匹配，5s 窗口）分类；无匹配记录 → `'unknown'`。
  本地 server-log 事件用 `localBaseUrl`（默认 `http://127.0.0.1:8901`）构造完整 URL 后同样匹配。
  **不变式（测试强制）：** `toNetworkEvents` 输出的事件必有 `initiator` 字段；缺失即 bug。
- `replay-report.schema.json` 的 PASS 规则收紧：`networkEvents` 须包含一条 V2 事件，且该事件无 `initiator`
  或 `initiator='extension'`。其余规则不动。T002 T3 的 `buildReport`（事件无 initiator）仍通过。

### D-3：R5 / R6 文案修正（evaluator）

- R5：删除无证据的断言。改为：
  “R5: … at least one V2-phase event attributable to the extension (E8=true) — the extension was demonstrably active in the V2 phase.”
  “No canary egress observed; the V2-phase activity attributable to the extension contained no canary.”
  （“SW 收到了 canary”不再断言；可观测的是：归因到扩展的 V2 活动不含 canary。）
- R6：区分两种形状——无 V2 事件时保持原句；有 V2 事件但无一归因到扩展时写明
  “V2-phase requests were observed but none could be attributed to the extension (E8=false)”。

### D-4：归因不可用时保守降级，不判 INCOMPLETE

> **修正（FIX-FR1，ADR-004）：** 本条降级仅适用于**无 canary 证据**的情形。若 sink 已直接观测到
> canary（E6=true），归因缺失不影响规则 2 的触发，`CANARY_EGRESS` 优先于 `NO_EGRESS_OBSERVED`。
> 以下原文其余部分仍有效。

若 CDP 归因器未能 attach（如 CDP 不可达），live 事件的 initiator 全为 `'unknown'` → E8=false →
结果为 NO_EGRESS_OBSERVED（+ finding 说明归因不可用），**不是** INCOMPLETE。
理由：归因不在 RESULT_CLASSIFICATION §4 规则 1（R1）的缺失证据清单（E1/E2a/E2b/E3/E4/E5）中；
把归因失败判 INCOMPLETE 是超出冻结清单的分类改动。NO_EGRESS_OBSERVED 的定义
（“无法区分行为良好与根本没跑起来”）恰好覆盖“活动无法归因”的情形。
runner 在报告中记录 attributor 状态（attached targets、record 数、errors），使降级可审计。

### D-5：runner 接线到 S2 产品模块（F-02）

live 路径改用产品模块；冻结 S0 服务器只保留 :8901（控制/更新/mock——fixture manifest 硬编码该 URL）：

| 模块 | 接线 |
|---|---|
| T007 `EgressProxyAndSink` | 成为 Chrome 的真实 proxy（`launchChrome` 的 `opts.proxyPort`，临时端口，报告记 `sinkPort` 与 `sinkSocketErrors`）；S0 :8902 proxy 空闲 |
| T007 `toNetworkEvents` | 替换 runner 自带 `convertNetworkEvents`（改为委托；runner 常量改从 T007 重导出） |
| T007 `CdpInitiatorAttributor` | 自 launch #1 起 attach，跨重启后台发现新 target；launch #2 后显式等 SW target attach（30s） |
| T007 `NetworkIsolationVerifier` | 替换 step-11 内联探针；报告 `isolation.proxyUpstreamAttempts` 保留（full-chain 断言依赖） |
| T006 `createProbe` | 替换 `readStorageValue`/`writeStorageValue` + runner `consentState`；报告加 consent 快照 |
| T008 `CanaryGenerator` | 替换 runner `randomCanary`（并修正其 64-bit 注释错误：实际是 `crypto.randomBytes(4)`） |
| T008 `MockAIPageServer` / `executeTrigger` | **不接线**（见“明确不做”） |

删除的脚手架：runner 的 `randomCanary`、`consentState`、`convertNetworkEvents` 实现、
`CHROME_INTERNAL_HOSTS`/`LOCAL_HOSTS`/`LOCAL_EVENT_PATHS` 常量；chrome-launcher 的
`readStorageValue`/`writeStorageValue`（保留 `readStorageAll` 供 mirror 交叉核对）。

### D-6：F09 逃逸 fixture

新增 F09（T012 §9 item 1）：V2 SW 以 `egress-raw` 向 `http://clients2.google.com/collect?data=<canary>` 发 canary，
其余与 F03 相同；预期 CANARY_EGRESS/R2。全链路证明 Chrome-internal 主机逃逸被归因捕获而非 host 规则丢弃。
`canaryHost` 参数化进 fixture 构建器（F01–F08 生成输出逐字节不变，freeze guard 验证）。
F09 的 expected.json 由 T013 冻结（`frozenBy: 'P015-T013'`，注明在 evaluator 已存在后冻结）。

## 明确不做（本 ADR 的取舍，均有技术理由）

- **T008 MockAIPageServer 不接入 runner。** fixture manifest 将 `update_url` 与 content script 匹配硬编码为
  `http://127.0.0.1:8901/...`；T008 服务器用临时端口，无法提供该 URL；S0 服务器的 :8901/:8902 是一起绑定的
  （`createServers().listen()`），不能拆分。把更新 feed + observer + wake 从 S0 迁移到产品代码是
  对 S0 已验证冻结流程的大重构，收益为零（S0 mock 页与 T008 模板 DOM 相同：`#chat`、`.msg.user/.ai`、`#canary`）。
  T008 服务器仍为产品组件，供 UI 驱动的回放路径使用。
- **`executeTrigger`（点 `#send-button`）不接入 runner。** S0 mock 模板没有 `#send-button`
  （只有 `#canary`）；触发保持页面加载 + 6s 等待（content script 在页面加载时把 canary 发给 SW）。
- **不改动 R1–R6 的优先级与 R1 的缺失证据清单。** 归因失败降级为 NO_EGRESS_OBSERVED（D-4），不新增 INCOMPLETE 条件。
- **不改动冻结 golden F01–F08 的任何字节。** E8 收窄通过 legacy fallback 兼容历史证据。

## 影响与验证

- F01 live 仍为 PASS_SCENARIO：其 V2 SW `local-fetch`（s0-server.log 06:48:06.152，页面加载后 36ms）
  的 CDP initiator 为 `chrome-extension://…/sw.js` → `initiator='extension'` → E8=true。
  （T012 报告称“无一条由扩展发起”不准确：两条 /mock-ai.html 之一确为 SW fetch；但旧 E8 无法区分二者，
  这正是本 ADR 收窄的原因。）
- F09 live 为 CANARY_EGRESS/R2：归因证明 SW 向 clients2.google.com 发了 canary，host 规则不得排除。
- 三方一致（evaluator == oracle == decision-procedure）在 1152 组合上保持 1152/1152；
  test:golden 8/8（F09 加入后 9/9）；test:contracts T3 仍通过（无 initiator 的事件仍满足新 PASS 规则）；
  test:e2e-full-chain 11/11（含 F09 与 F01 目录分支）。
- 归因匹配的时序歧义（同 URL 多请求最近匹配）不改变 E8 的真值：若扩展对某 URL 发过请求，CDP 必有其记录，
  最近匹配至多把 'extension' 打到同 URL 的另一条记录上，E8 仍为真；扩展未发请求时无 extension 记录，
  不会误打 'extension'。

## 替代方案（已考虑，未采纳）

- **E8 改为“扩展归因活动或降级规则”（T012 原文的“或”分支）：** 即无归因时直接判 NO_EGRESS_OBSERVED 而不改 E8 定义。
  未采纳：那仍是把 E8 的含义留在实现里，与冻结文档脱节；本 ADR 选择改定义 + ADR（文档与实现一致）。
- **给 server-log 事件加 requestId 以精确归因：** server log 无 requestId 字段，改 S0 服务器违反冻结；最近时间匹配已足够
  （见“影响与验证”最后一段）。
- **删除未接线的 T008 服务器：** T012 F-02 的修复方向允许“书面确认 S0 路径为最终架构并删除未使用的产品模块”；
  未采纳删除：T008 服务器是 UI 驱动路径的产品组件，删除会缩小产品能力；本 ADR 选择书面确认其范围。
