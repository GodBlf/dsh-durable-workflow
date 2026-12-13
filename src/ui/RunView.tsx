import { useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Clock3,
  GitFork,
  PanelRight,
  Play,
  RotateCw,
  ScrollText,
} from 'lucide-react'
import type { Action, Lang, Run, Stage, UiProps } from '../model'
import { Elapsed, Flow, stageState, stateInfo } from './Flow'
import css from './RunView.module.css'

type Props = UiProps & {
  run: Run
  initialStage?: string
  send: (action: Action) => Promise<void>
  onBack: () => void
  onArtifact: (stage: string) => void
  onConfirm: () => void
  offline: boolean
}
type Select = (id: string) => void
type Tab = 'stage' | 'timeline' | 'recovery'
const translate = (lang: Lang) => (zh: string, en: string) => (lang === 'zh' ? zh : en)
const date = (at: number, lang: Lang) =>
  new Date(at).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

// Persisted events contain host messages alongside arbitrary engine output.
const messages = new Map([
  ['等待执行确认', 'Awaiting execution confirmation'],
  ['已确认执行', 'Execution confirmed'],
  ['派发阶段', 'Dispatched attempt'],
  ['保存检查点', 'Saved checkpoint'],
  ['等待人工审核', 'Awaiting human review'],
  ['审核通过', 'Review approved'],
  ['驳回并请求修改', 'Revision requested'],
  ['已知失败，自动重试', 'Known failure, automatic retry'],
  ['用户核查后允许再次执行', 'Retry authorized after verification'],
  ['用户请求重试', 'Retry requested'],
  ['复用检查点', 'Checkpoint reused'],
  ['恢复原运行', 'Run resumed'],
  ['宿主已重启，请恢复原运行', 'The host restarted. Resume the original run to continue.'],
  [
    '派发后缺少可靠结果，请核查外部操作，重试可能导致重复执行',
    'No reliable result after dispatch. Verify external operations before retrying to avoid duplicates.',
  ],
  ['已取消，已发生的外部操作无法撤销', 'Run cancelled. External operations cannot be undone.'],
])
function localMessage(message: string, lang: Lang) {
  if (lang === 'zh') return message
  const key = message.replace(/ #\d+$/, '')
  const text = messages.get(key)
  return text ? text + message.slice(key.length) : message
}

function Badge({ state, lang }: { state: Parameters<typeof stateInfo>[0]; lang: Lang }) {
  const { label, color, Icon } = stateInfo(state, lang)
  return (
    <span className={css.badge} style={{ color }}>
      <Icon size={15} />
      {label}
    </span>
  )
}

function Timeline({ run, lang, select }: Pick<Props, 'run' | 'lang'> & { select: Select }) {
  const t = translate(lang)
  return (
    <>
      <details className={css.metadata}>
        <summary>{t('运行信息', 'Run information')}</summary>
        <dl>
          <dt>{t('运行标识', 'Run ID')}</dt>
          <dd>{run.id}</dd>
          <dt>{t('原会话', 'Session')}</dt>
          <dd>{run.sessionId}</dd>
          {run.jobId && (
            <>
              <dt>{t('后台任务', 'Job ID')}</dt>
              <dd>{run.jobId}</dd>
            </>
          )}
          <dt>{t('创建时间', 'Created')}</dt>
          <dd>{date(run.createdAt, lang)}</dd>
        </dl>
      </details>
      <ol className={css.timeline}>
        {run.events
          .slice()
          .reverse()
          .map(({ at, message, stage }, i) => (
            <li key={run.events.length - i}>
              <time>{date(at, lang)}</time>
              {stage && (
                <button type="button" onClick={() => select(stage)}>
                  {run.definition.stages.find((s) => s.id === stage)?.name ?? stage}
                </button>
              )}
              <div title={message}>{localMessage(message, lang)}</div>
            </li>
          ))}
      </ol>
    </>
  )
}

function Recovery({ run, lang, select }: Pick<Props, 'run' | 'lang'> & { select: Select }) {
  const t = translate(lang)
  const { stages } = run.definition
  const groups = new Map<string, Stage[]>()
  for (const stage of stages) {
    const state = stageState(stage, run)
    const label =
      run.status === 'paused' && run.progress[stage.id].status === 'completed'
        ? t('可复用', 'Reusable')
        : state === 'pending'
          ? t('待执行', 'Pending')
          : stateInfo(state, lang).label
    const group = groups.get(label) ?? []
    group.push(stage)
    groups.set(label, group)
  }
  return (
    <div className={css.summary}>
      {[...groups].map(([label, items]) => (
        <section key={label}>
          <h4>
            {label} · {items.length}
          </h4>
          {items.map((stage) => {
            const blocked = stage.dependsOn.filter((id) => run.progress[id].status !== 'completed')
            const versions = run.progress[stage.id].attempts.filter((a) => a.output !== undefined).length
            return (
              <button type="button" key={stage.id} onClick={() => select(stage.id)}>
                <b>{stage.name}</b>
                {versions > 0 && <span>V{versions}</span>}
                {stageState(stage, run) === 'blocked' && (
                  <small>
                    {t('等待', 'Waiting for')}{' '}
                    {blocked.map((id) => stages.find((s) => s.id === id)?.name ?? id).join(' · ')}
                  </small>
                )}
              </button>
            )
          })}
        </section>
      ))}
    </div>
  )
}

type DetailProps = Props & { stage: Stage; busy: boolean; select: Select }

function StageDetails({ run, stage, lang, offline, onArtifact, send, busy, select }: DetailProps) {
  const t = translate(lang)
  const { attempts, status } = run.progress[stage.id]
  const [number, setNumber] = useState<number>()
  const [verified, verify] = useState<number>()
  const latest = attempts.at(-1)
  const attempt = attempts.find((a) => a.number === number) ?? latest
  const revision = attempts.findLast(
    (a) => a.decision === 'rejected' && a.number < (attempt?.number ?? Infinity),
  )
  const upstream = Object.fromEntries(
    stage.dependsOn.map((id) => [
      id,
      run.progress[id].status === 'completed' ? run.progress[id].attempts.at(-1)?.output : undefined,
    ]),
  )
  const versions = attempts.filter((a) => a.output !== undefined)
  const shown =
    attempt === latest
      ? stageState(stage, run)
      : attempt?.decision === 'rejected'
        ? 'rejected'
        : (attempt?.status ?? 'pending')
  const review = status === 'review' && !offline && run.status !== 'paused'
  const artifactLabel =
    attempt !== versions.at(-1)
      ? t('查看最新产物 V', 'View latest artifact V') + versions.length
      : review
        ? t('审核产物', 'Review artifact')
        : t('查看产物', 'View artifact')
  return (
    <>
      <div className={css.row}>
        <h3>{stage.name}</h3>
        <Badge state={shown} lang={lang} />
      </div>
      <div className={css.subtitle}>
        <code>{stage.id}</code>
        <span>
          <Clock3 size={13} /> {t('耗时', 'Duration')} <Elapsed attempt={attempt} offline={offline} />
        </span>
      </div>
      {stageState(stage, run) === 'blocked' && (
        <div className={css.summary}>
          <h4>{t('阻塞原因', 'Blocked by')}</h4>
          {stage.dependsOn
            .filter((id) => run.progress[id].status !== 'completed')
            .map((id) => (
              <button type="button" key={id} onClick={() => select(id)}>
                {t('等待', 'Waiting for')} {run.definition.stages.find((s) => s.id === id)?.name ?? id} ·{' '}
                {stateInfo(run.progress[id].status, lang).label}
              </button>
            ))}
        </div>
      )}
      {attempts.length > 1 && (
        <select
          aria-label={t('阶段尝试', 'Stage attempt')}
          value={attempt?.number}
          onChange={(e) => setNumber(+e.target.value)}
        >
          {attempts.map((a) => (
            <option value={a.number} key={a.number}>
              {t('尝试', 'Attempt')} #{a.number} ·{' '}
              {a.decision === 'rejected' ? t('已驳回', 'Rejected') : stateInfo(a.status, lang).label}
            </option>
          ))}
        </select>
      )}
      {attempt && (
        <div className={css.attempt}>
          <b>
            {t('尝试', 'Attempt')} #{attempt.number}
          </b>
          <time>{date(attempt.startedAt, lang)}</time>
          {attempt.engineId && (
            <div>
              {t('引擎运行', 'Engine run')} · {attempt.engineId}
            </div>
          )}
        </div>
      )}
      {attempt?.error && attempt.error !== run.reason && (
        <p className={css.error}>{localMessage(attempt.error, lang)}</p>
      )}
      {status === 'uncertain' && attempt && attempt === latest && (
        <div className={css.warning}>
          <div>
            {t(
              '结果不明。请先核对日志和外部记录，重试可能重复执行已发生的操作。',
              'The outcome is unknown. Check logs and external records. Retrying could repeat an operation.',
            )}
          </div>
          {!offline && (
            <label>
              <input
                type="checkbox"
                checked={verified === attempt.number}
                onChange={(e) => verify(e.target.checked ? attempt.number : undefined)}
              />
              {t(
                '已核查，接受重复执行风险',
                'I checked the records and accept the risk of duplicate operations',
              )}
            </label>
          )}
        </div>
      )}
      {(status === 'failed' || status === 'uncertain') &&
        !offline &&
        run.status !== 'paused' &&
        attempt &&
        attempt === latest && (
          <button
            type="button"
            className={css.primary}
            disabled={busy || (status === 'uncertain' && verified !== attempt.number)}
            onClick={() => send({ type: 'retry', runId: run.id, stage: stage.id, attempt: attempt.number })}
          >
            <RotateCw size={15} />
            {status === 'uncertain'
              ? t('核查后重试', 'Retry after verification')
              : t('重试阶段', 'Retry stage')}
          </button>
        )}
      {attempt?.feedback && (
        <p>
          {t('审核意见', 'Feedback')} · {attempt.feedback}
        </p>
      )}
      {versions.length > 0 && (
        <button type="button" className={css.primary} onClick={() => onArtifact(stage.id)}>
          {artifactLabel} <ArrowUpRight size={16} />
        </button>
      )}
      <h4>
        <ScrollText size={15} /> {t('执行日志', 'Execution logs')}
      </h4>
      <pre>{attempt?.logs.join('\n') || t('暂无日志', 'No logs yet')}</pre>
      <h4>{t('输入', 'Input')}</h4>
      <pre>
        {JSON.stringify(
          {
            inputs: run.definition.inputs,
            upstream,
            feedback: revision?.feedback,
            previous: revision?.output,
          },
          null,
          2,
        )}
      </pre>
      <h4>{t('输出', 'Output')}</h4>
      <pre>{JSON.stringify(attempt?.output, null, 2) ?? t('暂无输出', 'No output yet')}</pre>
    </>
  )
}

export function RunView(props: Props) {
  return <Workspace key={props.run.id} {...props} />
}

function Workspace(props: Props) {
  const { run, lang, dark, offline, onBack } = props
  const { stages, name, version } = run.definition
  const t = translate(lang)
  const [picked, pick] = useState<string | undefined>(props.initialStage)
  const [busy, setBusy] = useState(false)
  const [cancelling, cancel] = useState(false)
  const canCancel = !offline && !['completed', 'cancelled'].includes(run.status)
  const [error, setError] = useState('')
  async function send(action: Action) {
    if (busy || offline || run.status === 'completed' || run.status === 'cancelled') return
    setBusy(true)
    setError('')
    try {
      await props.send(action)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  const [tab, open] = useState<Tab>(run.status === 'paused' ? 'recovery' : 'stage')
  const stage =
    stages.find((s) => s.id === picked) ??
    ['uncertain', 'review', 'failed', 'running']
      .map((status) => stages.find((s) => run.progress[s.id].status === status))
      .find(Boolean) ??
    (run.status === 'completed' ? stages.at(-1)! : stages[0])
  const select = (id: string) => {
    pick(id)
    open('stage')
  }
  const completed = stages.filter((s) => run.progress[s.id].status === 'completed').length
  return (
    <div className={css.workspace}>
      <header className={css.top}>
        <button type="button" className={css.back} aria-label={t('返回', 'Back')} onClick={onBack}>
          <ArrowLeft size={18} />
        </button>
        <div className={css.title}>
          <div className={css.row}>
            <h2>{name}</h2>
            <Badge state={run.status === 'pending' ? 'confirm' : run.status} lang={lang} />
          </div>
          <div className={css.subtitle}>
            {offline && <b>{t('离线示例', 'Offline demo')}</b>}
            <span>V{version}</span>
            <code title={run.id}>#{run.id.slice(0, 10)}</code>
            <time>{date(run.createdAt, lang)}</time>
          </div>
        </div>
        {canCancel && (
          <button type="button" className={css.secondary} disabled={busy} onClick={() => cancel(true)}>
            {t('取消运行', 'Cancel run')}
          </button>
        )}
        {!offline && run.status === 'pending' && (
          <button type="button" className={css.primary} disabled={busy} onClick={props.onConfirm}>
            <Play size={14} />
            {t('执行确认', 'Confirm execution')}
          </button>
        )}
        {!offline && run.status === 'paused' && (
          <button
            type="button"
            className={css.primary}
            disabled={busy}
            onClick={() => send({ type: 'resume', runId: run.id })}
          >
            <Play size={14} />
            {t('恢复运行', 'Resume run')}
          </button>
        )}
      </header>
      {canCancel && cancelling && (
        <div className={css.warning} role="alert">
          {t(
            '取消后将停止新派发，已发生的外部操作无法撤销。',
            'Cancellation stops new stages. Existing external operations cannot be undone.',
          )}
          <div className={css.row}>
            <button type="button" className={css.secondary} onClick={() => cancel(false)}>
              {t('保留运行', 'Keep run')}
            </button>
            <button
              type="button"
              className={css.danger}
              disabled={busy}
              onClick={() => send({ type: 'cancel', runId: run.id })}
            >
              {t('确认取消', 'Confirm cancellation')}
            </button>
          </div>
        </div>
      )}
      {run.reason && <div className={css.warning}>{localMessage(run.reason, lang)}</div>}
      {error && (
        <div role="alert" className={css.error}>
          {error}
        </div>
      )}
      <div className={css.panels}>
        <section className={css.diagram}>
          <div className={css.strip}>
            <b>
              <GitFork size={16} />
              {t('阶段依赖图', 'Stage dependencies')}
            </b>
            <span>
              {completed} / {stages.length} {t('已完成', 'completed')}
              <progress max={stages.length} value={completed} />
            </span>
          </div>
          <div className={css.frame}>
            <Flow
              stages={stages}
              run={run}
              selected={stage.id}
              lang={lang}
              dark={dark}
              onSelect={select}
              offline={offline}
            />
          </div>
        </section>
        <aside className={css.inspector}>
          <div className={css.tabs}>
            <button type="button" aria-pressed={tab === 'stage'} onClick={() => open('stage')}>
              <PanelRight size={14} /> {t('阶段详情', 'Stage details')}
            </button>
            <button type="button" aria-pressed={tab === 'timeline'} onClick={() => open('timeline')}>
              {t('时间线', 'Timeline')}
            </button>
            <button type="button" aria-pressed={tab === 'recovery'} onClick={() => open('recovery')}>
              {t('恢复摘要', 'Recovery')}
            </button>
          </div>
          <div className={css.content} key={tab + stage.id}>
            {tab === 'stage' ? (
              <StageDetails {...props} stage={stage} send={send} busy={busy} select={select} />
            ) : tab === 'timeline' ? (
              <Timeline run={run} lang={lang} select={select} />
            ) : (
              <Recovery run={run} lang={lang} select={select} />
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
