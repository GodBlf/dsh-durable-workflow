import { lazy, Suspense, useEffect, useRef, useState, useMemo, useCallback } from 'react'
import {
  Workflow,
  Layers,
  LayoutGrid,
  Settings2,
  PlayCircle,
  X,
  ChevronRight,
  Plus,
  ArrowUpRight,
  Sparkles,
  Search,
  FileCheck2,
  ArrowRight,
  Box,
  BookOpenText,
  ShieldCheck,
  Inbox,
  History,
  CircleDot,
  RotateCw,
} from 'lucide-react'
import {
  defaults,
  type Definition,
  type Draft,
  type Snapshot,
  type Gateway,
  type Run,
  type UiProps,
  type Status,
  type Stage,
  type Action,
} from '../model'
import { demo, templates } from '../templates'
import css from './App.module.css'

// dsh fetches sibling client chunks via its module loader. The offline preview
// and component tests use the ordinary imports and need no host connection.
declare const __loadPanel: undefined | (<T>(file: string) => Promise<T>)
const Editor = lazy(async () => {
  const module =
    typeof __loadPanel === 'function'
      ? await __loadPanel<typeof import('./Editor')>('./client.editor.js')
      : await import('./Editor')
  return { default: module.Editor }
})
const RunView = lazy(async () => {
  const module =
    typeof __loadPanel === 'function'
      ? await __loadPanel<typeof import('./RunView')>('./client.runview.js')
      : await import('./RunView')
  return { default: module.RunView }
})
const Artifact = lazy(async () => {
  const module =
    typeof __loadPanel === 'function'
      ? await __loadPanel<typeof import('./Artifact')>('./client.artifact.js')
      : await import('./Artifact')
  return { default: module.Artifact }
})
type Page = 'home' | 'library' | 'editor' | 'run' | 'artifact'
type Props = UiProps & {
  gateway: Gateway
  sessions: { id: string; name: string }[]
  compose?: (prompt: string) => void
  preview?: boolean
}
function statusText(state: Status, zh: boolean) {
  const words: Record<Status, [string, string]> = {
    review: ['待审核', 'Review'],
    pending: ['待确认', 'Confirm'],
    uncertain: ['待核查', 'Check'],
    completed: ['已完成', 'Done'],
    paused: ['待恢复', 'Paused'],
    running: ['运行中', 'Running'],
    cancelled: ['已取消', 'Cancelled'],
    failed: ['失败', 'Failed'],
    queued: ['排队中', 'Queued'],
  }
  return words[state][zh ? 0 : 1]
}
function pendingTasks(r: Run): { run: Run; state: Status; stage?: Stage }[] {
  if (r.status === 'pending' || r.status === 'paused')
    return [{ run: r, state: r.status as Status, stage: undefined }]
  return r.definition.stages
    .filter((s) =>
      (r.needsRecovery ? ['uncertain'] : ['review', 'uncertain', 'failed']).includes(r.progress[s.id].status),
    )
    .map((stage) => ({ run: r, state: r.progress[stage.id].status, stage }))
}
const attention = (r: Run) => pendingTasks(r).length > 0
export function App({ gateway, lang, dark, sessions, compose, preview }: Props) {
  const zh = lang === 'zh',
    t = (cn: string, en: string) => (zh ? cn : en)
  const [offline, setOffline] = useState(!!preview)
  const [snapshot, setSnapshot] = useState<Snapshot>({ runs: [], definitions: [], limits: defaults })
  const [page, setPage] = useState<Page>('home')
  const [error, setError] = useState('')
  const [modal, setModal] = useState<'settings' | 'request' | 'confirm' | 'compose' | null>(null)
  const [runId, selectRun] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'todo' | 'running' | 'completed'>('all')
  const [busy, setBusy] = useState(false)
  const [edit, startEdit] = useState<{ draft: Draft; id?: string }>()
  const [target, setTarget] = useState<Definition>()
  const [stage, selectStage] = useState('')
  const counter = useRef(0),
    requestKey = useRef('')
  const read = useCallback(async () => {
    const n = ++counter.current
    const data = await gateway.read()
    if (n === counter.current) setSnapshot(data)
  }, [gateway])
  useEffect(() => {
    if (offline) return
    let stopped = false,
      timer: ReturnType<typeof setTimeout>
    async function update() {
      try {
        if (!document.hidden) await read()
      } catch (e) {
        if (!stopped) setError(String(e))
      }
      if (!stopped) timer = setTimeout(update, 1600)
    }
    void update()
    return () => {
      stopped = true
      clearTimeout(timer)
      counter.current++
    }
  }, [read, offline])
  const data = useMemo(() => (offline ? demo(lang) : snapshot), [lang, offline, snapshot])
  const suggestions = useMemo(() => templates(lang), [lang])
  const runs = [...data.runs].sort((a, b) => b.updatedAt - a.updatedAt)
  const run = runs.find((r) => r.id === runId)
  const definitions = [...data.definitions].sort((a, b) => b.createdAt - a.createdAt)
  const open = (next: Page) => {
    setPage(next)
    setError('')
    setModal(null)
    setSearch('')
  }
  const switchMode = () => {
    open('home')
    setFilter('all')
    setOffline(!offline)
  }
  const view = (r: Run, focus = '') => {
    selectStage(focus)
    selectRun(r.id)
    open('run')
  }
  const editDraft = (draft: Draft, id?: string) => {
    startEdit({ draft, id })
    open('editor')
  }
  const create = () =>
    editDraft({
      name: t('我的工作流', 'My workflow'),
      inputs: { topic: t('首次运行', 'First run') },
      stages: [
        { id: 'start', name: t('整理输入', 'Prepare inputs'), dependsOn: [], script: 'return args.inputs' },
      ],
    })
  async function send(action: Action) {
    if (offline) throw Error(t('演示数据只读', 'Read-only demo'))
    setError('')
    setBusy(true)
    try {
      const res = await gateway.send(action)
      await read()
      return res
    } catch (e) {
      setError(String(e))
      throw e
    } finally {
      setBusy(false)
    }
  }
  const act = async (a: Action) => {
    await send(a)
  }
  const toggle = (action: () => Promise<void>) => {
    void action().catch((e) => setError(String(e)))
  }
  async function save(draft: Draft, start: boolean) {
    const { definition } = await send({ type: 'save', draft, id: edit?.id })
    if (!definition) throw Error('Missing saved definition')
    startEdit({ draft, id: definition.id })
    if (!start) {
      open('library')
      return
    }
    setTarget(definition)
    requestKey.current = crypto.randomUUID()
    setModal('request')
  }
  async function request(sessionId: string) {
    if (!target || !sessionId) return
    const result = await send({
      type: 'request',
      id: target.id,
      version: target.version,
      requestId: requestKey.current,
      sessionId,
    })
    if (result.runId) {
      selectStage('')
      selectRun(result.runId)
      open('run')
      setModal('confirm')
    }
  }
  const setup = { lang, dark }
  const label = t('工作流', 'Workflows')
  const priority = (state: Status) => (state === 'uncertain' ? 0 : state === 'review' ? 1 : 2)
  const tasks = runs.flatMap(pendingTasks).sort((a, b) => priority(a.state) - priority(b.state))
  const rows = runs.filter(
    (r) => filter === 'all' || (filter === 'todo' ? attention(r) : r.status === filter),
  )
  const matches = (d: Draft) =>
    [d.name, d.description].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  const versions = definitions.filter(matches)
  const opts: Record<keyof typeof defaults, string> = {
    workflows: t('同时执行的工作流', 'Concurrent runs'),
    parallel: t('并行阶段', 'Parallel stages'),
    calls: t('每阶段调用次数', 'Calls per stage'),
    timeoutMinutes: t('阶段超时（分钟）', 'Timeout in minutes'),
    retries: t('自动重试次数', 'Automatic retries'),
    revisions: t('修改轮次上限', 'Revision limit'),
  }
  const counts = [
    ['all', t('全部运行', 'All runs'), runs.length],
    ['todo', t('待处理', 'Needs attention'), runs.filter(attention).length],
    ['running', t('运行中', 'Running'), runs.filter((r) => r.status === 'running').length],
    ['completed', t('已完成', 'Completed'), runs.filter((r) => r.status === 'completed').length],
  ] as const
  return (
    <div className={css.app} data-dark={dark} lang={lang}>
      <header className={css.bar}>
        <div className={css.brand}>
          <Workflow size={22} />
          {label}
        </div>
        <button className={page === 'home' ? css.active : ''} onClick={() => open('home')}>
          <LayoutGrid size={16} />
          {t('工作台', 'Overview')}
        </button>
        <button className={page === 'library' ? css.active : ''} onClick={() => open('library')}>
          <Layers size={16} />
          {t('工作流库', 'Library')}
        </button>
        <div className={css.grow} />
        {offline ? (
          <span className={css.demo}>
            <CircleDot size={14} />
            {t('离线演示', 'Offline demo')}
          </span>
        ) : null}
        {!preview && (
          <button onClick={switchMode}>
            {offline ? <X size={16} /> : <PlayCircle size={16} />}
            {offline ? t('退出演示', 'Exit demo') : t('离线演示', 'Offline demo')}
          </button>
        )}
        {!offline && (
          <button aria-label={t('运行设置', 'Run settings')} onClick={() => setModal('settings')}>
            <Settings2 size={18} />
          </button>
        )}
      </header>
      {error && !modal && (
        <div className={css.error} role="alert">
          {error}
          <button onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}
      <Suspense fallback={<div className={css.empty}>{t('正在加载…', 'Loading…')}</div>}>
        {(page === 'home' || page === 'library') && (
          <main className={css.scroll} key={page}>
            <div className={css.body}>
              <div className={css.heading}>
                <div>
                  <h1>{page === 'home' ? t('工作台', 'Overview') : t('工作流库', 'Workflow library')}</h1>
                  <p>
                    {offline
                      ? t(
                          '以下为预置的只读数据，不会调用模型或计入真实统计。',
                          'Sample data only. No model calls or changes to your runs.',
                        )
                      : page === 'home'
                        ? t(
                            '从模板开始，或继续上次的工作。',
                            'Start with a template or pick up a recent run.',
                          )
                        : t(
                            '查看已保存的定义版本，复用脚本与参数。',
                            'Explore versions and reuse your scripts.',
                          )}
                  </p>
                </div>
                {!offline && (
                  <div className={css.controls}>
                    {compose && (
                      <button className={css.plain} onClick={() => setModal('compose')}>
                        <Sparkles size={16} />
                        {t('AI 生成', 'Ask AI')}
                      </button>
                    )}
                    <button className={css.primary} onClick={create}>
                      <Plus size={17} />
                      {t('新建工作流', 'New workflow')}
                    </button>
                  </div>
                )}
              </div>
              {page === 'home' && !offline && tasks.length > 0 && (
                <section aria-label={t('需要处理', 'Action required')} className={css.inbox}>
                  <strong>
                    <Inbox size={16} />
                    {t('需要处理', 'Action required')} · {tasks.length}
                  </strong>
                  {tasks.map(({ run: r, state, stage }) => (
                    <button
                      key={r.id + stage?.id}
                      onClick={() => {
                        view(r, stage?.id)
                        if (state === 'review' && stage) {
                          open('artifact')
                        }
                        if (state === 'pending') setModal('confirm')
                      }}
                    >
                      <span>{statusText(state, zh)}</span>
                      <b>{r.definition.name}</b>
                      {stage && <small>{stage.name}</small>}
                      <ArrowUpRight size={15} />
                    </button>
                  ))}
                </section>
              )}
              <div className={css.section}>
                <h2>{t('精选模板', 'Featured templates')}</h2>
                {page === 'library' && (
                  <label className={css.search}>
                    <Search size={15} />
                    <input
                      value={search}
                      placeholder={t('搜索工作流', 'Search workflows')}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                )}
                {page === 'home' && (
                  <button className={css.link} onClick={() => open('library')}>
                    {t('查看工作流库', 'View library')}
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>
              <div className={css.grid}>
                {suggestions.map((d, i) => {
                  if (!matches(d)) return null
                  const Icon = [Box, BookOpenText, ShieldCheck][i]
                  return (
                    <button
                      key={d.template}
                      className={css.card}
                      data-kind={i}
                      onClick={() => {
                        if (!offline) return editDraft(d)
                        const example = data.runs.find((r) => r.definition.template === d.template)
                        if (example) view(example)
                      }}
                    >
                      <div className={css.art}>
                        <Art kind={i} />
                        <span>
                          <Icon size={19} />
                        </span>
                      </div>
                      <div className={css.cardBody}>
                        <strong>
                          {d.name}
                          <ArrowUpRight size={16} />
                        </strong>
                        <p>{d.description}</p>
                        <div className={css.meta}>
                          <Workflow size={14} />
                          {d.stages.length}
                          {t(' 个阶段', ' stages')}
                          <i />
                          <FileCheck2 size={14} />
                          {t('人工审核', 'Human review')}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
              {page === 'home' ? (
                <>
                  <div className={css.section}>
                    <h2>{t('最近运行', 'Recent runs')}</h2>
                    {!offline && (
                      <button
                        className={css.link}
                        onClick={() => toggle(read)}
                        aria-label={t('刷新', 'Refresh')}
                      >
                        <RotateCw size={15} />
                      </button>
                    )}
                  </div>
                  <div className={css.filters}>
                    {counts.map(([key, name, num]) => (
                      <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                        {name}
                        <b>{num}</b>
                      </button>
                    ))}
                  </div>
                  <div className={css.list}>
                    {!rows.length && (
                      <div className={css.empty}>
                        <Inbox />
                        {t('暂无运行记录', 'No runs to show')}
                      </div>
                    )}
                    {rows.map((r) => (
                      <button key={r.id} className={css.row} onClick={() => view(r)}>
                        <span className={css.mini}>
                          <Workflow size={17} />
                        </span>
                        <div className={css.rowTitle}>
                          <strong>{r.definition.name}</strong>
                          <small>
                            v{r.definition.version} · {r.id.slice(0, 8)}
                          </small>
                        </div>
                        <span className={css.track} aria-label={t('阶段进度', 'Stage progress')}>
                          {r.definition.stages.map((s) => (
                            <i key={s.id} data-state={r.progress[s.id]?.status} />
                          ))}
                        </span>
                        <span className={css.pill} data-state={r.status}>
                          {statusText(r.status, zh)}
                        </span>
                        <time>
                          {new Date(r.updatedAt).toLocaleString(zh ? 'zh-CN' : 'en-GB', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          })}
                        </time>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className={css.section}>
                    <h2>{t('已保存版本', 'Saved versions')}</h2>
                  </div>
                  <div className={css.list}>
                    {versions.length === 0 && (
                      <div className={css.empty}>
                        <History />
                        {t('没有找到已保存版本', 'No saved versions found')}
                      </div>
                    )}
                    {versions.map((d) => (
                      <button
                        key={d.id + d.version}
                        className={css.row}
                        onClick={() => {
                          if (offline) {
                            const r = runs.find((r) => r.definition.id === d.id)
                            if (r) view(r)
                          } else {
                            const { version, id, createdAt, ...draft } = d
                            editDraft(draft, id)
                          }
                        }}
                      >
                        <span className={css.mini}>
                          <Layers size={18} />
                        </span>
                        <div className={css.rowTitle}>
                          <strong>{d.name}</strong>
                          <small>
                            {d.stages.length}
                            {t(' 个阶段', ' stages')}
                          </small>
                        </div>
                        <span>v{d.version}</span>
                        <time>{new Date(d.createdAt).toLocaleDateString()}</time>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </main>
        )}
        {page === 'editor' && edit && (
          <Editor {...setup} initial={edit.draft} onSave={save} onCancel={() => open('home')} />
        )}
        {page === 'run' && run && (
          <RunView
            {...setup}
            run={run}
            initialStage={stage}
            send={act}
            onBack={() => open('home')}
            onArtifact={(id) => {
              selectStage(id)
              open('artifact')
            }}
            onConfirm={() => setModal('confirm')}
            offline={offline}
          />
        )}
        {page === 'artifact' && run && (
          <Artifact
            {...setup}
            run={run}
            stageId={stage}
            onBack={() => open('run')}
            send={act}
            offline={offline}
          />
        )}
      </Suspense>
      {modal && (
        <Dialog close={() => setModal(null)} label={t('关闭', 'Close')}>
          {error && (
            <div className={css.error} role="alert">
              {error}
            </div>
          )}
          {modal === 'compose' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const text = new FormData(e.currentTarget).get('intent')
                compose?.(
                  t(
                    '请使用 durable_workflow 的 save 操作创建可编辑的工作流草稿。需求：',
                    'Use durable_workflow save to draft a workflow for: ',
                  ) + text,
                )
                setModal(null)
              }}
            >
              <h2>{t('AI 生成工作流', 'Draft with AI')}</h2>
              <p>
                {t(
                  '在聊天中发送需求。智能体保存草稿后，回到工作流库核对脚本。',
                  'Send the prompt in chat, then check the draft in the library.',
                )}
              </p>
              <textarea
                name="intent"
                required
                rows={5}
                placeholder={t('例如，并行调研三个开源项目，审核后生成对比报告。', 'Describe your workflow…')}
              />
              <button className={css.primary}>{t('前往聊天', 'Continue in chat')}</button>
            </form>
          )}
          {modal === 'settings' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const limits = { ...data.limits }
                const form = new FormData(e.currentTarget)
                for (const key of Object.keys(limits) as (keyof typeof defaults)[])
                  limits[key] = Number(form.get(key))
                toggle(async () => {
                  await send({ type: 'configure', limits })
                  setModal(null)
                })
              }}
            >
              <h2>{t('运行设置', 'Run settings')}</h2>
              <p>
                {t(
                  '工作流并发数全局生效，其余选项用于新运行。宿主限制优先。',
                  'Run capacity applies globally. Other settings affect new runs. Host limits take precedence.',
                )}
              </p>
              {Object.entries(opts).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    name={key}
                    required
                    defaultValue={data.limits[key as keyof typeof defaults]}
                    min={['retries', 'revisions'].includes(key) ? 0 : key === 'timeoutMinutes' ? 0.01 : 1}
                    step={key === 'timeoutMinutes' ? 'any' : 1}
                  />
                </label>
              ))}
              <button className={css.primary} disabled={busy}>
                {t('保存设置', 'Save settings')}
              </button>
            </form>
          )}
          {modal === 'request' && target && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const sid = String(new FormData(e.currentTarget).get('session'))
                toggle(() => request(sid))
              }}
            >
              <h2>{t('选择原会话', 'Select a session')}</h2>
              <p>
                {t(
                  '阶段将使用所选会话的工作目录与权限。',
                  'Stages inherit the session working directory and permissions.',
                )}
              </p>
              <select name="session" required aria-label={t('会话', 'Session')}>
                {sessions.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name} · {s.id.slice(0, 8)}
                  </option>
                ))}
              </select>
              {!sessions.length && (
                <p>
                  {t('请先在 dsh 中发送一条消息，创建可用的会话。', 'Send a message in a dsh session first.')}
                </p>
              )}
              <button className={css.primary} disabled={busy || !sessions.length}>
                {t('核对运行信息', 'Review run')}
              </button>
            </form>
          )}
          {modal === 'confirm' && run && (
            <div>
              <h2>{t('执行确认', 'Confirm execution')}</h2>
              <p>
                {run.definition.name} · v{run.definition.version} · {run.sessionId.slice(0, 12)}
              </p>
              <p>
                {t(
                  '请核对脚本及输入。脚本可能访问网络，任务通知也可能触发额外的模型调用。',
                  'Review scripts and inputs. Scripts can use the network. Job notifications may trigger extra model calls.',
                )}
              </p>
              <pre>{JSON.stringify(run.definition.inputs, null, 2)}</pre>
              {run.definition.stages.map((s) => (
                <details key={s.id}>
                  <summary>
                    {s.name}
                    {s.approval && t(' · 需人工审核', ' · Review required')}
                  </summary>
                  <pre>{s.script}</pre>
                </details>
              ))}
              <p>
                {Object.entries(opts)
                  .map(([k, name]) => name + ' ' + run.limits[k as keyof typeof defaults])
                  .join(' · ')}
              </p>
              <button
                className={css.primary}
                disabled={busy || run.status !== 'pending'}
                onClick={() =>
                  toggle(async () => {
                    await send({ type: 'confirm', runId: run.id })
                    setModal(null)
                  })
                }
              >
                {t('确认执行', 'Confirm and run')}
              </button>
            </div>
          )}
        </Dialog>
      )}
    </div>
  )
}

