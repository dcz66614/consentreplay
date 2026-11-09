import { useCallback, useEffect, useMemo, useState } from 'react';
import PackageWizard from './components/PackageWizard';
import ConsentProbeEditor from './components/ConsentProbeEditor';
import ResultBadge from './components/ResultBadge';
import ReportSummary from './components/ReportSummary';
import ReplayTimeline from './components/ReplayTimeline';
import NetworkEvidencePanel from './components/NetworkEvidencePanel';
import ReportExport from './components/ReportExport';
import {
  downloadText,
  fetchSampleList,
  fetchSampleReport,
  fetchReportFromUrl,
  loadReportFile,
} from './lib/api';
import { defaultScenario, scenarioToJson, validateScenario } from './lib/scenario';
import type { ScenarioConfig } from './lib/scenario';
import type { SampleMeta } from './lib/api';
import type { ReplayReport } from './lib/serializer';

function initialSampleId(): string {
  try {
    return new URLSearchParams(window.location.search).get('sample') ?? 'F01';
  } catch {
    return 'F01';
  }
}

/**
 * ConsentReplay UI (T010, S3).
 *
 * What this screen does: view ReplayReports (bundled frozen-golden samples,
 * a local report file, or a same-origin/local URL), prepare a replay
 * scenario configuration (package pair + consent probe), and export the
 * report as JSON / Markdown through the shared ReportSerializer.
 *
 * What it does NOT do (honest boundary): it does not execute a replay.
 * Replays run from the scenario CLI — `npm run replay:scenario --
 * <scenario.json>` (FIX-FR2, ADR-005) — in a loopback-only environment;
 * this screen only produces a scenario JSON for the CLI to consume. No
 * result is ever shown as a safety score, and NO_EGRESS_OBSERVED is never
 * shown as pass/safe (§7).
 * Pre-instrumented packages only (ADR-003): the extension under test
 * must contain the ConsentReplay observer code; an uninstrumented
 * extension cannot produce a real update event and the run ends
 * INCOMPLETE.
 */
