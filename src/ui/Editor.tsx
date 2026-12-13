import { useLayoutEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView } from '@codemirror/view'
import { javascript } from '@codemirror/lang-javascript'
import { oneDark } from '@codemirror/theme-one-dark'
import type { Draft, Stage, UiProps } from '../model'
import { diagnostics, validInputs } from '../validate'
import {
  ArrowLeft,
  Braces,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CodeXml,
  FileCheck2,
  GitFork,
  Network,
  Pencil,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import { Flow } from './Flow'
import css from './Editor.module.css'

type EditorProps = UiProps & {
  initial: Draft
  onSave: (draft: Draft, start: boolean) => Promise<void>
  onCancel: () => void
}

function formatInputs(inputs: Draft['inputs']) {
  const rows = Object.entries(inputs).map(([key, value]) => {
    let text = JSON.stringify(value, null, 2)
    if (Array.isArray(value) && text.length < 90) {
      text = '[' + value.map((item) => JSON.stringify(item)).join(', ') + ']'
    }
    return '  ' + JSON.stringify(key) + ': ' + text.replaceAll('\n', '\n  ')
  })
  return rows.length ? '{\n' + rows.join(',\n') + '\n}' : '{}'
}

function parseInputs(text: string) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function Script({
  lang,
  dark,
  script,
  change,
}: UiProps & { script: string; change: (value: string) => void }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const view = new EditorView({
      doc: script,
      parent: host.current!,
      extensions: [
        basicSetup,
        javascript(),
        dark ? oneDark : [],
        EditorView.lineWrapping,
        EditorView.theme({
          '&': { height: '100%', background: 'var(--dw-card)', color: 'var(--dw-ink)' },
          '&.cm-focused': { outline: 'none' },
          '.cm-scroller': { fontFamily: 'var(--editor-code)', fontSize: '13px', lineHeight: '1.75' },
          '.cm-gutters': { background: 'var(--dw-card)', color: 'var(--dw-muted)', border: '0' },
          '.cm-content': { padding: '12px 0' },
          '.cm-line': { padding: '0 14px 0 6px' },
          '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--dw-soft)' },
        }),
        EditorView.contentAttributes.of({ 'aria-label': lang === 'zh' ? '阶段脚本' : 'Stage script' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) change(update.state.doc.toString())
        }),
      ],
    })
    return () => view.destroy()
  }, [lang, dark])
  return <div className={css.script} ref={host} />
}

