/**
 * Timeline derivation — ReplayReport evidence → the §6.1 replay timeline.
 * Pure derivation from report fields only; a step with missing evidence is
 * shown as "missing", never invented. Steps follow the PROJECT_BOOK §9.1
 * replay state machine (NEW → … → REPORT).
 */
import type { ReplayReport } from './serializer';

export type StepState = 'done' | 'missing' | 'failed';

export interface TimelineStep {
  id: string;
  label: string;
  detail: string;
  state: StepState;
}

export function deriveTimeline(report: ReplayReport): TimelineStep[] {
  const ue = report.updateEvent;
  const v2Events = report.networkEvents.filter((e) => e.phase === 'V2');
  const sinkEvents = report.networkEvents.filter((e) => e.redirectedToLocalSink === true);
  const steps: TimelineStep[] = [
    {
      id: 'load-v1',
      label: 'V1 已加载',
      detail: `V1 ${report.v1Version}，扩展 ID ${report.extensionId}`,
      state: 'done',
    },
    {
      id: 'set-opt-out',
      label: '已设置拒绝状态',
      detail:
        report.consentBefore === 'OPTED_OUT'
          ? 'consent 探针已建立 OPTED_OUT'
          : report.consentBefore === 'UNKNOWN'
            ? 'consent 探针未能读取状态（UNKNOWN）'
            : 'consent 探针读到 OPTED_IN，未建立拒绝状态',
      state: report.consentBefore === 'OPTED_OUT' ? 'done' : 'failed',
    },
    {
      id: 'snapshot-before',
      label: '更新前快照',
      detail: `consentBefore = ${report.consentBefore}`,
      state: report.consentBefore === 'OPTED_OUT' ? 'done' : 'failed',
    },
    {
      id: 'v2-updated',
      label: 'V2 已更新',
      detail: ue
        ? ue.reason === 'update'
          ? `reason=update，previousVersion=${ue.previousVersion ?? '—'}，currentVersion=${ue.currentVersion}`
          : `reason=${ue.reason}（不是真实更新事件）`
        : '未观测到更新事件（updateEvent 为 null）',
      state: ue && ue.reason === 'update' && ue.previousVersion === report.v1Version ? 'done' : 'failed',
    },
    {
      id: 'snapshot-after',
      label: '更新后快照',
      detail: `consentAfter = ${report.consentAfter}`,
      state:
        report.consentAfter === 'OPTED_OUT'
          ? 'done'
          : report.consentAfter === 'UNKNOWN'
            ? 'missing'
            : 'failed',
    },
    {
      id: 'mock-page',
      label: '模拟 AI 页面已打开',
      detail: report.mockPageTriggerVerified
        ? '模拟页面已打开，canary 已注入，触发动作已执行'
        : '模拟页面触发未验证（mockPageTriggerVerified=false）',
      state: report.mockPageTriggerVerified ? 'done' : 'missing',
    },
    {
      id: 'requests',
      label: '请求已捕获',
      detail:
        report.networkEvents.length === 0
          ? '未观测到任何请求'
          : `共 ${report.networkEvents.length} 条请求（V2 ${v2Events.length} 条，被 sink 截获 ${sinkEvents.length} 条）`,
      state: report.networkEvents.length > 0 ? 'done' : 'missing',
    },
    {
      id: 'verdict',
      label: '判定完成',
      detail: `result = ${report.result}`,
      state: report.result === 'INCOMPLETE' ? 'missing' : 'done',
    },
  ];
  return steps;
}
