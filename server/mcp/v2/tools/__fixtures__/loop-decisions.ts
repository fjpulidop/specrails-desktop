import type { LoopGraph } from '../../../../modules/loops/runtime/loop-graph'
import type { DefinitionLoopInvocation, DefinitionRuntimeResult } from '../../../../modules/loops/runtime/loop-definition-run'
import { DECISION_OPTIONS, IMPLEMENT_OPEN_FINDINGS_END } from '../../../../modules/loops/runtime/loop-implement-recipe'

/** The Implement recipe's own ids for "deliver with the open findings" and the end it reaches. */
const DELIVER_WITH_FINDINGS_OPTION = DECISION_OPTIONS.deliver
const ACCEPTED_WITH_FINDINGS_END = IMPLEMENT_OPEN_FINDINGS_END

/**
 * Definition fixture for the decisions a loop asks the person instead of failing: the correction
 * budget is spent with the checks green, the review found work outside the approved scope, a
 * check failed and the fix could not reproduce it. Each is a Core `question` node with choices
 * (`options`, `recommended`, `endsRun`), a `condition` per choice and the `end` it leads to, the
 * shape the Implement and Intent → Spec recipes use.
 *
 * `coreStandIn` plays Core for these graphs: it pauses on the question with the interrupt Core
 * builds from the node's parameters (Core `structuredQuestion`), and on resume routes the
 * person's answer through the graph's own conditions to an `end`. Everything between the MCP
 * call and this boundary is the app's real code.
 */

type Option = { id: string; label: string; meaning: string }
export interface DecisionFixture {
  /** The question node (its id is the path the answer is read from: `$outputs.<id>.response.optionId`). */
  question: string
  graph: LoopGraph
  options: Option[]
  recommended: string | undefined
  endsRun: string[]
}

const core = (id: string, kind: string, params: Record<string, unknown>, y: number) => ({ id, type: 'core' as const, position: { x: 0, y }, data: { kind, label: id, params } })

/** start → question → one condition per choice → its end; no choice matched (a free answer) → `fallback`. */
function decision(question: string, params: { text: string; why: string; detail?: string }, options: Option[], recommended: string | undefined, endsRun: string[],
  routes: Record<string, { end: string; outcome: 'success' | 'failure'; reason?: string }>, fallback: string): DecisionFixture {
  const nodes: LoopGraph['nodes'] = [{ id: 'start', type: 'start', position: { x: 0, y: 0 } } as LoopGraph['nodes'][number]]
  const edges: LoopGraph['edges'] = []
  const edge = (source: string, target: string, label?: string) => { edges.push({ id: `${source}-${label ?? 'next'}-${target}`, source, target, ...(label ? { label } : {}) } as LoopGraph['edges'][number]) }
  nodes.push(core(question, 'question', { ...params, options, ...(recommended ? { recommended } : {}), endsRun }, 100) as LoopGraph['nodes'][number])
  edge('start', question)
  const ends = new Map<string, { outcome: 'success' | 'failure'; reason?: string }>()
  let previous = question, label: string | undefined = 'next'
  for (const [index, option] of options.entries()) {
    const route = routes[option.id]!
    const condition = `${question}-is-${index}`
    nodes.push(core(condition, 'condition', { expr: `$outputs.${question}.response.optionId == "${option.id}"` }, 200 + index * 100) as LoopGraph['nodes'][number])
    edge(previous, condition, label)
    edge(condition, route.end, 'true')
    ends.set(route.end, route)
    previous = condition
    label = 'false'
  }
  edge(previous, fallback, 'false')
  for (const [id, end] of ends) nodes.push(core(id, 'end', { outcome: end.outcome, ...(end.reason ? { reason: end.reason } : {}) }, 900) as LoopGraph['nodes'][number])
  return { question, graph: { nodes, edges, config: { maxIterations: 6, timeoutMinutes: 0 } } as LoopGraph, options, recommended, endsRun }
}

export const BUDGET_SPENT = decision('budget',
  { text: 'The correction budget is spent and the checks pass, but the review still has 2 findings. What now?', why: 'Three correction rounds ran for this ticket.',
    detail: 'Open findings:\n- The empty state has no test\n- [advice] rename the helper' },
  [
    { id: 'one-more-round', label: 'One more round', meaning: 'Runs one more correction round on the open findings, then reviews again.' },
    { id: DELIVER_WITH_FINDINGS_OPTION, label: 'Deliver with the open findings', meaning: 'Delivers the change for your review with the open findings listed; it is marked as accepted with open findings.' },
    { id: 'stop', label: 'Stop here', meaning: 'Ends the run; the work stays in its worktree.' },
  ], 'one-more-round', ['stop'],
  {
    'one-more-round': { end: 'another-round', outcome: 'success' },
    [DELIVER_WITH_FINDINGS_OPTION]: { end: ACCEPTED_WITH_FINDINGS_END, outcome: 'success' },
    stop: { end: 'correction-exhausted', outcome: 'failure', reason: 'Stopped by you with the correction budget spent.' },
  }, 'another-round')

