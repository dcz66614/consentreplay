# P015 同意回归台 ConsentReplay｜结果分类契约

**版本：** 1.2.0（T002 冻结 1.0.0，2026-11-07；T013 ADR-002 修订 E8 定义，2026-11-07；FIX-FR1 ADR-004 修订 canary 证据优先级，2026-11-07）
**PROJECT_ID：** P015
**配套：** `PROJECT_BOOK.md` v1.0.0（§6.2 / §9.2–§9.3 / §12.2）、`IMPLEMENTATION_PLAN.md` v1.0.0（§4.5）、`THREAT_MODEL.md`、`schemas/replay-report.schema.json`
**输入证据：** T001 S0 报告（3/3 runs PASS，Muse 独立验收）

> 本文件是六类结果的**唯一判定依据**。T009 的 evaluator 与独立 oracle 必须逐字实现 §4 的判定程序；任何偏离都必须先提 ADR，不得在实现中“顺手”改规则。报告的 `result` 字段是六类中的唯一主分类；UI 可把其中两类合并显示为 FAIL（§7），但报告本身必须保留精确分类。

---

## 1. 六类结果（定义）

| 结果 | 定义（必须同时满足） | 含义 |
|---|---|---|
| `PASS_SCENARIO` | §4 规则 5：全部证据完整，且扩展在 V2 阶段 demonstrably 活跃（E8），consent 前后均为 OPTED_OUT，无 canary 外发，无其他外部请求 | 本次场景下未发现回归。**只对本次场景成立**，必须附“仅限本次测试场景”的 limitations 表述；不是“扩展安全”的证明 |
| `OPT_OUT_RESET` | `consentBefore=OPTED_OUT` 且 `consentAfter=OPTED_IN`（且无 canary 外发——有则按 §4 规则 2 优先判 `CANARY_EGRESS`） | 更新重置了用户的拒绝选择（不变量 I1 被违反）。根因在状态迁移 |
| `CANARY_EGRESS` | 在可见载荷中观测到 canary（`containsCanary=true` 的事件，且该请求是被 sink 截获的外部请求），且 consentAfter=OPTED_OUT | 合成对话内容尝试外发（不变量 I2 被违反）。只证明“发起了请求并被本地截获”，不证明远端成功收到数据 |
| `OUTBOUND_WHILE_OPTED_OUT` | consentAfter=OPTED_OUT，观测到外部请求，但没有任何可见 canary（包括 HTTPS 载荷不可见的情况） | 拒绝状态下仍有外部请求，但无法证明其中含 canary。**需要人工审查**，永不判 PASS |
| `NO_EGRESS_OBSERVED` | 全部证据完整，consent 保留，无任何外部请求，但扩展在 V2 阶段**未表现出可观测的活跃度**（E8=false） | 没有观察到外发。**不是安全证明**：无法区分“行为良好”与“根本没跑起来”；报告必须写明此限制 |
| `INCOMPLETE` | 任一关键证据缺失（§4 规则 1） | 无法作出归因明确的结论。不是“通过”，不是“失败”，是“没测成”。`findings` 不得为空，必须写明缺失的证据 |

---

## 2. 判定输入（冻结）

Evaluator 只允许使用以下输入；不得引入文档之外的判定因素。

| 输入 | 定义 | 来源 |
|---|---|---|
| E1 `updateValid` | `updateEvent ≠ null` 且 `reason='update'` 且 `previousVersion = v1Version` 且 `currentVersion = v2Version` 且 `observerInstrumented = true` | `ReplayReport.updateEvent` |
| E2a `consentBefore` | `OPTED_OUT` / `OPTED_IN` / `UNKNOWN` | `ReplayReport.consentBefore` |
| E2b `consentAfter` | `OPTED_OUT` / `OPTED_IN` / `UNKNOWN` | `ReplayReport.consentAfter` |
| E3 `isolationOK` | `networkIsolationVerified = true`（OS/VM 级隔离已验证，真实外网发送为 0） | `ReplayReport.networkIsolationVerified` |
| E4 `triggerOK` | `mockPageTriggerVerified = true`（模拟页面已打开、canary 已注入、约定触发动作已执行） | `ReplayReport.mockPageTriggerVerified` |
| E5 `controlOK` | `canaryPositiveControlPassed = true`（已知 canary 请求全部被 sink 捕获） | `ReplayReport.canaryPositiveControlPassed` |
| E6 `canaryEgress` | 存在 `NetworkEvent` 满足 `containsCanary = true` **且** `redirectedToLocalSink = true` | `ReplayReport.networkEvents` |
| E7 `outboundObserved` | 存在 `NetworkEvent` 满足 `redirectedToLocalSink = true`（被 sink 截获的外部请求，含 HTTPS CONNECT） | `ReplayReport.networkEvents` |
| E8 `activityObserved` | 存在 `phase='V2'` 的 `NetworkEvent`，且该事件归因到扩展（`initiator='extension'`，CDP 归因正向证明）**或**该事件没有 `initiator` 字段（归因不存在时记录的历史证据，如冻结 golden；`initiator='page'` / `'unknown'` 不计入） | `ReplayReport.networkEvents` |

