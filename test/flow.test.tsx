// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defaults, type Run, type Stage } from '../src/model'
import { RunView } from '../src/ui/RunView'
import { Flow } from '../src/ui/Flow'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const stages: Stage[] = [
  { id: 'find', name: '检索论文', dependsOn: [], script: 'return 1' },
  { id: 'review', name: '证据评估', dependsOn: ['find'], approval: true, script: 'return 2' },
]

test('a draft dependency graph identifies the human review stage and lets the author select it', () => {
  const select = vi.fn()
  render(<Flow stages={stages} lang="zh" dark={false} onSelect={select} />)
  fireEvent.click(screen.getByRole('button', { name: /证据评估.*人工审核/ }))
  expect(select).toHaveBeenCalledWith('review')
})

function sample(): Run {
  return {
    id: 'run-1',
    jobId: 'job-1',
    sessionId: 'session-1',
    limits: defaults,
    status: 'review',
    createdAt: 1000,
    updatedAt: 5000,
    definition: {
      id: 'papers',
      version: 3,
      createdAt: 500,
      name: '论文助手',
      stages,
      inputs: { topic: 'LLM' },
    },
    progress: {
      find: {
        status: 'completed',
        reused: true,
        attempts: [
          {
            number: 1,
            status: 'completed',
            startedAt: 1000,
            endedAt: 3000,
            output: 1,
            logs: ['已检索 7 篇论文'],
          },
        ],
      },
      review: {
        status: 'review',
        attempts: [
          { number: 1, status: 'review', startedAt: 3000, endedAt: 5000, output: 2, logs: ['已提交审核'] },
        ],
      },
    },
    events: [{ at: 3000, stage: 'find', message: '复用已保存的检索结果' }],
  }
}

test('the presenter can select a reused checkpoint and keep the selected stage after exiting full screen', () => {
  const run = sample()
  const view = (selected?: string) => (
    <Flow
      stages={stages}
      lang="en"
      dark
      run={run}
      selected={selected}
      onSelect={(id) => rerender(view(id))}
    />
  )
  const { rerender } = render(view())
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  expect(screen.getByText('论文助手')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /检索论文.*Reused.*2s/ }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy()
  expect(screen.getByRole('button', { name: /检索论文/, pressed: true })).toBeTruthy()
})

function inspect(run: Run, offline = false, lang: 'en' | 'zh' = 'zh') {
  const send = vi.fn(async () => {})
  const onArtifact = vi.fn()
  const onConfirm = vi.fn()
  render(
    <RunView
      run={run}
      offline={offline}
      lang={lang}
      dark={false}
      send={send}
      onArtifact={onArtifact}
      onBack={vi.fn()}
      onConfirm={onConfirm}
    />,
  )
  return { send, onArtifact, onConfirm }
}

test('the reviewer can open the waiting artifact, inspect a branch and trace its reuse in the timeline', () => {
  const { onArtifact } = inspect(sample())
  fireEvent.click(screen.getByRole('button', { name: '审核产物' }))
  expect(onArtifact).toHaveBeenCalledWith('review')
  fireEvent.click(screen.getByRole('button', { name: /检索论文.*已复用/ }))
  expect(screen.getByRole('heading', { name: '检索论文' })).toBeTruthy()
  expect(screen.getByText('已检索 7 篇论文')).toBeTruthy()
  expect(screen.getByText(/"topic": "LLM"/)).toBeTruthy()
  expect(screen.getByText('1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '时间线' }))
  expect(screen.getByText('复用已保存的检索结果')).toBeTruthy()
})

function interrupted(status: 'failed' | 'uncertain') {
  const run = sample()
  run.status = status
  run.progress.review = {
    status,
    attempts: [
      { number: 1, startedAt: 3000, status, logs: ['请求已提交'], error: '请求超时', engineId: 'engine-2' },
    ],
  }
  return run
}

test('known failure retries just that stage and identifies the failing attempt', () => {
  const { send } = inspect(interrupted('failed'))
  expect(screen.getByText('请求超时')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重试阶段' }))
  expect(send).toHaveBeenCalledWith({ type: 'retry', runId: 'run-1', stage: 'review', attempt: 1 })
})

test('uncertain outcome requires acknowledgement of possible duplicate operations before retry', () => {
  const { send } = inspect(interrupted('uncertain'))
  expect(screen.getByText(/engine-2/)).toBeTruthy()
  const retry = screen.getByRole('button', { name: '核查后重试' })
  fireEvent.click(retry)
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: /重复执行/ }))
  fireEvent.click(retry)
  expect(send).toHaveBeenCalledWith({ type: 'retry', runId: 'run-1', stage: 'review', attempt: 1 })
})

