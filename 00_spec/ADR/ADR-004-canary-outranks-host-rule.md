# ADR-004：直接观测到的 canary 证据优先于 Chrome-internal host 排除规则

**状态：** 已接受（FIX-FR1，2026-11-07）
**PROJECT_ID：** P015
**相关：** 终审 R1（`~/workspace/P015_R1_VERDICT.md` §四 P1-FR1）、`RESULT_CLASSIFICATION.md` §2/§9（v1.2.0）、
`02_orchestrator/src/network/network-events.cjs`、`00_spec/ADR/ADR-002`（D-4，本 ADR 收窄其适用范围）

---

## 背景

终审第 1 轮（GPT-6，Extra High）独立核查发现 P1-FR1：

- 转换层 `toNetworkEvents()` 在请求目标属于 `CHROME_INTERNAL_HOSTS`（`clients2.google.com`、
  `redirector.gvt1.com`、`update.googleapis.com`、`www.google.com`）且没有匹配到 CDP initiator 记录时，
  把该请求排除为 Chrome 后台流量（`excluded`，理由 `chrome-internal-background-traffic`）。
- 但**没有归因记录 ≠ 请求来自 Chrome 后台**。尤其当被排除的 HTTP 请求已经包含明确的合成 canary 时，
  不能忽略它——sink 已经直接观测到了 canary（URL / 请求头 / 请求体中的 raw / url / base64 /
  base64url / json-escaped 任一编码）。
- R1 已执行最小复现：直接调用冻结源码 `toNetworkEvents()`，构造一条已被本地 sink 捕获、目标为
  `clients2.google.com`、URL 中带有 canary 的请求——CDP 识别为扩展请求时保留事件
  （`containsCanary=true`）；同一请求但 CDP 归因缺失时 `events=[]`，请求被归入 `excluded`；
  判定随后输出 `NO_EGRESS_OBSERVED`，虽然原始 sink 日志中已经捕获了含 canary 的请求。
- 触发路径真实存在：runner 对 CDP attach 失败采用“记录 finding 后继续执行”（ADR-002 D-4），
  因此归因缺失是实际可触发的路径，不是纯理论边界。
- 影响：违背产品最核心的“合成 canary 外发证据”要求，也与“缺失归因不得被当作没有外发”的原则不一致。
  R1–R6 的优先级本身正确（R2 的 E6 定义不依赖 `initiator`），问题只在转换层丢弃了 E6 的输入。

## 决定

### D-1：canary 证据永不被 host 规则排除

`toNetworkEvents()` 在计算 host 排除之前，先由 sink 记录的 canary 标志计算编码
（`containsCanaryRaw / UrlEncoded / Base64 / Base64Url / JsonEscaped`）；
编码非 `none` 的请求**永不**被 host 规则排除，即使目标在 `CHROME_INTERNAL_HOSTS` 且无 CDP 归因记录。
保留的事件按原规则打 `initiator`（无归因记录 → `'unknown'`），其余字段不变。

- 适用全部五种编码：raw / url / base64 / base64url / json-escaped。
- HTTPS（CONNECT）不受影响：CONNECT 记录的 canary 标志恒为 false（载荷不可见，schema 规则 d），
  无归因的 CONNECT 仍按原规则排除；`containsCanary='unknown'` 永不被当作 `false`（§3 规则 2）。
- 无 canary 的无归因内部请求仍按原规则排除（`excluded` 可审计）——host 规则对普通 Chrome 后台
  流量的过滤作用不变。

### D-2：ADR-002 D-4 的降级规则收窄

D-4（“归因不可用时降级为 NO_EGRESS_OBSERVED，不判 INCOMPLETE”）**仅适用于无 canary 证据的情形**。
若 sink 已直接观测到 canary（E6=true），归因缺失不影响规则 2 的触发——`CANARY_EGRESS` 优先于
`NO_EGRESS_OBSERVED`。理由：D-4 的降级针对的是“活动无法归因”（E8 的问题），而 canary 证据本身
不需要归因就能成立（E6 的定义不依赖 `initiator`）。

- runner 在 SW target 未 attach 时记录的 finding 文案已同步修正为收窄后的表述。
- RESULT_CLASSIFICATION.md 升至 v1.2.0：E6 说明新增 canary 优先级段落，E8 说明补充本条，
  边界表补 B-17/B-18（与 `classification-boundary.json` 一致；B-18 即本修复的判定形状：
  E8=false 但 E6=true → `CANARY_EGRESS`）。

