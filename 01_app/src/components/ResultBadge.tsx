import { displayStatus } from '../lib/serializer';
import type { ReplayResult } from '../lib/serializer';

/**
 * Result badge — the §7 display mapping rendered.
 * OPT_OUT_RESET + CANARY_EGRESS merge to FAIL; NO_EGRESS_OBSERVED is never
 * shown as pass/safe; INCOMPLETE is never shown as pass or fail.
 */
export default function ResultBadge({ result }: { result: ReplayResult }) {
  const status = displayStatus(result);
  return (
    <div className={`result-badge tone-${status.tone}`} data-testid="result-badge">
      <div className="result-label" data-testid="result-label">
        {status.label}
      </div>
      <div className="result-code" data-testid="result-code">
        {result}
      </div>
      <div className="result-detail" data-testid="result-detail">
        {status.detail}
      </div>
    </div>
  );
}