export default function App() {
  const [samples, setSamples] = useState<SampleMeta[] | null>(null);
  const [sampleId, setSampleId] = useState<string>(initialSampleId);
  const [report, setReport] = useState<ReplayReport | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [scenario, setScenario] = useState<ScenarioConfig>(defaultScenario);
  const [urlInput, setUrlInput] = useState<string>('');
  const [scenarioError, setScenarioError] = useState<string | null>(null);

  const loadSample = useCallback(async (id: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const r = await fetchSampleReport(id);
      setReport(r);
      setSampleId(id);
    } catch (err) {
      setReport(null);
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchSampleList();
        if (cancelled) return;
        setSamples(list);
        const wanted = initialSampleId();
        if (list.some((s) => s.id === wanted)) {
          await loadSample(wanted);
        } else {
          await loadSample('F01');
        }
      } catch (err) {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSample]);

  async function onFileChosen(file: File | undefined) {
    if (!file) return;
    setLoading(true);
    setLoadError(null);
    try {
      setReport(await loadReportFile(file));
    } catch (err) {
      setReport(null);
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function onUrlLoad() {
    const url = urlInput.trim();
    if (!url) return;
    setLoading(true);
    setLoadError(null);
    try {
      setReport(await fetchReportFromUrl(url));
    } catch (err) {
      setReport(null);
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const scenarioProblems = useMemo(() => validateScenario(scenario), [scenario]);

  function onDownloadScenario() {
    setScenarioError(null);
    try {
      downloadText(`${scenario.runId}.scenario.json`, scenarioToJson(scenario), 'application/json');
    } catch (err) {
      setScenarioError(err instanceof Error ? err.message : String(err));
    }
  }

  const selectedSampleMeta = samples?.find((s) => s.id === sampleId) ?? null;

  return (
    <div className="app">
      <header className="app-header">
        <h1>ConsentReplay · 同意回归台</h1>
        <p>浏览器扩展隐私选择（opt-out）在更新后是否被保留的回归实验室。本地运行，不上传数据。</p>
      </header>

      <div className="notice" data-testid="not-wired-notice">
        本界面用于查看报告与准备场景配置，不执行真实回放。回放由本地场景 CLI
        执行：`npm run replay:scenario -- &lt;场景 JSON&gt;`（loopback-only
        环境；场景 JSON 由其消费，字段映射见 scenario.ts
        SCENARIO_TO_RUNNER_MAP）；包身份校验由 runner 的 importer
        执行。仅支持预插桩包（ADR-003）：被测扩展须内含 ConsentReplay
        观察器代码，未插桩扩展无法产生真实更新事件，运行以 INCOMPLETE 结束。
      </div>

      <div className="load-bar panel" data-testid="load-bar">
        <label>
          内置样例报告
          <select
            data-testid="sample-select"
            value={sampleId}
            onChange={(e) => void loadSample(e.target.value)}
            disabled={samples === null}
          >
            {(samples ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} · {s.result}
                {s.synthetic ? '（合成样例）' : ''}
              </option>
            ))}
          </select>
        </label>
        {selectedSampleMeta ? <span className="muted">{selectedSampleMeta.description}</span> : null}
        <label>
          加载本地报告文件（JSON）
          <input
            data-testid="report-file-input"
            type="file"
            accept=".json,application/json"
            onChange={(e) => void onFileChosen(e.target.files?.[0])}
          />
        </label>
        <label>
          从 URL 加载报告（仅本地服务）
          <input
            data-testid="report-url-input"
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="/samples/F02.json"
          />
        </label>
        <button type="button" data-testid="report-url-load" onClick={() => void onUrlLoad()}>
          加载
        </button>
      </div>

      {loading ? <p data-testid="loading">加载中…</p> : null}

      {loadError ? (
        <div className="error-panel" data-testid="load-error">
          <strong>报告加载失败</strong>
          <p>{loadError}</p>
          <button type="button" onClick={() => void loadSample('F01')}>
            加载 F01 示例
          </button>
        </div>
      ) : null}

      <div className="columns">
        <div className="col-config">
          <PackageWizard scenario={scenario} onChange={setScenario} />
          <ConsentProbeEditor scenario={scenario} onChange={setScenario} />
          <section className="panel" data-testid="scenario-confirm">
            <h2>3 · 确认与导出场景</h2>
            <dl className="kv">
              <dt>runId</dt>
              <dd>
                <input
                  data-testid="scenario-runid"
                  type="text"
                  value={scenario.runId}
                  onChange={(e) => setScenario({ ...scenario, runId: e.target.value })}
                />
              </dd>
            </dl>
            {scenarioProblems.length > 0 ? (
              <ul className="error-text" data-testid="scenario-problems">
                {scenarioProblems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : (
              <p className="ok-text" data-testid="scenario-ok">
                场景配置有效，可导出。
              </p>
            )}
            <button type="button" data-testid="download-scenario" onClick={onDownloadScenario}>
              下载场景 JSON
            </button>
            {scenarioError ? (
              <p className="error-text" data-testid="scenario-error">
                {scenarioError}
              </p>
            ) : null}
          </section>
        </div>

        <div className="col-results">
          {report ? (
            <>
              <ResultBadge result={report.result} />
              <ReportSummary report={report} />
            </>
          ) : (
            <p className="muted">尚未加载报告。</p>
          )}
        </div>
      </div>

      {report ? (
        <div className="below">
          <ReplayTimeline report={report} />
          <NetworkEvidencePanel report={report} />
          <ReportExport report={report} />
        </div>
      ) : null}

      <footer className="app-footer">
        <p>
          诚实声明：本界面不给出单一安全分数；NO_EGRESS_OBSERVED
          不是安全证明（无法区分“没有外发”和“没有被观察到”）；INCOMPLETE
          不是失败，是“没测成”——缺失的证据列在判定依据里；HTTPS
          请求内容一律不可见（TLS 不解密）。仅支持预插桩包（ADR-003）：
          被测扩展须内含 ConsentReplay 观察器代码（其 service worker 在
          onInstalled 触发时向本地 /event 端点上报事件，并把最近一次事件镜像到
          chrome.storage.local）；未插桩扩展无法产生真实更新事件，运行以
          INCOMPLETE 结束。观察器代码是被测包的一部分，不由 harness 注入。
        </p>
      </footer>
    </div>
  );
}
