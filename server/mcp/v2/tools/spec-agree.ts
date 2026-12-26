/**
 * What only the person decides of an Intent, through `specrails_specs(record)`: agreeing to it, or to the whole plan it
 * is a step of, with its building when they say so; taking that back; sending something of it to the agent of its
 * mission; and seeing its sketch. Thin over `project-router-tickets-agree.ts`, which checks it all again.
 *
 * They are asked with everything their yes takes with it, and the yes is to that version: a phone, which has the card in
 * front, names it (`seen`) and finds the same one in the preview.
 */
import type { ProjectRow } from '../../../desktop-db'
import { McpApiError } from '../../tools/types'
import type { McpTier } from '../../mcp-tiers'
import { shortHash } from '../core/canonical'
import { personOnly } from '../core/person-only'
import { commandLines, leftOut, leftWaiting } from '../core/commands-elsewhere'
import { bindingArgs } from '../core/confirm'
import type { ConfirmClass } from '../core/decision-state'
import { PreviewOutdated, V2ToolError, oneLine, result, type ResultMeta, type V2Result } from '../core/envelope'
import { api } from '../core/loopback'
import { formatRef, type Ref } from '../core/refs'
import type { PreviewInput, V2CallContext } from '../core/registry'
import { asRecord, type Row } from '../core/text'
import { neutralize, untrusted } from '../core/untrusted'
import { optionsOf } from '../core/views'

type Target = (ctx: V2CallContext, args: Row) => { row: ProjectRow; id: number; ref: Ref }
/** How a Spec, or a chain, is answered with. */
export interface AgreeViews { spec(ctx: V2CallContext, ref: Ref, body: Row, more: Row, said: ResultMeta): V2Result; chain(row: ProjectRow, chain: Row, more: Row, said: ResultMeta): V2Result }

export const AGREE_OPS = ['agree', 'undo', 'ask_agent', 'define_later', 'sketch', 'agree_chain', 'undo_chain'] as const
type AgreeOp = typeof AGREE_OPS[number]
export const agreeOp = (args: Row): AgreeOp | null => AGREE_OPS.find((op) => op === optionsOf(args).op) ?? null
export const agreeTier = (op: AgreeOp): McpTier => op === 'sketch' ? 'read' : op === 'undo' || op === 'undo_chain' ? 'write' : 'ai-spawn'
export const agreeConfirm = (op: AgreeOp): ConfirmClass | null => op === 'agree' || op === 'agree_chain' ? 'risky' : null

/** What is left to be read of it is read inside the call, and a checkout is cut for each repository. */
const AGREE_WAIT = { timeoutMs: 300_000 }, UNDO_WAIT = { timeoutMs: 180_000 }
const NEXT = ['live', 'alone', 'save']
/** The refusals that are said in the person's language: the rest are for whoever wrote the call. */
const REFUSALS = {
  agree: ['changed-since', 'not-sufficient', 'auto-checking', 'to-decide', 'no-repository', 'not-an-intent', 'being-built'],
  undo: ['being-built', 'invalid-state'], ask: ['not-an-intent', 'changed-since', 'invalid-state'], later: ['not-an-intent', 'changed-since', 'invalid-state'], sketch: ['no-sketch'],
}

const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(asRecord) : []
const lines = (value: unknown): string[] => (Array.isArray(value) ? value : []).map((item) => said(item))
/** The Intent's own words, on one line and whole: they are what the person says yes to. */
const said = (value: unknown): string => oneLine(neutralize(String(value ?? '')), 2_000)
const codeOf = (error: unknown): string => error instanceof V2ToolError && error.cause instanceof McpApiError ? String(asRecord(error.cause.data).error ?? '') : ''

/** What this call showed the person: `ctx.v2` is made for each one. `told`: what had to be decided first was in it. */
const shownOf = new WeakMap<object, { version: string; told: boolean }>()

