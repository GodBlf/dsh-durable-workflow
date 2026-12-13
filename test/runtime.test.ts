import { expect, test, vi } from 'vitest'
import { defaults, type Draft, type Gateway, type Run, type Snapshot, type Stage } from '../src/model'
import type { Ports } from '../src/host/ports'
import { createRuntime } from '../src/host/runtime'

function host(): Ports {
  const disk: Snapshot = { definitions: [], runs: [], limits: defaults }
  return {
    async load() {
      return structuredClone(disk)
    },
    async saveDefinition(value) {
      disk.definitions.push(structuredClone(value))
    },
    async saveLimits(value) {
      disk.limits = structuredClone(value)
    },
    async saveRun(value) {
      disk.runs = [...disk.runs.filter((run) => run.id !== value.id), structuredClone(value)]
    },
    async check() {},
    async beginJob(run) {
      return 'job-' + run.id
    },
    async execute({ stage }) {
      return { status: 'completed', output: stage.name }
    },
  }
}

const stage = (id: string, ...dependsOn: string[]): Stage => ({
  id,
  name: id,
  dependsOn,
  script: 'return "ok"',
})
const draft: Draft = { name: 'Research', inputs: { topic: 'AI' }, stages: [stage('collect')] }
async function request(gateway: Gateway, data = draft) {
  const { definition } = await gateway.send({ type: 'save', draft: data })
  const action = {
    type: 'request',
    id: definition!.id,
    version: definition!.version,
    sessionId: 'original',
    requestId: crypto.randomUUID(),
  } as const
  const { runId } = await gateway.send(action)
  return { action, runId: runId! }
}
async function get(gateway: Gateway, id: string): Promise<Run> {
  return (await gateway.read()).runs.find((run) => run.id === id)!
}

test('a request pins a version and inputs, survives restart and deduplicates before confirmation', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const { action, runId } = await request(gateway)
  await Promise.all([gateway.send(action), gateway.send(action)])
  await gateway.send({ type: 'save', id: action.id, draft: { ...draft, inputs: { topic: 'other' } } })
  await gateway.close()
  const next = createRuntime(disk)
  expect(await next.send(action)).toEqual({ runId })
  expect((await next.read()).runs).toHaveLength(1)
  expect(await get(next, runId)).toMatchObject({
    status: 'pending',
    definition: { version: 1, inputs: { topic: 'AI' } },
    progress: { collect: { attempts: [] } },
  })
  expect((await next.read()).definitions.map((item) => item.version).sort()).toEqual([1, 2])
  await expect(next.send({ type: 'confirm', runId })).rejects.toThrow()
  await next.close()
})

test('invalid drafts can be saved but cannot be requested', async () => {
  const gateway = createRuntime(host())
  await expect(request(gateway, { ...draft, stages: [stage('x'), stage('x')] })).rejects.toThrow()
  expect((await gateway.read()).definitions).toHaveLength(1)
  expect((await gateway.read()).runs).toHaveLength(0)
  await gateway.close()
})

async function wait(gateway: Gateway, id: string, status: Run['status']) {
  await vi.waitFor(async () => expect((await get(gateway, id)).status).toBe(status), { interval: 5 })
  return get(gateway, id)
}

const graph = {
  ...draft,
  stages: [stage('report', 'a', 'b', 'c'), stage('a'), stage('b'), stage('c')],
}

test('confirmation dispatches independent branches concurrently and saves their direct results before aggregation', async () => {
  const disk = host()
  let release!: () => void
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  disk.execute = async ({ stage, args, started, log }) => {
    started('engine-' + stage.id)
    log('called ' + stage.id)
    await barrier
    return { status: 'completed', output: stage.id === 'report' ? args : stage.id + '!' }
  }
  const gateway = createRuntime(disk)
  const { runId, action } = await request(gateway, graph)
  await gateway.send({ type: 'confirm', runId })
  await vi.waitFor(
    async () => {
      const { progress } = await get(gateway, runId)
      for (const id of ['a', 'b', 'c']) expect(progress[id].attempts[0]?.engineId).toBe('engine-' + id)
      expect(progress.report.attempts).toHaveLength(0)
    },
    { interval: 5 },
  )
  release()
  await wait(gateway, runId, 'completed')
  await gateway.close()
  const next = createRuntime(disk)
  const { progress } = await get(next, runId)
  expect(progress.report.attempts).toMatchObject([
    {
      status: 'completed',
      logs: ['called report'],
      output: {
        topic: 'AI',
        inputs: { topic: 'AI' },
        upstream: { a: 'a!', b: 'b!', c: 'c!' },
      },
    },
  ])
  const again = await next.send({ ...action, requestId: 'another' })
  expect(again.runId).not.toBe(runId)
  await next.close()
})

