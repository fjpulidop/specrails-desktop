import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ProjectRow } from '../../../desktop-db'
import { JOURNAL_REF_KINDS, eventJournalFor, journalRefOf, refKey, type EventJournal, type JournalEvent, type JournalFilter, type JournalRef, type JournalRefKind } from '../../../modules/events-journal'
import type { McpToolContext } from '../../tools/types'
import { decodeCursor, encodeCursor } from '../core/cursor'
import { V2ToolError, result } from '../core/envelope'
import { translator, type Translate } from '../core/lang'
import { defineTool, type V2CallContext } from '../core/registry'
import { formatRef, parseRef, resolveProjectSelector, type RefKind } from '../core/refs'
import { approxTokens, RESPONSE_BUDGET } from '../core/size-guard'
import { statusFromChain, statusFromOrder, statusFromSpec, statusFromSpecState, statusFromWord, type CanonicalStatus } from '../core/status-map'
import { orderDraft, orderJournalDrafts } from '../core/order-events'
import { viewOf } from '../core/schedule'
import { scheduleDraft, scheduleJournalDrafts } from '../core/schedule-events'
import { heldWhy, lapsedWhy, notStartedWhy, stoppedWhy } from '../core/decision-sources'
import { specJournalDrafts } from '../core/spec-events'
import { turnEndWords } from '../core/turn-end'
import { neutralize, untrusted } from '../core/untrusted'
import { F } from '../core/views'
import { settleInterruptedClones } from '../core/clone-jobs'
import { projectHomeDir } from '../../../install-config-path'
import { readSpecRecord } from '../../../modules/specs/runtime/spec-record-store'
import { chainViews } from '../../../modules/harness/runtime/chain-service'
import { readRailState } from '../../../modules/harness/runtime/rail-supervisor'
import { summaryOf as specSummaryOf } from '../../../modules/harness/runtime/intent-shown'
import { withDelivery } from '../../../modules/harness/runtime/delivery-waiting'
import { buildEnvOf } from '../../../project-router-tickets-build'
import { resolveProjectTicketsPath } from '../../../workspace-resolution'
import { oneLine } from '../core/envelope'
import type { OrderView } from '../../../modules/cloud-profiles/domain/contract'
import { apiCall } from '../../tools/types'
import { orderWhy } from './cloud-orders'
import { missionTurnDigest } from './missions'

/**
 * `specrails_wait`: one blocking call instead of polling, backed by the
 * durable event journal (server/modules/events-journal). A Spec or a chain
 * changing state reaches the journal through `specJournalDrafts`.
 *
 *   until  — returns as soon as a matching transition lands (or at once when the
 *            refs are already settled), else after `timeoutMs` (default 25 s,
 *            max 45 s: under every client's tool timeout). Re-call with `cursor`.
 *   events — a page of the journal after `since` ("what happened while I was away").
 *
 * Both answer with the same journal cursor, so either can resume the other.
 */

const WAIT_DEFAULT_MS = 25_000
export const WAIT_MAX_MS = 45_000
const WAKE_ITEMS = 8
const EVENTS_DEFAULT = 25
const CURSOR_KEY = 'journal'
/** Room left in the 800-token wake-up for summary, cursor and envelope keys. */
const WAKE_ITEMS_BUDGET = RESPONSE_BUDGET.waitWake - 180
const EVENTS_ITEMS_BUDGET = RESPONSE_BUDGET.summaryCap - 250
const WAIT_FORS = ['settled', 'needs_you', 'changed', 'any'] as const
type WaitFor = (typeof WAIT_FORS)[number]

// ── Refs ─────────────────────────────────────────────────────────────────────

interface WatchedRef { kind: JournalRefKind; id: string; project: ProjectRow | null; ref: string }
const journalRef = ({ kind, id, project }: WatchedRef): JournalRef => ({ kind, id, projectId: project?.id })

/** What a wait can follow: a Spec, a chain, a mission, a repository clone, what was asked of another computer and a list of what starts by itself. */
const WATCHED_KINDS: ReadonlySet<string> = new Set(['spec', 'chain', 'mission', 'clone', 'order', 'schedule'].filter((kind) => (JOURNAL_REF_KINDS as readonly string[]).includes(kind)))

