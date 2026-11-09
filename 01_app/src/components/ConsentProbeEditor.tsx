import type { ScenarioConfig } from '../lib/scenario';

/** 256-bit canary: CRP_CANARY_<32hex>+<32hex> (32 random bytes). This is NOT
 * the same shape as T008's CanaryGenerator (128-bit, CRP_CANARY_<16hex>+<16hex>);
 * both match the frozen replay-scenario schema pattern
 * ^CRP_CANARY_[A-Za-z0-9+/_-]+$, but this UI helper generates twice the
 * entropy. (F-20, T013: the old comment said "128-bit" while the code
 * generated 32 bytes — the code and the UI test were right, only the
 * comment was wrong.) */
export function generateCanary(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `CRP_CANARY_${hex.slice(0, 32)}+${hex.slice(32)}`;
}

interface Props {
  scenario: ScenarioConfig;
  onChange: (next: ScenarioConfig) => void;
}

/**
 * Consent probe editor (step 2 of the scenario).
 * area is fixed to 'local' (the only supported area per the frozen schema).
 * The opt-out value's type matters: the probe derives OPTED_OUT only when
 * the stored value equals the configured value with strict ===.
 */
export default function ConsentProbeEditor({ scenario, onChange }: Props) {
  const probe = scenario.consentProbe;
  const valueType =
    typeof probe.optedOutValue === 'boolean' ? 'boolean' : typeof probe.optedOutValue === 'number' ? 'number' : 'string';

  function setValueType(t: 'boolean' | 'string' | 'number') {
    const next = t === 'boolean' ? false : t === 'number' ? 0 : '';
    onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: next } });
  }

  return (
    <section className="panel" data-testid="probe-editor">
      <h2>2 · 同意探针（ConsentProbe）</h2>
      <label>
        storage area
        <input type="text" value="local" disabled title="只支持 local" />
      </label>
      <label>
        key
        <input
          data-testid="probe-key"
          type="text"
          value={probe.key}
          onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, key: e.target.value } })}
          placeholder="例如：telemetryEnabled"
        />
      </label>
      <label>
        opt-out 值的类型
        <select data-testid="probe-value-type" value={valueType} onChange={(e) => setValueType(e.target.value as 'boolean' | 'string' | 'number')}>
          <option value="boolean">boolean</option>
          <option value="string">string</option>
          <option value="number">number</option>
        </select>
      </label>
      {valueType === 'boolean' ? (
        <label>
          opt-out 值
          <select
            data-testid="probe-value"
            value={String(probe.optedOutValue)}
            onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: e.target.value === 'true' } })}
          >
            <option value="false">false</option>
            <option value="true">true</option>
          </select>
        </label>
      ) : valueType === 'number' ? (
        <label>
          opt-out 值
          <input
            data-testid="probe-value"
            type="number"
            value={String(probe.optedOutValue)}
            onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: Number(e.target.value) } })}
          />
        </label>
      ) : (
        <label>
          opt-out 值
          <input
            data-testid="probe-value"
            type="text"
            value={String(probe.optedOutValue)}
            onChange={(e) => onChange({ ...scenario, consentProbe: { ...probe, optedOutValue: e.target.value } })}
          />
        </label>
      )}
      <p className="muted">探针用严格 === 比较存储值与 opt-out 值；key 缺失、读取失败或值类型不符时，状态为 UNKNOWN（终态）。</p>
      <label>
        模拟页面地址（仅本地）
        <input
          data-testid="mock-page-path"
          type="text"
          value={scenario.mockPagePath}
          onChange={(e) => onChange({ ...scenario, mockPagePath: e.target.value })}
          placeholder="127.0.0.1 或 localhost，可带端口"
        />
      </label>
      <label>
        canary 文本（留空则回放时由 runner 生成）
        <input
          data-testid="canary-text"
          type="text"
          value={scenario.canaryText}
          onChange={(e) => onChange({ ...scenario, canaryText: e.target.value })}
          placeholder="CRP_CANARY_…"
        />
      </label>
      <button
        type="button"
        data-testid="generate-canary"
        onClick={() => onChange({ ...scenario, canaryText: generateCanary() })}
      >
        生成 canary（128-bit）
      </button>
      <label>
        触发选择器
        <input
          data-testid="trigger-selector"
          type="text"
          value={scenario.triggerSelector}
          onChange={(e) => onChange({ ...scenario, triggerSelector: e.target.value })}
        />
      </label>
      <label>
        最大运行时长（秒，10–600）
        <input
          data-testid="max-run-seconds"
          type="number"
          min={10}
          max={600}
          value={scenario.maxRunSeconds}
          onChange={(e) => onChange({ ...scenario, maxRunSeconds: Number(e.target.value) })}
        />
      </label>
    </section>
  );
}
