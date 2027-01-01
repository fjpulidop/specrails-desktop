import type { InboxItem } from '../../../modules/inbox'
import { holdKey, holdParams, type Elsewhere } from './cloud'
import type { DecisionStateInput, HoldDraft, OfferDraft } from './decision-state'
import type { Params } from './lang'
import { formatRef, type Ref } from './refs'
import { startWords } from './start-words'
import { statusFromChain, statusFromRail, statusFromSpec, statusFromSpecState, type CanonicalStatus } from './status-map'
import { asRecord, type Row } from './text'

/**
 * Domain rules → decision-ready offers. Everything here is a PURE projection
 * of what the harness already decided (a Spec stopped, an amendment waits, a
 * delivery waits for the person's word, a chain is held): MCP adds no policy.
 * Each offer's `call` is the catalog call that performs it; a caller
 * (`specrails_inbox(act)`, an agent, the phone) runs it as is. Every change
 * goes through `specrails_specs(record)`, where the harness's own rules apply
 * again: an offer that is no longer legal is refused there, with the reason.
 *
 * Offer ids are stable per entity: `build.alone`, `amendment.accept`, `deliver`…
 */

const SPECS = 'specrails_specs'

export interface Projected {
  status: CanonicalStatus
  hold?: HoldDraft
  offers: OfferDraft[]
  recommended?: string
}

const record = (ref: Ref, options?: Record<string, unknown>): OfferDraft['call'] => ({ tool: SPECS, args: { action: 'record', ref, ...(options ? { options } : {}) } })
const open = (ref: Ref): OfferDraft => ({ id: 'open', labelKey: 'core.offer.spec.open', call: record(ref) })

/**
 * What another of the person's computers has, whatever its state: here it is only read, so nothing that would
 * start, change or deliver it is offered, only taking it over. `spec`: the Spec a chain's own item is about.
 * Of a computer that is not in the account any more nothing is running: it waits for the person.
 */
export function projectElsewhere(ref: Ref, status: CanonicalStatus, there: Elsewhere, spec: Ref | null = ref): Projected {
  return {
    status: there.left && status === 'running' ? 'needs_you' : status,
    hold: { kind: 'elsewhere', ...(there.chain ? { code: 'chain' } : {}), reasonKey: holdKey(there), params: holdParams(there), since: null },
    offers: [
      { id: 'take_over', labelKey: there.left ? 'core.offer.left.take_over' : there.chain ? 'core.offer.chain.take_over' : 'core.offer.spec.take_over', labelParams: { computer: there.computer }, call: { tool: 'specrails_projects', args: { action: 'profiles', ref, options: { op: 'take_over' } } } },
      ...(spec ? [open(spec)] : []),
    ],
    ...(spec ? { recommended: 'open' } : {}),
  }
}

/** A reason as `Translate` takes it. */
interface InWords { reasonKey: string; params: Params }
/** The refusals of a yes that have words of their own. */
const REFUSED = ['no-repository', 'being-built', 'auto-checking', 'to-decide']
interface Lapsed { why: string; at: string; reason?: string; code?: string; details?: string[] }
/** Why their yes, that waited to be read, did not go ahead. */
export const lapsedWhy = ({ why, reason = '', code, details }: Omit<Lapsed, 'at'>): InWords =>
  ({ reasonKey: why === 'refused' && code && REFUSED.includes(code) ? `specs.refused.agree.${code}` : `inbox.hold.lapsed_${why}`, params: { reason: startWords({ reason, code, details }) } })
const holdLapsed = (lapsed: Lapsed, asks = false): HoldDraft => ({ kind: asks ? 'question' : 'intent', code: 'lapsed', ...lapsedWhy(lapsed), since: lapsed.at })

/** What comes after an Intent is defined too, when they ask for it: not while it is being written. */
const defineLater = (ref: Ref, rest: unknown): OfferDraft[] => ['offered', 'failed'].includes(String(asRecord(rest).state)) ? [{ id: 'define_later', labelKey: 'specs.offer.define_later', call: record(ref, { op: 'define_later' }) }] : []

/**
 * An Intent, as its card stands (`summary.intent`): the person says yes to it, with its building or without. What only
 * they can answer goes first, and while Auto Check settles it nothing else can be done. What another place offers of the
 * same Intent is this too. `asked`: the question the answer is for, when it is known.
 */
