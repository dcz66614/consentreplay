# ADR-005 — 场景 CLI：UI 导出的场景 JSON 到真实回放的正式入口

- **状态：** 已接受（FIX-FR2，2026-11-07）
- **背景：** 终审 R1 P1-FR2：UI 能导出场景 JSON，但没有正式入口能拿着它跑一次真实回放、出报告；且 UI 与 runner 的字段名不一致（v1PackageId/v2PackageId 对 v1Path/v2Path、consentProbe.key 对 consentKey、consentProbe.optedOutValue 对 optedOutValue、canaryText 对 canary、无 evidenceDir 对必须提供 evidenceDir）。R1 要求“修复可以保持很小，不应扩大成新的平台”。
- **相关：** R1 报告 `~/workspace/P015_R1_VERDICT.md` §四 P1-FR2、§八；`01_app/src/lib/scenario.ts`（SCENARIO_TO_RUNNER_MAP）；`03_runner/src/chromium/replay-scenario.cjs`；IMPLEMENTATION_PLAN §4.2（冻结契约）；ADR-002（live 接线）、ADR-003（仅支持预插桩包）、ADR-004（canary 优先于 host 规则）。

## D-1 正式入口：`npm run replay:scenario -- <scenario.json>`

只做一件事：场景 JSON → 校验 → 字段映射 → `runReplay()` 真实回放 → `evaluate()` 判定 → `consentreplay.report/1` JSON + Markdown。不新增平台、不接 UI 一键回放（UI 仍不执行回放，见 D-7）。

## D-2 字段映射表（唯一口径）

| UI 场景字段 | runReplay() 参数 | 说明 |
|---|---|---|
| runId | runId | 原样 |
| v1PackageId | v1Path | 见 D-3 |
| v2PackageId | v2Path | 见 D-3 |
| consentProbe.key | consentKey | 原样 |
| consentProbe.optedOutValue | optedOutValue | 原样（boolean/string/number） |
| canaryText | canary | 原样；须符合 schema 的 `^CRP_CANARY_[A-Za-z0-9+/_-]+$` |
| maxRunSeconds | timeouts.installMs / stagedMs / updateMs | 见 D-4 |
| （无 UI 字段） | evidenceDir | CLI 默认 `07_evidence/scenario-runs/<runId>-<stamp>/`，`--evidence-dir` 可覆盖 |
| triggerSelector | （仅记录） | 见 D-5 |
| mockPagePath | （仅记录） | 见 D-5 |

映射表同时写在 `scenario.ts` 的 `SCENARIO_TO_RUNNER_MAP` 与 CLI 的 `--help` 中，三处必须一致。

## D-3 v1PackageId / v2PackageId：按本地路径解析

冻结 schema 称这两个字段为“包 ID（content hash 或导入后分配的包 ID）”，但向导实际收集的是文件系统路径（标签“V1/V2 包路径”，占位符 `/tmp/ext-v1 或 ext-v1.zip`）。决议：CLI 按本地路径解析——先相对场景文件所在目录，再相对工作目录；不存在时明确报错并列出尝试过的位置。裸 content-hash ID 不被接受（它不是路径）。冻结 schema 本身不改写（T002 冻结）；这一偏差记录在本 ADR 与 `scenario.ts` 头注释中，留待未来 schema 修订时统一。

目录输入的 key 解析：`--key-pem` 优先；否则依次找 `<v1dir>/key.pem`、`<v1dir 的父目录>/key.pem`（fixture 布局：key.pem 与 v1/、v2/ 并列）、v2 侧同样两处。v1 与 v2 解析到不同 key 时拒绝（同一对包共享一个身份）。CRX/ZIP 输入自带身份，不需要 key；目录输入找不到 key 时在启动 Chrome 前明确报错。

## D-4 maxRunSeconds：每阶段上限，不做整轮 wall-clock 强杀

`maxRunSeconds`（schema 1–600）映射为三个阶段超时各 `maxRunSeconds × 1000` 毫秒（install / staged / update 每阶段单独封顶）。不做整轮 wall-clock 强杀：`runReplay()` 没有取消接口，中途杀进程会泄漏 Chrome 与临时 profile。最坏总时长约为 3×maxRunSeconds 加收尾开销，已在 CLI 输出中明示。CLI 接受 schema 的 1–600 范围（不沿用 UI 更严的 10–600——UI 导出的场景恒在 10–600 内；手写 1–9 秒的场景会被接受但几乎必然 INCOMPLETE，属使用者自担）。

## D-5 triggerSelector 与 mockPagePath：只记录，不假装执行

- `triggerSelector`：CLI 接受并记录；runner 目前只做页面加载触发（P2-03 已知限制），不执行元素动作。CLI 输出与 cli-summary.json 中明示这一点；不得静默忽略。
- `mockPagePath`：CLI 先把向导的裸 host[:port] 形式（`127.0.0.1`、`127.0.0.1:8901`）规范化为 schema 要求的 URL 形式（`http://<host>/mock-ai.html`）再做 schema 校验，原始值与规范化值都记入 cli-summary.json；非本地地址直接拒绝。规范化后的值仍只用于记录——runner 目前固定使用内置 S0 模拟页面（P2-03），不按该字段选页。

## D-6 退出码语义

- `0`：已产出分类报告，且结果不是 INCOMPLETE。注意：CANARY_EGRESS / OPT_OUT_RESET / OUTBOUND_WHILE_OPTED_OUT 同样 exit 0——检测成功了，是被测扩展没通过回归，不是工具失败；调用方须读打印的结果（与 cli-summary.json 的 `result`）分支。
- `1`：INCOMPLETE（没测成）、evaluate/序列化失败、P0 REAL_EGRESS_OBSERVED、无报告。
- `2`：用法或校验错误（场景文件缺失、JSON 非法、schema 不通过、字段缺失/类型错误、路径不存在、v1 与 v2 相同等）；此时不启动任何回放。

校验失败必须在启动 Chrome 前发生并给出可定位的错误（字段名 + 原因 + 尝试过的位置）。

## D-7 不做：UI 一键回放

R1 提到“若继续坚持项目书中的一键 UI 回放流程，还需要增加本地调用入口”。本次不做：浏览器内页面无法直接调用本地 runner（需额外本地服务/桥接，是新平台面）。UI 保持“只准备场景配置，不执行回放”的诚实边界，提示文案改为写明真实 CLI 命令。

## D-8 canary 复用不追踪

Schema 要求每次运行重新生成 canary、禁止复用上一次的。CLI 无运行历史存储，无法核查复用；它原样使用场景给定的 canaryText。复用核查留待未来（如需，可在 evidence 目录维护已用 canary 清单）。UI 的“生成”按钮每次产生新随机 canary，正常使用即满足要求。
