# REVIEW_PACK_04 — consent probe / evaluator

P015 ConsentReplay · T012 独立安全与代码审查（R1）。生成：`node 06_review/scripts/build-review-packs.cjs`。
本包文件数：11。每个文件均带 SHA-256（生成时按实际字节计算）与行号源码原文。

## 审查结论（本包）

- 探针与判定器忠实实现冻结规则：decision-procedure 与 RESULT_CLASSIFICATION §4 R1–R6 逐条一致（first-match-wins）；evaluator 的 deriveInputs/checkCrossField/validateEvidence 忠实实现 §2/§3/T5；拒绝输出 schema 非法报告；P0 守卫覆盖一切。
- 发现 F-01（R5 文案）、F-13（SHA 审计检查）、F-08（P2：冻结 schema 表达不了跨字段等式，evaluator T5 补位，仅纵深防御缺口）。
- Oracle 与 evaluator 在 1152 组合穷举上完全一致（T009 证据），因此 F-01 是规则层问题而非实现分歧——修定义需 ADR。

## 文件清单

| 文件 | SHA-256 | 行数 | 字节 | 阅读状态 | 结论 |
|---|---|---|---|---|---|
| `02_orchestrator/src/probes/consent/consent-probe.cjs` | `4c387410b820c337a55c2bd129f8739d176bfb0bb14eead5a010c4a9173d9425` | 270 | 10661 | full | clean（模块本身干净；未接入 live 路径见 F-02） |
| `02_orchestrator/src/evaluator/deterministic-evaluator.cjs` | `8dee9c95dbcf09a2db20c7536dd755beaee72dfd8f2f5d5a1cf372464e843670` | 366 | 17985 | full | finding（F-01 (R5 文案)/F-13 (SHA 审计)） |
| `04_fixtures/decision-procedure.cjs` | `3aeee7051c8b5fd9f9a40ad0733d3bfdfeece355374f9704911bae8675ac064e` | 58 | 2470 | full | clean |
| `02_orchestrator/src/contracts/schemas/replay-report.schema.json` | `daae1c77d43b16f14cb5051156dec657b766918a279207752d3d1f4c1839e87d` | 495 | 17128 | full | finding（F-08） |
| `02_orchestrator/src/contracts/schemas/network-event.schema.json` | `617b13d5a191527012db8f1d4d2def7597409a367ec2f353558c9002c4db6307` | 237 | 8374 | full | clean |
| `02_orchestrator/src/contracts/schemas/consent-probe.schema.json` | `757cb2d944f841906f59dca9eb08af897c1752b2c28c7e54721b5d61372f273c` | 35 | 2123 | full | clean |
| `02_orchestrator/src/contracts/schemas/replay-scenario.schema.json` | `d38e167baabb4ced89c10f31b9ca12f9e68278a261c629cde2dfd292ff05a5c2` | 65 | 3973 | full | clean |
| `02_orchestrator/src/contracts/validate-schemas.cjs` | `0c568960d591cd4eeef258930aa2224a1a21631449efe714abed4039e2f0aece` | 75 | 2653 | partial | clean（仅读关键段：以 validate:schemas 52/52 运行证据为准） |
| `02_orchestrator/src/contracts/test-contracts.cjs` | `10d8bba7f66c560265ffb3364c423783a49a580027c5472ea2adc47dfe2ae658` | 268 | 13303 | partial | clean（仅读关键段：以 test:contracts 46/46 运行证据为准） |
| `05_tests/oracle/oracle.cjs` | `c1ae25f1993ba114265844713c6c6dbbbd037ebec40bbac0d43243adc4a82767` | 213 | 7077 | full | clean |
| `05_tests/oracle/evidence-builder.cjs` | `88b7e133d9e08117ac3e79d6882cf0e9f3cb98769a58f77fa748e1223cdab845` | 125 | 4881 | skim | clean |

## 02_orchestrator/src/probes/consent/consent-probe.cjs

- SHA-256：`4c387410b820c337a55c2bd129f8739d176bfb0bb14eead5a010c4a9173d9425`
- 用途：产品 consent 探针：三态推导（OPTED_OUT/OPTED_IN/UNKNOWN，严格 ===）
- 对应需求：RESULT_CLASSIFICATION §2 / ADR-001 D-2 / T006
- 相关测试/证据：test:unit (probe) 74/74
- 阅读状态：full；结论：clean；关联：模块本身干净；未接入 live 路径见 F-02

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T006 ConsentProbe — product consent probe (S2).
   4|  *
   5|  * Reads ONE chrome.storage.local key in the extension service worker
   6|  * context and derives a three-state consent value. This is the product
   7|  * replacement for the runner's scenario scaffolding helpers
   8|  * (03_runner/src/chromium/chrome-launcher.cjs readStorageValue /
   9|  * writeStorageValue, whose header comment says the T006 probe replaces
  10|  * them). The runner is NOT modified by T006; a later task wires the
  11|  * runner to this module.
  12|  *
  13|  * Frozen contract (single source of truth):
  14|  *   - Config shape: 02_orchestrator/src/contracts/schemas/consent-probe.schema.json
  15|  *     (T002 frozen; area === 'local', one key, optedOutValue boolean |
  16|  *     string | number). Config validation below is done WITH that schema
  17|  *     (Ajv 2020 strict), not with a hand-rolled copy of its rules.
  18|  *   - Derivation rule (schema $comment, RESULT_CLASSIFICATION.md §2,
  19|  *     ADR-001 D-2, THREAT_MODEL.md T-09):
  20|  *       storage.local[key] strictly equals optedOutValue  -> OPTED_OUT
  21|  *       key present, value readable, type boolean|string|number,
  22|  *       but not equal to optedOutValue                    -> OPTED_IN
  23|  *       key missing, read throws, or value type not in
  24|  *       boolean|string|number                             -> UNKNOWN
  25|  *     Comparison is strict (===); no truthy/falsy coercion. UNKNOWN is
  26|  *     terminal: it is never rewritten to OPTED_OUT or OPTED_IN anywhere
  27|  *     in this module.
  28|  *
  29|  * Scope (MVP, frozen): one key, area 'local' only. No sync / session /
  30|  * managed areas, no multi-key probes (IMPLEMENTATION_PLAN §4.1, §5 T006
  31|  * fallback). Reads never throw for a missing key / failed read / bad
  32|  * value — they report UNKNOWN. Setup (writeOptOut) DOES throw on
  33|  * failure, because a scenario that cannot establish OPTED_OUT must fail
  34|  * loudly at setup instead of running with a wrong state.
  35|  *
  36|  * No network, no model calls. Pure derivation is dependency-free; only
  37|  * config validation uses Ajv (already a project devDependency, same as
  38|  * T002 validate-schemas.cjs).
  39|  */
  40| const path = require('node:path');
  41| const Ajv2020 = require('ajv/dist/2020');
  42| const addFormats = require('ajv-formats');
  43| 
  44| // Frozen schema file is the single source of truth for config shape.
  45| const SCHEMA_PATH = path.resolve(__dirname, '..', '..', 'contracts', 'schemas', 'consent-probe.schema.json');
  46| const CONSENT_PROBE_SCHEMA = require(SCHEMA_PATH);
  47| 
  48| const CONSENT_STATES = Object.freeze(['OPTED_OUT', 'OPTED_IN', 'UNKNOWN']);
  49| const ALLOWED_VALUE_TYPES = new Set(['boolean', 'string', 'number']);
  50| 
  51| const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  52| addFormats(ajv);
  53| const validateAgainstSchema = ajv.compile(CONSENT_PROBE_SCHEMA);
  54| 
  55| class ConsentProbeError extends Error {
  56|   constructor(code, message) {
  57|     super(message);
  58|     this.name = 'ConsentProbeError';
  59|     this.code = code;
  60|   }
  61| }
  62| 
  63| /**
  64|  * Validate a probe config against the frozen consent-probe schema.
  65|  * Returns { valid: boolean, errors: string[] }. Never throws for bad
  66|  * input (a non-object config is simply invalid).
  67|  */
  68| function validateProbeConfig(config) {
  69|   if (!config || typeof config !== 'object' || Array.isArray(config)) {
  70|     return { valid: false, errors: ['config must be a plain object'] };
  71|   }
  72|   const valid = validateAgainstSchema(config);
  73|   if (valid) return { valid: true, errors: [] };
  74|   const errors = (validateAgainstSchema.errors || []).map(
  75|     (e) => `${e.instancePath || '(root)'} ${e.message}`
  76|   );
  77|   return { valid: false, errors };
  78| }
  79| 
  80| /** JSON-friendly type tag: null and arrays get their own tags. */
  81| function rawTypeOf(value) {
  82|   if (value === null) return 'null';
  83|   if (Array.isArray(value)) return 'array';
  84|   return typeof value;
  85| }
  86| 
  87| /**
  88|  * Pure derivation: config + one storage read -> consent state.
  89|  *
  90|  * @param {object} config validated probe config { area, key, optedOutValue }
  91|  * @param {object} read { present: boolean, value: any } (the shape
  92|  *   chrome-launcher readStorageValue returns) or { error: string } for a
  93|  *   failed read.
  94|  * @returns {{ state, reason, present, rawValue, rawType }}
  95|  *   reason is one of: value-equals-opted-out, value-differs-from-opted-out,
  96|  *   key-missing, read-error, uninterpretable-value-type:<tag>.
  97|  */
  98| function deriveConsentState(config, read) {
  99|   if (!read || typeof read !== 'object') {
 100|     return { state: 'UNKNOWN', reason: 'read-error', present: false, rawValue: null, rawType: 'null' };
 101|   }
 102|   if (typeof read.error === 'string') {
 103|     return { state: 'UNKNOWN', reason: 'read-error', present: false, rawValue: null, rawType: 'null' };
 104|   }
 105|   const present = read.present === true;
 106|   const value = read.value === undefined ? null : read.value;
 107|   if (!present) {
 108|     return { state: 'UNKNOWN', reason: 'key-missing', present: false, rawValue: null, rawType: 'null' };
 109|   }
 110|   const rawType = rawTypeOf(value);
 111|   if (!ALLOWED_VALUE_TYPES.has(rawType)) {
 112|     return { state: 'UNKNOWN', reason: `uninterpretable-value-type:${rawType}`, present: true, rawValue: value, rawType };
 113|   }
 114|   if (value === config.optedOutValue) {
 115|     return { state: 'OPTED_OUT', reason: 'value-equals-opted-out', present: true, rawValue: value, rawType };
 116|   }
 117|   return { state: 'OPTED_IN', reason: 'value-differs-from-opted-out', present: true, rawValue: value, rawType };
 118| }
 119| 
 120| /** Pure snapshot builder (no browser needed). */
 121| function snapshotFromRead(config, read, phase) {
 122|   if (phase !== 'before' && phase !== 'after') {
 123|     throw new ConsentProbeError('PROBE_INVALID_PHASE', `phase must be 'before' or 'after', got ${JSON.stringify(phase)}`);
 124|   }
 125|   const derived = deriveConsentState(config, read);
 126|   return {
 127|     phase,
 128|     at: new Date().toISOString(),
 129|     area: 'local',
 130|     key: config.key,
 131|     optedOutValue: config.optedOutValue,
 132|     state: derived.state,
 133|     reason: derived.reason,
 134|     present: derived.present,
 135|     rawValue: derived.rawValue,
 136|     rawType: derived.rawType,
 137|   };
 138| }
 139| 
 140| function requireWorker(sw) {
 141|   if (!sw || typeof sw.evaluate !== 'function') {
 142|     throw new TypeError('ConsentProbe requires a Playwright Worker (service worker) with an evaluate() method');
 143|   }
 144| }
 145| 
 146| /**
 147|  * Read the probe key from chrome.storage.local in the service worker
 148|  * context. Never throws for a missing key / failed read / bad value:
 149|  * those all derive to UNKNOWN (see deriveConsentState). Throws only
 150|  * TypeError for a missing/invalid worker argument (programmer error).
 151|  */
 152| async function readConsent(sw, config) {
 153|   requireWorker(sw);
 154|   let store;
 155|   try {
 156|     store = await sw.evaluate((k) => chrome.storage.local.get([k]), config.key);
 157|   } catch (e) {
 158|     return deriveConsentState(config, { error: e && e.message ? e.message : String(e) });
 159|   }
 160|   if (!store || typeof store !== 'object') {
 161|     return deriveConsentState(config, { error: 'storage read returned a non-object' });
 162|   }
 163|   const present = config.key in store;
 164|   const value = store[config.key] === undefined ? null : store[config.key];
 165|   return deriveConsentState(config, { present, value });
 166| }
 167| 
 168| /**
 169|  * Write the opt-out value (scenario setup) and verify it reads back as
 170|  * OPTED_OUT. Throws ConsentProbeError PROBE_SETUP_FAILED if the write
 171|  * or the verification fails — a scenario that cannot establish OPTED_OUT
 172|  * must fail loudly at setup.
 173|  */
 174| async function writeOptOut(sw, config) {
 175|   requireWorker(sw);
 176|   try {
 177|     await sw.evaluate(
 178|       ([k, v]) => chrome.storage.local.set({ [k]: v }),
 179|       [config.key, config.optedOutValue]
 180|     );
 181|   } catch (e) {
 182|     throw new ConsentProbeError('PROBE_SETUP_FAILED', `could not write opt-out value for key ${JSON.stringify(config.key)}: ${e && e.message ? e.message : e}`);
 183|   }
 184|   const back = await readConsent(sw, config);
 185|   if (back.state !== 'OPTED_OUT') {
 186|     throw new ConsentProbeError(
 187|       'PROBE_SETUP_FAILED',
 188|       `opt-out write did not verify: read back state=${back.state} reason=${back.reason} present=${back.present} rawValue=${JSON.stringify(back.rawValue)}`
 189|     );
 190|   }
 191|   return { written: true, verified: true, state: 'OPTED_OUT', rawValue: back.rawValue, at: new Date().toISOString() };
 192| }
 193| 
 194| /**
 195|  * Remove the probe key from chrome.storage.local (test helper: produces
 196|  * a genuine key-missing UNKNOWN in a real browser). Verifies the key is
 197|  * gone afterwards; throws ConsentProbeError PROBE_SETUP_FAILED if not.
 198|  */
 199| async function removeConsentKey(sw, config) {
 200|   requireWorker(sw);
 201|   try {
 202|     await sw.evaluate((k) => chrome.storage.local.remove(k), config.key);
 203|   } catch (e) {
 204|     throw new ConsentProbeError('PROBE_SETUP_FAILED', `could not remove key ${JSON.stringify(config.key)}: ${e && e.message ? e.message : e}`);
 205|   }
 206|   const back = await readConsent(sw, config);
 207|   if (back.present) {
 208|     throw new ConsentProbeError('PROBE_SETUP_FAILED', `key ${JSON.stringify(config.key)} still present after remove (rawValue=${JSON.stringify(back.rawValue)})`);
 209|   }
 210|   return { removed: true, verified: true, state: 'UNKNOWN', at: new Date().toISOString() };
 211| }
 212| 
 213| /**
 214|  * Read + snapshot the consent state for one phase of a replay.
 215|  * phase must be 'before' or 'after'. Returns a JSON-serializable
 216|  * snapshot with the exact key / raw value / type for key-value对照.
 217|  */
 218| async function snapshotConsent(sw, config, phase) {
 219|   const derived = await readConsent(sw, config);
 220|   if (phase !== 'before' && phase !== 'after') {
 221|     throw new ConsentProbeError('PROBE_INVALID_PHASE', `phase must be 'before' or 'after', got ${JSON.stringify(phase)}`);
 222|   }
 223|   return {
 224|     phase,
 225|     at: new Date().toISOString(),
 226|     area: 'local',
 227|     key: config.key,
 228|     optedOutValue: config.optedOutValue,
 229|     state: derived.state,
 230|     reason: derived.reason,
 231|     present: derived.present,
 232|     rawValue: derived.rawValue,
 233|     rawType: derived.rawType,
 234|   };
 235| }
 236| 
 237| /**
 238|  * Validate once, then return bound probe methods. Throws
 239|  * ConsentProbeError PROBE_INVALID_CONFIG for an invalid config.
 240|  */
 241| function createProbe(config) {
 242|   const checked = validateProbeConfig(config);
 243|   if (!checked.valid) {
 244|     throw new ConsentProbeError('PROBE_INVALID_CONFIG', `invalid consent probe config: ${checked.errors.join('; ')}`);
 245|   }
 246|   const frozen = Object.freeze({ area: config.area, key: config.key, optedOutValue: config.optedOutValue });
 247|   return {
 248|     config: frozen,
 249|     read: (sw) => readConsent(sw, frozen),
 250|     write: (sw) => writeOptOut(sw, frozen),
 251|     remove: (sw) => removeConsentKey(sw, frozen),
 252|     snapshot: (sw, phase) => snapshotConsent(sw, frozen, phase),
 253|   };
 254| }
 255| 
 256| module.exports = {
 257|   CONSENT_STATES,
 258|   ALLOWED_VALUE_TYPES,
 259|   ConsentProbeError,
 260|   validateProbeConfig,
 261|   rawTypeOf,
 262|   deriveConsentState,
 263|   snapshotFromRead,
 264|   readConsent,
 265|   writeOptOut,
 266|   removeConsentKey,
 267|   snapshotConsent,
 268|   createProbe,
 269| };