export function projectIntent(ref: Ref, summary: Record<string, unknown>, asked?: { question: number; asked: string }): Pick<Projected, 'offers' | 'recommended'> {
  const { offers, recommended } = projectStage(ref, summary, asked), isChecking = asRecord(summary.autoCheck).state === 'running'
  return { offers: [...offers, ...(isChecking ? [] : defineLater(ref, summary.rest))], recommended }
}
function projectStage(ref: Ref, summary: Record<string, unknown>, asked?: { question: number; asked: string }): Pick<Projected, 'offers' | 'recommended'> {
  const { stage } = (summary.intent ?? {}) as { stage?: string }, { state: checking } = (summary.autoCheck ?? {}) as { state?: string }
  const offer = (id: string, options: Record<string, unknown>, needs?: string[]): OfferDraft => ({ id, labelKey: `specs.offer.${id.replace('.', '_')}`, call: record(ref, options), ...(needs ? { needs } : {}) })
  if (checking === 'running') return { offers: [offer('stop_auto_check', { op: 'stop_auto_check' })], recommended: 'open' }
  const check = offer('check', { op: 'check' }), autoCheck = offer('auto_check', { op: 'auto_check' })
  if (stage === 'asks') return { offers: [offer('answer', { op: 'item', ...asked }, [...(asked ? [] : ['options.question']), 'options.answer']), autoCheck], recommended: 'answer' }
  if (!stage || stage === 'incomplete') return { offers: [check, autoCheck], recommended: 'check' }
  return { offers: [...(['live', 'alone', 'save'] as const).map(then => offer(`agree.${then}`, { op: 'agree', then })), ...(stage === 'ready' || stage === 'checking' ? [] : [check]), autoCheck], recommended: 'agree.live' }
}

/** The same of a plan that is still to be agreed to: one yes for all its Specs. Built with them it starts with its first one (`first`), so what the others ask can wait. */
export function projectPlan(project: string, chain: { id: string; intent?: { stage?: string; first?: { stage?: string } }; lapsed?: Lapsed | null }, isChecking: boolean): Pick<Projected, 'hold' | 'offers' | 'recommended'> {
  const offer = (id: string, options: Record<string, unknown>): OfferDraft => ({ id, labelKey: `specs.offer.${id.replace('.', '_')}`, call: { tool: SPECS, args: { action: 'record', project, options: { ...options, chain: chain.id } } } })
  if (isChecking) return { offers: [offer('stop_auto_check', { op: 'stop_auto_check_chain' })] }
  const autoCheck = offer('auto_check', { op: 'auto_check_chain' }), agree = (then: string): OfferDraft => offer(`agree.${then}`, { op: 'agree_chain', then }), { stage, first } = chain.intent ?? {}
  const hold = chain.lapsed ? { hold: holdLapsed(chain.lapsed, stage === 'asks') } : {}
  if (stage === 'incomplete' || (stage === 'asks' && (!first || first.stage === 'asks' || first.stage === 'incomplete'))) return { ...hold, offers: [autoCheck] }
  return { ...hold, offers: [agree('live'), ...(stage === 'asks' ? [] : [agree('alone'), agree('save')]), autoCheck], recommended: 'agree.live' }
}

/** An Intent, or a plan of them, that waits for the person: their yes, or first what only they can answer, that `step` asks. */
export function projectWaitingIntent(project: string, item: Pick<InboxItem, 'action' | 'subjectId' | 'at'> & { intent: NonNullable<InboxItem['intent']> }, step: Ref): Projected {
  const { stage, asks, first, starts, lapsed, rest } = item.intent, isPlan = item.action === 'open-chain', intent = { stage, ...(starts ? { first: { stage: starts } } : {}) }
  const own = projectIntent(step, { intent }, first && { question: first.question, asked: first.asked }), plan = isPlan ? projectPlan(project, { id: item.subjectId, intent }, false) : null
  return {
    status: 'needs_you',
    hold: lapsed ? holdLapsed(lapsed, asks > 0) : asks ? { kind: 'question', reasonKey: `inbox.hold.intent_question${asks === 1 ? '' : 's'}`, params: { count: asks }, since: item.at } : { kind: 'intent', reasonKey: `inbox.hold.${stage === 'failed' ? 'intent_failed' : isPlan ? 'plan_ready' : 'intent_ready'}`, since: item.at },
    offers: [...(plan ? [...own.offers.filter(offer => offer.id === 'answer'), ...plan.offers] : own.offers), ...(rest ? defineLater(formatRef('spec', rest.spec, project), rest) : []), open(step)],
    recommended: asks ? own.recommended : plan?.recommended ?? own.recommended,
  }
}

