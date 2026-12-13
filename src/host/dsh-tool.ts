import * as z from 'zod/mini'
import type { Gateway, Run } from '../model'
import { draft } from './dsh-schema'

const text = z.string().check(z.minLength(1))
const commands = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), draft, id: z.optional(text) }),
  z.strictObject({ action: z.literal('request'), id: text, version: z.int(), requestId: z.optional(text) }),
  z.strictObject({ action: z.enum(['status', 'resume', 'cancel']), runId: text }),
])

interface Caller {
  agent?: { session: { id: string } }
  signal: AbortSignal
  callId: string
}

function summary(run: Run) {
  return {
    runId: run.id,
    status: run.status,
    id: run.definition.id,
    version: run.definition.version,
    ...(run.status === 'pending' && { next: 'confirm' }),
    ...(run.status === 'paused' && { next: 'resume' }),
    ...(run.status === 'review' && { next: 'review' }),
    ...(run.status === 'uncertain' && { next: 'reconcile' }),
    ...(run.jobId && { jobId: run.jobId }),
    ...(run.reason && { reason: run.reason }),
    stages: Object.entries(run.progress).map(([id, progress]) => {
      const last = progress.attempts.at(-1)
      return {
        id,
        status: progress.status,
        attempt: progress.attempts.length,
        ...(last?.engineId && { engineId: last.engineId }),
        ...(last?.digest && { digest: last.digest }),
        ...(last?.error && { error: last.error.slice(0, 500) }),
      }
    }),
  }
}

export function workflowTool(gateway: Gateway) {
  return {
    name: 'durable_workflow',
    environment: 'independent',
    description:
      'Save an editable workflow draft, request a run of its saved id and version, check status, cancel or request resume by runId. Resume returns the next user action and cannot resume automatically. ' +
      'Only the user can confirm execution, review artifacts or reconcile uncertain stages in the Web workbench. ' +
      'Each stage script is a JS async function body. Return non-null JSON. Use args.inputs, args.upstream[stageId], ' +
      'args.feedback and args.previous. Check null results from await agent(prompt). Use approval for human review.',
    parameters: {
      type: 'object',
      required: ['action'],
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['save', 'request', 'status', 'resume', 'cancel'] },
        id: { type: 'string', description: 'Saved definition id. Omit when saving a new draft.' },
        version: { type: 'integer' },
        requestId: { type: 'string', description: 'Reuse for retries of the same start request.' },
        runId: { type: 'string' },
        draft: {
          type: 'object',
          required: ['name', 'inputs', 'stages'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            inputs: { type: 'object', additionalProperties: true },
            stages: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'name', 'dependsOn', 'script'],
                additionalProperties: false,
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  approval: { type: 'boolean' },
                  dependsOn: { type: 'array', items: { type: 'string' } },
                  script: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args: unknown, result: unknown) => [{ type: 'text', text: JSON.stringify(result) }],
    },
    async execute(input: unknown, exec: Caller) {
      exec.signal.throwIfAborted()
      const sessionId = exec.agent?.session.id
      if (!sessionId) throw new Error('A calling agent is required')
      const args = commands.parse(input)
      if (args.action === 'save') {
        const { definition } = await gateway.send({ type: 'save', id: args.id, draft: args.draft })
        if (!definition) throw new Error('Definition not saved')
        return { id: definition.id, version: definition.version }
      }
      const runId =
        args.action === 'request'
          ? (
              await gateway.send({
                type: 'request',
                id: args.id,
                version: args.version,
                requestId: args.requestId ?? exec.callId,
                sessionId,
              })
            ).runId
          : args.runId
      const run = (await gateway.read()).runs.find((r) => r.id === runId && r.sessionId === sessionId)
      if (!run) throw new Error('No such workflow run in this session')
      if (args.action === 'cancel') {
        await gateway.send({ type: 'cancel', runId: run.id })
        return { runId: run.id, status: 'cancelled' }
      }
      return summary(run)
    },
  }
}
