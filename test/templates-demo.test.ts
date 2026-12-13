import { expect, it } from 'vitest'
import { demo } from '../src/templates'
import type { Report } from '../src/model'

it.each(['zh', 'en'] as const)(
  'presents a sourced %s comparison without access to a gateway or model',
  (lang) => {
    const [run] = demo(lang).runs
    expect(run.definition.template).toBe('research')
    expect(run.events[0].message).toMatch(/离线|offline/i)
    const review = run.definition.stages.find((s) => s.approval)!
    expect(run.progress[review.id].status).toBe('review')
    const output = run.progress[review.id].attempts[0].output as Report
    expect(output.markdown).toMatch(/## [^\n]+\n\n\|/)
    expect(output.markdown).toContain(lang === 'zh' ? '水合' : 'hydration')
    expect(output.chart?.labels).toEqual(['React', 'Vue', 'Svelte'])
    const branches = review.dependsOn.map((id) => run.progress[id].attempts[0])
    expect(branches.every((a) => a.status === 'completed' && a.logs.length)).toBe(true)
    expect(output.sources).toEqual(branches.flatMap((a) => (a.output as Report).sources))
    expect(output.chart?.values).toEqual(branches.map((a) => (a.output as Report).sources!.length))
    for (const source of output.sources!) expect(new URL(source.url).protocol).toBe('https:')
  },
)

it.each(['zh', 'en'] as const)(
  'shows why the %s paper was rejected, what changed and which version awaits review',
  (lang) => {
    const [, paper] = demo(lang).runs
    const draft = paper.definition.stages.find((s) => s.approval)!
    const [original, revision] = paper.progress[draft.id].attempts
    expect(original.decision).toBe('rejected')
    expect(original.feedback).toMatch(/表 2|Table 2/)
    expect(revision.status).toBe('review')
    expect(revision.digest).not.toBe(original.digest)
    expect(revision.output).toMatchObject({
      chart: { values: [27.3, 28.4], unit: 'BLEU' },
      markdown: expect.stringContaining('1.1'),
    })
    expect((revision.output as Report).sources?.length).toBeGreaterThan(
      (original.output as Report).sources!.length,
    )
    expect(paper.progress[paper.definition.stages.at(-1)!.id].attempts).toHaveLength(0)
  },
)

it.each(['zh', 'en'] as const)(
  'keeps a single pending %s checklist across the simulated restart and reuses both branches',
  (lang) => {
    const [, , compliance] = demo(lang).runs
    const review = compliance.definition.stages.find((s) => s.approval)!
    expect(review.dependsOn.filter((id) => compliance.progress[id].reused)).toHaveLength(2)
    const checklist = compliance.progress[review.id]
    expect(checklist.status).toBe('review')
    expect(checklist.attempts).toHaveLength(1)
    const [item] = checklist.attempts
    expect((item.output as Report).markdown).toMatch(/人工|human/)
    expect(compliance.events.filter((e) => e.message.includes(item.digest!))).toHaveLength(2)
    expect(compliance.events.at(-1)?.message).toMatch(/模拟|simulat/i)
  },
)

it('keeps a separate parallel run with three active branches and no early report', () => {
  const snapshot = demo('zh')
  const active = snapshot.runs.find((run) => run.status === 'running')!
  const branches = active.definition.stages.filter((s) => !s.dependsOn.length)
  expect(branches).toHaveLength(3)
  for (const branch of branches) {
    const { status, attempts } = active.progress[branch.id]
    expect(status).toBe('running')
    expect(attempts[0].logs.length).toBeGreaterThan(0)
    expect(attempts[0].output).toBeUndefined()
  }
  expect(active.progress[active.definition.stages.find((s) => s.approval)!.id].attempts).toHaveLength(0)
  const ids = snapshot.runs.map((run) => run.id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(demo('en').runs.map((run) => run.id)).toEqual(ids)
  active.limits.parallel = 0
  expect(demo('zh').limits.parallel).toBe(3)
})