async function start(gateway: Gateway, data = draft) {
  const { runId } = await request(gateway, data)
  await gateway.send({ type: 'confirm', runId })
  return runId
}

test('null results fail without blocking siblings, and retry preserves all successful branches', async () => {
  const disk = host()
  disk.execute = async ({ stage, attempt, args }) => ({
    status: 'completed',
    output: stage.id === 'a' && attempt === 1 ? null : stage.id === 'report' ? args.upstream : stage.id,
  })
  const gateway = createRuntime(disk)
  const runId = await start(gateway, graph)
  const failed = await wait(gateway, runId, 'failed')
  expect(failed.progress.b.status).toBe('completed')
  expect(failed.progress.report.attempts).toHaveLength(0)
  const retry = { type: 'retry', runId, stage: 'a', attempt: 1 } as const
  await gateway.send(retry)
  await expect(gateway.send(retry)).rejects.toThrow()
  const { progress } = await wait(gateway, runId, 'completed')
  expect(progress.a.attempts.map((a) => a.status)).toEqual(['failed', 'completed'])
  expect(progress.b.attempts).toHaveLength(1)
  expect(progress.c.attempts).toHaveLength(1)
  expect(progress.report.attempts[0].output).toEqual({ a: 'a', b: 'b', c: 'c' })
  await gateway.close()
})

test('cancelling a background job aborts active work and stays terminal despite late results and restart', async () => {
  const disk = host()
  let signal!: AbortSignal
  let stop!: () => void
  let done!: Promise<Run>
  let finish!: () => void
  disk.beginJob = async (_, settled, cancel) => {
    done = settled
    stop = cancel
    return 'job-1'
  }
  disk.execute = async (request) => {
    signal = request.signal
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return { status: 'completed', output: 'late' }
  }
  const gateway = createRuntime(disk)
  const runId = await start(gateway, { ...draft, stages: [stage('a'), stage('b', 'a')] })
  expect((await get(gateway, runId)).jobId).toBe('job-1')
  stop()
  expect((await done).status).toBe('cancelled')
  expect(signal.aborted).toBe(true)
  finish()
  await gateway.close()
  const next = createRuntime(disk)
  await expect(next.send({ type: 'resume', runId })).rejects.toThrow()
  const cancelled = await get(next, runId)
  expect(cancelled.status).toBe('cancelled')
  expect(cancelled.progress.a.attempts[0].status).toBe('cancelled')
  expect(cancelled.progress.b.attempts).toHaveLength(0)
  await next.close()
})

const reviewed = {
  ...draft,
  stages: [stage('seed'), { ...stage('article', 'seed'), approval: true }, stage('report', 'article')],
}
function decision(run: Run) {
  const attempt = run.progress.article.attempts.at(-1)!
  return { runId: run.id, stage: 'article', attempt: attempt.number, digest: attempt.digest! }
}

