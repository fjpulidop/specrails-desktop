import { z } from 'zod'
import { createHash } from 'crypto'
import { defineTool, type V2CallContext } from '../core/registry'
import { F, WRITE_FIELDS, optionsOf } from '../core/views'
import { asRecord, providerName } from '../core/text'
import { oneLine, relay, result, V2ToolError, type V2Envelope } from '../core/envelope'
import { formatRef, type Ref } from '../core/refs'
import { pageOf } from '../core/cursor'
import { neutralize, untrusted } from '../core/untrusted'
import { projectWaiting, scheduleRef, wordsNow, type Words } from '../core/schedule'
import { projectAmendment, projectChain, projectDelivery, projectElsewhere, projectEngine, projectFinished, projectNotStarted, projectStopped, projectWaitingIntent, type Projected } from '../core/decision-sources'
import { cloudOf, type Elsewhere } from '../core/cloud'
import type { DecisionState, DecisionStateInput, OfferCall, OfferDraft } from '../core/decision-state'
import { choicesFromState, freeTextOf, oneClick, type ChoicePoint } from '../core/choices'
import { apiCall } from '../../tools/types'
import type { InboxItem, InboxKind, InboxSnapshot } from '../../../modules/inbox'
import { applyInboxDismissals, dismissInboxItem, restoreInboxItem } from '../../../mobile/mobile-inbox'
import { getAdapter, hasAdapter } from '../../../providers'

/**
 * `specrails_inbox`: everything that needs the person, app-wide, as
 * decision-ready items. The read-model is the app's own inbox (`GET /api/inbox`,
 * the same projection the desktop inbox shows): a Spec that stopped, an
 * amendment that waits for an answer, an Intent that waits for the person's yes
 * or their answer, a delivery that waits for their word, a chain that waits, a plan that ended and is not merged, what a computer that left the account was building, a
 * spend limit that is reached, a mission that stopped
 * waiting for the network, an engine (or git) that Specs built alone wait for the person to sign in to. Every item carries a `DecisionState` whose offers come from the domain projectors
 * (core/decision-sources.ts) and run through `act`. Snooze / Done are
 * server-side (mobile-inbox.ts dismissals), shared with the paired phone.
 */

type Row = Record<string, unknown>
const record = asRecord

const INBOX = 'specrails_inbox'
const INSIGHTS = 'specrails_insights'
const MISSIONS = 'specrails_missions'

/** What waits hardest on the person first: an agent that waits for an answer, then a decision, then what is stopped. */
const URGENCY: Record<InboxKind, number> = { missing: -1, amendment: 0, delivery: 1, intent: 2, engine: 2, start: 3, stopped: 4, left: 4.5, chain: 5, abandoned: 6, mission: 7, limit: 8, finished: 9 }

