import { execution, type Host } from './dsh-engine'
import type { Definition, Limits, Run } from '../model'
import { createRuntime } from './runtime'
import { domainSpec } from './dsh-schema'
import { installWeb, type Rpc } from './dsh-web'
import { workflowTool } from './dsh-tool'

export const name = 'durable-workflow'
export const inject = ['storageDomain', 'tools']

interface Table<T> {
  entries(): Iterable<[string, T]>
  put(key: string, value: T): Promise<void>
}

interface Domain {
  global: { get(): Limits; set(value: Limits): Promise<void> }
  table(name: 'definitions'): Table<Definition>
  table(name: 'runs'): Table<Run>
  close(): Promise<void>
}

interface Context extends Host {
  storageDomain: { open(spec: typeof domainSpec): Promise<Domain> }
  tools: { register(tool: ReturnType<typeof workflowTool>): void }
  effect(setup: () => () => Promise<void>): void
  inject(deps: string[], mount: (scope: { connection: { rpc: Rpc } }) => void): void
}

export async function apply(ctx: Context) {
  const domain = await ctx.storageDomain.open(domainSpec)
  const definitions = domain.table('definitions')
  const runs = domain.table('runs')
  const runner = execution(ctx)
  const runtime = createRuntime({
    async load() {
      return structuredClone({
        definitions: Array.from(definitions.entries(), ([, d]) => d).sort(
          (a, b) => b.createdAt - a.createdAt || b.version - a.version,
        ),
        runs: Array.from(runs.entries(), ([, r]) => r).sort((a, b) => b.updatedAt - a.updatedAt),
        limits: domain.global.get(),
      })
    },
    saveDefinition: (def) => definitions.put(`${def.id}_${def.version}`, structuredClone(def)),
    saveRun: (run) => runs.put(run.id, structuredClone(run)),
    saveLimits: (limits) => domain.global.set(structuredClone(limits)),
    ...runner,
  })
  ctx.effect(() => async () => {
    try {
      await runtime.close()
      await runner.drain()
    } finally {
      await domain.close()
    }
  })
  ctx.tools.register(workflowTool(runtime))
  ctx.inject(['connection', 'webServer'], (scope) => installWeb(scope.connection.rpc, runtime))
}