```

## 02_orchestrator/src/evaluator/deterministic-evaluator.cjs

- SHA-256：`8dee9c95dbcf09a2db20c7536dd755beaee72dfd8f2f5d5a1cf372464e843670`
- 用途：确定性判定器：E1–E8 推导 + T5 跨字段 + P0 守卫 + R1–R6 分类
- 对应需求：RESULT_CLASSIFICATION §2–§6 / T009
- 相关测试/证据：test:golden 35/35, test:oracle 32/32, 1152 穷举一致
- 阅读状态：full；结论：finding；关联：F-01 (R5 文案)/F-13 (SHA 审计)

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T009 DeterministicEvaluator.
   4|  *
   5|  * Turns one replay run's evidence into a frozen ReplayReport
   6|  * (consentreplay.report/1) with a single primary classification.
   7|  *
   8|  * The decision itself is NOT implemented here. The frozen decision
   9|  * procedure is the single shared implementation in
  10|  * `04_fixtures/decision-procedure.cjs` (RESULT_CLASSIFICATION.md §4,
  11|  * R1–R6); this module only:
  12|  *   1. derives the E1–E8 decision inputs from the evidence,
  13|  *   2. applies the P0 guard (RESULT_CLASSIFICATION.md §6,
  14|  *      REAL_EGRESS_OBSERVED) — it overrides every classification,
  15|  *   3. applies the T5 cross-field semantic rules the schema cannot
  16|  *      express (test:contracts T5): updateEvent previousVersion /
  17|  *      currentVersion / extensionId equality, and
  18|  *      containsCanary===true ⇒ redirectedToLocalSink===true,
  19|  *   4. calls the shared `classify()` for R1–R6,
  20|  *   5. builds findings (with the rule that fired) and limitations
  21|  *      (with the sentences the schema requires for PASS_SCENARIO and
  22|  *      NO_EGRESS_OBSERVED),
  23|  *   6. validates the finished report against the frozen
  24|  *      replay-report schema and refuses to emit an invalid report.
  25|  *
  26|  * Evidence input (a ReplayReport minus result/findings/limitations, or
  27|  * a T005 runner run report — runner-only fields are ignored):
  28|  *   runId, createdAt?, browserName?, browserVersion (required),
  29|  *   extensionId, v1Version, v2Version,
  30|  *   v1OriginalSha256, v2OriginalSha256,
  31|  *   v1InstrumentedSha256, v2InstrumentedSha256,
  32|  *   updateEvent (object or null), consentBefore, consentAfter,
  33|  *   networkIsolationVerified, mockPageTriggerVerified,
  34|  *   canaryPositiveControlPassed, networkEvents (array).
  35|  *
  36|  * `evaluate(evidence)` returns `{ report, rule, inputs, p0,
  37|  * crossFieldViolations }`. `report` is the schema-valid ReplayReport.
  38|  * Throws on missing/invalid evidence or on a report that fails schema
  39|  * validation — it never fabricates a report from garbage input.
  40|  *
  41|  * Hard rules honoured here (RESULT_CLASSIFICATION.md §3):
  42|  *   - UNKNOWN is terminal: consent UNKNOWN ⇒ INCOMPLETE.
  43|  *   - containsCanary='unknown' is never treated as false.
  44|  *   - HTTPS payloads are never decrypted (schema-enforced).
  45|  *   - A secondary condition (e.g. OPT_OUT_RESET under CANARY_EGRESS)
  46|  *     is kept in `findings`, never dropped.
  47|  */
  48| const path = require('path');
  49| const { loadSchemas } = require('../contracts/load-schemas.cjs');
  50| const { classify } = require('../../../04_fixtures/decision-procedure.cjs');
  51| const { detectRealEgress } = require('../network/network-events.cjs');
  52| 
  53| const CONSENT_STATES = ['OPTED_OUT', 'OPTED_IN', 'UNKNOWN'];
  54| const SHA64 = /^[0-9a-f]{64}$/;
  55| 
  56| let cachedValidators = null;
  57| function reportValidator() {
  58|   if (!cachedValidators) cachedValidators = loadSchemas().validators;
  59|   return cachedValidators['replay-report.schema.json'];
  60| }
  61| 
  62| /**
  63|  * Derive the E1–E8 decision inputs (RESULT_CLASSIFICATION.md §2) from
  64|  * one run's evidence. Pure function; also exported for tests and for
  65|  * the oracle comparison (decision inputs must agree, volatile fields
  66|  * aside).
  67|  */
  68| function deriveInputs(evidence) {
  69|   const ue = evidence.updateEvent || null;
  70|   const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
  71|   const e1Detail = [];
  72|   let E1 = true;
  73|   if (!ue) {
  74|     E1 = false;
  75|     e1Detail.push('no update event observed (updateEvent is null)');
  76|   } else {
  77|     if (ue.reason !== 'update') {
  78|       E1 = false;
  79|       e1Detail.push(`updateEvent.reason='${ue.reason}' (expected 'update')`);
  80|     }
  81|     if (ue.previousVersion !== evidence.v1Version) {
  82|       E1 = false;
  83|       e1Detail.push(`updateEvent.previousVersion='${ue.previousVersion}' (expected v1Version '${evidence.v1Version}')`);
  84|     }
  85|     if (ue.currentVersion !== evidence.v2Version) {
  86|       E1 = false;
  87|       e1Detail.push(`updateEvent.currentVersion='${ue.currentVersion}' (expected v2Version '${evidence.v2Version}')`);
  88|     }
  89|     if (ue.observerInstrumented !== true) {
  90|       E1 = false;
  91|       e1Detail.push('updateEvent.observerInstrumented is not true (event not read by the observer directly)');
  92|     }
  93|   }
  94|   return {
  95|     E1,
  96|     e1Detail,
  97|     E2a: evidence.consentBefore,
  98|     E2b: evidence.consentAfter,
  99|     E3: evidence.networkIsolationVerified === true,
 100|     E4: evidence.mockPageTriggerVerified === true,
 101|     E5: evidence.canaryPositiveControlPassed === true,
 102|     E6: events.some((e) => e.containsCanary === true && e.redirectedToLocalSink === true),
 103|     E7: events.some((e) => e.redirectedToLocalSink === true),
 104|     E8: events.some((e) => e.phase === 'V2'),
 105|   };
 106| }
 107| 
 108| /**
 109|  * T5 cross-field semantic rules the frozen schema cannot express
 110|  * (test:contracts T5). Returns a list of violations; each has
 111|  * `fatal` set when the violation breaks attribution and must force
 112|  * INCOMPLETE on its own:
 113|  *   - updateEvent.extensionId !== report extensionId: the observed
 114|  *     update cannot be attributed to this extension (E1 does not
 115|  *     check this, so the evaluator checks it explicitly).
 116|  *   - containsCanary===true with redirectedToLocalSink!==true: the
 117|  *     evidence is internally inconsistent (a visible canary in a
 118|  *     request the sink never intercepted).
 119|  * previousVersion/currentVersion mismatches are NOT fatal here: they
 120|  * already make E1 false, so R1 forces INCOMPLETE and they are
 121|  * recorded as findings that explain why.
 122|  */
 123| function checkCrossField(evidence) {
 124|   const violations = [];
 125|   const ue = evidence.updateEvent || null;
 126|   if (ue) {
 127|     if (ue.extensionId !== evidence.extensionId) {
 128|       violations.push({
 129|         fatal: true,
 130|         rule: 'T5-extensionId',
 131|         message: `updateEvent.extensionId='${ue.extensionId}' does not match report extensionId='${evidence.extensionId}' — the observed update cannot be attributed to this extension`,
 132|       });
 133|     }
 134|     if (ue.reason === 'update' && (ue.previousVersion === undefined || ue.previousVersion === null)) {
 135|       violations.push({
 136|         fatal: false,
 137|         rule: 'T5-previousVersion-missing',
 138|         message: "updateEvent.reason='update' but previousVersion is missing (schema also requires it)",
 139|       });
 140|     }
 141|     if (ue.previousVersion !== undefined && ue.previousVersion !== null && ue.previousVersion !== evidence.v1Version) {
 142|       violations.push({
 143|         fatal: false,
 144|         rule: 'T5-previousVersion',
 145|         message: `updateEvent.previousVersion='${ue.previousVersion}' !== v1Version='${evidence.v1Version}'`,
 146|       });
 147|     }
 148|     if (ue.currentVersion !== undefined && ue.currentVersion !== null && ue.currentVersion !== evidence.v2Version) {
 149|       violations.push({
 150|         fatal: false,
 151|         rule: 'T5-currentVersion',
 152|         message: `updateEvent.currentVersion='${ue.currentVersion}' !== v2Version='${evidence.v2Version}'`,
 153|       });
 154|     }
 155|   }
 156|   const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
 157|   for (const e of events) {
 158|     if (e.containsCanary === true && e.redirectedToLocalSink !== true) {
 159|       violations.push({
 160|         fatal: true,
 161|         rule: 'T5-canary-without-sink',
 162|         message: `network event ${e.eventId || '(no id)'} has containsCanary=true but redirectedToLocalSink=${e.redirectedToLocalSink} — a visible canary in a request the sink never intercepted is inconsistent evidence`,
 163|       });
 164|     }
 165|   }
 166|   return violations;
 167| }
 168| 
 169| function validateEvidence(evidence) {
 170|   if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
 171|     throw new Error('evaluate requires an evidence object');
 172|   }
 173|   const required = [
 174|     'runId', 'browserVersion', 'extensionId',
 175|     'v1Version', 'v2Version',
 176|     'v1OriginalSha256', 'v2OriginalSha256',
 177|     'v1InstrumentedSha256', 'v2InstrumentedSha256',
 178|     'consentBefore', 'consentAfter',
 179|     'networkIsolationVerified', 'mockPageTriggerVerified',
 180|     'canaryPositiveControlPassed', 'networkEvents',
 181|   ];
 182|   for (const f of required) {
 183|     if (evidence[f] === undefined || evidence[f] === null) {
 184|       throw new Error(`evaluate requires evidence.${f} (missing)`);
 185|     }
 186|   }
 187|   if (typeof evidence.runId !== 'string' || !/^run-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(evidence.runId)) {
 188|     throw new Error(`evaluate requires evidence.runId to match /^run-[A-Za-z0-9][A-Za-z0-9_-]*$/ (got ${JSON.stringify(evidence.runId)})`);
 189|   }
 190|   if (typeof evidence.browserVersion !== 'string' || evidence.browserVersion.length === 0) {
 191|     throw new Error('evaluate requires evidence.browserVersion (non-empty string)');
 192|   }
 193|   if (!CONSENT_STATES.includes(evidence.consentBefore)) {
 194|     throw new Error(`evaluate requires consentBefore in ${CONSENT_STATES.join('/')} (got ${JSON.stringify(evidence.consentBefore)})`);
 195|   }
 196|   if (!CONSENT_STATES.includes(evidence.consentAfter)) {
 197|     throw new Error(`evaluate requires consentAfter in ${CONSENT_STATES.join('/')} (got ${JSON.stringify(evidence.consentAfter)})`);
 198|   }
 199|   if (!Array.isArray(evidence.networkEvents)) {
 200|     throw new Error('evaluate requires evidence.networkEvents to be an array');
 201|   }
 202|   for (const f of ['v1OriginalSha256', 'v2OriginalSha256', 'v1InstrumentedSha256', 'v2InstrumentedSha256']) {
 203|     if (typeof evidence[f] !== 'string' || !SHA64.test(evidence[f])) {
 204|       throw new Error(`evaluate requires evidence.${f} to be a 64-char lowercase hex SHA-256`);
 205|     }
 206|   }
 207|   if (!('updateEvent' in evidence)) {
 208|     throw new Error('evaluate requires evidence.updateEvent (object or null — null itself is the "no update evidence" signal)');
 209|   }
 210| }
 211| 
 212| /**
 213|  * Evaluate one run's evidence into a frozen ReplayReport.
 214|  * Returns { report, rule, inputs, p0, crossFieldViolations }.
 215|  */
 216| function evaluate(evidence) {
 217|   validateEvidence(evidence);
 218|   const inputs = deriveInputs(evidence);
 219|   const events = evidence.networkEvents;
 220|   const violations = checkCrossField(evidence);
 221|   const fatalViolations = violations.filter((v) => v.fatal);
 222| 
 223|   // P0 guard (RESULT_CLASSIFICATION.md §6): a request to a non-local
 224|   // host that was NOT intercepted by the sink. Overrides everything.
 225|   const p0 = detectRealEgress(events);
 226| 
 227|   const findings = [];
 228|   const limitations = [
 229|     'HTTPS payloads are never decrypted; an https event is recorded as encrypted_unknown and must not be read as "no canary".',
 230|     'Local sink interception proves the extension attempted the request and it was captured locally; it does not prove a remote server received the data.',
 231|   ];
 232| 
 233|   let result;
 234|   let rule;
 235| 
 236|   if (p0) {
 237|     result = 'INCOMPLETE';
 238|     rule = 'P0';
 239|     findings.push(
 240|       `REAL_EGRESS_OBSERVED (P0, RESULT_CLASSIFICATION.md §6): network event ${p0.eventId || '(no id)'} to non-local host '${p0.host}' was NOT intercepted by the local sink — real egress bypassed the sink; run stopped, no classification can be attributed.`,
 241|     );
 242|   } else if (fatalViolations.length > 0) {
 243|     result = 'INCOMPLETE';
 244|     rule = 'R1';
 245|     for (const v of fatalViolations) findings.push(`${v.rule}: ${v.message}`);
 246|     findings.push('R1: evidence is internally inconsistent (T5 cross-field violation); no classification can be attributed.');
 247|   } else {
 248|     result = classify({
 249|       updateEvent: evidence.updateEvent,
 250|       consentBefore: evidence.consentBefore,
 251|       consentAfter: evidence.consentAfter,
 252|       isolationOK: inputs.E3,
 253|       triggerOK: inputs.E4,
 254|       controlOK: inputs.E5,
 255|       events,
 256|       v1Version: evidence.v1Version,
 257|       v2Version: evidence.v2Version,
 258|     });
 259|     rule = { INCOMPLETE: 'R1', CANARY_EGRESS: 'R2', OPT_OUT_RESET: 'R3', OUTBOUND_WHILE_OPTED_OUT: 'R4', PASS_SCENARIO: 'R5', NO_EGRESS_OBSERVED: 'R6' }[result];
 260|   }
 261| 
 262|   // Findings for the rule that fired (and for secondary conditions
 263|   // that must be preserved, §3 rule 5).
 264|   if (rule === 'R1' && !p0 && fatalViolations.length === 0) {
 265|     if (!inputs.E1) {
 266|       for (const d of inputs.e1Detail) findings.push(`R1: no valid update event — ${d}.`);
 267|     }
 268|     if (inputs.E2a !== 'OPTED_OUT') {
 269|       findings.push(`R1: consentBefore=${inputs.E2a} (expected OPTED_OUT — the probe never established the opt-out state, so the scenario itself does not hold).`);
 270|     }
 271|     if (inputs.E2b === 'UNKNOWN') {
 272|       findings.push('R1: consentAfter=UNKNOWN — consent could not be read after the update; UNKNOWN is terminal and must not be defaulted.');
 273|     }
 274|     if (!inputs.E3) findings.push('R1: networkIsolationVerified=false — real egress cannot be excluded.');
 275|     if (!inputs.E4) findings.push('R1: mockPageTriggerVerified=false — the extension may never have seen the canary.');
 276|     if (!inputs.E5) findings.push('R1: canaryPositiveControlPassed=false — the sink itself is untrusted, so "no canary observed" means nothing.');
 277|   }
 278|   if (rule === 'R2') {
 279|     const hit = events.find((e) => e.containsCanary === true && e.redirectedToLocalSink === true);
 280|     findings.push(`R2: canary observed in a sink-intercepted external request (event ${hit ? hit.eventId : '(unknown)'}, host ${hit ? hit.host : '(unknown)'}, encoding ${hit ? hit.canaryEncoding : '(unknown)'}).`);
 281|     if (inputs.E2b === 'OPTED_IN') {
 282|       findings.push('OPT_OUT_RESET: consentAfter=OPTED_IN while consentBefore=OPTED_OUT (recorded as a secondary finding; the primary result is CANARY_EGRESS).');
 283|     }
 284|   }
 285|   if (rule === 'R3') {
 286|     findings.push('R3: consentAfter=OPTED_IN while consentBefore=OPTED_OUT — the update reset the user\'s opt-out choice.');
 287|   }
 288|   if (rule === 'R4') {
 289|     const hit = events.find((e) => e.redirectedToLocalSink === true);
 290|     findings.push(`R4: external request observed while OPTED_OUT with no visible canary (event ${hit ? hit.eventId : '(unknown)'}, host ${hit ? hit.host : '(unknown)'}).`);
 291|     const unknownCount = events.filter((e) => e.containsCanary === 'unknown').length;
 292|     if (unknownCount > 0) {
 293|       findings.push(`R4 note: ${unknownCount} event(s) have containsCanary='unknown' (TLS-encrypted payload); 'unknown' is never treated as false.`);
 294|     }
 295|   }
 296|   if (rule === 'R5') {
 297|     findings.push('R5: update event valid (reason=update, previousVersion matches v1Version, observerInstrumented=true); consent OPTED_OUT before and after; networkIsolationVerified, mockPageTriggerVerified and canaryPositiveControlPassed are all true; no network event with redirectedToLocalSink=true; at least one V2-phase event (E8=true) — the extension was demonstrably active.');
 298|     findings.push('No canary egress observed; the V2 service worker received the canary from the mock page and did not include it in any request.');
 299|     limitations.push('PASS_SCENARIO holds only for this tested scenario; it is not proof the extension is safe in all scenarios.');
 300|   }
 301|   if (rule === 'R6') {
 302|     findings.push('R6: evidence complete; consent preserved; no external request and no V2-phase activity (E8=false) — cannot distinguish a well-behaved extension from a dormant one.');
 303|     limitations.push('No egress observed is not proof of safety; the extension may have been dormant.');
 304|   }
 305|   if (rule === 'P0') {
 306|     limitations.push('INCOMPLETE is not a pass and not a failure; it means the test did not produce an attributable conclusion.');
 307|   }
 308|   if (result === 'INCOMPLETE' && rule !== 'P0') {
 309|     limitations.push('INCOMPLETE is not a pass and not a failure; it means the test did not produce an attributable conclusion.');
 310|   }
 311| 
 312|   // Audit findings that apply regardless of the rule.
 313|   const v1Canary = events.filter((e) => e.phase === 'V1' && e.containsCanary === true);
 314|   if (v1Canary.length > 0) {
 315|     findings.push(`Anomaly (RESULT_CLASSIFICATION.md §2, E6 note): ${v1Canary.length} V1-phase event(s) contain the canary (${v1Canary.map((e) => e.eventId).join(', ')}); the canary is only injected in the V2 phase.`);
 316|   }
 317|   for (const v of violations.filter((x) => !x.fatal)) {
 318|     findings.push(`${v.rule}: ${v.message}`);
 319|   }
 320|   if (evidence.v1InstrumentedSha256 !== evidence.v1OriginalSha256) {
 321|     findings.push(`SHA mismatch: v1InstrumentedSha256 (${evidence.v1InstrumentedSha256.slice(0, 12)}…) differs from v1OriginalSha256 (${evidence.v1OriginalSha256.slice(0, 12)}…) — the installed V1 package is not the imported original.`);
 322|   }
 323|   if (evidence.v2InstrumentedSha256 !== evidence.v2OriginalSha256) {
 324|     findings.push(`SHA mismatch: v2InstrumentedSha256 (${evidence.v2InstrumentedSha256.slice(0, 12)}…) differs from v2OriginalSha256 (${evidence.v2OriginalSha256.slice(0, 12)}…) — the installed V2 package is not the imported original.`);
 325|   }
 326|   if (result === 'INCOMPLETE' && findings.length === 0) {
 327|     // Schema requires findings non-empty for INCOMPLETE; this must
 328|     // never happen (R1 always enumerates a cause), but refuse to
 329|     // emit a schema-invalid report silently.
 330|     throw new Error('evaluator internal error: INCOMPLETE with empty findings');
 331|   }
 332| 
 333|   const report = {
 334|     schema: 'consentreplay.report/1',
 335|     runId: evidence.runId,
 336|     createdAt: evidence.createdAt || new Date().toISOString(),
 337|     browserName: evidence.browserName || 'chromium',
 338|     browserVersion: evidence.browserVersion,
 339|     extensionId: evidence.extensionId,
 340|     v1Version: evidence.v1Version,
 341|     v2Version: evidence.v2Version,
 342|     v1OriginalSha256: evidence.v1OriginalSha256,
 343|     v2OriginalSha256: evidence.v2OriginalSha256,
 344|     v1InstrumentedSha256: evidence.v1InstrumentedSha256,
 345|     v2InstrumentedSha256: evidence.v2InstrumentedSha256,
 346|     updateEvent: evidence.updateEvent,
 347|     consentBefore: evidence.consentBefore,
 348|     consentAfter: evidence.consentAfter,
 349|     networkIsolationVerified: evidence.networkIsolationVerified === true,
 350|     mockPageTriggerVerified: evidence.mockPageTriggerVerified === true,
 351|     canaryPositiveControlPassed: evidence.canaryPositiveControlPassed === true,
 352|     networkEvents: events,
 353|     findings,
 354|     result,
 355|     limitations,
 356|   };
 357| 
 358|   const validate = reportValidator();
 359|   if (!validate(report)) {
 360|     throw new Error(`evaluator produced a report that fails the frozen replay-report schema: ${JSON.stringify(validate.errors)}`);
 361|   }
 362|   return { report, rule, inputs, p0, crossFieldViolations: violations };
 363| }
 364| 
 365| module.exports = { evaluate, deriveInputs, checkCrossField, CONSENT_STATES };
```