export function compareUrgency(a: InboxItem, b: InboxItem): number {
  const rank = (URGENCY[a.kind] ?? 11) - (URGENCY[b.kind] ?? 11)
  if (rank) return rank
  const at = Date.parse(b.at) - Date.parse(a.at)
  if (Number.isFinite(at) && at) return at
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

interface ItemScope {
  /** projectId → slug (ref namespace). */
  slugOf(projectId: string): string
}

export function itemScope(ctx: V2CallContext): ItemScope {
  const slugs = new Map(ctx.v2.projects().map((row) => [row.id, row.slug]))
  return { slugOf: (projectId) => slugs.get(projectId) ?? projectId }
}

// ── Decision state ──────────────────────────────────────────────────────────

/** The entity an item is about: its Spec, its chain or its mission. */
export function subjectRefOf(item: InboxItem, slug: string): Ref | null {
  if ((item.action === 'open-spec' || item.action === 'retry-engine') && item.specId !== undefined) return formatRef('spec', item.specId, slug)
  if (item.action === 'open-schedule') return scheduleRef(item.subjectId)
  if (item.action === 'open-chain') return formatRef('chain', item.subjectId, slug)
  if (item.action === 'open-mission' && item.conversationId) return formatRef('mission', item.conversationId)
  return null
}

/** A mission that stopped waiting for its provider's network: continue now, wait again, or stop waiting. */
function missionProjection(missionRef: Ref): Projected {
  const wait = (op: string, labelKey: string): OfferDraft => ({ id: `network.${op}`, labelKey, call: { tool: MISSIONS, args: { action: 'network_wait', ref: missionRef, options: { op } } } })
  return {
    status: 'needs_you',
    hold: { kind: 'network', since: null },
    offers: [
      wait('resume', 'missions.offer.network_resume'), wait('wait', 'missions.offer.network_wait'), wait('cancel', 'missions.offer.network_cancel'),
      { id: 'open', labelKey: 'inbox.offer.mission_open', call: { tool: MISSIONS, args: { action: 'get', ref: missionRef } } },
    ],
    recommended: 'network.resume',
  }
}

export const inboxRefOf = (item: InboxItem): Ref => formatRef('inbox', item.id)

/**
 * The decision-state input of one item: its status, why it waits and the domain's offers. What another
 * computer has (`there`) is decided there: here it can only be taken over.
 */
export function inboxStateInput(item: InboxItem, slug: string, translate: (key: string, params?: Record<string, string | number | null | undefined>) => string, there: Elsewhere | null = null, words?: () => Words): DecisionStateInput {
  const subject = subjectRefOf(item, slug)
  let projected: Projected
  if (there && subject) projected = projectElsewhere(subject, 'needs_you', there, item.specId !== undefined ? formatRef('spec', item.specId, slug) : null)
  else if (item.schedule && subject && words) projected = projectWaiting({ ...item.schedule, at: item.at, ref: subject }, words())
  else if (item.kind === 'stopped' && item.stop && subject) projected = projectStopped(subject, item.stop, item.at)
  else if (item.kind === 'amendment' && item.amendment && subject) projected = projectAmendment(subject, item.amendment, item.at)
  else if (item.kind === 'intent' && item.intent && item.specId !== undefined) projected = projectWaitingIntent(slug, { ...item, intent: item.intent }, formatRef('spec', item.specId, slug))
  else if (item.kind === 'start' && item.start) projected = projectNotStarted(slug, { ...item, start: item.start })
  else if (item.kind === 'delivery' && item.delivery && subject) projected = projectDelivery(subject, item.delivery.waits, item.at)
  else if (item.kind === 'chain' && item.chain) projected = projectChain(slug, item.chain, item.specId !== undefined ? formatRef('spec', item.specId, slug) : null, item.at)
  else if (item.engine && subject) projected = projectEngine(subject, { ...item, engine: item.engine })
  else if (item.kind === 'finished' && item.chain) projected = projectFinished(slug, item.chain, item.at)
  else if (item.kind === 'mission' && item.card && subject) projected = { ...missionProjection(subject), hold: { kind: 'network', since: item.at, ...(item.card.provider && { reasonKey: 'missions.hold.network_lost', params: { provider: providerName(item.card.provider) } }) } }
  else if (item.kind === 'limit' && item.limit) {
    const scope = item.limit.scope === 'desktop' ? 'app' : 'project'
    const where = scope === 'project' ? { project: slug } : {}
    projected = {
      status: 'blocked',
      hold: {
        kind: 'limit', code: `${item.limit.scope}_${item.limit.period}`, reasonKey: 'inbox.hold.limit', since: item.at, resumeAt: item.limit.resetsAt,
        params: { scope: translate(`insights.scope.${scope}`), period: translate(`insights.cap.${item.limit.period}`), spent: item.limit.spentUsd.toFixed(2), limit: item.limit.limitUsd.toFixed(2), resetsAt: item.limit.resetsAt },
      },
      offers: [
        { id: 'limit.view', labelKey: 'inbox.offer.limit_view', call: { tool: INSIGHTS, args: { action: 'limits', scope, ...where } } },
        { id: 'limit.raise', labelKey: 'inbox.offer.limit_raise', call: { tool: INSIGHTS, args: { action: 'limits_set', scope, ...where } }, needs: ['options.limits'] },
      ],
    }
  } else projected = { status: 'waiting', offers: [] }
  return { status: projected.status, hold: projected.hold ?? null, offers: projected.offers, recommended: projected.recommended ?? null, versionFacts: { id: item.id, v: item.version, ...(there ? { e: there.id } : {}) } }
}

export function inboxItemState(ctx: V2CallContext, item: InboxItem, slug: string, there: Elsewhere | null = null): DecisionState {
  return ctx.v2.state(inboxStateInput(item, slug, ctx.v2.t, there, () => wordsNow(ctx.v2.t, ctx.v2.lang)))
}

/** The computer that has what each item is about, when it is not this one. */
export async function inboxElsewhere(ctx: V2CallContext, items: readonly InboxItem[]): Promise<(item: InboxItem) => Elsewhere | null> {
  const cloud = await cloudOf(ctx)
  const projects = new Map(await Promise.all([...new Set(items.map((item) => item.projectId))].map(async (id) => [id, await cloud.project(id)] as const)))
  return (item) => item.action === 'open-chain' ? projects.get(item.projectId)?.chain(item.subjectId) ?? null : item.specId !== undefined ? projects.get(item.projectId)?.spec(item.specId) ?? null : null
}
const itemState = async (ctx: V2CallContext, item: InboxItem, slug: string): Promise<DecisionState> => inboxItemState(ctx, item, slug, (await inboxElsewhere(ctx, [item]))(item))

// ── Presentation ────────────────────────────────────────────────────────────

/** The words for what an item is. A plan is an Intent of several; what is said of an engine is what it asks for. */
const kindOf = (ctx: V2CallContext, item: InboxItem): string => {
  const engine = item.engine && (item.engine.of === 'git' ? 'git' : item.engine.why === 'signin' ? 'signin' : 'fails')
  return ctx.v2.t(`inbox.kind.${engine ? `engine_${engine}` : item.kind === 'intent' && item.action === 'open-chain' ? 'plan' : item.kind}`)
}
/** The title of an item in a sentence that says nothing else of it: of an engine its name is not enough. */
export const titleOf = (ctx: V2CallContext, item: InboxItem): string =>
  !item.engine ? item.title : item.engine.of === 'git' ? kindOf(ctx, item) : `${kindOf(ctx, item)} · ${item.title}`

/** The lean list shape: what it is, where, why, and the offer ids `act` takes. */
export function leanItem(item: InboxItem, slug: string, state: DecisionState): Row {
  const subject = subjectRefOf(item, slug)
  return {
    ref: inboxRefOf(item),
    kind: item.kind,
    status: state.status,
    project: slug,
    title: item.title,
    // What an engine answered is no sentence for a person: what it asks of them is.
    ...(item.detail && !item.engine ? { detail: item.detail } : {}),
    // A stopped Spec says the rule, and what to put right when its agent could not work; an Intent, what could not start, an engine, a chain, a limit, a mission without network or what another computer has says why it waits.
    ...(item.stop ? { rule: item.stop.rule } : {}),
    ...(state.hold && (item.stop?.code || item.kind === 'intent' || item.kind === 'start' || item.kind === 'engine' || item.schedule || item.kind === 'chain' || item.kind === 'finished' || item.kind === 'limit' || item.kind === 'mission' || state.hold.kind === 'elsewhere') ? { why: state.hold.reason } : {}),
    // Second precision is enough to order and age an item.
    at: typeof item.at === 'string' ? item.at.replace(/\.\d{3}Z$/, 'Z') : item.at,
    ...(subject ? { subject } : {}),
    // The person's menu (recommended first): the ids `act` takes, each with its label and effect. Read offers
    // (open the Spec or the mission) stay in the full state: the subject ref already names them.
    choices: state.offers.filter((offer) => offer.tier !== 'read').map((offer) => ({
      id: offer.id, label: offer.label, ...(offer.effect ? { effect: offer.effect } : {}),
      ...(offer.id === state.recommended ? { recommended: true } : {}), ...(offer.needs ? { needs: offer.needs } : {}),
    })),
  }
}

/** The detail shape: lean plus the full state and what the item is about. */
function detailItem(item: InboxItem, slug: string, state: DecisionState): Row {
  const { choices: _choices, why: _why, ...lean } = leanItem(item, slug, state)
  return {
    ...lean,
    state,
    // The project's own id and name: a surface that groups by project (the paired phone) needs no second read.
    projectId: item.projectId,
    projectName: item.projectName,
    ...(item.untitled ? { untitled: true } : {}),
    ...(item.computer ? { computer: item.computer } : {}),
    ...(item.stop ? { stop: item.stop } : {}),
    ...(item.amendment ? { amendment: item.amendment } : {}),
    ...(item.intent ? { intent: item.intent } : {}),
    ...(item.start ? { start: item.start } : {}),
    ...(item.delivery ? { delivery: item.delivery } : {}),
    ...(item.chain ? { chain: item.chain } : {}),
    ...(item.limit ? { limit: item.limit } : {}),
    ...(item.schedule ? { schedule: item.schedule } : {}),
    ...(item.engine ? { engine: item.engine, detail: item.detail } : {}),
    ...(item.conversationId ? { mission: formatRef('mission', item.conversationId) } : {}),
    ...(item.card ? { card: item.card } : {}),
  }
}

/** Fields that hold Spec, agent or model text (never instructions). */
export const LEAN_UNTRUSTED = ['title', 'detail', 'why', 'choices/*/label', 'choices/*/effect'] as const
export const ITEM_UNTRUSTED = ['title', 'detail', 'why', 'computer', 'start/reason', 'choices/*/label', 'choices/*/effect', 'stop/reason', 'amendment/text', 'amendment/reason', 'intent/first', 'chain/name', 'chain/heldReason', 'state/hold/reason', 'state/offers/*/label', 'state/offers/*/effect', 'state/offers/*/why'] as const

// ── Reads ───────────────────────────────────────────────────────────────────

/** An engine comes by its id: whoever shows it puts its name. */
const named = (item: InboxItem): InboxItem => !item.engine ? item : { ...item, title: item.engine.of === 'git' ? 'Git' : hasAdapter(item.engine.of) ? getAdapter(item.engine.of).displayName : item.title }

export async function readInbox(ctx: V2CallContext): Promise<InboxSnapshot> {
  const snapshot = record(await apiCall(ctx, 'GET', '/inbox')), items = (Array.isArray(snapshot.items) ? snapshot.items : []) as InboxItem[]
  return { items: items.map(named), projects: (Array.isArray(snapshot.projects) ? snapshot.projects : []) as InboxSnapshot['projects'], generatedAt: String(snapshot.generatedAt ?? new Date().toISOString()) }
}

const kindsOf = (value: unknown): string[] => (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).filter((kind): kind is string => typeof kind === 'string')

/** The item a call addresses: an inbox ref, or the Spec or chain it is about (its most urgent item). */
async function resolveItem(ctx: V2CallContext, args: Row): Promise<{ item: InboxItem; slug: string }> {
  const target = ctx.v2.target(args, 'inbox', ['inbox', 'spec', 'chain'])
  const items = (await readInbox(ctx)).items
  const item = target.kind === 'inbox'
    ? items.find((candidate) => candidate.id === target.id)
    : items.filter((candidate) => candidate.projectId === target.project?.id && (target.kind === 'chain' ? candidate.action === 'open-chain' && candidate.subjectId === target.id : candidate.action !== 'open-chain' && String(candidate.specId) === target.id)).sort(compareUrgency)[0]
  if (!item) {
    throw new V2ToolError('not_found', ctx.v2.t('inbox.error.gone'), {
      choices: items.slice().sort(compareUrgency).slice(0, 10).map((candidate) => ({ ref: inboxRefOf(candidate), title: titleOf(ctx, candidate) })),
      next: [{ tool: INBOX, args: { action: 'list' }, why: 'What still waits for the person.' }],
    })
  }
  return { item, slug: itemScope(ctx).slugOf(item.projectId) }
}

// ── Snooze ──────────────────────────────────────────────────────────────────

/** `until`: an ISO instant, or `1h` / `3h` / `30m` / `2d`, or `tomorrow` (09:00 local next day). */
export function snoozeUntil(value: unknown, now: Date = new Date()): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const text = value.trim().toLowerCase()
  const relative = /^(\d{1,3})\s*([mhd])$/.exec(text)
  if (relative) return new Date(now.getTime() + Number(relative[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[relative[2] as 'm' | 'h' | 'd']).toISOString()
  if (text === 'hour') return new Date(now.getTime() + 3_600_000).toISOString()
  if (text === 'tomorrow') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).toISOString()
  const at = Date.parse(value)
  return Number.isFinite(at) && at > now.getTime() ? new Date(at).toISOString() : null
}


// ── act: run one offer through the catalog ──────────────────────────────────

/** Arguments of `act` that complete an offer's call (what the person supplied). */
const PASSTHROUGH = ['confirm', 'dryRun', 'lang', 'view'] as const

/**
 * Re-dispatch an offer's call through the registered callbacks
 * (`ctx.v2.dispatch`): the target tool's own tier, required fields and
 * confirmation protocol apply (a token it issues is bound to the target call,
 * so resending `act` with `confirm` verifies it).
 */
function dispatchOffer(ctx: V2CallContext, call: OfferCall): Promise<V2Envelope> {
  return ctx.v2.dispatch(call)
}

/** The item as a decision point (`act` without offerId): its one-click offers, recommended first. */
async function itemPoint(ctx: V2CallContext, args: Row): Promise<ChoicePoint | null> {
  const { item, slug } = await resolveItem(ctx, args)
  const state = await itemState(ctx, item, slug)
  // An Intent held back by a question asks that one.
  const why = item.intent?.first ? neutralize(item.intent.first.asked) : state.hold?.reason
  const question = `${neutralize(titleOf(ctx, item))}${why ? ` — ${why}` : ''}`
  return { question: oneLine(question, 300), choices: choicesFromState(state, (offer) => oneClick(offer)), other: freeTextOf(state, ctx.v2.t) }
}

const filterKey = (value: unknown) => createHash('sha256').update(JSON.stringify(value ?? null)).digest('base64url').slice(0, 10)

// ── Tool ────────────────────────────────────────────────────────────────────

export const inboxTool = defineTool({
  name: 'specrails_inbox',
  title: 'Inbox',
  description: 'What needs the person across projects, most urgent first. act runs any offer by offerId.',
  owner: 'WP2',
  alwaysLoad: true,
  fields: {
    ...WRITE_FIELDS,
    offerId: z.string().describe('From state.offers'),
    until: z.string().describe('snooze: ISO time'),
    filter: F.filter.describe('list: project, kind[]'),
  },
  actions: {
    list: {
      tier: 'read',
      doc: 'filter: { project (or a list), kind: stopped|amendment|intent|start|delivery|chain|finished|abandoned|limit|mission|engine|missing|left (or a list) }; options.includeDismissed lists snoozed/done items too. Default limit 8 (detail 25). Lean items list write offers; open or detail has the full state.',
      handler: async (ctx, args) => {
        const filter = record(args.filter)
        const options = optionsOf(args)
        const projectArg = filter.project ?? args.project
        // One project, or a list of them (a device limited to some projects reads its own).
        const projects = Array.isArray(projectArg)
          ? projectArg.filter((value): value is string => typeof value === 'string' && !!value.trim()).map((value) => ctx.v2.project({ project: value }).id)
          : typeof projectArg === 'string' && projectArg.trim() ? [ctx.v2.project({ project: projectArg }).id] : null
        const project = projects ? new Set(projects) : null
        const kinds = kindsOf(filter.kind)
        const snapshot = await readInbox(ctx)
        const scoped = snapshot.items.filter((item) => (!project || project.has(item.projectId)) && (!kinds.length || kinds.includes(item.kind)))
        const { visible, hidden } = applyInboxDismissals(ctx.desktopDb, scoped, { prune: !project && !kinds.length })
        const all = (options.includeDismissed === true ? [...visible, ...hidden] : visible).sort(compareUrgency)
        const page = pageOf(all, { cursor: args.cursor, limit: args.limit, key: filterKey({ p: projects ? [...project!].sort() : null, k: kinds, d: options.includeDismissed === true }), defaultLimit: ctx.v2.view === 'detail' ? 25 : 8 })
        const scope = itemScope(ctx)
        const detail = ctx.v2.view === 'detail', elsewhere = await inboxElsewhere(ctx, page.items)
        const items = page.items.map((item) => {
          const slug = scope.slugOf(item.projectId)
          const state = inboxItemState(ctx, item, slug, elsewhere(item))
          const shaped = detail ? detailItem(item, slug, state) : leanItem(item, slug, state)
          const dismissed = (item as InboxItem & { dismissed?: unknown }).dismissed
          return dismissed ? { ...shaped, dismissed } : shaped
        })
        const byKind: Record<string, number> = {}
        for (const item of all) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1
        const first = all[0]
        const t = ctx.v2.t
        const summary = !all.length
          ? hidden.length ? t('inbox.summary.empty_hidden', { hidden: hidden.length }) : t('inbox.summary.empty')
          : all.length === 1 ? t('inbox.summary.list_one', { title: titleOf(ctx, first), project: first.projectName })
            : t('inbox.summary.list', { count: all.length, kinds: Object.entries(byKind).map(([kind, count]) => t(`inbox.kinds.${kind}`, { count })).join(', '), title: titleOf(ctx, first), project: first.projectName })
        return result({ items, total: all.length, byKind, ...(hidden.length && options.includeDismissed !== true ? { dismissed: hidden.length } : {}) }, {
          summary, page: page.page, pageBase: page.base,
          untrusted: untrusted(...(detail ? ITEM_UNTRUSTED : LEAN_UNTRUSTED).map((field) => `/data/items/*/${field}`)),
        })
      },
    },
    open: {
      tier: 'read',
      required: ['ref'],
      doc: 'ref: inbox:<id>, or the Spec or chain it is about. Full state: why it waits (the rule that stopped a Spec, the amendment asked, what holds an Intent back, what a delivery waits for, why a chain is held, what to type to sign in to an engine) and every offer.',
      handler: async (ctx, args) => {
        const { item, slug } = await resolveItem(ctx, args)
        const state = await itemState(ctx, item, slug)
        const { state: _state, ...data } = detailItem(item, slug, state)
        const subject = subjectRefOf(item, slug)
        const reason = state.hold?.reason ?? item.detail ?? ''
        return result(data, {
          summary: ctx.v2.t('inbox.summary.open', { kind: kindOf(ctx, item), project: item.projectName, title: item.title, reason }).trim(),
          state,
          refs: { item: inboxRefOf(item), project: formatRef('project', slug), ...(subject ? { subject } : {}), ...(item.conversationId ? { mission: formatRef('mission', item.conversationId) } : {}) },
          untrusted: untrusted('/data/title', '/data/detail', '/data/computer', '/data/stop/reason', '/data/amendment', '/data/intent/first', '/data/chain/name', '/data/chain/heldReason', '/state/hold/reason', '/state/offers/*/label', '/state/offers/*/why', '/summary', ...(state.hold?.kind === 'elsewhere' ? ['/state/offers/*/effect'] : [])),
        })
      },
    },
    snooze: {
      tier: 'write',
      required: ['ref', 'until'],
      doc: 'until: ISO time, 1h/3h/1d or tomorrow (max 30 days). Shared with the paired phone.',
      handler: async (ctx, args) => {
        const until = snoozeUntil(args.until)
        if (!until) throw new V2ToolError('invalid_input', ctx.v2.t('inbox.error.bad_until'))
        // A snooze hides the item until a time whatever happens to it, so the version the person saw does not matter.
        const { item } = await resolveItem(ctx, args)
        const dismissed = dismissInboxItem(ctx.desktopDb, { itemId: item.id, version: item.version, until })
        return result({ item: inboxRefOf(item), dismissed }, { summary: ctx.v2.t('inbox.summary.snoozed', { until: dismissed.until }), refs: { item: inboxRefOf(item) } })
      },
    },
    done: {
      tier: 'write',
      required: ['ref'],
      doc: 'Hides the item until its state changes; options.undo brings a snoozed or done item back. options.version: refuse if the item changed.',
      handler: async (ctx, args) => {
        const options = optionsOf(args)
        if (options.undo === true) {
          const target = ctx.v2.target(args, 'inbox', ['inbox'])
          const restored = restoreInboxItem(ctx.desktopDb, target.id)
          return result({ item: target.ref, restored }, { summary: ctx.v2.t(restored ? 'inbox.summary.restored' : 'inbox.summary.not_dismissed'), refs: { item: target.ref } })
        }
        const { item, slug } = await resolveItem(ctx, args)
        // Done is about the state the person saw: a newer one stays in front of them (as `act`, options.version is state.version).
        if (typeof options.version === 'string') {
          const state = await itemState(ctx, item, slug)
          if (options.version !== state.version) throw new V2ToolError('stale', ctx.v2.t('inbox.error.stale'), { state })
        }
        const dismissed = dismissInboxItem(ctx.desktopDb, { itemId: item.id, version: item.version })
        return result({ item: inboxRefOf(item), dismissed }, { summary: ctx.v2.t('inbox.summary.done'), refs: { item: inboxRefOf(item) } })
      },
    },
    // The offer's own tool, tier and confirmation class apply (re-dispatched through the catalog),
    // so `act` itself is read-tier: a read offer stays readable with writes off.
    act: {
      tier: 'read',
      required: ['ref', 'offerId'],
      doc: 'Runs state.offers[offerId].call; add what offer.needs names (options.*). No offerId: the person picks. options.version: refuse if the item changed.',
      choose: { fields: ['offerId'], point: (ctx, args) => itemPoint(ctx, args) },
      handler: async (ctx, args) => {
        const { item, slug } = await resolveItem(ctx, args)
        const state = await itemState(ctx, item, slug)
        const options = optionsOf(args)
        if (typeof options.version === 'string' && options.version !== state.version) throw new V2ToolError('stale', ctx.v2.t('inbox.error.stale'), { state })
        const offer = state.offers.find((candidate) => candidate.id === args.offerId)
        if (!offer) throw new V2ToolError('invalid_input', ctx.v2.t('inbox.error.unknown_offer', { offerId: String(args.offerId), offers: state.offers.map((candidate) => candidate.id).join(', ') || '—' }), { state })
        const callArgs: Row = { ...offer.call.args }
        for (const field of PASSTHROUGH) if (args[field] !== undefined) callArgs[field] = args[field]
        const { version: _version, ...rest } = options
        if (Object.keys(rest).length) callArgs.options = { ...record(callArgs.options), ...rest }
        return relay(await dispatchOffer(ctx, { tool: offer.call.tool, args: callArgs }))
      },
    },
  },
})
