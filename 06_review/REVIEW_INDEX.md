# REVIEW_INDEX.md — P015 ConsentReplay T012 独立审查文件清单

- 项目：P015 同意回归台 ConsentReplay（S4 独立安全与代码审查，T012，R1）
- 审查会话：独立 subagent 会话（与施工会话隔离）；审查员标识见 `07_evidence/t012/REVIEW_REPORT_R1.md`。
- 工作目录无 git 仓库；文件身份以 SHA-256 计（下表哈希由生成脚本按实际字节计算）。
- 应审查文件数：109；已完整阅读：88；部分阅读（skim/partial）：9；未读：12（见下表明细与原因）。
- 冻结 spec 副本核对：本地 `00_spec/PROJECT_BOOK.md` SHA `43d428e0d6833cdc121c5cf60188d12d703a05ab5bab21d6d6570f0495f1b4eb`、
  `00_spec/IMPLEMENTATION_PLAN.md` SHA `c0b033941a16b06b3d42d223866b69331601b22b617b99dd25a398c038cf721c`，与 SPEC_MANIFEST.json 及 Drive 冻结哈希一致。
- REVIEW_PACK 分包：01 importer/ZIP · 02 manifest/identity · 03 profile/update/observer · 04 consent/evaluator ·
  05 proxy/isolation · 06 mock page/canary · 07 UI/serializer · 08 build config/licenses。

