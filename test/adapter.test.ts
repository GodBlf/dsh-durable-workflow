import { expect, test } from 'vitest'
import { channel, type Snapshot, type Draft } from '../src/model'
import { apply } from '../src/host'

type Reply = { ok: true; value: unknown } | { ok: false; error: { message: string } }
type Handler = (
  method: string,
  payload: unknown,
  signal: AbortSignal,
  peer: { principal: { kind: string } },
) => Promise<Reply>

function connection() {
  const channels = new Map<string, Handler>()
  return {
    rpc: {
      handle: (name: string, handler: Handler) => {
        channels.set(name, handler)
      },
      call(method: string, payload: unknown, kind = 'owner') {
        return channels.get(channel)!(method, payload, new AbortController().signal, { principal: { kind } })
      },
    },
  }
}

test('only the owner may read or change workflows over the Web connection', async () => {
  const { rpc, close } = await host()
  for (const method of ['read', 'send']) {
    const result = await rpc.call(method, { type: 'confirm', runId: 'run' }, 'guest')
    expect(result).toMatchObject({ ok: false, error: { code: 'durable-workflow/forbidden' } })
  }
  await close()
})

const draft: Draft = {
  name: 'Research',
  inputs: { topic: 'durability' },
  stages: [
    { id: 'source', name: 'Source', dependsOn: [], approval: true, script: 'return args.inputs.topic' },
  ],
}

function storageDomain() {
  const tables = new Map<string, Map<string, string>>()
  let global: unknown
  let opened = false
  return {
    async open(spec: {
      global: { initial: unknown; schema: { parse(value: unknown): unknown } }
      tables: Record<string, { valueSchema: { parse(value: unknown): unknown } }>
    }) {
      if (opened) throw new Error('Domain already open')
      opened = true
      return {
        global: {
          get: () => spec.global.schema.parse(global ?? spec.global.initial),
          async set(value: unknown) {
            global = structuredClone(value)
          },
        },
        table(name: string) {
          const data = tables.get(name) ?? new Map<string, string>()
          tables.set(name, data)
          return {
            async put(key: string, value: unknown) {
              data.set(key, JSON.stringify(value))
            },
            *entries() {
              for (const [key, value] of data)
                yield [key, spec.tables[name].valueSchema.parse(JSON.parse(value))]
            },
          }
        },
        async close() {
          opened = false
        },
      }
    },
  }
}

interface Result {
  stopReason: string
  value: unknown
  agentsStarted: number
  error?: string
}
interface Job {
  done: Promise<unknown>
  cancel(reason: string): void
}
function services(reply?: (n: number, signal: AbortSignal) => Promise<Result>) {
  const starts: unknown[] = []
  const jobs: (Job & { owner: string })[] = []
  const disposed: string[] = []
  const agent = { id: 'original', session: { id: 'original' } }
  const listeners = new Map<string, (run: { id: string }, msg: string) => void>()
  const engine = {
    start(input: { signal: AbortSignal }) {
      starts.push(input)
      const id = 'engine-' + starts.length
      return {
        id,
        cancel() {},
        result:
          reply?.(starts.length, input.signal) ??
          Promise.resolve().then(() => {
            listeners.get('workflow/log')!({ id }, 'stage log')
            return { stopReason: 'completed', value: 'Research complete', agentsStarted: 0 }
          }),
        async dispose() {
          disposed.push(id)
        },
      }
    },
  }
  const registry = {
    sandboxPolicy: { resolve: () => ({ mode: 'read-only' }) },
    sessionController: {
      async resolveAgent(id: string) {
        return id === agent.id ? { agent } : { error: new Error('missing agent') }
      },
    },
    agentPresets: {
      serviceFor(parent: unknown, key: string) {
        if (parent === agent && key === 'workflowEngine') return engine
      },
    },
    jobs: {
      start(spec: { owner: string; run(): Job }) {
        jobs.push({ owner: spec.owner, ...spec.run() })
        return 'job-' + jobs.length
      },
    },
  }
  return {
    starts,
    jobs,
    disposed,
    agent,
    engine,
    registry,
    context: {
      get(key: keyof typeof registry) {
        return registry[key]
      },
      on(key: string, fn: (run: { id: string }, msg: string) => void) {
        listeners.set(key, fn)
      },
    },
  }
}

