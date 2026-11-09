# P015-T007 network tests

**任务：** T007（S2）——egress sink / 网络隔离 / CDP 归因的测试与验证脚本。

## 脚本

| 文件 | 命令 | 说明 |
|---|---|---|
| `test-network.cjs` | `npm run test:network` | 单元测试（canary 编码、sink 行为、转换器归因、P0 守卫、隔离纯函数、源码扫描）+ 一段 live CDP 归因测试（真实 Chrome：页面 fetch 归因为 page，SW fetch 归因为 extension） |
| `verify-network-isolation.cjs` | `npm run verify:network-isolation` | 在 `unshare -rn` 的 loopback-only 命名空间内跑六项隔离检查，写 `07_evidence/t007/isolation/network-isolation-proof.txt` |
| `test-egress-positive-control.cjs` | `npm run test:egress-positive-control` | 正向控制：已知 canary 请求（raw / url / base64 / json-escaped 四种编码）必被产品 sink 捕获，CONNECT 记日志 + 403，全部事件过冻结 schema |

退出码：0 = PASS，1 = FAIL，2 = 用法错误。

## OS/VM 级隔离机制（本目录的测试所依赖的）

- **命名空间**：`unshare -rn` 创建 loopback-only 网络命名空间（除 `lo` 外无网卡）。`verify-network-isolation.cjs` 入口先调 T005 launcher 的 `ensureLoopbackNetns`，不在命名空间内时自动 re-exec。
- **探针**：外部直连用 TEST-NET-3 `203.0.113.1:80`（RFC 5737，永不可达）与 `example.com:443`，必须失败（ENETUNREACH）；回环对照 `127.0.0.1` 必须 200，证明探针本身工作。
- **sink 是唯一出口**：产品 sink 监听 127.0.0.1，代码中不存在任何上游连接逻辑（源码扫描强制 + 运行计数 `upstreamAttempts === 0` 双重核对）。
- **DoH**：命名空间内无 DNS、无外部路由，DoH 无处可去；产品不声称在 Chrome 内禁用 DoH，只声称命名空间使其无效（见 `07_evidence/t007/KNOWN_LIMITATIONS.md`）。

## 与其他任务的边界

- 只读依赖：冻结 schema（`02_orchestrator/src/contracts/`）、T005 runner/launcher（`03_runner/`，只 import、不修改）、T003 夹具（`04_fixtures/F01`，live 测试用 `--load-extension` 加载其 v1 目录，不改夹具）。
- 不改：`s0/`（冻结）、`04_fixtures/`、`02_orchestrator/src/contracts/`、consent probe、UI、evaluator。
