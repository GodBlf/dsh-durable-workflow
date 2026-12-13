import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { rpc } from './host.mjs'

export async function editorAndReader(page, cwd, sessionId, model) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = (name) => page.screenshot({ path: cwd + '/' + name + '.png', animations: 'disabled' })
  const before = await rpc(page)
  await button('Offline demo').click()
  await page.getByRole('button', { name: /^Open-source research v1.*Review/ }).click()
  await button('View artifact').waitFor()
  await shot('offline-run')
  await button('View artifact').click()
  await expect(page.getByRole('heading', { name: 'Rendering a documentation site' })).toBeVisible()
  await expect(page.getByText('Offline example · Read only')).toBeVisible()
  await expect(page.getByRole('table').first()).toBeVisible()
  await shot('offline-report')
  await button('Exit demo').click()
  assert.deepEqual(await rpc(page), before)
  await button('New workflow').click()
  await button('Save & run').waitFor()
  await shot('editor')
  await button('Save draft').click()
  const find = page.getByPlaceholder('Search workflows')
  await find.fill('My workflow')
  await shot('library')
  await page.getByRole('button', { name: /^My workflow .*v1/ }).click()
  await button('Save & run').click()
  await page.getByRole('combobox', { name: 'Session' }).selectOption(sessionId)
  await button('Review run').click()
  await button('Confirm and run').waitFor()
  await shot('confirm')
  await button('Confirm and run').click()
  await button('View artifact').waitFor()
  await shot('completed')
  const first = (await rpc(page)).runs.find((run) => run.definition.name === 'My workflow')
  assert.equal(first.status, 'completed')
  assert.equal(first.definition.version, 2)
  assert.equal(first.sessionId, sessionId)
  assert.deepEqual(first.progress.start.attempts[0].output, { topic: 'First run' })
  console.log('Offline report and Web editor', first.id)

  await button('Overview').click()
  await button('Ask AI').click()
  await page.getByPlaceholder('Describe your workflow…').fill('REQUEST_DRAFT')
  model.draft()
  await button('Continue in chat').click()
  const input = page.getByRole('textbox', { name: /Describe what|Message or run/ })
  await expect(input).toContainText('REQUEST_DRAFT')
  await input.press('Enter')
  await expect.poll(async () => (await rpc(page)).definitions[0].name).toBe('Local draft')
  await button('Workflows').click()
  await button('Library').click()
  await page.getByRole('button', { name: /^Local draft .*v1/ }).click()
  await page.getByRole('textbox', { name: 'Workflow name' }).fill('Edited draft')
  await button('Save draft').click()
  await page.getByRole('button', { name: /^Edited draft .*v2/ }).waitFor()
  const snapshot = await rpc(page)
  const [edited, original] = snapshot.definitions
  assert.equal(edited.id, original.id)
  assert.ok(model.results.at(-1).includes(original.id))
  const [stage] = edited.stages
  for (const [change, diagnostic] of [
    [{ dependsOn: [stage.id] }, /环路/],
    [{ dependsOn: ['missing'] }, /缺失依赖/],
    [{ script: 'return (' }, /语法/],
  ]) {
    const { definition } = await rpc(page, {
      type: 'save',
      draft: {
        name: 'Invalid',
        inputs: {},
        stages: [{ ...stage, ...change }],
      },
    })
    await assert.rejects(
      rpc(page, { type: 'request', id: definition.id, version: 1, requestId: definition.id, sessionId }),
      diagnostic,
    )
  }
  assert.deepEqual((await rpc(page)).runs, snapshot.runs)
  console.log('T02 draft, library and validation', original.id)
}
