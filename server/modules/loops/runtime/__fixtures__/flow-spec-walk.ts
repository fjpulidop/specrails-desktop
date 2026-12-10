// A small interpreter of a compiled Intent → Spec definition, for the recipe's routing tests.
//
// It walks the definition as Core's engine routes it: conditions are evaluated, assigns update the
// run variables, every `{{run.*}}` and `{{outputs.*}}` a node interpolates must exist when the node
// runs (Core fails the node otherwise), and every outcome must have an edge. The pieces that do real
// work (derive, role turns, verify, the trace, the archive) and the person's answers are scripted
// by the test. Expressions use a copy of Core's closed grammar; the paired run of the same
// scenarios swaps in Core's own parser, so a difference between the two fails there.
import type { CoreWorkflowDefinition } from '../loop-definition'

export interface WalkState { $outputs: Record<string, unknown>; $vars: Record<string, unknown> }
export type Evaluate = (expr: string, state: WalkState) => boolean
export interface Step { outcome: string; output?: unknown }
/** One entry per visit of the node; the last one repeats. A function sees the state when the node runs. */
export type Script = Record<string, Array<Step | ((state: WalkState) => Step)>>
export interface WalkResult {
  path: string[]
  end: string
  /** The end node's params, with its reason interpolated. */
  completion: Record<string, unknown>
  vars: Record<string, unknown>
  /** The interpolated params of every visit of a node, in order. */
  params: Record<string, Array<Record<string, unknown>>>
  visits(node: string): number
}

