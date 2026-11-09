/**
 * Type declarations for ./report-serializer.mjs (P015-T010).
 * The implementation is dependency-free ESM so Node tests and the Vite app
 * share exactly one copy; this file only describes its types for tsc.
 */

export type ReplayResult =
  | 'PASS_SCENARIO'
  | 'OPT_OUT_RESET'
  | 'CANARY_EGRESS'
  | 'OUTBOUND_WHILE_OPTED_OUT'
  | 'NO_EGRESS_OBSERVED'
  | 'INCOMPLETE';

export type ConsentState = 'OPTED_OUT' | 'OPTED_IN' | 'UNKNOWN';

export interface UpdateEventEvidence {
  extensionId: string;
  reason: 'install' | 'update' | 'chrome_update' | 'shared_module_update' | 'unknown';
  previousVersion?: string;
  currentVersion: string;
  observedAt: string;
  observerInstrumented: boolean;
  originalPackageSha256: string;
  instrumentedPackageSha256: string;
}

export interface NetworkEvent {
  eventId: string;
  phase: 'V1' | 'V2';
  scheme: 'http' | 'https' | 'other';
  host: string;
  method?: string;
  bodyBytes?: number;
  bodySha256?: string;
  containsCanary: boolean | 'unknown';
  canaryEncoding: 'raw' | 'url' | 'base64' | 'json-escaped' | 'none' | 'unknown';
  payloadVisibility: 'visible' | 'encrypted_unknown' | 'not_applicable';
  redirectedToLocalSink: boolean;
  timestamp: string;
}

export interface ReplayReport {
  schema: 'consentreplay.report/1';
  runId: string;
  createdAt: string;
  browserName: 'chromium';
  browserVersion: string;
  v1Version: string;
  v2Version: string;
  v1OriginalSha256: string;
  v2OriginalSha256: string;
  v1InstrumentedSha256: string;
  v2InstrumentedSha256: string;
  extensionId: string;
  updateEvent: UpdateEventEvidence | null;
  consentBefore: ConsentState;
  consentAfter: ConsentState;
  networkIsolationVerified: boolean;
  mockPageTriggerVerified: boolean;
  canaryPositiveControlPassed: boolean;
  networkEvents: NetworkEvent[];
  findings: string[];
  result: ReplayResult;
  limitations: string[];
}

export interface DisplayStatus {
  label: string;
  detail: string;
  tone: 'pass' | 'fail' | 'review' | 'neutral';
}

export interface ReportSummary {
  totalEvents: number;
  v1Events: number;
  v2Events: number;
  sinkEvents: number;
  canaryEvents: number;
  httpsEvents: number;
  unknownCanaryEvents: number;
  externalHosts: string[];
}

export const RESULTS: ReplayResult[];
export function displayStatus(result: ReplayResult): DisplayStatus;
export function assertReportShape(report: unknown): true;
export function parseReportText(text: string): ReplayReport;
export function toJson(report: ReplayReport): string;
export function toMarkdown(report: ReplayReport): string;
export function summarizeReport(report: ReplayReport): ReportSummary;
