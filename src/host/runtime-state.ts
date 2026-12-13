import { eventText, type EventKind } from '../events'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Attempt, Run, Stage } from '../model'
import type { Outcome } from './ports'

export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

export function record(run: Run, kind: EventKind, stage?: string, number?: number) {
  run.updatedAt = Date.now()
  run.events.push({ at: run.updatedAt, stage, kind, number, message: eventText(kind, 'zh', number) })
}

function recordMessage(run: Run, message: string, stage?: string) {
  run.updatedAt = Date.now()
  run.events.push({ at: run.updatedAt, message, stage })
}

export function ready(run: Run) {
  return run.definition.stages.filter(
    (stage) =>
      run.progress[stage.id].status === 'pending' &&
      stage.dependsOn.every((id) => run.progress[id].status === 'completed'),
  )
}

export function verifyCheckpoints(run: Run) {
  for (const stage of run.definition.stages) {
    const progress = run.progress[stage.id]
    if (progress.status !== 'completed' && progress.status !== 'review') continue
    const latest = progress.attempts.at(-1)
    if (
      !latest?.digest ||
      latest.output == null ||
      digest(latest.output) !== latest.digest ||
      latest.status !== progress.status ||
      (stage.approval && progress.status === 'completed' && latest.decision !== 'approved')
    ) {
      throw new Error('检查点内容或审核记录不匹配，请核查存储 · ' + stage.id)
    }
  }
}

export function pause(run: Run, reason: string) {
  if (['completed', 'cancelled', 'pending'].includes(run.status)) return
  run.status = 'paused'
  run.reason = reason
  recordMessage(run, reason)
  for (const [id, progress] of Object.entries(run.progress)) {
    if (progress.status === 'running') {
      const attempt = progress.attempts.at(-1)!
      attempt.status = progress.status = 'uncertain'
      attempt.error = '派发后缺少可靠结果，请核查外部操作，重试可能导致重复执行'
      record(run, 'uncertain', id)
    }
    if (progress.status === 'uncertain') {
      run.needsRecovery = true
      run.status = 'uncertain'
      run.reason = progress.attempts.at(-1)?.error
    }
  }
}

export function refresh(run: Run) {
  const progress = Object.values(run.progress)
  if (progress.every((p) => p.status === 'completed')) run.status = 'completed'
  else if (progress.some((p) => p.status === 'running')) run.status = 'running'
  else if (ready(run).length) run.status = 'queued'
  else if (progress.some((p) => p.status === 'uncertain')) run.status = 'uncertain'
  else if (progress.some((p) => p.status === 'review')) run.status = 'review'
  else run.status = 'failed'
}

export function begin(run: Run, stage: Stage) {
  const progress = run.progress[stage.id]
  const attempt: Attempt = {
    number: progress.attempts.length + 1,
    startedAt: Date.now(),
    status: 'running',
    logs: [],
  }
  progress.status = 'running'
  progress.attempts.push(attempt)
  run.status = 'running'
  record(run, 'dispatched', stage.id, attempt.number)
  return attempt.number
}

export function parameters(run: Run, stage: Stage) {
  const { inputs } = run.definition
  const upstream = Object.fromEntries(
    stage.dependsOn.map((id) => [id, run.progress[id].attempts.at(-1)!.output]),
  )
  const revision = run.progress[stage.id].attempts.findLast((a) => a.decision === 'rejected')
  return {
    ...inputs,
    inputs,
    upstream,
    feedback: revision?.feedback ?? null,
    previous: revision?.output ?? null,
  }
}

export function finish(run: Run, stage: Stage, attempt: Attempt, result: Outcome) {
  if (result.status === 'completed') {
    const value = result.output
    try {
      if (
        value == null ||
        (typeof value === 'string' && !value.trim()) ||
        !isDeepStrictEqual(value, JSON.parse(JSON.stringify(value)))
      )
        throw new Error()
    } catch {
      result = { status: 'failed', error: '阶段返回空结果或无效 JSON' }
    }
  }
  attempt.endedAt = Date.now()
  attempt.status = result.status
  if (result.status === 'completed') {
    attempt.digest = digest(result.output)
    attempt.output = result.output
    record(run, 'saved', stage.id, attempt.number)
    if (stage.approval) {
      attempt.status = 'review'
      record(run, 'review', stage.id)
    }
  } else {
    attempt.error = result.error
    recordMessage(run, result.error, stage.id)
  }
  const progress = run.progress[stage.id]
  progress.status = attempt.status
  if (attempt.status === 'failed' && stage.safeRetry) {
    const lastBoundary = progress.attempts.findLastIndex((a) => a.status !== 'failed')
    const failures = progress.attempts.length - lastBoundary - 1
    if (failures <= run.limits.retries) {
      progress.status = 'pending'
      record(run, 'automaticRetry', stage.id, failures)
    }
  }
  refresh(run)
}