function lookup(state: WalkState, path: string): unknown {
  let value: unknown = state
  for (const part of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

type Token = { value: string; kind: 'literal' | 'path' | 'symbol' | 'regex' | 'function'; literal?: unknown }

/** Core's expression grammar (`engine/expressions.ts`), statement for statement. */
export const evaluateExpression: Evaluate = (source, state) => {
  const tokens: Token[] = []
  let cursor = 0
  while (cursor < source.length) {
    if (/\s/.test(source[cursor]!)) { cursor += 1; continue }
    const rest = source.slice(cursor)
    let match: RegExpExecArray | null
    if ((match = /^(?:&&|\|\||==|!=|<=|>=|[!<>() ,])/.exec(rest))) tokens.push({ value: match[0], kind: 'symbol' })
    else if ((match = /^\$(?:outputs|vars|verified|attempts|item)(?:\.[A-Za-z0-9_-]+)*/.exec(rest))) tokens.push({ value: match[0], kind: 'path' })
    else if ((match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")/.exec(rest))) tokens.push({ value: match[0], kind: 'literal', literal: JSON.parse(match[0]) })
    else if ((match = /^(?:exists|matches)\b/.exec(rest))) tokens.push({ value: match[0], kind: 'function' })
    else if ((match = /^\/(?:[^/\\\r\n]|\\.)*\//.exec(rest))) tokens.push({ value: match[0], kind: 'regex', literal: new RegExp(match[0].slice(1, -1)) })
    else throw new Error(`Unexpected expression token at ${cursor}: ${source}`)
    cursor += match[0].length
  }
  let index = 0
  const take = (value: string): void => { if (tokens[index++]?.value !== value) throw new Error(`Expected ${value} in ${source}`) }
  const primary = (): (() => unknown) => {
    const token = tokens[index++]
    if (!token) throw new Error(`Unexpected end of expression: ${source}`)
    if (token.value === '!') { const operand = primary(); return () => !operand() }
    if (token.value === '(') { const body = binary(0); take(')'); return body }
    if (token.kind === 'literal') return () => token.literal
    if (token.kind === 'path') return () => lookup(state, token.value)
    if (token.kind === 'function') {
      take('(')
      const operand = binary(0)
      if (token.value === 'exists') { take(')'); return () => operand() !== undefined && operand() !== null }
      take(',')
      const pattern = tokens[index++]
      if (pattern?.kind !== 'regex') throw new Error('matches requires a literal regular expression')
      take(')')
      return () => { const value = operand(); return typeof value === 'string' && (pattern.literal as RegExp).test(value) }
    }
    throw new Error(`Unexpected ${token.value} in ${source}`)
  }
  const precedence: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4 }
  const binary = (min: number): (() => unknown) => {
    let left = primary()
    while ((precedence[tokens[index]?.value ?? ''] ?? -1) >= min) {
      const operator = tokens[index++]!.value
      const right = binary(precedence[operator]! + 1)
      const previous = left
      left = () => {
        const a = previous()
        if (operator === '&&') return Boolean(a) && Boolean(right())
        if (operator === '||') return Boolean(a) || Boolean(right())
        const b = right()
        if (operator === '==') return a === b
        if (operator === '!=') return a !== b
        if (!((typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string'))) return false
        if (operator === '<') return a < b
        if (operator === '<=') return a <= b
        if (operator === '>') return a > b
        return a >= b
      }
    }
    return left
  }
  const expression = binary(0)
  if (index !== tokens.length) throw new Error(`Unexpected trailing expression tokens: ${source}`)
  return Boolean(expression())
}

/** Core's `interpolateParams`: a missing run variable or output is an error, as it is in the engine. */
function interpolate(value: unknown, state: WalkState, node: string): unknown {
  if (typeof value === 'string') return value.replace(/\{\{\{\{|\{\{run\.([A-Za-z][A-Za-z0-9_-]*)\}\}|\{\{outputs\.([A-Za-z][A-Za-z0-9_.-]*)\}\}|\{\{history\.text\}\}/g, (token, name: string | undefined, output: string | undefined) => {
    if (token === '{{{{') return '{{'
    if (token === '{{history.text}}') return ''
    if (output) {
      const resolved = lookup(state, '$outputs.' + output)
      if (resolved === undefined) throw new Error(`output_missing at ${node}: ${output}`)
      return typeof resolved === 'string' ? resolved : JSON.stringify(resolved)
    }
    if (!name || !Object.hasOwn(state.$vars, name)) throw new Error(`run_var_missing at ${node}: ${name ?? ''}`)
    const replacement = state.$vars[name]
    return replacement !== null && typeof replacement === 'object' ? JSON.stringify(replacement) : String(replacement)
  })
  if (Array.isArray(value)) return value.map(item => interpolate(item, state, node))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, interpolate(entry, state, node)]))
  return value
}

export function walkDefinition(definition: CoreWorkflowDefinition, script: Script, evaluate: Evaluate = evaluateExpression, limit = definition.maxTransitions): WalkResult {
  // Core supplies the change name of the run.
  const state: WalkState = { $outputs: {}, $vars: { changeId: 'the-change' } }
  const path: string[] = [], params: WalkResult['params'] = {}, counts = new Map<string, number>()
  let current = definition.entry
  for (let transition = 0; transition < limit; transition++) {
    const node = definition.nodes[current]
    if (!node) throw new Error(`Unknown node ${current} (after ${path.at(-1) ?? 'start'})`)
    path.push(current)
    const visit = counts.get(current) ?? 0
    counts.set(current, visit + 1)
    const resolved = interpolate(node.params, state, current) as Record<string, unknown>
    ;(params[current] ??= []).push(resolved)
    if (node.kind === 'end') return { path, end: current, completion: resolved, vars: state.$vars, params, visits: id => counts.get(id) ?? 0 }
    let step: Step
    if (node.kind === 'condition') step = { outcome: evaluate(String(node.params.expr), state) ? 'true' : 'false' }
    else if (node.kind === 'assign') {
      const set = (resolved.set ?? {}) as Record<string, unknown>, increment = (resolved.increment ?? {}) as Record<string, unknown>
      if (Object.keys(set).some(name => name in increment)) throw new Error(`invalid_assignment at ${current}: set and increment overlap`)
      const vars: Record<string, unknown> = { ...set }
      for (const [name, delta] of Object.entries(increment)) {
        const previous = state.$vars[name]
        if (typeof previous !== 'number' || typeof delta !== 'number') throw new Error(`invalid_assignment at ${current}: ${name} is not a number`)
        vars[name] = previous + delta
      }
      Object.assign(state.$vars, vars)
      step = { outcome: 'next', output: { vars } }
    } else {
      const entries = script[current]
      if (!entries?.length) throw new Error(`No script for ${node.kind} node ${current} (path: ${path.join(' > ')})`)
      const entry = entries[Math.min(visit, entries.length - 1)]!
      step = typeof entry === 'function' ? entry(state) : entry
    }
    if (step.output !== undefined) state.$outputs[current] = step.output
    const next = node.ends[step.outcome]
    if (typeof next !== 'string') throw new Error(`Node ${current} has no edge for outcome ${step.outcome}`)
    current = next
  }
  throw new Error(`The walk did not end within ${limit} transitions: ${path.slice(-30).join(' > ')}`)
}
