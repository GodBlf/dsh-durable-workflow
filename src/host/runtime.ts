import { eventText } from '../events'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Action, Definition, Gateway, Run, Snapshot, Attempt, Stage } from '../model'
import type { Ports, Outcome } from './ports'
import { validate } from '../validate'

import {
  begin,
  digest,
  finish,
  parameters,
  pause,
  ready,
  record,
  refresh,
  verifyCheckpoints,
} from './runtime-state'

export function createRuntime(ports: Ports): Gateway & { close(): Promise<void> } {
  let state: Snapshot
  let closed = false
  let metadataUnknown = false
  // An abort signal requests shutdown. Its engine still occupies a slot until disposal.
  const active = new Map<string, Map<string, AbortController>>()
  let tail = Promise.resolve()
  const jobs = new Map<string, { end(run: Run): void }>()

  // Only state transitions share this queue. Engine runs never hold the writer.
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = tail.then(async () => {
      if (closed) throw new Error('工作流服务已关闭')
      if (!state) {
        state = await ports.load()
        for (const run of state.runs) {
          if (run.status !== 'paused') pause(run, '宿主已重启，请恢复原运行')
        }
      }
      return task()
    })
    tail = next.then(
      () => {},
      () => {},
    )
    return next
  }

  async function reloadMetadata() {
    const snapshot = await ports.load()
    state.definitions = snapshot.definitions
    state.limits = snapshot.limits
    metadataUnknown = false
  }

  async function writeMetadata(write: () => Promise<void>, matches: () => boolean, publish: () => void) {
    try {
      await write()
    } catch (error) {
      metadataUnknown = true
      await reloadMetadata()
      if (!matches()) throw error
      return
    }
    publish()
  }

  function latest(id: string) {
    return state.definitions.filter((d) => d.id === id).sort((a, b) => b.version - a.version)[0]
  }

  function publish(run: Run) {
    state.runs = [run, ...state.runs.filter((r) => r.id !== run.id)]
  }

  // A write can fail after the backend has committed it. No further action on
  // this run is allowed until we know which transition reached storage.
  const unreadable = new Set<string>()
  class StorageFailure extends Error {}
  async function reconcile(id: string, error: unknown) {
    const stored = (await ports.load()).runs.find((r) => r.id === id)
    unreadable.delete(id)
    if (stored) {
      pause(stored, '保存异常，请核查运行记录后恢复。' + String(error))
      publish(stored)
    }
  }

  async function save(run: Run) {
    try {
      await ports.saveRun(run)
    } catch (error) {
      let previous: Run | undefined
      try {
        previous = (await ports.load()).runs.find((r) => r.id === run.id)
      } catch {
        unreadable.add(run.id)
        previous = structuredClone(state.runs.find((r) => r.id === run.id))
      }
      if (
        !previous ||
        unreadable.has(run.id) ||
        !isDeepStrictEqual(JSON.parse(JSON.stringify(previous)), JSON.parse(JSON.stringify(run)))
      ) {
        previous ??= structuredClone(state.runs.find((r) => r.id === run.id))
        if (previous) {
          pause(previous, '保存异常，请核查运行记录后恢复。' + String(error))
          publish(previous)
        }
        release(previous ?? run)
        background(pump)
        throw new StorageFailure(String(error))
      }
    }
    publish(run)
  }

  function copy(id: string) {
    const run = state.runs.find((r) => r.id === id)
    if (!run) throw new Error('找不到运行')
    return structuredClone(run)
  }

  function release(run: Run) {
    const job = jobs.get(run.id)
    if (!job) return
    jobs.delete(run.id)
    for (const controller of active.get(run.id)?.values() ?? []) controller.abort()
    job.end(structuredClone(run))
  }

  function background(task: () => Promise<unknown>) {
    void serial(task).catch((error) => {
      if (!closed && !(error instanceof StorageFailure)) console.error(error)
    })
  }

  async function register(run: Run) {
    let end!: (result: Run) => void
    const done = new Promise<Run>((resolve) => {
      end = resolve
    })
    run.jobId = await ports.beginJob(structuredClone(run), done, (interrupted) =>
      background(async () => {
        if (jobs.get(run.id)?.end !== end) return
        if (!interrupted) return send({ type: 'cancel', runId: run.id })
        const stopped = copy(run.id)
        pause(stopped, '原会话或后台任务服务已关闭')
        await save(stopped)
        await pump()
      }),
    )
    jobs.set(run.id, { end })
  }

  function launch(run: Run, stage: Stage, number: number) {
    const controller = new AbortController()
    const slots = active.get(run.id) ?? new Map<string, AbortController>()
    slots.set(stage.id, controller)
    active.set(run.id, slots)

    function update(apply: (draft: Run, attempt: Attempt) => void, schedule = false) {
      background(async () => {
        const draft = copy(run.id)
        const attempt = draft.progress[stage.id].attempts.at(-1)
        if (schedule) {
          slots.delete(stage.id)
          if (!slots.size) active.delete(run.id)
        }
        if (attempt?.number !== number || attempt.status !== 'running') {
          if (schedule) await pump()
          return
        }
        apply(draft, attempt)
        await save(draft)
        if (schedule) await pump()
      })
    }

    function settled(result: Outcome) {
      clearTimeout(timer)
      update((draft, attempt) => finish(draft, stage, attempt, result), true)
    }
    const timer = setTimeout(() => {
      update((draft, attempt) =>
        finish(draft, stage, attempt, {
          status: 'uncertain',
          error: '执行超时，已请求取消。请核查外部操作，重试可能导致重复执行',
        }),
      )
      controller.abort()
    }, run.limits.timeoutMinutes * 60000)
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    const execute = () =>
      ports.execute({
        ...structuredClone({
          runId: run.id,
          sessionId: run.sessionId,
          stage,
          attempt: number,
          args: parameters(run, stage),
          limits: run.limits,
        }),
        signal: controller.signal,
        started: (id, callLimit) =>
          update((_, attempt) => {
            attempt.engineId = id
            if (callLimit) attempt.callLimit = callLimit
          }),
        log: (message) =>
          update((_, attempt) => {
            attempt.logs.push(message)
          }),
      })
    Promise.resolve()
      .then(execute)
      .then(settled, (error) => settled({ status: 'uncertain', error: String(error) }))
  }

  async function pump() {
    for (const run of state.runs) {
      if (run.status !== 'running' && run.status !== 'queued') release(run)
    }
    if (metadataUnknown) await reloadMetadata()
    for (const item of [...state.runs].sort((a, b) => a.updatedAt - b.updatedAt)) {
      if (closed) return
      if (item.status !== 'running' && item.status !== 'queued') continue
      const run = copy(item.id)
      if (!jobs.has(run.id)) {
        if (active.has(run.id) || new Set([...jobs.keys(), ...active.keys()]).size >= state.limits.workflows)
          continue
        try {
          await ports.check(run.sessionId)
          if (closed) return
          await register(run)
        } catch (error) {
          pause(run, String(error))
          await save(run)
          continue
        }
      }
      const occupied = active.get(run.id)
      const slots = run.limits.parallel - (occupied?.size ?? 0)
      for (const stage of ready(run)
        .filter((s) => !occupied?.has(s.id))
        .slice(0, slots)) {
        if (closed) return
        const number = begin(run, stage)
        await save(structuredClone(run))
        if (closed) return
        launch(run, stage, number)
      }
    }
  }

  async function recover(run: Run) {
    verifyCheckpoints(run)
    await ports.check(run.sessionId)
    delete run.reason
    delete run.needsRecovery
    record(run, 'resumed')
    for (const [id, progress] of Object.entries(run.progress)) {
      if (progress.status === 'completed') {
        progress.reused = true
        record(run, 'reused', id)
      }
    }
  }

  async function send(action: Action) {
    if (metadataUnknown && action.type !== 'cancel') await reloadMetadata()
    if ('runId' in action && unreadable.has(action.runId)) await reconcile(action.runId, '重新读取')
    if (action.type === 'configure') {
      const { workflows, parallel, calls, timeoutMinutes, retries, revisions } = action.limits
      if (
        ![workflows, parallel, calls].every((n) => Number.isSafeInteger(n) && n > 0) ||
        ![retries, revisions].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        !Number.isFinite(timeoutMinutes) ||
        timeoutMinutes <= 0 ||
        timeoutMinutes * 60000 > 2147483647
      )
        throw new Error('请检查并发数、调用上限、重试和修改次数以及超时时间')
      await writeMetadata(
        () => ports.saveLimits(action.limits),
        () => isDeepStrictEqual(state.limits, action.limits),
        () => {
          state.limits = action.limits
        },
      )
      await pump()
      return {}
    }
    if (action.type === 'save') {
      const id = action.id ?? randomUUID()
      const definition: Definition = {
        ...action.draft,
        id,
        version: (latest(id)?.version ?? 0) + 1,
        createdAt: Date.now(),
      }
      await writeMetadata(
        () => ports.saveDefinition(definition),
        () => isDeepStrictEqual(latest(id), JSON.parse(JSON.stringify(definition))),
        () => state.definitions.unshift(definition),
      )
      return { definition: structuredClone(definition) }
    }
    if (action.type === 'request') {
      if (!action.sessionId?.trim() || !action.requestId?.trim()) throw new Error('缺少会话或请求标识')
      const runId = digest([action.sessionId, action.requestId])
      if (unreadable.has(runId)) await reconcile(runId, '重新读取')
      const existing = state.runs.find((r) => r.id === runId)
      if (existing) {
        if (existing.definition.id !== action.id || existing.definition.version !== action.version)
          throw new Error('请求标识已绑定其他定义或版本')
        return { runId }
      }
      const definition = latest(action.id)
      if (!definition || definition.version !== action.version) throw new Error('请使用最新定义版本')
      const errors = validate(definition)
      if (errors.length) throw new Error(errors.join('\n'))
      const now = Date.now()
      await save({
        id: runId,
        definition,
        sessionId: action.sessionId,
        limits: state.limits,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
        events: [{ at: now, message: eventText('requested', 'zh'), kind: 'requested' }],
        progress: Object.fromEntries(
          definition.stages.map((s) => [s.id, { status: 'pending', attempts: [] }]),
        ),
      })
      return { runId }
    }
    if (action.type === 'confirm') {
      const run = copy(action.runId)
      if (run.status !== 'pending' || latest(run.definition.id)?.version !== run.definition.version)
        throw new Error('确认已过期，请重新请求执行')
      run.status = 'queued'
      record(run, 'confirmed')
      await save(run)
      await pump()
      return { runId: run.id }
    }
    if (action.type === 'resume') {
      const run = copy(action.runId)
      if (run.status !== 'paused') throw new Error('当前运行不可恢复')
      try {
        await recover(run)
        refresh(run)
      } catch (error) {
        pause(run, String(error))
        publish(run)
        return { runId: run.id }
      }
      await save(run)
      await pump()
      return { runId: run.id }
    }
    if (action.type === 'cancel') {
      const run = copy(action.runId)
      if (run.status === 'completed' || run.status === 'cancelled') throw new Error('运行已结束')
      for (const progress of Object.values(run.progress)) {
        if (progress.status === 'running') {
          const attempt = progress.attempts.at(-1)!
          attempt.status = 'cancelled'
          attempt.endedAt = Date.now()
        }
        if (progress.status !== 'completed') progress.status = 'cancelled'
      }
      run.status = 'cancelled'
      record(run, 'cancelled')
      await save(run)
      await pump()
      return { runId: run.id }
    }
    if (action.type === 'approve' || action.type === 'reject') {
      const run = copy(action.runId)
      const progress = run.progress[action.stage]
      const attempt = progress?.attempts?.at(-1)
      if (
        !attempt ||
        attempt.number !== action.attempt ||
        !attempt.digest ||
        attempt.digest !== action.digest ||
        digest(attempt.output) !== attempt.digest
      )
        throw new Error('产物版本或摘要不匹配')
      const approved = action.type === 'approve'
      const decision = approved ? 'approved' : 'rejected'
      if (attempt.decision === decision && (approved || attempt.feedback === action.feedback?.trim()))
        return { runId: run.id }
      if (run.needsRecovery || run.status === 'paused' || progress.status !== 'review' || attempt.decision)
        throw new Error('当前产物不可审核')
      if (!approved) {
        if (progress.attempts.filter((a) => a.decision === 'rejected').length >= run.limits.revisions)
          throw new Error('已达到修改轮次上限，可通过当前版本或终止运行')
        if (!action.feedback?.trim()) throw new Error('请填写修改意见')
        attempt.feedback = action.feedback.trim()
      }
      attempt.decision = decision
      attempt.decidedAt = Date.now()
      progress.status = approved ? 'completed' : 'pending'
      if (approved) attempt.status = 'completed'
      record(run, approved ? 'approved' : 'rejected', action.stage)
      refresh(run)
      await save(run)
      await pump()
      return { runId: run.id }
    }
    if (action.type === 'retry') {
      const run = copy(action.runId)
      const progress = run.progress[action.stage]
      if (
        run.status === 'paused' ||
        !['failed', 'uncertain'].includes(progress?.status) ||
        progress.attempts.at(-1)?.number !== action.attempt
      )
        throw new Error('该阶段尝试已过期或不可重试')
      if (run.needsRecovery) {
        if (progress.status !== 'uncertain') throw Error('请先核查结果不明的阶段')
        await recover(run)
      }
      if (progress.status === 'uncertain') {
        delete run.reason
        record(run, 'verified', action.stage)
      }
      progress.status = 'pending'
      record(run, 'retry', action.stage)
      refresh(run)
      await save(run)
      await pump()
      return { runId: run.id }
    }
    throw new Error('不能执行此操作')
  }

  return {
    read: () =>
      serial(async () => {
        if (metadataUnknown) await reloadMetadata()
        return structuredClone(state)
      }),
    send(action) {
      const input = structuredClone(action)
      return serial(() => send(input))
    },
    async close() {
      closed = true
      await tail
      for (const id of jobs.keys()) release(copy(id))
    },
  }
}
