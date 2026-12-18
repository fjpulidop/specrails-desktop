/**
 * The Spec of a card through `specrails_specs`: its record (criteria, decisions,
 * amendments, proofs, review findings, state) and its rules. Thin over the routes
 * in `project-router-tickets-record.ts`.
 *
 * Everything here that changes a Spec is the person's to do. The agent of a
 * mission reaches a Spec through its own tools; it can read through these, and
 * every write is refused for it: above all the rules, which it must never set.
 */
import { V2ToolError, result } from '../core/envelope'
import { api } from '../core/loopback'
import { asRecord, type Row } from '../core/text'
import { optionsOf } from '../core/views'
import type { V2CallContext } from '../core/registry'
import type { ProjectRow } from '../../../desktop-db'
import type { Ref } from '../core/refs'

type Target = (ctx: V2CallContext, args: Row) => { row: ProjectRow; id: number; ref: Ref }
const base = (row: ProjectRow): string => `/projects/${encodeURIComponent(row.id)}`

function personOnly(ctx: V2CallContext): void {
  if (ctx.firstPartyAgent === true) throw new V2ToolError('unauthorized', ctx.v2.t('specs.error.person_only'))
}
function view(ctx: V2CallContext, ref: Ref, body: Row, key: 'specs.summary.record' | 'specs.summary.record_changed') {
  const summary = asRecord(body.summary), criteria = asRecord(summary.criteria)
  return result({ ref, record: body.record, persisted: body.persisted === true, summary, rules: body.rules, changedRules: body.changed, ...(body.missing !== undefined ? { missing: body.missing } : {}), ...(body.marks !== undefined ? { marks: body.marks } : {}), ...(body.saved === true ? { saved: true } : {}) }, { summary: ctx.v2.t(key, { ref, criteria: String(criteria.total ?? 0) }), refs: { spec: ref } })
}

type Operation = { path: (args: Row) => string; method: 'POST' | 'PUT'; body: (args: Row) => unknown }

/** The action `specrails_specs` adds for a card's Spec: it reads, or changes when `options.op` says how. `target` resolves the spec ref of a call. */
export function specRecordActions(target: Target) {
  const option = (args: Row, key: string): string => {
    const value = optionsOf(args)[key]
    if (typeof value !== 'string' || !value) throw new V2ToolError('invalid_input', `Pass options.${key}.`)
    return encodeURIComponent(value)
  }
  const value = (args: Row): unknown => 'value' in optionsOf(args) ? { value: optionsOf(args).value } : {}
  const operations: Record<string, Operation> = {
    edit: { path: () => 'intent', method: 'PUT', body: args => asRecord(args.patch) },
    accept: { path: () => 'accept', method: 'POST', body: args => Array.isArray(optionsOf(args).criteria) ? { ids: optionsOf(args).criteria } : {} },
    dismiss: { path: args => `marks/${option(args, 'mark')}/dismiss`, method: 'POST', body: () => ({}) },
    decide: { path: () => 'decisions', method: 'POST', body: args => ({ text: optionsOf(args).text, reason: optionsOf(args).reason, criteria: optionsOf(args).criteria }) },
    amend: { path: () => 'amendments', method: 'POST', body: args => ({ change: optionsOf(args).change, criterionId: optionsOf(args).criterion, text: optionsOf(args).text, kind: optionsOf(args).kind, reason: optionsOf(args).reason }) },
    answer: { path: args => `amendments/${option(args, 'amendment')}/decide`, method: 'POST', body: args => ({ accept: optionsOf(args).accept }) },
    rule: { path: args => `rules/${option(args, 'rule')}`, method: 'PUT', body: value },
    check: { path: () => 'check', method: 'POST', body: () => ({}) },
    save: { path: () => 'save', method: 'POST', body: () => ({}) },
  }
  const projectRules = async (ctx: V2CallContext, args: Row, change: boolean): Promise<unknown> => {
    const row = ctx.v2.project(args)
    const body = change ? await api(ctx, 'PUT', `${base(row)}/spec-rules/${option(args, 'rule')}`, value(args)) : await api(ctx, 'GET', `${base(row)}/spec-rules`)
    return result({ rules: body.rules, changed: body.changed, defaults: body.defaults }, { summary: ctx.v2.t('specs.summary.rules', { project: row.name }) })
  }
  const read = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    if (args.ref === undefined) return projectRules(ctx, args, false)
    const { row, id, ref } = target(ctx, args)
    return view(ctx, ref, await api(ctx, 'GET', `${base(row)}/tickets/${id}/record`), 'specs.summary.record')
  }
  const change = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    personOnly(ctx)
    const name = String(optionsOf(args).op ?? '')
    const operation = operations[name]
    if (!operation) throw new V2ToolError('invalid_input', `options.op is one of ${Object.keys(operations).join(', ')}.`)
    if (args.ref === undefined) {
      if (name !== 'rule') throw new V2ToolError('invalid_input', 'Without a spec ref only op rule applies: it changes the project\'s own rule.')
      return projectRules(ctx, args, true)
    }
    const { row, id, ref } = target(ctx, args)
    return view(ctx, ref, await api(ctx, operation.method, `${base(row)}/tickets/${id}/record/${operation.path(args)}`, operation.body(args)), 'specs.summary.record_changed')
  }
  return {
    record: {
      tier: (args: Row) => optionsOf(args).op === undefined ? 'read' as const : optionsOf(args).op === 'rule' ? 'destructive' as const : 'write' as const,
      handler: (ctx: V2CallContext, args: Row): Promise<unknown> => optionsOf(args).op === undefined ? read(ctx, args) : change(ctx, args),
      doc: 'The Spec of a card (ref): state (intent|saved|building|stopped|delivered|closed|discarded), criteria (C1…, checkable or for the person to judge), open questions, reader marks (M1…), decisions (D1…), amendments (A1…), proofs, review findings (R1…), the rules in force, and summary.missing (what an Intent lacks before it can be saved). persisted false: a card from before criteria, read as an Intent. Without ref: the rules every Spec of the project starts with. '
        + 'To change it pass options.op; changes are the person\'s, and the agent of a mission cannot make them. edit (an Intent before it is saved; patch: title, problem, outcome, criteria [{id?, text, kind: checkable|judgement}] as the whole list, constraints, outOfScope, repositoryIds, openQuestions [{question, answer?, delegated?}]); accept (options.criteria [C1…], or all); dismiss (options.mark M1: "it is fine as it is"); check (a fresh reader, who sees only the Intent, marks what cannot be observed, what no criterion covers and what it would have to guess; after the first time it reads only what changed); save (the Intent becomes a Spec: it needs nothing missing and no mark left open, and reads first what was not read); decide (options.text, options.reason, options.criteria); amend a saved Spec (options.change added|changed|retired, options.criterion, options.text, options.kind, options.reason); answer an amendment an agent asked for (options.amendment A1, options.accept); rule (options.rule machine|keepTheBar|budget|personOnly|noProgress|specrailsFailure, options.value, omit it for the default; without ref it changes the project\'s rule). Values: budget {minutes, spendUsd} with null for no limit; noProgress {warnAt, stopAt} or null; machine {strict, allow[]}; personOnly {provided[]}; specrailsFailure {retries}; keepTheBar boolean.',
    },
  }
}