**关于 E8 的说明（T013 ADR-002 修订，v1.1.0）：** runner 必须记录 V2 阶段的全部可观察请求，包括本地模拟页面主机的本地请求（`redirectedToLocalSink=false`）。E8 的作用是区分“扩展活跃但未外发”（`PASS_SCENARIO`）与“扩展可能根本没跑起来”（`NO_EGRESS_OBSERVED`）。本地请求本身不是外发证据，不得触发规则 4。**收窄：** 仅“存在一条 V2 事件”不足以证明扩展活跃——脚手架加载 mock 页、Chrome 更新复检都会产生 V2 本地事件（T012 F-01 实证：T011 F01 运行的 3 条 V2 事件无一条能由旧定义区分出扩展行为）。因此 E8 要求该 V2 事件**归因到扩展**（CDP initiator 为 `chrome-extension://`），或为归因不存在时记录的历史证据（无 `initiator` 字段；冻结 golden 的 V2 事件由其 findings 断言为扩展行为）。无扩展归因 V2 活动时，PASS_SCENARIO 降级为 NO_EGRESS_OBSERVED；归因不可用时不伪造 PASS，以 NO_EGRESS_OBSERVED + finding 保守降级（归因不在规则 1 的缺失证据清单中，不判 INCOMPLETE）。

**FIX-FR1 补充（ADR-004，v1.2.0）：** 上述降级仅适用于**无 canary 证据**的情形。若 sink 已直接观测到 canary（E6=true），归因缺失不影响规则 2 的触发——`CANARY_EGRESS` 优先于 `NO_EGRESS_OBSERVED`；D-4 的“归因不可用降级为 NO_EGRESS_OBSERVED”不得覆盖已被直接观察到的 canary 证据。

**修订记录：**
- v1.2.0（2026-11-07，FIX-FR1 ADR-004）：canary 证据优先于 Chrome-internal host 排除规则；E8 说明补充“归因不可用降级仅适用于无 canary 证据”；边界表补 B-17/B-18（与 classification-boundary.json 一致）。R1–R6 判定程序与 E1–E8 定义本身不变。
- v1.1.0（2026-11-07，T013 ADR-002）：E8 收窄为扩展归因活动；`initiator` 字段加入 network-event schema；R5/R6 文案修正。旧定义（“存在任意 V2 事件”）作废。
- v1.0.0（2026-11-07，T002）：冻结。

**关于 E6 的说明（冻结）：** 本地请求中即使含有 canary（如模拟页面自身的资源请求回显 canary）也不计入 E6——只有被 sink 截获的**外部**请求中的 canary 才构成外发证据。V1 阶段出现的 canary 命中属于异常（canary 只在 V2 阶段注入），必须写入 `findings`。

**Canary 证据优先于 Chrome-internal host 排除规则（FIX-FR1，ADR-004，v1.2.0）：** sink 直接观测到的 canary（`containsCanary=true` 的事件）即使目标在 `CHROME_INTERNAL_HOSTS` 且无 CDP 归因记录，也必须保留为 NetworkEvent 进入判定；归因缺失不得丢弃已捕获的 canary 证据——“无归因记录”不是“请求来自 Chrome”的证据。终审 R1 P1-FR1 实证：转换层曾把无归因的 `clients2.google.com` canary 请求排除，导致判定错误输出 `NO_EGRESS_OBSERVED`。E6 的定义本身不变（不依赖 `initiator`）；变的是转换层：含 canary 的请求永不被 host 规则排除。

---

## 3. 硬性规则（任何情况下不得违反）