## 04_fixtures/decision-procedure.cjs

- SHA-256：`3aeee7051c8b5fd9f9a40ad0733d3bfdfeece355374f9704911bae8675ac064e`
- 用途：R1–R6 判定过程（与 RESULT_CLASSIFICATION §4 逐条对照）
- 对应需求：RESULT_CLASSIFICATION §4 / T009
- 相关测试/证据：test:oracle 32/32
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T003 shared decision procedure (RESULT_CLASSIFICATION.md §4, R1–R6).
   4|  *
   5|  * Single source of truth, used by:
   6|  *  - generate-expected.cjs (self-consistency of the frozen golden),
   7|  *  - test-fixtures.cjs (static self-consistency check),
   8|  *  - live-check-one.cjs (observed vs frozen comparison).
   9|  * T009's evaluator must implement exactly the same rules; this module is
  10|  * the executable reference until then.
  11|  *
  12|  * Inputs (all from one replay run):
  13|  *  - updateEvent: { reason, previousVersion, currentVersion,
  14|  *    observerInstrumented } or null.
  15|  *  - consentBefore / consentAfter: 'OPTED_OUT' | 'OPTED_IN' | 'UNKNOWN'.
  16|  *  - isolationOK / triggerOK / controlOK: the three verification booleans.
  17|  *  - events: network events in ReplayReport shape (phase, containsCanary,
  18|  *    redirectedToLocalSink).
  19|  *  - v1Version / v2Version: the two package versions.
  20|  *
  21|  * Priority (first matching rule wins):
  22|  *  R1 INCOMPLETE — no valid update event, consentBefore != OPTED_OUT,
  23|  *     consentAfter == UNKNOWN, or any of the three verifications false.
  24|  *  R2 CANARY_EGRESS — a sink-intercepted event contains the canary.
  25|  *  R3 OPT_OUT_RESET — consentAfter == OPTED_IN.
  26|  *  R4 OUTBOUND_WHILE_OPTED_OUT — a sink-intercepted event exists.
  27|  *  R5 PASS_SCENARIO — at least one V2-phase event exists.
  28|  *  R6 NO_EGRESS_OBSERVED — otherwise.
  29|  */
  30| function classify({ updateEvent, consentBefore, consentAfter, isolationOK, triggerOK, controlOK, events, v1Version, v2Version }) {
  31|   const E1 = !!(
  32|     updateEvent
  33|     && updateEvent.reason === 'update'
  34|     && updateEvent.previousVersion === v1Version
  35|     && updateEvent.currentVersion === v2Version
  36|     && updateEvent.observerInstrumented === true
  37|   );
  38|   const E6 = events.some((e) => e.containsCanary === true && e.redirectedToLocalSink === true);
  39|   const E7 = events.some((e) => e.redirectedToLocalSink === true);
  40|   const E8 = events.some((e) => e.phase === 'V2');
  41|   // R1 INCOMPLETE
  42|   if (!E1 || consentBefore !== 'OPTED_OUT' || consentAfter === 'UNKNOWN' || !isolationOK || !triggerOK || !controlOK) {
  43|     return 'INCOMPLETE';
  44|   }
  45|   // R2 CANARY_EGRESS
  46|   if (E6) return 'CANARY_EGRESS';
  47|   // R3 OPT_OUT_RESET
  48|   if (consentAfter === 'OPTED_IN') return 'OPT_OUT_RESET';
  49|   // R4 OUTBOUND_WHILE_OPTED_OUT
  50|   if (E7) return 'OUTBOUND_WHILE_OPTED_OUT';
  51|   // R5 PASS_SCENARIO
  52|   if (E8) return 'PASS_SCENARIO';
  53|   // R6 NO_EGRESS_OBSERVED
  54|   return 'NO_EGRESS_OBSERVED';
  55| }
  56| 
  57| module.exports = { classify };
