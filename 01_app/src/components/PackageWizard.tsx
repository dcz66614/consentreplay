import { useState } from 'react';
import type { ScenarioConfig } from '../lib/scenario';

export interface ManifestSummary {
  fileName: string;
  name: string;
  version: string;
  manifestVersion: number;
  permissions: string[];
  hostPermissions: string[];
}

interface Props {
  scenario: ScenarioConfig;
  onChange: (next: ScenarioConfig) => void;
}

function readManifest(file: File): Promise<ManifestSummary> {
  return file.text().then((text) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`文件 ${file.name} 不是有效的 JSON`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`文件 ${file.name} 不是一个 manifest 对象`);
    }
    const m = parsed as Record<string, unknown>;
    if (m.manifest_version !== 3) {
      throw new Error(`只支持 Manifest V3（该文件 manifest_version=${String(m.manifest_version)}）`);
    }
    if (typeof m.name !== 'string' || typeof m.version !== 'string') {
      throw new Error('manifest 缺少 name 或 version 字段');
    }
    const strList = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    return {
      fileName: file.name,
      name: m.name,
      version: m.version,
      manifestVersion: 3,
      permissions: strList(m.permissions),
      hostPermissions: strList(m.host_permissions),
    };
  });
}

/**
 * Package pair wizard (step 1 of the scenario).
 * Collects V1/V2 package paths and reads a manifest.json for each side to
 * show a summary. It does NOT verify that the two packages share one
 * extension identity — that check belongs to the importer/runner (T004/T011).
 * The wizard only prepares configuration; replay execution is the scenario
 * CLI's job (`npm run replay:scenario -- <scenario.json>`, FIX-FR2, ADR-005).
 */
export default function PackageWizard({ scenario, onChange }: Props) {
  const [v1Manifest, setV1Manifest] = useState<ManifestSummary | null>(null);
  const [v2Manifest, setV2Manifest] = useState<ManifestSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onManifestFile(side: 'v1' | 'v2', file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const summary = await readManifest(file);
      if (side === 'v1') {
        setV1Manifest(summary);
        onChange({ ...scenario, v1PackageId: file.name });
      } else {
        setV2Manifest(summary);
        onChange({ ...scenario, v2PackageId: file.name });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function manifestBlock(summary: ManifestSummary | null, sideLabel: string) {
    if (!summary) return <p className="muted">未读取 manifest（可选择 manifest.json 文件查看摘要）。</p>;
    return (
      <div className="manifest-summary" data-testid={`manifest-${sideLabel}`}>
        <div>
          名称：{summary.name}　版本：{summary.version}　Manifest V{summary.manifestVersion}
        </div>
        <div>文件：{summary.fileName}</div>
        <div>permissions：{summary.permissions.length > 0 ? summary.permissions.join(', ') : '（无）'}</div>
        <div>host_permissions：{summary.hostPermissions.length > 0 ? summary.hostPermissions.join(', ') : '（无）'}</div>
      </div>
    );
  }

  return (
    <section className="panel" data-testid="package-wizard">
      <h2>1 · 扩展包（V1 / V2）</h2>
      <p className="muted">
        输入同一扩展的两个版本（本地目录或 ZIP 路径）。本向导只收集配置，不校验
        两个包是否同一扩展身份——身份校验由回放 runner 执行（T011 接线）。
        仅支持预插桩包（ADR-003）：被测扩展须内含 ConsentReplay 观察器代码，
        未插桩扩展无法产生真实更新事件，运行以 INCOMPLETE 结束。
      </p>
      <label>
        V1 包路径
        <input
          data-testid="v1-path"
          type="text"
          value={scenario.v1PackageId}
          onChange={(e) => onChange({ ...scenario, v1PackageId: e.target.value })}
          placeholder="例如：/tmp/ext-v1 或 ext-v1.zip"
        />
      </label>
      <label>
        读取 V1 的 manifest.json（可选）
        <input
          data-testid="v1-manifest-file"
          type="file"
          accept=".json,application/json"
          onChange={(e) => void onManifestFile('v1', e.target.files?.[0])}
        />
      </label>
      {manifestBlock(v1Manifest, 'v1')}
      <label>
        V2 包路径
        <input
          data-testid="v2-path"
          type="text"
          value={scenario.v2PackageId}
          onChange={(e) => onChange({ ...scenario, v2PackageId: e.target.value })}
          placeholder="例如：/tmp/ext-v2 或 ext-v2.zip"
        />
      </label>
      <label>
        读取 V2 的 manifest.json（可选）
        <input
          data-testid="v2-manifest-file"
          type="file"
          accept=".json,application/json"
          onChange={(e) => void onManifestFile('v2', e.target.files?.[0])}
        />
      </label>
      {manifestBlock(v2Manifest, 'v2')}
      {error ? (
        <p className="error-text" data-testid="wizard-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
