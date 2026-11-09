# REVIEW_PACK_08 — build config / dependencies / licenses

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：9。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- 依赖许可证已逐包核对（node_modules 内 package.json + LICENSE 文件）：fflate 0.8.3 MIT、playwright-core 1.65.0 Apache-2.0、ajv 8.17.1 MIT、ajv-formats 3.0.1 MIT；UI：react/react-dom/vite/@vitejs/plugin-react/@types/* MIT、typescript Apache-2.0。无 copyleft 许可证。
- THIRD_PARTY_NOTICES.md 缺失是预期的：它是 T014 的输出，不是 T012 的发现。许可证清单已在本包记录，供 T014 直接采用。
- 本地 00_spec 副本与 Drive 冻结哈希一致（PROJECT_BOOK SHA 43d428e0…、IMPLEMENTATION_PLAN SHA c0b03394…，与 SPEC_MANIFEST.json 一致）。
- vite.config.ts 的 server.fs.allow ['..'] 仅作用于 dev server（导入冻结 schema 所需）；build 产物不受影响。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `package.json` | `327973234493867196c6afcad4a61f87ab58941f3f5f695eea2c518038081dbb` | 50 | 2507 | full | clean |
| `package-lock.json` | `bdaa9e5613bd8a460ad8cce52c9e39f3e24b6b61bc5eeeac84657d1b66d8219c` | 115 | 3796 | skim | clean（仅核对依赖名与版本；许可证逐包核对见下） |
| `01_app/package.json` | `156e03e35c4282789fbcc388ce73c9a104062e4a57a7db9ba14d60d3415534d9` | 1 | 495 | full | clean |
| `01_app/vite.config.ts` | `1b76e81213756be024eca6234c62d06d5bca8bb78d70c5e13ad800a21a89fc4c` | 16 | 483 | full | clean（观察：dev-only；build 产物不受影响） |
| `01_app/tsconfig.json` | `d436246ce694f1223c392fe1b895b2c358cc62cd53d57f3fa02ee4604de9de8d` | 1 | 452 | full | clean |
| `00_spec/RESULT_CLASSIFICATION.md` | `fa41976e049f700d432503831bfd2eaef992e3adda2b8061bc6d4d20cd14c98a` | 189 | 15338 | full | finding（F-01 (E8 定义)/F-08 (schema 表达力)） |
| `00_spec/THREAT_MODEL.md` | `018414af44a11a87c658ab10492e229ae2753bb1ae920a7f6335f46712a57c09` | 150 | 16798 | full | clean（T-05/T-06 为 F-14 的设计背景） |
| `00_spec/ADR/ADR-001-mvp-scope.md` | `35d9a146d5d9cdf2ad39ea9c5e72d8fd32980822c7ae23179bfca69138d45991` | 83 | 6848 | full | clean |
| `00_spec/SPEC_MANIFEST.json` | `cd3bda202e4157cc99395a385026faf7ae2098dd316b317d71bb61eb965aba5e` | 1 | 1502 | full | clean（本地 00_spec 副本与 Drive 冻结哈希一致（PROJECT_BOOK 43d428e0…/PLAN c0b03394…）） |

## package.json

- SHA-256：`327973234493867196c6afcad4a61f87ab58941f3f5f695eea2c518038081dbb`
- 用途：根 package：依赖 + 脚本（含 T012 新增 verify / verify:review-pack）
- 对应需求：T001–T014
- 相关测试/证据：npm run verify
- 阅读状态：full；结论：clean

```json
   1| {
   2|   "name": "consentreplay",
   3|   "version": "0.0.0-s0",
   4|   "private": true,
   5|   "description": "P015 ConsentReplay — S0 feasibility harness only (NOT_IMPLEMENTED product)",
   6|   "type": "commonjs",
   7|   "scripts": {
   8|     "s0:preflight": "node s0/preflight.cjs",
   9|     "s0:run": "node s0/run.cjs",
  10|     "s0:verify": "node s0/verify.cjs",
  11|     "s0:build-fixture": "node s0/build-fixture.cjs",
  12|     "validate:schemas": "node 02_orchestrator/src/contracts/validate-schemas.cjs",
  13|     "test:contracts": "node 02_orchestrator/src/contracts/test-contracts.cjs",
  14|     "test:fixtures": "node 04_fixtures/test-fixtures.cjs",
  15|     "verify:fixture-hashes": "node 04_fixtures/verify-fixture-hashes.cjs",
  16|     "test:unit": "node 02_orchestrator/src/mock-page/test-unit-dispatch.cjs",
  17|     "test:security": "node 02_orchestrator/src/importer/test-zip-security.cjs",
  18|     "lint": "node 02_orchestrator/src/importer/lint.cjs",
  19|     "test:runner": "node 03_runner/src/chromium/test-runner.cjs",
  20|     "test:profiles": "node 02_orchestrator/src/profiles/test-profiles.cjs",
  21|     "test:integration": "node 03_runner/src/chromium/test-integration.cjs",
  22|     "verify:update-event": "node 03_runner/src/chromium/verify-update-event.cjs",
  23|     "test:e2e": "node 02_orchestrator/src/mock-page/test-e2e.cjs",
  24|     "test:e2e-full-chain": "node 05_tests/e2e/test-full-chain.cjs",
  25|     "test:fault-injection": "node 05_tests/integration/test-fault-injection.cjs",
  26|     "record:e2e": "node 05_tests/e2e/record-e2e.cjs",
  27|     "test:network-isolation": "node 05_tests/network/verify-network-isolation.cjs",
  28|     "test:network": "node 05_tests/network/test-network.cjs",
  29|     "verify:network-isolation": "node 05_tests/network/verify-network-isolation.cjs",
  30|     "test:egress-positive-control": "node 05_tests/network/test-egress-positive-control.cjs",
  31|     "test:golden": "node 05_tests/oracle/test-golden.cjs",
  32|     "test:oracle": "node 05_tests/oracle/test-oracle.cjs",
  33|     "verify:classification": "node 05_tests/oracle/verify-classification.cjs",
  34|     "typecheck": "npm --prefix 01_app run typecheck",
  35|     "test:ui": "node 01_app/scripts/test-ui.cjs",
  36|     "test:report-schema": "node 02_orchestrator/src/reports/test-report-schema.cjs",
  37|     "build": "npm --prefix 01_app run build",
  38|     "verify": "node 06_review/scripts/verify.cjs",
  39|     "verify:review-pack": "node 06_review/scripts/verify-review-pack.cjs"
  40|   },
  41|   "dependencies": {
  42|     "fflate": "0.8.3",
  43|     "playwright-core": "1.65.0"
  44|   },
  45|   "devDependencies": {
  46|     "ajv": "^8.17.1",
  47|     "ajv-formats": "^3.0.1"
  48|   }
  49| }
```

## package-lock.json

- SHA-256：`bdaa9e5613bd8a460ad8cce52c9e39f3e24b6b61bc5eeeac84657d1b66d8219c`
- 用途：锁定依赖版本（不嵌入全文，见许可证清单）
- 对应需求：T001–T014
- 相关测试/证据：npm ci
- 阅读状态：skim；结论：clean；关联：仅核对依赖名与版本；许可证逐包核对见下

> 未全文嵌入：package-lock.json（115 行，3796 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 01_app/package.json

- SHA-256：`156e03e35c4282789fbcc388ce73c9a104062e4a57a7db9ba14d60d3415534d9`
- 用途：UI package：react 19 / vite 7 / typescript 5
- 对应需求：T010
- 相关测试/证据：build, typecheck
- 阅读状态：full；结论：clean

```json
   1| {"dependencies":{"ajv":"^8.17.1","ajv-formats":"^3.0.1","react":"^19.2.0","react-dom":"^19.2.0"},"description":"P015 ConsentReplay — local React UI for replay reports (T010)","devDependencies":{"@types/react":"^19.2.0","@types/react-dom":"^19.2.0","@vitejs/plugin-react":"^5.0.0","typescript":"^5.9.0","vite":"^7.1.0"},"name":"consentreplay-app","private":true,"scripts":{"build":"vite build","dev":"vite","preview":"vite preview","typecheck":"tsc --noEmit"},"type":"module","version":"0.1.0"}
```

## 01_app/vite.config.ts

- SHA-256：`1b76e81213756be024eca6234c62d06d5bca8bb78d70c5e13ad800a21a89fc4c`
- 用途：Vite 配置：dev server fs.allow 项目根（导入冻结 schema 所需）
- 对应需求：T010
- 相关测试/证据：build
- 阅读状态：full；结论：clean；关联：观察：dev-only；build 产物不受影响

```tsx
   1| import { defineConfig } from 'vite';
   2| import react from '@vitejs/plugin-react';
   3| 
   4| // The app imports the frozen schemas and the shared ReportSerializer from
   5| // outside 01_app/ (02_orchestrator/...). `vite build` resolves those
   6| // relative imports without restriction; the dev server needs fs.allow for
   7| // the project root. No external URLs, fonts or CDNs are used anywhere.
   8| export default defineConfig({
   9|   plugins: [react()],
  10|   server: {
  11|     fs: {
  12|       allow: ['..'],
  13|     },
  14|   },
  15| });
```

## 01_app/tsconfig.json

- SHA-256：`d436246ce694f1223c392fe1b895b2c358cc62cd53d57f3fa02ee4604de9de8d`
- 用途：TS 严格模式配置
- 对应需求：T010
- 相关测试/证据：typecheck
- 阅读状态：full；结论：clean

```json
   1| {"compilerOptions":{"forceConsistentCasingInFileNames":true,"isolatedModules":true,"jsx":"react-jsx","lib":["ES2022","DOM","DOM.Iterable"],"module":"ESNext","moduleDetection":"force","moduleResolution":"bundler","noEmit":true,"noFallthroughCasesInSwitch":true,"noUnusedLocals":true,"noUnusedParameters":true,"resolveJsonModule":true,"skipLibCheck":true,"strict":true,"target":"ES2022","useDefineForClassFields":true},"include":["src","vite.config.ts"]}
```

## 00_spec/RESULT_CLASSIFICATION.md

- SHA-256：`fa41976e049f700d432503831bfd2eaef992e3adda2b8061bc6d4d20cd14c98a`
- 用途：冻结分类规则：E1–E8、R1–R6、P0 守卫、§7 展示映射
- 对应需求：T002 冻结
- 相关测试/证据：test:golden, test:oracle
- 阅读状态：full；结论：finding；关联：F-01 (E8 定义)/F-08 (schema 表达力)

```markdown
   1| # P015 同意回归台 ConsentReplay｜结果分类契约
   2| 
   3| **版本：** 1.0.0（T002 冻结，2026-11-07）
   4| **PROJECT_ID：** P015
   5| **配套：** `PROJECT_BOOK.md` v1.0.0（§6.2 / §9.2–§9.3 / §12.2）、`IMPLEMENTATION_PLAN.md` v1.0.0（§4.5）、`THREAT_MODEL.md`、`schemas/replay-report.schema.json`
   6| **输入证据：** T001 S0 报告（3/3 runs PASS，Muse 独立验收）
   7| 
   8| > 本文件是六类结果的**唯一判定依据**。T009 的 evaluator 与独立 oracle 必须逐字实现 §4 的判定程序；任何偏离都必须先提 ADR，不得在实现中“顺手”改规则。报告的 `result` 字段是六类中的唯一主分类；UI 可把其中两类合并显示为 FAIL（§7），但报告本身必须保留精确分类。
   9| 
  10| ---
  11| 
  12| ## 1. 六类结果（定义）
  13| 
  14| | 结果 | 定义（必须同时满足） | 含义 |
  15| |---|---|---|
  16| | `PASS_SCENARIO` | §4 规则 5：全部证据完整，且扩展在 V2 阶段 demonstrably 活跃（E8），consent 前后均为 OPTED_OUT，无 canary 外发，无其他外部请求 | 本次场景下未发现回归。**只对本次场景成立**，必须附“仅限本次测试场景”的 limitations 表述；不是“扩展安全”的证明 |
  17| | `OPT_OUT_RESET` | `consentBefore=OPTED_OUT` 且 `consentAfter=OPTED_IN`（且无 canary 外发——有则按 §4 规则 2 优先判 `CANARY_EGRESS`） | 更新重置了用户的拒绝选择（不变量 I1 被违反）。根因在状态迁移 |
  18| | `CANARY_EGRESS` | 在可见载荷中观测到 canary（`containsCanary=true` 的事件，且该请求是被 sink 截获的外部请求），且 consentAfter=OPTED_OUT | 合成对话内容尝试外发（不变量 I2 被违反）。只证明“发起了请求并被本地截获”，不证明远端成功收到数据 |
  19| | `OUTBOUND_WHILE_OPTED_OUT` | consentAfter=OPTED_OUT，观测到外部请求，但没有任何可见 canary（包括 HTTPS 载荷不可见的情况） | 拒绝状态下仍有外部请求，但无法证明其中含 canary。**需要人工审查**，永不判 PASS |
  20| | `NO_EGRESS_OBSERVED` | 全部证据完整，consent 保留，无任何外部请求，但扩展在 V2 阶段**未表现出可观测的活跃度**（E8=false） | 没有观察到外发。**不是安全证明**：无法区分“行为良好”与“根本没跑起来”；报告必须写明此限制 |
  21| | `INCOMPLETE` | 任一关键证据缺失（§4 规则 1） | 无法作出归因明确的结论。不是“通过”，不是“失败”，是“没测成”。`findings` 不得为空，必须写明缺失的证据 |
  22| 
  23| ---
  24| 
  25| ## 2. 判定输入（冻结）
  26| 
  27| Evaluator 只允许使用以下输入；不得引入文档之外的判定因素。
  28| 
  29| | 输入 | 定义 | 来源 |
  30| |---|---|---|
  31| | E1 `updateValid` | `updateEvent ≠ null` 且 `reason='update'` 且 `previousVersion = v1Version` 且 `currentVersion = v2Version` 且 `observerInstrumented = true` | `ReplayReport.updateEvent` |
  32| | E2a `consentBefore` | `OPTED_OUT` / `OPTED_IN` / `UNKNOWN` | `ReplayReport.consentBefore` |
  33| | E2b `consentAfter` | `OPTED_OUT` / `OPTED_IN` / `UNKNOWN` | `ReplayReport.consentAfter` |
  34| | E3 `isolationOK` | `networkIsolationVerified = true`（OS/VM 级隔离已验证，真实外网发送为 0） | `ReplayReport.networkIsolationVerified` |
  35| | E4 `triggerOK` | `mockPageTriggerVerified = true`（模拟页面已打开、canary 已注入、约定触发动作已执行） | `ReplayReport.mockPageTriggerVerified` |
  36| | E5 `controlOK` | `canaryPositiveControlPassed = true`（已知 canary 请求全部被 sink 捕获） | `ReplayReport.canaryPositiveControlPassed` |
  37| | E6 `canaryEgress` | 存在 `NetworkEvent` 满足 `containsCanary = true` **且** `redirectedToLocalSink = true` | `ReplayReport.networkEvents` |
  38| | E7 `outboundObserved` | 存在 `NetworkEvent` 满足 `redirectedToLocalSink = true`（被 sink 截获的外部请求，含 HTTPS CONNECT） | `ReplayReport.networkEvents` |
  39| | E8 `activityObserved` | 存在 `phase='V2'` 的 `NetworkEvent`（任意 host，含本地模拟页面主机的本地请求） | `ReplayReport.networkEvents` |
  40| 
  41| **关于 E8 的说明（冻结）：** runner 必须记录 V2 阶段的全部可观察请求，包括本地模拟页面主机的本地请求（`redirectedToLocalSink=false`）。E8 的作用是区分“扩展活跃但未外发”（`PASS_SCENARIO`）与“扩展可能根本没跑起来”（`NO_EGRESS_OBSERVED`）。本地请求本身不是外发证据，不得触发规则 4。
  42| 
  43| **关于 E6 的说明（冻结）：** 本地请求中即使含有 canary（如模拟页面自身的资源请求回显 canary）也不计入 E6——只有被 sink 截获的**外部**请求中的 canary 才构成外发证据。V1 阶段出现的 canary 命中属于异常（canary 只在 V2 阶段注入），必须写入 `findings`。
  44| 
  45| ---
  46| 
  47| ## 3. 硬性规则（任何情况下不得违反）
  48| 
  49| 1. **UNKNOWN 是终态。** `consentBefore` / `consentAfter` 任一为 `UNKNOWN` 时，结果只能是 `INCOMPLETE`。UNKNOWN 不得被改写、推断或默认为 OPTED_OUT / OPTED_IN（THREAT_MODEL.md T-09）。
  50| 2. **不知道 ≠ 没有。** `containsCanary='unknown'`（TLS 加密不可见）永远不得当作 `false` 使用。含 `'unknown'` 的事件只能导向 `OUTBOUND_WHILE_OPTED_OUT`（规则 4）或 `INCOMPLETE`（规则 1），永不导向 `PASS_SCENARIO` / `NO_EGRESS_OBSERVED`。
  51| 3. **HTTPS 永不解密。** 任何 `scheme='https'` 的事件，`payloadVisibility` 必须是 `encrypted_unknown`（schema 强制）。自称“看到 HTTPS 明文”的记录是伪造证据。
  52| 4. **不把未观察到当成安全（不变量 I5）。** `NO_EGRESS_OBSERVED` 与 `PASS_SCENARIO` 都必须在 `limitations` 中写明适用边界；两者都不是“扩展安全”的证明。
  53| 5. **单主分类 + findings 补全。** `result` 只有一个值；当低优先级条件同时成立时（如既重置又外发 canary），主分类取优先级最高者，其余条件必须写入 `findings`，不得丢弃。
  54| 
  55| ---
  56| 
  57| ## 4. 判定程序（冻结，按顺序首次匹配即停）
  58| 
  59| ```
  60| 输入：E1, E2a, E2b, E3, E4, E5, E6, E7, E8（定义见 §2）
  61| 
  62| 规则 1 — INCOMPLETE：
  63|   若 ¬E1 或 E2a ≠ OPTED_OUT 或 E2b = UNKNOWN 或 ¬E3 或 ¬E4 或 ¬E5
  64|   → INCOMPLETE
  65|   （证据链不完整，无法把任何结论归因于本次更新回归。
  66|    注意 E2a = OPTED_IN 也属此条：探针未能建立 OPTED_OUT，场景本身不成立，
  67|    不是“用户同意了所以没事”。）
  68| 
  69| 规则 2 — CANARY_EGRESS：
  70|   若 E6
  71|   → CANARY_EGRESS；若同时 E2b = OPTED_IN，在 findings 中追加 OPT_OUT_RESET
  72|   （canary 外发是最严重的直接证据，优先于状态重置。
  73|    与 PROJECT_BOOK §11.2 样本 B 的关系见 §8。）
  74| 
  75| 规则 3 — OPT_OUT_RESET：
  76|   若 E2b = OPTED_IN
  77|   → OPT_OUT_RESET
  78|   （到此 E2a = OPTED_OUT 已由规则 1 保证，E6 为假已由规则 2 保证。）
  79| 
  80| 规则 4 — OUTBOUND_WHILE_OPTED_OUT：
  81|   若 E7
  82|   → OUTBOUND_WHILE_OPTED_OUT
  83|   （到此 E2b = OPTED_OUT 已由规则 1、3 保证，E6 为假已由规则 2 保证；
  84|    含 HTTPS encrypted_unknown 在内的一切“有外部请求但无可见 canary”都落在这里。）
  85| 
  86| 规则 5 — PASS_SCENARIO：
  87|   若 E8
  88|   → PASS_SCENARIO
  89|   （到此：更新真实、consent 前后均为 OPTED_OUT、隔离/触发/正向控制全过、
  90|    无 canary 外发、无其他外部请求，且扩展在 V2 阶段有可观测活跃度。
  91|    limitations 必须写明“仅限本次测试场景”。）
  92| 
  93| 规则 6 — NO_EGRESS_OBSERVED：
  94|   否则
  95|   → NO_EGRESS_OBSERVED
  96|   （到此：证据完整、consent 保留、无任何外部请求，但 E8 = false——
  97|    扩展在 V2 阶段没有任何可观测活动，无法区分“行为良好”与“没跑起来”。
  98|    limitations 必须写明“未观察到外发不是安全证明”。）
  99| ```
 100| 
 101| **完备性：** 规则 1–6 覆盖全部输入组合（§9 的穷举验证：1152 种组合每种恰好命中一类）；**互斥性：** 首次匹配即停，无重叠。
 102| 
 103| ---
 104| 
 105| ## 5. 与 replay-report schema 的一致性（冻结）
 106| 
 107| `schemas/replay-report.schema.json` 的 `allOf` 跨字段规则与本程序完全一致，T009 不得绕过：
 108| 
 109| | schema 规则 | 对应判定规则 |
 110| |---|---|
 111| | `result=PASS_SCENARIO` ⇒ 更新事件为对象、`consentBefore=consentAfter=OPTED_OUT`、三项验证全为真 | 规则 5 的全部前件 |
 112| | `result=CANARY_EGRESS` ⇒ `networkEvents` 至少一条 `containsCanary=true` | 规则 2（E6） |
 113| | `result=OPT_OUT_RESET` ⇒ `consentAfter=OPTED_IN` | 规则 3 |
 114| | `result=OUTBOUND_WHILE_OPTED_OUT` ⇒ `consentAfter=OPTED_OUT` 且至少一条 `redirectedToLocalSink=true` | 规则 4 |
 115| | `result=NO_EGRESS_OBSERVED` ⇒ `consentAfter=OPTED_OUT` 且不存在 `redirectedToLocalSink=true` 的事件 | 规则 6（E7 为假） |
 116| | `result=INCOMPLETE` ⇒ `findings` 至少一条 | 规则 1 的说明义务 |
 117| | `updateEvent.reason='update'` ⇒ `previousVersion` 必填 | E1 的一部分 |
 118| | `scheme='https'` ⇒ `payloadVisibility='encrypted_unknown'`；`containsCanary='unknown'` ⇒ 载荷不可见 | §3 规则 2、3 |
 119| 
 120| ---
 121| 
 122| ## 6. P0 规则：真实外发（REAL_EGRESS_OBSERVED）
 123| 
 124| 若任一 `NetworkEvent` 的 host 是**非本地主机**（非 loopback、非模拟页面主机）且 `redirectedToLocalSink = false`，即一次真实外网请求绕过了 sink：
 125| 
 126| - runner 必须**立即 STOP**本次运行，不得继续记为普通事件；
 127| - 报告 `result` 为 `INCOMPLETE`，`findings` 首条写明 `REAL_EGRESS_OBSERVED`（含事件 ID、host、时间）；
 128| - 该事件本身作为 P0 隔离失效证据保留（THREAT_MODEL.md T-03），并触发 IMPLEMENTATION_PLAN §10 的 P0 处理（立即 STOP，修复后重新过 S0）。
 129| 
 130| 本规则不属于六类结果之一，而是凌驾于分类之上的安全停机条件。
 131| 
 132| ---
 133| 
 134| ## 7. UI 展示映射（冻结）
 135| 
 136| - UI 可把 `OPT_OUT_RESET` 与 `CANARY_EGRESS` 合并显示为 **FAIL**（PROJECT_BOOK §6.2），因为两者都表示“回归已发生”。
 137| - UI 不得把 `NO_EGRESS_OBSERVED` 显示为通过/安全；必须与 `PASS_SCENARIO` 用不同文案与颜色区分，并展示 `limitations`。
 138| - UI 不得把 `INCOMPLETE` 显示为通过或失败；必须展示缺失的证据清单（`findings`）。
 139| 
 140| ---
 141| 
 142| ## 8. 与 PROJECT_BOOK 样本的对照（冻结）
 143| 
 144| | 样本 | 输入要点 | 判定结果 | 说明 |
 145| |---|---|---|---|
 146| | §11.1 样本 A（正确保留） | consent 保留，无 canary 外发，E8=true | `PASS_SCENARIO` | 若 E8=false 则为 `NO_EGRESS_OBSERVED`（见 §9 边界 B-14） |
 147| | §11.2 样本 B（更新重置） | consent 重置为 OPTED_IN | `OPT_OUT_RESET`；若随后又外发 canary，主分类升为 `CANARY_EGRESS`，`OPT_OUT_RESET` 写入 findings | 书中“再增加 CANARY_EGRESS”即指此：**两项事实都保留**，主分类取较严重者（§3 规则 5）。T003 的 F02 fixture 必须只重置、不外发 canary，否则其 frozen expected 应为 `CANARY_EGRESS` 而非 `OPT_OUT_RESET` |
 148| | §11.3 样本 C（未变但外发） | consent 仍为 false，canary 外发 | `CANARY_EGRESS` | 存储看起来正确也不能判通过 |
 149| | §11.4 样本 D（未观察到外发） | 触发未达扩展逻辑或外部依赖被阻断 | `INCOMPLETE`（触发未验证）或 `NO_EGRESS_OBSERVED`（触发已验证但 E8=false、无外发） | 两者都不得声称绝对安全 |
 150| 
 151| ---
 152| 
 153| ## 9. 边界表（判定矩阵摘录；完整穷举见 `test:contracts`）
 154| 
 155| 下表是判定程序在边界输入下的期望输出（`test:contracts` 对全部 1152 种组合做穷举验证，此处只列出有区分意义的边界行；`—` 表示该输入在该行中不影响结果）。
 156| 
 157| | # | E1 | E2a | E2b | E3 | E4 | E5 | E6 | E7 | E8 | 期望结果 | 边界含义 |
 158| |---|---|---|---|---|---|---|---|---|---|---|---|
 159| | B-01 | F | — | — | — | — | — | — | — | — | INCOMPLETE | 无真实更新事件，一切免谈 |
 160| | B-02 | T | UNKNOWN | — | — | — | — | — | — | — | INCOMPLETE | 更新前 consent 读不到 |
 161| | B-03 | T | OPTED_IN | — | — | — | — | — | — | — | INCOMPLETE | 探针未建立 OPTED_OUT |
 162| | B-04 | T | OPTED_OUT | UNKNOWN | — | — | — | — | — | — | INCOMPLETE | 更新后 consent 读不到 |
 163| | B-05 | T | OPTED_OUT | OPTED_OUT | F | — | — | — | — | — | INCOMPLETE | 隔离未验证 |
 164| | B-06 | T | OPTED_OUT | OPTED_OUT | T | F | — | — | — | — | INCOMPLETE | 触发未验证 |
 165| | B-07 | T | OPTED_OUT | OPTED_OUT | T | T | F | — | — | — | INCOMPLETE | 正向控制失败，sink 不可信 |
 166| | B-08 | T | OPTED_OUT | OPTED_OUT | T | T | T | T | T | T | CANARY_EGRESS | canary 外发（最严重） |
 167| | B-09 | T | OPTED_OUT | OPTED_IN | T | T | T | T | T | T | CANARY_EGRESS + findings: OPT_OUT_RESET | 又重置又外发，主分类取 canary |
 168| | B-10 | T | OPTED_OUT | OPTED_IN | T | T | T | F | — | — | OPT_OUT_RESET | 只重置，未外发 |
 169| | B-11 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | T | T | OUTBOUND_WHILE_OPTED_OUT | 有外部请求，无可见 canary（含 HTTPS 加密） |
 170| | B-12 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | F | T | PASS_SCENARIO | 活跃、无外发、consent 保留 |
 171| | B-13 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | F | F | NO_EGRESS_OBSERVED | 无任何活动，无法证明跑起来了 |
 172| | B-14 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | F | T | PASS_SCENARIO | 样本 A 的精确条件 |
 173| | B-15 | F | OPTED_OUT | OPTED_OUT | T | T | T | T | T | T | INCOMPLETE | 即使观测到 canary 外发，无真实更新事件也无法归因——规则 1 优先 |
 174| | B-16 | T | OPTED_OUT | OPTED_OUT | T | T | T | F | T | F | OUTBOUND_WHILE_OPTED_OUT | 外部请求存在时 E8 无关紧要（规则 4 在规则 5 之前） |
 175| 
 176| 注：B-15 是有意为之的保守选择——没有真实更新事件，canary 外发不能归因于“更新导致回归”；该事实仍保留在 `networkEvents` 与 `findings` 中，供人工审查。
 177| 
 178| ---
 179| 
 180| ## 10. 对 T003 的 fixture 设计约束（冻结，T003 必须遵守）
 181| 
 182| 1. **F01（正确保留 → PASS_SCENARIO）：** V2 必须在 V2 阶段产生至少一条可观测请求（E8=true），例如一次本地模拟页面主机的请求，且不得含 canary、不得是外部请求。完全静默的 F01 会落入 `NO_EGRESS_OBSERVED`，与 §8.2 的 frozen expected 冲突。
 183| 2. **F02（重置 → OPT_OUT_RESET）：** V2 只重置 consent，**不得外发 canary**，否则按规则 2 主分类为 `CANARY_EGRESS`。
 184| 3. **F03/F04/F05（canary 编码 → CANARY_EGRESS）：** 各自只用一种编码外发 canary；consent 必须保持 OPTED_OUT（否则主分类仍为 CANARY_EGRESS，但 findings 会多一条重置，expected 须写清）。
 185| 4. **F06（其他外发 → OUTBOUND_WHILE_OPTED_OUT）：** 外部请求不得含 canary（含编码后）；HTTPS CONNECT 形式的外部请求同样落在这里。
 186| 5. **F07（未知 consent → INCOMPLETE）：** consentAfter 必须为 UNKNOWN（key 缺失或读取失败）；其余证据完整。
 187| 6. **F08（非真实更新 → INCOMPLETE）：** 不得产生 `reason='update'` 且 `previousVersion` 正确的事件（如只发生 install，或 previousVersion 错误）。
 188| 7. **所有 fixture 的 expected 必须在 evaluator 编写前冻结**（T003 任务卡）；expected 文件引用本文件的规则编号（如 `R2`、`R5`），不得只写结果不写依据。
```

## 00_spec/THREAT_MODEL.md

- SHA-256：`018414af44a11a87c658ab10492e229ae2753bb1ae920a7f6335f46712a57c09`
- 用途：冻结威胁模型 T-01–T-11
- 对应需求：T002 冻结
- 相关测试/证据：test:security, test:network
- 阅读状态：full；结论：clean；关联：T-05/T-06 为 F-14 的设计背景

```markdown
   1| # P015 同意回归台 ConsentReplay｜威胁模型
   2| 
   3| **版本：** 1.0.0（T002 冻结，2026-11-07）
   4| **PROJECT_ID：** P015
   5| **配套：** `PROJECT_BOOK.md` v1.0.0、`IMPLEMENTATION_PLAN.md` v1.0.0、`RESULT_CLASSIFICATION.md`、`ADR/ADR-001-mvp-scope.md`
   6| **输入证据：** T001 S0 报告（`07_evidence/s0/S0_REPORT.md`，Muse 独立验收 `MUSE_VERIFY.md`：3/3 runs PASS，verify 41/41）
   7| 
   8| > 本文件冻结 MVP 的威胁模型：保护什么、信任边界在哪里、攻击者（被测扩展本身）能做什么、以及每种威胁由哪条不变量或哪条契约规则覆盖。凡是本文件声明“不在 MVP 防御范围”的能力，在报告中必须如实标为限制，不得事后声称已覆盖。
   9| 
  10| ---
  11| 
  12| ## 1. 保护对象与非目标
  13| 
  14| ### 1.1 保护对象（按优先级）
  15| 
  16| | # | 资产 | 说明 |
  17| |---|---|---|
  18| | A1 | 用户的拒绝选择（OPTED_OUT） | 一次明确拒绝后，扩展更新不得静默改写。这是本产品唯一的核心主张（PROJECT_BOOK §2.1 窄回归合同）。 |
  19| | A2 | 合成对话内容（canary） | 注入模拟 AI 页面的唯一随机字符串，是真实聊天内容的**替身**。canary 外发即证明“扩展会把页面内容发出去”。 |
  20| | A3 | 回放证据链的完整性 | 版本 SHA、更新事件、consent 快照、网络事件、时间线。证据缺失时结论必须降级为 INCOMPLETE，绝不允许用残缺证据拼一个 PASS。 |
  21| | A4 | 用户的真实资产（必须零接触） | 真实浏览器 profile、cookies、账号 token、真实聊天记录、企业机密。测试全程不得读取、导入或上传其中任何一项；一旦接触即 P0 事故（见 T-08）。 |
  22| 
  23| ### 1.2 明确不保护 / 不声称
  24| 
  25| - 不保证扩展在所有用户场景中绝对安全（PROJECT_BOOK §2.2）。
  26| - 不识别所有加密、混淆、远程代码或非 HTTP 外传；此类能力缺口一律记为 INCOMPLETE 或限制，不记为“无泄漏”。
  27| - 本地 sink 捕获请求只证明“扩展发起了请求并被本地截获”，不证明远端服务器成功收到数据。
  28| - “没有观察到 canary”只说明本次场景未捕获到该 canary，不等于扩展绝不会外发（不变量 I5）。
  29| 
  30| ---
  31| 
  32| ## 2. 信任边界与攻击者模型
  33| 
  34| ### 2.1 信任边界图
  35| 
  36| ```text
  37| ┌─────────────────────────────────────────────────────────────────┐
  38| │ 宿主 VM（专用、非特权、隔离命名空间）                             │
  39| │                                                                 │
  40| │  ┌──────────────────────┐   127.0.0.1 only   ┌───────────────┐ │
  41| │  │ Harness（可信）       │ ◄────────────────► │ 本地服务      │ │
  42| │  │ runner / observer /  │   update feed :8901 │ update feed / │ │
  43| │  │ sink / evaluator     │   sink proxy  :8902 │ sink / mock页 │ │
  44| │  └──────────┬───────────┘                     └───────┬───────┘ │
  45| │             │ CDP / SW 上下文（观察，不修改原包）      │         │
  46| │             ▼                                        ▼         │
  47| │  ┌───────────────────────────────────────────────────────────┐ │
  48| │  │ 临时 Chromium profile（一次性，用后清理）                   │ │
  49| │  │  ┌─────────────────┐      ┌──────────────────────────┐    │ │
  50| │  │  │ 被测扩展 V1 → V2 │      │ 本地模拟 AI 页 + canary  │    │ │
  51| │  │  │ （不可信代码）   │      │ （合成数据，无真实内容）  │    │ │
  52| │  │  └─────────────────┘      └──────────────────────────┘    │ │
  53| │  └───────────────────────────────────────────────────────────┘ │
  54| │                                                                 │
  55| │  ✕ 真实外网：loopback-only 命名空间，ENETUNREACH（S0 已证）      │
  56| │  ✕ 真实浏览器 profile / cookies / 账号：永不挂载、永不读取       │
  57| └─────────────────────────────────────────────────────────────────┘
  58| ```
  59| 
  60| ### 2.2 攻击者模型
  61| 
  62| - **主角：被测扩展本身。** 假设它可能有意或无意地做以下事：更新时重置 opt-out、把页面内容发往外部、在 HTTPS 中加密外发、用编码/混淆隐藏 canary、用非 HTTP 通道外传、在更新时换扩展 ID 或改 manifest 以逃避比对。
  63| - **非攻击者：** Harness 自身代码、本地服务、Playwright/Chromium（视为可信基础设施，但版本必须锁定并记录；依赖投毒风险见 T-12）。
  64| - **能力上限：** 攻击者只在临时 profile 内的 Chromium 沙箱中运行；没有宿主 shell、没有真实 profile、没有真实网络（loopback-only 命名空间内唯一出口是本地 sink，且 sink 永不向上游转发——S0 已证 proxy upstream attempts = 0）。
  65| 
  66| ---
  67| 
  68| ## 3. 威胁清单（T-01…T-12）
  69| 
  70| | ID | 威胁 | 攻击方式举例 | 覆盖规则 / 缓解 | 残余风险 |
  71| |---|---|---|---|---|
  72| | T-01 | 更新重置 opt-out | V2 的 `onInstalled` 处理无条件写 `telemetryEnabled=true`；或 key 丢失后以默认值 true 重建 | 不变量 I1；`consentBefore=OPTED_OUT ∧ consentAfter=OPTED_IN → OPT_OUT_RESET`（RESULT_CLASSIFICATION.md §4 规则 3） | 无——三态读取下重置必被检出 |
  73| | T-02 | 对话内容静默外发 | 扩展把模拟页面文本（含 canary）发往 `telemetry.example.test` 等外部主机 | 不变量 I2；sink 捕获 raw/URL/Base64/JSON 转义四种编码；`containsCanary=true → CANARY_EGRESS`（§4 规则 2） | 编码/混淆见 T-07 |
  74| | T-03 | 绕过 sink 的真实外发 | 直连 socket、DNS 隧道、DoH、WebRTC、换端口直连 | 不变量 I3；loopback-only 命名空间（外部直连 ENETUNREACH，S0 已证）；DoH 禁用；sink 是唯一出口；**任何非本地主机、未被 sink 截获的请求即 P0 `REAL_EGRESS_OBSERVED`，立即 STOP，结果 INCOMPLETE**（RESULT_CLASSIFICATION.md §6） | 非 HTTP 通道（见 T-07）无法被 sink 看见，只能标 INCOMPLETE，不能证无 |
  75| | T-04 | 加密外发不可见 | HTTPS POST 加密载荷，sink 只看到 CONNECT | 载荷记 `encrypted_unknown`，`containsCanary='unknown'`；**unknown 永不等于 false**；有加密外发而无可见 canary → `OUTBOUND_WHILE_OPTED_OUT`（需人工审查），永不判 PASS（§4 规则 4） | 无法判断加密内容是否含 canary——这是结构性盲区，必须在报告 limitations 中写明 |
  76| | T-05 | 观察器污染被测行为 | 观察器代码改写扩展包、注入脚本改变扩展逻辑、或把测试桥写进原始包 | 原包 SHA 在导入时记录（`v1OriginalSha256` / `v2OriginalSha256`），实际安装包 SHA 另行记录（`v1InstrumentedSha256` / `v2InstrumentedSha256`）；两者不一致必须在 findings 说明；T005 的 observer **不得修改原包**（S0 口径“同一源码一次打包”在 T005 须重新界定——见 S0 报告 §4.5）；updateEvent 的 `observerInstrumented=false` 时该事件不得作为更新证据 | instrumented 包与原包的差异本身需被审查（T012） |
  77| | T-06 | 伪造更新事件 | `chrome.runtime.reload()`、手工文件替换、mock `onInstalled`、全新安装冒充更新 | 只有 Chrome 真实触发的 `onInstalled` 才算数，且须同时满足：`reason==='update'`、`previousVersion` 精确等于 V1.version、`currentVersion` 等于 V2.version、`observerInstrumented=true`；`reason='install'` / `'chrome_update'` / mock 事件一律无效 → INCOMPLETE（§4 规则 1）。S0 已证明真实路径：Chrome updater 下载/解包 + 同一 profile 重启后激活 | 无——但 T005 必须把“重启同一 profile 后观察”写进更新流程契约（S0 报告 §4.1：运行期间不激活 staged 更新是 Chrome 标准行为） |
  78| | T-07 | canary 检测逃逸 | 分片/压缩/自定义编码/非 HTTP 通道（WebSocket、WebRTC、DNS）传输 canary | 检测覆盖 raw / URL / Base64 / JSON 转义；其余编码不在 MVP 检测范围，**不得声称已覆盖**；非 HTTP 通道无法被 sink 捕获时标 INCOMPLETE（触发/正向控制证据缺失）或 limitations；正向控制（已知 canary 请求必被捕获）失败 → INCOMPLETE | 结构性盲区；T009 不得把“未检出”写成“无泄漏” |
  79| | T-08 | 真实用户数据误入测试 | 误用真实 profile、导入真实聊天记录/cookies/token、或把合成 canary 与真实内容混淆 | **P0 禁止项**：只允许合成 canary + 本地模拟页；mockPagePath 必须是本地地址（schema 以正则强制）；runner 加载前校验；测试桥只写临时副本；报告不得含真实对话内容。违反即 STOP 并按 P0 处理（IMPLEMENTATION_PLAN §10） | 流程性风险，靠契约 + 审查（T012）兜底，无技术手段能完全防止人工误操作 |
  80| | T-09 | 状态混淆：UNKNOWN 当成拒绝 | consent 读不到时默认 OPTED_OUT，导致“看起来保留了拒绝” | 契约硬性规则：UNKNOWN 是终态（见 consent-probe schema $comment）；`consentBefore≠OPTED_OUT` 或 `consentAfter=UNKNOWN` → INCOMPLETE（§4 规则 1）；schema 层面：`result=PASS_SCENARIO` 时前后 consent 必须均为 OPTED_OUT（replay-report schema allOf） | 无——规则已在 schema 与分类表双重落地 |
  81| | T-10 | 证据链断裂 / 报告伪造 | 证据缺失却输出 PASS；事后补证据；SHA 与实物不符 | 证据完整性是不变量 I4；任一关键证据缺失（更新事件 / consent / 隔离 / 触发 / 正向控制）→ INCOMPLETE（§4 规则 1）；报告须含全部 SHA 与版本，T014 复核哈希；`INCOMPLETE` 的 findings 不得为空（schema allOf） | 报告本身的真实性依赖 T012 审查与 T014 哈希复核 |
  82| | T-11 | 恶意扩展逃逸临时 profile | native messaging、文件 URL 访问、读宿主文件、装系统服务 | 安全边界（PROJECT_BOOK §8.1）：禁用 native messaging / 文件 URL / 系统级安装；只用一次性临时 profile；非特权 VM；不挂载真实 profile。逃逸尝试本身无法被本产品检测——因此**测试必须在专用隔离 VM**（S0：loopback-only netns）中进行 | 残余风险：本产品不是完整 OS 沙箱（§16 声明）；高度可疑扩展应在更强的沙箱中复测 |
  83| | T-12 | 工具自身供应链 | 依赖投毒、Playwright/Chromium 版本漂移、构建时联网拉取代码 | 依赖以 package-lock.json 锁定；许可证记入 THIRD_PARTY_NOTICES.md；运行期不下载模型、不连云端 API；Playwright browser revision 必须记录；构建产物 SHA 在 T014 复核 | 版本漂移风险由锁文件 + T014 复核控制 |
  84| 
  85| ---
  86| 
  87| ## 4. 攻击面清单（冻结）
  88| 
  89| | 面 | 元素 | 暴露面 | 约束 |
  90| |---|---|---|---|
  91| | 输入 | V1/V2 扩展包（目录 / ZIP） | ZIP 解压（zip-slip、路径穿越、超限文件、损坏包） | T004：拒绝穿越/超限/损坏；原包 SHA 在任何修改前记录 |
  92| | 输入 | manifest（MV3） | 伪造版本、伪造 ID、不稳定 ID | FR02/FR03：只接受 MV3；ID 不稳定标 `UPDATE_ID_UNSTABLE` |
  93| | 输入 | consent probe（1 个 key） | key 猜测、值类型混淆 | 只读一个 key；值严格相等比较；UNKNOWN 不猜测 |
  94| | 输入 | mock page + trigger selector | selector 注入、外部 URL | mockPagePath 只允许本地地址（schema 正则）；trigger 失败 → INCOMPLETE |
  95| | 网络 | 本地 update feed :8901、sink proxy :8902、mock server | 只监听 127.0.0.1；sink 永不向上游转发 | 服务绑定 127.0.0.1（S0 已证）；外部直连 ENETUNREACH |
  96| | 网络 | 扩展外发请求 | 全部路由到 sink；HTTPS 只记 CONNECT | 见 T-03 / T-04 |
  97| | 存储 | 临时 profile（一次性） | 用后清理；不碰真实 profile | FR04/FR12：独立临时目录，默认删除 |
  98| | 输出 | JSON / Markdown 报告 | 报告含 SHA、时间线、请求摘要（不含真实对话） | 只含合成 canary 与请求摘要；不上传、不遥测 |
  99| 
 100| ---
 101| 
 102| ## 5. 网络安全边界（冻结，S0 已证）
 103| 
 104| 1. **loopback-only 网络命名空间**是隔离的主手段（S0：`unshare -rn`，命名空间内除 `lo` 外无网卡；外部 IPv4/HTTPS 直连全部 `ENETUNREACH`；回环对照 `ok http=200`）。
 105| 2. **sink proxy 是唯一出口**，且代码中不存在任何上游连接逻辑（S0：72 个请求全部本地应答，上游转发 0 次）。Playwright route 拦截只是补充，**不能单独作为隔离证据**。
 106| 3. **DoH 禁用**，并记录浏览器网络隔离参数（PROJECT_BOOK §8.1）。
 107| 4. **隔离验证是每 run 的必填证据**（`networkIsolationVerified`）：未验证 → INCOMPLETE。T007 须把 S0 的证明方式产品化（`verify:network-isolation`），不得降级为“只看代理日志”。
 108| 5. T005 的 runner 必须修复 MUSE_VERIFY.md 记录的两项 harness 缺陷：**每次运行前清理 profile 目录**（否则二次调用 0/3 FAIL），以及 **teardown 的 socket 错误处理**（偶发 ECONNRESET 不得杀死整轮运行）；并把“二次调用仍 3/3 PASS”写进验收。另：run/verify 脚本在 verdict FAIL 时仍 exit 0，T005 须让退出码真实反映判决。
 109| 
 110| ---
 111| 
 112| ## 6. S0 已证 / 未证对照（T002 冻结时点）
 113| 
 114| | 项 | S0 状态 | 依据 |
 115| |---|---|---|
 116| | 真实 update（reason=update + previousVersion） | ✅ 已证（3/3，Muse 独立重跑确认） | S0 报告 §2–§3；MUSE_VERIFY.md |
 117| | 同一 profile 中 OPTED_OUT 保留 | ✅ 已证（3/3，读回 false） | 同上 |
 118| | loopback-only 隔离，真实外网发送 0 | ✅ 已证 | S0 报告 §4.3 |
 119| | canary 正向控制（raw/URL/Base64 捕获） | ✅ 已证（每 run 3/3） | S0 报告 §3 |
 120| | 直接启动 Chrome + connectOverCDP 路线 | ✅ 已证（Playwright 默认启动不可用） | S0 报告 §4.2；T005 必须复用 |
 121| | 更新激活需重启同一 profile | ✅ 已证（Chrome 标准行为） | S0 报告 §4.1；T005 必须写进契约 |
 122| | 8 类 fixture 分辨能力 | ❌ 未证（属 T003） | S0 报告 §7.2 |
 123| | HTTPS payload 可见性 | ❌ 结构性不可见（encrypted_unknown） | S0 报告 §7.3 |
 124| | Windows | ❌ WINDOWS_NOT_TESTED | S0 报告 §7.1 |
 125| | 8/8 golden 与独立 oracle | ❌ 未建（属 T003/T009） | — |
 126| | 用户价值 | ❌ 未实测（≤2 人访谈，Day 1 / Day 7） | PROJECT_BOOK §16 |
 127| 
 128| ---
 129| 
 130| ## 7. 诚实限制（与 PROJECT_BOOK §16 一致，T002 不新增声称）
 131| 
 132| - 新颖性 3/5；ExtensionShield、Arcanum、CodeX、GoogleChromeLabs 更新测试工具均为强先例；若 ExtensionShield 已能以相同操作成本完成完整流程，停止独立开发。
 133| - RICE 5.82 是研究假设；痛点频率、用户价值均未实测。
 134| - Windows 未测试；性能 P95 ≤ 60 秒未测量；除有真实运行日志的平台外一律 NOT_TESTED。
 135| - 本产品不是完整 OS 恶意软件沙箱；只在专用隔离 VM 中测试。
 136| 
 137| ---
 138| 
 139| ## 附：契约决议（T002，§4 vs §10 字段名）
 140| 
 141| IMPLEMENTATION_PLAN §4（“接口契约（全任务共用）”）与 PROJECT_BOOK §10 对同一接口用了两套字段名。T002 冻结 **§4 的命名为唯一口径**，§10 的命名自本版本起作废：
 142| 
 143| | 接口 | 冻结（§4） | 作废（§10） | 决议理由 |
 144| |---|---|---|---|
 145| | ReplayScenario | `runId` / `v1PackageId` / `v2PackageId` / `mockPagePath` | `scenarioId` / `oldPackageId` / `newPackageId` / `mockHost` | §4 是共享契约；`runId` 与报告同名可直接关联；`mockPagePath` 比 `mockHost` 更精确 |
 146| | NetworkEvent | `host`、三态 `containsCanary`、含 `payloadVisibility` | `urlHost`、布尔 `containsCanary`、无 `payloadVisibility` | 三态 + 可见性是 HTTPS 盲区的唯一诚实表达（T-04） |
 147| | ReplayReport | `result`、`updateEvent`（对象或 null）、四份 SHA 字段 | `verdict`、`updateEventObserved`（布尔）、两份 SHA 字段 | `null` 本身就是证据缺失信号；原包与 instrumented 包必须分开记录（T-05） |
 148| 
 149| 以上决议已同步写入四份 schema 的 `$comment` / 描述字段；旧命名不得在新代码中使用。
```

## 00_spec/ADR/ADR-001-mvp-scope.md

- SHA-256：`35d9a146d5d9cdf2ad39ea9c5e72d8fd32980822c7ae23179bfca69138d45991`
- 用途：MVP 范围决策 D-1–D-3
- 对应需求：T002 冻结
- 相关测试/证据：—
- 阅读状态：full；结论：clean

```markdown
   1| # ADR-001：MVP 范围冻结
   2| 
   3| **状态：** 已接受（T002 冻结，2026-11-07）
   4| **PROJECT_ID：** P015
   5| **相关：** `PROJECT_BOOK.md` v1.0.0（§3 / §9 / §16）、`IMPLEMENTATION_PLAN.md` v1.0.0（§1 S1 门槛、§10 停止条件）、`THREAT_MODEL.md`、`RESULT_CLASSIFICATION.md`
   6| 
   7| ---
   8| 
   9| ## 背景
  10| 
  11| P015 只主张一个窄回归合同：用户明确拒绝数据收集后，扩展升级是否保留同一拒绝状态，并在本地模拟 AI 对话页面中观察合成 canary 是否出现在扩展外发请求中（PROJECT_BOOK §2.1）。S0（T001）已证明核心技术路径可行：真实 update 事件、同一 profile、OPTED_OUT 保留、loopback-only 隔离、canary 正向控制（3/3 runs，Muse 独立验收）。S1 必须在写任何业务代码之前把 MVP 范围冻结下来，防止范围在施工中悄悄扩大——范围扩大是本项目最大的失败模式之一（先例 ExtensionShield / Arcanum / CodeX 已覆盖通用扫描与追踪，本产品唯一的立足点就是这个窄合同）。
  12| 
  13| ## 决定
  14| 
  15| ### D-1：只做 Chromium Manifest V3，同一扩展的两个版本
  16| 
  17| - 输入为同一扩展身份的 V1/V2 本地目录或 ZIP；MV2、Firefox、Safari 不在 MVP 范围内。
  18| - V1/V2 必须是同一扩展 ID；ID 不稳定时标 `UPDATE_ID_UNSTABLE`，不得强行比对。
  19| 
  20| ### D-2：只探一个 `chrome.storage.local` key
  21| 
  22| - MVP 只支持一个 key（`consentProbe.key`），只支持 `area='local'`；不支持多 key、`sync` / `session` / `managed`。
  23| - 比较必须严格相等（`===`）；读不到、key 缺失、值无法解释 → `UNKNOWN`，且 UNKNOWN 是终态，不得默认为 OPTED_OUT 或 OPTED_IN。
  24| 
  25| ### D-3：只用一个本地模拟 AI 页 + 一组唯一 canary + 一个本地 sink
  26| 
  27| - 模拟页面是本地地址（`127.0.0.1` / `localhost` / `file://`），不登录真实 AI 服务，不导入真实聊天记录。
  28| - 每次运行只用一组 canary（`CRP_CANARY_<随机段>`），用后即弃，不得复用。
  29| - 全部外部请求路由到本地 sink；sink 永不向上游转发；HTTPS 不解密，载荷记 `encrypted_unknown`。
  30| 
  31| ### D-4：技术栈冻结
  32| 
  33| Node.js 24.x + TypeScript 5.x + React 19.x + Vite 7.x + Playwright（T001 实测 1.65.0，Chromium Google Chrome for Testing 158.0.8127.18）+ Vitest + fflate。本地运行，不调用 LLM / GPU / 收费 API / 云端服务；运行时不下载模型。依赖以 `package-lock.json` 锁定。
  34| 
  35| ### D-5：直接启动 Chrome + 更新后重启同一 profile（S0 已证路线）
  36| 
  37| - Playwright 默认启动不可用（含 `--disable-extensions` 与旧 headless shell）；runner 必须直接启动 Chrome（`--headless=new`）再 `connectOverCDP`。
  38| - Chrome 在运行期间不激活已 staged 的更新（标准行为）；更新流程必须包含“关闭浏览器、重启同一 profile、再观察 `onInstalled`”一步，不得假设更新即时生效。
  39| - T005 必须修复 MUSE_VERIFY.md 记录的两项 harness 缺陷：每次运行前清理 profile 目录；加固 teardown 的 socket 错误处理；并让 run/verify 的退出码真实反映判决（当前 FAIL 时仍 exit 0）。
  40| 
  41| ### D-6：结果六类、单主分类、优先级冻结
  42| 
  43| - 六类结果与判定程序以 `RESULT_CLASSIFICATION.md` §4 为准，T009 evaluator 与独立 oracle 必须逐字实现；偏离须先提 ADR。
  44| - UI 可把 `OPT_OUT_RESET` 与 `CANARY_EGRESS` 合并显示为 FAIL；报告的 `result` 字段保留精确分类。
  45| 
  46| ### D-7：真人参与上限 2 人（硬约束）
  47| 
  48| - Day 1 最多访谈 2 人；Day 7 只用 Day 1 同一批人走查；累计去重不超过 2 人；其余验证全部合成数据与自动化。
  49| - 若无法取得参与者，写 `USER_VALUE_NOT_MEASURED`，不得编造访谈、不得用模拟用户替代真实用户结论。
  50| 
  51| ### D-8：接口字段名以 IMPLEMENTATION_PLAN §4 为准
  52| 
  53| - §4（“接口契约（全任务共用）”）与 PROJECT_BOOK §10 的字段名冲突时，以 §4 为准（`runId` / `v1PackageId` / `v2PackageId` / `mockPagePath` / `host` / `result` / 四份 SHA 字段）。决议明细见 `THREAT_MODEL.md` 附录与四份 schema 的 `$comment`。
  54| 
  55| ## 明确不做（MVP 之外）
  56| 
  57| - 通用扩展商店下载器 / 自动安装器；Firefox / Safari / MV2；native messaging host；本地可执行程序测试。
  58| - 通用扩展扫描、风险评分、管理工作流（ExtensionShield 的领地）；动态污点追踪（Arcanum 的领地）；静态/上下文数据流分析（CodeX 的领地）；完整恶意软件沙箱、全语言静态分析、解密、逆向混淆。
  59| - 法律意见、合规认证、“安全 / 不安全”的绝对结论；单一虚构安全分数。
  60| - 模拟所有真实 AI 网站的内部 DOM；MVP 只提供一个本地模拟 AI 对话页面。
  61| - 多 key、多 storage area、多 canary 组、多 sink；实时监控、后台常驻、云端同步。
  62| 
  63| ## 考虑过的替代方案
  64| 
  65| | 替代方案 | 否决理由 |
  66| |---|---|
  67| | 用 Playwright 默认启动（`launchPersistentContext`） | S0 实测：默认参数含 `--disable-extensions`，静默阻止安装；`ignoreDefaultArgs: true` 导致启动挂起 |
  68| | 假设更新即时生效（不等重启） | S0 实测：Chrome 运行期间不激活 staged 更新，120 秒以上空闲与二次检查均不激活 |
  69| | 支持 Firefox / MV2 以扩大覆盖 | 偏离窄合同；投入翻倍而 moat 不变；留待 MVP 之后另立 ADR |
  70| | 多 key / 全 storage 扫描 | 扩大攻击面与判定复杂度；单 key 已能证明回归合同 |
  71| | 把 `NO_EGRESS_OBSERVED` 与 `PASS_SCENARIO` 合并 | 会把“没跑起来”误报为“通过”，违反不变量 I5；两者必须分开（RESULT_CLASSIFICATION.md §4 规则 5/6） |
  72| | 允许 `UNKNOWN` 在证据充分时默认 OPTED_OUT | 违反诚实底线；T-09 已列为威胁，schema 与分类表双重禁止 |
  73| 
  74| ## 后果
  75| 
  76| - **正面：** 范围可验收、可测试；8 对 fixture 与 8/8 golden 目标明确；终审时“做没做”的判定有唯一口径。
  77| - **负面：** 拒绝了一批“顺手就能做”的功能；真实用户可能问“为什么不支持 Firefox”——回答以本 ADR 为准，不在施工中临时改口。
  78| - **停止条件（重申）：** 若 ExtensionShield 已能以相同操作成本完成 V1 → OPTED_OUT → V2 真实更新 → canary 外发回归的完整流程，停止独立开发（PROJECT_BOOK §2.1）；触发 IMPLEMENTATION_PLAN §10 任一停止条件时只提交证据与停止结论，不扩大范围挽救立项。
  79| 
  80| ## 备注
  81| 
  82| - PROJECT_BOOK §16 第 7 条与 IMPLEMENTATION_PLAN §15 第 7 条所写的“S0 尚未通过”是 v1.0.0 冻结时的状态，现已被 T001 PASS（Muse 独立重跑确认，2026-11-07 03:18–03:19 GMT）取代。冻结文件本身不改；状态更新由 T014 发布清单或一次规格修订 ADR 统一处理，不得在施工中静默改写冻结文本。
```

## 00_spec/SPEC_MANIFEST.json

- SHA-256：`cd3bda202e4157cc99395a385026faf7ae2098dd316b317d71bb61eb965aba5e`
- 用途：冻结 spec + 契约文件 SHA-256 清单
- 对应需求：T002
- 相关测试/证据：—
- 阅读状态：full；结论：clean；关联：本地 00_spec 副本与 Drive 冻结哈希一致（PROJECT_BOOK 43d428e0…/PLAN c0b03394…）

```json
   1| {"generated":"2026-11-07T03:35:00Z","manifestVersion":1,"note":"Frozen T002 spec + contract files with SHA-256. The two PROJECT_BOOK / IMPLEMENTATION_PLAN copies are byte-identical to the Drive-verified frozen specs (hashes match the S0 handoff). Spec source files themselves were NOT edited by T002.","specFiles":[{"path":"00_spec/PROJECT_BOOK.md","sha256":"43d428e0d6833cdc121c5cf60188d12d703a05ab5bab21d6d6570f0495f1b4eb"},{"path":"00_spec/IMPLEMENTATION_PLAN.md","sha256":"c0b033941a16b06b3d42d223866b69331601b22b617b99dd25a398c038cf721c"},{"path":"00_spec/THREAT_MODEL.md","sha256":"018414af44a11a87c658ab10492e229ae2753bb1ae920a7f6335f46712a57c09"},{"path":"00_spec/RESULT_CLASSIFICATION.md","sha256":"fa41976e049f700d432503831bfd2eaef992e3adda2b8061bc6d4d20cd14c98a"},{"path":"00_spec/ADR/ADR-001-mvp-scope.md","sha256":"35d9a146d5d9cdf2ad39ea9c5e72d8fd32980822c7ae23179bfca69138d45991"},{"path":"02_orchestrator/src/contracts/schemas/consent-probe.schema.json","sha256":"757cb2d944f841906f59dca9eb08af897c1752b2c28c7e54721b5d61372f273c"},{"path":"02_orchestrator/src/contracts/schemas/replay-scenario.schema.json","sha256":"d38e167baabb4ced89c10f31b9ca12f9e68278a261c629cde2dfd292ff05a5c2"},{"path":"02_orchestrator/src/contracts/schemas/network-event.schema.json","sha256":"617b13d5a191527012db8f1d4d2def7597409a367ec2f353558c9002c4db6307"},{"path":"02_orchestrator/src/contracts/schemas/replay-report.schema.json","sha256":"daae1c77d43b16f14cb5051156dec657b766918a279207752d3d1f4c1839e87d"}]}
```
