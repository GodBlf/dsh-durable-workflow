import { checkLayout, checkLimits } from './smoke/installed.mjs'
import { checkTemplates } from './smoke/templates.mjs'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { install, rpc } from './smoke/host.mjs'
import { retryAndReview } from './smoke/retry.mjs'
import { editorAndReader } from './smoke/ui.mjs'
import { localModel } from './smoke/model.mjs'

const model = await localModel()
let app, page
const button = (name) => page.getByRole('button', { name, exact: true })
async function chat(text, toolCount) {
  const before = model.tools.length
  const input = page.getByRole('textbox', { name: /Describe what|Message or run/ })
  await input.fill(text)
  await input.press('Enter')
  await expect.poll(() => model.tools.length).toBeGreaterThan(before)
  assert.equal(model.tools[before], toolCount)
  await page.getByText('LOCAL_OK', { exact: true }).first().waitFor()
}

try {
  app = await install(model.origin)
  page = await app.start()
  await button('Continue').click()
  assert.deepEqual((await rpc(page)).runs, [])
  await checkLayout(app)
  await button('Workflows').click()
  await button('New workflow').waitFor()
  await page.screenshot({ path: app.cwd + '/overview.png' })
  await button('Plugins').click()
  const toggle = page.getByRole('switch', { name: 'Enable Durable workflows' })
  await expect(toggle).toBeChecked()
  await expect(page.getByText(/Run parallel stages/)).toBeVisible()
  await toggle.scrollIntoViewIfNeeded()
  await page.screenshot({ path: app.cwd + '/plugins.png' })
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(button('Workflows')).toHaveCount(0)
  await expect
    .poll(() =>
      rpc(page).then(
        () => true,
        () => false,
      ),
    )
    .toBe(false)
  await button('New session').last().click()
  await chat('CHECK_DISABLED', 0)
  await button('Plugins').click()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect
    .poll(() =>
      rpc(page).then(
        () => true,
        () => false,
      ),
    )
    .toBe(true)
  await expect(button('Workflows')).toHaveCount(1)
  await button('New session').last().click()
  const draft = {
    name: 'Smoke',
    inputs: { value: 1 },
    stages: [
      { id: 'fixed', name: 'Fixed input', dependsOn: [], approval: true, script: 'return args.inputs.value' },
      { id: 'join', name: 'Combine', dependsOn: ['fixed', 'report'], script: 'return args.upstream' },
      {
        id: 'report',
        name: 'Report',
        dependsOn: [],
        approval: true,
        script: 'return await agent("CHILD_REPORT")',
      },
    ],
  }
  const { definition } = await rpc(page, { type: 'save', draft })
  model.request(definition.id)
  await chat('REQUEST_RUN', 1)
  const [pending] = (await rpc(page)).runs
  assert.equal(pending.status, 'pending')
  assert.ok(model.results.at(-1).includes(pending.id))
  console.log('T01 loaded, disabled and re-enabled')

  const { sessionId } = pending
  const send = (action) => rpc(page, action)
  const read = async (id) => (await rpc(page)).runs.find((run) => run.id === id)
  const request = { type: 'request', id: definition.id, sessionId, requestId: 'second', version: 2 }
  await send({ type: 'save', id: definition.id, draft: { ...draft, inputs: { value: 7 } } })
  await assert.rejects(send({ type: 'confirm', runId: pending.id }), /过期/)
  assert.deepEqual((await read(pending.id)).progress.report.attempts, [])
  const { runId } = await send(request)
  assert.notEqual(runId, pending.id)
  assert.deepEqual(await send(request), { runId })
  assert.deepEqual(model.calls, [])
  await send({ type: 'confirm', runId })
  await expect.poll(async () => (await read(runId)).status, { timeout: 5000 }).toBe('review')
  const { progress } = await read(runId)
  assert.ok(progress.report.attempts[0].engineId)
  assert.equal(progress.report.attempts[0].output, 'LOCAL_REPORT')
  assert.equal(progress.fixed.attempts[0].output, 7)
  assert.deepEqual(model.calls, ['report'])
  assert.deepEqual(await send(request), { runId })
  const restartRequest = await send({ ...request, requestId: 'new-run' })
  assert.notEqual(restartRequest.runId, runId)
  await send({ type: 'cancel', runId: restartRequest.runId })
  console.log('T03', runId)

  assert.deepEqual([...model.actions].sort(), ['cancel', 'request', 'resume', 'save', 'status'])
  const lastResponse = page.getByText('LOCAL_OK', { exact: true })
  const count = await lastResponse.count()
  await chat('I approve the report in chat.', 1)
  await expect.poll(() => lastResponse.count()).toBeGreaterThan(count)
  assert.deepEqual((await read(runId)).progress, progress)
  console.log('T09 chat and tool permissions cannot approve artifacts')
  const approve = (stage) =>
    send({ type: 'approve', runId, stage, attempt: 1, digest: progress[stage].attempts[0].digest })
  await approve('fixed')
  async function restart() {
    await app.stop()
    await page.close()
    page = await app.start()
    await button('Workflows').click()
    await button('New workflow').waitFor()
  }
  await restart()
  assert.equal((await read(restartRequest.runId)).status, 'cancelled')
  const restored = await read(runId)
  assert.equal(restored.status, 'paused')
  assert.equal(restored.progress.fixed.attempts[0].decision, 'approved')
  assert.deepEqual(restored.progress.report.attempts, progress.report.attempts)
  assert.deepEqual(restored.progress.join.attempts, [])
  await page.getByRole('button', { name: /^Smoke v2.*Paused/ }).click()
  await button('Resume run').waitFor()
  await page.screenshot({ path: app.cwd + '/restored.png' })
  await button('Resume run').click()
  await expect.poll(async () => (await read(runId)).status).toBe('review')

  // Occupy the only slot with a live subagent call. This makes the window
  // between storing approval and dispatching the successor deterministic.
  await send({ type: 'configure', limits: { ...restored.limits, workflows: 1 } })
  const hold = await send({
    type: 'save',
    draft: {
      name: 'Interrupted',
      inputs: {},
      stages: [{ id: 'wait', name: 'Waiting', dependsOn: [], script: 'return await agent("CHILD_HOLD")' }],
    },
  })
  const { runId: interrupted } = await send({
    ...request,
    id: hold.definition.id,
    version: 1,
    requestId: 'in-flight',
  })
  await send({ type: 'confirm', runId: interrupted })
  await expect.poll(() => model.calls).toEqual(['report', 'hold'])
  await approve('report')
  assert.equal((await read(runId)).status, 'queued')
  assert.deepEqual((await read(runId)).progress.join.attempts, [])
  await restart()
  const paused = await read(runId)
  assert.equal(paused.status, 'paused')
  assert.equal(paused.progress.report.attempts[0].decision, 'approved')
  assert.deepEqual(paused.progress.join.attempts, [])
  const uncertain = await read(interrupted)
  assert.equal(uncertain.progress.wait.status, 'uncertain')
  assert.ok(uncertain.progress.wait.attempts[0].engineId)
  await assert.rejects(send({ type: 'resume', runId: interrupted }), /不可恢复/)
  assert.equal((await read(interrupted)).status, 'uncertain')
  await send({ type: 'resume', runId })
  await expect.poll(async () => (await read(runId)).status).toBe('completed')
  const finished = await read(runId)
  assert.equal(finished.progress.fixed.reused, true)
  assert.equal(finished.progress.join.attempts.length, 1)
  assert.deepEqual(finished.progress.join.attempts[0].output, { fixed: 7, report: 'LOCAL_REPORT' })
  assert.deepEqual(model.calls, ['report', 'hold'])
  assert.equal((await read(interrupted)).progress.wait.attempts.length, 1)
  console.log('T06 restored', runId, 'T07 uncertain', interrupted)
  await page.getByRole('button', { name: /^Interrupted v1/ }).click()
  await expect(button('Retry after verification')).toBeDisabled()
  await page.screenshot({ path: app.cwd + '/uncertain.png' })
  await button('Overview').click()
  await editorAndReader(page, app.cwd, sessionId, model)
  page = await checkTemplates(app, page, model, sessionId)
  await checkLimits(page, sessionId)
  await retryAndReview(app, page, model, sessionId)
} catch (error) {
  if (page && !page.isClosed()) console.error((await page.locator('body').ariaSnapshot()).slice(-2000))
  throw error
} finally {
  await app?.close()
  model.close()
}
