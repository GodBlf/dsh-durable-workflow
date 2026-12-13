import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import type { Data, Report, Stage } from '../src/model'
import { templates } from '../src/templates'

// dsh runs each script as the body of an async function. Supply controlled
// structured replies at the documented agent() boundary, with no host or I/O.
async function execute(
  stage: Stage,
  inputs: Data,
  reply: (prompt: string) => Report | null,
  args: Data = {},
) {
  return runInNewContext(`(async () => {\n${stage.script}\n})()`, {
    args: { ...inputs, inputs, upstream: {}, ...args },
    agent: async (prompt: string, opts: { schema?: object }) => {
      const result = reply(prompt)
      return result && !opts.schema ? JSON.stringify(result) : result
    },
    log() {},
  }) as Promise<Report>
}

it('compares three replacement projects using only the sources in their parallel reports', async () => {
  const [research] = templates('en')
  const projects = ['Astro', 'Solid', 'Qwik']
  const inputs = { ...research.inputs, projects }
  const branches = research.stages.filter((s) => !s.dependsOn.length)
  expect(branches).toHaveLength(3)
  const upstream: Data = {}
  for (const [i, branch] of branches.entries()) {
    upstream[branch.id] = await execute(branch, inputs, (prompt) => {
      expect(prompt).toContain(projects[i])
      const sources = Array.from({ length: i + 1 }, (_, n) => ({
        label: 'Guide',
        url: `https://example.org/${projects[i]}/${n}`,
      }))
      return { title: projects[i], markdown: `Finding-${i}`, sources }
    })
  }
  const review = research.stages.find((s) => s.approval)!
  expect(review.dependsOn.sort()).toEqual(Object.keys(upstream).sort())
  const result = await execute(
    review,
    inputs,
    (prompt) => {
      for (const finding of ['Finding-0', 'Finding-1', 'Finding-2']) expect(prompt).toContain(finding)
      return { title: 'SSR', markdown: 'Comparison [1]', sources: [] }
    },
    { upstream },
  )
  expect(result.sources).toHaveLength(6)
  expect(result.chart).toMatchObject({ labels: projects, values: [1, 2, 3] })
})

it('stops on invalid project input or a failed child, and marks missing evidence without charting it', async () => {
  const [research] = templates('zh')
  const branch = research.stages[0]
  await expect(execute(branch, { projects: ['React'] }, () => null)).rejects.toThrow(/三个/)
  await expect(execute(branch, research.inputs, () => null)).rejects.toThrow(/智能体/)
  const missing = { title: '未能核实', markdown: '缺乏官方材料', sources: [] }
  const review = research.stages.find((s) => s.approval)!
  const upstream = Object.fromEntries(review.dependsOn.map((id) => [id, missing]))
  const result = await execute(review, research.inputs, () => missing, { upstream })
  expect(result.chart).toBeUndefined()
  expect(result.markdown).toContain('可比')
})

it('uses prior work and review feedback for a sourced revision and delivers exactly the reviewed paper', async () => {
  const [, paper] = templates('en')
  const review = paper.stages.find((s) => s.approval)!
  const inputs = { ...paper.inputs, question: 'How did the fine-tuned model compare?' }
  const cited = { label: 'Primary results', url: 'https://example.org/evidence' }
  const notes = { title: 'Notes', markdown: 'Source extracts', sources: [cited] }
  const evidence = paper.stages.find((s) => !s.dependsOn.length)!
  const upstream = { [evidence.id]: await execute(evidence, inputs, () => notes) }
  const previous = await execute(
    review,
    inputs,
    () => ({ title: 'Summary', markdown: 'Too general', sources: [] }),
    { upstream },
  )
  const feedback = 'Add a citation to table 2'
  const revision = await execute(
    review,
    inputs,
    (prompt) => {
      for (const text of [inputs.question, feedback, previous.markdown, cited.url])
        expect(prompt).toContain(text)
      return { title: 'Revised summary', markdown: 'Table 2 [1]', sources: [cited] }
    },
    { upstream, previous, feedback },
  )
  expect(revision.sources).toEqual([cited])
  const deliver = paper.stages.find((s) => s.dependsOn.includes(review.id))!
  expect(await execute(deliver, inputs, () => null, { upstream: { [review.id]: revision } })).toEqual(
    revision,
  )
})

it('combines product facts and rules into a checklist that expressly reserves the decision for a person', async () => {
  const [, , compliance] = templates('zh')
  const upstream: Data = {}
  const review = compliance.stages.find((s) => s.approval)!
  for (const [i, id] of review.dependsOn.entries()) {
    const stage = compliance.stages.find((s) => s.id === id)!
    upstream[id] = await execute(stage, compliance.inputs, () => ({
      title: stage.name,
      markdown: i ? '所适用的条款' : '记录邮箱',
      sources: [],
    }))
  }
  const result = await execute(
    review,
    compliance.inputs,
    (prompt) => {
      expect(prompt).toContain('记录邮箱')
      expect(prompt).toContain('所适用的条款')
      return { title: '待补证据', markdown: '需核实保存期限。', sources: [] }
    },
    { upstream },
  )
  expect(result.markdown).toContain('人工')
  expect(result.markdown).toContain('需核实保存期限')
  expect(compliance.stages.at(-1)?.dependsOn).toEqual([review.id])
})

it('refuses blank or non-web citations before they can count as chart evidence', async () => {
  const [research] = templates('en')
  const branch = research.stages[0]
  for (const source of [
    { label: '', url: 'https://example.org' },
    { label: 'Guide', url: 'about:blank' },
  ]) {
    await expect(
      execute(branch, research.inputs, () => ({
        title: 'Report',
        markdown: 'Evidence [1]',
        sources: [source],
      })),
    ).rejects.toThrow(/source/i)
  }
})
