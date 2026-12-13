import { Graph, layout } from '@dagrejs/dagre'
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  useStore,
  type Node,
  type NodeProps,
  type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  Ban,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CirclePause,
  CircleX,
  Clock3,
  FileCheck2,
  LoaderCircle,
  Maximize,
  Minimize,
  Minus,
  Plus,
  RotateCcw,
  Scan,
  SquareCode,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Attempt, Lang, Progress, Run, Stage, Status, UiProps } from '../model'
import css from './Flow.module.css'

type FlowProps = UiProps & {
  stages: Stage[]
  selected?: string
  onSelect: (id: string) => void
  run?: Run
  offline?: boolean
}

const states = {
  pending: ['等待中', 'Waiting', CircleDashed, 'muted'],
  queued: ['等待名额', 'Queued', Clock3, 'muted'],
  running: ['运行中', 'Running', LoaderCircle, 'accent'],
  completed: ['已完成', 'Completed', CircleCheck, 'green'],
  reused: ['已复用', 'Reused', RotateCcw, 'green'],
  failed: ['已失败', 'Failed', CircleX, 'red'],
  rejected: ['已驳回', 'Rejected', CircleX, 'red'],
  uncertain: ['待核查', 'Verify', CircleHelp, 'amber'],
  paused: ['待恢复', 'Paused', CirclePause, 'amber'],
  review: ['待审核', 'In review', FileCheck2, 'amber'],
  cancelled: ['已取消', 'Cancelled', Ban, 'muted'],
  blocked: ['等待上游', 'Blocked', CircleDashed, 'muted'],
  confirm: ['待执行确认', 'Awaiting confirmation', Clock3, 'amber'],
  approval: ['人工审核', 'Human review', FileCheck2, 'accent'],
  script: ['脚本', 'Script', SquareCode, 'accent'],
} as const

export function stateInfo(state: keyof typeof states, lang: Lang) {
  const [zh, en, Icon, tone] = states[state]
  return { label: lang === 'zh' ? zh : en, Icon, color: 'var(--dw-' + tone + ')' }
}

export function stageState(stage: Stage, run?: Run): Status | 'reused' | 'blocked' | 'script' | 'approval' {
  const progress = run?.progress[stage.id]
  if (!progress) return stage.approval ? 'approval' : 'script'
  if (progress.status === 'completed' && progress.reused) return 'reused'
  if (
    progress.status === 'pending' &&
    run?.status !== 'pending' &&
    stage.dependsOn.some((id) => run?.progress[id]?.status !== 'completed')
  )
    return 'blocked'
  return progress.status
}