export function specAgreeOps(target: Target, views: AgreeViews) {
  /** `commands`: where what its building would run is listed. */
  const place = (ctx: V2CallContext, args: Row, op: AgreeOp): { row: ProjectRow; ref: Ref; path: string; commands: string } => {
    if (op === 'agree_chain' || op === 'undo_chain') {
      const row = ctx.v2.project(args), { chain } = optionsOf(args)
      if (typeof chain !== 'string' || !chain) throw new V2ToolError('invalid_input', 'Pass options.chain: the id of the plan (K1…).')
      const path = `/projects/${encodeURIComponent(row.id)}/spec-chains/${encodeURIComponent(chain)}`
      return { row, ref: formatRef('chain', chain, row.slug), path, commands: `${path}/commands` }
    }
    if (args.ref === undefined) throw new V2ToolError('invalid_input', 'Name the Spec with ref. A whole plan is agreed to with op agree_chain and options.chain.')
    const { row, id, ref } = target(ctx, args), card = `/projects/${encodeURIComponent(row.id)}/tickets/${id}`
    return { row, ref, path: `${card}/record`, commands: `${card}/build/commands` }
  }
  const nextOf = (args: Row): string => {
    const { then } = optionsOf(args)
    if (typeof then !== 'string' || !NEXT.includes(then)) throw new V2ToolError('invalid_input', `Pass options.then: ${NEXT.join(', ')}.`)
    return then
  }
  /** Built with them, a plan starts with its first Spec: what a later one still asks them is for before its turn. */
  const isPlanLive = (op: AgreeOp, then: string): boolean => op === 'agree_chain' && then === 'live'
  const beforeTurn = (ctx: V2CallContext, asks: unknown): string[] => rows(asks).map(({ spec, question }) => ctx.v2.t('specs.agree.before_turn', { spec: String(spec), question: said(question) }))
  const seenBy = (args: Row): string | undefined => { const { seen } = optionsOf(args); return typeof seen === 'string' && seen ? seen : undefined }
  /** A refusal of a yes, in the person's words, with what it is about. */
  const inWords = (ctx: V2CallContext, what: keyof typeof REFUSALS, error: unknown): unknown => {
    const code = codeOf(error)
    if (!(error instanceof V2ToolError) || !REFUSALS[what].includes(code)) return error
    const about = code === 'to-decide' ? [needsIn(ctx, asRecord(error.extra.needs))] : code === 'not-sufficient' ? lines(error.extra.details) : []
    const worded = new V2ToolError(error.code, [ctx.v2.t(`specs.refused.${what}.${code}`), ...about].join(' '), error.extra)
    worded.cause = error.cause
    return worded
  }
  const call = async (ctx: V2CallContext, what: keyof typeof REFUSALS, ...rest: Parameters<typeof api> extends [unknown, ...infer Rest] ? Rest : never): Promise<Row> => {
    try { return await api(ctx, ...rest) } catch (error) { throw inWords(ctx, what, error) }
  }
  /** What has to be decided before it can start, or what it goes on without. */
  const needsIn = (ctx: V2CallContext, { commands, place: at, limit, repositories }: Row): string => [
    ...(rows(commands).length ? [ctx.v2.t('specs.agree.commands', { commands: commandLines(rows(commands)) })] : []),
    ...(at ? [ctx.v2.t('specs.agree.place', { running: String(asRecord(at).running ?? ''), most: String(asRecord(at).most ?? '') })] : []),
    ...(limit ? [ctx.v2.t('specs.agree.limit')] : []),
    ...(rows(repositories).length ? [ctx.v2.t('specs.agree.repositories', { repositories: rows(repositories).map(({ name }) => said(name)).join(', ') })] : []),
  ].join(' ')

  const preview = async (ctx: V2CallContext, args: Row, op: AgreeOp): Promise<PreviewInput> => {
    personOnly(ctx, op)
    const { ref, path } = place(ctx, args, op), then = nextOf(args), seen = seenBy(args), t = ctx.v2.t
    let body: Row
    try { body = await api(ctx, 'GET', `${path}/agree?${new URLSearchParams({ then, ...(seen ? { seen } : {}) }).toString()}`) } catch (error) {
      // Nothing of it waits for a yes: the call itself says how it stands.
      if (codeOf(error) === 'not-an-intent') return { refs: [ref], version: `a${shortHash(bindingArgs(args))}`, nothingToAsk: true }
      throw inWords(ctx, 'agree', error)
    }
    const specs = rows(body.specs), needs = asRecord(body.needs), took = rows(body.took)
    shownOf.set(ctx.v2, { version: String(body.version), told: Object.keys(needs).length > 0 })
    const effect = [
      t(`specs.confirm.agree.${isPlanLive(op, then) ? 'plan_live' : then}`, { target: ref }),
      ...specs.flatMap((spec) => [
        `${specs.length > 1 ? `#${String(spec.id)} ` : ''}“${said(spec.title)}”: ${said(spec.outcome)}`,
        ...rows(spec.criteria).map((item) => `- ${said(item.text)}${item.shown ? ` (${said(item.shown)})` : ''}${item.recommended === true ? ` [${t('specs.agree.from_recommended')}]` : ''}`),
        ...rows(spec.decisions).map((item) => `- ${said(item.text)}${item.turned === true ? '' : ` [${t('specs.agree.decided')}]`}`),
      ]),
      ...(took.length ? [t('specs.agree.took', { answers: took.map((item) => `${said(item.question)} → ${said(item.answer)}`).join('; ') })] : []),
      ...lines(body.careful).map((text) => t('specs.agree.careful', { text })),
      ...(lines(body.setAside).length ? [t('specs.agree.set_aside', { marks: lines(body.setAside).join('; ') })] : []),
      ...beforeTurn(ctx, body.asks),
      ...(body.unread === true ? [t('specs.agree.unread')] : []),
      ...(Object.keys(needs).length ? [needsIn(ctx, needs)] : []),
      t('specs.agree.can_undo'),
    ].join('\n')
    return { effect, whole: true, refs: [ref], version: String(body.version) }
  }

  const agreed = async (ctx: V2CallContext, args: Row, op: 'agree' | 'agree_chain'): Promise<unknown> => {
    const { row, ref, path, commands } = place(ctx, args, op), then = nextOf(args), options = optionsOf(args), shown = shownOf.get(ctx.v2), seen = seenBy(args) ?? shown?.version, t = ctx.v2.t
    // A phone asks the person what has to be decided on a screen of its own. Elsewhere they were told in what they said yes to.
    const decided = options.decided === true || (!ctx.sessionState?.device && shown?.told === true)
    let body: Row
    try { body = await api(ctx, 'POST', `${path}/agree`, { then, ...(seen ? { seen } : {}), ...(typeof options.press === 'string' && options.press ? { press: options.press } : {}), ...(decided ? { decided: true } : {}), ...(options.engine === undefined ? {} : { engine: options.engine }) }, AGREE_WAIT) } catch (error) {
      // It is not what they said yes to any more: they are asked with what there is now.
      throw codeOf(error) === 'changed-since' && !seenBy(args) ? new PreviewOutdated() : inWords(ctx, 'agree', error)
    }
    const started = asRecord(body.started), notStarted = asRecord(body.notStarted), kept = asRecord(body.kept)
    // The same press again, once it was taken back or no longer held.
    const isOpen = op === 'agree' ? asRecord(body.record).state === 'intent' : !started.mode && rows(asRecord(body.chain).members).some(({ state }) => state === 'intent')
    const how = kept.then ? kept.why === 'signin' ? 'kept_signin' : kept.why ? 'kept_away' : 'kept' : isOpen ? 'taken_back' : notStarted.reason ? 'not_started' : body.queued === true ? 'queued' : started.mode ? isPlanLive(op, String(started.mode)) ? 'plan_live' : String(started.mode) : 'save'
    // It goes on with the commands that were accepted here before.
    const waiting = started.mode ? await leftOut(ctx, commands) : []
    const more: Row = { ...(waiting.length ? { notAccepted: waiting } : {}), ...Object.fromEntries(['agreed', 'started', 'queued', 'notStarted', 'asks', 'took', 'careful', 'setAside'].flatMap((key) => body[key] === undefined ? [] : [[key, body[key]]])) }
    const meta: ResultMeta = { ...leftWaiting(ctx, waiting), summary: [t(`specs.summary.agreed.${how}`, { target: ref, ...(notStarted.reason ? { reason: said(notStarted.reason) } : {}) }), ...beforeTurn(ctx, body.asks)].join(' ') }
    if (op === 'agree_chain') return views.chain(row, asRecord(body.chain), { ...more, kept: body.kept ?? null }, meta)
    return views.spec(ctx, ref, body, more, { ...meta, refs: { spec: ref, ...(started.conversationId ? { mission: formatRef('mission', String(started.conversationId)) } : {}) } })
  }
  const undone = async (ctx: V2CallContext, args: Row, op: 'undo' | 'undo_chain'): Promise<unknown> => {
    const { row, ref, path } = place(ctx, args, op), body = await call(ctx, 'undo', 'POST', `${path}/undo`, optionsOf(args).waiting === true ? { waiting: true } : {}, UNDO_WAIT)
    // A start that came apart from their yes is taken back by itself.
    const isOpen = op === 'undo' ? asRecord(body.record).state === 'intent' : rows(asRecord(body.chain).members).some(({ state }) => state === 'intent')
    const { t } = ctx.v2, keptIn = lines(body.keptIn), held = typeof body.held === 'string' ? body.held : ''
    const more: Row = { ...(keptIn.length ? { keptIn } : {}), ...(held ? { held } : {}) }
    // Where it is again: the conversation that only its building had opened is put away.
    const mission = asRecord(op === 'undo' ? body.record : body.chain).conversationId
    const meta: ResultMeta = { refs: { [op === 'undo' ? 'spec' : 'chain']: ref, ...(typeof mission === 'string' ? { mission: formatRef('mission', mission) } : {}) }, summary: [
      t(isOpen ? 'specs.summary.undone' : 'specs.summary.undone_start', { target: ref }),
      ...(keptIn.length ? [t('specs.summary.undone_kept', { places: keptIn.join(', ') })] : []), ...(held ? [t('specs.summary.undone_held', { name: said(held) })] : []),
    ].join(' ') }
    return op === 'undo' ? views.spec(ctx, ref, body, more, meta) : views.chain(row, asRecord(body.chain), more, meta)
  }

  return {
    preview,
    handler: async (ctx: V2CallContext, args: Row, op: AgreeOp): Promise<unknown> => {
      personOnly(ctx, op)
      if (op === 'agree' || op === 'agree_chain') return agreed(ctx, args, op)
      if (op === 'undo' || op === 'undo_chain') return undone(ctx, args, op)
      const { ref, path } = place(ctx, args, op)
      if (op === 'sketch') {
        const { html, note, hash } = await call(ctx, 'sketch', 'GET', `${path}/sketch`)
        // It comes whole: it was measured when it was made.
        return result({ ref, html, ...(note ? { note } : {}), hash }, { summary: ctx.v2.t('specs.summary.sketch', { ref }), refs: { spec: ref }, untrusted: untrusted('/data/html', '/data/note'), bounded: true })
      }
      if (op === 'define_later') {
        // It is said in its mission as something of theirs: in their language, with the lines as the card has them.
        const later = lines(asRecord((await call(ctx, 'later', 'GET', path)).record).later), words = ctx.v2.t('specs.define_later')
        const text = later.length === 1 ? `${words} ${later[0]}` : [words, ...later.map((line, at) => `${at + 1}. ${line}`)].join('\n')
        return views.spec(ctx, ref, await call(ctx, 'later', 'POST', `${path}/define-later`, { text, language: ctx.v2.lang }), {}, { summary: ctx.v2.t('specs.summary.define_later', { ref }) })
      }
      const { mark, question, decision, asked, text } = optionsOf(args)
      await call(ctx, 'ask', 'POST', `${path}/ask-agent`, { mark, question, decision, asked, text })
      return result({ ref, asked: true }, { summary: ctx.v2.t('specs.summary.asked_agent', { ref }), refs: { spec: ref } })
    },
  }
}

