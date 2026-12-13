// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Draft, Stage } from '../src/model'
import { Editor } from '../src/ui/Editor'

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

const read: Stage = { id: 'read', name: '调研', dependsOn: [], script: 'return args.inputs' }
const write: Stage = { id: 'write', name: '汇总', dependsOn: ['read'], script: 'return args.upstream.read' }

function open(stages: Stage[]) {
  const initial: Draft = { name: '资料汇总', inputs: { topic: '初稿' }, stages }
  const requests: Draft[] = []
  const saves: Draft[] = []
  render(
    <Editor
      initial={initial}
      lang="zh"
      dark={false}
      onCancel={() => {}}
      onSave={async (draft, start) => {
        ;(start ? requests : saves).push(draft)
      }}
    />,
  )
  return { requests, saves, initial }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })

test('重复的标识定位到阶段，允许保存草稿但不能请求启动', () => {
  const { requests, saves } = open([read, { ...write, id: 'read', dependsOn: [] }])
  expect(screen.getByRole('alert').textContent).toMatch(/汇总.*标识重复.*read/)
  fireEvent.click(button('保存并运行'))
  expect(requests).toEqual([])
  fireEvent.click(button('保存草稿'))
  expect(saves[0].stages[1].name).toBe('汇总')
})

test.each([
  [[{ ...read, dependsOn: ['read'] }], /调研.*环路.*read/],
  [[{ ...read, dependsOn: ['write'] }, write], /调研.*环路.*read → write → read/],
  [[write], /汇总.*缺失依赖.*read/],
] as [Stage[], RegExp][])('依赖图错误阻止启动 %#', (stages, message) => {
  open(stages)
  expect(screen.getByRole('alert').textContent).toMatch(message)
  expect(button('保存并运行').matches(':disabled')).toBe(true)
})

test('脚本语法错误显示源码行列，预览不会执行其他阶段', () => {
  open([
    { ...read, script: 'document.title = "executed"; return await agent(args.topic)' },
    { ...write, script: 'const text = args.upstream.read\nreturn ;)' },
  ])
  expect(screen.getByRole('alert').textContent).toMatch(/汇总.*语法错误.*2:9/)
  expect(screen.getByRole('alert').textContent).not.toContain('调研')
  expect(document.title).not.toBe('executed')
  expect(button('保存并运行').matches(':disabled')).toBe(true)
})

test('替换输入后只允许携带有效的 JSON 对象请求启动，保留原版本', () => {
  const { requests, initial } = open([read])
  const inputs = screen.getByRole('textbox', { name: '输入参数' })
  for (const value of ['{', '[]', 'null', '{"cost":1e500}']) {
    fireEvent.change(inputs, { target: { value } })
    expect(screen.getByRole('alert').textContent).toMatch(/JSON/)
    expect(button('保存草稿').matches(':disabled')).toBe(true)
    expect(button('保存并运行').matches(':disabled')).toBe(true)
  }
  fireEvent.change(inputs, { target: { value: '{"topic":"改稿"}' } })
  fireEvent.change(screen.getByLabelText('工作流名称'), { target: { value: '替换输入' } })
  fireEvent.click(button('保存并运行'))
  expect(requests).toEqual([{ ...initial, name: '替换输入', inputs: { topic: '改稿' } }])
  expect(initial.inputs.topic).toBe('初稿')
  expect(initial.name).toBe('资料汇总')
})

test.each([
  [[], '至少添加一个阶段'],
  [[{ ...read, id: '__proto__' }], '标识不可用'],
  [[{ ...read, id: '  ' }], '标识不可用'],
  [[{ ...read, name: '' }], '阶段名称不能为空'],
  [[{ ...read, script: '' }], '脚本不能为空'],
  [[read, { ...write, dependsOn: ['read', 'read'] }], '重复依赖'],
] as [Stage[], string][])('不完整的草稿需要修正后才能启动 %#', (stages, message) => {
  open(stages)
  expect(screen.getByRole('alert').textContent).toContain(message)
  expect(button('保存并运行').matches(':disabled')).toBe(true)
})

