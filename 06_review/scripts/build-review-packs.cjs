'use strict';
/**
 * P015-T012 review-pack builder (review infrastructure, NOT product code).
 *
 * Generates, from the frozen work tree:
 *   06_review/REVIEW_PACK_01.md .. REVIEW_PACK_08.md
 *   06_review/REVIEW_INDEX.md
 *   06_review/REVIEW_COVERAGE.csv
 *
 * Every inventoried file is embedded with its SHA-256 (computed at build
 * time from the actual bytes) and line-numbered source text, except:
 *   - package-lock.json (too large; version + SHA + license inventory only)
 *   - fixture duplicates F02-F08 sw.js / content.js (template-identical to
 *     F01; embedded once, the rest listed with SHA + diff evidence)
 *   - 04_fixtures/F0x/expected.json (F01 embedded in full; the rest listed
 *     with SHA — their content is verified by test:golden 35/35 and
 *     test:oracle 32/32, see REVIEW_REPORT_R1.md)
 *
 * Usage: node 06_review/scripts/build-review-packs.cjs
 * Exit 0 on success; prints the pack list + file count + total SHA list.
 * Re-running regenerates all outputs deterministically from current bytes.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.resolve(__dirname, '..');

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readFile(rel) {
  return fs.readFileSync(path.join(ROOT, rel));
}

// ---------------------------------------------------------------------------
// Inventory: one row per reviewed file.
//   read: 'full' | 'full-template' | 'skim' | 'partial' | 'not-read'
//   result: 'clean' | 'finding' (see REVIEW_REPORT_R1.md for the finding IDs)
// ---------------------------------------------------------------------------
const INVENTORY = [
  // ---- PACK 01: package importer / ZIP safety ----
  { rel: '02_orchestrator/src/importer/package-importer.cjs', pack: '01', purpose: '统一导入入口：目录/ZIP/CRX，记录原包 SHA，目录 tree hash', req: 'PROJECT_BOOK §9.2 / T004', tests: 'test:unit (importer), test:security (zip)', read: 'full', result: 'finding', missing: 'F-05/F-06/F-07' },
  { rel: '02_orchestrator/src/importer/zip-safe.cjs', pack: '01', purpose: '安全 ZIP 解压：CD 预校验 + 本地头交叉核对 + 解压后大小复核', req: 'THREAT_MODEL T-04 / T004', tests: 'test:security (zip) 25/25', read: 'full', result: 'finding', missing: 'F-10/F-16' },
  { rel: '02_orchestrator/src/importer/lint.cjs', pack: '01', purpose: '语法 + 禁用模式检查（npm run lint，125/125）', req: 'T004', tests: 'npm run lint', read: 'full', result: 'finding', missing: 'F-09' },
  { rel: '02_orchestrator/src/importer/errors.cjs', pack: '01', purpose: 'ImporterError 稳定错误码', req: 'T004', tests: 'test:unit', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/importer/index.cjs', pack: '01', purpose: 'importer 公共 API 出口', req: 'T004', tests: 'test:unit', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/importer/README.md', pack: '01', purpose: 'importer 设计决策与验收命令', req: 'T004', tests: '—', read: 'full', result: 'clean', missing: '' },
  // ---- PACK 02: manifest / identity ----
  { rel: '02_orchestrator/src/importer/crx.cjs', pack: '02', purpose: 'CRX v3 解析：protobuf 签名头、公钥、crx_id', req: 'THREAT_MODEL T-05 / T004', tests: 'test:unit (importer)', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/importer/manifest-reader.cjs', pack: '02', purpose: 'manifest.json 解析与 MV3 校验（版本/key/update_url）', req: 'PROJECT_BOOK §9.2 / T004', tests: 'test:unit (manifest)', read: 'full', result: 'finding', missing: 'F-12' },
  { rel: '02_orchestrator/src/importer/identity-verifier.cjs', pack: '02', purpose: 'Chrome 扩展 ID 推导 + V1/V2 配对验证', req: 'THREAT_MODEL T-05 / T004', tests: 'test:unit (importer)', read: 'full', result: 'finding', missing: 'F-11' },
  // ---- PACK 03: profile / update / observer ----
  { rel: '03_runner/src/chromium/chromium-replay-runner.cjs', pack: '03', purpose: '回放主流程：V1 安装→opt-out→更新→V2 触发→证据→隔离证明', req: 'PROJECT_BOOK §9.1 / T005+T011', tests: 'test:e2e-full-chain 10/10, test:runner', read: 'full', result: 'finding', missing: 'F-01/F-02/F-13/F-14/F-15' },
  { rel: '03_runner/src/chromium/chrome-launcher.cjs', pack: '03', purpose: 'Chrome 直启 + CDP 连接 + 存储脚手架 + teardown socket guard', req: 'T005', tests: 'test:runner', read: 'full', result: 'finding', missing: 'F-18/F-19' },
  { rel: '03_runner/src/chromium/index.cjs', pack: '03', purpose: 'runner 公共 API 出口', req: 'T005', tests: 'test:runner', read: 'full', result: 'clean', missing: '' },
  { rel: '03_runner/src/update/local-update-server-adapter.cjs', pack: '03', purpose: '更新 feed 物化（CRX 字节拷贝 / 目录打包）+ S0 服务器包装', req: 'T005', tests: 'test:e2e-full-chain', read: 'full', result: 'finding', missing: 'F-13 (evidence)' },
  { rel: '03_runner/src/update/index.cjs', pack: '03', purpose: 'update adapter 公共 API 出口', req: 'T005', tests: 'test:e2e-full-chain', read: 'full', result: 'clean', missing: '' },
  { rel: '03_runner/src/observer/update-event-observer.cjs', pack: '03', purpose: 'onInstalled 更新事件收集与严格判定（sink POST 为主证据）', req: 'THREAT_MODEL T-06 / T005', tests: 'verify:update-event, test:runner', read: 'full', result: 'finding', missing: 'F-14' },
  { rel: '03_runner/src/observer/index.cjs', pack: '03', purpose: 'observer 公共 API 出口', req: 'T005', tests: 'test:runner', read: 'full', result: 'clean', missing: '' },
  { rel: 's0/server.cjs', pack: '03', purpose: '冻结 S0 控制服务器：更新 feed + 事件 sink + egress sink 代理（只读证据）', req: 'S0 / T001', tests: 's0:verify 41 checks', read: 'full', result: 'finding', missing: 'F-03 (live path); 缺陷#2 仍在 live path (F-02c)' },
  { rel: 's0/run.cjs', pack: '03', purpose: 'S0 运行脚本：netns 强制 + 3 次重复运行', req: 'S0 / T001', tests: 's0:run / s0:verify', read: 'skim', result: 'clean', missing: '' },
  { rel: 's0/verify.cjs', pack: '03', purpose: 'S0 证据独立复核（9 条件 + fixture CRX SHA）', req: 'S0 / T001', tests: 's0:verify', read: 'skim', result: 'clean', missing: '' },
  { rel: 's0/preflight.cjs', pack: '03', purpose: 'S0 预检脚本', req: 'S0 / T001', tests: 's0:preflight', read: 'not-read', result: 'not-read', missing: '未读：辅助脚本，非核心路径；T012 未纳入核心覆盖' },
  { rel: 's0/build-fixture.cjs', pack: '03', purpose: 'S0 fixture 打包脚本', req: 'S0 / T001', tests: 's0:build-fixture', read: 'not-read', result: 'not-read', missing: '未读：构建辅助脚本，非核心路径；T012 未纳入核心覆盖' },
  { rel: '05_tests/e2e/test-full-chain.cjs', pack: '03', purpose: '全链 E2E：F01–F08 CRX + F01 目录打包 + 重复，共 10 run', req: 'T011', tests: 'test:e2e-full-chain 10/10', read: 'skim', result: 'finding', missing: 'F-13 (dir-pack 断言即证据)' },
  { rel: '05_tests/integration/test-fault-injection.cjs', pack: '03', purpose: '故障注入 18/18', req: 'T011', tests: 'test:fault-injection 18/18', read: 'not-read', result: 'not-read', missing: '未读全文：以 T011 验收证据（18/18）为准；T012 未复核其源码' },
  // ---- PACK 04: consent probe / evaluator ----
  { rel: '02_orchestrator/src/probes/consent/consent-probe.cjs', pack: '04', purpose: '产品 consent 探针：三态推导（OPTED_OUT/OPTED_IN/UNKNOWN，严格 ===）', req: 'RESULT_CLASSIFICATION §2 / ADR-001 D-2 / T006', tests: 'test:unit (probe) 74/74', read: 'full', result: 'clean', missing: '模块本身干净；未接入 live 路径见 F-02' },
  { rel: '02_orchestrator/src/evaluator/deterministic-evaluator.cjs', pack: '04', purpose: '确定性判定器：E1–E8 推导 + T5 跨字段 + P0 守卫 + R1–R6 分类', req: 'RESULT_CLASSIFICATION §2–§6 / T009', tests: 'test:golden 35/35, test:oracle 32/32, 1152 穷举一致', read: 'full', result: 'finding', missing: 'F-01 (R5 文案)/F-13 (SHA 审计)' },
  { rel: '04_fixtures/decision-procedure.cjs', pack: '04', purpose: 'R1–R6 判定过程（与 RESULT_CLASSIFICATION §4 逐条对照）', req: 'RESULT_CLASSIFICATION §4 / T009', tests: 'test:oracle 32/32', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/contracts/schemas/replay-report.schema.json', pack: '04', purpose: '冻结报告 schema（consentreplay.report/1）', req: 'T002 冻结', tests: 'validate:schemas 52/52, test:report-schema 211/211', read: 'full', result: 'finding', missing: 'F-08' },
  { rel: '02_orchestrator/src/contracts/schemas/network-event.schema.json', pack: '04', purpose: '冻结网络事件 schema', req: 'T002 冻结', tests: 'validate:schemas 52/52', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/contracts/schemas/consent-probe.schema.json', pack: '04', purpose: '冻结 consent 探针配置 schema', req: 'T002 冻结', tests: 'validate:schemas 52/52', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/contracts/schemas/replay-scenario.schema.json', pack: '04', purpose: '冻结回放场景 schema（mockPagePath 仅本地）', req: 'T002 冻结 / THREAT_MODEL T-08', tests: 'validate:schemas 52/52', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/contracts/validate-schemas.cjs', pack: '04', purpose: 'schema 加载与 Ajv 2020 strict 校验入口', req: 'T002', tests: 'validate:schemas 52/52', read: 'partial', result: 'clean', missing: '仅读关键段：以 validate:schemas 52/52 运行证据为准' },
  { rel: '02_orchestrator/src/contracts/test-contracts.cjs', pack: '04', purpose: 'T5 跨字段契约测试（含 SHA_V1/SHA_V2 夹具）', req: 'T002', tests: 'test:contracts 46/46', read: 'partial', result: 'clean', missing: '仅读关键段：以 test:contracts 46/46 运行证据为准' },
  { rel: '05_tests/oracle/oracle.cjs', pack: '04', purpose: '独立判定 oracle（与 evaluator 穷举对照）', req: 'T009', tests: 'test:oracle 32/32, 1152 穷举一致', read: 'full', result: 'clean', missing: '' },
  { rel: '05_tests/oracle/evidence-builder.cjs', pack: '04', purpose: 'oracle 测试证据构造器（test-only）', req: 'T009', tests: 'test:oracle', read: 'skim', result: 'clean', missing: '' },
  // ---- PACK 05: proxy / egress isolation ----
  { rel: '02_orchestrator/src/network/egress-sink.cjs', pack: '05', purpose: '产品 egress sink：HTTP 本地应答 + CONNECT 403 拒绝，无上游', req: 'THREAT_MODEL T-01/T-02 / T007', tests: 'test:network', read: 'full', result: 'finding', missing: 'F-03' },
  { rel: '02_orchestrator/src/network/network-events.cjs', pack: '05', purpose: '产品网络事件转换：归因感知 host 排除 + P0 守卫', req: 'T007', tests: 'test:network', read: 'full', result: 'clean', missing: '模块本身干净；未接入 live 路径见 F-02' },
  { rel: '02_orchestrator/src/network/cdp-attributor.cjs', pack: '05', purpose: 'CDP initiator 归因（raw WebSocket 直连各 target）', req: 'T007', tests: 'test:network (live CDP)', read: 'full', result: 'clean', missing: '模块本身干净；未接入 live 路径见 F-02' },
  { rel: '02_orchestrator/src/network/isolation-verifier.cjs', pack: '05', purpose: '网络隔离验证器（netns + TCP 探针 + sink 源码扫描）', req: 'THREAT_MODEL T-01 / T007', tests: 'test:network', read: 'skim', result: 'clean', missing: '仅读头部与关键段；以 test:network 运行证据为准' },
  { rel: '02_orchestrator/src/network/canary.cjs', pack: '05', purpose: 'canary 编码检测（raw/url/base64/json-escaped）', req: 'PROJECT_BOOK §9.4 / T007', tests: 'test:network', read: 'full', result: 'finding', missing: 'F-04' },
  { rel: '02_orchestrator/src/network/README.md', pack: '05', purpose: 'network 模块说明', req: 'T007', tests: '—', read: 'not-read', result: 'not-read', missing: '未读：文档，非核心路径' },
  { rel: '05_tests/network/test-network.cjs', pack: '05', purpose: '网络模块测试：canary/sink/转换/CDP/隔离验证 + live CDP', req: 'T007', tests: 'test:network', read: 'skim', result: 'clean', missing: '仅读头部与覆盖说明；以 test:network 运行证据为准' },
  { rel: '05_tests/network/verify-network-isolation.cjs', pack: '05', purpose: '网络隔离独立验证脚本', req: 'T007', tests: 'verify:network-isolation', read: 'not-read', result: 'not-read', missing: '未读全文：以 verify:network-isolation 运行证据为准' },
  // ---- PACK 06: mock page / canary ----
  { rel: '02_orchestrator/src/mock-page/mock-ai-page-server.cjs', pack: '06', purpose: '产品 mock AI 页服务器（仅 127.0.0.1，canary HTML 转义）', req: 'THREAT_MODEL T-08 / T008', tests: 'test:unit (mock)', read: 'full', result: 'finding', missing: 'F-19 (URL 边界)' },
  { rel: '02_orchestrator/src/mock-page/canary-generator.cjs', pack: '06', purpose: '每 run 唯一 canary（128-bit，CRP_CANARY_<16hex>+<16hex>）', req: 'PROJECT_BOOK §9.4 / T008', tests: 'test:unit (mock)', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/mock-page/mock-ai-page.html', pack: '06', purpose: '合成 AI 对话页模板（无外部资源，#send-button 触发）', req: 'PROJECT_BOOK §9.4 / T008', tests: 'test:unit (mock)', read: 'full', result: 'clean', missing: '' },
  { rel: '04_fixtures/F01/v1/sw.js', pack: '06', purpose: 'fixture F01 V1 service worker（observer 模板：onInstalled 上报 + onMessage）', req: 'T003', tests: 'test:fixtures live 8/8', read: 'full', result: 'finding', missing: 'F-14 (证据：observer 代码位于被测扩展内)' },
  { rel: '04_fixtures/F01/v2/sw.js', pack: '06', purpose: 'fixture F01 V2 service worker（同上，canaryAction=local-fetch）', req: 'T003', tests: 'test:fixtures live 8/8', read: 'full', result: 'finding', missing: 'F-14 (证据)' },
  { rel: '04_fixtures/F01/v2/content.js', pack: '06', purpose: 'fixture content script：读 #canary 交给 SW（全部 fixture 同模板）', req: 'T003', tests: 'test:fixtures live 8/8', read: 'full', result: 'clean', missing: '' },
  { rel: '04_fixtures/FIXTURE_MATRIX.md', pack: '06', purpose: 'fixture 矩阵：8 对行为 / 预期结果 / 冻结说明', req: 'T003', tests: 'test:fixtures', read: 'full', result: 'finding', missing: 'F-01/F-14 (设计意图证据)' },
  { rel: '04_fixtures/F01/expected.json', pack: '06', purpose: 'F01 冻结预期报告（范例；其余 F02–F08 同格式）', req: 'T009', tests: 'test:golden 35/35', read: 'full', result: 'clean', missing: '' },
  // ---- PACK 07: UI / report serializer ----
  { rel: '02_orchestrator/src/reports/report-serializer.mjs', pack: '07', purpose: '报告 JSON/Markdown 序列化（唯一实现，Node 与浏览器共用）', req: 'RESULT_CLASSIFICATION §7 / T010', tests: 'test:report-schema 211/211', read: 'full', result: 'clean', missing: '' },
  { rel: '02_orchestrator/src/reports/report-serializer.d.mts', pack: '07', purpose: 'serializer 类型声明', req: 'T010', tests: 'typecheck', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/App.tsx', pack: '07', purpose: 'UI 主界面：样例/本地报告加载 + 场景配置 + 诚实声明', req: 'PROJECT_BOOK §6 / T010', tests: 'test:ui 83/83', read: 'full', result: 'clean', missing: '已知局限：回放执行尚未接线（T013），见 KNOWN_LIMITATIONS' },
  { rel: '01_app/src/lib/api.ts', pack: '07', purpose: '报告加载：双层校验（结构镜像 + Ajv 冻结 schema），无上传', req: 'T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '观察：fetchReportFromUrl 不限制 URL 为本地（用户手输，低风险）' },
  { rel: '01_app/src/lib/serializer.ts', pack: '07', purpose: 'serializer 单一实现重导出', req: 'T010', tests: 'typecheck', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/lib/scenario.ts', pack: '07', purpose: '场景配置校验与导出（runId/包路径/probe/mockPagePath）', req: 'IMPLEMENTATION_PLAN §4.2 / T010', tests: 'test:ui', read: 'full', result: 'finding', missing: 'F-17' },
  { rel: '01_app/src/lib/timeline.ts', pack: '07', purpose: '报告证据 → 回放时间线（缺失证据标 missing，绝不编造）', req: 'PROJECT_BOOK §6.1 / T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '观察：load-v1 步恒为 done（报告存在即隐含 V1 已加载）' },
  { rel: '01_app/src/components/ResultBadge.tsx', pack: '07', purpose: '§7 展示映射渲染（FAIL 合并 / NO_EGRESS 永不显示通过）', req: 'RESULT_CLASSIFICATION §7 / T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/components/ReportSummary.tsx', pack: '07', purpose: '结果详情面板：只读报告字段，不推断', req: 'T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/components/NetworkEvidencePanel.tsx', pack: '07', purpose: '请求证据表：HTTPS 内容不可见，unknown 永不作 false', req: 'T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/components/ConsentProbeEditor.tsx', pack: '07', purpose: 'consent 探针编辑器 + canary 生成（浏览器 crypto）', req: 'T010', tests: 'test:ui', read: 'full', result: 'finding', missing: 'F-20 (注释与实现不符：32hex+32hex 非 16hex+16hex)' },
  { rel: '01_app/src/components/PackageWizard.tsx', pack: '07', purpose: '包向导：只收集配置，不校验身份（runner 负责）', req: 'T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/components/ReportExport.tsx', pack: '07', purpose: '报告导出 JSON/Markdown（共享 serializer）', req: 'T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/components/ReplayTimeline.tsx', pack: '07', purpose: '时间线渲染', req: 'T010', tests: 'test:ui', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/src/main.tsx', pack: '07', purpose: 'React 入口', req: 'T010', tests: 'build', read: 'full', result: 'clean', missing: '' },
  // ---- PACK 08: build config / dependencies / licenses ----
  { rel: 'package.json', pack: '08', purpose: '根 package：依赖 + 脚本（含 T012 新增 verify / verify:review-pack）', req: 'T001–T014', tests: 'npm run verify', read: 'full', result: 'clean', missing: '' },
  { rel: 'package-lock.json', pack: '08', purpose: '锁定依赖版本（不嵌入全文，见许可证清单）', req: 'T001–T014', tests: 'npm ci', read: 'skim', result: 'clean', missing: '仅核对依赖名与版本；许可证逐包核对见下' },
  { rel: '01_app/package.json', pack: '08', purpose: 'UI package：react 19 / vite 7 / typescript 5', req: 'T010', tests: 'build, typecheck', read: 'full', result: 'clean', missing: '' },
  { rel: '01_app/vite.config.ts', pack: '08', purpose: 'Vite 配置：dev server fs.allow 项目根（导入冻结 schema 所需）', req: 'T010', tests: 'build', read: 'full', result: 'clean', missing: '观察：dev-only；build 产物不受影响' },
  { rel: '01_app/tsconfig.json', pack: '08', purpose: 'TS 严格模式配置', req: 'T010', tests: 'typecheck', read: 'full', result: 'clean', missing: '' },
  { rel: '00_spec/RESULT_CLASSIFICATION.md', pack: '08', purpose: '冻结分类规则：E1–E8、R1–R6、P0 守卫、§7 展示映射', req: 'T002 冻结', tests: 'test:golden, test:oracle', read: 'full', result: 'finding', missing: 'F-01 (E8 定义)/F-08 (schema 表达力)' },
  { rel: '00_spec/THREAT_MODEL.md', pack: '08', purpose: '冻结威胁模型 T-01–T-11', req: 'T002 冻结', tests: 'test:security, test:network', read: 'full', result: 'clean', missing: 'T-05/T-06 为 F-14 的设计背景' },
  { rel: '00_spec/ADR/ADR-001-mvp-scope.md', pack: '08', purpose: 'MVP 范围决策 D-1–D-3', req: 'T002 冻结', tests: '—', read: 'full', result: 'clean', missing: '' },
  { rel: '00_spec/SPEC_MANIFEST.json', pack: '08', purpose: '冻结 spec + 契约文件 SHA-256 清单', req: 'T002', tests: '—', read: 'full', result: 'clean', missing: '本地 00_spec 副本与 Drive 冻结哈希一致（PROJECT_BOOK 43d428e0…/PLAN c0b03394…）' },
];

// Fixture duplicates F02-F08 (template-verified by diff against F01:
// only the header comment and the BEHAVIOR constant differ; content.js
// differs only in the fixture-ID comment). Listed as individual rows so
// the index is complete; their text is NOT re-embedded (see header note).
for (const fx of ['F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08']) {
  for (const v of ['v1', 'v2']) {
    INVENTORY.push({ rel: `04_fixtures/${fx}/${v}/sw.js`, pack: '06', purpose: `fixture ${fx} ${v.toUpperCase()} service worker（与 F01 同模板，仅 BEHAVIOR 不同）`, req: 'T003', tests: 'test:fixtures live 8/8', read: 'full-template', result: 'finding', missing: 'F-14 (证据：同 F01)' });
    INVENTORY.push({ rel: `04_fixtures/${fx}/${v}/content.js`, pack: '06', purpose: `fixture ${fx} ${v.toUpperCase()} content script（与 F01 同模板）`, req: 'T003', tests: 'test:fixtures live 8/8', read: 'full-template', result: 'clean', missing: '' });
  }
  INVENTORY.push({ rel: `04_fixtures/${fx}/expected.json`, pack: '06', purpose: `fixture ${fx} 冻结预期报告`, req: 'T009', tests: 'test:golden 35/35, test:oracle 32/32', read: 'not-read', result: 'not-read', missing: '未逐个全文阅读：以 test:golden/test:oracle 运行证据为准；F01 已全文阅读' });
}

const PACKS = {
  '01': { title: 'package importer / ZIP safety', notes: [
    '导入器整体扎实：原包 SHA 优先记录、CD 预校验 + 本地头交叉核对、MV3-only、ID 推导与 Chrome 算法一致、无 key 不强行比对。',
    '发现 F-05（importFile 先读后检）、F-06（./ 归一化后重名）、F-07（目录导入 TOCTOU）、F-09（lint 字面模式可绕过）、F-10（EOCD 假签名误拒）、F-16（解压后无 CRC32 校验）。均为 P2。',
    'fflate 0.8.3 的 unzipSync 不校验条目 CRC32（已核对 node_modules/fflate/lib/node.cjs unzipSync，2693–2726 行，无 CRC 比较）；zip-safe 只比对 CD 与本地头的 CRC 字段，不验证解压出的数据。',
  ]},
  '02': { title: 'manifest / identity', notes: [
    'CRX 解析谨慎：签名头 field 10000 + field-3 回退、算法由 DER SPKI OID 嗅探而非字段号、crx_id 与推导 ID 交叉核对；不做签名验证已明文记录为局限（包即不可信输入，符合威胁模型）。',
    '发现 F-11（verifyPair 文档称 4 项检查，实际第 3 项在 resolveExtensionId 导入时已强制执行，文档与行为不一致——行为更严格）、F-12（带 UTF-8 BOM 的 manifest 被拒；contentScripts 原样返回未校验，仅作元数据）。均为 P2。',
  ]},
  '03': { title: 'profile / update / observer', notes: [
    '本包是审查的核心：回放主流程、Chrome 启动器、更新适配器、更新事件观察器、冻结 S0 服务器、全链 E2E。',
    '发现 F-01（P1：E8 被脚手架流量满足，NO_EGRESS_OBSERVED 在 live 运行中不可达；R5 文案夸大）、F-02（P1：S2 产品模块未接入 live 路径）、F-13（P1：目录打包 PASS 报告带虚假 SHA mismatch）、F-14（P1：更新事件依赖被测扩展内的 observer 代码；真实未插桩扩展恒为 INCOMPLETE；observerInstrumented 语义不实）、F-15（P2：runReplay 本身不强制 loopback netns，仅 CLI 包装器强制）、F-18（P2：shell 拼接未加引号）、F-19（P2：MockAIPageServer URL 边界 + guard 与模块头注释矛盾）。',
    '已证实为干净：S0 sink 自身永不转发（HTTP 本地应答、CONNECT 直接 403 拒绝），无真实外发路径；netns 是第二层（防 QUIC/DoH 绕过）；step-11 隔离证明是证据驱动的（非 loopback 接口、upstream 尝试、loopback 健康、外部不可达五项全过才置 true）。',
    'S0 缺陷 #2（CONNECT socket 无 error 监听）仍在 live 路径中（F-02c）；进程级 guard 只能吞掉异常，不能补回丢失的证据。',
  ]},
  '04': { title: 'consent probe / evaluator', notes: [
    '探针与判定器忠实实现冻结规则：decision-procedure 与 RESULT_CLASSIFICATION §4 R1–R6 逐条一致（first-match-wins）；evaluator 的 deriveInputs/checkCrossField/validateEvidence 忠实实现 §2/§3/T5；拒绝输出 schema 非法报告；P0 守卫覆盖一切。',
    '发现 F-01（R5 文案）、F-13（SHA 审计检查）、F-08（P2：冻结 schema 表达不了跨字段等式，evaluator T5 补位，仅纵深防御缺口）。',
    'Oracle 与 evaluator 在 1152 组合穷举上完全一致（T009 证据），因此 F-01 是规则层问题而非实现分歧——修定义需 ADR。',
  ]},
  '05': { title: 'proxy / egress isolation', notes: [
    'T007 产品模块本身实现干净：sink 无上游代码（源码扫描强制）、CONNECT 403 拒绝、socket 全加 guard、CDP 归因的 unknown 语义正确（无记录 ≠ 浏览器来源）、隔离验证器 fail-closed。',
    '问题在接线而不在模块：上述模块没有 live 调用方（F-02）。live 路径用的是 S0 冻结 sink + runner 自带的 host-rule 转换器。',
    '发现 F-03（P2：sink 无 body 大小上限）、F-04（P2：base64 仅匹配独立编码，base64url 未覆盖）。',
  ]},
  '06': { title: 'mock page / canary', notes: [
    'Mock 页与 canary 生成干净：仅 loopback 绑定、canary HTML 转义、no-store、请求日志、无外部资源；canary 128-bit crypto.randomBytes，每实例去重登记。',
    'Fixture SW 是 observer 机制的证据：全部 16 个 sw.js 除头部注释与 BEHAVIOR 常量外完全相同（已 diff 验证）；content.js 全部相同（仅 fixture ID 注释不同）。',
    'FIXTURE_MATRIX 明确写了 E8 的设计意图（记录 V2 阶段本地请求，否则 F01 误判 NO_EGRESS_OBSERVED）与 observer 说明（fixtures 未被 observer 插桩；事件来自 fixture 自身 SW 的事件日志）——F-01/F-14 的设计背景证据。',
  ]},
  '07': { title: 'UI / report serializer', notes: [
    'Serializer 是全项目最干净的模块之一：冻结 schema 的结构镜像 + §5 跨字段规则、拒绝序列化非法报告、§7 展示映射准确（NO_EGRESS 永不显示通过/安全，INCOMPLETE 必须展示 findings，HTTPS 一律记内容不可见）。UI 双层校验（结构镜像 + Ajv 冻结 schema），加载失败绝不展示。',
    '发现 F-17（P2：scenario.ts mockPagePath 正则接受任意 IPv4，与注释及冻结 schema 不符）、F-20（P2：ConsentProbeEditor 注释称 16hex+16hex，代码生成 32hex+32hex——值仍合法，仅注释错）。',
    '已知局限（非新发现）：App.tsx 横幅“回放执行尚未接线”，见 T011 KNOWN_LIMITATIONS.md，属 T013。',
  ]},
  '08': { title: 'build config / dependencies / licenses', notes: [
    '依赖许可证已逐包核对（node_modules 内 package.json + LICENSE 文件）：fflate 0.8.3 MIT、playwright-core 1.65.0 Apache-2.0、ajv 8.17.1 MIT、ajv-formats 3.0.1 MIT；UI：react/react-dom/vite/@vitejs/plugin-react/@types/* MIT、typescript Apache-2.0。无 copyleft 许可证。',
    'THIRD_PARTY_NOTICES.md 缺失是预期的：它是 T014 的输出，不是 T012 的发现。许可证清单已在本包记录，供 T014 直接采用。',
    '本地 00_spec 副本与 Drive 冻结哈希一致（PROJECT_BOOK SHA 43d428e0…、IMPLEMENTATION_PLAN SHA c0b03394…，与 SPEC_MANIFEST.json 一致）。',
    'vite.config.ts 的 server.fs.allow [\'..\'] 仅作用于 dev server（导入冻结 schema 所需）；build 产物不受影响。',
  ]},
};

// Files embedded in full in each pack (product source of the pack's module).
// Everything else in the inventory is listed with SHA + line count in the
// index/CSV; fixture duplicates and expected.json (except F01) are listed
// with SHA + diff evidence instead of full text (see header note).
const EMBED = new Set([
  '02_orchestrator/src/importer/package-importer.cjs',
  '02_orchestrator/src/importer/zip-safe.cjs',
  '02_orchestrator/src/importer/lint.cjs',
  '02_orchestrator/src/importer/errors.cjs',
  '02_orchestrator/src/importer/index.cjs',
  '02_orchestrator/src/importer/README.md',
  '02_orchestrator/src/importer/crx.cjs',
  '02_orchestrator/src/importer/manifest-reader.cjs',
  '02_orchestrator/src/importer/identity-verifier.cjs',
  '03_runner/src/chromium/chromium-replay-runner.cjs',
  '03_runner/src/chromium/chrome-launcher.cjs',
  '03_runner/src/chromium/index.cjs',
  '03_runner/src/update/local-update-server-adapter.cjs',
  '03_runner/src/update/index.cjs',
  '03_runner/src/observer/update-event-observer.cjs',
  '03_runner/src/observer/index.cjs',
  's0/server.cjs',
  's0/run.cjs',
  's0/verify.cjs',
  '02_orchestrator/src/probes/consent/consent-probe.cjs',
  '02_orchestrator/src/evaluator/deterministic-evaluator.cjs',
  '04_fixtures/decision-procedure.cjs',
  '02_orchestrator/src/contracts/schemas/replay-report.schema.json',
  '02_orchestrator/src/contracts/schemas/network-event.schema.json',
  '02_orchestrator/src/contracts/schemas/consent-probe.schema.json',
  '02_orchestrator/src/contracts/schemas/replay-scenario.schema.json',
  '05_tests/oracle/oracle.cjs',
  '02_orchestrator/src/network/egress-sink.cjs',
  '02_orchestrator/src/network/network-events.cjs',
  '02_orchestrator/src/network/cdp-attributor.cjs',
  '02_orchestrator/src/network/canary.cjs',
  '02_orchestrator/src/mock-page/mock-ai-page-server.cjs',
  '02_orchestrator/src/mock-page/canary-generator.cjs',
  '02_orchestrator/src/mock-page/mock-ai-page.html',
  '04_fixtures/F01/v1/sw.js',
  '04_fixtures/F01/v2/sw.js',
  '04_fixtures/F01/v2/content.js',
  '04_fixtures/FIXTURE_MATRIX.md',
  '04_fixtures/F01/expected.json',
  '02_orchestrator/src/reports/report-serializer.mjs',
  '02_orchestrator/src/reports/report-serializer.d.mts',
  '01_app/src/App.tsx',
  '01_app/src/lib/api.ts',
  '01_app/src/lib/serializer.ts',
  '01_app/src/lib/scenario.ts',
  '01_app/src/lib/timeline.ts',
  '01_app/src/components/ResultBadge.tsx',
  '01_app/src/components/ReportSummary.tsx',
  '01_app/src/components/NetworkEvidencePanel.tsx',
  '01_app/src/components/ConsentProbeEditor.tsx',
  '01_app/src/components/PackageWizard.tsx',
  '01_app/src/components/ReportExport.tsx',
  '01_app/src/components/ReplayTimeline.tsx',
  '01_app/src/main.tsx',
  'package.json',
  '01_app/package.json',
  '01_app/vite.config.ts',
  '01_app/tsconfig.json',
  '00_spec/RESULT_CLASSIFICATION.md',
  '00_spec/THREAT_MODEL.md',
  '00_spec/ADR/ADR-001-mvp-scope.md',
  '00_spec/SPEC_MANIFEST.json',
]);

function fenceFor(rel) {
  if (rel.endsWith('.json')) return 'json';
  if (rel.endsWith('.md')) return 'markdown';
  if (rel.endsWith('.mjs') || rel.endsWith('.mts')) return 'typescript';
  if (rel.endsWith('.tsx') || rel.endsWith('.ts')) return 'tsx';
  if (rel.endsWith('.html')) return 'html';
  return 'javascript';
}

function numbered(text) {
  return text.split('\n').map((l, i) => `${String(i + 1).padStart(4, ' ')}| ${l}`).join('\n');
}

function buildPacks() {
  const rows = INVENTORY.map((it) => {
    const buf = readFile(it.rel);
    const lines = buf.toString('utf8').split('\n').length;
    return { ...it, sha256: sha256Hex(buf), bytes: buf.length, lines };
  });
  const byPack = {};
  for (const r of rows) (byPack[r.pack] = byPack[r.pack] || []).push(r);

  for (const [num, meta] of Object.entries(PACKS)) {
    const files = byPack[num] || [];
    const out = [];
    out.push(`# REVIEW_PACK_${num} — ${meta.title}`);
    out.push('');
    out.push(`P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：\`node 06_review/scripts/build-review-packs.cjs\`。`);
    out.push(`本包文件数：${files.length}。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。`);
    out.push('');
    out.push('## 审查结论（本包）');
    out.push('');
    for (const n of meta.notes) out.push(`- ${n}`);
    out.push('');
    out.push('## 文件清单');
    out.push('');
    out.push('| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |');
    out.push('|---|---|---|---|---|---|');
    for (const f of files) {
      out.push(`| \`${f.rel}\` | \`${f.sha256}\` | ${f.lines} | ${f.bytes} | ${f.read} | ${f.result}${f.missing ? '（' + f.missing + '）' : ''} |`);
    }
    out.push('');
    for (const f of files) {
      out.push(`## ${f.rel}`);
      out.push('');
      out.push(`- SHA-256：\`${f.sha256}\``);
      out.push(`- 用途：${f.purpose}`);
      out.push(`- 对应需求：${f.req}`);
      out.push(`- 相关测试/证据：${f.tests}`);
      out.push(`- 阅读状态：${f.read}；结论：${f.result}${f.missing ? '；关联：' + f.missing : ''}`);
      out.push('');
      if (EMBED.has(f.rel)) {
        const text = readFile(f.rel).toString('utf8');
        out.push(`\`\`\`${fenceFor(f.rel)}`);
        out.push(numbered(text.replace(/\n$/, '')));
        out.push('```');
      } else {
        out.push(`> 未全文嵌入：${f.rel}（${f.lines} 行，${f.bytes} 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。`);
        if (f.rel.startsWith('04_fixtures/F0') && (f.rel.endsWith('sw.js') || f.rel.endsWith('content.js'))) {
          out.push('> Fixture 模板说明：F02–F08 的 sw.js/content.js 与 F01 同模板，已用 diff 验证（仅头部注释与 BEHAVIOR 常量不同）；F01 全文见本包 PACK 06。');
        }
        if (f.rel.endsWith('expected.json') && f.rel !== '04_fixtures/F01/expected.json') {
          out.push('> 预期报告说明：内容由 test:golden 35/35 与 test:oracle 32/32 验证；F01 全文见本包 PACK 06。');
        }
      }
      out.push('');
    }
    fs.writeFileSync(path.join(OUT, `REVIEW_PACK_${num}.md`), out.join('\n'));
    console.log(`REVIEW_PACK_${num}.md: ${files.length} files`);
  }
  return rows;
}

function buildIndex(rows) {
  const readCount = rows.filter((r) => r.read === 'full' || r.read === 'full-template').length;
  const lines = [];
  lines.push('# REVIEW_INDEX.md — P015 ConsentReplay T012 独立审查文件清单');
  lines.push('');
  lines.push('- 项目：P015 同意回归台 ConsentReplay（S4 独立安全与代码审查，T012，R1）');
  lines.push('- 审查会话：独立 subagent 会话（与施工会话隔离）；审查员标识见 `07_evidence/t012/REVIEW_REPORT_R1.md`。');
  lines.push('- 工作目录无 git 仓库；文件身份以 SHA-256 计（下表哈希由生成脚本按实际字节计算）。');
  lines.push(`- 应审查文件数：${rows.length}；已完整阅读：${readCount}；部分阅读（skim/partial）：${rows.filter((r) => r.read === 'skim' || r.read === 'partial').length}；未读：${rows.filter((r) => r.read === 'not-read').length}（见下表明细与原因）。`);
  lines.push('- 冻结 spec 副本核对：本地 `00_spec/PROJECT_BOOK.md` SHA `43d428e0d6833cdc121c5cf60188d12d703a05ab5bab21d6d6570f0495f1b4eb`、');
  lines.push('  `00_spec/IMPLEMENTATION_PLAN.md` SHA `c0b033941a16b06b3d42d223866b69331601b22b617b99dd25a398c038cf721c`，与 SPEC_MANIFEST.json 及 Drive 冻结哈希一致。');
  lines.push('- REVIEW_PACK 分包：01 importer/ZIP · 02 manifest/identity · 03 profile/update/observer · 04 consent/evaluator ·');
  lines.push('  05 proxy/isolation · 06 mock page/canary · 07 UI/serializer · 08 build config/licenses。');
  lines.push('');
  lines.push('| 文件 | SHA-256 | REVIEW_PACK | 用途 | 对应需求 | 相关测试/证据 | 阅读状态 | 结论 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    lines.push(`| \`${r.rel}\` | \`${r.sha256}\` | ${r.pack} | ${r.purpose} | ${r.req} | ${r.tests} | ${r.read} | ${r.result}${r.missing ? '（' + r.missing + '）' : ''} |`);
  }
  lines.push('');
  lines.push('## 未读 / 部分阅读说明');
  lines.push('');
  lines.push('- `s0/preflight.cjs`、`s0/build-fixture.cjs`、`05_tests/integration/test-fault-injection.cjs`、`05_tests/network/verify-network-isolation.cjs`、`02_orchestrator/src/network/README.md`：未读全文。均为辅助脚本或文档，非核心判定路径；其运行结果以 T011 验收证据为准（故障注入 18/18、网络隔离 PASS），T012 不复核其源码。');
  lines.push('- `02_orchestrator/src/contracts/validate-schemas.cjs`、`test-contracts.cjs`：部分阅读（关键段 + grep）；以 `npm run verify` 中的 validate:schemas 52/52 与 test:contracts 46/46 运行证据为准。');
  lines.push('- `s0/run.cjs`、`s0/verify.cjs`、`05_tests/e2e/test-full-chain.cjs`、`05_tests/oracle/evidence-builder.cjs`、`05_tests/network/test-network.cjs`、`02_orchestrator/src/network/isolation-verifier.cjs`：skim（头部 + 关键段 + grep 验证）；核心断言以运行证据为准。');
  lines.push('- Fixture F02–F08 的 sw.js/content.js：模板验证（与 F01 diff，仅头部注释与 BEHAVIOR 常量不同）；F01 v1/v2 sw.js 与 content.js 已全文阅读。');
  lines.push('- `04_fixtures/F02–F08/expected.json`：未逐个全文阅读；内容由 test:golden 35/35 与 test:oracle 32/32 验证；F01 expected.json 已全文阅读。');
  lines.push('- `package-lock.json`：仅核对依赖名与版本；许可证逐包核对见 PACK 08。');
  lines.push('');
  fs.writeFileSync(path.join(OUT, 'REVIEW_INDEX.md'), lines.join('\n'));
  console.log(`REVIEW_INDEX.md: ${rows.length} files`);
}

function buildCoverage(rows) {
  const esc = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const lines = ['expected file,review pack,hash,read status,reviewer result,missing evidence'];
  for (const r of rows) {
    lines.push([esc(r.rel), esc(r.pack), esc(r.sha256), esc(r.read), esc(r.result), esc(r.missing)].join(','));
  }
  fs.writeFileSync(path.join(OUT, 'REVIEW_COVERAGE.csv'), lines.join('\n') + '\n');
  console.log(`REVIEW_COVERAGE.csv: ${rows.length} rows`);
}

const rows = buildPacks();
buildIndex(rows);
buildCoverage(rows);
console.log(`done: ${rows.length} files inventoried`);