function resolveRefs(ctx: V2CallContext, raw: unknown): WatchedRef[] {
  if (raw === undefined || raw === null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  if (list.length > 20) throw new V2ToolError('invalid_input', ctx.v2.t('wait.error.too_many_refs', { max: 20 }))
  const rows = ctx.v2.projects()
  const seen = new Set<string>()
  const out: WatchedRef[] = []
  for (const value of list) {
    const parsed = parseRef(value)
    if (!parsed) throw new V2ToolError('invalid_input', ctx.v2.t('core.error.bad_ref', { ref: String(value), kind: 'spec' }))
    if (!WATCHED_KINDS.has(parsed.kind)) throw new V2ToolError('invalid_input', ctx.v2.t('wait.error.kind', { kind: parsed.kind, kinds: [...WATCHED_KINDS].join(', ') }))
    const kind = parsed.kind as JournalRefKind
    let watched: WatchedRef
    if (parsed.project) {
      const project = resolveProjectSelector(rows, parsed.project, ctx.v2.t)
      watched = { kind, id: parsed.id, project, ref: formatRef(kind as RefKind, parsed.id, project.slug) }
    } else {
      watched = { kind, id: parsed.id, project: null, ref: formatRef(kind as RefKind, parsed.id) }
    }
    const key = refKey(journalRef(watched))
    if (!seen.has(key)) { seen.add(key); out.push(watched) }
  }
  return out
}

// ── Status and wording ───────────────────────────────────────────────────────

/** What one of the rails that wait asks the person, for all of them: to sign in to an engine or to git, or to see to an engine that keeps failing. */
const ASKS: ReadonlySet<string | null> = new Set(['signin', 'engine'])

/** Journal row → the catalog's status vocabulary (core status-map; never hand-mapped beyond journal-only words). */
export function canonicalOf(event: Pick<JournalEvent, 'refKind' | 'kind' | 'status' | 'hold' | 'attention'>): CanonicalStatus {
  switch (event.refKind) {
    case 'chain': return event.status === 'dissolved' ? 'cancelled' : statusFromChain(event.status, event.hold === 'specrails')
    // A Spec's own state, or its card's status when only the card changed.
    case 'spec': return event.kind === 'spec.state' ? event.hold === 'start' || ASKS.has(event.hold) ? 'needs_you' : event.hold?.startsWith('deliver') ? 'ready_for_review' : statusFromSpecState(event.status) : event.status === 'deleted' ? 'discarded' : statusFromSpec(event.status)
    case 'order': return statusFromOrder(event.status)
    case 'schedule': return event.status as CanonicalStatus
    default: return statusFromWord(event.status)
  }
}

function reasonOf(event: JournalEvent, t: Translate): string | undefined {
  const told = ({ reasonKey, params }: ReturnType<typeof stoppedWhy>): string => t(reasonKey, params), why = { reason: event.detail ?? '', ...event.data?.refused }
  if (event.refKind === 'spec' && event.kind === 'spec.state') {
    if (event.status === 'stopped') return told(stoppedWhy({ rule: event.hold ?? '', reason: event.detail ?? '', code: event.data?.code }))
    if (event.hold === 'start') return told(notStartedWhy(why))
    if (ASKS.has(event.hold)) return t(`core.hold.${event.hold}`)
    if (event.status === 'intent') return !event.hold ? undefined : event.hold.startsWith('lapsed_') ? told(lapsedWhy({ why: event.hold.slice('lapsed_'.length), ...why })) : t(`wait.reason.intent_${event.hold}`)
    if (event.attention === 'question') return t('core.hold.amendment')
  }
  if (event.refKind === 'schedule') return event.attention ? t('wait.reason.schedule') : undefined
  if (event.refKind === 'mission' && event.data?.code) return turnEndWords(t, event.data)
  if (event.refKind === 'order') return event.hold === 'not_sent' ? t('cloud.order.state.notSent') : orderWhy(t, { state: event.status as OrderView['state'], ...(event.hold ? { code: event.hold } : {}) })
  if (event.refKind === 'chain' && event.attention === 'blocked') return event.hold === 'specrails' ? told(heldWhy(why.reason, event.data?.unstarted ? { spec: event.data.unstarted, ...why } : undefined)) : t('wait.reason.chain_stopped')
  switch (event.attention) {
    case 'blocked': return t('wait.reason.blocked')
    default: return undefined
  }
}

interface NextCall { tool: string; args: Record<string, unknown>; needs?: string[] }

/** The call that opens or acts on the entity (always a catalog tool/action; wait.test.ts checks it). */
export function nextOf(event: Pick<JournalEvent, 'refKind' | 'hold' | 'attention' | 'kind'>, ref: string): NextCall {
  switch (event.refKind) {
    case 'spec': return event.kind === 'spec.state' ? { tool: 'specrails_specs', args: { action: 'record', ref, ...(ASKS.has(event.hold) ? { options: { op: 'retry' } } : {}) } } : { tool: 'specrails_specs', args: { action: 'get', ref } }
    case 'chain': return { tool: 'specrails_specs', args: { action: 'record', project: ref.replace(/^chain:/, '').split('/')[0], options: { op: 'chains' } } }
    case 'mission':
      if (event.hold === 'provider_limit') return { tool: 'specrails_missions', args: { action: 'limit_continue', ref } }
      return { tool: 'specrails_missions', args: { action: 'get', ref } }
    case 'schedule': return { tool: 'specrails_specs', args: { action: 'schedule', ref } }
    case 'order': return { tool: 'specrails_projects', args: { action: 'profiles', options: { op: 'orders', order: ref } } }
    default: return { tool: 'specrails_projects', args: { action: 'get', ref } }
  }
}

interface FiredItem {
  ref: string
  status: CanonicalStatus
  label: string
  from?: CanonicalStatus
  what: string
  needs?: string
  reason?: string
  title?: string
  detail?: string
  question?: { id: string; kind: string; text: string; options?: Array<{ id: string; label: string }>; recommended?: string }
  data?: Record<string, unknown>
  next?: NextCall
  at: string
  seq: number
}

function refOf(event: JournalEvent, slugs: Map<string, string>): string {
  const kind = event.refKind as RefKind
  if (kind === 'project') return formatRef('project', slugs.get(event.refId) ?? event.refId)
  if (kind === 'mission' || kind === 'clone' || kind === 'order' || kind === 'schedule') return formatRef(kind, event.refId)
  const slug = event.projectId ? slugs.get(event.projectId) ?? event.projectId : null
  return slug ? formatRef(kind, event.refId, slug) : `${kind}:${event.refId}`
}

function itemOf(event: JournalEvent, from: string | null, slugs: Map<string, string>, t: Translate): FiredItem {
  const ref = refOf(event, slugs)
  const status = canonicalOf(event)
  const prev = from !== null ? canonicalOf({ ...event, status: from, hold: null }) : undefined
  const q = event.data?.question
  const { question: _question, version: _version, refused: _refused, unstarted: _unstarted, ...rest } = event.data ?? {}
  const item: FiredItem = {
    ref, status, label: t(`core.status.${status}`),
    ...(prev && prev !== status ? { from: prev } : {}),
    what: event.kind,
    ...(event.attention ? { needs: event.attention } : {}),
    ...(reasonOf(event, t) ? { reason: reasonOf(event, t) } : {}),
    ...(event.title ? { title: neutralize(event.title) } : {}),
    ...(event.detail && event.detail !== q?.text ? { detail: neutralize(event.detail) } : {}),
    ...(q ? { question: { id: q.interruptId, kind: q.kind, text: neutralize(q.text), ...(q.options.length ? { options: q.options.map((o) => ({ id: o.id, label: neutralize(o.label) })) } : {}), ...(q.recommended ? { recommended: q.recommended } : {}) } } : {}),
    ...(Object.keys(rest).length ? { data: rest } : {}),
    ...(event.attention || event.settled ? { next: nextOf(event, ref) } : {}),
    at: event.at,
    seq: event.seq,
  }
  return item
}

/**
 * Collapses rows to one item per ref (its latest state, `from` = the state
 * before the first row) within a token budget. Returns the items and the seq
 * of the last row they cover (the resume point when the budget cut the page).
 */
function collapse(events: readonly JournalEvent[], slugs: Map<string, string>, t: Translate, budgetTokens: number): { items: FiredItem[]; lastSeq: number | null; cut: boolean } {
  const byRef = new Map<string, { item: FiredItem; from: string | null }>()
  let lastSeq: number | null = null
  for (const event of events) {
    const key = refKey(journalRefOf(event))
    const previous = byRef.get(key)
    const from = previous ? previous.from : event.prevStatus
    const candidate = new Map(byRef)
    candidate.delete(key)
    candidate.set(key, { item: itemOf(event, from, slugs, t), from })
    const items = [...candidate.values()].map((entry) => entry.item)
    if (lastSeq !== null && approxTokens(JSON.stringify(items)) > budgetTokens) {
      return { items: [...byRef.values()].map((entry) => entry.item), lastSeq, cut: true }
    }
    byRef.clear()
    for (const [k, v] of candidate) byRef.set(k, v)
    lastSeq = event.seq
  }
  return { items: [...byRef.values()].map((entry) => entry.item), lastSeq, cut: false }
}

// ── Cursor ───────────────────────────────────────────────────────────────────

function cursorFor(journal: EventJournal, seq: number): string {
  return encodeCursor({ offset: seq, path: '/items', key: CURSOR_KEY, inner: journal.epoch() })
}

/** The seq a `since` cursor resumes after; null when absent. Warnings for a reset or a retention gap. */
function sinceSeq(journal: EventJournal, since: unknown, t: Translate, warnings: string[]): number | null {
  const state = decodeCursor(since, CURSOR_KEY)
  if (!state) return null
  const { head, oldest } = journal.bounds()
  if (state.inner !== journal.epoch() || state.offset > head) {
    warnings.push(t('wait.warning.cursor_reset'))
    return null
  }
  if (oldest > 0 && state.offset < oldest - 1) warnings.push(t('wait.warning.gap'))
  return state.offset
}

/** Journals that already hear the app's changes of Specs, chains and what is asked of other computers (one listener each, for the life of the process). */
const fedWithSpecs = new WeakSet<EventJournal>()

function journalOf(ctx: McpToolContext): EventJournal {
  const journal = eventJournalFor(ctx.desktopDb, ctx.eventBus)
  if (!fedWithSpecs.has(journal)) {
    fedWithSpecs.add(journal)
    ctx.eventBus.onMessage((message) => {
      try { const drafts = [...specJournalDrafts(message), ...orderJournalDrafts(message), ...scheduleJournalDrafts(message)]; if (drafts.length) journal.record(drafts) } catch { /* following a Spec never breaks a broadcast */ }
    })
  }
  return journal
}

function slugMap(ctx: V2CallContext): Map<string, string> {
  return new Map(ctx.v2.projects().map((row) => [row.id, row.slug]))
}

function filterFor(mode: WaitFor, refs: readonly WatchedRef[], projectId: string | undefined): JournalFilter {
  const base = { ...(refs.length ? { refs: refs.map(journalRef) } : {}), ...(projectId ? { projectId } : {}) }
  switch (mode) {
    case 'settled': return { ...base, match: 'settled' }
    case 'needs_you': return { ...base, match: 'attention' }
    case 'changed': return { ...base, match: 'all' }
    case 'any': return { ...base, match: 'all', alsoAttention: refs.length > 0 }
  }
}

/** Where a Spec, a chain or an order stands right now, for a ref the journal has not seen yet (it was last touched before this process started). */
async function currentState(ctx: V2CallContext, ref: WatchedRef): Promise<JournalEvent | null> {
  if (ref.kind === 'order') {
    const { order } = await apiCall(ctx, 'GET', `/cloud/orders/${encodeURIComponent(ref.id)}`).catch(() => ({})) as { order?: OrderView }
    return order ? { ...orderDraft(order), seq: 0, at: new Date().toISOString(), prevStatus: null } : null
  }
  if (ref.kind === 'schedule') {
    const view = await apiCall(ctx, 'GET', '/schedule').catch(() => ({})), group = viewOf(view).groups?.find(({ id }) => id === ref.id)
    return group ? { ...scheduleDraft(group), seq: 0, at: new Date().toISOString(), prevStatus: null } : null
  }
  if ((ref.kind !== 'spec' && ref.kind !== 'chain') || !ref.project) return null
  try {
    const project = ref.project, context = ctx.registry.getContext(project.id)
    const env = context && buildEnvOf(context, resolveProjectTicketsPath({ slug: project.slug, path: project.path }), ctx.desktopDb)
    let message: Record<string, unknown> | null = null
    if (ref.kind === 'spec') {
      const record = env && readSpecRecord(projectHomeDir(project.slug), Number(ref.id))
      const asks = record && !env.ownership?.elsewhere({ spec: record.id }) ? readRailState(env, record.id)?.asks : undefined
      if (record) message = { type: 'spec_record_updated', projectId: project.id, ticketId: record.id, summary: withDelivery(env, project.id, record, specSummaryOf(env, record)), asks }
    } else {
      const chain = env && chainViews(env).find((candidate) => candidate.id === ref.id)
      if (chain) message = { type: 'spec_chain_updated', projectId: project.id, chainId: chain.id, chain }
    }
    const draft = message ? specJournalDrafts(message)[0] : undefined
    return draft ? { ...draft, seq: 0, at: new Date().toISOString(), prevStatus: null } : null
  } catch {
    return null
  }
}

const isSettledLike = (event: JournalEvent) => event.settled || event.attention !== null

// ── Handlers ─────────────────────────────────────────────────────────────────

const UNTRUSTED = (root: string) => untrusted(`${root}/*/title`, `${root}/*/detail`, `${root}/*/question`)

function summaryOf(items: readonly FiredItem[], t: Translate): string {
  const first = items[0]
  const phrase = t('wait.item', { ref: first.ref, label: first.label })
  return items.length === 1 ? t('wait.summary.fired_one', { item: phrase }) : t('wait.summary.fired', { count: items.length, item: phrase })
}

async function untilHandler(ctx: V2CallContext, args: Record<string, unknown>) {
  const t = ctx.v2.t
  const journal = journalOf(ctx)
  const refs = resolveRefs(ctx, args.refs)
  const mode: WaitFor = (WAIT_FORS as readonly string[]).includes(String(args.for)) ? args.for as WaitFor : refs.length ? 'settled' : 'needs_you'
  const project = typeof args.project === 'string' && args.project.trim() ? ctx.v2.project(args) : null
  const timeoutMs = Math.min(WAIT_MAX_MS, Math.max(1_000, typeof args.timeoutMs === 'number' ? args.timeoutMs : WAIT_DEFAULT_MS))
  const limit = Math.min(WAKE_ITEMS, typeof args.limit === 'number' && args.limit > 0 ? args.limit : WAKE_ITEMS)
  const warnings: string[] = []
  const filter = filterFor(mode, refs, project?.id)
  const slugs = slugMap(ctx)
  const since = sinceSeq(journal, args.since, t, warnings)
  // A clone no task of this process runs any more was cut by a restart: settle it before reading or waiting.
  const clones = refs.filter((ref) => ref.kind === 'clone').map((ref) => ref.id)
  if (clones.length) settleInterruptedClones(ctx, clones)

  const pendingOf = (fired: readonly FiredItem[]) => {
    if (mode !== 'settled' || !refs.length) return undefined
    const latest = journal.latest(refs.map(journalRef))
    const done = new Set(fired.filter((item) => item.next).map((item) => item.ref))
    const waiting = refs.filter((ref) => {
      const last = latest.get(refKey(journalRef(ref)))
      return !done.has(ref.ref) && !(last && isSettledLike(last))
    }).map((ref) => ref.ref)
    return waiting.length ? waiting : undefined
  }
  const reply = async (items: FiredItem[], cursorSeq: number, extra: { timedOut: boolean; more?: boolean; reason?: string; waitedMs?: number }) => {
    const pending = pendingOf(items)
    // A mission that finished its turn wakes with what it said and the choices it left open,
    // so the caller relays it at once (no `get` round trip).
    let said: { ref: string; text: string } | null = null
    for (const item of items) {
      const parsed = parseRef(item.ref)
      if (parsed?.kind !== 'mission' || item.status !== 'succeeded' || said) continue
      const digest = await missionTurnDigest(ctx, parsed.id)
      if (!digest) continue
      item.data = { ...item.data, ...digest }
      said = { ref: item.ref, text: String((digest.reply as { text?: string }).text ?? '') }
    }
    const summary = said ? t('missions.summary.replied', { mission: said.ref, reply: neutralize(oneLine(said.text, 200)) })
      : items.length ? summaryOf(items, t)
        : extra.reason === 'interrupted' ? t('wait.summary.interrupted')
          : t('wait.summary.timeout', { seconds: Math.round((extra.waitedMs ?? timeoutMs) / 1000) })
    return result({
      fired: items,
      ...(pending ? { pending } : {}),
      cursor: cursorFor(journal, cursorSeq),
      timedOut: extra.timedOut,
      ...(extra.more ? { more: true } : {}),
      ...(extra.reason === 'interrupted' ? { interrupted: true } : {}),
    }, { summary, warnings, untrusted: UNTRUSTED('/data/fired') })
  }

  // Where the journal is before looking: what changes while it looks is heard as well.
  const { head } = journal.bounds()
  // 1. Current state first: refs that already settled (or need the person) answer at once.
  if (since === null && refs.length && (mode === 'settled' || mode === 'needs_you')) {
    const latest = journal.latest(refs.map(journalRef))
    const now: JournalEvent[] = []
    for (const ref of refs) {
      // How a Spec stands is read from the Spec: its card says nothing of a stop, and its agent may be at work again since the last row.
      const recorded = latest.get(refKey(journalRef(ref)))
      const event = (recorded && ref.kind !== 'spec' && ref.kind !== 'order' ? recorded : await currentState(ctx, ref)) ?? recorded
      if (!event) continue
      if (mode === 'settled' ? isSettledLike(event) : event.attention !== null) now.push(event)
    }
    if (now.length) {
      const { items } = collapse(now.map((event) => ({ ...event, prevStatus: null })), slugs, t, WAKE_ITEMS_BUDGET)
      return reply(items.map(({ from: _from, ...item }) => item), head, { timedOut: false })
    }
  }

  // 2. Block on the journal.
  const outcome = await journal.waitFor({
    afterSeq: since ?? head, filter, limit, timeoutMs,
    signal: ctx.signal,
    onProgress: (elapsed: number) => ctx.v2.progress(elapsed, timeoutMs),
    ...(ctx.onMissionInput ? { interrupt: (wake: () => void) => ctx.onMissionInput!(wake) } : {}),
  })
  const { items, lastSeq, cut } = collapse(outcome.events, slugs, t, WAKE_ITEMS_BUDGET)
  const cursorSeq = cut && lastSeq !== null ? lastSeq : outcome.cursorSeq
  return reply(items, cursorSeq, { timedOut: outcome.reason === 'timeout' && !items.length, more: cut || outcome.more, reason: outcome.reason, waitedMs: outcome.waitedMs })
}

function eventsHandler(ctx: V2CallContext, args: Record<string, unknown>) {
  const t = ctx.v2.t
  const journal = journalOf(ctx)
  const refs = resolveRefs(ctx, args.refs)
  const mode: WaitFor = (WAIT_FORS as readonly string[]).includes(String(args.for)) ? args.for as WaitFor : 'changed'
  const project = typeof args.project === 'string' && args.project.trim() ? ctx.v2.project(args) : null
  const limit = Math.min(100, typeof args.limit === 'number' && args.limit > 0 ? args.limit : EVENTS_DEFAULT)
  const warnings: string[] = []
  const filter = filterFor(mode, refs, project?.id)
  const slugs = slugMap(ctx)
  const since = sinceSeq(journal, args.since, t, warnings)

  let events: JournalEvent[]
  let cursorSeq: number
  let more: boolean
  if (since === null) {
    // No cursor: the latest rows, and a cursor at the head to follow from now on.
    events = journal.tail(filter, limit)
    cursorSeq = journal.bounds().head
    more = false
  } else {
    const page = journal.read(since, filter, limit)
    events = page.events
    cursorSeq = page.cursorSeq
    more = page.more
  }
  // One row per item here (history, not a collapsed wake-up), cut to the summary budget.
  const items: FiredItem[] = []
  for (const event of events) {
    const item = itemOf(event, event.prevStatus, slugs, t)
    delete item.next
    if (items.length && approxTokens(JSON.stringify([...items, item])) > EVENTS_ITEMS_BUDGET) { more = true; cursorSeq = items[items.length - 1].seq; break }
    items.push(item)
  }
  const summary = items.length ? t('wait.summary.events', { count: items.length }) : t('wait.summary.no_events')
  return result({ items, cursor: cursorFor(journal, cursorSeq), ...(more ? { more: true } : {}) }, {
    summary, warnings, untrusted: UNTRUSTED('/data/items'),
    page: { cursor: more ? cursorFor(journal, cursorSeq) : null, truncated: more },
  })
}

/** Blocking wait on the event journal; replaces every polling loop. */
export const waitTool = defineTool({
  name: 'specrails_wait',
  title: 'Wait',
  description: 'Block until refs change (no polling). until returns fired changes and a cursor; re-call with it. events pages the journal.',
  owner: 'wait',
  readOnly: true,
  alwaysLoad: true,
  fields: {
    refs: F.refs.describe('Omit: anything that needs the person'),
    for: z.enum(WAIT_FORS),
    since: z.string().describe('Cursor from the last wait'),
    timeoutMs: z.number().int().min(1000).max(45000).describe('Default 25000'),
    project: F.project,
    limit: F.limit,
    lang: F.lang,
  },
  actions: {
    until: {
      tier: 'read',
      // A wake is small; one that carries a mission's reply has room for it whole.
      maxTokens: 6_000,
      doc: 'Blocks ≤ timeoutMs (default 25 s, max 45 s). refs: a Spec (spec:<project>/<id>: wakes when it is delivered, closed, discarded or stopped, when an amendment waits, and when it asks the person to sign in to an engine or to git, or to see to an engine that fails), a chain (chain:<project>/K1), a mission (wakes with its reply), a clone, what was asked of another computer (order:<id>, of specrails_projects(profiles) op order). for: settled (default with refs: finished or needs you), needs_you (default without refs: app-wide), changed (any transition of refs), any (changes of refs plus anything that needs you). Already-settled refs return at once. Re-call with since:<cursor>; timedOut:true is not a failure.',
      handler: untilHandler,
    },
    events: {
      tier: 'read',
      doc: 'Journal page after since (oldest first); without since, the latest rows and a cursor at the head. Same filters as until.',
      handler: eventsHandler,
    },
  },
})

// ── MCP-native notifications (optional; clients that never listen lose nothing) ──

/** The MCP resource URIs (resources.ts) a journal row changes. */
export function resourceUrisOfEvent(event: Pick<JournalEvent, 'refKind' | 'refId' | 'projectId'>): string[] {
  switch (event.refKind) {
    case 'mission': return [`specrails://missions/${event.refId}`]
    case 'spec':
    case 'schedule':
    case 'chain': return ['specrails://status', ...(event.projectId ? [`specrails://projects/${event.projectId}/board`] : [])]
    default: return []
  }
}

/**
 * Sends `notifications/message` (level `notice`) for every journal row that
 * needs the person, so clients that show server logs surface it without a
 * call, and `notifications/resources/updated` through the session's own
 * resource subscriptions (`resources.notify`, shared with the app's own events).
 * Must be registered before `connect`. Returns the disposer (session close);
 * registerV2Surface wires it.
 */
export function registerWaitNotifications(server: McpServer, ctx: McpToolContext, options: { translate?: Translate; resources?: { notify(uri: string): void } } = {}): () => void {
  server.server.registerCapabilities({ logging: {} })
  const journal = journalOf(ctx)
  const t: Translate = options.translate ?? translator('en')
  return journal.onAppend((events) => {
    if (options.resources) for (const event of events) for (const uri of resourceUrisOfEvent(event)) options.resources.notify(uri)
    const needing = events.filter((event) => event.attention !== null)
    if (!needing.length) return
    let slugs: Map<string, string>
    try { slugs = new Map((ctx.registry.listProjects?.() ?? []).map((row) => [row.id, row.slug])) } catch { slugs = new Map() }
    for (const event of needing.slice(0, 5)) {
      const ref = refOf(event, slugs)
      server.server.sendLoggingMessage({
        level: 'notice', logger: 'specrails',
        data: { ref, needs: event.attention, status: canonicalOf(event), next: nextOf(event, ref), hint: t('wait.notice', { ref }) },
      }).catch(() => { /* the session may have closed */ })
    }
  })
}