export const SCOPE_DECISION = decision('scope',
  { text: 'The change also adds a CSV export that the spec does not ask for. Keep it?', why: 'The review found work outside the approved scope.' },
  [
    { id: 'keep', label: 'Keep it as a requirement', meaning: 'Adds it to the spec, derives it again and reviews the result.' },
    { id: 'revert', label: 'Remove it', meaning: 'One bounded correction removes the extra work.' },
    { id: 'stop', label: 'Stop here', meaning: 'Ends the run; nothing is delivered.' },
  ], 'keep', ['stop'],
  { keep: { end: 'rederived', outcome: 'success' }, revert: { end: 'reverted', outcome: 'success' }, stop: { end: 'scope-decision', outcome: 'failure', reason: 'Stopped by you at the scope decision.' } }, 'rederived')

export const UNREPRODUCED_FAILURE = decision('unreproduced',
  { text: 'npm test failed once and the fix could not reproduce the failure. What now?', why: 'The check passed when it ran again on the same code.' },
  [
    { id: 'verify-again', label: 'Run the checks again', meaning: 'Runs the whole verification once more on the unchanged code.' },
    { id: 'fix-anyway', label: 'Look for the cause', meaning: 'One more correction round with the failing output.' },
    { id: 'stop', label: 'Stop here', meaning: 'Ends the run; the work stays in its worktree.' },
  ], 'verify-again', ['stop'],
  { 'verify-again': { end: 'verified-again', outcome: 'success' }, 'fix-anyway': { end: 'fixing', outcome: 'success' }, stop: { end: 'correction-stalled', outcome: 'failure', reason: 'Stopped by you: the failure could not be reproduced.' } }, 'fixing')

/** Where the choice `option` of a recipe question leads in its decision fixture. */
export const pickedEnd = (option: string): string => `picked-${option}`

/**
 * A decision fixture built from a question node of a built-in recipe: the node's own id, text, why,
 * choices, recommended choice and run-ending choices, exactly as the recipe compiles them. Each
 * choice leads to its own end (`pickedEnd`), so a test can tell which one reached the run. Text
 * the recipe interpolates at run time (`{{run.*}}`, `{{outputs.*}}`) is replaced by a sample value,
 * as Core does before it raises the question.
 */
export function recipeQuestion(graph: LoopGraph, question: string): DecisionFixture {
  const params = paramsOf(graph, question) as { text?: unknown; why?: unknown; options?: unknown; recommended?: unknown; endsRun?: unknown }
  if (kindOf(graph, question) !== 'question' || !Array.isArray(params.options)) throw new Error(`fixture: ${question} is not a question with choices`)
  const sample = (value: unknown): string => String(value ?? '').replace(/\{\{[^}]+\}\}/g, 'sample')
  const options = (params.options as Option[]).map(option => ({ id: option.id, label: option.label, meaning: option.meaning }))
  const endsRun = Array.isArray(params.endsRun) ? params.endsRun.map(String) : []
  const routes = Object.fromEntries(options.map(option => [option.id, { end: pickedEnd(option.id), outcome: endsRun.includes(option.id) ? 'failure' as const : 'success' as const, ...(endsRun.includes(option.id) ? { reason: `Ended by the choice ${option.id}.` } : {}) }]))
  return decision(question, { text: sample(params.text), why: sample(params.why) }, options, typeof params.recommended === 'string' ? params.recommended : undefined, endsRun, routes, pickedEnd(options[0]!.id))
}

type Row = Record<string, unknown>
const paramsOf = (graph: LoopGraph, id: string): Row => ((graph.nodes.find(node => node.id === id) as { data?: { params?: Row } } | undefined)?.data?.params ?? {})
const kindOf = (graph: LoopGraph, id: string): string | undefined => (graph.nodes.find(node => node.id === id) as { data?: { kind?: string } } | undefined)?.data?.kind
const follow = (graph: LoopGraph, source: string, label: string): string => {
  const edge = graph.edges.find(candidate => candidate.source === source && ((candidate as { label?: string }).label ?? 'next') === label)
  if (!edge) throw new Error(`fixture: no "${label}" edge from ${source}`)
  return edge.target
}

/** The interrupt Core raises for a `question` node with choices (Core `structuredQuestion` + the piece's request). */
export function questionInterrupt(runId: string, fixture: DecisionFixture, round = 1, detail?: string) {
  const params: Row = { ...paramsOf(fixture.graph, fixture.question), ...(detail !== undefined ? { detail } : {}) }
  const options = params.options as Option[]
  const lines = options.map(option => `- ${option.label}: ${option.meaning}${option.id === params.recommended ? ' (recommended)' : ''}`)
  const attemptId = `${runId}-${fixture.question}-${round}`
  return {
    // Core gives every question it raises its own interrupt id, also when the same node asks again.
    id: round === 1 ? `${runId}:interrupt:${fixture.question}` : `${runId}:interrupt:${fixture.question}:${round}`, nodePath: fixture.question, scopeId: 'root', kind: 'question' as const, attemptId,
    value: {
      kind: 'question', prompt: [params.text, '', params.why, '', 'Options:', ...lines].join('\n'), text: params.text, why: params.why, options, recommended: params.recommended, endsRun: params.endsRun,
      ...(typeof params.detail === 'string' ? { detail: params.detail } : {}), nodePath: fixture.question, scopeId: 'root', attemptId,
    },
  }
}

