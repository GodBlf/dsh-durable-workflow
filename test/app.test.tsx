// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/ui/App'
import { defaults } from '../src/model'
// jsdom does not implement the native dialog top layer. Browser coverage uses Chromium.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function () {
  this.open = false
}
afterEach(cleanup)
const props = () => ({
  lang: 'zh' as const,
  dark: false,
  gateway: {
    read: vi.fn(async () => ({ runs: [], definitions: [], limits: defaults })),
    send: vi.fn(async () => ({})),
  },
  sessions: [{ id: 'a', name: 'test' }],
})
it('opens a starter library and keeps offline data out of real runs', async () => {
  const p = props()
  render(<App {...p} />)
  await screen.findByText('开源项目深度调研')
  fireEvent.click(screen.getByRole('button', { name: '离线演示' }))
  await screen.findByRole('button', { name: '退出演示' })
  expect(screen.getAllByText('待审核').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: '退出演示' }))
  await waitFor(() => expect(screen.queryByText('退出演示')).toBeNull())
  expect(p.gateway.send).not.toHaveBeenCalled()
})

import { demo } from '../src/templates'
it('puts actionable stages before templates, including review inside an active run', async () => {
  const data = demo('zh')
  data.runs[0].status = 'running'
  const p = props()
  render(<App {...p} gateway={{ ...p.gateway, read: async () => data }} />)
  const inbox = await screen.findByRole('region', { name: '需要处理' })
  expect(inbox.textContent).toContain('汇总对比报告')
  expect(inbox.textContent).toContain('待审核')
  expect(
    inbox.compareDocumentPosition(screen.getByText('精选模板')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

it('preserves the task in the chat composer and never auto-starts a generated workflow', async () => {
  const p = props(),
    compose = vi.fn()
  render(<App {...p} compose={compose} />)
  fireEvent.click(screen.getByRole('button', { name: 'AI 生成' }))
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: '独立调研三个项目' } })
  fireEvent.click(screen.getByRole('button', { name: '前往聊天' }))
  expect(compose).toHaveBeenCalledWith(expect.stringContaining('独立调研三个项目'))
  expect(p.gateway.send).not.toHaveBeenCalled()
})

it('sends all six limits when capacity is changed', async () => {
  const p = props()
  render(<App {...p} />)
  fireEvent.click(screen.getByRole('button', { name: '运行设置' }))
  fireEvent.change(screen.getByLabelText('并行阶段'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
  await waitFor(() =>
    expect(p.gateway.send).toHaveBeenCalledWith({
      type: 'configure',
      limits: {
        workflows: 3,
        parallel: 2,
        calls: 10,
        timeoutMinutes: 10,
        retries: 0,
        revisions: 3,
      },
    }),
  )
})

it('filters featured templates as well as saved versions in the library', async () => {
  render(<App {...props()} />)
  fireEvent.click(screen.getByRole('button', { name: '工作流库' }))
  fireEvent.change(screen.getByPlaceholderText('搜索工作流'), { target: { value: '论文' } })
  expect(screen.getByText('AI 论文研究助手')).toBeDefined()
  expect(screen.queryByText('产品合规检查')).toBeNull()
})

it('shows pending reviews ahead of newer requests waiting for confirmation', async () => {
  const data = demo('zh')
  data.runs[1].status = 'pending'
  data.runs[1].updatedAt = Date.now() + 5000
  const p = props()
  render(<App {...p} gateway={{ ...p.gateway, read: async () => data }} />)
  const tasks = await screen.findByRole('region', { name: '需要处理' })
  expect(tasks.querySelector('button')?.textContent).toContain('待审核')
})
