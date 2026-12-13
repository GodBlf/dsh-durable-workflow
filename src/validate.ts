import { parse } from 'acorn'
import type { Data, Draft, Lang } from './model'

interface Issue {
  message: string
  index?: number
  graph?: boolean
}

function isJson(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  if (Array.isArray(value)) return value.every(isJson)
  return validInputs(value)
}

export function validInputs(value: unknown): value is Data {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(isJson)
}

export function diagnostics(draft: Draft, lang: Lang): Issue[] {
  const zh = lang === 'zh'
  const issues: Issue[] = []
  const { stages } = draft
  if (!draft.name.trim()) issues.push({ message: zh ? '工作流名称不能为空' : 'Enter a workflow name' })
  if (!stages.length)
    issues.push({ graph: true, message: zh ? '至少添加一个阶段' : 'Add at least one stage' })
  if (!validInputs(draft.inputs)) {
    issues.push({ message: zh ? '输入参数必须是有效的 JSON 对象' : 'Inputs must be a valid JSON object' })
  }
  function report(index: number, reason: string, graph = true) {
    issues.push({ index, graph, message: `${index + 1} · ${stages[index].name} — ${reason}` })
  }

  const ids = new Map<string, number>()
  stages.forEach(({ id, name, dependsOn, script }, index) => {
    if (!id || id !== id.trim() || Object.hasOwn(Object.prototype, id)) {
      report(
        index,
        zh
          ? '阶段标识不可用，请移除首尾空格或更换标识'
          : 'Choose another stage ID without surrounding spaces',
      )
    }
    if (ids.has(id)) report(index, `${zh ? '阶段标识重复' : 'Duplicate stage ID'} ${id}`)
    ids.set(id, index)
    if (new Set(dependsOn).size !== dependsOn.length) report(index, zh ? '重复依赖' : 'Duplicate dependency')
    if (!name.trim()) report(index, zh ? '阶段名称不能为空' : 'Enter a stage name', false)
    if (!script.trim()) report(index, zh ? '脚本不能为空' : 'Enter a script', false)
    try {
      // Mirror the dsh async script wrapper without evaluating any user code.
      parse(`(async () => {\n${script}\n})()`, { ecmaVersion: 'latest' })
    } catch (error) {
      const loc = (error as { loc?: { line: number; column: number } }).loc
      const lines = script.split(/\r\n?|\n|\u2028|\u2029/)
      const position =
        loc && loc.line <= lines.length + 1
          ? `${loc.line - 1}:${loc.column + 1}`
          : `${lines.length}:${lines.at(-1)!.length + 1}`
      report(index, `${zh ? '脚本语法错误' : 'Syntax error'} · ${position}`, false)
    }
  })

  const path = new Set<string>()
  const done = new Set<string>()
  function visit(index: number) {
    const { id, dependsOn } = stages[index]
    if (done.has(id)) return
    path.add(id)
    for (const dep of dependsOn) {
      const next = ids.get(dep)
      if (next === undefined) {
        report(index, `${zh ? '缺失依赖' : 'Missing dependency'} ${dep}`)
      } else if (path.has(dep)) {
        const cycle = [...path].slice([...path].indexOf(dep)).concat(dep)
        report(next, `${zh ? '依赖环路' : 'Dependency cycle'} ${cycle.join(' → ')}`)
      } else {
        visit(next)
      }
    }
    path.delete(id)
    done.add(id)
  }
  stages.forEach((_, index) => visit(index))
  return issues
}

export function validate(draft: Draft): string[] {
  return diagnostics(draft, 'zh').map((issue) => issue.message)
}