export const AGREE_DOC = 'The person\'s yes (ref; always confirmed with everything it takes with it): agree (options.then live: accepted, saved and built now with them; alone: built by itself; save: only saved; it takes the recommended answers they did not touch, sets aside what the reader still marks, and reads first what was not read; options.seen: the summary.intent.version they have in front, by default the one of the preview; options.press: a name for this press, the same when it is sent again because no answer came; options.engine {provider, model?, effort?} for alone; answers started {mode, conversationId}, queued, notStarted {reason} when it is saved but could not start, or kept {then, why?, again?}: it is being read, and it goes on by itself once it is, unless something is theirs to answer; when what reads it is away (why: network, quota, provider or signin) the yes stays given and it is read again by itself, from again on; one that waited and did not go on after all is told in lapsed {then, why: changed|marks|asks|unread|refused, reason?} until they agree again, change it or undo with waiting; refused with backendCode not-sufficient: a question has no recommended answer, or the reader marked something new; changed-since: it is not the one they saw; to-decide: error.needs says what to ask them, then again with options.decided true), undo (takes back the last thing they said, while nothing was built: an Intent again; also a yes that is kept, and only that with options.waiting true), ask_agent (options.mark M1, or options.text with question <position> or decision D1 when it is about one: a turn of the agent of its mission), define_later (has what comes after it, record.later, defined too: it is said in its mission as the person\'s, and its agent writes those lines as the steps after this one, in a plan; this one stays as it is and can be agreed to meanwhile. summary.rest says how that stands: offered, writing, or failed with why: quota, network, provider, signin, stopped or unfinished; none: there is nothing for later, or nobody to ask here), sketch (read: data.html, a page that runs nothing, and its note). A whole plan, without ref: agree_chain (options.chain, then live|alone|save, seen: the chain\'s intent.version; live builds its first Spec with them, and the others follow by themselves, in order: only what the first one asks has to be answered before, and asks [{spec, question}] says what a later one still needs before its turn: their yes is given for it too, kept with asks true, and it goes on once they answer), undo_chain (options.chain: all of it or nothing). '