/** Why what they agreed to is saved and nobody builds it. */
export const notStartedWhy = (start: { reason: string; code?: string; details?: string[] }): InWords => ({ reasonKey: start.code === 'closed-before-start' ? 'inbox.hold.not_started_closed' : 'inbox.hold.not_started', params: { reason: startWords(start) } })
/** What they agreed to and could not start: saved, it is started again, or given up. */
export function projectNotStarted(project: string, item: Pick<InboxItem, 'action' | 'subjectId' | 'specId' | 'at'> & { start: NonNullable<InboxItem['start']> }): Projected {
  const spec = item.specId === undefined ? null : formatRef('spec', item.specId, project), hold = { kind: 'start', ...(item.start.code ? { code: item.start.code } : {}), ...notStartedWhy(item.start), since: item.at } as const
  const live = (ref: Ref): OfferDraft => ({ id: 'build.live', labelKey: 'core.offer.spec.build_live', call: record(ref, { op: 'start', mode: 'live' }) })
  // A plan that they were to build here starts with its first Spec.
  if (item.action === 'open-chain' || !spec) return { status: 'needs_you', hold, offers: [...(spec && item.start.mode === 'live' ? [live(spec)] : []), { id: 'chain.launch', labelKey: 'core.offer.chain.launch', call: { tool: SPECS, args: { action: 'record', project, options: { op: 'launch_chain', chain: item.subjectId } } } }, ...(spec ? [open(spec)] : [])] }
  const { offers } = projectSpec(spec, { state: 'saved' })
  return { status: 'needs_you', hold, offers: offers.flatMap(each => each.id === 'build.alone' ? [live(spec), each] : [each]), recommended: `build.${item.start.mode}` }
}

const WORDED_STOPS = ['budget', 'noProgress', 'specrailsFailure', 'prClosed', 'missionElsewhere', 'missionArchived', 'cardDeleted'], AGENT_CANNOT = ['signin', 'notStarted', 'silent', 'failed']
/**
 * Why a Spec stopped. What the supervisor wrote (a limit, no progress, Specrails failing) is said in the person's language,
 * and first why its agent could not work when that was it (`code`); what the agent or the person wrote is theirs, word for word.
 */
export function stoppedWhy({ rule, reason, code }: { rule: string; reason: string; code?: unknown }): InWords {
  const why = AGENT_CANNOT.find(one => one === code) ?? WORDED_STOPS.find(one => one === rule)
  return { reasonKey: why ? `core.hold.stopped_why.${why}` : 'core.hold.stopped', params: { reason } }
}
/** Why Specrails holds a plan. `start`: the Spec of it that could not be started, and what refused it. */
export const heldWhy = (reason: string, start?: { spec: number; reason: string; code?: string; details?: string[] }): InWords => reason === 'prClosed' ? { reasonKey: 'core.hold.chain.pr_closed', params: {} }
  : { reasonKey: 'core.hold.chain.held', params: { reason: start ? { key: 'core.hold.chain.start_failed', params: { id: start.spec, reason: startWords(start) } } : reason } }

/** A Spec that stopped: build it again alone or with the person, give it more room, or discard it. */
export function projectStopped(ref: Ref, stop: { rule: string; reason: string; code?: unknown }, since: string): Projected {
  const offers: OfferDraft[] = [
    { id: 'build.alone', labelKey: 'core.offer.spec.build_alone', call: record(ref, { op: 'start', mode: 'alone' }) },
    { id: 'build.live', labelKey: 'core.offer.spec.build_live', call: record(ref, { op: 'start', mode: 'live' }) },
    // The limit ran out: the person may give this Spec a larger one before it goes on.
    ...(stop.rule === 'budget' ? [{ id: 'limit.raise', labelKey: 'core.offer.spec.raise_limit', call: record(ref, { op: 'rule', rule: 'budget' }), needs: ['options.value'] }] : []),
    { id: 'discard', labelKey: 'core.offer.spec.discard', call: record(ref, { op: 'discard' }) },
    open(ref),
  ]
  return { status: 'needs_you', hold: { kind: 'stopped', code: stop.rule, ...stoppedWhy(stop), since }, offers }
}

const AT_REST = /^paused-(quota|network|provider|signin|engine|limit)$/
/**
 * A rail at rest, from how it stands: it waits for a place, the person signs in, or it goes on by itself once what it waits for
 * is back. All that waits for the same is tried now if they say so; a spending limit is not: it resets, or they raise it. Null:
 * it works, or is over.
 */
