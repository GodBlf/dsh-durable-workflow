import { artifactVersions, type ArtifactRef } from '../model'
import { init, use } from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { Children, useMemo, useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Columns2,
  ExternalLink,
  FileText,
  Fingerprint,
  List,
  Maximize2,
  MessageSquareText,
  Minimize2,
  RotateCcw,
  Square,
  WifiOff,
} from 'lucide-react'
import s from './Artifact.module.css'
import type { Action, Attempt, Report, Run, UiProps } from '../model'

type Props = UiProps & {
  run: Run
  stageId: string
  onBack: () => void
  send: (action: Action) => Promise<void>
  offline: boolean
}

export function Artifact(props: Props) {
  return <Reader key={JSON.stringify([props.run.id, props.stageId])} {...props} />
}

function Reader({ run, stageId, offline, send, lang, dark, onBack }: Props) {
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  const progress = run.progress[stageId]
  const versions = artifactVersions(progress?.attempts ?? [])
  const [snapshot, setSnapshot] = useState(() => versions.at(-1))
  const reader = useRef<HTMLElement>(null)
  const [full, setFull] = useState(false)
  function project(next: boolean) {
    setFull(next)
    // Embedded webviews can decline fullscreen. The fixed layout still fills the window.
    if (next) void reader.current?.requestFullscreen?.().catch(() => {})
    else if (document.fullscreenElement === reader.current) void document.exitFullscreen()
  }
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === reader.current)
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape') project(false)
    }
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('keydown', exit)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('keydown', exit)
    }
  }, [])
  const [compare, setCompare] = useState(false)
  const [previous, setPrevious] = useState(Math.max(0, versions.length - 2))
  const index = versions.findIndex((v) => v.number === snapshot?.number && v.digest === snapshot?.digest)
  const current = versions[index]
  const latest = index === versions.length - 1
  const [mode, setMode] = useState<'review' | 'reject' | 'cancel'>('review')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const stage = run.definition.stages.find((stage) => stage.id === stageId)?.name ?? stageId
  const back = (
    <button onClick={onBack} aria-label={t('返回运行详情', 'Back to run')}>
      <ArrowLeft size={16} />
    </button>
  )
  if (!current)
    return (
      <div className={s.toolbar}>
        {back}
        {t('暂无产物', 'No artifact yet')}
      </div>
    )

  const revisions = versions.filter((a) => a.decision === 'rejected').length
  const capped = revisions >= run.limits.revisions
  const reviewable =
    latest &&
    !offline &&
    !run.needsRecovery &&
    progress.status === 'review' &&
    current.digest &&
    !current.decision &&
    !['paused', 'cancelled', 'completed'].includes(run.status)

  async function submit(action: Action) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await send(action)
    } catch (err) {
      setError(String(err))
      setBusy(false)
    }
  }

  const target: ArtifactRef | undefined = current.digest
    ? { runId: run.id, stage: stageId, attempt: current.number, digest: current.digest }
    : undefined
  return (
    <section ref={reader} className={s.reader} data-full={full}>
      <header className={s.toolbar}>
        {!full && back}
        <div className={s.identity}>
          <span>{run.definition.name}</span>
          <ChevronRight size={13} />
          <strong>{stage}</strong>
        </div>
        <span className={s.version}>V{index + 1}</span>
        {offline && (
          <span className={s.badge}>
            <WifiOff size={13} />
            {t('离线示例 · 只读', 'Offline example · Read only')}
          </span>
        )}
        <div className={s.actions}>
          {index > 0 && (
            <button aria-pressed={compare} onClick={() => setCompare(!compare)}>
              <Columns2 size={15} />
              {t('版本对比', 'Compare versions')}
            </button>
          )}
          <button onClick={() => project(!full)}>
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {full ? t('退出全屏', 'Exit full screen') : t('全屏阅读', 'Full screen')}
          </button>
        </div>
      </header>
      {!latest && (
        <div className={s.notice}>
          {t('已生成新版本，当前版本只读。', 'A new version is ready. This version is read only.')}
          <button
            onClick={() => {
              setSnapshot(versions.at(-1))
              setPrevious(versions.length - 2)
              setBusy(false)
              setError('')
              setCompare(false)
              setFeedback('')
              setMode('review')
            }}
          >
            {t('查看', 'View')} V{versions.length}
          </button>
        </div>
      )}
      <div className={s.pages} data-compare={compare}>
        {compare && index > 0 && (
          <Document
            key={versions[previous].number}
            attempt={versions[previous]}
            runId={run.id}
            version={previous + 1}
            lang={lang}
            dark={dark}
            compare
          >
            <select
              aria-label={t('旧版本', 'Earlier version')}
              value={previous}
              onChange={(event) => setPrevious(Number(event.target.value))}
            >
              {versions.slice(0, index).map((v, i) => (
                <option key={v.number} value={i}>
                  V{i + 1}
                </option>
              ))}
            </select>
          </Document>
        )}
        <Document
          key={current.number}
          attempt={current}
          runId={run.id}
          version={index + 1}
          lang={lang}
          dark={dark}
          compare={compare}
        />
      </div>
      {error && (
        <div className={s.notice} role="alert">
          {error}
        </div>
      )}
      {reviewable && target && !full && (
        <footer className={s.review}>
          {mode === 'review' ? (
            <>
              <div className={s.pending}>
                <strong>
                  {t('待审核', 'Review required')} · V{index + 1}
                </strong>
                <span>
                  {capped
                    ? t('已达修改轮次上限', 'Revision limit reached')
                    : t('修改轮次', 'Revisions') + ' ' + revisions + ' / ' + run.limits.revisions}
                </span>
              </div>
              <div className={s.actions}>
                <button className={s.terminate} disabled={busy} onClick={() => setMode('cancel')}>
                  <Square size={13} />
                  {t('终止运行', 'Terminate run')}
                </button>
                {!capped && (
                  <button disabled={busy} onClick={() => setMode('reject')}>
                    <RotateCcw size={14} />
                    {t('驳回', 'Reject')}
                  </button>
                )}
                <button
                  className={s.approve}
                  disabled={busy}
                  onClick={() => submit({ type: 'approve', ...target })}
                >
                  <Check size={16} />
                  {t('通过', 'Approve')} V{versions.length}
                </button>
              </div>
            </>
          ) : mode === 'cancel' ? (
            <>
              <strong>
                {t(
                  '确定终止整个运行？将保留历史产物。',
                  'Terminate this entire run? Past artifacts will be kept.',
                )}
              </strong>
              <button disabled={busy} onClick={() => setMode('review')}>
                {t('返回', 'Back')}
              </button>
              <button
                className={s.danger}
                disabled={busy}
                onClick={() => submit({ type: 'cancel', runId: run.id })}
              >
                {t('确认终止', 'Confirm termination')}
              </button>
            </>
          ) : (
            <>
              <textarea
                aria-label={t('修改意见', 'Feedback')}
                autoFocus
                value={feedback}
                placeholder={t('填写修改意见，例如补充结论对应的原始来源', 'Explain what needs to change')}
                onChange={(event) => setFeedback(event.target.value)}
              />
              <button disabled={busy} onClick={() => setMode('review')}>
                {t('返回', 'Back')}
              </button>
              <button
                className={s.danger}
                disabled={busy || !feedback.trim()}
                onClick={() => submit({ type: 'reject', ...target, feedback: feedback.trim() })}
              >
                {t('驳回', 'Reject')} V{versions.length}
              </button>
            </>
          )}
        </footer>
      )}
    </section>
  )
}