test('从预览选择阶段，修改审核与依赖，并保留原版本', () => {
  const { saves, initial } = open([read, write])
  fireEvent.click(button(/汇总.*write/))
  expect((screen.getByLabelText('阶段标识') as HTMLInputElement).value).toBe('write')
  fireEvent.change(screen.getByLabelText('阶段名称'), { target: { value: '撰写报告' } })
  fireEvent.click(screen.getByLabelText('人工审核'))
  fireEvent.click(screen.getByLabelText('允许安全重试'))
  fireEvent.click(screen.getByLabelText('依赖 调研'))
  expect(button(/撰写报告.*人工审核/)).toBeTruthy()
  fireEvent.click(button('保存草稿'))
  expect(saves[0].stages[1]).toEqual({
    ...write,
    name: '撰写报告',
    approval: true,
    safeRetry: true,
    dependsOn: [],
  })
  expect(initial.stages[1].dependsOn).toEqual(['read'])
})

test('添加和删除阶段后，能从错误列表定位到失去上游的阶段并修复', () => {
  const { requests } = open([])
  fireEvent.click(button('添加阶段'))
  fireEvent.change(screen.getByLabelText('阶段标识'), { target: { value: 'find' } })
  fireEvent.change(screen.getByLabelText('阶段名称'), { target: { value: '搜集' } })
  fireEvent.click(button('添加阶段'))
  fireEvent.click(screen.getByLabelText('依赖 搜集'))
  fireEvent.click(button(/搜集.*find/))
  fireEvent.click(button('删除阶段'))
  fireEvent.click(button('确认删除'))
  fireEvent.click(button('添加阶段'))
  fireEvent.click(button(/缺失依赖.*find/))
  fireEvent.click(button('移除依赖 find'))
  fireEvent.click(button('保存并运行'))
  expect(requests[0].stages).toHaveLength(2)
  expect(requests[0].stages[0].dependsOn).toEqual([])
})

test('在当前阶段脚本中粘贴 JavaScript，切换阶段后仍可保存修改', () => {
  const { saves } = open([read, write])
  const script = screen.getByRole('textbox', { name: '阶段脚本' })
  const prefix = 'await agent("test"); '
  fireEvent.paste(script, { clipboardData: { getData: () => prefix, files: [] } })
  fireEvent.click(button(/汇总.*write/))
  expect(screen.getByRole('textbox', { name: '阶段脚本' }).textContent).toBe(write.script)
  fireEvent.click(button('保存草稿'))
  expect(saves[0].stages[0].script).toBe(prefix + read.script)
})

test('failed saves keep the editor open with its changes and a visible explanation', async () => {
  const cancel = vi.fn()
  render(
    <Editor
      lang="en"
      dark
      initial={{ name: 'Research', stages: [read], inputs: {} }}
      onCancel={cancel}
      onSave={async () => {
        throw new Error('Storage unavailable')
      }}
    />,
  )
  expect(screen.getByRole('heading', { name: 'Workflow editor' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Workflow name'), { target: { value: 'Research designs' } })
  fireEvent.click(button('Save draft'))
  expect((await screen.findByRole('alert')).textContent).toContain('Storage unavailable')
  expect(screen.getByDisplayValue('Research designs')).toBeTruthy()
  fireEvent.click(button('Back'))
  expect(cancel).toHaveBeenCalledOnce()
})

test('脚本说明列出当前阶段在 args 中能访问的直接上游', () => {
  open([read, write])
  fireEvent.click(button(/汇总.*write/))
  fireEvent.click(button('脚本参数'))
  expect(screen.getByText('args.upstream["read"]')).toBeTruthy()
  expect(screen.getByText('args.feedback')).toBeTruthy()
  expect(screen.getByText('args.previous')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('依赖 调研'))
  expect(screen.queryByText('args.upstream["read"]')).toBeNull()
})

test('模板输入将短列表排成一行，便于同时核对项目和问题', () => {
  const initial: Draft = {
    name: '调研',
    stages: [read],
    inputs: { projects: ['React', 'Vue', 'Svelte'], question: 'How?' },
  }
  render(<Editor initial={initial} lang="zh" dark={false} onSave={async () => {}} onCancel={() => {}} />)
  const params = (screen.getByLabelText('输入参数') as HTMLTextAreaElement).value
  expect(params).toContain('["React", "Vue", "Svelte"]')
  expect(JSON.parse(params)).toEqual(initial.inputs)
})