export interface CoreCall { resume: boolean; answer?: string; optionId?: string; interruptId?: string }

/**
 * Core for one decision graph. First invocation: pause on the question. Resumed with an answer:
 * evaluate the graph's conditions on it and end. `calls` records what reached this boundary
 * (what the bridge turns into `--answer`, `--option`, `--interrupt`).
 *
 * `again`: the choice that sends the run round once more (a correction round) and brings it back
 * to the SAME question node with other findings (`detail`), as a new question with its own
 * interrupt id. It happens once; the second question is answered like any other.
 */
export function coreStandIn(fixture: DecisionFixture, calls: CoreCall[], at = '2026-12-09T10:00:00.000Z', again?: { option: string; detail: string }) {
  let sequence = 0, round = 1
  return async (input: DefinitionLoopInvocation): Promise<DefinitionRuntimeResult> => {
    const runId = input.runId
    const interrupt = questionInterrupt(runId, fixture, round, round > 1 ? again?.detail : undefined)
    const event = (type: string, nodePath: string, extra: Row = {}) => {
      sequence += 1
      input.onRuntimeEvent({ type: 'workflow-event', event: { id: `${runId}:${sequence}`, runId, sequence, type, nodePath, stepId: nodePath, scopeId: 'root', visit: 1, attempt: 1, attemptId: `${runId}-${nodePath}-1`, timestamp: at, ...extra } })
    }
    calls.push({ resume: input.resume === true, ...(input.answer !== undefined ? { answer: input.answer } : {}), ...(input.optionId !== undefined ? { optionId: input.optionId } : {}), ...(input.interruptId !== undefined ? { interruptId: input.interruptId } : {}) })
    if (!input.resume) {
      event('step_started', fixture.question)
      event('step_paused', fixture.question, { request: interrupt.value })
      sequence += 1
      input.onRuntimeEvent({ type: 'runtime-result', engineVersion: 2, runId, status: 'paused', pendingInterrupts: [interrupt], revision: sequence, eventCursor: sequence })
      return { text: '', runtimeStatus: 'paused', pendingInterrupts: [interrupt] }
    }
    if (input.interruptId !== interrupt.id) throw new Error(`fixture: the answer names no pending interrupt (${String(input.interruptId)})`)
    if (input.optionId !== undefined && !fixture.options.some(option => option.id === input.optionId)) throw new Error(`fixture: Core refuses an option the question never offered (${input.optionId})`)
    // The answer as Core stores it on the question node: `{ optionId, answer }` for a choice, the text otherwise.
    const response = input.optionId !== undefined ? { optionId: input.optionId, answer: input.answer ?? '' } : input.answer ?? ''
    event('step_succeeded', fixture.question, { outcome: 'next' })
    if (again && round === 1 && input.optionId === again.option) {
      round = 2
      const next = questionInterrupt(runId, fixture, round, again.detail)
      event('step_started', fixture.question)
      event('step_paused', fixture.question, { request: next.value })
      sequence += 1
      input.onRuntimeEvent({ type: 'runtime-result', engineVersion: 2, runId, status: 'paused', pendingInterrupts: [next], revision: sequence, eventCursor: sequence })
      return { text: '', runtimeStatus: 'paused', pendingInterrupts: [next] }
    }
    let node = follow(fixture.graph, fixture.question, 'next')
    while (kindOf(fixture.graph, node) === 'condition') {
      const match = /^\$outputs\.([A-Za-z0-9_-]+)\.response\.optionId == "([a-z0-9-]+)"$/.exec(String(paramsOf(fixture.graph, node).expr))
      if (!match || match[1] !== fixture.question) throw new Error(`fixture: unsupported condition on ${node}`)
      const outcome = typeof response === 'object' && response.optionId === match[2] ? 'true' : 'false'
      event('step_started', node)
      event('step_succeeded', node, { outcome })
      node = follow(fixture.graph, node, outcome)
    }
    const end = paramsOf(fixture.graph, node)
    event('step_started', node)
    event('step_succeeded', node, { outcome: end.outcome })
    const ok = end.outcome === 'success'
    const completion = { ok, verified: true, reasons: typeof end.reason === 'string' ? [end.reason] : [] }
    sequence += 1
    input.onRuntimeEvent({ type: 'runtime-result', engineVersion: 2, runId, status: ok ? 'succeeded' : 'failed', pendingInterrupts: [], completion, revision: sequence, eventCursor: sequence })
    return ok ? { text: 'done', runtimeStatus: 'succeeded', completion } : { text: '', runtimeStatus: 'failed', failed: true, errorText: completion.reasons.join('; '), completion }
  }
}
