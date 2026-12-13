import {
  defaults,
  type Attempt,
  type Definition,
  type Draft,
  type Report,
  type Run,
  type Snapshot,
} from './model'
import { complianceReports, paperReports, projectReports } from './templates-reports'

type Translate = (zh: string, en: string) => string
const base = Date.UTC(2026, 11, 12, 16, 30)

// Fixed offsets keep the parallel branches and their timeline in sync across reloads.
// These are read-only examples. Only the host creates real checkpoint digests.
function scenario(definition: Definition, t: Translate, id: string, minutes: number) {
  const createdAt = base + minutes * 60000
  const time = (seconds: number) => createdAt + seconds * 1000
  const run: Run = {
    id: 'demo-' + id,
    definition,
    sessionId: 'demo-offline',
    limits: { ...defaults },
    createdAt,
    updatedAt: createdAt,
    status: 'review',
    events: [],
    progress: Object.fromEntries(definition.stages.map((s) => [s.id, { status: 'pending', attempts: [] }])),
  }

  function event(seconds: number, message: string, stage?: string) {
    run.events.push({ at: time(seconds), message, ...(stage && { stage }) })
    run.updatedAt = Math.max(run.updatedAt, time(seconds))
  }
  event(0, t('离线模拟 · 已确认本次输入和工作流定义', 'Offline simulation · Inputs and workflow confirmed'))

  function attempt(stage: string, start: number, logs: string[], end: number, output: Report) {
    const progress = run.progress[stage]
    const name = definition.stages.find((s) => s.id === stage)!
    const number = progress.attempts.length + 1
    const status = name.approval ? 'review' : 'completed'
    const item: Attempt = {
      number,
      startedAt: time(start),
      status,
      logs,
      endedAt: time(end),
      output,
      digest: `demo-v${number}-${id}-${stage}`,
    }
    progress.attempts.push(item)
    progress.status = status
    event(start, name.name + t(' · 开始执行', ' · Started'), stage)
    event(
      end,
      name.name +
        ' · V' +
        number +
        (name.approval ? t(' 等待人工审核', ' awaiting human review') : t(' 已保存检查点', ' saved')),
      stage,
    )
    return item
  }
  return { run, event, attempt, time }
}

function research(definition: Definition, t: Translate) {
  const { run, attempt } = scenario(definition, t, 'research', 0)
  const { react, vue, svelte, report } = projectReports(t)
  attempt(
    'projectA',
    1,
    [
      t('读取 React 服务端渲染文档', 'Read React server rendering docs'),
      t('核对流式输出、占位内容与 hydrateRoot', 'Checked streaming, fallbacks and hydrateRoot'),
    ],
    68,
    react,
  )
  attempt(
    'projectB',
    1,
    [
      t('读取 Vue 的 SSR 指南和 API 文档', 'Read the Vue SSR guide and API docs'),
      t('记录请求隔离与水合条件', 'Recorded per-request isolation and hydration conditions'),
    ],
    54,
    vue,
  )
  attempt(
    'projectC',
    1,
    [
      t('查找 Svelte 组件 API', 'Read the Svelte component API'),
      t('核对 render 与 hydrate 的参数', 'Checked the inputs to render and hydrate'),
    ],
    39,
    svelte,
  )
  attempt(
    'report',
    69,
    [
      t('合并三个分支的六份资料，统一引用编号', 'Merged six references and aligned citations'),
      t('按来源链接计数，保留待实测项', 'Counted links and noted outstanding measurements'),
    ],
    103,
    report,
  )
  return run
}

