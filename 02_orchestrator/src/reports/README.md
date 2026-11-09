# P015-T010 报告序列化（02_orchestrator/src/reports/）

## 模块

| 文件 | 说明 |
|---|---|
| `report-serializer.mjs` | 唯一实现：`displayStatus`（§7 展示映射）、`assertReportShape`（冻结 schema 的结构镜像）、`parseReportText`、`toJson`、`toMarkdown`、`summarizeReport`。纯函数，无依赖。 |
| `report-serializer.d.mts` | 同上模块的 TypeScript 类型声明，供 `01_app` 的 tsc 使用。 |
| `test-report-schema.cjs` | 验收脚本（`npm run test:report-schema`）：8 份 frozen golden + 1 份合成 NO_EGRESS_OBSERVED 报告的 JSON/Markdown 往返、冻结 schema（Ajv 2020 strict）的完整校验、展示映射、负例拒绝。 |
| `index.cjs` | CJS 入口（Node 端 `require` 用；动态 import .mjs 后转发）。 |

## 设计决策（为什么是纯 ESM .mjs）

同一份实现必须同时被两处使用：

1. Node 端验收（`test:report-schema`，CJS 脚本经动态 `import()` 调用）；
2. 浏览器端 React 应用（Vite 构建）。

若实现依赖 `fs` 或 Ajv，浏览器构建会失败；若写两份实现，会漂移。因此 serializer
本身零依赖，只做：结构镜像校验、JSON/Markdown 生成、展示映射。

**校验分层（诚实说明）：**

- `assertReportShape` 是冻结 schema 的结构镜像（必填字段、枚举、格式、
  RESULT_CLASSIFICATION.md §5 跨字段规则），用于序列化入口与浏览器端文件
  加载时的快速拒绝。
- 完整 Ajv 2020 strict 校验由 Node 端 `test:report-schema` 用 T002 的
  `loadSchemas` 对 serializer 的每份输出执行；浏览器端 `01_app/src/lib/api.ts`
  同样用 Ajv（直接 import 冻结 schema JSON）对用户加载的文件做完整校验。
- 本模块不替代 Ajv，只是不依赖它。

## 展示映射（RESULT_CLASSIFICATION.md §7，冻结）

- `PASS_SCENARIO` → “通过”，附“仅限本次测试场景”。
- `OPT_OUT_RESET` / `CANARY_EGRESS` → 合并显示 “失败 FAIL”（报告的 `result`
  字段本身永远保留精确分类）。
- `OUTBOUND_WHILE_OPTED_OUT` → “需人工审查”，永不判通过。
- `NO_EGRESS_OBSERVED` → “未观察到外发”，附“不是安全证明”，不得显示为通过/安全。
- `INCOMPLETE` → “未完成”，必须展示 `findings`（缺失的证据清单）。

## 绝不做的事

- 不产生任何“安全分数”或单一风险评分。
- 不推断报告之外的结论；Markdown 只写报告已有的证据。
- HTTPS 事件的载荷一律写“内容不可见（TLS 未解密）”，不得解读为“没有 canary”。
- 结构校验失败的报告拒绝序列化（抛错），绝不输出伪造报告。
