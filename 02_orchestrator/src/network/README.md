# P015-T007 network module — EgressProxyAndSink / NetworkIsolationVerifier / CdpInitiatorAttributor

**任务：** T007（S2）——捕获可观察 HTTP 请求，记录 HTTPS CONNECT 元数据，证明真实外网出站为零。

## 模块

| 文件 | 导出 | 职责 |
|---|---|---|
| `canary.cjs` | `canaryForms` / `detectCanary` / `bodySha256` | canary 四种编码检测（raw / url / base64 / json-escaped），纯函数 |
| `egress-sink.cjs` | `EgressProxyAndSink` | 产品 egress sink proxy：127.0.0.1 只监听，HTTP 本地 200 应答，CONNECT 记日志 + 403、无隧道，永不向上游转发 |
| `network-events.cjs` | `toNetworkEvents` / `detectRealEgress` / `classifyInitiator` | sink/server 日志 → 冻结 network-event schema 的 NetworkEvent；CDP 归因感知的 host 规则排除；P0 `REAL_EGRESS_OBSERVED` 守卫 |
| `cdp-attributor.cjs` | `CdpInitiatorAttributor` | raw CDP WebSocket 归因：给每个 page / service_worker target 启用 Network 域，记录 `Network.requestWillBeSent` 的 initiator，区分 extension / page / unknown |
| `isolation-verifier.cjs` | `NetworkIsolationVerifier` | OS/VM 级隔离验证：仅 lo 网卡、外部直连失败、回环对照成功、sink 零上游（运行计数 + 源码扫描）、sink 是真实 egress 路径 |

## 关键设计决策（有证据支撑）

1. **sink 永不向上游转发是构造性保证，不是配置。** `egress-sink.cjs` 中不存在任何 upstream 连接代码；测试用源码扫描强制执行（`scanSinkSourceForUpstreamCode`），运行期再核对 `upstreamAttempts === 0`。
2. **缺陷 #2 的根因修复在 sink 本身。** 冻结的 `s0/server.cjs` 把原始 CONNECT socket 交给 handler 时没挂 `'error'` listener，Chrome 被杀时中途掐断的 CONNECT 一重置就杀死整个进程。T005 只能加进程级兜底（s0 已冻结）。本模块的每个 socket（请求、响应、CONNECT 客户端、server 连接）在创建时就挂 `'error'` 监听，重置记入 `socketErrors`（证据，永不静默），sink 继续服务。
3. **host 规则的误归因缺口用 CDP initiator 关闭。** T005 的 `convertNetworkEvents` 按 host 排除 Chrome 内部流量；扩展主动请求 `clients2.google.com` 会被静默丢弃。本模块的 `toNetworkEvents` 在有 CDP 归因记录证明请求由扩展或页面发起时，**不执行** host 排除；无归因记录时仍用 host 规则（并把排除项留在 `excluded` 里可审计）。“无记录”永远判 `unknown`，不冒充浏览器来源。
4. **直接观测到的 canary 证据优先于 host 规则（FIX-FR1，ADR-004）。** sink 记录带 canary 标志（raw / url / base64 / base64url / json-escaped 任一）的请求，即使目标在 `CHROME_INTERNAL_HOSTS` 且无 CDP 归因记录，也**永不**被 host 规则排除——“无归因记录”不是“请求来自 Chrome”的证据；丢弃它会让判定输出错误的 `NO_EGRESS_OBSERVED`（终审 R1 P1-FR1，可执行复现）。无 canary 的无归因内部请求仍按第 3 条排除。
4. **CDP 归因走 raw WebSocket，不走 Playwright 会话。** T005 已证明 browser-target 会话不支持 `Network.enable`；扩展 service worker 只有自己的 target（`/json` 里 type `service_worker`），Playwright 不暴露它的 CDP 会话。Node 24 内置 WebSocket 直连各 target 的 `webSocketDebuggerUrl` 是唯一能同时覆盖 page 与 SW 的路径。
5. **HTTPS 永不解密。** CONNECT 只记 host:port，载荷记 `encrypted_unknown`，`containsCanary='unknown'`。任何自称看到 HTTPS 明文的记录都是伪造证据（schema 强制）。
6. **隔离证明是系统属性，不是代理日志。** `verify:network-isolation` 在 `unshare -rn` 的 loopback-only 命名空间内跑六项检查（仅 lo 网卡、外部 IPv4 不可达、外部 HTTPS 不可达、回环对照 200、sink 零上游、sink 是真实路径），全部通过才算 isolated；任一失败 → INCOMPLETE，不得只靠 Playwright route 继续。DoH 在命名空间内无意义（无 DNS、无外部路由），见 `KNOWN_LIMITATIONS.md`。

## 与 T005 的关系

- `toNetworkEvents` 以 T005 `convertNetworkEvents` 的规则为起点（同一 host 排除集、同一本地路径集、同一 P0 守卫、同一 schema 形状），只改了一处：归因感知的排除。T005 的 runner 不动，T007 不替 runner 改归因。
- `EgressProxyAndSink` 与冻结的 `s0/server.cjs` 保持相同的 sink 记录字段（`server/method/url/host/bodyBytes/bodySha256/containsCanaryRaw/UrlEncoded/Base64`），新增 `containsCanaryJsonEscaped`；T005 的转换器读旧字段仍能工作。

## 验收命令

```bash
npm run test:network                  # 单元 + live CDP 归因（真实 Chrome）
npm run verify:network-isolation      # loopback-only 命名空间内六项隔离检查，写 proof 文件
npm run test:egress-positive-control  # 已知 canary 请求（四种编码）必被 sink 捕获
```

退出码：0 = PASS，1 = FAIL，2 = 用法错误。FAIL 时退出码非零（MUSE_VERIFY.md 缺陷 #3 的教训）。