function paper(definition: Definition, t: Translate) {
  const { run, attempt, event, time } = scenario(definition, t, 'paper', -30)
  const { evidence, draft, revision } = paperReports(t)
  attempt(
    'evidence',
    1,
    [
      t('读取论文摘要与实验表格', 'Read the abstract and experimental tables'),
      t('提取表 2 中的 EN-DE 指标', 'Extracted EN-DE results from Table 2'),
    ],
    42,
    evidence,
  )
  const original = attempt(
    'draft',
    43,
    [
      t('整理摘要中的主要发现', 'Summarized abstract findings'),
      t('提交初版简报，附摘要链接', 'Submitted a first draft with the abstract link'),
    ],
    69,
    draft,
  )
  original.feedback = t(
    '请补上原文表 2 的链接，列出两个版本的英译德成绩和分差。不要把一个任务的结果推广到所有语种。',
    'Link to Table 2. Show both English-to-German scores and their difference. Limit the claim to that translation task.',
  )
  original.decision = 'rejected'
  original.decidedAt = time(137)
  event(
    137,
    t('驳回 V1 · 请补充原文表格和分差', 'V1 rejected · Cite the table and calculate the gap'),
    'draft',
  )
  attempt(
    'draft',
    138,
    [
      t('根据反馈复核表 2 的同列结果', 'Checked the same column in Table 2 against feedback'),
      t('补上 1.1 BLEU 的计算与适用范围', 'Added the 1.1 BLEU calculation and scope'),
    ],
    171,
    revision,
  )
  return run
}

function compliance(definition: Definition, t: Translate) {
  const { run, attempt, event } = scenario(definition, t, 'compliance', -90)
  const { inventory, rules, review } = complianceReports(t)
  attempt(
    'inventory',
    1,
    [
      t('读取 Atlas 订阅页描述', 'Read the Atlas signup description'),
      t('区分已知字段与缺少的保存规则', 'Separated known fields from missing retention rules'),
    ],
    27,
    inventory,
  )
  attempt(
    'rules',
    1,
    [
      t('定位 EUR-Lex 法规原文', 'Located the regulation on EUR-Lex'),
      t('记录第 5、6、13 条的核对范围', 'Recorded the scope of Articles 5, 6 and 13'),
    ],
    46,
    rules,
  )
  const item = attempt(
    'review',
    47,
    [
      t('将产品事实与条款逐一对照', 'Matched product facts against each article'),
      t('列出责任人和待补材料，保留人工判断', 'Listed owners and missing evidence for human review'),
    ],
    86,
    review,
  )
  const checkpoint = run.id + ' · ' + item.digest + t(' · 模拟调用 3 次', ' · 3 simulated calls')
  event(87, t('重启前', 'Before restart') + ' · ' + checkpoint, 'review')
  event(106, t('模拟宿主重启，等待用户恢复', 'Simulated host restart · Waiting for user to resume'))
  event(608, t('用户恢复原运行，沿用原会话', 'User resumed the run in its original session'))
  for (const stage of ['inventory', 'rules']) {
    run.progress[stage].reused = true
    event(609, t('复用 V1 检查点', 'Reused V1 checkpoint'), stage)
  }
  event(610, t('恢复后仍待人工审核', 'After resume · Awaiting human review') + ' · ' + checkpoint, 'review')
  return run
}

function parallel(definition: Definition, t: Translate) {
  const { run, event, time } = scenario(definition, t, 'parallel', -120)
  run.status = 'running'
  const messages = [
    t('正在查阅 React 的流式渲染示例', 'Reading React streaming examples'),
    t('正在核对 Vue 的请求隔离条件', 'Checking Vue request isolation'),
    t('正在查阅 Svelte 的水合接口', 'Reading the Svelte hydration API'),
  ]
  definition.stages
    .filter((s) => !s.dependsOn.length)
    .forEach(({ id }, i) => {
      run.progress[id] = {
        status: 'running',
        attempts: [{ number: 1, startedAt: time(1), status: 'running', logs: [messages[i]] }],
      }
      event(1, messages[i], id)
    })
  return run
}

export function offline(drafts: Draft[], t: Translate): Snapshot {
  const definitions = drafts.map((draft) => ({
    ...draft,
    id: 'demo-def-' + draft.template,
    version: 1,
    createdAt: base - 86400000,
  }))
  // These frozen inputs allow the projection view to label each branch by project.
  const projects = definitions[0].inputs.projects as string[]
  projects.forEach((name, i) => {
    definitions[0].stages[i].name = name + t(' 调研', ' research')
  })
  const runs = [
    research(definitions[0], t),
    paper(definitions[1], t),
    compliance(definitions[2], t),
    parallel(definitions[0], t),
  ]
  for (const run of runs) run.events.sort((a, b) => a.at - b.at)
  return { definitions, runs, limits: { ...defaults } }
}
