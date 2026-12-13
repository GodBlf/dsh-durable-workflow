import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { rpc } from './host.mjs'

// Take scripts directly from the installed client, including its structured agent schema.
export async function checkTemplates(app, page, model, sessionId) {
  for (const [name, stage, expectedCalls] of [
    ['Open-source research', 'report', 4],
    ['AI paper assistant', 'draft', 3],
    ['Product compliance', 'review', 3],
  ]) {
    const button = (name) => page.getByRole('button', { name, exact: true })
    const before = model.reports.length
    await button('Overview').click()
    await page.getByText(name, { exact: true }).first().click()
    await button('Save & run').click()
    await page.getByRole('combobox', { name: 'Session' }).selectOption(sessionId)
    await button('Review run').click()
    await button('Confirm and run').click()
    const runId = (await rpc(page)).runs.find((r) => r.definition.name === name).id
    const read = async () => (await rpc(page)).runs.find((r) => r.id === runId)
    const waitFor = async (status) => {
      await expect
        .poll(
          async () => {
            const run = await read()
            if (['failed', 'uncertain'].includes(run.status)) {
              throw Error(JSON.stringify(run.events.slice(-3)))
            }
            return run.status
          },
          { timeout: 15000 },
        )
        .toBe(status)
      return (await read()).progress[stage].attempts.at(-1)
    }
    let result = await waitFor('review')
    const decide = (type, feedback) =>
      rpc(page, { type, runId, stage, attempt: result.number, digest: result.digest, feedback })
    if (stage === 'report') {
      assert.deepEqual(result.output.chart.values, [1, 1, 1])
      assert.equal(result.output.sources.length, 3)
    } else if (stage === 'draft') {
      await decide('reject', 'Add table evidence')
      result = await waitFor('review')
      assert.equal(result.number, 2)
      assert.match(result.output.markdown, /Table 2/)
    } else {
      assert.match(result.output.markdown, /human review/)
      await app.stop()
      await page.close()
      page = await app.start()
      await button('Workflows').click()
      assert.equal((await read()).status, 'paused')
      await rpc(page, { type: 'resume', runId })
      assert.deepEqual(await waitFor('review'), result)
      assert.equal((await read()).progress.rules.reused, true)
    }
    await decide('approve')
    await waitFor('completed')
    assert.deepEqual((await read()).progress.publish.attempts[0].output, result.output)
    assert.equal(model.reports.length - before, expectedCalls)
    console.log('Template', name, runId, 'structured calls', expectedCalls)
  }
  return page
}
