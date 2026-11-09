import type { ReplayReport } from '../lib/serializer';

function consentLabel(state: string): string {
  if (state === 'OPTED_OUT') return 'OPTED_OUT（已拒绝）';
  if (state === 'OPTED_IN') return 'OPTED_IN（已同意）';
  return 'UNKNOWN（读不到）';
}

/**
 * Results panel (right side, §6.1) — consent before/after, update event,
 * completeness flags, findings and limitations. Everything here is read
 * from the loaded report; nothing is inferred beyond the report fields.
 */
export default function ReportSummary({ report }: { report: ReplayReport }) {
  const ue = report.updateEvent;
  const canaryEvents = report.networkEvents.filter((e) => e.containsCanary === true);
  const sinkEvents = report.networkEvents.filter((e) => e.redirectedToLocalSink === true);
  return (
    <section className="panel" data-testid="report-summary">
      <h2>结果详情</h2>
      <dl className="kv">
        <dt>runId</dt>
        <dd data-testid="summary-runid">{report.runId}</dd>
        <dt>扩展 ID</dt>
        <dd>{report.extensionId}</dd>
        <dt>V1 / V2</dt>
        <dd>
          {report.v1Version} → {report.v2Version}
        </dd>
        <dt>浏览器</dt>
        <dd>{report.browserVersion}</dd>
        <dt>更新前 consent</dt>
        <dd data-testid="summary-consent-before">{consentLabel(report.consentBefore)}</dd>
        <dt>更新后 consent</dt>
        <dd data-testid="summary-consent-after">{consentLabel(report.consentAfter)}</dd>
        <dt>更新事件</dt>
        <dd data-testid="summary-update-event">
          {ue
            ? `reason=${ue.reason}，previousVersion=${ue.previousVersion ?? '—'}，currentVersion=${ue.currentVersion}`
            : '未观测到（null）'}
        </dd>
        <dt>canary 外发事件</dt>
        <dd data-testid="summary-canary-count">
          {canaryEvents.length} 条
          {canaryEvents.length > 0 ? `（${canaryEvents.map((e) => `${e.eventId}/${e.canaryEncoding}`).join('，')}）` : ''}
        </dd>
        <dt>被 sink 截获</dt>
        <dd>{sinkEvents.length} 条</dd>
        <dt>证据完整性</dt>
        <dd data-testid="summary-completeness">
          网络隔离 {report.networkIsolationVerified ? '✓' : '✗'}　触发 {report.mockPageTriggerVerified ? '✓' : '✗'}　正向控制{' '}
          {report.canaryPositiveControlPassed ? '✓' : '✗'}
        </dd>
      </dl>
      <h3>判定依据（findings）</h3>
      <ul data-testid="summary-findings">
        {report.findings.map((f, i) => (
          <li key={i}>{f}</li>
        ))}
      </ul>
      <h3>局限（limitations）</h3>
      <ul data-testid="summary-limitations">
        {report.limitations.map((f, i) => (
          <li key={i}>{f}</li>
        ))}
      </ul>
    </section>
  );
}