function Dialog({ close, label, children }: { close: () => void; label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    return () => ref.current?.close()
  }, [])
  return (
    <dialog ref={ref} className={css.modal} onCancel={close}>
      <button className={css.dismiss} aria-label={label} onClick={close}>
        <X size={18} />
      </button>
      {children}
    </dialog>
  )
}
function Art({ kind }: { kind: number }) {
  return (
    <svg viewBox="0 0 320 96" width="100%" height="100%" aria-hidden="true">
      <g fill="none" stroke="currentColor" opacity=".23">
        <path d="m10 65 95-47 169 81M70 99 300-10M220 55h40l38-19h36" />
        <circle cx="294" cy="36" r="3" fill="currentColor" />
      </g>
      <g transform="translate(204 48)" strokeWidth="1.4" stroke="currentColor" strokeLinejoin="round">
        {kind === 0 ? (
          [18, 0, -18].map((y, i) => (
            <g key={y} transform={'translate(0 ' + y + ')'}>
              <path d="M-46 0 0-22 46 0V7L0 29 -46 7Z" fill="currentColor" opacity={0.5 + i * 0.2} />
              <path d="M-46 0 0-22 46 0 0 22Z" fill="var(--art)" />
              <path d="m-19 0 19-9 19 9-19 9Z" fill="currentColor" opacity=".75" />
            </g>
          ))
        ) : kind === 1 ? (
          <g transform="rotate(-14)">
            <rect x="-16" y="-36" width="55" height="70" rx="6" fill="currentColor" opacity=".4" />
            <rect x="-27" y="-31" width="55" height="70" rx="6" fill="var(--art)" />
            <path d="M-17-18h34m-34 8h20m-20 8h34m-34 8h18" strokeWidth="3" />
            <circle cx="20" cy="14" r="15" fill="var(--art)" strokeWidth="5" />
            <path d="m31 25 12 12" strokeWidth="7" strokeLinecap="round" />
          </g>
        ) : (
          <g>
            <path d="M-26-21 6-34 38-21V0Q38 24 6 40Q-26 24-26 0Z" fill="currentColor" />
            <path d="M-32-25 0-38 32-25V-4Q32 20 0 36Q-32 20-32-4Z" fill="var(--art)" />
            <path d="m-14-2 10 10 20-22" strokeWidth="6" fill="none" strokeLinecap="round" />
          </g>
        )}
      </g>
    </svg>
  )
}
