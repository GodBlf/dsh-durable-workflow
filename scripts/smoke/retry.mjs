import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { rpc } from './host.mjs'

export async function retryAndReview(app, page, model, sessionId) {
  const send = (action) => rpc(page, action)
  const { definition } = await send({
    type: 'save',
    draft: {
      name: 'Evidence',
      inputs: {},
      stages: [
        { id: 'left', name: 'Left', dependsOn: [], script: 'return 11' },
        { id: 'right', name: 'Right', dependsOn: [], script: 'return 22' },
        {
          id: 'research',
          name: 'Research',
          dependsOn: [],
          approval: true,
          script: `
        if (args.feedback) return args.previous + " " + args.feedback
        const result = await agent("CHILD_RETRY")
        if (result !== 'EVIDENCE') throw Error('missing evidence')
        return result`,
        },
        {
          id: 'report',
          name: 'Report',
          dependsOn: ['left', 'right', 'research'],
          script: 'return args.upstream',
        },
      ],
    },
  })
  const { runId } = await send({
    type: 'request',
    id: definition.id,
    version: 1,
    requestId: 'retry',
    sessionId,
  })
  const read = async () => (await rpc(page)).runs.find((run) => run.id === runId)
  const status = (state) => expect.poll(async () => (await read()).status, { timeout: 10000 }).toBe(state)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = (name) => page.screenshot({ path: app.cwd + '/' + name + '.png', animations: 'disabled' })
  async function switchSession(name) {
    await button('Search sessions').click()
    await page.getByRole('textbox', { name: 'Search session names' }).fill(name)
    await page.getByRole('treeitem', { name }).first().click()
  }
  const show = async () => page.getByRole('button', { name: /^Evidence v1/ }).click()
  try {
    await send({ type: 'confirm', runId })
    await expect.poll(() => model.calls).toContain('retry')
    await page.reload()
    await button('Workflows').click()
    await show()
    await button('Cancel run').waitFor()
    await shot('running')
    await switchSession('Smoke test')
    await page.close()
    model.release()
    page = await app.open()
    await status('failed')
    const failed = (await read()).progress
    assert.equal(failed.left.attempts[0].output, 11)
    assert.equal(failed.right.attempts[0].output, 22)
    assert.equal(failed.research.attempts[0].status, 'failed')
    assert.equal(failed.report.attempts.length, 0)
    await switchSession('Workflow parent')
    const input = page.getByRole('textbox', { name: /Message or run/ })
    model.status(runId)
    await input.fill('REQUEST_RUN_STATUS')
    await input.press('Enter')
    await expect.poll(() => model.results.at(-1)).toContain(runId)
    assert.match(model.results.at(-1), /failed/)
    assert.ok(model.results.at(-1).includes(failed.left.attempts[0].digest))
    await button('Workflows').click()
    await show()
    await button('Retry stage').click()
    await status('review')
    await button('Review artifact').click()
    await button('Reject').waitFor()
    await shot('review')
    const old = (await read()).progress.research.attempts[1]
    assert.equal(old.output, 'EVIDENCE')
    const second = await app.open()
    const original = (await rpc(second)).runs
      .find((run) => run.id === runId)
      .progress.research.attempts.at(-1)
    const stale = {
      type: 'approve',
      runId,
      stage: 'research',
      attempt: original.number,
      digest: original.digest,
    }
    await button('Reject').click()
    await page.getByRole('textbox', { name: 'Feedback' }).fill('corrected')
    await button('Reject V1').click()
    await expect.poll(async () => (await read()).progress.research.attempts.length).toBe(3)
    await status('review')
    await assert.rejects(rpc(second, stale), /不匹配/)
    const revised = (await read()).progress.research.attempts[2]
    assert.equal(revised.output, 'EVIDENCE corrected')
    await button('Back to run').click()
    await button('Review artifact').click()
    await button('Compare versions').click()
    await shot('comparison')
    const approval = { ...stale, digest: revised.digest, attempt: revised.number }
    await Promise.all([send(approval), rpc(second, approval)])
    await status('completed')
    const done = (await read()).progress
    assert.deepEqual(done.left, failed.left)
    assert.deepEqual(done.right, failed.right)
    assert.equal(done.report.attempts.length, 1)
    assert.deepEqual(done.report.attempts[0].output, { left: 11, right: 22, research: 'EVIDENCE corrected' })
    assert.equal(model.calls.filter((call) => call === 'retry').length, 2)
    console.log('T04/T05/T08 retry, reconnect and concurrent review', runId)
  } catch (error) {
    if (!page.isClosed()) console.error((await page.locator('body').ariaSnapshot()).slice(-1700))
    throw error
  }
}
