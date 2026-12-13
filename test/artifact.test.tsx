// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { defaults, type Action, type Attempt, type Run } from '../src/model'
import { Artifact } from '../src/ui/Artifact'

afterEach(cleanup)

const draft: Attempt = {
  number: 2,
  startedAt: 100,
  status: 'review',
  logs: [],
  output: '论文结论',
  digest: 'e126b309',
}
function review(...attempts: Attempt[]): Run {
  return {
    id: 'paper-run',
    definition: {
      id: 'paper',
      version: 3,
      createdAt: 0,
      name: '论文研究助手',
      inputs: {},
      stages: [{ id: 'draft', name: '初稿', script: '', dependsOn: [], approval: true }],
    },
    sessionId: 'lab',
    limits: defaults,
    status: 'review',
    createdAt: 0,
    updatedAt: 100,
    progress: { draft: { status: 'review', attempts } },
    events: [],
  }
}
const reader = {
  lang: 'zh' as const,
  dark: false,
  offline: false,
  stageId: 'draft',
  onBack() {},
  async send() {},
}

test('approval submits the displayed artifact version once, even after a failed attempt', () => {
  const decisions: Action[] = []
  const run = review({ number: 1, startedAt: 0, status: 'failed', logs: [] }, draft)
  render(
    <Artifact
      {...reader}
      run={run}
      send={(action) => {
        decisions.push(action)
        return new Promise(() => {})
      }}
    />,
  )
  expect(screen.getByText('论文结论')).toBeTruthy()
  const approve = screen.getByRole('button', { name: '通过 V1' })
  fireEvent.click(approve)
  fireEvent.click(approve)
  expect(decisions).toEqual([
    { type: 'approve', runId: 'paper-run', stage: 'draft', attempt: 2, digest: 'e126b309' },
  ])
})

const rejected: Attempt = {
  ...draft,
  decision: 'rejected',
  feedback: '请补充引用',
}
const revised: Attempt = {
  ...draft,
  number: 3,
  output: '附有来源的修订稿',
  digest: 'f4cf5038',
}

test('an open review stays on its original artifact until the reader chooses the revision', () => {
  const { rerender } = render(<Artifact {...reader} run={review(draft)} />)
  rerender(<Artifact {...reader} run={review(rejected, revised)} />)
  expect(screen.getByText('论文结论')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^通过/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看 V2' }))
  expect(screen.getByRole('button', { name: '通过 V2' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '版本对比' }))
  for (const phrase of ['论文结论', '请补充引用', '附有来源的修订稿']) {
    expect(screen.getByText(phrase)).toBeTruthy()
  }
})

test('requesting a revision requires actionable feedback, sent only for the selected version', async () => {
  const decisions: Action[] = []
  render(
    <Artifact
      {...reader}
      run={review(rejected, revised)}
      send={async (action) => {
        decisions.push(action)
        throw Error('审核决定冲突')
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '驳回' }))
  const input = screen.getByLabelText('修改意见')
  fireEvent.change(input, { target: { value: '   ' } })
  const submit = screen.getByRole('button', { name: '驳回 V2' })
  fireEvent.click(submit)
  expect(decisions).toEqual([])
  fireEvent.change(input, { target: { value: ' 补上参考文献 ' } })
  fireEvent.click(submit)
  expect((await screen.findByRole('alert')).textContent).toContain('审核决定冲突')
  expect(decisions).toEqual([
    {
      type: 'reject',
      runId: 'paper-run',
      stage: 'draft',
      attempt: 3,
      digest: 'f4cf5038',
      feedback: '补上参考文献',
    },
  ])
})

test('at the revision limit the reader can approve or confirm termination, never reject again', () => {
  const run = review(rejected, revised)
  run.limits = { ...defaults, revisions: 1 }
  const decisions: Action[] = []
  render(
    <Artifact
      {...reader}
      run={run}
      send={async (action) => {
        decisions.push(action)
      }}
    />,
  )
  expect(screen.getByText(/已达修改轮次上限/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '驳回' })).toBeNull()
  expect(screen.getByRole('button', { name: '通过 V2' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '终止运行' }))
  expect(decisions).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: '确认终止' }))
  expect(decisions).toEqual([{ type: 'cancel', runId: 'paper-run' }])
})

const report = {
  title: '开源项目对比',
  markdown: [
    '关键结论 [1]',
    '## 横向比较',
    '| 项目 | 得分 |\n| --- | --- |\n| Alpha | 4 |',
    '[危险](javascript:alert(1)) ![远程图](https://example.com/pixel) <iframe src="file:///"></iframe>',
  ].join('\n\n'),
  sources: [
    { label: '项目文档', url: 'https://example.com/docs' },
    { label: '危险来源', url: 'data:text/html,whoops' },
  ],
}

test('the offline report keeps Markdown tables and safe sources without loading remote content or offering decisions', () => {
  render(<Artifact {...reader} run={review({ ...draft, output: report })} offline />)
  expect(screen.getByRole('heading', { name: report.title })).toBeTruthy()
  expect(screen.getByRole('cell', { name: 'Alpha' })).toBeTruthy()
  expect(screen.getByRole('link', { name: /项目文档/ }).getAttribute('href')).toBe('https://example.com/docs')
  expect(screen.queryByRole('link', { name: /危险/ })).toBeNull()
  expect(document.querySelector('iframe, img')).toBeNull()
  expect(screen.getByText(/离线示例/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /通过|驳回|终止/ })).toBeNull()
})

test('chart labels, units, and values are traceable to a version, malformed series never become numbers', () => {
  const chart = { title: '官方资料', labels: ['Alpha', 'Beta'], values: [9, 14], unit: '篇' }
  const run = review(
    { ...rejected, output: { ...report, chart: { ...chart, values: [9] } } },
    { ...revised, output: { ...report, chart } },
  )
  render(<Artifact {...reader} run={run} />)
  expect(screen.getByRole('heading', { name: '官方资料' })).toBeTruthy()
  expect(screen.getByText('Beta')).toBeTruthy()
  expect(screen.getByText('14 篇')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '版本对比' }))
  expect(screen.getByText(/缺少可比较的数据/)).toBeTruthy()
  expect(screen.getAllByRole('heading', { name: '官方资料' })).toHaveLength(1)
})

test('the contents jump to report sections, tables and sources and projection preserves the selected version', () => {
  render(<Artifact {...reader} lang="en" run={review({ ...draft, output: report })} />)
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  expect(screen.queryByRole('button', { name: 'Approve V1' })).toBeNull()
  for (const name of ['横向比较', 'Table 1', 'Sources']) {
    fireEvent.click(screen.getByRole('button', { name }))
    expect(document.activeElement?.textContent).toContain(name === 'Table 1' ? 'Alpha' : name)
  }
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('button', { name: 'Approve V1' })).toBeTruthy()
})

test('reviewers can inspect the complete saved payload and digest, including fields outside the display schema', async () => {
  const output = { ...report, note: '以原始记录为准' }
  render(<Artifact {...reader} run={review({ ...draft, output, digest: '1234567890abcdef' })} />)
  fireEvent.click(screen.getByText('原始产物'))
  expect(await screen.findByText('1234567890abcdef')).toBeTruthy()
  expect(screen.getByText(/以原始记录为准/).tagName).toBe('PRE')
})

test('numbered citations open the matching source in the same version without navigating away', () => {
  render(<Artifact {...reader} run={review({ ...draft, output: report })} />)
  fireEvent.click(screen.getByRole('button', { name: '来源 1' }))
  expect(document.activeElement?.textContent).toContain('项目文档')
})
