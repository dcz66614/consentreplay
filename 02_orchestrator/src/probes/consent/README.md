# ConsentProbe — P015-T006

产品同意探针：读取一个 `chrome.storage.local` key，派生三态同意值
`OPTED_OUT` / `OPTED_IN` / `UNKNOWN`。

## 冻结契约

- 配置 shape：`02_orchestrator/src/contracts/schemas/consent-probe.schema.json`
  （T002 冻结）。只支持 `area: 'local'`、一个 key、`optedOutValue` 为
  boolean | string | number。配置校验直接用该 schema（Ajv 2020 strict，
  与 T002 `load-schemas.cjs` 相同的实例选项），不手写第二份规则。
- 派生规则（schema `$comment`、RESULT_CLASSIFICATION.md §2、ADR-001 D-2、
  THREAT_MODEL.md T-09）：
  - `storage.local[key]` 严格等于 `optedOutValue`（`===`）→ `OPTED_OUT`
  - key 存在、值可读、类型在 boolean|string|number 之列，但不等于
    `optedOutValue` → `OPTED_IN`
  - key 缺失、读取抛错、值类型不在 boolean|string|number 之列 → `UNKNOWN`
  - 比较严格相等，不做真值 / falsy 宽松比较。`UNKNOWN` 是终态，本模块
    内任何路径都不会把它改写为 `OPTED_OUT` / `OPTED_IN`。

## API（`index.cjs` / `consent-probe.cjs`）

| 导出 | 说明 |
|---|---|
| `validateProbeConfig(config)` | 对冻结 schema 校验，返回 `{ valid, errors }`；坏输入不抛错 |
| `deriveConsentState(config, read)` | 纯函数。`read` 为 `{ present, value }`（launcher `readStorageValue` 的形状）或 `{ error }`；返回 `{ state, reason, present, rawValue, rawType }` |
| `snapshotFromRead(config, read, phase)` | 纯快照构造器，`phase` 只能是 `'before'` / `'after'` |
| `readConsent(sw, config)` | 在 service worker 上下文读 key。缺 key / 读失败 / 值无法解释 → `UNKNOWN`，不抛错；只在 worker 参数本身无效时抛 `TypeError` |
| `writeOptOut(sw, config)` | 写入 opt-out 值并读回验证为 `OPTED_OUT`；失败抛 `ConsentProbeError PROBE_SETUP_FAILED`（场景建不起来必须在 setup 大声失败） |
| `removeConsentKey(sw, config)` | 删 key 并验证已删；失败抛 `PROBE_SETUP_FAILED`（测试辅助：造出真实的 key-missing UNKNOWN） |
| `snapshotConsent(sw, config, phase)` | 读 + 快照，返回 JSON 可序列化的快照（含精确 key / optedOutValue / rawValue / rawType，供 key/value 精确对照） |
| `createProbe(config)` | 校验一次后返回绑定方法 `{ config, read, write, remove, snapshot }`；非法配置抛 `PROBE_INVALID_CONFIG` |
| `ConsentProbeError` | `code` 为 `PROBE_INVALID_CONFIG` / `PROBE_INVALID_PHASE` / `PROBE_SETUP_FAILED` |
| `CONSENT_STATES` | `['OPTED_OUT', 'OPTED_IN', 'UNKNOWN']` |

## 范围（MVP 冻结）

只支持一个 key、`area: 'local'`。不支持多 key、`sync` / `session` /
`managed`（IMPLEMENTATION_PLAN §4.1、§5 T006 失败回退）。

## 与 runner 的关系

本模块是 runner 场景脚手架（`03_runner/src/chromium/chrome-launcher.cjs`
的 `readStorageValue` / `writeStorageValue`，其头注释写明由 T006 探针
替换）的产品替代品。T006 不改 runner；由后续任务把 runner 接到本模块。

## 测试

- `npm run test:unit -- consent`：纯派生 + 配置校验 + mock service
  worker（74 项，无真实浏览器）。
- `npm run test:integration -- consent-snapshot`：真实 Chrome + 真实
  T003 夹具（F01 保留、F07 删 key；三态在真实 service worker 上下文
  验证）。证据见 `07_evidence/t006/runs/`。
- 两个命令经 `test:unit` / `test:integration` 的 dispatcher 加法分支
  接入（分支只转发，不改 importer / update 的现有行为；回归见
  `07_evidence/t006/TEST_LOGS/`）。

## 已知限制

见 `07_evidence/t006/KNOWN_LIMITATIONS.md`。
