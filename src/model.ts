import type { EventKind } from './events'
export type Lang = 'zh' | 'en'
export type Data = Record<string, unknown>
export interface Stage {
  id: string
  name: string
  script: string
  dependsOn: string[]
  approval?: boolean
  safeRetry?: boolean
}
export interface Draft {
  name: string
  description?: string
  stages: Stage[]
  inputs: Data
  template?: string
}
export interface Definition extends Draft {
  id: string
  version: number
  createdAt: number
}
export interface Limits {
  workflows: number
  parallel: number
  calls: number
  timeoutMinutes: number
  retries: number
  revisions: number
}
export const defaults: Limits = {
  workflows: 3,
  parallel: 3,
  calls: 10,
  timeoutMinutes: 10,
  retries: 0,
  revisions: 3,
}
export type Status =
  | 'pending'
  | 'queued'
  | 'running'
  | 'review'
  | 'failed'
  | 'uncertain'
  | 'completed'
  | 'cancelled'
  | 'paused'
export interface Attempt {
  number: number
  startedAt: number
  endedAt?: number
  status: Status
  output?: unknown
  digest?: string
  error?: string
  logs: string[]
  feedback?: string
  decision?: 'approved' | 'rejected'
  decidedAt?: number
  engineId?: string
  callLimit?: number
}
export function artifactVersions(attempts: Attempt[]) {
  return attempts.filter((a) => a.output !== undefined)
}

export interface Progress {
  status: Status
  attempts: Attempt[]
  reused?: boolean
}
export interface Run {
  id: string
  definition: Definition
  sessionId: string
  limits: Limits
  status: Status
  createdAt: number
  updatedAt: number
  progress: Record<string, Progress>
  events: { at: number; message: string; stage?: string; kind?: EventKind; number?: number }[]
  reason?: string
  needsRecovery?: boolean
  jobId?: string
}
export interface Snapshot {
  definitions: Definition[]
  runs: Run[]
  limits: Limits
}
interface AttemptRef {
  runId: string
  stage: string
  attempt: number
}
export interface ArtifactRef extends AttemptRef {
  digest: string
}
export type Action =
  | { type: 'save'; draft: Draft; id?: string }
  | { type: 'request'; id: string; version: number; requestId: string; sessionId: string }
  | { type: 'configure'; limits: Limits }
  | { type: 'confirm' | 'resume' | 'cancel'; runId: string }
  | (AttemptRef & { type: 'retry' })
  | (ArtifactRef & { type: 'approve' | 'reject'; feedback?: string })
export interface Gateway {
  read(): Promise<Snapshot>
  send(action: Action): Promise<{ runId?: string; definition?: Definition }>
}
export interface Report {
  title: string
  markdown: string
  sources?: { label: string; url: string }[]
  chart?: { title: string; labels: string[]; values: number[]; unit?: string }
}
export interface UiProps {
  lang: Lang
  dark: boolean
}
export const channel = '/durable-workflow'