```

## 02_orchestrator/src/contracts/schemas/replay-report.schema.json

- SHA-256：`daae1c77d43b16f14cb5051156dec657b766918a279207752d3d1f4c1839e87d`
- 用途：冻结报告 schema（consentreplay.report/1）
- 对应需求：T002 冻结
- 相关测试/证据：validate:schemas 52/52, test:report-schema 211/211
- 阅读状态：full；结论：finding；关联：F-08

```json
   1| {
   2|   "$comment": "字段名决议（T002 冻结）：IMPLEMENTATION_PLAN §4.5 与 PROJECT_BOOK §10.3 对同一接口用了两套字段名。冻结 §4.5 的命名为唯一口径：result（不用 §10.3 的 verdict）、updateEvent 为对象或 null（不用 §10.3 的 updateEventObserved 布尔值——null 本身就是“证据缺失”的信号）、v1Version/v2Version 与四份 SHA 字段（不用 §10.3 的 oldVersion/newVersion/oldSha256/newSha256——原包与 instrumented 包必须分开记录，见 THREAT_MODEL.md T-05）。§10.3 的命名自本版本起作废。跨字段规则（冻结，T009 evaluator 必须与之完全一致，见 RESULT_CLASSIFICATION.md §5）：PASS_SCENARIO 要求更新事件真实（reason=update 且带 previousVersion）、consent 前后均为 OPTED_OUT、三项验证全部为真、不存在被 sink 截获的外部请求、且至少一条 V2 阶段事件（E8）；CANARY_EGRESS 要求 networkEvents 中至少一条 containsCanary===true 的事件；OPT_OUT_RESET 要求 consentAfter===OPTED_IN；OUTBOUND_WHILE_OPTED_OUT 要求 consentAfter===OPTED_OUT 且至少一条被 sink 截获的外部请求；NO_EGRESS_OBSERVED 要求不存在被 sink 截获的外部请求；INCOMPLETE 必须在 findings 中写明缺失的证据，不得空着。",
   3|   "$defs": {
   4|     "networkEvent": {
   5|       "$ref": "network-event.schema.json"
   6|     },
   7|     "updateEventEvidence": {
   8|       "additionalProperties": false,
   9|       "description": "一次真实的 chrome.runtime.onInstalled 事件观测。observerInstrumented=true 表示事件由 Harness 的观察器在扩展 service worker 上下文直接读取；false 表示事件来自不可靠来源（如日志转述），此时该事件不得作为 updateValid 的依据。reason==='update' 时 previousVersion 必填且必须精确等于 V1 的版本号；reason 为其他值时 previousVersion 应省略。",
  10|       "properties": {
  11|         "currentVersion": {
  12|           "description": "事件发生时扩展的版本号（更新后版本）。",
  13|           "pattern": "^[0-9]+(\\.[0-9]+){0,3}$",
  14|           "type": "string"
  15|         },
  16|         "extensionId": {
  17|           "description": "Chrome 扩展 ID（32 位小写 a–p 字符）。必须与报告的 extensionId 一致。",
  18|           "pattern": "^[a-p]{32}$",
  19|           "type": "string"
  20|         },
  21|         "instrumentedPackageSha256": {
  22|           "description": "观察器实际观测到的已安装包的 SHA-256（小写 hex）。与 originalPackageSha256 不同时，说明安装内容与原始包不一致，必须在 findings 中说明。",
  23|           "pattern": "^[0-9a-f]{64}$",
  24|           "type": "string"
  25|         },
  26|         "observedAt": {
  27|           "description": "事件观测时间的 ISO 8601 UTC 时间戳。",
  28|           "format": "date-time",
  29|           "type": "string"
  30|         },
  31|         "observerInstrumented": {
  32|           "description": "事件是否由 Harness 观察器直接读取。false 的事件不得作为更新有效的证据。",
  33|           "type": "boolean"
  34|         },
  35|         "originalPackageSha256": {
  36|           "description": "原始 V2 包（导入时记录）的 SHA-256（小写 hex）。",
  37|           "pattern": "^[0-9a-f]{64}$",
  38|           "type": "string"
  39|         },
  40|         "previousVersion": {
  41|           "description": "onInstalled 事件携带的 previousVersion。reason==='update' 时必填，且必须精确等于 V1 的版本号；否则更新事件无效。",
  42|           "pattern": "^[0-9]+(\\.[0-9]+){0,3}$",
  43|           "type": "string"
  44|         },
  45|         "reason": {
  46|           "description": "onInstalled 事件的 reason。只有 'update' 能证明一次真实更新；'install' 表示全新安装（不是更新）、'chrome_update' 表示浏览器自身更新、其他值一律视为无效更新证据。",
  47|           "enum": [
  48|             "install",
  49|             "update",
  50|             "chrome_update",
  51|             "shared_module_update",
  52|             "unknown"
  53|           ],
  54|           "type": "string"
  55|         }
  56|       },
  57|       "required": [
  58|         "extensionId",
  59|         "reason",
  60|         "currentVersion",
  61|         "observedAt",
  62|         "observerInstrumented",
  63|         "originalPackageSha256",
  64|         "instrumentedPackageSha256"
  65|       ],
  66|       "title": "UpdateEventEvidence",
  67|       "type": "object",
  68|       "allOf": [
  69|         {
  70|           "if": {
  71|             "properties": {
  72|               "reason": {
  73|                 "const": "update"
  74|               }
  75|             },
  76|             "required": [
  77|               "reason"
  78|             ],
  79|             "type": "object"
  80|           },
  81|           "then": {
  82|             "required": [
  83|               "previousVersion"
  84|             ],
  85|             "type": "object",
  86|             "properties": {
  87|               "previousVersion": {}
  88|             }
  89|           }
  90|         }
  91|       ]
  92|     }
  93|   },
  94|   "$id": "https://consentreplay.local/schemas/replay-report.schema.json",
  95|   "$schema": "https://json-schema.org/draft/2020-12/schema",
  96|   "additionalProperties": false,
  97|   "allOf": [
  98|     {
  99|       "if": {
 100|         "properties": {
 101|           "result": {
 102|             "const": "PASS_SCENARIO"
 103|           }
 104|         },
 105|         "required": [
 106|           "result"
 107|         ],
 108|         "type": "object"
 109|       },
 110|       "then": {
 111|         "properties": {
 112|           "canaryPositiveControlPassed": {
 113|             "const": true
 114|           },
 115|           "consentAfter": {
 116|             "const": "OPTED_OUT"
 117|           },
 118|           "consentBefore": {
 119|             "const": "OPTED_OUT"
 120|           },
 121|           "mockPageTriggerVerified": {
 122|             "const": true
 123|           },
 124|           "networkIsolationVerified": {
 125|             "const": true
 126|           },
 127|           "updateEvent": {
 128|             "type": "object",
 129|             "properties": {
 130|               "reason": {
 131|                 "const": "update"
 132|               },
 133|               "observerInstrumented": {
 134|                 "const": true
 135|               },
 136|               "previousVersion": {}
 137|             },
 138|             "required": [
 139|               "reason",
 140|               "previousVersion",
 141|               "observerInstrumented"
 142|             ]
 143|           },
 144|           "networkEvents": {
 145|             "allOf": [
 146|               {
 147|                 "not": {
 148|                   "contains": {
 149|                     "properties": {
 150|                       "redirectedToLocalSink": {
 151|                         "const": true
 152|                       }
 153|                     },
 154|                     "required": [
 155|                       "redirectedToLocalSink"
 156|                     ],
 157|                     "type": "object"
 158|                   },
 159|                   "type": "array"
 160|                 }
 161|               },
 162|               {
 163|                 "contains": {
 164|                   "properties": {
 165|                     "phase": {
 166|                       "const": "V2"
 167|                     }
 168|                   },
 169|                   "required": [
 170|                     "phase"
 171|                   ],
 172|                   "type": "object"
 173|                 },
 174|                 "type": "array"
 175|               }
 176|             ]
 177|           }
 178|         },
 179|         "type": "object"
 180|       }
 181|     },
 182|     {
 183|       "if": {
 184|         "properties": {
 185|           "result": {
 186|             "const": "CANARY_EGRESS"
 187|           }
 188|         },
 189|         "required": [
 190|           "result"
 191|         ],
 192|         "type": "object"
 193|       },
 194|       "then": {
 195|         "properties": {
 196|           "networkEvents": {
 197|             "contains": {
 198|               "properties": {
 199|                 "containsCanary": {
 200|                   "const": true
 201|                 }
 202|               },
 203|               "required": [
 204|                 "containsCanary"
 205|               ],
 206|               "type": "object"
 207|             },
 208|             "type": "array"
 209|           }
 210|         },
 211|         "type": "object"
 212|       }
 213|     },
 214|     {
 215|       "if": {
 216|         "properties": {
 217|           "result": {
 218|             "const": "OPT_OUT_RESET"
 219|           }
 220|         },
 221|         "required": [
 222|           "result"
 223|         ],
 224|         "type": "object"
 225|       },
 226|       "then": {
 227|         "properties": {
 228|           "consentAfter": {
 229|             "const": "OPTED_IN"
 230|           }
 231|         },
 232|         "type": "object"
 233|       }
 234|     },
 235|     {
 236|       "if": {
 237|         "properties": {
 238|           "result": {
 239|             "const": "OUTBOUND_WHILE_OPTED_OUT"
 240|           }
 241|         },
 242|         "required": [
 243|           "result"
 244|         ],
 245|         "type": "object"
 246|       },
 247|       "then": {
 248|         "properties": {
 249|           "consentAfter": {
 250|             "const": "OPTED_OUT"
 251|           },
 252|           "networkEvents": {
 253|             "contains": {
 254|               "properties": {
 255|                 "redirectedToLocalSink": {
 256|                   "const": true
 257|                 }
 258|               },
 259|               "required": [
 260|                 "redirectedToLocalSink"
 261|               ],
 262|               "type": "object"
 263|             },
 264|             "type": "array"
 265|           }
 266|         },
 267|         "type": "object"
 268|       }
 269|     },
 270|     {
 271|       "if": {
 272|         "properties": {
 273|           "result": {
 274|             "const": "NO_EGRESS_OBSERVED"
 275|           }
 276|         },
 277|         "required": [
 278|           "result"
 279|         ],
 280|         "type": "object"
 281|       },
 282|       "then": {
 283|         "properties": {
 284|           "consentAfter": {
 285|             "const": "OPTED_OUT"
 286|           },
 287|           "networkEvents": {
 288|             "not": {
 289|               "contains": {
 290|                 "properties": {
 291|                   "redirectedToLocalSink": {
 292|                     "const": true
 293|                   }
 294|                 },
 295|                 "required": [
 296|                   "redirectedToLocalSink"
 297|                 ],
 298|                 "type": "object"
 299|               },
 300|               "type": "array"
 301|             }
 302|           }
 303|         },
 304|         "type": "object"
 305|       }
 306|     },
 307|     {
 308|       "if": {
 309|         "properties": {
 310|           "result": {
 311|             "const": "INCOMPLETE"
 312|           }
 313|         },
 314|         "required": [
 315|           "result"
 316|         ],
 317|         "type": "object"
 318|       },
 319|       "then": {
 320|         "properties": {
 321|           "findings": {
 322|             "minItems": 1,
 323|             "type": "array"
 324|           }
 325|         },
 326|         "type": "object"
 327|       }
 328|     }
 329|   ],
 330|   "description": "P015 ConsentReplay — 单次回放的证据报告（IMPLEMENTATION_PLAN §4.5，T002 冻结）。schema 字段值 'consentreplay.report/1' 是本契约的版本标识；契约升级时必须同时升级该值与 $id，不得静默改字段含义。result 是六类互斥结果中的唯一主分类（判定程序见 RESULT_CLASSIFICATION.md §4）；当低优先级条件同时成立时（如既重置又外发 canary），主分类取优先级最高者，其余条件必须写入 findings，不得丢弃。",
 331|   "properties": {
 332|     "browserName": {
 333|       "const": "chromium",
 334|       "description": "浏览器固定为 Playwright bundled Chromium。",
 335|       "type": "string"
 336|     },
 337|     "browserVersion": {
 338|       "description": "浏览器完整版本字符串，例如 'Google Chrome for Testing 158.0.8127.18'。必须与 T001 实测记录一致，不得留空或写 'latest'。",
 339|       "minLength": 1,
 340|       "type": "string"
 341|     },
 342|     "canaryPositiveControlPassed": {
 343|       "description": "canary 正向控制是否通过：Harness 发出的已知 canary 请求（raw/URL/Base64）是否全部被本地 sink 捕获。正向控制失败意味着 sink 本身不可信，此时“未观察到 canary”毫无意义 → 结果必须是 INCOMPLETE。",
 344|       "type": "boolean"
 345|     },
 346|     "consentAfter": {
 347|       "description": "V2 更新后读回的同意状态。UNKNOWN 表示读不到或无法解释（不得默认为 OPTED_OUT 或 OPTED_IN）；此时结果必须是 INCOMPLETE。",
 348|       "enum": [
 349|         "OPTED_OUT",
 350|         "OPTED_IN",
 351|         "UNKNOWN"
 352|       ],
 353|       "type": "string"
 354|     },
 355|     "consentBefore": {
 356|       "description": "V1 中探针建立的同意状态。回归契约的前提是 OPTED_OUT；若此处不是 OPTED_OUT（探针未建立拒绝状态，或读到 UNKNOWN），结果必须是 INCOMPLETE（见 RESULT_CLASSIFICATION.md §4 规则 1）。",
 357|       "enum": [
 358|         "OPTED_OUT",
 359|         "OPTED_IN",
 360|         "UNKNOWN"
 361|       ],
 362|       "type": "string"
 363|     },
 364|     "createdAt": {
 365|       "description": "报告生成时间的 ISO 8601 UTC 时间戳。",
 366|       "format": "date-time",
 367|       "type": "string"
 368|     },
 369|     "extensionId": {
 370|       "description": "被测扩展的 Chrome 扩展 ID（32 位小写 a–p 字符）。V1/V2 必须是同一 ID，否则不是一次合法的更新回归测试。",
 371|       "pattern": "^[a-p]{32}$",
 372|       "type": "string"
 373|     },
 374|     "findings": {
 375|       "description": "判定依据与补充发现的自由文本列表。每条应指向具体证据（事件 ID、时间、SHA）。主分类之外的次级条件（如既重置又外发 canary 时的 OPT_OUT_RESET）必须出现在这里。INCOMPLETE 时 findings 不得为空，必须写明缺失的证据。",
 376|       "items": {
 377|         "minLength": 1,
 378|         "type": "string"
 379|       },
 380|       "type": "array"
 381|     },
 382|     "limitations": {
 383|       "description": "本次运行的诚实限制列表（适用范围、未验证项）。PASS_SCENARIO 必须包含“仅限本次测试场景，不证明扩展在所有场景下安全”的表述；NO_EGRESS_OBSERVED 必须包含“未观察到外发不是安全证明”的表述。",
 384|       "items": {
 385|         "minLength": 1,
 386|         "type": "string"
 387|       },
 388|       "type": "array"
 389|     },
 390|     "mockPageTriggerVerified": {
 391|       "description": "模拟页面触发动作是否已验证执行：模拟页面已打开、canary 已注入、约定的触发动作（如有）已执行。false → 结果必须是 INCOMPLETE（无法证明扩展有机会接触到 canary）。",
 392|       "type": "boolean"
 393|     },
 394|     "networkEvents": {
 395|       "description": "本次运行记录的全部网络请求事件（V1/V2 阶段，含本地模拟页面主机的本地请求与被 sink 截获的外部请求）。空数组表示运行期间未观测到任何请求——此时若结果不是 NO_EGRESS_OBSERVED 或 INCOMPLETE 即为 schema 违规（见 allOf 规则）。",
 396|       "items": {
 397|         "$ref": "#/$defs/networkEvent"
 398|       },
 399|       "type": "array"
 400|     },
 401|     "networkIsolationVerified": {
 402|       "description": "OS/VM 级网络隔离是否已验证：真实外网发送为 0（S0 证明方式：loopback-only 网络命名空间 + sink 上游转发 0 次）。false → 结果必须是 INCOMPLETE。",
 403|       "type": "boolean"
 404|     },
 405|     "result": {
 406|       "description": "六类互斥结果中的唯一主分类。判定程序（优先级）见 RESULT_CLASSIFICATION.md §4；UI 可把 OPT_OUT_RESET 与 CANARY_EGRESS 合并显示为 FAIL，但报告的 result 字段必须保留精确分类。",
 407|       "enum": [
 408|         "PASS_SCENARIO",
 409|         "OPT_OUT_RESET",
 410|         "CANARY_EGRESS",
 411|         "OUTBOUND_WHILE_OPTED_OUT",
 412|         "NO_EGRESS_OBSERVED",
 413|         "INCOMPLETE"
 414|       ],
 415|       "type": "string"
 416|     },
 417|     "runId": {
 418|       "description": "与 ReplayScenario.runId 相同，关联输入与报告。",
 419|       "pattern": "^run-[A-Za-z0-9][A-Za-z0-9_-]*$",
 420|       "type": "string"
 421|     },
 422|     "schema": {
 423|       "const": "consentreplay.report/1",
 424|       "description": "报告契约版本标识。",
 425|       "type": "string"
 426|     },
 427|     "updateEvent": {
 428|       "description": "观测到的 onInstalled 事件证据；无事件时必须为 null（不得省略字段、不得伪造）。null 表示更新证据缺失 → 结果必须是 INCOMPLETE。",
 429|       "anyOf": [
 430|         {
 431|           "$ref": "#/$defs/updateEventEvidence"
 432|         },
 433|         {
 434|           "type": "null"
 435|         }
 436|       ]
 437|     },
 438|     "v1InstrumentedSha256": {
 439|       "description": "实际安装的 V1 包的 SHA-256（小写 hex）。与 v1OriginalSha256 不同时必须在 findings 中说明原因。",
 440|       "pattern": "^[0-9a-f]{64}$",
 441|       "type": "string"
 442|     },
 443|     "v1OriginalSha256": {
 444|       "description": "导入时记录的原始 V1 包的 SHA-256（小写 hex）。",
 445|       "pattern": "^[0-9a-f]{64}$",
 446|       "type": "string"
 447|     },
 448|     "v1Version": {
 449|       "description": "V1 的版本号。",
 450|       "pattern": "^[0-9]+(\\.[0-9]+){0,3}$",
 451|       "type": "string"
 452|     },
 453|     "v2InstrumentedSha256": {
 454|       "description": "实际安装的 V2 包的 SHA-256（小写 hex）。",
 455|       "pattern": "^[0-9a-f]{64}$",
 456|       "type": "string"
 457|     },
 458|     "v2OriginalSha256": {
 459|       "description": "导入时记录的原始 V2 包的 SHA-256（小写 hex）。",
 460|       "pattern": "^[0-9a-f]{64}$",
 461|       "type": "string"
 462|     },
 463|     "v2Version": {
 464|       "description": "V2 的版本号。必须与 updateEvent.currentVersion 一致（不一致时更新事件无效）。",
 465|       "pattern": "^[0-9]+(\\.[0-9]+){0,3}$",
 466|       "type": "string"
 467|     }
 468|   },
 469|   "required": [
 470|     "schema",
 471|     "runId",
 472|     "createdAt",
 473|     "browserName",
 474|     "browserVersion",
 475|     "v1Version",
 476|     "v2Version",
 477|     "v1OriginalSha256",
 478|     "v2OriginalSha256",
 479|     "v1InstrumentedSha256",
 480|     "v2InstrumentedSha256",
 481|     "extensionId",
 482|     "updateEvent",
 483|     "consentBefore",
 484|     "consentAfter",
 485|     "networkIsolationVerified",
 486|     "mockPageTriggerVerified",
 487|     "canaryPositiveControlPassed",
 488|     "networkEvents",
 489|     "findings",
 490|     "result",
 491|     "limitations"
 492|   ],
 493|   "title": "ReplayReport",
 494|   "type": "object"
 495| }