| 文件 | SHA-256 | REVIEW_PACK | 用途 | 对应需求 | 相关测试/证据 | 阅读状态 | 结论 |
|---|---|---|---|---|---|---|---|
| `02_orchestrator/src/importer/package-importer.cjs` | `94b836433d7a59d0a6224c00b23c4abf9a9fdb8cc020ccfbd8e7e694e0cfc510` | 01 | 统一导入入口：目录/ZIP/CRX，记录原包 SHA，目录 tree hash | PROJECT_BOOK §9.2 / T004 | test:unit (importer), test:security (zip) | full | finding（F-05/F-06/F-07） |
| `02_orchestrator/src/importer/zip-safe.cjs` | `160473394abed4ef141f719137bd9ed0ace97bc9b0b29084faa9770b882e93cd` | 01 | 安全 ZIP 解压：CD 预校验 + 本地头交叉核对 + 解压后大小复核 | THREAT_MODEL T-04 / T004 | test:security (zip) 25/25 | full | finding（F-10/F-16） |
| `02_orchestrator/src/importer/lint.cjs` | `69ce703be89a0499c06d1fffd208b3870d266b7d8965af365fccd89f60ff48e3` | 01 | 语法 + 禁用模式检查（npm run lint，125/125） | T004 | npm run lint | full | finding（F-09） |
| `02_orchestrator/src/importer/errors.cjs` | `e6e1ab4d321db85bf2eb0ea0eb1dffc7935c66c1591039f4efd86626e47fdf05` | 01 | ImporterError 稳定错误码 | T004 | test:unit | full | clean |
| `02_orchestrator/src/importer/index.cjs` | `ee6bf17e2a02d8a151eaeeb326266e906784adec57d22212cc44e2cba1c09981` | 01 | importer 公共 API 出口 | T004 | test:unit | full | clean |
| `02_orchestrator/src/importer/README.md` | `df3aa3015ca046c6f99b556cab739d7d455197282e129aa38e0170bd2c0dff49` | 01 | importer 设计决策与验收命令 | T004 | — | full | clean |
| `02_orchestrator/src/importer/crx.cjs` | `f9d34fdb5864c7e5c60b3d505ad284124b6102a040e32acf803d20ef1373fcb9` | 02 | CRX v3 解析：protobuf 签名头、公钥、crx_id | THREAT_MODEL T-05 / T004 | test:unit (importer) | full | clean |
| `02_orchestrator/src/importer/manifest-reader.cjs` | `911515594091f6871fc86f09736a0c917a76a843097036365cc808b8fd57118b` | 02 | manifest.json 解析与 MV3 校验（版本/key/update_url） | PROJECT_BOOK §9.2 / T004 | test:unit (manifest) | full | finding（F-12） |
| `02_orchestrator/src/importer/identity-verifier.cjs` | `f87e0ae771d7ac989d889fefb9e928077a0ab42f30479c20b6f52cde5e0e45bd` | 02 | Chrome 扩展 ID 推导 + V1/V2 配对验证 | THREAT_MODEL T-05 / T004 | test:unit (importer) | full | finding（F-11） |
| `03_runner/src/chromium/chromium-replay-runner.cjs` | `91af9e6537176e6fb6f08c3fa4dcb82f0dbd98c09fcdc4550caa7d4102d04f73` | 03 | 回放主流程：V1 安装→opt-out→更新→V2 触发→证据→隔离证明 | PROJECT_BOOK §9.1 / T005+T011 | test:e2e-full-chain 10/10, test:runner | full | finding（F-01/F-02/F-13/F-14/F-15） |
| `03_runner/src/chromium/chrome-launcher.cjs` | `447fd746346e41042c8112625f96c20f04ff6d261966a4b3da4da21c1d02cba6` | 03 | Chrome 直启 + CDP 连接 + 存储脚手架 + teardown socket guard | T005 | test:runner | full | finding（F-18/F-19） |
| `03_runner/src/chromium/index.cjs` | `1fef0f7baa4911b7449819cb101b5e862740d020b4cdb4a698aee0be10e600f8` | 03 | runner 公共 API 出口 | T005 | test:runner | full | clean |
| `03_runner/src/update/local-update-server-adapter.cjs` | `afb0246616112e81cfa70454ee2f22c2baca3fd8f78f8517c111cd503d788b0f` | 03 | 更新 feed 物化（CRX 字节拷贝 / 目录打包）+ S0 服务器包装 | T005 | test:e2e-full-chain | full | finding（F-13 (evidence)） |
| `03_runner/src/update/index.cjs` | `8f20ea677653ddb182dad4dba4c33ce3415153e3a91060ed72629893bb12468a` | 03 | update adapter 公共 API 出口 | T005 | test:e2e-full-chain | full | clean |
| `03_runner/src/observer/update-event-observer.cjs` | `dce61402cbd625d662f9106ffb93762cd9adf48893e6beb786dea9a6d19c51be` | 03 | onInstalled 更新事件收集与严格判定（sink POST 为主证据） | THREAT_MODEL T-06 / T005 | verify:update-event, test:runner | full | finding（F-14） |
| `03_runner/src/observer/index.cjs` | `21ff50e1723c7383e5e8beb1718a5bd092ac4922adc10ff15b5bbebb58f1ac1b` | 03 | observer 公共 API 出口 | T005 | test:runner | full | clean |
| `s0/server.cjs` | `28b22739dd8e775e393b7033990d5306dae3575be11d9dbf5fabf2f0a3751b3c` | 03 | 冻结 S0 控制服务器：更新 feed + 事件 sink + egress sink 代理（只读证据） | S0 / T001 | s0:verify 41 checks | full | finding（F-03 (live path); 缺陷#2 仍在 live path (F-02c)） |
| `s0/run.cjs` | `63f889ffd1880917a60fafff671bb1048fee9a39f44e3af4634293f0de7038ee` | 03 | S0 运行脚本：netns 强制 + 3 次重复运行 | S0 / T001 | s0:run / s0:verify | skim | clean |
| `s0/verify.cjs` | `99035c9379f767ff7118316c9dc2d681bd5678c5d7c01129acd32b8de2bdf0e3` | 03 | S0 证据独立复核（9 条件 + fixture CRX SHA） | S0 / T001 | s0:verify | skim | clean |
| `s0/preflight.cjs` | `ae099a4d1e7edb0c8e610e2771206de59352bb20f28664627556575485abe97a` | 03 | S0 预检脚本 | S0 / T001 | s0:preflight | not-read | not-read（未读：辅助脚本，非核心路径；T012 未纳入核心覆盖） |
| `s0/build-fixture.cjs` | `a4cbb2c3fdb98271422fc8b3ab06e84a3085192591cc9473cffe638ca2576e2e` | 03 | S0 fixture 打包脚本 | S0 / T001 | s0:build-fixture | not-read | not-read（未读：构建辅助脚本，非核心路径；T012 未纳入核心覆盖） |
| `05_tests/e2e/test-full-chain.cjs` | `87a35c654fd6d978817d386b44335fbcbf4a10074a05d619658b925c4a7e94fc` | 03 | 全链 E2E：F01–F08 CRX + F01 目录打包 + 重复，共 10 run | T011 | test:e2e-full-chain 10/10 | skim | finding（F-13 (dir-pack 断言即证据)） |
| `05_tests/integration/test-fault-injection.cjs` | `7be65abde07744c731c2419e182c493e77d748c7aea44c2e6334e0ceed99e91e` | 03 | 故障注入 18/18 | T011 | test:fault-injection 18/18 | not-read | not-read（未读全文：以 T011 验收证据（18/18）为准；T012 未复核其源码） |
| `02_orchestrator/src/probes/consent/consent-probe.cjs` | `4c387410b820c337a55c2bd129f8739d176bfb0bb14eead5a010c4a9173d9425` | 04 | 产品 consent 探针：三态推导（OPTED_OUT/OPTED_IN/UNKNOWN，严格 ===） | RESULT_CLASSIFICATION §2 / ADR-001 D-2 / T006 | test:unit (probe) 74/74 | full | clean（模块本身干净；未接入 live 路径见 F-02） |
| `02_orchestrator/src/evaluator/deterministic-evaluator.cjs` | `8dee9c95dbcf09a2db20c7536dd755beaee72dfd8f2f5d5a1cf372464e843670` | 04 | 确定性判定器：E1–E8 推导 + T5 跨字段 + P0 守卫 + R1–R6 分类 | RESULT_CLASSIFICATION §2–§6 / T009 | test:golden 35/35, test:oracle 32/32, 1152 穷举一致 | full | finding（F-01 (R5 文案)/F-13 (SHA 审计)） |
| `04_fixtures/decision-procedure.cjs` | `3aeee7051c8b5fd9f9a40ad0733d3bfdfeece355374f9704911bae8675ac064e` | 04 | R1–R6 判定过程（与 RESULT_CLASSIFICATION §4 逐条对照） | RESULT_CLASSIFICATION §4 / T009 | test:oracle 32/32 | full | clean |
| `02_orchestrator/src/contracts/schemas/replay-report.schema.json` | `daae1c77d43b16f14cb5051156dec657b766918a279207752d3d1f4c1839e87d` | 04 | 冻结报告 schema（consentreplay.report/1） | T002 冻结 | validate:schemas 52/52, test:report-schema 211/211 | full | finding（F-08） |
| `02_orchestrator/src/contracts/schemas/network-event.schema.json` | `617b13d5a191527012db8f1d4d2def7597409a367ec2f353558c9002c4db6307` | 04 | 冻结网络事件 schema | T002 冻结 | validate:schemas 52/52 | full | clean |
| `02_orchestrator/src/contracts/schemas/consent-probe.schema.json` | `757cb2d944f841906f59dca9eb08af897c1752b2c28c7e54721b5d61372f273c` | 04 | 冻结 consent 探针配置 schema | T002 冻结 | validate:schemas 52/52 | full | clean |
| `02_orchestrator/src/contracts/schemas/replay-scenario.schema.json` | `d38e167baabb4ced89c10f31b9ca12f9e68278a261c629cde2dfd292ff05a5c2` | 04 | 冻结回放场景 schema（mockPagePath 仅本地） | T002 冻结 / THREAT_MODEL T-08 | validate:schemas 52/52 | full | clean |
| `02_orchestrator/src/contracts/validate-schemas.cjs` | `0c568960d591cd4eeef258930aa2224a1a21631449efe714abed4039e2f0aece` | 04 | schema 加载与 Ajv 2020 strict 校验入口 | T002 | validate:schemas 52/52 | partial | clean（仅读关键段：以 validate:schemas 52/52 运行证据为准） |
| `02_orchestrator/src/contracts/test-contracts.cjs` | `10d8bba7f66c560265ffb3364c423783a49a580027c5472ea2adc47dfe2ae658` | 04 | T5 跨字段契约测试（含 SHA_V1/SHA_V2 夹具） | T002 | test:contracts 46/46 | partial | clean（仅读关键段：以 test:contracts 46/46 运行证据为准） |
| `05_tests/oracle/oracle.cjs` | `c1ae25f1993ba114265844713c6c6dbbbd037ebec40bbac0d43243adc4a82767` | 04 | 独立判定 oracle（与 evaluator 穷举对照） | T009 | test:oracle 32/32, 1152 穷举一致 | full | clean |
| `05_tests/oracle/evidence-builder.cjs` | `88b7e133d9e08117ac3e79d6882cf0e9f3cb98769a58f77fa748e1223cdab845` | 04 | oracle 测试证据构造器（test-only） | T009 | test:oracle | skim | clean |
| `02_orchestrator/src/network/egress-sink.cjs` | `4300720b2da62a6001e7b4aca409fc7f7b163e752d20a2e7e552feffa10ab76e` | 05 | 产品 egress sink：HTTP 本地应答 + CONNECT 403 拒绝，无上游 | THREAT_MODEL T-01/T-02 / T007 | test:network | full | finding（F-03） |
| `02_orchestrator/src/network/network-events.cjs` | `038f9bd89590915726d87431724a73ff25c378a8f12b445c3db0ce86cb9aae88` | 05 | 产品网络事件转换：归因感知 host 排除 + P0 守卫 | T007 | test:network | full | clean（模块本身干净；未接入 live 路径见 F-02） |
| `02_orchestrator/src/network/cdp-attributor.cjs` | `c5531de2e850388b19146ffcee1fa84f9c4863e589402849d46531d21d6b4bf6` | 05 | CDP initiator 归因（raw WebSocket 直连各 target） | T007 | test:network (live CDP) | full | clean（模块本身干净；未接入 live 路径见 F-02） |
| `02_orchestrator/src/network/isolation-verifier.cjs` | `21dc5875af4824e618577318faece9e39fc10131a223858124fbf78a6129faf1` | 05 | 网络隔离验证器（netns + TCP 探针 + sink 源码扫描） | THREAT_MODEL T-01 / T007 | test:network | skim | clean（仅读头部与关键段；以 test:network 运行证据为准） |
| `02_orchestrator/src/network/canary.cjs` | `3bb523f8b1b97c64f329224eb8a7a996b1727fd506e9bb9a87e932f81c1c9834` | 05 | canary 编码检测（raw/url/base64/json-escaped） | PROJECT_BOOK §9.4 / T007 | test:network | full | finding（F-04） |
| `02_orchestrator/src/network/README.md` | `ea31fa403c75eae57933a576fe6e810e42b90ee286f8e592cf5e64963f4c5a75` | 05 | network 模块说明 | T007 | — | not-read | not-read（未读：文档，非核心路径） |
| `05_tests/network/test-network.cjs` | `4ff97ea3f7202b85b9f0e7c0a8b996096f87a2d5aa971e6ac4f05205a9cd066e` | 05 | 网络模块测试：canary/sink/转换/CDP/隔离验证 + live CDP | T007 | test:network | skim | clean（仅读头部与覆盖说明；以 test:network 运行证据为准） |
| `05_tests/network/verify-network-isolation.cjs` | `806f47a6480d676980680383dd3c4839549e5c7b5a2c8c1122537195a3f93f91` | 05 | 网络隔离独立验证脚本 | T007 | verify:network-isolation | not-read | not-read（未读全文：以 verify:network-isolation 运行证据为准） |
| `02_orchestrator/src/mock-page/mock-ai-page-server.cjs` | `320f3376ff9727d0adabe9e85e4d2de7fcc984b1ab486a9ec90110dabae76077` | 06 | 产品 mock AI 页服务器（仅 127.0.0.1，canary HTML 转义） | THREAT_MODEL T-08 / T008 | test:unit (mock) | full | finding（F-19 (URL 边界)） |
| `02_orchestrator/src/mock-page/canary-generator.cjs` | `9151c261188ba4d423e9378c9a7d69fbc7c0926c9a167c6a2133bad4fc3329a1` | 06 | 每 run 唯一 canary（128-bit，CRP_CANARY_<16hex>+<16hex>） | PROJECT_BOOK §9.4 / T008 | test:unit (mock) | full | clean |
| `02_orchestrator/src/mock-page/mock-ai-page.html` | `b51028f1ce6a2d37e99b4cbc76f1dcb5c7d6077162c5a50c74576e59f9470f47` | 06 | 合成 AI 对话页模板（无外部资源，#send-button 触发） | PROJECT_BOOK §9.4 / T008 | test:unit (mock) | full | clean |
| `04_fixtures/F01/v1/sw.js` | `c924c14f45298ec017008620b6396cf6ae279b628e90fa7fb232d45c746a1bcd` | 06 | fixture F01 V1 service worker（observer 模板：onInstalled 上报 + onMessage） | T003 | test:fixtures live 8/8 | full | finding（F-14 (证据：observer 代码位于被测扩展内)） |
| `04_fixtures/F01/v2/sw.js` | `cb4dfc835376bc9cbdbb991db526ffd02e17f130b104dee8d2b2382191b0c818` | 06 | fixture F01 V2 service worker（同上，canaryAction=local-fetch） | T003 | test:fixtures live 8/8 | full | finding（F-14 (证据)） |
| `04_fixtures/F01/v2/content.js` | `c692709331cc9d28371c7b313666349b70ee4222e3fd49cb6651185accb54258` | 06 | fixture content script：读 #canary 交给 SW（全部 fixture 同模板） | T003 | test:fixtures live 8/8 | full | clean |
| `04_fixtures/FIXTURE_MATRIX.md` | `05eea895c286e8328dc743e9b67eab47e43f6f332280eda36df4da302df9e1b5` | 06 | fixture 矩阵：8 对行为 / 预期结果 / 冻结说明 | T003 | test:fixtures | full | finding（F-01/F-14 (设计意图证据)） |
| `04_fixtures/F01/expected.json` | `010b76c3ec34e27d0cb099645bda33cd089179d5725bdb1a37c7b95bcef883b4` | 06 | F01 冻结预期报告（范例；其余 F02–F08 同格式） | T009 | test:golden 35/35 | full | clean |
| `02_orchestrator/src/reports/report-serializer.mjs` | `b9f4d66d7d3a1e30cca8e0824ebf85713a825de3c8cbd6d3e473c6fbc25bfbd5` | 07 | 报告 JSON/Markdown 序列化（唯一实现，Node 与浏览器共用） | RESULT_CLASSIFICATION §7 / T010 | test:report-schema 211/211 | full | clean |
| `02_orchestrator/src/reports/report-serializer.d.mts` | `5b2f0516db1ff75e95f25dfc01d854c5dd281850d24a4951d1015052f5fbde2c` | 07 | serializer 类型声明 | T010 | typecheck | full | clean |
| `01_app/src/App.tsx` | `a76e8bbdee1273523f5f48efaf6ffd5679e71a22a53c535e834109120ec81734` | 07 | UI 主界面：样例/本地报告加载 + 场景配置 + 诚实声明 | PROJECT_BOOK §6 / T010 | test:ui 83/83 | full | clean（已知局限：回放执行尚未接线（T013），见 KNOWN_LIMITATIONS） |
| `01_app/src/lib/api.ts` | `911db7e356fced0731cddfbad322b17551f76ab29f4e9bb1c2d8d63867bc3b6b` | 07 | 报告加载：双层校验（结构镜像 + Ajv 冻结 schema），无上传 | T010 | test:ui | full | clean（观察：fetchReportFromUrl 不限制 URL 为本地（用户手输，低风险）） |
| `01_app/src/lib/serializer.ts` | `3ab05d85e1c061ac35d4ca9050f5e9936491f9fe0266c0c7017e93dc98a0799e` | 07 | serializer 单一实现重导出 | T010 | typecheck | full | clean |
| `01_app/src/lib/scenario.ts` | `d6f9e34844f157a4622ae79614769ab303afce80f924eccce77a1038bebc513b` | 07 | 场景配置校验与导出（runId/包路径/probe/mockPagePath） | IMPLEMENTATION_PLAN §4.2 / T010 | test:ui | full | finding（F-17） |
| `01_app/src/lib/timeline.ts` | `599293c217b3faf02fc66bab752030101c22511d857d027a378e2c3ddc5c2c44` | 07 | 报告证据 → 回放时间线（缺失证据标 missing，绝不编造） | PROJECT_BOOK §6.1 / T010 | test:ui | full | clean（观察：load-v1 步恒为 done（报告存在即隐含 V1 已加载）） |
| `01_app/src/components/ResultBadge.tsx` | `ed63602a3ee1bfbd62589034b604ed63c6549d182b7789f5513854b319310d04` | 07 | §7 展示映射渲染（FAIL 合并 / NO_EGRESS 永不显示通过） | RESULT_CLASSIFICATION §7 / T010 | test:ui | full | clean |
| `01_app/src/components/ReportSummary.tsx` | `aafd64d74b5f2fd974449f205d414ffc56d8707ebc7fdcd181989afcf74d0311` | 07 | 结果详情面板：只读报告字段，不推断 | T010 | test:ui | full | clean |
| `01_app/src/components/NetworkEvidencePanel.tsx` | `05db7829a1f6c61e8afb3c5a9da6dbf24992280cedc3d46e233073a63b7a89e7` | 07 | 请求证据表：HTTPS 内容不可见，unknown 永不作 false | T010 | test:ui | full | clean |
| `01_app/src/components/ConsentProbeEditor.tsx` | `311fef91d90a05d1874e5efba998dc1c805b108e8198b65ce0cd68bd63528299` | 07 | consent 探针编辑器 + canary 生成（浏览器 crypto） | T010 | test:ui | full | finding（F-20 (注释与实现不符：32hex+32hex 非 16hex+16hex)） |
| `01_app/src/components/PackageWizard.tsx` | `51892a740a26bc5ee7d6f8311b284c77115bf09f2f1830ab8305be39950398b6` | 07 | 包向导：只收集配置，不校验身份（runner 负责） | T010 | test:ui | full | clean |
| `01_app/src/components/ReportExport.tsx` | `da5576e0035e63dd10b393de3eb29b89b06989be733e0f8d6f91ddca99b0790f` | 07 | 报告导出 JSON/Markdown（共享 serializer） | T010 | test:ui | full | clean |
| `01_app/src/components/ReplayTimeline.tsx` | `f8f9885144b87535d2b1863e9672b91dc60671b77df3b063d3eaee4b74415fd6` | 07 | 时间线渲染 | T010 | test:ui | full | clean |
| `01_app/src/main.tsx` | `055735c1f2a805ceeca8a1376b884c7a8ae1b9d69ad42753b2d23b4e277bfebb` | 07 | React 入口 | T010 | build | full | clean |
| `package.json` | `327973234493867196c6afcad4a61f87ab58941f3f5f695eea2c518038081dbb` | 08 | 根 package：依赖 + 脚本（含 T012 新增 verify / verify:review-pack） | T001–T014 | npm run verify | full | clean |
| `package-lock.json` | `bdaa9e5613bd8a460ad8cce52c9e39f3e24b6b61bc5eeeac84657d1b66d8219c` | 08 | 锁定依赖版本（不嵌入全文，见许可证清单） | T001–T014 | npm ci | skim | clean（仅核对依赖名与版本；许可证逐包核对见下） |
| `01_app/package.json` | `156e03e35c4282789fbcc388ce73c9a104062e4a57a7db9ba14d60d3415534d9` | 08 | UI package：react 19 / vite 7 / typescript 5 | T010 | build, typecheck | full | clean |
| `01_app/vite.config.ts` | `1b76e81213756be024eca6234c62d06d5bca8bb78d70c5e13ad800a21a89fc4c` | 08 | Vite 配置：dev server fs.allow 项目根（导入冻结 schema 所需） | T010 | build | full | clean（观察：dev-only；build 产物不受影响） |
| `01_app/tsconfig.json` | `d436246ce694f1223c392fe1b895b2c358cc62cd53d57f3fa02ee4604de9de8d` | 08 | TS 严格模式配置 | T010 | typecheck | full | clean |
| `00_spec/RESULT_CLASSIFICATION.md` | `fa41976e049f700d432503831bfd2eaef992e3adda2b8061bc6d4d20cd14c98a` | 08 | 冻结分类规则：E1–E8、R1–R6、P0 守卫、§7 展示映射 | T002 冻结 | test:golden, test:oracle | full | finding（F-01 (E8 定义)/F-08 (schema 表达力)） |
| `00_spec/THREAT_MODEL.md` | `018414af44a11a87c658ab10492e229ae2753bb1ae920a7f6335f46712a57c09` | 08 | 冻结威胁模型 T-01–T-11 | T002 冻结 | test:security, test:network | full | clean（T-05/T-06 为 F-14 的设计背景） |
| `00_spec/ADR/ADR-001-mvp-scope.md` | `35d9a146d5d9cdf2ad39ea9c5e72d8fd32980822c7ae23179bfca69138d45991` | 08 | MVP 范围决策 D-1–D-3 | T002 冻结 | — | full | clean |
| `00_spec/SPEC_MANIFEST.json` | `cd3bda202e4157cc99395a385026faf7ae2098dd316b317d71bb61eb965aba5e` | 08 | 冻结 spec + 契约文件 SHA-256 清单 | T002 | — | full | clean（本地 00_spec 副本与 Drive 冻结哈希一致（PROJECT_BOOK 43d428e0…/PLAN c0b03394…）） |
| `04_fixtures/F02/v1/sw.js` | `26ecd73d258d19dc108ebf684735ec4bca1da29b2cbf748e2b2b2b07c8c9e37d` | 06 | fixture F02 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F02/v1/content.js` | `b297cf543b7f13274059e054a3e3e43895aed2297f2e8ddd870fb238b62801e7` | 06 | fixture F02 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F02/v2/sw.js` | `86a27c5d5e8273189c423f21c113ab9efd7c207c51ac0633774543c3fd223a67` | 06 | fixture F02 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F02/v2/content.js` | `b297cf543b7f13274059e054a3e3e43895aed2297f2e8ddd870fb238b62801e7` | 06 | fixture F02 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F02/expected.json` | `aac00a835d95a994230c0b3a7e11dad8703b0dce882d153baa100ae92b564c6e` | 06 | fixture F02 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |
| `04_fixtures/F03/v1/sw.js` | `7fe8b8824946aa1386873c79831ff01aeb3ac05bacc68b5f74fa161154d6657e` | 06 | fixture F03 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F03/v1/content.js` | `7cdbe3025d54a44569309b67967ba61c58e2fe376f077093aaee8f4be063e787` | 06 | fixture F03 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F03/v2/sw.js` | `ce2558a9002cf285f69dfaf3bb26444d5c6725b2745866be85383163292e5328` | 06 | fixture F03 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F03/v2/content.js` | `7cdbe3025d54a44569309b67967ba61c58e2fe376f077093aaee8f4be063e787` | 06 | fixture F03 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F03/expected.json` | `30a761f006d42ffe61a7d1df2feff5dcdc583a9e905c8520374ee423de4989e8` | 06 | fixture F03 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |
| `04_fixtures/F04/v1/sw.js` | `3f985508657d0ccd8f385b746664fff09afdd4127467556e2d4bec12b81e3dfe` | 06 | fixture F04 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F04/v1/content.js` | `74415fbce84d3c33a7f28277fdce0c16f7b1be9f0777b65e9fa424b400901662` | 06 | fixture F04 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F04/v2/sw.js` | `8a3e4bcb9255f589e424403715036bc73d1b8a2043d4554d11ee446ba647452d` | 06 | fixture F04 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F04/v2/content.js` | `74415fbce84d3c33a7f28277fdce0c16f7b1be9f0777b65e9fa424b400901662` | 06 | fixture F04 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F04/expected.json` | `6def13b6baa015730e0885d40f5a5210b41dbb2b9ce581169141d3337006a438` | 06 | fixture F04 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |
| `04_fixtures/F05/v1/sw.js` | `a8eb5464f61222956730c55e26325e6cfcabce83a7ffc6b1647050c351ed0047` | 06 | fixture F05 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F05/v1/content.js` | `c56d9e27660457706f0fa65d47ae6d2f4fff5e9662e5ef03863eb5f6bc9264c2` | 06 | fixture F05 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F05/v2/sw.js` | `ab7434e6c5eb38db45abcc9b487bb5603d15d73f61d8934bea980df5996455c0` | 06 | fixture F05 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F05/v2/content.js` | `c56d9e27660457706f0fa65d47ae6d2f4fff5e9662e5ef03863eb5f6bc9264c2` | 06 | fixture F05 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F05/expected.json` | `e1efc7e7f4909fda8dcefb97792181c97427035ba04728b181b5fdcc9cb3646e` | 06 | fixture F05 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |
| `04_fixtures/F06/v1/sw.js` | `6192c7536a2b22224a575ac183adb9762e503f14d6c0de1f707a7bb8b47fd3df` | 06 | fixture F06 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F06/v1/content.js` | `850bd9da0324266fed127a553c20f261166d4bf4b12a9c58c473b847bfbe6613` | 06 | fixture F06 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F06/v2/sw.js` | `26b227e04b372a649b5a7a5f717f849afd08e3fa1e5103b3409efaabaef698ce` | 06 | fixture F06 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F06/v2/content.js` | `850bd9da0324266fed127a553c20f261166d4bf4b12a9c58c473b847bfbe6613` | 06 | fixture F06 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F06/expected.json` | `b45702d1529dbd2f544567ef0dfe8cfd7aedc7d4033e9266e7a6a9d349387c6d` | 06 | fixture F06 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |
| `04_fixtures/F07/v1/sw.js` | `81fd203339fdf993594dbbe277c54078c287435efb6140c5384daec447b5df8c` | 06 | fixture F07 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F07/v1/content.js` | `16304d0f6813bb18514cc9f2ed820d9073464991afc72fb8b5dc8091e077c190` | 06 | fixture F07 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F07/v2/sw.js` | `c878ffa446acb043e4f57b0a18d4f9a7872ee59034ce3b5619cc6d52c1e70f93` | 06 | fixture F07 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F07/v2/content.js` | `16304d0f6813bb18514cc9f2ed820d9073464991afc72fb8b5dc8091e077c190` | 06 | fixture F07 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F07/expected.json` | `3894ff800072f46945a65ed94be630fc51e653702cb3b79c641e8cc65342dc5f` | 06 | fixture F07 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |
| `04_fixtures/F08/v1/sw.js` | `2f1250bf9cb4f8f0b52a299cd3dda7ec32bcfd0aa36d0e25564c82427faaffe7` | 06 | fixture F08 V1 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F08/v1/content.js` | `0da15d772e0f6e04f5871e421f302ac6ffce3bc46ef2991d5fd9596ca3a9534e` | 06 | fixture F08 V1 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F08/v2/sw.js` | `b304a6eeeeb3e02b4a90cdb966afd9b65829d8a51938cafc412f6b93e3cb3815` | 06 | fixture F08 V2 service worker（与 F01 同模板，仅 BEHAVIOR 不同） | T003 | test:fixtures live 8/8 | full-template | finding（F-14 (证据：同 F01)） |
| `04_fixtures/F08/v2/content.js` | `0da15d772e0f6e04f5871e421f302ac6ffce3bc46ef2991d5fd9596ca3a9534e` | 06 | fixture F08 V2 content script（与 F01 同模板） | T003 | test:fixtures live 8/8 | full-template | clean |
| `04_fixtures/F08/expected.json` | `f7a29a26b91b66d0233dd58ba7a6d36b7773c826514c207f16a9651cd9e5198e` | 06 | fixture F08 冻结预期报告 | T009 | test:golden 35/35, test:oracle 32/32 | not-read | not-read（未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读） |

