/**
 * ReplayScenario config — what the package wizard + consent probe editor
 * collect. This is configuration only: the wizard does NOT run a replay
 * (execution is the scenario CLI's job — `npm run replay:scenario --
 * <scenario.json>`, FIX-FR2, ADR-005) and does NOT verify package identity
 * (that is the importer's job, T004, in the runner). The scenario JSON
 * the wizard exports follows IMPLEMENTATION_PLAN §4.2 field names.
 *
 * SCENARIO_TO_RUNNER_MAP — the explicit contract between the UI export
 * and the runner (FIX-FR2; the CLI in
 * 03_runner/src/chromium/replay-scenario.cjs implements exactly this):
 *   runId                     -> runReplay runId
 *   v1PackageId               -> v1Path (resolved to a local directory /
 *                                ZIP / CRX; see the note below)
 *   v2PackageId               -> v2Path (resolved the same way)
 *   consentProbe.key          -> consentKey
 *   consentProbe.optedOutValue -> optedOutValue
 *   canaryText                -> canary
 *   maxRunSeconds             -> timeouts.installMs / stagedMs / updateMs
 *                                (each phase capped at maxRunSeconds s)
 *   (no UI field)             -> evidenceDir (CLI default
 *                                07_evidence/scenario-runs/<runId>-<stamp>/,
 *                                overridable with --evidence-dir)
 *   triggerSelector           -> recorded only; the runner performs
 *                                page-load-only triggering (P2-03)
 *   mockPagePath              -> validated local-only and recorded; the
 *                                runner serves its built-in S0 mock page
 *                                (P2-03)
 *
 * Two known deviations between the frozen replay-scenario schema and
 * what the UI actually exports (documented, not silently papered over;
 * the frozen schema itself is NOT rewritten by this fix):
 *   1. v1PackageId / v2PackageId: the schema describes them as package
 *      IDs ("content hash or assigned package ID"), but the wizard
 *      collects filesystem paths (label "V1/V2 包路径"). The CLI
 *      resolves them as local paths — relative to the scenario file's
 *      directory first, then the working directory — and fails with a
 *      named error when the path does not exist. A bare content-hash
 *      ID is therefore NOT accepted by the CLI (it is not a path).
 *   2. mockPagePath: the schema requires a URL / file:// form, but the
 *      wizard collects a bare host[:port] ('127.0.0.1', '127.0.0.1:8901').
 *      The CLI normalizes a bare host to 'http://<host>/mock-ai.html'
 *      before schema validation and records both the raw and the
 *      normalized value in cli-summary.json.
 */
export interface ConsentProbeConfig {
  area: 'local';
  key: string;
  optedOutValue: boolean | string | number;
}

export interface ScenarioConfig {
  runId: string;
  v1PackageId: string;
  v2PackageId: string;
  consentProbe: ConsentProbeConfig;
  mockPagePath: string;
  canaryText: string;
  triggerSelector: string;
  maxRunSeconds: number;
}

/**
 * SCENARIO_TO_RUNNER_MAP — the explicit UI-export -> runner contract
 * (FIX-FR2, ADR-005). Keys are the UI scenario fields; values are the
 * runReplay() parameters the scenario CLI maps them to. `evidenceDir`
 * has no UI field: the CLI defaults it (see the header comment) and
 * accepts --evidence-dir. `triggerSelector` and `mockPagePath` are
 * recorded by the CLI but do not select runner behaviour (P2-03: the
 * runner performs page-load-only triggering and serves its built-in
 * S0 mock page).
 */
export const SCENARIO_TO_RUNNER_MAP = {
  runId: 'runId',
  v1PackageId: 'v1Path',
  v2PackageId: 'v2Path',
  'consentProbe.key': 'consentKey',
  'consentProbe.optedOutValue': 'optedOutValue',
  canaryText: 'canary',
  maxRunSeconds: 'timeouts.installMs / timeouts.stagedMs / timeouts.updateMs',
  triggerSelector: '(recorded only; page-load-only triggering, P2-03)',
  mockPagePath: '(recorded only; built-in S0 mock page, P2-03)',
} as const;

export function defaultScenario(): ScenarioConfig {
  return {
    runId: `run-${new Date().toISOString().slice(0, 10)}-manual`,
    v1PackageId: '',
    v2PackageId: '',
    consentProbe: { area: 'local', key: 'telemetryEnabled', optedOutValue: false },
    mockPagePath: '127.0.0.1',
    canaryText: '',
    triggerSelector: '#send-button',
    maxRunSeconds: 60,
  };
}

export function validateScenario(config: ScenarioConfig): string[] {
  const problems: string[] = [];
  if (!/^run-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(config.runId)) problems.push('runId 必须以 run- 开头，只含字母、数字、下划线与连字符');
  if (!config.v1PackageId.trim()) problems.push('V1 包路径不能为空');
  if (!config.v2PackageId.trim()) problems.push('V2 包路径不能为空');
  if (config.v1PackageId.trim() && config.v1PackageId.trim() === config.v2PackageId.trim()) {
    problems.push('V1 与 V2 包路径相同——必须是同一扩展的两个不同版本');
  }
  if (!config.consentProbe.key.trim()) problems.push('consent probe 的 key 不能为空');
  if (config.consentProbe.area !== 'local') problems.push("consent probe 只支持 area='local'");
  if (!config.mockPagePath.trim()) problems.push('模拟页面地址不能为空');
  // F-17 (T013): the old regex accepted ANY IPv4 address (8.8.8.8 would
  // pass), contradicting the error text and the frozen replay-scenario
  // schema (only 127.0.0.1 / localhost, optional port). Now it matches
  // the schema's host rule for the bare host[:port] form the UI uses.
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(config.mockPagePath.trim())) {
    problems.push('模拟页面只允许本地地址（127.0.0.1 / localhost，可带端口）');
  }
  if (!Number.isInteger(config.maxRunSeconds) || config.maxRunSeconds < 10 || config.maxRunSeconds > 600) {
    problems.push('maxRunSeconds 必须是 10–600 之间的整数');
  }
  return problems;
}

export function scenarioToJson(config: ScenarioConfig): string {
  const problems = validateScenario(config);
  if (problems.length > 0) {
    throw new Error(`场景配置无效：${problems.join('；')}`);
  }
  return `${JSON.stringify(config, null, 2)}\n`;
}