export function Editor({ lang, dark, initial, onSave, onCancel }: EditorProps) {
  const zh = lang === 'zh'
  const [name, setName] = useState(initial.name)
  const [text, setText] = useState(() => formatInputs(initial.inputs))
  const [stages, setStages] = useState(initial.stages)
  const [selected, setSelected] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const [help, setHelp] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const stage = stages[selected]
  function select(index: number) {
    setDeleting(false)
    setSelected(index)
  }
  function add() {
    let n = stages.length + 1
    while (stages.some((item) => item.id === 'stage' + n)) n++
    const item = {
      id: 'stage' + n,
      name: (zh ? '阶段 ' : 'Stage ') + n,
      dependsOn: [],
      script: 'return args.inputs',
    }
    setStages([...stages, item])
    select(stages.length)
  }
  function remove() {
    setStages(stages.filter((_, i) => i !== selected))
    select(Math.max(0, selected - 1))
  }
  function edit(changes: Partial<Stage>) {
    setStages((current) => current.map((item, i) => (i === selected ? { ...item, ...changes } : item)))
  }
  function toggle(id: string) {
    const deps = stage.dependsOn
    edit({ dependsOn: deps.includes(id) ? deps.filter((dep) => dep !== id) : [...deps, id] })
  }
  const draft = { ...initial, name, stages, inputs: parseInputs(text) }
  const issues = diagnostics(draft, lang)
  async function save(start: boolean) {
    setSaving(true)
    setFailure('')
    try {
      await onSave(draft, start)
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }
  const t = (cn: string, en: string) => (zh ? cn : en)
  const candidates = stages.filter((_, i) => i !== selected)
  const missing = stage?.dependsOn.filter((id) => !candidates.some((item) => item.id === id)) ?? []
  const reviews = stages.filter((item) => item.approval).length
  return (
    <section className={css.editor}>
      <header className={css.bar}>
        <button
          className={css.action}
          aria-label={t('返回', 'Back')}
          title={t('返回', 'Back')}
          disabled={saving}
          onClick={onCancel}
        >
          <ArrowLeft size={16} />
        </button>
        <div className={css.heading}>
          <h1>{t('编排工作台', 'Workflow editor')}</h1>
          <label>
            <Pencil size={13} />
            <input
              aria-label={t('工作流名称', 'Workflow name')}
              value={name}
              placeholder={t('工作流名称', 'Workflow name')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <div className={css.actions}>
          <button
            className={css.action}
            disabled={saving || !validInputs(draft.inputs)}
            onClick={() => save(false)}
          >
            <Save size={15} />
            {t('保存草稿', 'Save draft')}
          </button>
          <button
            className={css.action}
            data-primary
            disabled={saving || !!issues.length}
            onClick={() => save(true)}
            title={t('保存版本并进入执行确认', 'Save this version and review before starting')}
          >
            <Play size={14} fill="currentColor" />
            {t('保存并运行', 'Save & run')}
          </button>
        </div>
      </header>
      {failure && (
        <div className={css.error} role="alert">
          {failure}
        </div>
      )}
      <div className={css.grid}>
        <section className={css.panel}>
          <div className={css.row}>
            <CodeXml size={18} />
            {stage ? (
              <select
                aria-label={t('选择阶段', 'Select stage')}
                value={selected}
                onChange={(e) => select(Number(e.target.value))}
              >
                {stages.map((item, i) => (
                  <option value={i} key={i}>
                    {i + 1} · {item.name}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{t('阶段', 'Stages')}</strong>
            )}
            {deleting ? (
              <>
                <button className={css.danger} onClick={remove}>
                  {t('确认删除', 'Confirm delete')}
                </button>
                <button className={css.action} onClick={() => setDeleting(false)}>
                  {t('取消', 'Cancel')}
                </button>
              </>
            ) : (
              <>
                <button className={css.action} onClick={add}>
                  <Plus size={15} />
                  {t('添加阶段', 'Add stage')}
                </button>
                {stage && (
                  <button
                    className={css.danger}
                    title={t('删除阶段', 'Delete stage')}
                    aria-label={t('删除阶段', 'Delete stage')}
                    onClick={() => setDeleting(true)}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </>
            )}
          </div>
          {stage && (
            <>
              <div className={css.form}>
                <div className={css.fields}>
                  <label>
                    {t('阶段名称', 'Stage name')}
                    <input value={stage.name} onChange={(e) => edit({ name: e.target.value })} />
                  </label>
                  <label>
                    {t('阶段标识', 'Stage ID')}
                    <input
                      value={stage.id}
                      spellCheck={false}
                      onChange={(e) => edit({ id: e.target.value })}
                    />
                  </label>
                </div>
                <div className={css.dependencies}>
                  <span>
                    <GitFork size={13} />
                    {t('上游依赖', 'Depends on')}
                  </span>
                  {!candidates.length && !missing.length && <span>{t('无', 'None')}</span>}
                  {candidates.map((item, i) => (
                    <label key={i} title={item.id}>
                      <input
                        aria-label={t('依赖 ', 'Depends on ') + item.name}
                        type="checkbox"
                        checked={stage.dependsOn.includes(item.id)}
                        onChange={() => toggle(item.id)}
                      />
                      {item.name || item.id}
                    </label>
                  ))}
                  {missing.map((id, i) => (
                    <button
                      className={css.danger}
                      key={i}
                      onClick={() => toggle(id)}
                      aria-label={t('移除依赖 ', 'Remove dependency ') + id}
                    >
                      {id}
                      <X size={13} />
                    </button>
                  ))}
                </div>
                <div className={css.checks}>
                  <label
                    title={t('审核通过后才派发后续阶段', 'Require approval before downstream stages start')}
                  >
                    <input
                      type="checkbox"
                      checked={!!stage.approval}
                      onChange={(e) => edit({ approval: e.target.checked })}
                    />
                    {t('人工审核', 'Human review')}
                  </label>
                  <label
                    title={t(
                      '仅为可安全重复执行的阶段开启自动重试',
                      'Enable automatic retries only for repeatable tasks',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={!!stage.safeRetry}
                      onChange={(e) => edit({ safeRetry: e.target.checked })}
                    />
                    {t('允许安全重试', 'Safe to retry')}
                  </label>
                </div>
              </div>
              <div className={css.file}>
                <span>JS</span>
                {stage.id || 'stage'}.js
                <button aria-expanded={help} onClick={() => setHelp(!help)}>
                  <CircleHelp size={14} />
                  {t('脚本参数', 'Script arguments')}
                </button>
              </div>
              {help && (
                <div className={css.help}>
                  <div>
                    <code>args.inputs</code>{' '}
                    {t(
                      '本次输入，也可直接用 args 访问同名参数。',
                      'Workflow inputs, also available directly on args.',
                    )}
                  </div>
                  <div>
                    <code>args.upstream</code>{' '}
                    {t('直接上游的有效产物，按阶段标识读取。', 'Accepted outputs keyed by dependency ID.')}
                  </div>
                  {candidates
                    .filter((item) => stage.dependsOn.includes(item.id))
                    .map((item, i) => (
                      <div key={i}>
                        <code>args.upstream[{JSON.stringify(item.id)}]</code> {item.name}
                      </div>
                    ))}
                  <div>
                    <code>args.feedback</code> {t('审核意见', 'Reviewer feedback')}
                  </div>
                  <div>
                    <code>args.previous</code> {t('上一版产物', 'Previous output')}
                  </div>
                  {t(
                    '请处理 agent() 返回的 null，并返回非空 JSON。',
                    'Handle null results from agent() and return non-null JSON.',
                  )}
                </div>
              )}
              <Script
                key={stages.length + '-' + selected}
                lang={lang}
                dark={dark}
                script={stage.script}
                change={(script) => edit({ script })}
              />
            </>
          )}
          {issues.length ? (
            <div className={css.error} role="alert">
              {issues.map(({ message, index }, i) =>
                index === undefined ? (
                  <div key={i}>
                    <CircleAlert size={14} />
                    {message}
                  </div>
                ) : (
                  <button key={i} onClick={() => select(index)}>
                    <CircleAlert size={14} />
                    {message}
                  </button>
                ),
              )}
            </div>
          ) : (
            <div className={css.valid}>
              <CircleCheck size={14} />
              {t('校验通过', 'Validation passed')}
              <small>{t('预览不会执行脚本', 'Preview does not run scripts')}</small>
            </div>
          )}
        </section>

        <section className={css.panel}>
          <div className={css.row}>
            <Network size={17} />
            <strong>{t('依赖图预览', 'Dependency preview')}</strong>
            <span>
              {stages.length} {t('个阶段', stages.length === 1 ? 'stage' : 'stages')}
            </span>
            <span>
              <FileCheck2 size={14} />
              {reviews} {t('处审核', reviews === 1 ? 'review' : 'reviews')}
            </span>
          </div>
          <div className={css.flow}>
            {issues.some((issue) => issue.graph) ? (
              <div className={css.empty}>
                <Network size={27} />
                {t('完善阶段和依赖后可预览', 'Complete the stages and dependencies to preview')}
              </div>
            ) : (
              <Flow
                stages={stages}
                lang={lang}
                dark={dark}
                selected={stage?.id}
                onSelect={(id) => select(stages.findIndex((item) => item.id === id))}
              />
            )}
          </div>
        </section>

        <section className={css.panel}>
          <div className={css.row}>
            <Braces size={17} />
            <strong>{t('输入参数', 'Inputs')}</strong>
            <span>args.inputs</span>
            <span>JSON</span>
          </div>
          <textarea
            aria-label={t('输入参数', 'Inputs')}
            spellCheck={false}
            aria-invalid={!validInputs(draft.inputs)}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </section>
      </div>
    </section>
  )
}
