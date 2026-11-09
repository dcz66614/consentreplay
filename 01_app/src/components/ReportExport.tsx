import { useMemo } from 'react';
import { downloadText } from '../lib/api';
import { summarizeReport, toJson, toMarkdown } from '../lib/serializer';
import type { ReplayReport } from '../lib/serializer';

/**
 * Report export — JSON and Markdown, both produced by the single shared
 * ReportSerializer. Markdown is the human-readable evidence report;
 * JSON is the machine-readable frozen-schema report.
 */
export default function ReportExport({ report }: { report: ReplayReport }) {
  const json = useMemo(() => toJson(report), [report]);
  const markdown = useMemo(() => toMarkdown(report), [report]);
  const summary = useMemo(() => summarizeReport(report), [report]);
  return (
    <section className="panel" data-testid="report-export">
      <h2>报告导出</h2>
      <p className="muted">
        {summary.totalEvents} 条请求证据，其中 canary 外发 {summary.canaryEvents} 条，被本地 sink 截获{' '}
        {summary.sinkEvents} 条，HTTPS 事件 {summary.httpsEvents} 条（内容一律不可见）。
      </p>
      <div className="export-actions">
        <button
          type="button"
          data-testid="export-json"
          onClick={() => downloadText(`${report.runId}.json`, json, 'application/json')}
        >
          下载 JSON（{json.length} 字节）
        </button>
        <button
          type="button"
          data-testid="export-markdown"
          onClick={() => downloadText(`${report.runId}.md`, markdown, 'text/markdown')}
        >
          下载 Markdown（{markdown.length} 字节）
        </button>
      </div>
    </section>
  );
}