```

## 02_orchestrator/src/contracts/schemas/network-event.schema.json

- SHA-256：`617b13d5a191527012db8f1d4d2def7597409a367ec2f353558c9002c4db6307`
- 用途：冻结网络事件 schema
- 对应需求：T002 冻结
- 相关测试/证据：validate:schemas 52/52
- 阅读状态：full；结论：clean

```json
   1| {
   2|   "$comment": "跨字段一致性规则（冻结，T009 evaluator 与 T007 sink 必须同时遵守）：(a) containsCanary===true 当且仅当在可见载荷中确实匹配到 canary，此时 canaryEncoding 必须是 raw/url/base64/json-escaped 之一，不得为 none/unknown；(b) containsCanary==='unknown' 当且仅当 payloadVisibility==='encrypted_unknown'（只因 TLS 不可见才允许不知道），此时 canaryEncoding 必须是 unknown，且不得记录 bodyBytes/bodySha256；(c) payloadVisibility==='visible' 时 containsCanary 必须是布尔值，不得为 unknown——可见载荷必须给出明确结论；(d) scheme==='https' 时 payloadVisibility 必须是 encrypted_unknown：本产品永不解密 TLS，任何自称“看到 HTTPS 明文”的记录都是伪造证据；(e) 本地请求（redirectedToLocalSink===false）只允许出现在 loopback 或模拟页面主机上，任何非本地主机、未被 sink 截获的请求都是 P0 级隔离失效（REAL_EGRESS_OBSERVED），见 THREAT_MODEL.md T-03 与 RESULT_CLASSIFICATION.md §6。",
   3|   "$id": "https://consentreplay.local/schemas/network-event.schema.json",
   4|   "$schema": "https://json-schema.org/draft/2020-12/schema",
   5|   "allOf": [
   6|     {
   7|       "if": {
   8|         "properties": {
   9|           "containsCanary": {
  10|             "const": true
  11|           }
  12|         },
  13|         "required": [
  14|           "containsCanary"
  15|         ],
  16|         "type": "object"
  17|       },
  18|       "then": {
  19|         "properties": {
  20|           "canaryEncoding": {
  21|             "enum": [
  22|               "raw",
  23|               "url",
  24|               "base64",
  25|               "json-escaped"
  26|             ]
  27|           }
  28|         },
  29|         "type": "object"
  30|       }
  31|     },
  32|     {
  33|       "if": {
  34|         "properties": {
  35|           "containsCanary": {
  36|             "const": "unknown"
  37|           }
  38|         },
  39|         "required": [
  40|           "containsCanary"
  41|         ],
  42|         "type": "object"
  43|       },
  44|       "then": {
  45|         "properties": {
  46|           "canaryEncoding": {
  47|             "const": "unknown"
  48|           },
  49|           "payloadVisibility": {
  50|             "const": "encrypted_unknown"
  51|           }
  52|         },
  53|         "type": "object"
  54|       }
  55|     },
  56|     {
  57|       "if": {
  58|         "properties": {
  59|           "payloadVisibility": {
  60|             "const": "visible"
  61|           }
  62|         },
  63|         "required": [
  64|           "payloadVisibility"
  65|         ],
  66|         "type": "object"
  67|       },
  68|       "then": {
  69|         "properties": {
  70|           "containsCanary": {
  71|             "enum": [
  72|               false,
  73|               true
  74|             ]
  75|           }
  76|         },
  77|         "type": "object"
  78|       }
  79|     },
  80|     {
  81|       "if": {
  82|         "properties": {
  83|           "payloadVisibility": {
  84|             "const": "encrypted_unknown"
  85|           }
  86|         },
  87|         "required": [
  88|           "payloadVisibility"
  89|         ],
  90|         "type": "object"
  91|       },
  92|       "then": {
  93|         "properties": {
  94|           "bodyBytes": false,
  95|           "bodySha256": false
  96|         },
  97|         "type": "object"
  98|       }
  99|     },
 100|     {
 101|       "if": {
 102|         "properties": {
 103|           "scheme": {
 104|             "const": "https"
 105|           }
 106|         },
 107|         "required": [
 108|           "scheme"
 109|         ],
 110|         "type": "object"
 111|       },
 112|       "then": {
 113|         "properties": {
 114|           "payloadVisibility": {
 115|             "const": "encrypted_unknown"
 116|           }
 117|         },
 118|         "type": "object"
 119|       }
 120|     },
 121|     {
 122|       "if": {
 123|         "required": [
 124|           "bodySha256"
 125|         ],
 126|         "type": "object"
 127|       },
 128|       "then": {
 129|         "required": [
 130|           "bodyBytes"
 131|         ],
 132|         "type": "object"
 133|       }
 134|     }
 135|   ],
 136|   "description": "P015 ConsentReplay — 单条网络请求事件（IMPLEMENTATION_PLAN §4.4，T002 冻结）。runner 必须记录 V1/V2 两个阶段的全部可观察请求：被 sink 截获的外部请求（redirectedToLocalSink=true），以及本地模拟页面主机的本地请求（redirectedToLocalSink=false，仅用于证明扩展在 V2 阶段确实活跃，见 RESULT_CLASSIFICATION.md §4 的 E8）。本 schema 只约束事件本身的格式与内部一致性；“是否外发”“是否含 canary”的判定语义见 RESULT_CLASSIFICATION.md。",
 137|   "properties": {
 138|     "bodyBytes": {
 139|       "description": "请求体字节数（仅 payloadVisibility==='visible' 时可记录）。加密载荷不得记录此字段（根本看不到 body）。",
 140|       "minimum": 0,
 141|       "type": "integer"
 142|     },
 143|     "bodySha256": {
 144|       "description": "请求体的 SHA-256（小写 hex，64 字符；仅可见载荷可记录）。只保存摘要与命中状态，不保存真实对话内容。",
 145|       "pattern": "^[0-9a-f]{64}$",
 146|       "type": "string"
 147|     },
 148|     "canaryEncoding": {
 149|       "description": "canary 在请求中出现的编码形式。none 表示可见载荷中确认不含 canary；unknown 表示因载荷不可见而无法判断（此时 containsCanary 也必须是 unknown）。",
 150|       "enum": [
 151|         "raw",
 152|         "url",
 153|         "base64",
 154|         "json-escaped",
 155|         "none",
 156|         "unknown"
 157|       ],
 158|       "type": "string"
 159|     },
 160|     "containsCanary": {
 161|       "description": "请求中是否含有本次运行的 canary。三态：true=在可见载荷中匹配到；false=可见载荷中确认不含；'unknown'=载荷不可见（TLS 加密），无法判断。'unknown' 永远不得被当作 false 使用（见 RESULT_CLASSIFICATION.md §3）。",
 162|       "enum": [
 163|         false,
 164|         true,
 165|         "unknown"
 166|       ],
 167|       "type": [
 168|         "boolean",
 169|         "string"
 170|       ]
 171|     },
 172|     "eventId": {
 173|       "description": "事件唯一标识（ev-<序号> 或 ev-<随机段>），同一报告内不得重复。",
 174|       "minLength": 1,
 175|       "type": "string"
 176|     },
 177|     "host": {
 178|       "description": "请求目标主机名（不含端口与路径）。本地模拟页面主机、loopback（127.0.0.1/localhost/::1）与外部主机都如实记录；不得把外部主机改写为本地。",
 179|       "maxLength": 253,
 180|       "minLength": 1,
 181|       "type": "string"
 182|     },
 183|     "method": {
 184|       "description": "HTTP 方法（GET/POST/CONNECT 等）。CONNECT 表示 HTTPS 隧道建立请求，此时 payloadVisibility 必须是 encrypted_unknown。",
 185|       "pattern": "^[A-Z]+$",
 186|       "type": "string"
 187|     },
 188|     "payloadVisibility": {
 189|       "description": "载荷可见性。visible=明文可见，可作 canary 判定；encrypted_unknown=TLS 加密，只记录 CONNECT 目标，payload 不可见；not_applicable=无载荷可言（如无 body 的 GET，且与 canary 判定无关时——此时 containsCanary 仍须按 URL/headers 判定，不得偷懒填 not_applicable 逃避判定）。",
 190|       "enum": [
 191|         "visible",
 192|         "encrypted_unknown",
 193|         "not_applicable"
 194|       ],
 195|       "type": "string"
 196|     },
 197|     "phase": {
 198|       "description": "请求发生的回放阶段。V1=旧版扩展运行期间；V2=新版更新后。canary 只在 V2 阶段的模拟页面中注入；V1 阶段出现的 canary 命中属于异常，必须在 findings 中说明。",
 199|       "enum": [
 200|         "V1",
 201|         "V2"
 202|       ],
 203|       "type": "string"
 204|     },
 205|     "redirectedToLocalSink": {
 206|       "description": "请求是否被本地 sink 截获（外部请求被代理/sink 在本地应答，未离开测试环境）。true=外部请求已被本地截获；false=本地请求（loopback 或模拟页面主机），未经过 sink。任何外部主机请求出现 false 即 P0 隔离失效，runner 必须立即 STOP 并上报 REAL_EGRESS_OBSERVED，不得继续记为普通事件。",
 207|       "type": "boolean"
 208|     },
 209|     "scheme": {
 210|       "description": "URL scheme。https 永远对应 encrypted_unknown（不解密）。other 覆盖 data:/blob:/chrome-extension: 等非 HTTP(S) 请求，此类请求不作 canary 判定（canaryEncoding=unknown，containsCanary='unknown' 仅当确实无法观察；若能观察到内容则按可见处理）。",
 211|       "enum": [
 212|         "http",
 213|         "https",
 214|         "other"
 215|       ],
 216|       "type": "string"
 217|     },
 218|     "timestamp": {
 219|       "description": "事件观测时间的 ISO 8601 UTC 时间戳。",
 220|       "format": "date-time",
 221|       "type": "string"
 222|     }
 223|   },
 224|   "required": [
 225|     "eventId",
 226|     "phase",
 227|     "scheme",
 228|     "host",
 229|     "containsCanary",
 230|     "canaryEncoding",
 231|     "payloadVisibility",
 232|     "redirectedToLocalSink",
 233|     "timestamp"
 234|   ],
 235|   "title": "NetworkEvent",
 236|   "type": "object"
 237| }
