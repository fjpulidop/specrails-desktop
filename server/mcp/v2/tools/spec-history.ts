/**
 * The history of a Spec through `specrails_specs(record)`: what changed in it, what it said each time, bringing one of
 * those versions back, and taking something out of it. Thin over `project-router-tickets-history.ts`.
 *
 * Anyone may read it. The rest is the person's, always after a preview made at that moment: a version comes back only
 * while the Spec is the one of the preview, and what is taken out cannot be put back.
 */
import type { ProjectRow } from '../../../desktop-db'
import { McpApiError } from '../../tools/types'
import { cloudOf, elsewhereHold, minute } from '../core/cloud'
import { shortHash } from '../core/canonical'
import type { ConfirmClass } from '../core/decision-state'
import { PreviewOutdated, V2ToolError, result } from '../core/envelope'
import { api } from '../core/loopback'
import { formatRef, type Ref } from '../core/refs'
import type { PreviewInput, V2CallContext } from '../core/registry'
import { asRecord, type Row } from '../core/text'
import { untrusted } from '../core/untrusted'
import { optionsOf } from '../core/views'

type Target = (ctx: V2CallContext, args: Row) => { row: ProjectRow; id: number; ref: Ref }

export const HISTORY_OPS = ['history', 'bring_back', 'forget_version', 'clear_history'] as const
type HistoryOp = typeof HISTORY_OPS[number]
export const historyOp = (args: Row): HistoryOp | null => HISTORY_OPS.find((op) => op === optionsOf(args).op) ?? null
export const historyConfirm = (op: HistoryOp): ConfirmClass | null => op === 'history' ? null : op === 'bring_back' ? 'risky' : 'irreversible'

