import type { Lang } from './model'
export const labels = {
  requested: { zh: '等待执行确认', en: 'Awaiting execution confirmation' },
  confirmed: { zh: '已确认执行', en: 'Execution confirmed' },
  dispatched: { zh: '派发阶段', en: 'Dispatched attempt' },
  saved: { zh: '保存检查点', en: 'Saved checkpoint' },
  review: { zh: '等待人工审核', en: 'Awaiting human review' },
  approved: { zh: '审核通过', en: 'Review approved' },
  rejected: { zh: '驳回并请求修改', en: 'Revision requested' },
  automaticRetry: { zh: '已知失败，自动重试', en: 'Known failure, automatic retry' },
  verified: { zh: '用户核查后允许再次执行', en: 'Retry authorized after verification' },
  retry: { zh: '用户请求重试', en: 'Retry requested' },
  reused: { zh: '复用检查点', en: 'Checkpoint reused' },
  resumed: { zh: '恢复原运行', en: 'Run resumed' },
  restart: { zh: '宿主已重启，请恢复原运行', en: 'The host restarted. Resume the original run to continue.' },
  uncertain: {
    zh: '派发后缺少可靠结果，请核查外部操作，重试可能导致重复执行',
    en: 'No reliable result after dispatch. Verify external operations before retrying to avoid duplicates.',
  },
  cancelled: {
    zh: '已取消，已发生的外部操作无法撤销',
    en: 'Run cancelled. External operations cannot be undone.',
  },
  timeout: {
    zh: '执行超时，已请求取消。请核查外部操作，重试可能导致重复执行',
    en: 'Timed out. Cancellation requested. Verify external operations before retrying.',
  },
} as const

export type EventKind = keyof typeof labels
export function eventText(kind: EventKind, lang: Lang, number?: number) {
  return labels[kind][lang] + (number === undefined ? '' : ' #' + number)
}