test('review binds the exact artifact, rejects stale decisions and advances once on concurrent approval', async () => {
  const disk = host()
  disk.execute = async ({ stage, args }) => ({
    status: 'completed',
    output: stage.id === 'article' ? { feedback: args.feedback, previous: args.previous } : args.upstream,
  })
  const gateway = createRuntime(disk)
  const runId = await start(gateway, reviewed)
  const v1 = decision(await wait(gateway, runId, 'review'))
  expect(v1.digest).toMatch(/^[a-f0-9]{64}$/)
  await expect(gateway.send({ type: 'approve', ...v1, digest: 'stale' })).rejects.toThrow()
  await expect(gateway.send({ type: 'reject', ...v1 })).rejects.toThrow()
  await gateway.send({ type: 'reject', ...v1, feedback: 'include sources' })
  const revision = await wait(gateway, runId, 'review')
  const v2 = decision(revision)
  expect(v2.digest).not.toBe(v1.digest)
  expect(revision.progress.article.attempts[0]).toMatchObject({
    decision: 'rejected',
    feedback: 'include sources',
    output: { feedback: null, previous: null },
  })
  expect(revision.progress.report.attempts).toHaveLength(0)
  await expect(gateway.send({ type: 'approve', ...v1 })).rejects.toThrow()
  await Promise.all([1, 2].map(() => gateway.send({ type: 'approve', ...v2 })))
  const run = await wait(gateway, runId, 'completed')
  await expect(gateway.send({ type: 'reject', ...v2, feedback: 'other' })).rejects.toThrow()
  expect(run.progress.report.attempts).toMatchObject([
    {
      output: { article: { feedback: 'include sources', previous: { feedback: null, previous: null } } },
    },
  ])
  expect(run.progress.seed.attempts).toHaveLength(1)
  await gateway.close()
})

test('restart retains review, blocks when the original session is unavailable and resumes with its saved checkpoint', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const runId = await start(gateway, reviewed)
  const v1 = decision(await wait(gateway, runId, 'review'))
  await gateway.close()
  disk.check = async (session) => {
    throw new Error('offline: ' + session)
  }
  const next = createRuntime(disk)
  const paused = await get(next, runId)
  expect(paused.status).toBe('paused')
  expect(paused.progress.article.status).toBe('review')
  expect(decision(paused)).toEqual(v1)
  await expect(next.send({ type: 'approve', ...v1 })).rejects.toThrow()
  await next.send({ type: 'resume', runId })
  expect(await get(next, runId)).toMatchObject({
    status: 'paused',
    reason: expect.stringContaining('offline: original'),
  })
  disk.check = async () => {}
  await next.send({ type: 'resume', runId })
  expect((await get(next, runId)).status).toBe('review')
  await next.send({ type: 'approve', ...v1 })
  const run = await wait(next, runId, 'completed')
  expect(run.progress.seed.reused).toBe(true)
  expect(run.progress.seed.attempts).toHaveLength(1)
  expect(run.progress.article.attempts).toHaveLength(1)
  await next.close()
})

test('a dispatched attempt without a checkpoint never replays automatically, even when safeRetry was declared', async () => {
  const disk = host()
  disk.execute = async ({ started }) => {
    started('engine-1')
    return new Promise(() => {})
  }
  const gateway = createRuntime(disk)
  const runId = await start(gateway, { ...draft, stages: [{ ...stage('collect'), safeRetry: true }] })
  await vi.waitFor(async () =>
    expect((await get(gateway, runId)).progress.collect.attempts[0].engineId).toBe('engine-1'),
  )
  await gateway.close()
  disk.execute = host().execute
  const next = createRuntime(disk)
  const interrupted = await get(next, runId)
  expect(interrupted.status).toBe('uncertain')
  expect(interrupted.progress.collect.attempts).toMatchObject([
    {
      engineId: 'engine-1',
      status: 'uncertain',
      error: expect.stringContaining('重复'),
    },
  ])
  await expect(next.send({ type: 'resume', runId })).rejects.toThrow()
  await next.send({ type: 'retry', runId, stage: 'collect', attempt: 1 })
  expect((await wait(next, runId, 'completed')).progress.collect.attempts).toHaveLength(2)
  await next.close()
})

test.each([true, false])(
  'checkpoint write interruption re-reads storage before continuing (committed=%s)',
  async (committed) => {
    const disk = host()
    const persist = disk.saveRun
    let interrupt = true
    disk.saveRun = async (run) => {
      if (interrupt && run.progress.seed.status === 'completed') {
        interrupt = false
        if (committed) await persist(run)
        throw new Error('checkpoint unavailable')
      }
      await persist(run)
    }
    const gateway = createRuntime(disk)
    const runId = await start(gateway, reviewed)
    const run = await wait(gateway, runId, committed ? 'review' : 'uncertain')
    expect(run.progress.seed.attempts).toHaveLength(1)
    expect(run.progress.article.attempts).toHaveLength(committed ? 1 : 0)
    if (!committed) expect(run.progress.seed.status).toBe('uncertain')
    await gateway.close()
  },
)