export function projectAtRest(ref: Ref, rail: Row): (Projected & { hold: HoldDraft }) | null {
  const standing = String(rail.standing), kind = standing === 'queued' ? 'capacity' : AT_REST.exec(standing)?.[1] as HoldDraft['kind'] | undefined
  if (!kind) return null
  const wait = kind === 'limit' ? undefined : rail.wait as { since: string; next?: string } | undefined
  return {
    status: statusFromRail(standing),
    // Once its hour comes it is being tried, and there is no other hour until that ends.
    hold: { kind, since: wait?.since ?? null, ...(Date.parse(wait?.next ?? '') > Date.now() ? { resumeAt: wait!.next } : {}) },
    offers: wait ? [{ id: 'retry', labelKey: 'core.offer.retry', call: record(ref, { op: 'retry' }) }] : [],
    ...(kind === 'signin' ? { recommended: 'retry' } : {}),
  }
}

/**
 * What the Specs that wait for an engine, or for git, ask the person: to sign in, with what to type for it when that is
 * known. What was said is the reason only where nothing says better what to do: an engine that fails, a key of git.
 */
export function projectEngine(ref: Ref, { at, title, detail, engine: { of, why, command } }: Pick<InboxItem, 'at' | 'title' | 'detail'> & { engine: NonNullable<InboxItem['engine']> }): Projected {
  const signIn = why === 'signin' && (command ? { reasonKey: 'inbox.hold.engine_sign_in', params: { command } } : of !== 'git' && { reasonKey: 'inbox.hold.engine_sign_in_to', params: { engine: title } })
  return {
    status: 'needs_you',
    hold: { kind: why, since: at, ...(signIn || { reason: detail ?? '' }) },
    offers: [{ id: 'engine.retry', labelKey: 'core.offer.retry', call: record(ref, { op: 'retry' }) }, open(ref)],
    recommended: 'engine.retry',
  }
}

/**
 * What a Spec can do next, from its record's state (spec-record.ts): an Intent is agreed to; a saved Spec is built (alone
 * here: a live build starts from its mission); a stopped one is built again or discarded; a delivered one is closed, once
 * what only the person can give is filled in; a discarded one restored. Every offer is a `record` call, where the harness's rules apply again. A card with no record
 * yet reads as an Intent; without a summary it falls back to the board (`ticket`: its card, when it is at hand). One that
 * another computer has (`there`) offers none of it: only taking it over. A summary that also says how its rail stands
 * (`standing`, `wait`) says why it is at rest.
 */
export function projectSpec(ref: Ref, summary: Row, ticket: Row = {}, there: Elsewhere | null = null): DecisionStateInput {
  const state = typeof summary.state === 'string' ? summary.state : null
  const versionFacts = { u: ticket.updated_at ?? null, s: state, a: asRecord(summary.amendments).pending ?? 0, m: Array.isArray(summary.missing) ? summary.missing.length : 0, ...(summary.toFillIn ? { f: summary.toFillIn } : {}), ...(asRecord(summary.intent).version ? { i: asRecord(summary.intent).version } : {}), ...(asRecord(summary.autoCheck).state ? { k: asRecord(summary.autoCheck).state } : {}) }
  if (there) return { ...projectElsewhere(ref, state ? statusFromSpecState(state) : statusFromSpec(String(ticket.status)), there), versionFacts: { ...versionFacts, e: there.id } }
  if (!state) return { status: statusFromSpec(String(ticket.status)), offers: [open(ref)], recommended: 'open', versionFacts }
  const stop = asRecord(summary.stop)
  if (state === 'stopped' && typeof stop.rule === 'string') {
    const projected = projectStopped(ref, { rule: stop.rule, reason: String(stop.reason ?? ''), code: stop.code }, String(stop.at ?? ''))
    return { ...projected, versionFacts }
  }
  if (summary.waits === 'word' || summary.waits === 'findings') return { ...projectDelivery(ref, summary.waits, null), versionFacts: { ...versionFacts, w: summary.waits } }
  const rest = projectAtRest(ref, summary), offers: OfferDraft[] = [...rest?.offers ?? []]
  let recommended: string | null = null, hold: HoldDraft | undefined
  switch (state) {
    case 'intent': {
      const intent = projectIntent(ref, summary), lapsed = asRecord(summary.lapsed)
      if (typeof lapsed.why === 'string') hold = holdLapsed(lapsed as unknown as Lapsed, asRecord(summary.intent).stage === 'asks')
      offers.push(...intent.offers)
      recommended = intent.recommended ?? null
      break
    }
    case 'saved':
      // Its building is being started already.
      if (summary.starting) break
      offers.push({ id: 'build.alone', labelKey: 'core.offer.spec.build_alone', call: record(ref, { op: 'start', mode: 'alone' }) })
      offers.push({ id: 'discard', labelKey: 'core.offer.spec.discard', call: record(ref, { op: 'discard' }) })
      break
    case 'building':
      offers.push({ id: 'state', labelKey: 'specs.offer.state', call: record(ref, { op: 'state' }) })
      recommended = 'state'
      break
    case 'delivered':
      if (summary.toFillIn) offers.push({ id: 'filled_in', labelKey: 'specs.offer.filled_in', call: record(ref, { op: 'filled_in' }), needs: ['options.decision'] })
      offers.push({ id: 'close', labelKey: 'specs.offer.close', call: record(ref, { op: 'close' }) })
      break
    case 'discarded':
      offers.push({ id: 'restore', labelKey: 'specs.offer.restore', call: record(ref, { op: 'restore' }) })
      break
  }
  // What they agreed to can still be taken back.
  if (summary.undoable === true) offers.push({ id: 'undo', labelKey: 'specs.offer.undo', call: record(ref, { op: 'undo' }) })
  offers.push(open(ref))
  return { status: rest?.status ?? statusFromSpecState(state === 'saved' && summary.starting ? 'building' : state, state === 'building' ? summary.standing as string | undefined : null), ...(rest ? { hold: rest.hold } : hold ? { hold } : {}), offers, recommended: rest?.recommended ?? recommended ?? 'open', versionFacts: hold ? { ...versionFacts, l: hold.since } : versionFacts }
}