/** What a Spec says, as `DEFINITION_FIELDS` of the specs module names it. Another computer may name something else: it is left out. */
const FIELDS = ['title', 'description', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions', 'repositories', 'priority', 'labels', 'assignee', 'nonGoals', 'intent']
const WAYS = ['card', 'intent', 'amendments', 'new']
const REFUSALS = ['unknown-version', 'nothing-to-bring-back', 'changed-since', 'being-built', 'person-only']
const LINE = ['/computer/name', '/changed', '/ref']

const fieldsOf = (ctx: V2CallContext, value: unknown): string => [...new Set((Array.isArray(value) ? value : []).filter((field) => FIELDS.includes(field)).map((field) => ctx.v2.t(`specs.field.${String(field)}`)))].join(', ')
const whenOf = (line: unknown): string => (minute(String(asRecord(line).at ?? '')) ?? '').replace('T', ' ').replace('Z', ' UTC')
const codeOf = (error: unknown): string => error instanceof V2ToolError && error.cause instanceof McpApiError ? String(asRecord(error.cause.data).error ?? '') : ''

/** The mark of what this call showed the person: `ctx.v2` is made for each one. */
const shownOf = new WeakMap<object, string>()

export function specHistoryOps(target: Target) {
  const place = (ctx: V2CallContext, args: Row): { row: ProjectRow; ref: Ref; id: number; path: string; of: (version: string) => string } => {
    if (args.ref === undefined) throw new V2ToolError('invalid_input', 'Name the Spec with ref: its history is its own.')
    const { row, id, ref } = target(ctx, args), path = `/projects/${encodeURIComponent(row.id)}/tickets/${id}/history`
    return { row, id, ref, path, of: (version) => `${path}/${encodeURIComponent(version)}` }
  }
  const versionOf = (args: Row): string => {
    const { version } = optionsOf(args)
    if (typeof version !== 'string' || !version) throw new V2ToolError('invalid_input', 'Pass options.version: the id of a change that op history lists with kept true.')
    return version
  }
  const asNew = (args: Row): boolean => optionsOf(args).asNew === true
  /** A refusal of the history, in the words of the app. */
  const inWords = (ctx: V2CallContext, error: unknown): unknown => {
    const code = codeOf(error)
    return error instanceof V2ToolError && REFUSALS.includes(code) ? new V2ToolError(error.code, ctx.v2.t(`specs.refused.version.${code}`)) : error
  }
  const ask = async (ctx: V2CallContext, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<Row> => {
    try { return await api(ctx, method, path, body) } catch (error) { throw inWords(ctx, error) }
  }
  const look = (ctx: V2CallContext, args: Row): Promise<Row> => ask(ctx, 'GET', `${place(ctx, args).of(versionOf(args))}${asNew(args) ? '?asNew=1' : ''}`)
  /** Why it cannot come back now; empty when it can. */
  const refusedWords = (ctx: V2CallContext, seen: Row): string => {
    const code = String(asRecord(seen.refused).code ?? '')
    if (!code) return ''
    const criteria = asRecord(seen.version).criteria, key = code === 'nothing-to-bring-back' && seen.way === 'amendments' && !(Array.isArray(criteria) && criteria.length) ? 'no-criteria-then' : code
    return REFUSALS.includes(code) ? ctx.v2.t(`specs.refused.version.${key}`) : String(asRecord(seen.refused).detail ?? code)
  }
  /** What would come out of it, in one breath: what changes, what does not come back and what changes in Jira. */
  const outcome = (ctx: V2CallContext, seen: Row): string => [
    ctx.v2.t(`specs.version.way.${WAYS.includes(String(seen.way)) ? String(seen.way) : 'intent'}`),
    ...([['changes', seen.changes], ['stays', seen.stays], ['jira', seen.jira]] as const).flatMap(([key, value]) => { const fields = fieldsOf(ctx, value); return fields ? [ctx.v2.t(`specs.version.${key}`, { fields })] : [] }),
  ].join(' ')

  const read = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    const { ref, path } = place(ctx, args), { after, version } = optionsOf(args), t = ctx.v2.t
    if (version !== undefined) {
      const seen = await look(ctx, args), refused = refusedWords(ctx, seen), differs = fieldsOf(ctx, seen.way === 'new' ? seen.changes : [...(Array.isArray(seen.changes) ? seen.changes : []), ...(Array.isArray(seen.stays) ? seen.stays : [])])
      return result({ ref, line: seen.line, version: seen.version, now: seen.now, bringBack: { way: seen.way, changes: seen.changes, stays: seen.stays, jira: seen.jira, ...(refused ? { refused } : {}) } }, {
        summary: [t('specs.summary.version', { ref, when: whenOf(seen.line) }), differs ? t('specs.version.differs', { fields: differs }) : ''].filter(Boolean).join(' '),
        untrusted: untrusted('/data/version', '/data/now', ...LINE.map((part) => `/data/line${part}`)),
      })
    }
    const query = new URLSearchParams({ limit: String(typeof args.limit === 'number' ? Math.min(Math.max(1, Math.floor(args.limit)), 100) : 25), ...(typeof after === 'string' && after ? { after } : {}) })
    const body = await ask(ctx, 'GET', `${path}?${query.toString()}`), total = Number(body.total ?? 0)
    return result({ ref, changes: body.changes, total, older: body.older, unexplained: body.unexplained === true, next: body.next ?? null }, {
      summary: t(total === 1 ? 'specs.summary.history_one' : 'specs.summary.history', { ref, count: String(total) }),
      ...(body.unexplained === true ? { warnings: [t('specs.warning.unexplained')] } : {}),
      untrusted: untrusted(...LINE.map((part) => `/data/changes/*${part}`)),
    })
  }

  const personOnly = (ctx: V2CallContext): void => { if (ctx.firstPartyAgent === true) throw new V2ToolError('unauthorized', ctx.v2.t('specs.error.person_only')) }
  /** Nobody is asked about what another computer has: here it is only read. */
  const refuseElsewhere = async (ctx: V2CallContext, row: ProjectRow, id: number): Promise<void> => {
    const { hold } = elsewhereHold(ctx, (await (await cloudOf(ctx)).project(row.id)).spec(id))
    if (hold) throw new V2ToolError('conflict', hold.reason)
  }
  const preview = async (ctx: V2CallContext, args: Row, op: Exclude<HistoryOp, 'history'>): Promise<PreviewInput> => {
    personOnly(ctx)
    const { row, id, ref, path } = place(ctx, args), t = ctx.v2.t
    await refuseElsewhere(ctx, row, id)
    if (op === 'clear_history') {
      const body = await ask(ctx, 'GET', `${path}?limit=1`), last = asRecord((Array.isArray(body.changes) ? body.changes : [])[0])
      return { effect: t('specs.confirm.clear_history', { ref, count: String(body.total ?? 0) }), refs: [ref], version: `h${shortHash([body.total, last.id])}` }
    }
    const seen = await look(ctx, args), when = whenOf(seen.line)
    if (op === 'forget_version') return { effect: t('specs.confirm.forget_version', { ref, when }), refs: [ref], version: `h${shortHash([asRecord(seen.line).id, seen.version])}` }
    const refused = refusedWords(ctx, seen)
    if (refused) throw new V2ToolError('conflict', refused)
    shownOf.set(ctx.v2, String(seen.expect))
    return { effect: `${t('specs.confirm.version', { ref, when })} ${outcome(ctx, seen)}`, refs: [ref], version: `h${shortHash(seen.expect)}` }
  }

  const write = async (ctx: V2CallContext, args: Row, op: Exclude<HistoryOp, 'history'>): Promise<unknown> => {
    personOnly(ctx)
    const { row, ref, path, of } = place(ctx, args), t = ctx.v2.t
    if (op === 'clear_history') { await ask(ctx, 'DELETE', path); return result({ ref, cleared: true }, { summary: t('specs.summary.history_cleared', { ref }) }) }
    const version = versionOf(args)
    if (op === 'forget_version') { await ask(ctx, 'POST', `${of(version)}/forget`, {}); return result({ ref, version, forgotten: true }, { summary: t('specs.summary.version_forgotten', { ref }) }) }
    const expect = shownOf.get(ctx.v2) ?? String((await look(ctx, args)).expect)
    try {
      const body = await api(ctx, 'POST', `${of(version)}/bring-back`, { expect, ...(asNew(args) ? { asNew: true } : {}) }), made = body.way === 'new' ? formatRef('spec', Number(body.id), row.slug) : null
      return result({ ref: made ?? ref, ...(made ? { from: ref } : {}), version, way: body.way, changes: body.changes, jira: body.jira }, { summary: made ? t('specs.summary.version_new', { ref: made, from: ref }) : t('specs.summary.brought_back', { ref }) })
    } catch (error) {
      // It is not what the person said yes to any more: they are asked with what there is now.
      throw codeOf(error) === 'changed-since' ? new PreviewOutdated() : inWords(ctx, error)
    }
  }
  return { preview, handler: (ctx: V2CallContext, args: Row, op: HistoryOp): Promise<unknown> => op === 'history' ? read(ctx, args) : write(ctx, args, op) }
}

export const HISTORY_DOC = 'History, by ref: history (anyone: what changed, newest first: data.changes with id, at, op [baseline|outside|merged|created|edited|amended|saved|started|stopped|delivered|reviewed|rules|closed|discarded|reopened|trashed|restored|brought_back|cleared; outside: changed by something that writes no history], changed, actor [person|agent|specrails|jira|unknown], via, computer [null: this one], kept [what it said can be read] and current; limit, options.after data.next; unexplained true: how it is now is of no change listed. With options.version <id of a change> what it said then, next to now, and what bringing it back would do; options.asNew true: as a new Intent); bring_back (options.version; the person\'s, always confirmed: an Intent goes back whole, a saved Spec only in its criteria, as amendments of the person, and not while it is built; one that is over, or options.asNew true, becomes a new Intent; its state, proofs, reviews and rules never go back); forget_version (options.version: erases what it said then, for something pasted by mistake, here and on the person\'s other computers as they connect) and clear_history (all of it): only at a computer, always confirmed, not undone, and they reach no copy already downloaded that never updates. '
