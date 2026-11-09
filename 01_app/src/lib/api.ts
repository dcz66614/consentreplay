/**
 * P015-T010 API client — loads ReplayReport JSON from bundled samples,
 * local files, or a local URL, and validates it before the UI shows it.
 *
 * Validation is two-layered and honest about what each layer does:
 *   1. parseReportText (shared serializer): structural mirror of the
 *      frozen schema — required fields, enums, formats, §5 cross-field
 *      rules. Fails fast with a field-level message.
 *   2. Ajv 2020 strict against the frozen replay-report schema itself
 *      (imported as JSON modules from 02_orchestrator/src/contracts/),
 *      with the network-event schema registered so the $ref resolves.
 *      This is the same validator family T002/T009 use in Node.
 *
 * A report that fails either layer is never displayed; the caller gets an
 * Error whose message names the problem. Nothing is uploaded anywhere:
 * fetch() only ever targets same-origin sample files or a URL the user
 * typed in (expected to be a local 127.0.0.1 service); file reading uses
 * the File API and stays in the browser.
 */
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import reportSchemaJson from '../../../02_orchestrator/src/contracts/schemas/replay-report.schema.json';
import networkEventSchemaJson from '../../../02_orchestrator/src/contracts/schemas/network-event.schema.json';
import { parseReportText } from './serializer';
import type { ReplayReport } from './serializer';

export interface SampleMeta {
  id: string;
  file: string;
  result: string;
  synthetic: boolean;
  description: string;
}

let cachedValidate: ((data: unknown) => boolean) | null = null;
let cachedErrors: unknown = null;

function getValidator(): (data: unknown) => boolean {
  if (cachedValidate) return cachedValidate;
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  addFormats(ajv);
  // Register the network-event schema first so the replay-report $ref
  // ("network-event.schema.json", resolved against its $id) resolves.
  ajv.addSchema(networkEventSchemaJson as unknown as Parameters<typeof ajv.addSchema>[0]);
  ajv.addSchema(reportSchemaJson as unknown as Parameters<typeof ajv.addSchema>[0]);
  const validate = ajv.getSchema((reportSchemaJson as { $id: string }).$id);
  if (typeof validate !== 'function') {
    throw new Error('frozen replay-report schema did not compile');
  }
  cachedValidate = (data: unknown) => {
    const ok = (validate as (d: unknown) => boolean)(data);
    cachedErrors = (validate as { errors?: unknown }).errors ?? null;
    return ok;
  };
  return cachedValidate;
}

/** Full frozen-schema validation (Ajv). Throws with the first Ajv error. */
export function validateReport(report: unknown): ReplayReport {
  const validate = getValidator();
  if (!validate(report)) {
    throw new Error(
      `report fails the frozen replay-report schema: ${JSON.stringify(cachedErrors)}`,
    );
  }
  return report as ReplayReport;
}

/** Parse JSON text, run the structural mirror check, then full Ajv validation. */
export function loadReportText(text: string): ReplayReport {
  const report = parseReportText(text);
  return validateReport(report);
}

export async function fetchSampleList(): Promise<SampleMeta[]> {
  const res = await fetch('/samples/index.json');
  if (!res.ok) throw new Error(`cannot load sample list (HTTP ${res.status})`);
  const list = (await res.json()) as SampleMeta[];
  if (!Array.isArray(list) || list.length === 0) throw new Error('sample list is empty');
  return list;
}

export async function fetchSampleReport(id: string): Promise<ReplayReport> {
  const res = await fetch(`/samples/${encodeURIComponent(id)}.json`);
  if (!res.ok) throw new Error(`sample ${id} not found (HTTP ${res.status})`);
  return loadReportText(await res.text());
}

export async function loadReportFile(file: File): Promise<ReplayReport> {
  const text = await file.text();
  try {
    return loadReportText(text);
  } catch (err) {
    throw new Error(`文件 ${file.name} 不是有效的回放报告：${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function fetchReportFromUrl(url: string): Promise<ReplayReport> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new Error(`无法访问 ${url}：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) throw new Error(`URL 返回 HTTP ${res.status}`);
  return loadReportText(await res.text());
}

/** Trigger a browser download of in-memory text. No upload, no server. */
export function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