/** An amendment that waits: the person accepts it or says no. */
export function projectAmendment(ref: Ref, amendment: { id: string }, since: string): Projected {
  return {
    status: 'needs_you',
    hold: { kind: 'amendment', since },
    offers: [
      { id: 'amendment.accept', labelKey: 'core.offer.amendment.accept', call: record(ref, { op: 'answer', amendment: amendment.id, accept: true }) },
      { id: 'amendment.reject', labelKey: 'core.offer.amendment.reject', call: record(ref, { op: 'answer', amendment: amendment.id, accept: false }) },
      open(ref),
    ],
  }
}

/** A delivery that waits for the person's word; with findings still open it goes out only if they say so. */
export function projectDelivery(ref: Ref, waits: 'word' | 'findings', since: string | null): Projected {
  const offers: OfferDraft[] = waits === 'findings'
    ? [{ id: 'deliver.with_findings', labelKey: 'core.offer.spec.deliver_with_findings', call: record(ref, { op: 'deliver', accept: true }) }, open(ref)]
    : [{ id: 'deliver', labelKey: 'core.offer.spec.deliver', call: record(ref, { op: 'deliver' }) }, open(ref)]
  return { status: 'ready_for_review', hold: { kind: 'delivery', ...(waits === 'findings' ? { code: 'findings' } : {}), since }, offers, ...(waits === 'word' ? { recommended: 'deliver' } : {}) }
}

/** A chain that waits: the Spec that stopped it, or launching it again after Specrails held it. */
export function projectChain(project: string, chain: NonNullable<InboxItem['chain']>, specRef: Ref | null, since: string): Projected {
  const call = (op: string): OfferDraft['call'] => ({ tool: SPECS, args: { action: 'record', project, options: { op, chain: chain.id } } })
  if (chain.standing === 'held' || chain.heldReason === 'prClosed') {
    const closed = chain.heldReason === 'prClosed'
    return {
      status: statusFromChain('held', true),
      hold: { kind: 'chain', code: closed ? 'prClosed' : 'specrails', ...heldWhy(chain.heldReason ?? '', chain.heldStart), since },
      offers: [
        { id: 'chain.launch', labelKey: 'core.offer.chain.launch', call: call('launch_chain') },
        closed ? { id: 'chain.discard', labelKey: 'core.offer.chain.discard', call: call('discard_chain') } : { id: 'chain.dissolve', labelKey: 'core.offer.chain.dissolve', call: call('dissolve_chain') },
        ...(specRef ? [open(specRef)] : []),
      ],
    }
  }
  return {
    status: statusFromChain('stopped'),
    hold: { kind: 'chain', code: 'stopped', reasonKey: 'core.hold.chain.stopped', params: { spec: chain.current ?? '' }, since },
    offers: specRef ? [open(specRef)] : [],
  }
}

/** A plan whose Specs are all built: what it delivered waits to be merged. */
export function projectFinished(project: string, chain: { id: string; done: number; total: number }, since: string): Projected {
  const offer = (op: 'merge_state' | 'merge'): OfferDraft => ({ id: op, labelKey: `core.offer.chain.${op}`, call: { tool: SPECS, args: { action: 'record', project, options: { op, chain: chain.id } } } })
  return { status: 'delivered', hold: { kind: 'merge', reasonKey: 'inbox.hold.finished', params: { done: chain.done, total: chain.total }, since }, offers: [offer('merge'), offer('merge_state')], recommended: 'merge_state' }
}
