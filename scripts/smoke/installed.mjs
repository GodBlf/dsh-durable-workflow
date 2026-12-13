import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { rpc } from './host.mjs'

export async function checkLayout(app) {
  for (const zh of [true, false]) {
    const page = await app.open({
      locale: zh ? 'zh-CN' : 'en-US',
      colorScheme: zh ? 'dark' : 'light',
      reducedMotion: 'reduce',
    })
    const button = (cn, en) => page.getByRole('button', { name: zh ? cn : en, exact: true })
    const panelFiles = async () =>
      page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .map((e) => new URL(e.name).pathname)
          .filter((p) => p.includes('/dsh-durable-workflow/client.')),
      )
    await button('工作流', 'Workflows').click()
    await button('新建工作流', 'New workflow').waitFor()
    assert.ok(!(await panelFiles()).some((p) => /client\.(editor|artifact|runview)\.js/.test(p)))
    const name = zh ? '开源项目深度调研' : 'Open-source research'
    for (const [width, height] of [
      [1920, 1080],
      [1280, 720],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      const snap = async (kind, control) => {
        await expect(control).toBeInViewport()
        await page.screenshot({
          path: app.cwd + '/' + (zh ? 'zh' : 'en') + '-' + width + '-' + kind + '.png',
          animations: 'disabled',
        })
      }
      await snap('overview', button('新建工作流', 'New workflow'))
      await button('工作流库', 'Library').click()
      await snap('library', page.getByPlaceholder(zh ? '搜索工作流' : 'Search workflows'))
      await page.getByText(name, { exact: true }).first().click()
      await snap('editor', button('保存并运行', 'Save & run'))
      await button('离线演示', 'Offline demo').click()
      await page.getByText(name, { exact: true }).first().click()
      await snap('run', button('全屏演示', 'Full screen'))
      await button('查看产物', 'View artifact').click()
      await snap('report', button('全屏阅读', 'Full screen'))
      await button('退出演示', 'Exit demo').click()
    }
    const files = await panelFiles()
    for (const name of ['editor', 'runview', 'artifact'])
      assert.ok(files.some((p) => p.endsWith('client.' + name + '.js')))
    await page.close()
  }
  console.log('T12–14 installed panels, languages, themes and on-demand chunks')
}

export async function checkLimits(page, sessionId) {
  const send = (action) => rpc(page, action)
  const original = (await rpc(page)).limits
  const start = async (name, script, session = sessionId) => {
    const { definition } = await send({
      type: 'save',
      draft: { name, inputs: {}, stages: [{ id: 'test', name, dependsOn: [], script }] },
    })
    const { runId } = await send({
      type: 'request',
      id: definition.id,
      version: 1,
      requestId: name,
      sessionId: session,
    })
    await send({ type: 'confirm', runId })
    const read = async () => (await rpc(page)).runs.find((r) => r.id === runId)
    await expect.poll(async () => ['queued', 'running'].includes((await read()).status)).toBe(false)
    return read()
  }
  const missing = await start('Missing parent', 'return 1', crypto.randomUUID())
  assert.equal(missing.status, 'paused')
  assert.equal(missing.progress.test.attempts.length, 0)
  await send({ type: 'configure', limits: { ...original, calls: 1001 } })
  const capped = await start('Host ceiling', 'return 1')
  assert.equal(capped.status, 'completed', JSON.stringify(capped.events))
  assert.equal(capped.progress.test.attempts[0].callLimit, 1000)
  await send({ type: 'configure', limits: { ...original, timeoutMinutes: 0.01 } })
  const timed = await start('Timeout', 'return await agent("CHILD_HOLD")')
  assert.equal(timed.status, 'uncertain')
  assert.match(timed.progress.test.attempts[0].error, /超时/)
  await send({ type: 'cancel', runId: timed.id })
  await send({ type: 'configure', limits: original })
  console.log('T10–11 installed engine ceiling, timeout, cancellation and unavailable session')
}
