import * as z from 'zod/mini'
import { channel, type Gateway } from '../model'
import { draft, limits } from './dsh-schema'

export interface Rpc {
  handle(
    channel: string,
    handler: (
      method: string,
      payload: unknown,
      signal: AbortSignal,
      peer: { principal: { kind: string } },
    ) => Promise<
      { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; details: object } }
    >,
  ): void
}

const text = z.string().check(z.minLength(1))
const actions = z.discriminatedUnion('type', [
  z.object({ type: z.literal('save'), draft, id: z.optional(text) }),
  z.object({ type: z.literal('request'), id: text, version: z.int(), requestId: text, sessionId: text }),
  z.object({ type: z.literal('configure'), limits }),
  z.object({ type: z.enum(['confirm', 'resume', 'cancel']), runId: text }),
  z.object({ type: z.literal('retry'), runId: text, stage: text, attempt: z.int() }),
  z.object({
    type: z.enum(['approve', 'reject']),
    runId: text,
    stage: text,
    attempt: z.int(),
    digest: text,
    feedback: z.optional(z.string()),
  }),
])

export function installWeb(rpc: Rpc, gateway: Gateway) {
  rpc.handle(channel, async (method, payload, signal, peer) => {
    if (peer.principal.kind !== 'owner') {
      return {
        ok: false,
        error: { code: 'durable-workflow/forbidden', message: 'Owner access required', details: {} },
      }
    }
    try {
      signal.throwIfAborted()
      if (method === 'read') return { ok: true, value: await gateway.read() }
      if (method === 'send') return { ok: true, value: await gateway.send(actions.parse(payload)) }
      throw new Error('Unknown workflow method')
    } catch (error) {
      if (signal.aborted) throw error
      const message = error instanceof Error ? error.message : 'Workflow request failed'
      return { ok: false, error: { code: 'durable-workflow/invalid', message, details: {} } }
    }
  })
}