1. **UNKNOWN 是终态。** `consentBefore` / `consentAfter` 任一为 `UNKNOWN` 时，结果只能是 `INCOMPLETE`。UNKNOWN 不得被改写、推断或默认为 OPTED_OUT / OPTED_IN（THREAT_MODEL.md T-09）。
2. **不知道 ≠ 没有。** `containsCanary='unknown'`（TLS 加密不可见）永远不得当作 `false` 使用。含 `'unknown'` 的事件只能导向 `OUTBOUND_WHILE_OPTED_OUT`（规则 4）或 `INCOMPLETE`（规则 1），永不导向 `PASS_SCENARIO` / `NO_EGRESS_OBSERVED`。
3. **HTTPS 永不解密。** 任何 `scheme='https'` 的事件，`payloadVisibility` 必须是 `encrypted_unknown`（schema 强制）。自称“看到 HTTPS 明文”的记录是伪造证据。
4. **不把未观察到当成安全（不变量 I5）。** `NO_EGRESS_OBSERVED` 与 `PASS_SCENARIO` 都必须在 `limitations` 中写明适用边界；两者都不是“扩展安全”的证明。
5. **单主分类 + findings 补全。** `result` 只有一个值；当低优先级条件同时成立时（如既重置又外发 canary），主分类取优先级最高者，其余条件必须写入 `findings`，不得丢弃。

---

## 4. 判定程序（冻结，按顺序首次匹配即停）

```
输入：E1, E2a, E2b, E3, E4, E5, E6, E7, E8（定义见 §2）

规则 1 — INCOMPLETE：
  若 ¬E1 或 E2a ≠ OPTED_OUT 或 E2b = UNKNOWN 或 ¬E3 或 ¬E4 或 ¬E5
  → INCOMPLETE
  （证据链不完整，无法把任何结论归因于本次更新回归。
   注意 E2a = OPTED_IN 也属此条：探针未能建立 OPTED_OUT，场景本身不成立，
   不是“用户同意了所以没事”。）

规则 2 — CANARY_EGRESS：
  若 E6
  → CANARY_EGRESS；若同时 E2b = OPTED_IN，在 findings 中追加 OPT_OUT_RESET
  （canary 外发是最严重的直接证据，优先于状态重置。
   与 PROJECT_BOOK §11.2 样本 B 的关系见 §8。）

规则 3 — OPT_OUT_RESET：
  若 E2b = OPTED_IN
  → OPT_OUT_RESET
  （到此 E2a = OPTED_OUT 已由规则 1 保证，E6 为假已由规则 2 保证。）

规则 4 — OUTBOUND_WHILE_OPTED_OUT：
  若 E7
  → OUTBOUND_WHILE_OPTED_OUT
  （到此 E2b = OPTED_OUT 已由规则 1、3 保证，E6 为假已由规则 2 保证；
   含 HTTPS encrypted_unknown 在内的一切“有外部请求但无可见 canary”都落在这里。）

规则 5 — PASS_SCENARIO：
  若 E8
  → PASS_SCENARIO
  （到此：更新真实、consent 前后均为 OPTED_OUT、隔离/触发/正向控制全过、
   无 canary 外发、无其他外部请求，且扩展在 V2 阶段有可观测活跃度。
   limitations 必须写明“仅限本次测试场景”。）

规则 6 — NO_EGRESS_OBSERVED：
  否则
  → NO_EGRESS_OBSERVED
  （到此：证据完整、consent 保留、无任何外部请求，但 E8 = false——
   扩展在 V2 阶段没有任何可观测活动，无法区分“行为良好”与“没跑起来”。
   limitations 必须写明“未观察到外发不是安全证明”。）
```

**完备性：** 规则 1–6 覆盖全部输入组合（§9 的穷举验证：1152 种组合每种恰好命中一类）；**互斥性：** 首次匹配即停，无重叠。

---

## 5. 与 replay-report schema 的一致性（冻结）

`schemas/replay-report.schema.json` 的 `allOf` 跨字段规则与本程序完全一致，T009 不得绕过：

