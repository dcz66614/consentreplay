# P015 ConsentReplay · 同意回归台

AI 浏览器扩展隐私选择回归实验室：验证用户拒绝遥测（opt-out）的选择在扩展更新后是否保留，并用合成 AI 对话 canary 检测外发尝试。本地运行，不上传数据。

- 方向：见 `PROJECT_BOOK.md`；实施计划：见 `IMPLEMENTATION_PLAN.md`。
- 判定规则：见 `00_spec/RESULT_CLASSIFICATION.md`；架构决策：见 `00_spec/ADR/`。
- 状态：终审 R1 FAIL 后修复中（P1-FR1 已修，P1-FR2 修修复中）；未 ACCEPTED。

## 场景 CLI（正式执行入口，FIX-FR2）

UI 只准备场景配置，不执行回放。拿 UI 导出的场景 JSON 跑一次真实回放并出报告：

```bash
npm run replay:scenario -- <scenario.json> [--evidence-dir <dir>] [--key-pem <path>]
```

- `<scenario.json>`：UI 导出的场景 JSON（runId、v1PackageId、v2PackageId、consentProbe、mockPagePath、canaryText、triggerSelector?、maxRunSeconds）。
- 字段映射（唯一口径，见 `01_app/src/lib/scenario.ts` 的 `SCENARIO_TO_RUNNER_MAP` 与 ADR-005）：v1PackageId/v2PackageId 按本地路径解析（先相对场景文件所在目录，再相对工作目录）；consentProbe.key → consentKey；consentProbe.optedOutValue → optedOutValue；canaryText → canary；maxRunSeconds 为每阶段超时上限。
- 产物（在 evidence 目录，默认 `07_evidence/scenario-runs/<runId>-<时间戳>/`）：`run-report.json`（runner 原始记录）、`report.json`（`consentreplay.report/1` 判定报告）、`report.md`（同报告的 Markdown）、`cli-summary.json`（场景映射、浏览器版本、结果、退出原因）。
- 退出码：0 = 已产出分类报告（非 INCOMPLETE；CANARY_EGRESS 等同样为 0——检测成功，是被测扩展没通过回归）；1 = INCOMPLETE / 判定失败 / P0；2 = 用法或校验错误（不启动回放）。
- 限制（诚实说明）：triggerSelector 只记录不执行（runner 只做页面加载触发）；mockPagePath 只校验本地地址并记录，runner 固定使用内置 S0 模拟页面；仅支持预插桩包（ADR-003）。

## 常用命令

```bash
npm run lint                    # importer 静态检查
npm run typecheck               # UI 类型检查
npm run test:unit               # 单元测试
npm run test:fixtures           # 8 对 fixture 静态 + live 检查（F01–F09）
npm run test:integration        # runner 集成测试
npm run test:network-isolation # 网络隔离验证
npm run test:e2e                # mock-page E2E
npm run build                   # 构建 UI
npm run verify                  # 静态 + 单元门（无浏览器）
npm run test:golden             # golden 判定
npm run test:oracle             # 独立 oracle 一致性
npm run verify:classification  # 分类边界与三方一致性
npm run test:fault-injection   # 故障注入（含 F-I22–F-I25）
npm run test:e2e-full-chain    # 全链 E2E（11 次真实回放）
npm run test:scenario-cli      # 场景 CLI 端到端（自定义合成包闭环）
npm run verify:update-event -- --repeat=3   # 真实更新事件 3 次重复
```

干净副本复现需两步安装：`npm ci` + `npm --prefix 01_app ci`（根 package.json 无 workspaces）。

## 目录

- `00_spec/`：冻结规格、威胁模型、判定规则、ADR。
- `01_app/`：React/Vite 报告查看与场景准备界面。
- `02_orchestrator/`：importer、probe、network、evaluator、报告序列化。
- `03_runner/`：Chromium 回放 runner 与场景 CLI。
- `04_fixtures/`：F01–F09 合成扩展对（冻结）。
- `05_tests/`：oracle、E2E、故障注入、网络隔离测试。
- `06_review/`：独立审查材料（REVIEW_INDEX、REVIEW_PACK）。
- `07_evidence/`：各任务证据（s0、t002–t014、fix-fr1、fix-fr2）。
- `08_release/`：T014 冻结发布包（重新冻结前请勿改动）。
