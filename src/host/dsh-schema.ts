import { labels } from '../events'
import * as z from 'zod/mini'
import { defaults } from '../model'

const text = z.string()
const stage = z.object({
  id: text,
  name: text,
  script: text,
  dependsOn: z.array(text),
  approval: z.optional(z.boolean()),
  safeRetry: z.optional(z.boolean()),
})
const fields = {
  name: text,
  description: z.optional(text),
  inputs: z.record(text, z.unknown()),
  stages: z.array(stage),
  template: z.optional(text),
}
export const draft = z.object(fields)
const definition = z.object({ ...fields, id: text, version: z.int(), createdAt: z.number() })
export const limits = z.object({
  workflows: z.int(),
  parallel: z.int(),
  calls: z.int(),
  timeoutMinutes: z.number(),
  retries: z.int(),
  revisions: z.int(),
})

const status = z.enum([
  'pending',
  'queued',
  'running',
  'review',
  'failed',
  'uncertain',
  'completed',
  'cancelled',
  'paused',
])
const attempt = z.object({
  number: z.int(),
  status,
  startedAt: z.number(),
  endedAt: z.optional(z.number()),
  logs: z.array(text),
  output: z.optional(z.unknown()),
  digest: z.optional(text),
  error: z.optional(text),
  feedback: z.optional(text),
  decision: z.optional(z.enum(['approved', 'rejected'])),
  decidedAt: z.optional(z.number()),
  engineId: z.optional(text),
  callLimit: z.optional(z.int()),
})
const run = z.object({
  id: text,
  definition,
  sessionId: text,
  limits,
  status,
  createdAt: z.number(),
  updatedAt: z.number(),
  progress: z.record(text, z.object({ status, attempts: z.array(attempt), reused: z.optional(z.boolean()) })),
  events: z.array(
    z.object({
      at: z.number(),
      message: text,
      stage: z.optional(text),
      kind: z.optional(z.enum(Object.keys(labels))),
      number: z.optional(z.int()),
    }),
  ),
  reason: z.optional(text),
  jobId: z.optional(text),
  needsRecovery: z.optional(z.boolean()),
})

export const domainSpec = {
  name: 'durable_workflow',
  version: 1,
  // A malformed per-record JSON file is treated as absent. Fail closed on damaged checkpoints.
  layout: 'single',
  tables: { definitions: { valueSchema: definition }, runs: { valueSchema: run } },
  global: { schema: limits, initial: defaults },
}