async function host(storage = storageDomain(), dsh = services()) {
  const conn = connection()
  const cleanup: (() => Promise<void>)[] = []
  const tools = new Map<string, { execute(args: unknown, exec: unknown): Promise<unknown> }>()
  const context = {
    storageDomain: storage,
    tools: {
      register(tool: { name: string; execute(args: unknown, exec: unknown): Promise<unknown> }) {
        tools.set(tool.name, tool)
      },
    },
    inject(_keys: string[], fn: (scope: unknown) => void) {
      fn({ connection: conn })
    },
    effect(setup: () => () => Promise<void>) {
      cleanup.push(setup())
    },
    ...dsh.context,
  }
  await apply(context as unknown as Parameters<typeof apply>[0])
  return {
    rpc: conn.rpc,
    async close() {
      for (const fn of cleanup.reverse()) await fn()
    },
    async web(method: string, data?: unknown) {
      const result = await conn.rpc.call(method, data)
      if (!result.ok) throw new Error(result.error.message)
      return result.value
    },
    async read() {
      return (await this.web('read')) as Snapshot
    },
    async tool(args: unknown, session = 'original') {
      const value = await tools.get('durable_workflow')!.execute(args, {
        agent: { id: session, session: { id: session } },
        signal: new AbortController().signal,
        callId: 'call-id',
      })
      return value as Record<string, unknown>
    },
  }
}

test('a model draft and a Web revision share a version history across reloads', async () => {
  const storage = storageDomain()
  const first = await host(storage)
  const saved = await first.tool({ action: 'save', draft })
  expect(saved).toMatchObject({ id: expect.any(String), version: 1 })
  expect(saved).not.toHaveProperty('stages')
  await first.web('send', { type: 'save', id: saved.id, draft: { ...draft, name: 'Revised' } })
  await first.close()
  const second = await host(storage)
  expect((await second.read()).definitions).toMatchObject([
    { id: saved.id, version: 2, name: 'Revised' },
    { id: saved.id, version: 1, ...draft },
  ])
  await second.close()
})

test('model requests stay pending in their original session until Web confirmation', async () => {
  const storage = storageDomain()
  const first = await host(storage)
  const saved = await first.tool({ action: 'save', draft })
  const request = { action: 'request', id: saved.id, version: 1, requestId: 'first' }
  const { runId } = await first.tool(request)
  expect((await first.tool(request)).runId).toBe(runId)
  await first.close()
  const second = await host(storage)
  for (const action of ['confirm', 'approve', 'reject', 'retry']) {
    await expect(second.tool({ action, runId })).rejects.toThrow()
  }
  await expect(second.tool({ action: 'cancel', runId }, 'other')).rejects.toThrow()
  const status = await second.tool({ action: 'status', runId })
  expect(status).toMatchObject({ runId, status: 'pending', next: 'confirm' })
  expect((await second.read()).runs).toMatchObject([{ id: runId, sessionId: 'original', status: 'pending' }])
  await second.close()
})