test('paused runs preview reusable stages, the outstanding review and the reason before resuming the same run', () => {
  const run = sample()
  run.status = 'paused'
  run.reason = '原会话暂不可用'
  delete run.progress.find.reused
  const { send } = inspect(run)
  expect(screen.getByText('原会话暂不可用')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '恢复摘要' }))
  expect(screen.getByText('可复用 · 1')).toBeTruthy()
  expect(screen.getByText('待审核 · 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '恢复运行' }))
  expect(send).toHaveBeenCalledWith({ type: 'resume', runId: 'run-1' })
})

test('a pending run can open execution confirmation or be cancelled after a warning', () => {
  const run = sample()
  run.status = 'pending'
  for (const stage of stages) run.progress[stage.id] = { status: 'pending', attempts: [] }
  const { send, onConfirm } = inspect(run)
  fireEvent.click(screen.getByRole('button', { name: '执行确认' }))
  expect(onConfirm).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: '取消运行' }))
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认取消' }))
  expect(send).toHaveBeenCalledWith({ type: 'cancel', runId: 'run-1' })
})

test('offline examples are labeled, including during full-screen presentations, and do not offer live actions', () => {
  inspect(interrupted('uncertain'), true)
  expect(screen.getByText('离线示例')).toBeTruthy()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByRole('button', { name: /取消运行|重试/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '全屏演示' }))
  expect(screen.getAllByText('离线示例').length).toBeGreaterThan(0)
})

test('a blocked stage names the upstream review and links back to the exact stage', () => {
  const run = sample()
  run.definition.stages = [
    ...stages,
    { id: 'finish', name: '交付', dependsOn: ['review'], script: 'return 3' },
  ]
  run.progress.finish = { status: 'pending', attempts: [] }
  inspect(run)
  fireEvent.click(screen.getByRole('button', { name: /交付.*等待上游/ }))
  fireEvent.click(screen.getByRole('button', { name: '等待 证据评估 · 待审核' }))
  expect(screen.getByRole('heading', { name: '证据评估' })).toBeTruthy()
})

test('the English timeline distinguishes initial dispatch, retry, approval and checkpoint reuse, preserving raw evidence', () => {
  const run = sample()
  run.events = ['派发阶段 #1', '用户请求重试', '审核通过', '复用检查点', '引擎文本：未翻译'].map(
    (message, i) => ({ at: 1000 + i, stage: 'find', message }),
  )
  inspect(run, false, 'en')
  fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
  for (const label of [
    'Dispatched attempt #1',
    'Retry requested',
    'Review approved',
    'Checkpoint reused',
    '引擎文本：未翻译',
  ])
    expect(screen.getByText(label)).toBeTruthy()
})

test('an older rejected attempt shows its own evidence and cannot be mistaken for the current review target', () => {
  const run = sample()
  const [first] = run.progress.review.attempts
  first.decision = 'rejected'
  first.feedback = '请核对作者'
  run.progress.review.attempts.push({
    number: 2,
    status: 'review',
    startedAt: 8000,
    endedAt: 11000,
    output: 3,
    logs: ['已核对作者'],
  })
  inspect(run)
  fireEvent.change(screen.getByRole('combobox', { name: '阶段尝试' }), { target: { value: '1' } })
  expect(screen.getByText(/审核意见 · 请核对作者/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '审核产物' })).toBeNull()
  expect(screen.getByRole('button', { name: '查看最新产物 V2' })).toBeTruthy()
})

test('timeline uses structured event kinds independently of the stored fallback message', () => {
  const run = sample()
  run.events = [{ at: 1000, stage: 'find', kind: 'dispatched', number: 3, message: '早期文案' }]
  inspect(run, false, 'en')
  fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
  expect(screen.getByText('Dispatched attempt #3')).toBeDefined()
})
