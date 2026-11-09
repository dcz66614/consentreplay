/**
 * Re-export of the single shared ReportSerializer implementation
 * (02_orchestrator/src/reports/report-serializer.mjs) for the React app.
 * There is exactly one implementation of JSON/Markdown serialization and
 * the §7 display mapping; this file only gives it a short local path.
 * Types come from the adjacent report-serializer.d.ts.
 */
export {
  RESULTS,
  displayStatus,
  assertReportShape,
  parseReportText,
  toJson,
  toMarkdown,
  summarizeReport,
} from '../../../02_orchestrator/src/reports/report-serializer.mjs';
export type {
  ReplayResult,
  ConsentState,
  UpdateEventEvidence,
  NetworkEvent,
  ReplayReport,
  DisplayStatus,
  ReportSummary,
} from '../../../02_orchestrator/src/reports/report-serializer.mjs';