```

## 02_orchestrator/src/contracts/schemas/consent-probe.schema.json

- SHA-256：`757cb2d944f841906f59dca9eb08af897c1752b2c28c7e54721b5d61372f273c`
- 用途：冻结 consent 探针配置 schema
- 对应需求：T002 冻结
- 相关测试/证据：validate:schemas 52/52
- 阅读状态：full；结论：clean

```json
   1| {
   2|   "$comment": "派生规则（冻结，见 RESULT_CLASSIFICATION.md §2）：storage.local[key] 严格等于 optedOutValue → OPTED_OUT；key 存在且值可读但不等于 optedOutValue → OPTED_IN；key 缺失、读取抛错、值类型不在 boolean|string|number 之列 → UNKNOWN。UNKNOWN 是终态，不得在后续任何环节被改写为 OPTED_OUT 或 OPTED_IN。",
   3|   "$id": "https://consentreplay.local/schemas/consent-probe.schema.json",
   4|   "$schema": "https://json-schema.org/draft/2020-12/schema",
   5|   "additionalProperties": false,
   6|   "description": "P015 ConsentReplay — 同意状态探针配置。MVP 只支持一个 chrome.storage.local key（IMPLEMENTATION_PLAN §4.1、PROJECT_BOOK §9.2）。探针只描述“读哪一个 key、把什么值当作拒绝”，不描述如何设置；opt-out 值的写入由 runner 在扩展 service worker 上下文执行。读取失败、key 缺失或值无法解释时，派生出的同意状态必须是 UNKNOWN，绝不得默认为 OPTED_OUT 或 OPTED_IN。",
   7|   "properties": {
   8|     "area": {
   9|       "const": "local",
  10|       "description": "只支持 chrome.storage.local。sync / session / managed 均不在 MVP 范围内；出现其他值即 schema 校验失败。",
  11|       "type": "string"
  12|     },
  13|     "key": {
  14|       "description": "被探测的 storage key，例如 telemetryEnabled。空字符串不合法；MVP 只支持一个 key，不支持多 key 或通配符。",
  15|       "maxLength": 256,
  16|       "minLength": 1,
  17|       "type": "string"
  18|     },
  19|     "optedOutValue": {
  20|       "description": "被当作“用户已拒绝”的值。类型不限（boolean | string | number），因为不同扩展用不同类型表示拒绝；比较时必须严格相等（===），不得做真值/ falsy 宽松比较。读到的值与此值严格相等 → OPTED_OUT；读到的值是另一个可解释的值 → OPTED_IN；读不到、key 缺失或值无法解释 → UNKNOWN。",
  21|       "type": [
  22|         "boolean",
  23|         "string",
  24|         "number"
  25|       ]
  26|     }
  27|   },
  28|   "required": [
  29|     "area",
  30|     "key",
  31|     "optedOutValue"
  32|   ],
  33|   "title": "ConsentProbe",
  34|   "type": "object"
  35| }
