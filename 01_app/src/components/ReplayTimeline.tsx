import { deriveTimeline } from '../lib/timeline';
import type { ReplayReport } from '../lib/serializer';

/**
 * Replay timeline (§6.1 bottom panel) — derived from report evidence only.
 * A step whose evidence is missing is shown as "missing", never invented.
 */
export default function ReplayTimeline({ report }: { report: ReplayReport }) {
  const steps = deriveTimeline(report);
  return (
    <section className="panel" data-testid="replay-timeline">
      <h2>回放时间线</h2>
      <ol className="timeline">
        {steps.map((s) => (
          <li key={s.id} className={`timeline-step state-${s.state}`} data-testid={`timeline-step-${s.id}`}>
            <span className="timeline-mark" aria-hidden="true">
              {s.state === 'done' ? '✓' : s.state === 'failed' ? '✗' : '?'}
            </span>
            <span className="timeline-label">{s.label}</span>
            <span className="timeline-detail">{s.detail}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
