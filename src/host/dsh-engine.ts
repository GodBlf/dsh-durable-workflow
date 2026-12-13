import type { Ports, Outcome } from './ports'

interface Parent {
  id: string
  session: { id: string }
}
interface Handle {
  id: string
  result: Promise<{
    stopReason: 'completed' | 'cancelled' | 'error'
    value: unknown
    error?: string
    errorCode?: string
  }>
  cancel(reason: string): void
  dispose(): Promise<void>
}
interface Engine {
  start(input: {
    parent: Parent
    script: string
    meta: { name: string; description: string }
    args: unknown
    maxTotalAgents: number
    signal: AbortSignal
  }): Handle
}
interface Services {
  sandboxPolicy: { resolve(request: { session: Parent['session'] }): unknown }
  agentPresets: {
    serviceFor(agent: Parent, key: 'workflowEngine'): Engine | undefined
    serviceFor(
      agent: Parent,
      key: 'planMode',
    ): { get(agent: Parent): { active: boolean; pending?: boolean } } | undefined
  }
  sessionController: { resolveAgent(id: string): Promise<{ agent: Parent } | { error: { message: string } }> }
  jobs: {
    start(spec: {
      kind: string
      label: string
      owner: string
      run(): { done: Promise<{ status: string; detail: string }>; cancel(reason?: string): void }
    }): string
  }
}
export interface Host {
  get<K extends keyof Services>(service: K): Services[K] | undefined
  on(event: string, listener: (info: { id: string }, message: string) => void): void
}

type ExecutionServices = Pick<Ports, 'check' | 'beginJob' | 'execute'> & { drain(): Promise<void> }

export function execution(ctx: Host): ExecutionServices {
  const logs = new Map<string, (line: string) => void>()
  ctx.on('workflow/log', ({ id }, line) => logs.get(id)?.(line))
  ctx.on('workflow/phase', ({ id }, title) => logs.get(id)?.(title))

  async function resolve(sessionId: string) {
    const result = await ctx.get('sessionController')?.resolveAgent(sessionId)
    if (!result || 'error' in result) {
      throw new Error('原会话不可用，请重新打开原会话 · ' + (result?.error.message ?? sessionId))
    }
    const parent = result.agent
    if (parent.id !== sessionId || parent.session.id !== sessionId) throw new Error('原会话标识不匹配')
    const presets = ctx.get('agentPresets')
    const engine = presets?.serviceFor(parent, 'workflowEngine')
    if (!engine) throw new Error('原会话预设缺少工作流引擎，请检查 workflowEngine')
    const plan = presets?.serviceFor(parent, 'planMode')?.get(parent)
    if (plan?.active || plan?.pending) throw new Error('请先在原会话退出计划模式')
    // Preflight the current scope. The engine resolves and enforces this policy again at start.
    const policy = ctx.get('sandboxPolicy')
    if (!policy) throw new Error('原会话缺少沙箱权限策略')
    policy.resolve({ session: parent.session })
    return { parent, engine }
  }

  const dispatch: Ports['execute'] = async ({ sessionId, stage, args, limits, signal, started, log }) => {
    const { parent, engine } = await resolve(sessionId)
    signal.throwIfAborted()
    let handle: Handle
    let callLimit = limits.calls
    const start = () =>
      engine.start({
        parent,
        script: stage.script,
        meta: { name: stage.id, description: stage.name },
        args,
        maxTotalAgents: callLimit,
        signal,
      })
    try {
      handle = start()
    } catch (error) {
      // PTC exposes its deployment ceiling only through this synchronous
      // validation failure. No run was published. Never resubmit a live handle.
      const match =
        error instanceof Error && 'code' in error && error.code === 'INVALID_ARGUMENT'
          ? /^workflow maxTotalAgents (\d+) exceeds the engine ceiling (\d+)$/.exec(error.message)
          : null
      const ceiling = Number(match?.[2])
      if (
        !match ||
        Number(match[1]) !== callLimit ||
        !Number.isSafeInteger(ceiling) ||
        ceiling < 1 ||
        ceiling >= callLimit
      )
        return { status: 'failed', error: String(error) }
      callLimit = ceiling
      signal.throwIfAborted()
      try {
        handle = start()
      } catch (error) {
        return { status: 'failed', error: String(error) }
      }
    }
    try {
      logs.set(handle.id, log)
      started(handle.id, callLimit)
      const result = await handle.result
      if (result.stopReason === 'completed' && result.value != null)
        return { status: 'completed', output: result.value }
      // An AGENT_RESULT failure occurs after a child was started. Its effects may already be visible.
      const uncertain = result.stopReason === 'cancelled' || result.errorCode === 'AGENT_RESULT'
      return {
        status: uncertain ? 'uncertain' : 'failed',
        error: result.error ?? '阶段没有返回有效成果，请检查子智能体结果',
      }
    } finally {
      logs.delete(handle.id)
      await handle.dispose()
    }
  }

  const active = new Set<Promise<Outcome>>()
  return {
    async check(sessionId) {
      await resolve(sessionId)
    },
    async beginJob(run, done, cancel) {
      const jobs = ctx.get('jobs')
      if (!jobs) throw new Error('dsh 后台任务不可用，请启用 jobs')
      return jobs.start({
        kind: 'workflow',
        owner: run.sessionId,
        label: run.definition.name,
        run: () => ({
          // dsh-jobs-local uses these two reasons during teardown; a job_kill is an explicit cancellation.
          cancel: (reason) => cancel(reason === 'owner disposed' || reason === 'jobs service disposed'),
          done: done.then(({ id, status, reason }) => ({
            status:
              status === 'cancelled'
                ? 'killed'
                : ['completed', 'review'].includes(status)
                  ? 'completed'
                  : 'failed',
            detail: [id, status, reason].filter(Boolean).join(' · '),
          })),
        }),
      })
    },
    execute(request) {
      const task = dispatch(request)
      active.add(task)
      return task.finally(() => active.delete(task))
    },
    async drain() {
      await Promise.allSettled(active)
    },
  }
}