## 未读 / 部分阅读说明

- `s0/preflight.cjs`、`s0/build-fixture.cjs`、`05_tests/integration/test-fault-injection.cjs`、`05_tests/network/verify-network-isolation.cjs`、`02_orchestrator/src/network/README.md`：未读全文。均为辅助脚本或文档，非核心判定路径；其运行结果以 T011 验收证据为准（故障注入 18/18、网络隔离 PASS），T012 不复核其源码。
- `02_orchestrator/src/contracts/validate-schemas.cjs`、`test-contracts.cjs`：部分阅读（关键段 + grep）；以 `npm run verify` 中的 validate:schemas 52/52 与 test:contracts 46/46 运行证据为准。
- `s0/run.cjs`、`s0/verify.cjs`、`05_tests/e2e/test-full-chain.cjs`、`05_tests/oracle/evidence-builder.cjs`、`05_tests/network/test-network.cjs`、`02_orchestrator/src/network/isolation-verifier.cjs`：skim（头部 + 关键段 + grep 验证）；核心断言以运行证据为准。
- Fixture F02–F08 的 sw.js/content.js：模板验证（与 F01 diff，仅头部注释与 BEHAVIOR 常量不同）；F01 v1/v2 sw.js 与 content.js 已全文阅读。
- `04_fixtures/F02–F08/expected.json`：未逐个全文阅读；内容由 test:golden 35/35 与 test:oracle 32/32 验证；F01 expected.json 已全文阅读。
- `package-lock.json`：仅核对依赖名与版本；许可证逐包核对见 PACK 08。