test('Web confirmation runs a stage on its original preset and reports the saved result through both interfaces', async () => {
  const dsh = services()
  const first = await host(storageDomain(), dsh)
  const saved = await first.tool({
    action: 'save',
    draft: { ...draft, stages: [{ ...draft.stages[0], approval: false }] },
  })
  const { runId } = await first.tool({ action: 'request', id: saved.id, version: 1 })
  expect(dsh.starts).toHaveLength(0)
  await first.web('send', { type: 'confirm', runId })
  const [job] = dsh.jobs
  expect(job.owner).toBe('original')
  await expect(job.done).resolves.toMatchObject({ status: 'completed' })
  expect(dsh.starts).toMatchObject([
    {
      script: draft.stages[0].script,
      parent: dsh.agent,
      maxTotalAgents: 10,
      args: { inputs: draft.inputs },
    },
  ])
  expect(dsh.disposed).toEqual(['engine-1'])
  const [run] = (await first.read()).runs
  expect(run.progress.source.attempts[0]).toMatchObject({
    output: 'Research complete',
    engineId: 'engine-1',
    logs: ['stage log'],
  })
  const status = await first.tool({ action: 'status', runId })
  expect(status).toMatchObject({
    jobId: 'job-1',
    status: 'completed',
    stages: [{ id: 'source', digest: expect.any(String) }],
  })
  expect(JSON.stringify(status)).not.toContain('Research complete')
  await first.close()
})

test('only the owner can resume after a reload and approve the same saved artifact', async () => {
  const storage = storageDomain()
  const dsh = services()
  const first = await host(storage, dsh)
  const saved = await first.tool({ action: 'save', draft })
  const { runId } = (await first.web('send', {
    type: 'request',
    ...saved,
    sessionId: 'original',
    requestId: 'review',
  })) as { runId: string }
  await first.web('send', { type: 'confirm', runId })
  await dsh.jobs[0].done
  const [run] = (await first.read()).runs
  expect(run.status).toBe('review')
  const approval = {
    type: 'approve',
    runId,
    stage: 'source',
    attempt: 1,
    digest: run.progress.source.attempts[0].digest,
  }
  await first.close()
  const second = await host(storage, dsh)
  expect(await second.tool({ action: 'resume', runId })).toMatchObject({ status: 'paused', next: 'resume' })
  await expect(second.web('send', approval)).rejects.toThrow()
  await second.web('send', { type: 'resume', runId })
  await expect(second.tool({ action: 'approve', ...approval })).rejects.toThrow()
  expect(await second.tool({ action: 'status', runId })).toMatchObject({ status: 'review' })
  await second.web('send', approval)
  expect(await second.tool({ action: 'status', runId })).toMatchObject({ status: 'completed' })
  expect(dsh.starts).toHaveLength(1)
  await second.close()
})

test('a restricted original session pauses without dispatch and only its model can cancel the run', async () => {
  const dsh = services()
  Object.assign(dsh.registry.agentPresets, {
    serviceFor(_parent: unknown, key: string) {
      if (key === 'planMode') return { get: () => ({ active: true }) }
      if (key === 'workflowEngine') return dsh.engine
    },
  })
  const session = await host(storageDomain(), dsh)
  const saved = await session.tool({ action: 'save', draft })
  const { runId } = await session.tool({ action: 'request', ...saved })
  await session.web('send', { type: 'confirm', runId })
  expect(await session.tool({ action: 'status', runId })).toMatchObject({
    status: 'paused',
    reason: expect.stringMatching(/计划/),
  })
  await expect(session.tool({ action: 'cancel', runId }, 'other')).rejects.toThrow()
  expect(await session.tool({ action: 'cancel', runId })).toMatchObject({ status: 'cancelled' })
  expect(dsh.starts).toHaveLength(0)
  await session.close()
})

test('the saved call ceiling also applies when the owner retries a failed stage', async () => {
  const storage = storageDomain()
  const configure = await host(storage)
  await configure.web('send', { type: 'configure', limits: { ...(await configure.read()).limits, calls: 4 } })
  await configure.close()
  const dsh = services(async (n) =>
    n === 1
      ? { stopReason: 'error', agentsStarted: 1, error: 'invalid report', value: null }
      : { stopReason: 'completed', agentsStarted: 1, value: 'Corrected' },
  )
  const session = await host(storage, dsh)
  const saved = await session.tool({ action: 'save', draft })
  const { runId } = await session.tool({ action: 'request', ...saved })
  await session.web('send', { type: 'confirm', runId })
  await expect(dsh.jobs[0].done).resolves.toMatchObject({ status: 'failed' })
  await session.web('send', { type: 'retry', stage: 'source', attempt: 1, runId })
  await dsh.jobs[1].done
  expect(dsh.disposed).toEqual(['engine-1', 'engine-2'])
  expect(dsh.starts).toMatchObject([{ maxTotalAgents: 4 }, { maxTotalAgents: 4 }])
  await session.web('send', { type: 'cancel', runId })
  expect((await session.read()).runs[0].status).toBe('cancelled')
  await session.close()
})