test('workflow slots and parallel limits queue work, then review frees capacity without changing snapshotted call limits', async () => {
  const disk = host()
  let release!: () => void
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  disk.execute = async ({ limits }) => {
    await barrier
    return { status: 'completed', output: limits.calls }
  }
  const gateway = createRuntime(disk)
  await expect(gateway.send({ type: 'configure', limits: { ...defaults, parallel: 0 } })).rejects.toThrow()
  await gateway.send({ type: 'configure', limits: { ...defaults, workflows: 1, parallel: 2, calls: 4 } })
  const one = await start(gateway, {
    ...graph,
    stages: [{ ...graph.stages[0], approval: true }, ...graph.stages.slice(1)],
  })
  const two = await start(gateway)
  expect((await get(gateway, two)).status).toBe('queued')
  expect(
    Object.values((await get(gateway, one)).progress).filter((p) => p.status === 'running'),
  ).toHaveLength(2)
  await gateway.send({ type: 'configure', limits: { ...defaults, workflows: 1 } })
  release()
  await wait(gateway, one, 'review')
  expect((await wait(gateway, two, 'completed')).progress.collect.attempts[0].output).toBe(4)
  await gateway.close()
})

test('only explicit safe failures auto-retry and retries do not consume revision rounds', async () => {
  const disk = host()
  disk.execute = async ({ stage, attempt, args }) => {
    if (stage.id === 'article' && (attempt === 1 || attempt === 3))
      return { status: 'failed', error: 'bad result' }
    return { status: 'completed', output: args.feedback ?? stage.id }
  }
  const gateway = createRuntime(disk)
  await gateway.send({ type: 'configure', limits: { ...defaults, retries: 1, revisions: 1 } })
  const runId = await start(gateway, {
    ...reviewed,
    stages: reviewed.stages.map((s) => ({ ...s, safeRetry: s.id === 'article' })),
  })
  const first = await wait(gateway, runId, 'review')
  expect(decision(first).attempt).toBe(2)
  await gateway.send({ type: 'reject', ...decision(first), feedback: 'revise this' })
  const second = await wait(gateway, runId, 'review')
  expect(second.progress.article.attempts[3].output).toBe('revise this')
  await expect(gateway.send({ type: 'reject', ...decision(second), feedback: 'again' })).rejects.toThrow()
  await gateway.send({ type: 'approve', ...decision(second) })
  await wait(gateway, runId, 'completed')
  const unsafe = await start(gateway, reviewed)
  expect((await wait(gateway, unsafe, 'failed')).progress.article.attempts).toHaveLength(1)
  await gateway.close()
})

test('timeout requests cancellation and holds for reconciliation, then ignores a late attempt after explicit retry', async () => {
  const disk = host()
  let finish!: () => void
  let first!: AbortSignal
  disk.execute = async ({ attempt, signal }) => {
    if (attempt === 1) {
      first = signal
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    return { status: 'completed', output: attempt }
  }
  const gateway = createRuntime(disk)
  await gateway.send({ type: 'configure', limits: { ...defaults, retries: 3, timeoutMinutes: 0.0005 } })
  const runId = await start(gateway, { ...draft, stages: [{ ...stage('collect'), safeRetry: true }] })
  const interrupted = await wait(gateway, runId, 'uncertain')
  expect(interrupted.progress.collect.attempts).toHaveLength(1)
  expect(interrupted.progress.collect.attempts[0].error).toContain('超时')
  expect(first.aborted).toBe(true)
  await gateway.send({ type: 'retry', runId, stage: 'collect', attempt: 1 })
  expect((await get(gateway, runId)).progress.collect.attempts).toHaveLength(1)
  finish()
  await wait(gateway, runId, 'completed')
  await new Promise((resolve) => setImmediate(resolve))
  expect((await get(gateway, runId)).progress.collect.attempts.map((a) => a.output)).toEqual([undefined, 2])
  await gateway.close()
})

test('restart between approval and downstream dispatch preserves the decision and checks the reused output', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const runId = await start(gateway, reviewed)
  const v1 = decision(await wait(gateway, runId, 'review'))
  const save = disk.saveRun
  disk.saveRun = async (run) => {
    if (run.progress.report.status === 'running') throw new Error('dispatch intent unavailable')
    await save(run)
  }
  await expect(gateway.send({ type: 'approve', ...v1 })).rejects.toThrow()
  await gateway.close()
  disk.saveRun = save
  const next = createRuntime(disk)
  const paused = await get(next, runId)
  expect(paused.progress.article.attempts[0].decision).toBe('approved')
  expect(paused.progress.report.attempts).toHaveLength(0)
  await next.send({ type: 'resume', runId })
  const resumed = await wait(next, runId, 'completed')
  expect(resumed.progress.article.reused).toBe(true)
  expect(resumed.progress.report.attempts).toHaveLength(1)
  await next.close()
})