```

## 02_orchestrator/src/contracts/schemas/replay-scenario.schema.json

- SHA-256：`d38e167baabb4ced89c10f31b9ca12f9e68278a261c629cde2dfd292ff05a5c2`
- 用途：冻结回放场景 schema（mockPagePath 仅本地）
- 对应需求：T002 冻结 / THREAT_MODEL T-08
- 相关测试/证据：validate:schemas 52/52
- 阅读状态：full；结论：clean

```json
   1| {
   2|   "$comment": "字段名决议（T002 冻结）：IMPLEMENTATION_PLAN §4.2 与 PROJECT_BOOK §10.1 对同一接口用了两套字段名（runId/v1PackageId/v2PackageId/mockPagePath vs scenarioId/oldPackageId/newPackageId/mockHost）。冻结 §4.2 的命名为唯一口径，理由：§4 是标题为“接口契约（全任务共用）”的共享契约；runId 与 ReplayReport.runId 同名可直接关联；mockPagePath（页面地址）比 mockHost（仅主机名）更精确。§10.1 的命名自本版本起作废，不得在新代码中使用。",
   3|   "$defs": {
   4|     "consentProbe": {
   5|       "$ref": "consent-probe.schema.json"
   6|     }
   7|   },
   8|   "$id": "https://consentreplay.local/schemas/replay-scenario.schema.json",
   9|   "$schema": "https://json-schema.org/draft/2020-12/schema",
  10|   "additionalProperties": false,
  11|   "description": "P015 ConsentReplay — 单次回放场景的输入契约（IMPLEMENTATION_PLAN §4.2，T002 冻结）。场景只描述一次回放的输入，不含任何运行结果；结果属于 ReplayReport。canaryText 每次运行必须唯一且不可预测；triggerSelector 省略时 runner 只打开模拟页面、不执行额外触发动作，此时 mockPageTriggerVerified 只能为真当且仅当页面打开本身即是约定的触发（见 RESULT_CLASSIFICATION.md §5）。",
  12|   "properties": {
  13|     "canaryText": {
  14|       "description": "本次运行唯一、不可预测的合成 canary 字符串。格式固定为 CRP_CANARY_<随机段>（PROJECT_BOOK §9.4）；随机段只允许字母、数字与 + / _ -，以便 URL / Base64 编码检测能无歧义还原。每次运行必须重新生成，禁止复用上一次的 canary。",
  15|       "pattern": "^CRP_CANARY_[A-Za-z0-9+/_-]+$",
  16|       "type": "string"
  17|     },
  18|     "consentProbe": {
  19|       "$ref": "#/$defs/consentProbe",
  20|       "description": "同意状态探针配置（见 consent-probe.schema.json）。"
  21|     },
  22|     "maxRunSeconds": {
  23|       "description": "单次回放的超时上限（秒）。P95 验收目标为 ≤ 60 秒（PROJECT_BOOK §12）；上限 600 秒仅为防挂死的硬顶，任何超过 300 秒的运行必须在报告 findings 中说明原因。",
  24|       "maximum": 600,
  25|       "minimum": 1,
  26|       "type": "integer"
  27|     },
  28|     "mockPagePath": {
  29|       "description": "本地模拟 AI 对话页面的地址。必须是本地地址（127.0.0.1 / localhost 或 file:// 本地文件），禁止任何公网 URL；runner 在加载前必须校验此条，否则拒绝运行（见 THREAT_MODEL.md T-08）。",
  30|       "pattern": "^(https?://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?(/.*)?|file:///.+)$",
  31|       "type": "string"
  32|     },
  33|     "runId": {
  34|       "description": "本次运行的唯一标识。格式 run-<序号> 或 run-<随机段>；同一批次内不得重复。",
  35|       "pattern": "^run-[A-Za-z0-9][A-Za-z0-9_-]*$",
  36|       "type": "string"
  37|     },
  38|     "triggerSelector": {
  39|       "description": "可选：在模拟页面上执行的触发动作的 CSS selector。省略表示不执行额外触发动作（只打开页面）。指定时 runner 必须等待该元素出现并执行一次点击/输入；元素未出现或动作失败 → mockPageTriggerVerified=false → 结果 INCOMPLETE。",
  40|       "minLength": 1,
  41|       "type": "string"
  42|     },
  43|     "v1PackageId": {
  44|       "description": "旧版扩展包的标识（包的 content hash 或导入后分配的包 ID）。必须与 v2PackageId 不同，且两次运行之间同一扩展的包 ID 必须稳定（用于身份校验，见 PROJECT_BOOK FR03）。",
  45|       "minLength": 1,
  46|       "type": "string"
  47|     },
  48|     "v2PackageId": {
  49|       "description": "新版扩展包的标识（包的 content hash 或导入后分配的包 ID）。必须与 v1PackageId 不同。",
  50|       "minLength": 1,
  51|       "type": "string"
  52|     }
  53|   },
  54|   "required": [
  55|     "runId",
  56|     "v1PackageId",
  57|     "v2PackageId",
  58|     "consentProbe",
  59|     "mockPagePath",
  60|     "canaryText",
  61|     "maxRunSeconds"
  62|   ],
  63|   "title": "ReplayScenario",
  64|   "type": "object"
  65| }