function SourceLink({ href, children }: { href?: string; children: ReactNode }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>
  try {
    new URL(href)
  } catch {
    return <span>{children}</span>
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children} <ExternalLink size={12} aria-hidden />
    </a>
  )
}

const markdownComponents: Components = {
  a: ({ href, children }) => <SourceLink href={href}>{children}</SourceLink>,
  img: ({ alt }) => <span>{alt}</span>,
  table: ({ children }) => (
    <div className={s.table}>
      <table>{children}</table>
    </div>
  ),
}

function Document({
  runId,
  attempt,
  lang,
  dark,
  version,
  compare,
  children,
}: UiProps & {
  runId: string
  attempt: Attempt
  version: number
  compare: boolean
  children?: ReactNode
}) {
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  // Polling returns fresh objects. An immutable artifact keeps the same body, even when a decision arrives.
  const output = useMemo(() => attempt.output, [attempt.number, attempt.digest, lang])
  const data = output as Partial<Report> | null
  const report = typeof data?.markdown === 'string' && typeof data.title === 'string' ? data : null
  const markdown = report?.markdown ?? (typeof output === 'string' ? output : null)
  const sources = Array.isArray(report?.sources) ? report.sources : []
  const page = useRef<HTMLElement>(null)
  const [contents, setContents] = useState<{ label: string; node: HTMLElement }[]>([])
  const references = useRef<HTMLOListElement>(null)
  const body = useMemo(() => {
    if (markdown === null) return <pre>{JSON.stringify(output, null, 2)}</pre>
    function cite(content: ReactNode) {
      return Children.map(content, (child) =>
        typeof child !== 'string'
          ? child
          : child.split(/(\[\d+\])/).map((text, i) => {
              const number = Number(text.slice(1, -1))
              if (i % 2 === 0 || !sources[number - 1]) return text
              return (
                <button
                  key={i}
                  className={s.cite}
                  aria-label={t('来源 ', 'Source ') + number}
                  onClick={() => {
                    const item = references.current?.querySelectorAll<HTMLElement>('li')[number - 1]
                    item?.focus({ preventScroll: true })
                    item?.scrollIntoView?.({ block: 'center' })
                  }}
                >
                  {text}
                </button>
              )
            }),
      )
    }
    return (
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          ...markdownComponents,
          p: ({ children }) => <p>{cite(children)}</p>,
          li: ({ children }) => <li>{cite(children)}</li>,
          td: ({ children, style }) => <td style={style}>{cite(children)}</td>,
        }}
      >
        {markdown}
      </Markdown>
    )
  }, [output, lang])
  const [raw, setRaw] = useState(false)
  const [active, setActive] = useState(0)

  // Index the rendered document so Markdown formatting and code samples never create false entries.
  useEffect(() => {
    const article = page.current
    if (!article || compare) return
    let table = 0
    const sections = Array.from(article.querySelectorAll<HTMLElement>('h1,h2,h3,table'))
    if (report) sections.shift()
    const items = [
      { label: t('概览', 'Report overview'), node: article },
      ...sections.map((node) => ({
        label:
          node.tagName === 'TABLE'
            ? t('表格', 'Table') + ' ' + ++table
            : node.innerText || node.textContent || '',
        node,
      })),
    ]
    setContents(items)
    const track = () => {
      const top = article.getBoundingClientRect().top + 64
      setActive(
        Math.max(
          0,
          items.findLastIndex((item) => item.node.getBoundingClientRect().top <= top),
        ),
      )
    }
    article.addEventListener('scroll', track)
    return () => article.removeEventListener('scroll', track)
  }, [lang, compare])

  return (
    <>
      {!compare && (
        <nav className={s.toc} aria-label={t('目录', 'Contents')}>
          <strong>
            <List size={15} />
            {t('目录', 'Contents')}
          </strong>
          {contents.map(({ label, node }, i) => (
            <button
              key={i}
              title={label}
              aria-current={i === active ? 'location' : undefined}
              onClick={() => {
                node.tabIndex = -1
                node.focus({ preventScroll: true })
                if (i === 0) node.scrollTop = 0
                else node.scrollIntoView?.({ block: 'start' })
                setActive(i)
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      <article ref={page} className={s.page}>
        <div className={s.sheet}>
          <div className={s.meta}>
            <FileText size={14} />
            {children || <b>V{version}</b>}
            {t('阶段尝试', 'Attempt')} {attempt.number}
            {attempt.digest && (
              <code title={attempt.digest}>
                <Fingerprint size={14} />
                {attempt.digest.slice(0, 10)}
              </code>
            )}
            {attempt.decision === 'approved' && <span className={s.approved}>{t('已通过', 'Approved')}</span>}
            {attempt.decision === 'rejected' && <span className={s.rejected}>{t('已驳回', 'Rejected')}</span>}
            {attempt.endedAt && (
              <time>
                {new Date(attempt.endedAt).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
            )}
          </div>
          {attempt.feedback && (
            <aside className={s.feedback}>
              <strong>
                <MessageSquareText size={15} />
                {t('修改意见', 'Feedback')}
              </strong>
              <div>{attempt.feedback}</div>
            </aside>
          )}
          {report && <h1>{report.title}</h1>}
          <div className={s.body} data-report={!!report}>
            {body}
          </div>
          {report &&
            (comparable(report.chart) ? (
              <Comparison chart={report.chart} lang={lang} dark={dark} />
            ) : (
              <p className={s.missing}>
                {t('缺少可比较的数据，未绘制图表。', 'No comparable data to chart.')}
              </p>
            ))}
          {sources.length > 0 && (
            <>
              <h2>{t('参考来源', 'Sources')}</h2>
              <ol ref={references} className={s.sources}>
                {sources.map((source, i) => (
                  <li key={i} tabIndex={-1}>
                    {typeof source?.label === 'string' && typeof source.url === 'string' ? (
                      <SourceLink href={source.url}>{source.label}</SourceLink>
                    ) : (
                      '—'
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
          <details className={s.raw} onToggle={(event) => setRaw(event.currentTarget.open)}>
            <summary>{t('原始产物', 'Raw artifact')}</summary>
            {raw && (
              <>
                <dl>
                  <dt>{t('运行标识', 'Run ID')}</dt>
                  <dd>{runId}</dd>
                  <dt>{t('内容摘要', 'Digest')}</dt>
                  <dd>{attempt.digest || '—'}</dd>
                </dl>
                <pre>{JSON.stringify(output, null, 2)}</pre>
              </>
            )}
          </details>
        </div>
      </article>
    </>
  )
}

type Chart = NonNullable<Report['chart']>

function comparable(chart?: Chart): chart is Chart {
  return (
    !!chart &&
    typeof chart.title === 'string' &&
    !!chart.title.trim() &&
    (chart.unit === undefined || typeof chart.unit === 'string') &&
    Array.isArray(chart.labels) &&
    chart.labels.length > 1 &&
    chart.labels.every((label) => typeof label === 'string' && label.trim()) &&
    Array.isArray(chart.values) &&
    chart.values.length === chart.labels.length &&
    chart.values.every(Number.isFinite)
  )
}

function Comparison({ chart, lang, dark }: UiProps & { chart: Chart }) {
  const plot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = plot.current
    if (!el || typeof ResizeObserver === 'undefined') return
    use([BarChart, GridComponent, SVGRenderer])
    const graph = init(el, undefined, { renderer: 'svg' })
    const ink = dark ? '#dedff2' : '#36384c'
    const size = () => Math.max(12, Math.floor(parseFloat(getComputedStyle(el).fontSize) * 0.85))
    const margin = () => Math.round(Math.min(el.clientWidth * 0.41, Math.max(80, size() * 7)))
    graph.setOption({
      animation: false,
      grid: { top: 0, bottom: 0, left: '28%', right: margin() },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        data: chart.labels,
        inverse: true,
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: {
          color: ink,
          fontSize: size(),
          interval: 0,
          width: el.clientWidth * 0.24,
          overflow: 'truncate',
        },
      },
      series: [
        {
          type: 'bar',
          data: chart.values,
          barMaxWidth: 18,
          label: {
            show: true,
            color: ink,
            fontSize: size(),
            position: 'right',
            width: margin() - 5,
            overflow: 'truncate',
            formatter: ({ dataIndex }: { dataIndex: number }) =>
              [chart.values[dataIndex], chart.unit].join(' '),
          },
          itemStyle: { color: dark ? '#9397ff' : '#6265df', borderRadius: 4 },
        },
      ],
    })
    const resize = new ResizeObserver(() => {
      graph.resize()
      graph.setOption({
        grid: { right: margin() },
        yAxis: { axisLabel: { width: el.clientWidth * 0.24, fontSize: size() } },
        series: [{ label: { width: margin() - 5, fontSize: size() } }],
      })
    })
    resize.observe(el)
    return () => {
      resize.disconnect()
      graph.dispose()
    }
  }, [chart, dark])
  return (
    <figure>
      <h2>{chart.title}</h2>
      <div aria-hidden ref={plot} style={{ height: chart.labels.length * 42 }} />
      <details>
        <summary>{lang === 'zh' ? '图表数据' : 'Chart data'}</summary>
        <dl>
          {chart.labels.map((label, i) => (
            <div key={i}>
              <dt>{label}</dt>
              <dd>
                {chart.values[i]} {chart.unit}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </figure>
  )
}