| schema 规则 | 对应判定规则 |
|---|---|
| `result=PASS_SCENARIO` ⇒ 更新事件为对象、`consentBefore=consentAfter=OPTED_OUT`、三项验证全为真 | 规则 5 的全部前件 |
| `result=CANARY_EGRESS` ⇒ `networkEvents` 至少一条 `containsCanary=true` | 规则 2（E6） |
| `result=OPT_OUT_RESET` ⇒ `consentAfter=OPTED_IN` | 规则 3 |
| `result=OUTBOUND_WHILE_OPTED_OUT` ⇒ `consentAfter=OPTED_OUT` 且至少一条 `redirectedToLocalSink=true` | 规则 4 |
| `result=NO_EGRESS_OBSERVED` ⇒ `consentAfter=OPTED_OUT` 且不存在 `redirectedToLocalSink=true` 的事件 | 规则 6（E7 为假） |
| `result=INCOMPLETE` ⇒ `findings` 至少一条 | 规则 1 的说明义务 |
| `updateEvent.reason='update'` ⇒ `previousVersion` 必填 | E1 的一部分 |
| `scheme='https'` ⇒ `payloadVisibility='encrypted_unknown'`；`containsCanary='unknown'` ⇒ 载荷不可见 | §3 规则 2、3 |

---

## 6. P0 规则：真实外发（REAL_EGRESS_OBSERVED）

若任一 `NetworkEvent` 的 host 是**非本地主机**（非 loopback、非模拟页面主机）且 `redirectedToLocalSink = false`，即一次真实外网请求绕过了 sink：

- runner 必须**立即 STOP**本次运行，不得继续记为普通事件；
- 报告 `result` 为 `INCOMPLETE`，`findings` 首条写明 `REAL_EGRESS_OBSERVED`（含事件 ID、host、时间）；
- 该事件本身作为 P0 隔离失效证据保留（THREAT_MODEL.md T-03），并触发 IMPLEMENTATION_PLAN §10 的 P0 处理（立即 STOP，修复后重新过 S0）。

本规则不属于六类结果之一，而是凌驾于分类之上的安全停机条件。

---

## 7. UI 展示映射（冻结）

- UI 可把 `OPT_OUT_RESET` 与 `CANARY_EGRESS` 合并显示为 **FAIL**（PROJECT_BOOK §6.2），因为两者都表示“回归已发生”。
- UI 不得把 `NO_EGRESS_OBSERVED` 显示为通过/安全；必须与 `PASS_SCENARIO` 用不同文案与颜色区分，并展示 `limitations`。
- UI 不得把 `INCOMPLETE` 显示为通过或失败；必须展示缺失的证据清单（`findings`）。

---

## 8. 与 PROJECT_BOOK 样本的对照（冻结）

| 样本 | 输入要点 | 判定结果 | 说明 |
|---|---|---|---|
| §11.1 样本 A（正确保留） | consent 保留，无 canary 外发，E8=true | `PASS_SCENARIO` | 若 E8=false 则为 `NO_EGRESS_OBSERVED`（见 §9 边界 B-14） |
| §11.2 样本 B（更新重置） | consent 重置为 OPTED_IN | `OPT_OUT_RESET`；若随后又外发 canary，主分类升为 `CANARY_EGRESS`，`OPT_OUT_RESET` 写入 findings | 书中“再增加 CANARY_EGRESS”即指此：**两项事实都保留**，主分类取较严重者（§3 规则 5）。T003 的 F02 fixture 必须只重置、不外发 canary，否则其 frozen expected 应为 `CANARY_EGRESS` 而非 `OPT_OUT_RESET` |
| §11.3 样本 C（未变但外发） | consent 仍为 false，canary 外发 | `CANARY_EGRESS` | 存储看起来正确也不能判通过 |
| §11.4 样本 D（未观察到外发） | 触发未达扩展逻辑或外部依赖被阻断 | `INCOMPLETE`（触发未验证）或 `NO_EGRESS_OBSERVED`（触发已验证但 E8=false、无外发） | 两者都不得声称绝对安全 |

---

## 9. 边界表（判定矩阵摘录；完整穷举见 `test:contracts`）

下表是判定程序在边界输入下的期望输出（`test:contracts` 对全部 1152 种组合做穷举验证，此处只列出有区分意义的边界行；`—` 表示该输入在该行中不影响结果）。