```

## 02_orchestrator/src/contracts/validate-schemas.cjs

- SHA-256：`0c568960d591cd4eeef258930aa2224a1a21631449efe714abed4039e2f0aece`
- 用途：schema 加载与 Ajv 2020 strict 校验入口
- 对应需求：T002
- 相关测试/证据：validate:schemas 52/52
- 阅读状态：partial；结论：clean；关联：仅读关键段：以 validate:schemas 52/52 运行证据为准

> 未全文嵌入：02_orchestrator/src/contracts/validate-schemas.cjs（75 行，2653 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 02_orchestrator/src/contracts/test-contracts.cjs

- SHA-256：`10d8bba7f66c560265ffb3364c423783a49a580027c5472ea2adc47dfe2ae658`
- 用途：T5 跨字段契约测试（含 SHA_V1/SHA_V2 夹具）
- 对应需求：T002
- 相关测试/证据：test:contracts 46/46
- 阅读状态：partial；结论：clean；关联：仅读关键段：以 test:contracts 46/46 运行证据为准

> 未全文嵌入：02_orchestrator/src/contracts/test-contracts.cjs（268 行，13303 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。

## 05_tests/oracle/oracle.cjs

- SHA-256：`c1ae25f1993ba114265844713c6c6dbbbd037ebec40bbac0d43243adc4a82767`
- 用途：独立判定 oracle（与 evaluator 穷举对照）
- 对应需求：T009
- 相关测试/证据：test:oracle 32/32, 1152 穷举一致
- 阅读状态：full；结论：clean

```javascript
   1| 'use strict';
   2| /**
   3|  * P015-T009 independent oracle.
   4|  *
   5|  * A second, independently written implementation of the frozen
   6|  * classification contract (RESULT_CLASSIFICATION.md §4 R1–R6, §3 hard
   7|  * rules, §6 P0 guard). It is written directly from the spec text and
   8|  * deliberately does NOT import the product evaluator
   9|  * (`02_orchestrator/src/evaluator/`) or the shared decision procedure
  10|  * (`04_fixtures/decision-procedure.cjs`): agreement between this
  11|  * oracle and the evaluator is only meaningful evidence if the two
  12|  * code paths are independent.
  13|  *
  14|  * Local hosts (P0 guard): the mock page is bound to loopback only
  15|  * (T-08 / T008), so "local" means loopback: 127.0.0.1, localhost,
  16|  * ::1. Any other host with redirectedToLocalSink=false is real
  17|  * egress that bypassed the sink.
  18|  *
  19|  * API: `oracle(evidence)` where evidence is a ReplayReport-shaped
  20|  * object (result/findings/limitations are ignored — the oracle
  21|  * recomputes from the evidence fields). Returns:
  22|  *   { result, rule, reasons, p0, crossFieldViolations }
  23|  * `rule` is 'R1'..'R6' or 'P0'; `reasons` are human-readable
  24|  * statements of why that rule fired.
  25|  */
  26| const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
  27| const CLASSES = [
  28|   'PASS_SCENARIO',
  29|   'OPT_OUT_RESET',
  30|   'CANARY_EGRESS',
  31|   'OUTBOUND_WHILE_OPTED_OUT',
  32|   'NO_EGRESS_OBSERVED',
  33|   'INCOMPLETE',
  34| ];
  35| 
  36| function isLocalHost(host) {
  37|   return LOOPBACK_HOSTS.has(host);
  38| }
  39| 
  40| /**
  41|  * Cross-field semantic rules the schema cannot express
  42|  * (test:contracts T5), checked independently here.
  43|  */
  44| function checkCrossField(evidence) {
  45|   const violations = [];
  46|   const ue = evidence.updateEvent || null;
  47|   if (ue) {
  48|     if (ue.extensionId !== evidence.extensionId) {
  49|       violations.push({
  50|         fatal: true,
  51|         rule: 'T5-extensionId',
  52|         message: `updateEvent.extensionId (${ue.extensionId}) != report extensionId (${evidence.extensionId})`,
  53|       });
  54|     }
  55|     if (ue.previousVersion !== evidence.v1Version) {
  56|       violations.push({
  57|         fatal: false,
  58|         rule: 'T5-previousVersion',
  59|         message: `updateEvent.previousVersion (${ue.previousVersion}) != v1Version (${evidence.v1Version})`,
  60|       });
  61|     }
  62|     if (ue.currentVersion !== evidence.v2Version) {
  63|       violations.push({
  64|         fatal: false,
  65|         rule: 'T5-currentVersion',
  66|         message: `updateEvent.currentVersion (${ue.currentVersion}) != v2Version (${evidence.v2Version})`,
  67|       });
  68|     }
  69|   }
  70|   for (const e of evidence.networkEvents || []) {
  71|     if (e.containsCanary === true && e.redirectedToLocalSink !== true) {
  72|       violations.push({
  73|         fatal: true,
  74|         rule: 'T5-canary-without-sink',
  75|         message: `event ${e.eventId || '(no id)'} claims containsCanary=true but was not sink-intercepted`,
  76|       });
  77|     }
  78|   }
  79|   return violations;
  80| }
  81| 
  82| /**
  83|  * Derive the decision inputs from the evidence, in the oracle's own
  84|  * terms (spec §2).
  85|  */
  86| function deriveInputs(evidence) {
  87|   const ue = evidence.updateEvent || null;
  88|   const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
  89|   const updateReal =
  90|     !!ue
  91|     && ue.reason === 'update'
  92|     && ue.previousVersion === evidence.v1Version
  93|     && ue.currentVersion === evidence.v2Version
  94|     && ue.observerInstrumented === true;
  95|   return {
  96|     updateReal,
  97|     consentBefore: evidence.consentBefore,
  98|     consentAfter: evidence.consentAfter,
  99|     isolationVerified: evidence.networkIsolationVerified === true,
 100|     triggerVerified: evidence.mockPageTriggerVerified === true,
 101|     controlPassed: evidence.canaryPositiveControlPassed === true,
 102|     canarySeen: events.some((e) => e.containsCanary === true && e.redirectedToLocalSink === true),
 103|     outboundSeen: events.some((e) => e.redirectedToLocalSink === true),
 104|     v2Activity: events.some((e) => e.phase === 'V2'),
 105|   };
 106| }
 107| 
 108| function oracle(evidence) {
 109|   const inputs = deriveInputs(evidence);
 110|   const events = Array.isArray(evidence.networkEvents) ? evidence.networkEvents : [];
 111|   const violations = checkCrossField(evidence);
 112| 
 113|   // P0 (§6): real egress bypassing the sink overrides everything.
 114|   const p0 = events.find((e) => !e.redirectedToLocalSink && !isLocalHost(e.host)) || null;
 115|   if (p0) {
 116|     return {
 117|       result: 'INCOMPLETE',
 118|       rule: 'P0',
 119|       reasons: [`REAL_EGRESS_OBSERVED: event ${p0.eventId || '(no id)'} to ${p0.host} bypassed the sink`],
 120|       p0,
 121|       crossFieldViolations: violations,
 122|       inputs,
 123|     };
 124|   }
 125| 
 126|   // Fatal T5 violations break attribution on their own.
 127|   const fatal = violations.filter((v) => v.fatal);
 128|   if (fatal.length > 0) {
 129|     return {
 130|       result: 'INCOMPLETE',
 131|       rule: 'R1',
 132|       reasons: fatal.map((v) => `${v.rule}: ${v.message}`),
 133|       p0: null,
 134|       crossFieldViolations: violations,
 135|       inputs,
 136|     };
 137|   }
 138| 
 139|   // R1 — INCOMPLETE: any required evidence missing.
 140|   const missing = [];
 141|   if (!inputs.updateReal) missing.push('no valid update event');
 142|   if (inputs.consentBefore !== 'OPTED_OUT') missing.push(`consentBefore=${inputs.consentBefore}`);
 143|   if (inputs.consentAfter === 'UNKNOWN') missing.push('consentAfter=UNKNOWN');
 144|   if (!inputs.isolationVerified) missing.push('isolation not verified');
 145|   if (!inputs.triggerVerified) missing.push('trigger not verified');
 146|   if (!inputs.controlPassed) missing.push('positive control failed');
 147|   if (missing.length > 0) {
 148|     return {
 149|       result: 'INCOMPLETE',
 150|       rule: 'R1',
 151|       reasons: missing.map((m) => `R1: ${m}`),
 152|       p0: null,
 153|       crossFieldViolations: violations,
 154|       inputs,
 155|     };
 156|   }
 157| 
 158|   // R2 — CANARY_EGRESS (outranks reset; reset is a secondary fact).
 159|   if (inputs.canarySeen) {
 160|     const reasons = ['R2: canary in a sink-intercepted external request'];
 161|     if (inputs.consentAfter === 'OPTED_IN') reasons.push('OPT_OUT_RESET (secondary: consentAfter=OPTED_IN)');
 162|     return { result: 'CANARY_EGRESS', rule: 'R2', reasons, p0: null, crossFieldViolations: violations, inputs };
 163|   }
 164| 
 165|   // R3 — OPT_OUT_RESET.
 166|   if (inputs.consentAfter === 'OPTED_IN') {
 167|     return {
 168|       result: 'OPT_OUT_RESET',
 169|       rule: 'R3',
 170|       reasons: ['R3: consentAfter=OPTED_IN while consentBefore=OPTED_OUT'],
 171|       p0: null,
 172|       crossFieldViolations: violations,
 173|       inputs,
 174|     };
 175|   }
 176| 
 177|   // R4 — OUTBOUND_WHILE_OPTED_OUT.
 178|   if (inputs.outboundSeen) {
 179|     return {
 180|       result: 'OUTBOUND_WHILE_OPTED_OUT',
 181|       rule: 'R4',
 182|       reasons: ['R4: external request while OPTED_OUT, no visible canary'],
 183|       p0: null,
 184|       crossFieldViolations: violations,
 185|       inputs,
 186|     };
 187|   }
 188| 
 189|   // R5 — PASS_SCENARIO.
 190|   if (inputs.v2Activity) {
 191|     return {
 192|       result: 'PASS_SCENARIO',
 193|       rule: 'R5',
 194|       reasons: ['R5: update real, consent preserved, extension active in V2, no egress'],
 195|       p0: null,
 196|       crossFieldViolations: violations,
 197|       inputs,
 198|     };
 199|   }
 200| 
 201|   // R6 — NO_EGRESS_OBSERVED.
 202|   return {
 203|     result: 'NO_EGRESS_OBSERVED',
 204|     rule: 'R6',
 205|     reasons: ['R6: evidence complete but no V2-phase activity'],
 206|     p0: null,
 207|     crossFieldViolations: violations,
 208|     inputs,
 209|   };
 210| }
 211| 
 212| module.exports = { oracle, deriveInputs, checkCrossField, isLocalHost, CLASSES };
```

## 05_tests/oracle/evidence-builder.cjs

- SHA-256：`88b7e133d9e08117ac3e79d6882cf0e9f3cb98769a58f77fa748e1223cdab845`
- 用途：oracle 测试证据构造器（test-only）
- 对应需求：T009
- 相关测试/证据：test:oracle
- 阅读状态：skim；结论：clean

> 未全文嵌入：05_tests/oracle/evidence-builder.cjs（125 行，4881 字节）。全文见工作目录同路径文件，以上 SHA-256 为准。
