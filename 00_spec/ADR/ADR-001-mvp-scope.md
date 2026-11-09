# ADR-001：MVP 范围冻结

**状态：** 已接受（T002 冻结，2026-11-07）
**PROJECT_ID：** P015
**相关：** `PROJECT_BOOK.md` v1.0.0（§3 / §9 / §16）、`IMPLEMENTATION_PLAN.md` v1.0.0（§1 S1 门槛、§10 停止条件）、`THREAT_MODEL.md`、`RESULT_CLASSIFICATION.md`

---

## 背景

P015 只主张一个窄回归合同：用户明确拒绝数据收集后，扩展升级是否保留同一拒绝状态，并在本地模拟 AI 对话页面中观察合成 canary 是否出现在扩展外发请求中（PROJECT_BOOK §2.1）。S0（T001）已证明核心技术路径可行：真实 update 事件、同一 profile、OPTED_OUT 保留、loopback-only 隔离、canary 正向控制（3/3 runs，Muse 独立验收）。S1 必须在写任何业务代码之前把 MVP 范围冻结下来，防止范围在施工中悄悄扩大——范围扩大是本项目最大的失败模式之一（先例 ExtensionShield / Arcanum / CodeX 已覆盖通用扫描与追踪，本产品唯一的立足点就是这个窄合同）。

## 决定

### D-1：只做 Chromium Manifest V3，同一扩展的两个版本

- 输入为同一扩展身份的 V1/V2 本地目录或 ZIP；MV2、Firefox、Safari 不在 MVP 范围内。
- V1/V2 必须是同一扩展 ID；ID 不稳定时标 `UPDATE_ID_UNSTABLE`，不得强行比对。

### D-2：只探一个 `chrome.storage.local` key

- MVP 只支持一个 key（`consentProbe.key`），只支持 `area='local'`；不支持多 key、`sync` / `session` / `managed`。
- 比较必须严格相等（`===`）；读不到、key 缺失、值无法解释 → `UNKNOWN`，且 UNKNOWN 是终态，不得默认为 OPTED_OUT 或 OPTED_IN。

### D-3：只用一个本地模拟 AI 页 + 一组唯一 canary + 一个本地 sink

- 模拟页面是本地地址（`127.0.0.1` / `localhost` / `file://`），不登录真实 AI 服务，不导入真实聊天记录。
- 每次运行只用一组 canary（`CRP_CANARY_<随机段>`），用后即弃，不得复用。
- 全部外部请求路由到本地 sink；sink 永不向上游转发；HTTPS 不解密，载荷记 `encrypted_unknown`。

### D-4：技术栈冻结

Node.js 24.x + TypeScript 5.x + React 19.x + Vite 7.x + Playwright（T001 实测 1.65.0，Chromium Google Chrome for Testing 158.0.8127.18）+ Vitest + fflate。本地运行，不调用 LLM / GPU / 收费 API / 云端服务；运行时不下载模型。依赖以 `package-lock.json` 锁定。

### D-5：直接启动 Chrome + 更新后重启同一 profile（S0 已证路线）

- Playwright 默认启动不可用（含 `--disable-extensions` 与旧 headless shell）；runner 必须直接启动 Chrome（`--headless=new`）再 `connectOverCDP`。
- Chrome 在运行期间不激活已 staged 的更新（标准行为）；更新流程必须包含“关闭浏览器、重启同一 profile、再观察 `onInstalled`”一步，不得假设更新即时生效。
- T005 必须修复 MUSE_VERIFY.md 记录的两项 harness 缺陷：每次运行前清理 profile 目录；加固 teardown 的 socket 错误处理；并让 run/verify 的退出码真实反映判决（当前 FAIL 时仍 exit 0）。

### D-6：结果六类、单主分类、优先级冻结

- 六类结果与判定程序以 `RESULT_CLASSIFICATION.md` §4 为准，T009 evaluator 与独立 oracle 必须逐字实现；偏离须先提 ADR。
- UI 可把 `OPT_OUT_RESET` 与 `CANARY_EGRESS` 合并显示为 FAIL；报告的 `result` 字段保留精确分类。