test('a changed stored artifact is never reused by recovery', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const runId = await start(gateway, reviewed)
  await wait(gateway, runId, 'review')
  await gateway.close()
  const load = disk.load
  disk.load = async () => {
    const snapshot = await load()
    snapshot.runs[0].progress.seed.attempts[0].output = 'different'
    return snapshot
  }
  const next = createRuntime(disk)
  await next.send({ type: 'resume', runId })
  const run = await get(next, runId)
  expect(run.status).toBe('paused')
  expect(run.reason).toContain('seed')
  expect(run.progress.seed.reused).not.toBe(true)
  await next.close()
})

test('a checkpoint write failure releases the slot for an unrelated queued workflow', async () => {
  const disk = host()
  let release!: () => void
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  disk.execute = async () => {
    await barrier
    return { status: 'completed', output: true }
  }
  const gateway = createRuntime(disk)
  await gateway.send({ type: 'configure', limits: { ...defaults, workflows: 1 } })
  const first = await start(gateway)
  const second = await start(gateway)
  const save = disk.saveRun
  disk.saveRun = async (run) => {
    if (run.id === first) throw new Error('too large')
    await save(run)
  }
  release()
  await wait(gateway, first, 'uncertain')
  await wait(gateway, second, 'completed')
  await gateway.close()
})

test('losing the parent job interrupts active work without recording a user cancellation', async () => {
  const disk = host()
  let dispose!: (interrupted: boolean) => void
  disk.beginJob = async (_, done, stop) => {
    dispose = stop
    return 'job'
  }
  disk.execute = async () => new Promise(() => {})
  const gateway = createRuntime(disk)
  const runId = await start(gateway)
  dispose(true)
  const stopped = await get(gateway, runId)
  expect(stopped.status).toBe('uncertain')
  expect(stopped.progress.collect.status).toBe('uncertain')
  await gateway.close()
  const next = createRuntime(disk)
  expect((await get(next, runId)).status).toBe('uncertain')
  await next.close()
})

test('a storage codec may reorder object fields when confirming a successful write after a transport error', async () => {
  const disk = host()
  const save = disk.saveRun
  let interrupted = false
  disk.saveRun = async (run) => {
    const { status, ...rest } = run
    await save({ status, ...rest })
    if (!interrupted && run.progress.seed.status === 'completed') {
      interrupted = true
      throw new Error('connection closed')
    }
  }
  const gateway = createRuntime(disk)
  const runId = await start(gateway, reviewed)
  await wait(gateway, runId, 'review')
  await gateway.close()
})

test('shutdown during the session check leaves a confirmed, undispatched run for explicit recovery', async () => {
  const disk = host()
  let entered!: () => void
  const checking = new Promise<void>((resolve) => {
    entered = resolve
  })
  let release!: () => void
  disk.check = async () => {
    entered()
    await new Promise<void>((resolve) => {
      release = resolve
    })
  }
  const gateway = createRuntime(disk)
  const { runId } = await request(gateway)
  const confirm = gateway.send({ type: 'confirm', runId })
  await checking
  const closing = gateway.close()
  release()
  await Promise.all([confirm, closing])
  const next = createRuntime(disk)
  const paused = await get(next, runId)
  expect(paused.status).toBe('paused')
  expect(paused.progress.collect.attempts).toHaveLength(0)
  await next.close()
})

