import { useState } from 'react';
import type { NetworkEvent, ReplayReport } from '../lib/serializer';

function visibilityNote(ev: NetworkEvent): string {
  if (ev.scheme === 'https') {
    return ev.payloadVisibility === 'encrypted_unknown'
      ? '内容不可见（HTTPS 未解密；只看 host / method / canary 标记）'
      : '异常：HTTPS 事件未标记为 encrypted_unknown（不应出现）';
  }
  if (ev.payloadVisibility === 'visible') return '内容可见（明文，sink 截获）';
  if (ev.payloadVisibility === 'not_applicable') return '无载荷可言（not_applicable）';
  return '内容未知（encrypted_unknown）';
}

/**
 * Network evidence panel — every captured request, traceable to the report.
 * Click a row for the full evidence record. HTTPS payload is never shown
 * as readable (payloadVisibility is always 'unknown' for https per the
 * frozen schema); canary-bearing events are highlighted.
 */
export default function NetworkEvidencePanel({ report }: { report: ReplayReport }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = report.networkEvents.find((e) => e.eventId === selectedId) ?? null;
  return (
    <section className="panel" data-testid="network-evidence">
      <h2>请求证据（network events）</h2>
      {report.networkEvents.length === 0 ? (
        <p className="muted">本次回放未观测到任何请求。</p>
      ) : (
        <>
          <table className="evidence-table" data-testid="evidence-table">
            <thead>
              <tr>
                <th>eventId</th>
                <th>phase</th>
                <th>scheme</th>
                <th>host</th>
                <th>method</th>
                <th>canary</th>
                <th>编码</th>
                <th>sink 截获</th>
              </tr>
            </thead>
            <tbody>
              {report.networkEvents.map((ev) => (
                <tr
                  key={ev.eventId}
                  data-testid={`evidence-row-${ev.eventId}`}
                  className={ev.containsCanary === true ? 'row-canary' : ''}
                  onClick={() => setSelectedId(ev.eventId)}
                >
                  <td>{ev.eventId}</td>
                  <td>{ev.phase}</td>
                  <td>{ev.scheme}</td>
                  <td>{ev.host}</td>
                  <td>{ev.method}</td>
                  <td>{ev.containsCanary === true ? '是' : ev.containsCanary === false ? '否' : '未知'}</td>
                  <td>{ev.canaryEncoding}</td>
                  <td>{ev.redirectedToLocalSink ? '是' : '否'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">点击一行查看完整证据记录。</p>
          {selected ? (
            <div className="event-detail" data-testid="event-detail">
              <h3>
                {selected.eventId} · {selected.host}
              </h3>
              <dl>
                <dt>时间</dt>
                <dd>{selected.timestamp}</dd>
                <dt>阶段</dt>
                <dd>{selected.phase}</dd>
                <dt>scheme / method</dt>
                <dd>
                  {selected.scheme} / {selected.method}
                </dd>
                <dt>host</dt>
                <dd>{selected.host}</dd>
                <dt>包含 canary</dt>
                <dd>{selected.containsCanary === true ? '是' : selected.containsCanary === false ? '否' : '未知（不视为无 canary）'}</dd>
                <dt>canary 编码</dt>
                <dd>{selected.canaryEncoding}</dd>
                <dt>内容可见性</dt>
                <dd>{visibilityNote(selected)}</dd>
                <dt>sink 截获</dt>
                <dd>{selected.redirectedToLocalSink ? '是（本地 sink）' : '否'}</dd>
              </dl>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
