# P015-T004 Package Importer

S2 包导入：安全导入 V1/V2 扩展包（本地目录 / ZIP / CRX），提取 MV3 元数据，
验证同一扩展身份。只读、同步、无网络、无子进程、不写磁盘。

## 模块

| 文件 | 职责 |
|---|---|
| `errors.cjs` | `ImporterError`（带稳定 `code`）与错误码分组 |
| `zip-safe.cjs` | 安全 ZIP 解压：先手写解析 Central Directory 预校验（大小/数量/名称/加密/方法/符号链接），再用 fflate 解压，最后核对解压后大小与目录一致。只解到内存。 |
| `crx.cjs` | CRX v3 解析：magic/version/header 长度、最小 protobuf 读数器、取签名头里的公钥与 crx_id。 |
| `manifest-reader.cjs` | `manifest.json` 解析与 MV3 校验：只接受 `manifest_version: 3`；提取名称/版本/permissions/host_permissions/options page/service worker/update_url/key；Chrome 版本格式校验（1–4 段，每段 0–65535）。 |
| `identity-verifier.cjs` | Chrome 扩展 ID 推导（SHA-256(公钥) 前 16 字节，每 nibble 映射 a–p）；V1/V2 配对验证：稳定 ID → 同一 ID → V2 版本严格大于 V1。无 key 时报 `UPDATE_ID_UNSTABLE`，不强行比对。 |
| `package-importer.cjs` | `importPackage(path)`：目录 / ZIP / CRX 统一入口。原包 SHA-256 在任何解析/修改前记录；CRX 永不静默重打包；目录导入不跟随符号链接；manifest 必须在包根目录。 |
| `index.cjs` | 公共 API 出口。 |
| `test-unit.cjs` | 单元测试（`npm run test:unit [-- importer|manifest]`）。 |
| `test-zip-security.cjs` | ZIP 安全测试（`npm run test:security -- zip`）。 |
| `lint.cjs` | 语法 + 禁用模式检查（`npm run lint`）。 |

## 关键设计决策（冻结口径的落地）

- **原包 SHA 优先**：ZIP/CRX 取文件字节 SHA-256；目录取 tree hash（按 relPath 排序的
  `"<relPath>\0<fileSha256Hex>\n"` 行拼接后 SHA-256）。SHA 在解析前记录；instrumented
  包的 SHA 由 T005 另行记录，两者分开（THREAT_MODEL.md T-05）。
- **MV3 only**：`manifest_version !== 3` 一律拒绝（MV2 报
  `MANIFEST_VERSION_UNSUPPORTED`）。Firefox/Safari 不在范围。
- **ID 不稳定不强行比对**：无 `key` 且无 CRX 公钥时，`verifyPair` 返回
  `UPDATE_ID_UNSTABLE`（既非 MATCH 也非 MISMATCH），runner 不得据此放行。
- **V2 版本必须严格大于 V1**：Chrome 不会向等于或更低版本“更新”；违反报
  `VERSION_NOT_INCREASING`。
- **ZIP 安全两阶段**：先解析 Central Directory 预校验（fflate 解压前），再解压，
  再核对解压后大小。拒绝：zip-slip/`..`/绝对路径/盘符/反斜杠/NUL、符号链接、
  加密条目、stored/deflate 以外的方法、ZIP64、超限（>1000 文件、单文件 >16 MiB、
  总计 >64 MiB、压缩包 >64 MiB）、损坏/截断。
- **不猜测包结构**：manifest 必须在包根目录；ZIP 里包了一层 wrapper 目录时不自动
  剥离，报 `MANIFEST_NOT_FOUND`。CRX 不做签名验证（importer 不是商店；包本身即
  不可信测试输入；签名验证的缺失已记入 KNOWN_LIMITATIONS.md）。
- **不写磁盘**：importer 只读；物化到临时目录是 T005 runner 的事。lint 会检查
  库文件里没有 `fs.write*` / `createWriteStream` / `child_process` / `eval`。

## 验收命令

```bash
npm run test:unit -- importer   # PackageImporter + 身份校验 + CRX 解析
npm run test:unit -- manifest   # ManifestReader
npm run test:security -- zip    # ZIP 安全（zip-slip、炸弹、损坏、加密、符号链接…）
npm run lint                    # 语法 + 禁用模式
```

回归（T002/T003 不得被破坏）：

```bash
npm run validate:schemas        # 52/52
npm run test:contracts          # 46/46
npm run verify:fixture-hashes   # 177 文件全匹配
npm run test:fixtures           # 静态 353/353 + live 8/8
```

## 给 T005 的依赖（T004 不实现）

- runner 须每次运行前清理 profile 目录（S0 缺陷 #1 仍未修）。
- runner 须 honour `fixture.json` 的 `update.available=false`（F08）。
- runner 须记录 V2 阶段本地请求（E8，否则 F01 误判 NO_EGRESS_OBSERVED）。
- oracle 比较须忽略 `freeze.volatileFields` 且只比 §4 判定输入。
- 本模块返回的 `Package.files` 是内存 Map；需要落盘时由 runner 在自己拥有的
  临时目录内物化，并记录 instrumented SHA；不得改动原包文件。
