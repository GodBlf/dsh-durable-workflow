import type { Data, Definition, Limits, Run, Snapshot, Stage } from '../model'

export interface Execution {
  runId: string
  sessionId: string
  stage: Stage
  attempt: number
  args: Data
  limits: Limits
  signal: AbortSignal
  started(engineId: string, callLimit?: number): void
  log(message: string): void
}

export type Outcome =
  | { status: 'completed'; output: unknown }
  | { status: 'failed' | 'uncertain'; error: string }

export interface Ports {
  load(): Promise<Snapshot>
  saveDefinition(definition: Definition): Promise<void>
  saveRun(run: Run): Promise<void>
  saveLimits(limits: Limits): Promise<void>
  /** Throw with a user-visible reason when the original parent or engine is unavailable. */
  check(sessionId: string): Promise<void>
  /** Resolve with the job id. Report parent or service disposal as an interruption. */
  beginJob(run: Run, done: Promise<Run>, cancel: (interrupted?: boolean) => void): Promise<string>
  /** A rejection indicates no reliable result. Use failed only for known failures. */
  execute(request: Execution): Promise<Outcome>
}