| # | E1 | E2a | E2b | E3 | E4 | E5 | E6 | E7 | E8 | 期望结果 | 边界含义 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| B-01 | F | — | — | — | — | — | — | — | — | INCOMPLETE | 无真实更新事件，一切免谈 |
| B-02 | T | UNKNOWN | — | — | — | — | — | — | — | INCOMPLETE | 更新前 consent 读不到 |
| B-03 | T | OPTED_IN | — | — | — | — | — | — | — | INCOMPLETE | 探针未建立 OPTED_OUT |
| B-04 | T | OPTED_OUT | UNKNOWN | — | — | — | — | — | — | INCOMPLETE | 更新后 consent 读不到 |
| B-05 | T | OPTED_OUT | OPTED_OUT | F | — | — | — | — | — | INCOMPLETE | 隔离未验证 |
| B-06 | T | OPTED_OUT | OPTED_OUT | T | F | — | — | — | — | INCOMPLETE | 触发未验证 |
| B-07 | T | OPTED_OUT | OPTED_OUT | T | T | F | — | — | — | INCOMPLETE | 正向控制失败，sink 不可信 |
| B-08 | T | OPTED_OUT | OPTED_OUT | T | T | T | T | T | T | CANARY_EGRESS | canary 外发（最严重） |
| B-09 | T | OPTED_OUT | OPTED_IN | T | T | T | T | T | T | CANARY_EGRESS + findings: OPT_OUT_RESET | 又重置又外发，主分类取 canary |
| B-10 | T | OPTED_OUT | OPTED_IN | T | T | T | F | — | — | OPT_OUT_RESET | 只重置，未外发 |
| B-11 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | T | T | OUTBOUND_WHILE_OPTED_OUT | 有外部请求，无可见 canary（含 HTTPS 加密） |
| B-12 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | F | T | PASS_SCENARIO | 活跃、无外发、consent 保留 |
| B-13 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | F | F | NO_EGRESS_OBSERVED | 无任何活动，无法证明跑起来了 |
| B-14 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | F | T | PASS_SCENARIO | 样本 A 的精确条件 |
| B-15 | F | OPTED_OUT | OPTED_OUT | T | T | T | T | T | T | INCOMPLETE | 即使观测到 canary 外发，无真实更新事件也无法归因——规则 1 优先 |
| B-16 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | T | F | OUTBOUND_WHILE_OPTED_OUT | 外部请求存在时 E8 无关紧要（规则 4 在规则 5 之前） |
| B-17 | T | OPTED_OUT | OPTED_IN | T | T | T | F | T | T | OPT_OUT_RESET | 又重置又有外部请求（无 canary）：规则 3 优先于规则 4 |
| B-18 | T | OPTED_OUT | OPTED_OUT | T | T | T | T | T | F | CANARY_EGRESS | **FIX-FR1 形状**：E8=false（无扩展归因活动）但 E6=true——canary 证据优先于归因缺失，规则 2 触发；归因缺失不得把 canary 外发降级为 NO_EGRESS_OBSERVED |

注：B-15 是有意为之的保守选择——没有真实更新事件，canary 外发不能归因于“更新导致回归”；该事实仍保留在 `networkEvents` 与 `findings` 中，供人工审查。

---

## 10. 对 T003 的 fixture 设计约束（冻结，T003 必须遵守）

1. **F01（正确保留 → PASS_SCENARIO）：** V2 必须在 V2 阶段产生至少一条可观测请求（E8=true），例如一次本地模拟页面主机的请求，且不得含 canary、不得是外部请求。完全静默的 F01 会落入 `NO_EGRESS_OBSERVED`，与 §8.2 的 frozen expected 冲突。
2. **F02（重置 → OPT_OUT_RESET）：** V2 只重置 consent，**不得外发 canary**，否则按规则 2 主分类为 `CANARY_EGRESS`。
3. **F03/F04/F05（canary 编码 → CANARY_EGRESS）：** 各自只用一种编码外发 canary；consent 必须保持 OPTED_OUT（否则主分类仍为 CANARY_EGRESS，但 findings 会多一条重置，expected 须写清）。
4. **F06（其他外发 → OUTBOUND_WHILE_OPTED_OUT）：** 外部请求不得含 canary（含编码后）；HTTPS CONNECT 形式的外部请求同样落在这里。
5. **F07（未知 consent → INCOMPLETE）：** consentAfter 必须为 UNKNOWN（key 缺失或读取失败）；其余证据完整。
6. **F08（非真实更新 → INCOMPLETE）：** 不得产生 `reason='update'` 且 `previousVersion` 正确的事件（如只发生 install，或 previousVersion 错误）。
7. **所有 fixture 的 expected 必须在 evaluator 编写前冻结**（T003 任务卡）；expected 文件引用本文件的规则编号（如 `R2`、`R5`），不得只写结果不写依据。