test.each([
  ['user requested', 'cancelled'],
  ['owner disposed', 'uncertain'],
  ['jobs service disposed', 'uncertain'],
])('a dsh job stop (%s) releases the stage and leaves the correct recovery state', async (reason, status) => {
  const dsh = services(async (_, signal) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    return { stopReason: 'cancelled', agentsStarted: 1, value: null }
  })
  const session = await host(storageDomain(), dsh)
  const saved = await session.tool({ action: 'save', draft })
  const { runId } = await session.tool({ action: 'request', ...saved })
  await session.web('send', { type: 'confirm', runId })
  await expect.poll(() => dsh.starts.length).toBe(1)
  dsh.jobs[0].cancel(reason)
  await dsh.jobs[0].done
  expect((await session.read()).runs[0].status).toBe(status)
  expect(dsh.disposed).toEqual(['engine-1'])
  await session.close()
})

test('unloading waits for the engine to finish cancelling its active stage', async () => {
  const dsh = services(async (_, signal) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    await new Promise<void>((resolve) => setImmediate(resolve))
    return { stopReason: 'cancelled', agentsStarted: 1, value: null }
  })
  const session = await host(storageDomain(), dsh)
  const saved = await session.tool({ action: 'save', draft })
  const { runId } = await session.tool({ action: 'request', ...saved })
  await session.web('send', { type: 'confirm', runId })
  await expect.poll(() => dsh.starts.length).toBe(1)
  await session.close()
  expect(dsh.disposed).toEqual(['engine-1'])
})

test('losing the result of a started child requires reconciliation even with automatic retries enabled', async () => {
  const dsh = services(async () => ({
    stopReason: 'error',
    errorCode: 'AGENT_RESULT',
    error: 'child result unavailable',
    value: null,
    agentsStarted: 1,
  }))
  const session = await host(storageDomain(), dsh)
  await session.web('send', { type: 'configure', limits: { ...(await session.read()).limits, retries: 1 } })
  const { definition } = (await session.web('send', {
    type: 'save',
    draft: { ...draft, stages: [{ ...draft.stages[0], safeRetry: true }] },
  })) as { definition: { id: string } }
  const { runId } = await session.tool({ action: 'request', id: definition.id, version: 1 })
  await session.web('send', { type: 'confirm', runId })
  await dsh.jobs[0].done
  expect(await session.tool({ action: 'status', runId })).toMatchObject({
    status: 'uncertain',
    next: 'reconcile',
  })
  expect(dsh.starts).toHaveLength(1)
  await session.close()
})

test('a lower PTC ceiling reported before publication is respected and saved with the actual attempt', async () => {
  const dsh = services()
  const start = dsh.engine.start
  dsh.engine.start = (input) => {
    if ((input as typeof input & { maxTotalAgents: number }).maxTotalAgents > 3)
      throw Object.assign(Error('workflow maxTotalAgents 10 exceeds the engine ceiling 3'), {
        code: 'INVALID_ARGUMENT',
      })
    return start(input)
  }
  const app = await host(storageDomain(), dsh)
  const saved = await app.tool({ action: 'save', draft })
  const { runId } = await app.tool({ action: 'request', ...saved })
  await app.web('send', { type: 'confirm', runId })
  await dsh.jobs[0].done
  expect(dsh.starts).toMatchObject([{ maxTotalAgents: 3 }])
  const [run] = (await app.read()).runs
  expect(run.status).toBe('review')
  expect(run.progress.source.attempts).toMatchObject([{ callLimit: 3 }])
  await app.close()
})