test('a verified retry after restart validates stored siblings, checks the original session and records reuse', async () => {
  const disk = host()
  const first = createRuntime(disk)
  disk.execute = async ({ stage }) =>
    stage.id === 'missing' ? new Promise(() => {}) : { status: 'completed', output: 'saved' }
  const runId = await start(first, { ...reviewed, stages: [...reviewed.stages, stage('missing', 'seed')] })
  await vi.waitFor(async () => expect((await get(first, runId)).progress.article.status).toBe('review'))
  await first.close()
  const load = disk.load
  disk.execute = host().execute
  disk.load = async () => {
    const snapshot = await load()
    snapshot.runs[0].progress.seed.attempts[0].output = 'changed'
    return snapshot
  }
  const damaged = createRuntime(disk)
  const retry = { type: 'retry', runId, stage: 'missing', attempt: 1 } as const
  await expect(damaged.send({ type: 'approve', ...decision(await get(damaged, runId)) })).rejects.toThrow()
  await expect(damaged.send(retry)).rejects.toThrow(/seed/)
  await damaged.close()
  disk.load = load
  const next = createRuntime(disk)
  disk.check = async () => {
    throw Error('offline')
  }
  await expect(next.send(retry)).rejects.toThrow(/offline/)
  disk.check = host().check
  await next.send(retry)
  const resumed = await wait(next, runId, 'review')
  expect(resumed.progress.seed.reused).toBe(true)
  expect(resumed.progress.missing.attempts).toHaveLength(2)
  await next.close()
})

test('lost acknowledgements reconcile definition versions and global limits before confirming a run', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const { action, runId } = await request(gateway)
  const put = disk.saveDefinition
  disk.saveDefinition = async (d) => {
    await put(d)
    throw Error('lost response')
  }
  const save = { type: 'save', draft, id: action.id } as const
  expect((await gateway.send(save)).definition?.version).toBe(2)
  await expect(gateway.send({ type: 'confirm', runId })).rejects.toThrow(/过期/)
  expect((await gateway.send(save)).definition?.version).toBe(3)
  const configure = disk.saveLimits
  disk.saveLimits = async (limits) => {
    await configure(limits)
    throw Error('lost response')
  }
  await gateway.send({ type: 'configure', limits: { ...defaults, workflows: 1 } })
  expect((await gateway.read()).limits.workflows).toBe(1)
  await gateway.close()
})

test('a definition with an unreadable write blocks stale confirmation until the next successful read', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const { action, runId } = await request(gateway)
  const put = disk.saveDefinition,
    load = disk.load
  disk.saveDefinition = async (d) => {
    await put(d)
    throw Error('lost response')
  }
  disk.load = async () => {
    throw Error('unreadable')
  }
  await expect(gateway.send({ type: 'save', draft, id: action.id })).rejects.toThrow()
  await expect(gateway.send({ type: 'confirm', runId })).rejects.toThrow()
  disk.load = load
  await expect(gateway.send({ type: 'confirm', runId })).rejects.toThrow(/过期/)
  expect((await gateway.read()).definitions).toHaveLength(2)
  await gateway.close()
})

test('a timeout keeps its capacity until the engine actually returns', async () => {
  const disk = host()
  const gateway = createRuntime(disk)
  const calls: string[] = []
  let finish!: () => void
  disk.execute = async ({ stage }) => {
    calls.push(stage.id)
    if (stage.id === 'first')
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    return { status: 'completed', output: true }
  }
  await gateway.send({
    type: 'configure',
    limits: { ...defaults, parallel: 1, workflows: 1, timeoutMinutes: 0.0005 },
  })
  const id = await start(gateway, { ...draft, stages: [stage('first'), stage('second')] })
  await vi.waitFor(async () => expect((await get(gateway, id)).progress.first.status).toBe('uncertain'))
  const another = await start(gateway)
  expect(calls).toEqual(['first'])
  finish()
  await wait(gateway, id, 'uncertain')
  await wait(gateway, another, 'completed')
  expect(calls).toEqual(['first', 'second', 'collect'])
  await gateway.close()
})