export function Elapsed({ attempt, offline }: { attempt?: Attempt; offline?: boolean }) {
  const [now, setNow] = useState(Date.now)
  const live = !offline && attempt?.status === 'running' && attempt.endedAt == null
  useEffect(() => {
    if (!live) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [live])
  if (!attempt || (attempt.endedAt == null && !live)) return <>—</>
  const ms = Math.max(0, (attempt.endedAt ?? now) - attempt.startedAt)
  const sec = Math.floor(ms / 1000)
  return <>{ms < 1000 ? ms + 'ms' : sec < 60 ? sec + 's' : Math.floor(sec / 60) + 'm ' + (sec % 60) + 's'}</>
}

type StageNode = Node<
  {
    stage: Stage
    state: ReturnType<typeof stageState>
    progress?: Progress
    lang: Lang
    offline?: boolean
    active: boolean
    select: () => void
    source: boolean
    target: boolean
  },
  'stage'
>

function StageCard({ data }: NodeProps<StageNode>) {
  const { stage, active, select, state, progress, lang, offline } = data
  const { label, Icon, color } = stateInfo(state, lang)
  const review = stateInfo('approval', lang).label
  return (
    <>
      {data.target && <Handle className={css.handle} type="target" position={Position.Left} />}
      <button
        className={css.node}
        type="button"
        aria-pressed={active}
        onClick={select}
        data-state={state}
        title={stage.name + ' · ' + stage.id}
      >
        <b>{stage.name || stage.id}</b>
        {stage.approval && state !== 'approval' && state !== 'review' && (
          <FileCheck2 aria-label={review} size={16} className={css.gate} />
        )}
        <span className={css.status} style={{ color }}>
          <Icon size={16} className={state === 'running' ? css.spin : undefined} />
          <span>{state === 'script' ? stage.id : label}</span>
        </span>
        {progress && (
          <small>
            <Elapsed attempt={progress.attempts.at(-1)} offline={offline} />
          </small>
        )}
      </button>
      {data.source && <Handle className={css.handle} type="source" position={Position.Right} />}
    </>
  )
}
const nodeTypes = { stage: StageCard }
const standard = { width: 204, height: 86 }
const compact = { width: 133, height: 104 }

function arrange(stages: Stage[], box: typeof standard) {
  const graph = new Graph()
    .setGraph({
      rankdir: 'LR',
      ranksep: box === compact ? 36 : 85,
      nodesep: box === compact ? 21 : 30,
    })
    .setDefaultEdgeLabel(() => ({}))
  const ids = new Map(stages.map(({ id }, i) => [id, 'n' + i]))
  stages.forEach((_, i) => graph.setNode('n' + i, { ...box }))
  stages.forEach((stage, i) => {
    for (const id of stage.dependsOn) {
      const from = ids.get(id)
      if (from) graph.setEdge(from, 'n' + i)
    }
  })
  if (stages.length) layout(graph)
  const positions = stages.map((_, i) => {
    const { x, y } = graph.node('n' + i)
    return { x: x - box.width / 2, y: y - box.height / 2 }
  })
  const edges = graph.edges().map(({ v, w }) => ({ id: v + '-' + w, source: v, target: w }))
  return { positions, edges }
}

type ControlsProps = {
  lang: Lang
  full: boolean
  change: (full: boolean) => void
  topology: string
}

function Controls({ lang, full, change, topology }: ControlsProps) {
  const flow = useReactFlow()
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const zoom = useStore((s) => s.transform[2])
  const previous = useRef<{ width: number; height: number; topology: string; viewport: Viewport } | null>(
    null,
  )
  const fit = () =>
    flow.fitView({ padding: { x: '5%', top: '5%', bottom: '68px' }, maxZoom: full ? 2.3 : 1.42 })
  useEffect(() => {
    if (!width || !height) return
    const saved = previous.current
    // Native fullscreen exits before the pane and compact layout finish resizing.
    // Queuing fitView for that intermediate size can overwrite the saved viewport.
    if (!full && saved && (width !== saved.width || height !== saved.height || topology !== saved.topology)) {
      const fallback = window.setTimeout(() => {
        previous.current = null
        void fit()
      }, 200)
      return () => clearTimeout(fallback)
    }
    const frame = requestAnimationFrame(() => {
      if (!full && saved) {
        void flow.setViewport(saved.viewport)
        previous.current = null
      } else void fit()
    })
    return () => cancelAnimationFrame(frame)
  }, [width, height, topology, full])
  useEffect(() => {
    if (!full) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') change(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [full, change])
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  const fullscreen = full ? t('退出全屏', 'Exit full screen') : t('全屏演示', 'Full screen')
  return (
    <div className={css.controls}>
      <button type="button" title={t('缩小', 'Zoom out')} onClick={() => flow.zoomOut()}>
        <Minus />
      </button>
      <output>{Math.round(zoom * 100)}%</output>
      <button type="button" title={t('放大', 'Zoom in')} onClick={() => flow.zoomIn()}>
        <Plus />
      </button>
      <button type="button" title={t('适应画布', 'Fit view')} onClick={fit}>
        <Scan />
      </button>
      <button
        type="button"
        title={fullscreen}
        aria-label={fullscreen}
        onClick={() => {
          if (!full) previous.current = { width, height, topology, viewport: flow.getViewport() }
          change(!full)
        }}
      >
        {full ? <Minimize /> : <Maximize />}
      </button>
    </div>
  )
}

export function Flow({ stages, lang, dark, selected, onSelect, run, offline }: FlowProps) {
  const [full, setFull] = useState(false)
  const [box, setBox] = useState(standard)
  const canvas = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setBox(width < 670 && height > width * 0.57 ? compact : standard)
    })
    observer.observe(canvas.current!)
    return () => observer.disconnect()
  }, [])
  function change(next: boolean) {
    setFull(next)
    if (next)
      void canvas.current?.requestFullscreen?.().catch(() => {}) // Fall back to filling the window.
    else if (document.fullscreenElement === canvas.current) void document.exitFullscreen()
  }
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === canvas.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const topology = JSON.stringify(stages.map((s) => [s.id, ...s.dependsOn]))
  const { positions, edges } = useMemo(() => arrange(stages, box), [topology, box])
  const nodes: StageNode[] = stages.map((stage, i) => ({
    id: 'n' + i,
    type: 'stage',
    position: positions[i],
    ...box,
    data: {
      stage,
      active: selected === stage.id,
      select: () => onSelect(stage.id),
      lang,
      offline,
      source: edges.some((e) => e.source === 'n' + i),
      target: edges.some((e) => e.target === 'n' + i),
      state: stageState(stage, run),
      progress: run?.progress[stage.id],
    },
  }))
  const paths = edges.map((edge) => {
    const from = nodes[Number(edge.source.slice(1))].data.progress?.status
    const to = nodes[Number(edge.target.slice(1))].data.progress?.status
    const moving = from === 'running' || to === 'running'
    return {
      ...edge,
      animated: moving,
      className: moving ? css.moving : undefined,
      style: {
        stroke: moving || !run || from === 'completed' ? 'var(--dw-accent)' : 'var(--dw-muted)',
        opacity: moving ? 1 : !run || from === 'completed' ? 0.65 : 0.35,
        strokeWidth: 2.25,
      },
    }
  })
  const current = nodes.find((n) => n.data.active)?.data
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  return (
    <div ref={canvas} className={css.canvas} data-full={full} data-compact={box === compact}>
      {full && (
        <header className={css.presentation}>
          <strong>{run?.definition.name ?? t('阶段依赖图', 'Stage dependencies')}</strong>
          {offline && <span>{t('离线示例', 'Offline demo')}</span>}
          {run && <span>{stateInfo(run.status === 'pending' ? 'confirm' : run.status, lang).label}</span>}
        </header>
      )}
      <div className={css.graph}>
        <ReactFlow
          nodes={nodes}
          edges={paths}
          nodeTypes={nodeTypes}
          colorMode={dark ? 'dark' : 'light'}
          minZoom={0.08}
          maxZoom={3}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          edgesFocusable={false}
          nodesFocusable={false}
          deleteKeyCode={null}
          aria-label={t('阶段依赖图', 'Stage dependencies')}
        >
          <Background gap={20} size={1.1} color="color-mix(in srgb, var(--dw-muted) 28%, transparent)" />
          <Controls full={full} change={change} lang={lang} topology={topology + box.width} />
        </ReactFlow>
      </div>
      {full && current && (
        <div className={css.focus}>
          <strong>{current.stage.name}</strong>
          <span>{stateInfo(current.state, lang).label}</span>
          {current.state === 'review' && (
            <span>{t('下一步，打开产物并审核当前版本', 'Next, review the current artifact version')}</span>
          )}
          {current.state === 'uncertain' && (
            <span>{t('重试前先核查外部操作', 'Check external operations before retrying')}</span>
          )}
          {current.state === 'blocked' && <span>{t('尚未满足依赖', 'Waiting for upstream results')}</span>}
        </div>
      )}
    </div>
  )
}