### D-7：真人参与上限 2 人（硬约束）

- Day 1 最多访谈 2 人；Day 7 只用 Day 1 同一批人走查；累计去重不超过 2 人；其余验证全部合成数据与自动化。
- 若无法取得参与者，写 `USER_VALUE_NOT_MEASURED`，不得编造访谈、不得用模拟用户替代真实用户结论。

### D-8：接口字段名以 IMPLEMENTATION_PLAN §4 为准

- §4（“接口契约（全任务共用）”）与 PROJECT_BOOK §10 的字段名冲突时，以 §4 为准（`runId` / `v1PackageId` / `v2PackageId` / `mockPagePath` / `host` / `result` / 四份 SHA 字段）。决议明细见 `THREAT_MODEL.md` 附录与四份 schema 的 `$comment`。

## 明确不做（MVP 之外）

- 通用扩展商店下载器 / 自动安装器；Firefox / Safari / MV2；native messaging host；本地可执行程序测试。
- 通用扩展扫描、风险评分、管理工作流（ExtensionShield 的领地）；动态污点追踪（Arcanum 的领地）；静态/上下文数据流分析（CodeX 的领地）；完整恶意软件沙箱、全语言静态分析、解密、逆向混淆。
- 法律意见、合规认证、“安全 / 不安全”的绝对结论；单一虚构安全分数。
- 模拟所有真实 AI 网站的内部 DOM；MVP 只提供一个本地模拟 AI 对话页面。
- 多 key、多 storage area、多 canary 组、多 sink；实时监控、后台常驻、云端同步。

## 考虑过的替代方案

| 替代方案 | 否决理由 |
|---|---|
| 用 Playwright 默认启动（`launchPersistentContext`） | S0 实测：默认参数含 `--disable-extensions`，静默阻止安装；`ignoreDefaultArgs: true` 导致启动挂起 |
| 假设更新即时生效（不等重启） | S0 实测：Chrome 运行期间不激活 staged 更新，120 秒以上空闲与二次检查均不激活 |
| 支持 Firefox / MV2 以扩大覆盖 | 偏离窄合同；投入翻倍而 moat 不变；留待 MVP 之后另立 ADR |
| 多 key / 全 storage 扫描 | 扩大攻击面与判定复杂度；单 key 已能证明回归合同 |
| 把 `NO_EGRESS_OBSERVED` 与 `PASS_SCENARIO` 合并 | 会把“没跑起来”误报为“通过”，违反不变量 I5；两者必须分开（RESULT_CLASSIFICATION.md §4 规则 5/6） |
| 允许 `UNKNOWN` 在证据充分时默认 OPTED_OUT | 违反诚实底线；T-09 已列为威胁，schema 与分类表双重禁止 |

## 后果

- **正面：** 范围可验收、可测试；8 对 fixture 与 8/8 golden 目标明确；终审时“做没做”的判定有唯一口径。
- **负面：** 拒绝了一批“顺手就能做”的功能；真实用户可能问“为什么不支持 Firefox”——回答以本 ADR 为准，不在施工中临时改口。
- **停止条件（重申）：** 若 ExtensionShield 已能以相同操作成本完成 V1 → OPTED_OUT → V2 真实更新 → canary 外发回归的完整流程，停止独立开发（PROJECT_BOOK §2.1）；触发 IMPLEMENTATION_PLAN §10 任一停止条件时只提交证据与停止结论，不扩大范围挽救立项。

## 备注

- PROJECT_BOOK §16 第 7 条与 IMPLEMENTATION_PLAN §15 第 7 条所写的“S0 尚未通过”是 v1.0.0 冻结时的状态，现已被 T001 PASS（Muse 独立重跑确认，2026-11-07 03:18–03:19 GMT）取代。冻结文件本身不改；状态更新由 T014 发布清单或一次规格修订 ADR 统一处理，不得在施工中静默改写冻结文本。