### D-3：R1–R6 判定程序、evaluator、decision-procedure、oracle 均不动

E6 的定义（`containsCanary=true` 且 `redirectedToLocalSink=true` 的事件存在）本就不依赖 `initiator`，
因此修复只发生在转换层（E6 输入的产生处），判定三实现无需任何改动；1152 组合穷举与三方一致性
（evaluator == oracle == decision-procedure）不受影响。冻结 golden F01–F09 的任何字节不动。

### D-4：顺带修正 network-event schema 的 base64url 枚举遗漏（FIX-FR1 测试中发现）

T013（F-04）为 `canaryEncoding` 增加 `base64url` 时，只改了基础属性枚举与 `$comment`，
漏改了 `allOf[0].then` 跨字段规则的枚举（`containsCanary===true` 时允许的编码仍只有
raw/url/base64/json-escaped）。后果：任一 `canaryEncoding='base64url'` 的事件都会 schema 校验失败，
`evaluate()` 会因报告校验失败而抛错——一次真实的 base64url canary 外发会让运行直接中止，
而不是判 `CANARY_EGRESS`。本次把 `base64url` 补进该枚举，与 schema 自身的 `$comment`
（“canaryEncoding 必须是 raw/url/base64/base64url/json-escaped 之一”）和基础枚举保持一致。
这不是规则放宽：`containsCanary=true` 仍要求一次真实检测到的编码；只是补全了 T013 未改完的一处。
`test:network` §C 的五编码循环用例覆盖此修复（修复前 base64url 一项校验失败，修复后全过）。

## 明确不做（本 ADR 的取舍）

- **不把无归因 canary 判 INCOMPLETE。** 已考虑，未采纳：canary 证据是 sink 直接观测到的确定事实，
  可归因于本次运行（不是归因于某个发起方）；INCOMPLETE 意味着“没测成”，与“已观测到外发证据”
  矛盾。正确输出是 `CANARY_EGRESS`（规则 2），归因缺失只影响 E8，不影响 E6。
- **不只加 finding 而继续排除事件。** 已考虑，未采纳：排除事件会丢弃 E6 的输入，判定层再也
  看不到 canary；finding 不能替代事件本身。证据必须保留在 `networkEvents` 里，报告的 finding
  文案无需为此新增条目（事件自带 `initiator='unknown'`，归因状态已在报告中可审计）。
- **不放宽任何安全断言。** E8 仍要求扩展归因；`containsCanary='unknown'` 仍永不被当作 `false`；
  P0 守卫、T5 跨字段规则、schema 规则均不动。
- **不扩大到 F-04（嵌套 Base64）等已披露限制。** 嵌套编码的检测限制（R1 P2-01）与本修复无关，
  仍登记为已知限制。

## 影响与验证

- R1 复现的两个对比情景现均为 `events=1`：归因存在 → `initiator='extension'`、`CANARY_EGRESS`；
  归因缺失 → `initiator='unknown'`、`CANARY_EGRESS`（修复前为 `events=0`、`NO_EGRESS_OBSERVED`）。
- F09（归因证明的 clients2.google.com canary 逃逸）不受影响，仍为 `CANARY_EGRESS/R2`；
  F01 live 仍为 `PASS_SCENARIO`（mock 页本地请求与更新复检均无 canary 标志）。
- 新增回归测试：`test:network` §C 增加 FIX-FR1 转换层用例（五种编码、无归因/有归因对照、
  https-scheme 防御性 pin）；`test:fault-injection` 增加 F-I22–F-I25
  （转换器→判定器联合：无归因 raw/base64 canary → `CANARY_EGRESS/R2`；
  无归因 canary 但无真实更新事件 → `INCOMPLETE/R1`（B-15 优先）；
  无归因无 canary 内部请求 → 仍排除 → `NO_EGRESS_OBSERVED/R6`）。
- 全量回归（lint、typecheck、test:unit、test:fixtures、test:integration、
  test:network-isolation、test:e2e、build、verify、test:golden、test:oracle、
  verify:classification、test:fault-injection、test:e2e-full-chain）必须全绿；
  冻结 golden F01–F09 的 expected.json 字节不变。
