/**
 * "Needs you" inbox: client-side model. The server projects the items
 * (GET /api/inbox, a read-model over the Specs and their chains,
 * the spend limits and the missions; server/modules/inbox/domain.ts);
 * this module is everything pure on the client: the item shape, per-viewer
 * Snooze / Done, grouping and where an item leads.
 */
import { MISSION_PARAM, SPEC_PARAM } from '../../../lib/places'
import type { Lack, Reason } from '../../schedule/lib/view'

/**
 * What waits for the person: a Spec that `stopped`, an `amendment` the agent asked for, a `delivery` that waits
 * for the person's word, an `intent` (or a plan of several) that waits for them to agree to it, a `start` they agreed to that could not happen, a `chain` that waits, a plan that `finished` and is not merged yet, a Spec or a chain `abandoned` by a computer that is not the
 * person's any more, a reached spend `limit`, a `mission` that stopped waiting for its
 * provider's network, an `engine` (or git) that the Specs built alone wait for and that only the person can put right, something `missing` for what has an hour,
 * and what was `left` by it: it did not start by its hour limit, or its list stopped.
 */
export type InboxKind = 'abandoned' | 'amendment' | 'chain' | 'delivery' | 'engine' | 'finished' | 'intent' | 'left' | 'limit' | 'missing' | 'mission' | 'start' | 'stopped'
type InboxAction = 'open-chain' | 'open-mission' | 'open-schedule' | 'open-spec' | 'raise-limit' | 'retry-engine'

/** `amendment`: a change to a criterion the agent asked for. */
interface InboxAmendment {
  id: string
  change: string
  criterionId: string
  /** The criterion as it would read (absent when it is retired). */
  text?: string
  reason: string
}

/** `chain`: a chain of Specs that waits (one of its Specs stopped, or Specrails held it). `finished`: one whose Specs are all built. */
interface InboxChain {
  id: string
  name: string
  standing: 'stopped' | 'held' | 'done'
  heldReason?: string
  /** Held because one of its Specs could not start: which one, and what refused it. */
  heldStart?: { spec: number; reason: string; code?: string; details?: string[] }
  /** The Spec the chain waits on. */
  current?: number
  done: number
  total: number
}

type InboxCardKind = 'network-wait'

/** `mission`: the mission card that waits for the person's decision. */
interface InboxMissionCard {
  id: string
  kind: InboxCardKind
  /** The provider that could not be reached. */
  provider?: string
}

/** `engine`: one Spec asks for all that wait for the same. */
interface InboxEngine {
  /** The id of the engine, or `git`. */
  of: string
  why: 'signin' | 'engine'
  /** What to type in a terminal to sign in, when there is something. */
  command?: string
}

/** What waits in the schedule. It is told with the words of its page. */
export interface InboxSchedule {
  groupId: string
  startsAt: string
  endsAt: string
  why: 'missing' | 'over' | 'spend' | 'sameCause' | 'atOnce'
  count: number
  halfway?: number
  lack?: Lack
  reason?: Reason
  usd?: number
}

/** `limit`: a spend limit reached right now. */
interface InboxLimit {
  scope: 'project' | 'desktop'
  period: 'day' | 'week' | 'month'
  limitUsd: number
  spentUsd: number
  resetsAt: string
}

export interface InboxItem {
  id: string
  projectId: string
  projectName: string
  kind: InboxKind
  title: string
  /** `mission`: it has no title yet. */
  untitled?: true
  detail: string | null
  at: string
  version: string
  action: InboxAction
  /** What the action addresses: a Spec id, a chain id, an outbox id, a limit, a mission card. */
  subjectId: string
  /** The mission that defines or builds the Spec (or the chain), when known. */
  conversationId: string | null
  /** The Spec the item is about (`stopped`, `amendment`, `delivery`, `abandoned`; the Spec a `chain` waits on; the one that asks for an `engine`). */
  specId?: number | null
  /** `code`: why its agent could not work, when that is what stopped it. */
  stop?: { rule: string; reason: string; code?: string } | null
  amendment?: InboxAmendment | null
  delivery?: { waits: 'word' | 'findings'; findings?: string[] } | null
  /** `start`: why it could not start. */
  start?: { reason: string; code?: string; details?: string[] } | null
  /** `asks`: how many questions only the person can answer it waits for. None: it is ready for them to agree to. `lapsed`: they had said yes, and it did not go ahead. */
  intent?: { asks: number; lapsed?: { why: string; reason: string; code?: string; details?: string[] } } | null
  chain?: InboxChain | null
  /** `abandoned`: the computer that was building it. */
  computer?: string | null
  limit?: InboxLimit | null
  card?: InboxMissionCard | null
  engine?: InboxEngine | null
  /** `missing` and `left`: what waits in the schedule, in its codes. */
  schedule?: InboxSchedule
}

export interface InboxSnapshot {
  items: InboxItem[]
  projects: Array<{ projectId: string; projectName: string; count: number }>
  generatedAt: string
}

const KINDS: readonly string[] = ['abandoned', 'amendment', 'chain', 'delivery', 'engine', 'finished', 'intent', 'left', 'limit', 'missing', 'mission', 'start', 'stopped']
const ACTIONS: readonly string[] = ['open-chain', 'open-mission', 'open-schedule', 'open-spec', 'raise-limit', 'retry-engine']
const CARD_KINDS: readonly string[] = ['network-wait']

type Raw = Record<string, unknown>
const obj = (raw: unknown): Raw | null => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Raw : null)
const int = (value: unknown, min = 0): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= min ? value : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

function readStop(raw: unknown): InboxItem['stop'] {
  const s = obj(raw)
  const rule = text(s?.rule), reason = typeof s?.reason === 'string' ? s.reason : null
  return rule && reason !== null ? { rule, reason, ...(text(s?.code) ? { code: s!.code as string } : {}) } : null
}

function readStart(raw: unknown): NonNullable<InboxItem['start']> {
  const s = obj(raw), details = Array.isArray(s?.details) ? s.details.map(String) : []
  return { reason: text(s?.reason) ?? '', ...(text(s?.code) ? { code: s!.code as string } : {}), ...(details.length ? { details } : {}) }
}

function readIntent(raw: unknown): NonNullable<InboxItem['intent']> {
  const v = obj(raw), why = text(obj(v?.lapsed)?.why)
  return { asks: int(v?.asks) ?? 0, ...(why ? { lapsed: { why, ...readStart(v!.lapsed) } } : {}) }
}

function readAmendment(raw: unknown): InboxAmendment | null {
  const a = obj(raw)
  const id = text(a?.id), change = text(a?.change), criterionId = text(a?.criterionId)
  if (!a || !id || !change || !criterionId) return null
  return { id, change, criterionId, ...(text(a.text) ? { text: a.text as string } : {}), reason: typeof a.reason === 'string' ? a.reason : '' }
}

function readDelivery(raw: unknown): InboxItem['delivery'] {
  const d = obj(raw)
  if (!d || (d.waits !== 'word' && d.waits !== 'findings')) return null
  const findings = Array.isArray(d.findings) ? d.findings.filter((f): f is string => typeof f === 'string') : []
  return { waits: d.waits, ...(findings.length ? { findings } : {}) }
}

function readChain(raw: unknown): InboxChain | null {
  const c = obj(raw)
  const id = text(c?.id)
  if (!c || !id || (c.standing !== 'stopped' && c.standing !== 'held' && c.standing !== 'done')) return null
  const current = int(c.current, 1), unstarted = int(obj(c.heldStart)?.spec, 1)
  return {
    id, name: text(c.name) ?? id, standing: c.standing,
    ...(text(c.heldReason) ? { heldReason: c.heldReason as string } : {}),
    ...(unstarted !== null ? { heldStart: { spec: unstarted, ...readStart(c.heldStart) } } : {}),
    ...(current !== null ? { current } : {}),
    done: int(c.done) ?? 0, total: int(c.total) ?? 0,
  }
}

function readCard(raw: unknown): InboxMissionCard | null {
  const c = obj(raw)
  const id = text(c?.id)
  if (!c || !id || !CARD_KINDS.includes(String(c.kind))) return null
  return { id, kind: c.kind as InboxCardKind, ...(text(c.provider) ? { provider: c.provider as string } : {}) }
}

function readEngine(raw: unknown): InboxEngine | null {
  const e = obj(raw), of = text(e?.of), command = text(e?.command)
  return of && (e?.why === 'signin' || e?.why === 'engine') ? { of, why: e.why, ...(command ? { command } : {}) } : null
}

function readLimit(raw: unknown): InboxLimit | null {
  const c = obj(raw)
  if (!c) return null
  if ((c.scope !== 'project' && c.scope !== 'desktop') || (c.period !== 'day' && c.period !== 'week' && c.period !== 'month')) return null
  if (typeof c.limitUsd !== 'number' || typeof c.spentUsd !== 'number' || !Number.isFinite(c.limitUsd) || !Number.isFinite(c.spentUsd)) return null
  return { scope: c.scope, period: c.period, limitUsd: c.limitUsd, spentUsd: c.spentUsd, resetsAt: typeof c.resetsAt === 'string' ? c.resetsAt : '' }
}

const WAITS: readonly string[] = ['missing', 'over', 'spend', 'sameCause', 'atOnce']
function readSchedule(raw: unknown): InboxSchedule | null {
  const v = obj(raw), groupId = v && text(v.groupId), lack = v && obj(v.lack), reason = v && obj(v.reason)
  if (!v || !groupId || !WAITS.includes(String(v.why)) || !text(v.startsAt) || !text(v.endsAt) || (v.why === 'missing' && !text(lack?.code))) return null
  return {
    groupId, startsAt: String(v.startsAt), endsAt: String(v.endsAt), why: v.why as InboxSchedule['why'], count: int(v.count, 1) ?? 1, ...(int(v.halfway, 1) ? { halfway: int(v.halfway, 1)! } : {}),
    ...(lack && text(lack.code) ? { lack: lack as unknown as Lack } : {}), ...(reason && text(reason.code) ? { reason: reason as unknown as Reason } : {}), ...(typeof v.usd === 'number' ? { usd: v.usd } : {}),
  }
}

/** Defensive read of the wire body: anything malformed is dropped, never thrown. */
export function readInboxSnapshot(raw: unknown): InboxSnapshot {
  const body = obj(raw) ?? {}
  const items = (Array.isArray(body.items) ? body.items : []).flatMap((value): InboxItem[] => {
    const v = obj(value)
    if (!v) return []
    const id = text(v.id), projectId = text(v.projectId), title = text(v.title), at = text(v.at), subjectId = text(v.subjectId)
    if (!id || !projectId || !title || !at || !subjectId) return []
    if (!KINDS.includes(String(v.kind)) || !ACTIONS.includes(String(v.action))) return []
    const kind = v.kind as InboxKind
    const action = v.action as InboxAction
    const conversationId = text(v.conversationId)
    const specId = int(v.specId, 1) ?? (action === 'open-spec' && /^\d+$/.test(subjectId) ? Number(subjectId) : null)
    const chain = kind === 'chain' || kind === 'finished' ? readChain(v.chain) : null
    const card = kind === 'mission' ? readCard(v.card) : null
    const engine = kind === 'engine' ? readEngine(v.engine) : null
    const schedule = kind === 'missing' || kind === 'left' ? readSchedule(v.schedule) : null
    // Only actionable with what the action needs: a Spec to open, a chain (or a mission) to show, a mission card, a Spec whose engine is tried again.
    if (action === 'open-spec' && specId === null) return []
    if ((kind === 'chain' || kind === 'finished') && !chain) return []
    if (action === 'open-chain' && !conversationId && specId === null) return []
    if (kind === 'mission' && (!card || !conversationId)) return []
    if (kind === 'engine' && (!engine || specId === null)) return []
    if ((kind === 'missing' || kind === 'left') && !schedule) return []
    return [{
      id, projectId, title, at, subjectId, kind, action, conversationId, specId,
      projectName: text(v.projectName) ?? projectId,
      detail: text(v.detail),
      version: text(v.version) ?? '',
      stop: kind === 'stopped' ? readStop(v.stop) : null,
      amendment: kind === 'amendment' ? readAmendment(v.amendment) : null,
      delivery: kind === 'delivery' ? readDelivery(v.delivery) : null,
      limit: kind === 'limit' ? readLimit(v.limit) : null,
      ...(v.untitled === true ? { untitled: true } : {}),
      ...(chain ? { chain } : {}),
      ...(kind === 'intent' ? { intent: readIntent(v.intent) } : {}),
      ...(kind === 'start' ? { start: readStart(v.start) } : {}),
      ...(kind === 'abandoned' ? { computer: text(v.computer) } : {}),
      ...(card ? { card } : {}),
      ...(engine ? { engine } : {}),
      ...(schedule ? { schedule } : {}),
    }]
  })
  const projects = (Array.isArray(body.projects) ? body.projects : []).flatMap((value) => {
    const v = obj(value)
    return v && typeof v.projectId === 'string' ? [{ projectId: v.projectId, projectName: typeof v.projectName === 'string' ? v.projectName : v.projectId, count: typeof v.count === 'number' ? v.count : 0 }] : []
  })
  return { items, projects, generatedAt: typeof body.generatedAt === 'string' ? body.generatedAt : new Date(0).toISOString() }
}

// ── Snooze / Done (per viewer) ──────────────────────────────────────────────

/**
 * `until`: snoozed until this epoch ms. `done`: dismissed. Both remember the
 * item's `version`: when the underlying state changes the item is new again.
 */
interface Dismissal {
  version: string
  until: number | null
  /** When the person dismissed it (epoch ms), for pruning. */
  at: number
}
export type Dismissals = Record<string, Dismissal>

export const DISMISSALS_KEY = 'specrails-desktop:inbox:dismissals'
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000
const SNOOZE_HOUR_MS = 60 * 60 * 1000
export type SnoozeChoice = 'hour' | 'tomorrow'

export function readDismissals(now: number = Date.now()): Dismissals {
  try {
    const raw = localStorage.getItem(DISMISSALS_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Dismissals = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<Dismissal> | null
      if (!v || typeof v.version !== 'string' || typeof v.at !== 'number') continue
      if (now - v.at > PRUNE_AFTER_MS) continue
      out[id] = { version: v.version, at: v.at, until: typeof v.until === 'number' ? v.until : null }
    }
    return out
  } catch {
    return {}
  }
}

export function writeDismissals(dismissals: Dismissals): void {
  try {
    localStorage.setItem(DISMISSALS_KEY, JSON.stringify(dismissals))
  } catch {
    // storage unavailable (private window, blocked): the choice lasts for this session only
  }
}

/** 08:00 local time on the next calendar day. */
export function tomorrowMorning(now: number): number {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(8, 0, 0, 0)
  return d.getTime()
}

export function snoozeDismissal(item: InboxItem, choice: SnoozeChoice, now: number): Dismissal {
  return { version: item.version, at: now, until: choice === 'hour' ? now + SNOOZE_HOUR_MS : tomorrowMorning(now) }
}

export function doneDismissal(item: InboxItem, now: number): Dismissal {
  return { version: item.version, at: now, until: null }
}

/** Hidden while the dismissal still applies: same state, and (for a snooze) before it expires. */
export function isDismissed(item: InboxItem, dismissals: Dismissals, now: number): boolean {
  const d = dismissals[item.id]
  if (!d || d.version !== item.version) return false
  return d.until === null || d.until > now
}

/** The next moment a snooze lapses (epoch ms), so the list can come back on time. */
export function nextSnoozeExpiry(dismissals: Dismissals, now: number): number | null {
  let next: number | null = null
  for (const d of Object.values(dismissals)) if (d.until !== null && d.until > now && (next === null || d.until < next)) next = d.until
  return next
}

export interface InboxGroup {
  projectId: string
  projectName: string
  items: InboxItem[]
}

/** Group by project, keeping the (newest first) order of both groups and items. */
export function groupByProject(items: readonly InboxItem[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>()
  for (const item of items) {
    const group = groups.get(item.projectId)
    if (group) group.items.push(item)
    else groups.set(item.projectId, { projectId: item.projectId, projectName: item.projectName, items: [item] })
  }
  return [...groups.values()]
}

// ── Where an item leads ──────────────────────────────────────────────────────

/** i18n key (inbox namespace) of the primary action's label. */
export function primaryLabelKey(item: Pick<InboxItem, 'kind' | 'action'>): string {
  if (item.action === 'raise-limit') return 'actions.raiseCap'
  if (item.action === 'retry-engine') return 'actions.retry'
  if (item.action === 'open-schedule') return 'schedule:inbox.openList'
  if (item.action === 'open-mission') return 'actions.openMission'
  if (item.kind === 'intent') return item.action === 'open-chain' ? 'actions.openPlan' : 'actions.openIntent'
  if (item.action === 'open-chain') return item.kind === 'start' || item.kind === 'finished' ? 'actions.openPlan' : 'actions.openChain'
  return 'actions.openSpec'
}

/** The Spec an item opens: its own, or the one its chain waits on. */
export function inboxSpecId(item: Pick<InboxItem, 'specId' | 'chain'>): number | null {
  return item.specId ?? item.chain?.current ?? null
}

interface InboxTarget {
  pathname: string
  search: string
  /** The place param this entry opens (for the router's place-push marker). */
  place: typeof SPEC_PARAM
}

/**
 * The place a Spec item lands on, per UI mode (see `places.ts`): the Spec panel (`?spec=`). Mission mode keeps
 * the mission that defines or builds the Spec under it; Board mode opens it over the board. Null when the item
 * opens no Spec (a chain or a card shown in its mission, a limit).
 */
export function inboxTarget(item: Pick<InboxItem, 'action' | 'specId' | 'chain' | 'conversationId'>, mode: 'kanban' | 'agent'): InboxTarget | null {
  const opensSpec = item.action === 'open-spec' || (item.action === 'open-chain' && !item.conversationId)
  const specId = opensSpec ? inboxSpecId(item) : null
  if (specId === null) return null
  const params = new URLSearchParams()
  if (mode === 'agent' && item.conversationId) params.set(MISSION_PARAM, item.conversationId)
  params.set(SPEC_PARAM, String(specId))
  return { pathname: '/', search: `?${params.toString()}`, place: SPEC_PARAM }
}

// ── Item versions: what the person has seen, what was announced ─────────────

/**
 * One state of one item: a new `version` is new news (it re-arms Done, unseen and announcements alike). What an engine
 * needs is the same news when the Spec that asked for it is over and one of another project asks instead.
 */
export function inboxItemKey(item: Pick<InboxItem, 'id' | 'version' | 'engine'>): string {
  return `${item.engine ? `engine:${item.engine.of}` : item.id}\u0000${item.version}`
}

/** A version the person has seen (displayed in the open inbox, or opened). */
interface SeenMark {
  version: string
  /** When it was seen (epoch ms), for pruning. */
  at: number
}
export type SeenMarks = Record<string, SeenMark>

export const SEEN_KEY = 'specrails-desktop:inbox:seen'

function readMarks<T>(key: string, now: number, read: (value: Record<string, unknown>) => T | null, at: (value: T) => number): Record<string, T> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, T> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const mark = read(value as Record<string, unknown>)
      if (mark === null || now - at(mark) > PRUNE_AFTER_MS) continue
      out[id] = mark
    }
    return out
  } catch {
    return {}
  }
}

function writeMarks(key: string, marks: Record<string, unknown>): void {
  try {
    localStorage.setItem(key, JSON.stringify(marks))
  } catch {
    // storage unavailable: the marks last for this session only
  }
}

export function readSeenMarks(now: number = Date.now()): SeenMarks {
  return readMarks<SeenMark>(SEEN_KEY, now, (v) => (typeof v.version === 'string' && typeof v.at === 'number' ? { version: v.version, at: v.at } : null), (m) => m.at)
}

export function writeSeenMarks(marks: SeenMarks): void {
  writeMarks(SEEN_KEY, marks)
}

export function isUnseen(item: InboxItem, marks: SeenMarks): boolean {
  return marks[item.id]?.version !== item.version
}

/** A mark older than this is renewed when its item is still there, so pruning only forgets items that left. */
const RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** The marks with these items' current versions seen; the same object when nothing changes. */
export function markSeen(marks: SeenMarks, items: readonly InboxItem[], now: number): SeenMarks {
  const changed = items.filter((item) => isUnseen(item, marks) || now - marks[item.id].at > RENEW_AFTER_MS)
  if (changed.length === 0) return marks
  const next = { ...marks }
  for (const item of changed) next[item.id] = { version: item.version, at: now }
  return next
}

/** "Mark as unread": forget that this version was seen. */
export function markUnseen(marks: SeenMarks, item: InboxItem): SeenMarks {
  if (!(item.id in marks)) return marks
  const next = { ...marks }
  delete next[item.id]
  return next
}

/** Unseen items outside muted projects: the Dock badge number. */
export function unseenCount(items: readonly InboxItem[], marks: SeenMarks, mutedProjects: readonly string[] = []): number {
  let count = 0
  for (const item of items) if (isUnseen(item, marks) && !mutedProjects.includes(item.projectId)) count += 1
  return count
}

/**
 * The item versions already announced (or present when the app started),
 * per viewer: key {@link inboxItemKey} → epoch ms. Pruned after 30 days.
 */
type AnnouncedLedger = Record<string, number>

export const ANNOUNCED_KEY = 'specrails-desktop:inbox:announced'

export function readAnnounced(now: number = Date.now()): AnnouncedLedger {
  return readMarks<number>(ANNOUNCED_KEY, now, (v) => (typeof v.at === 'number' ? v.at : null), (at) => at)
}

export function writeAnnounced(ledger: AnnouncedLedger): void {
  writeMarks(ANNOUNCED_KEY, Object.fromEntries(Object.entries(ledger).map(([key, at]) => [key, { at }])))
}

/** The same of a list with fewer Specs: the person put some of them right, and that is no news. */
const isLessOfTheSame = ({ id, kind, schedule }: InboxItem, ledger: AnnouncedLedger): boolean => {
  if (!schedule) return false
  const before = `${id}\u0000${kind}:${schedule.why}:`
  return Object.keys(ledger).some(key => key.startsWith(before) && Number.parseInt(key.slice(before.length), 10) > schedule.count)
}

/**
 * Which items to announce now. `seed`: the first snapshot since the app
 * started — everything already there is recorded silently, so a restart never
 * announces old news. Afterwards, a key never recorded is announced once;
 * `snapshot` (every item, snoozed or done included) is recorded, `visible`
 * (without the snoozed / done ones) is what may be announced.
 */
export function planAnnouncements(
  ledger: AnnouncedLedger,
  snapshot: readonly InboxItem[],
  visible: readonly InboxItem[],
  seed: boolean,
  now: number,
): { announce: InboxItem[]; ledger: AnnouncedLedger } {
  let next = ledger
  const announce: InboxItem[] = []
  const visibleKeys = new Set(visible.map(inboxItemKey))
  for (const item of snapshot) {
    const key = inboxItemKey(item)
    if (key in next) {
      if (now - next[key] > RENEW_AFTER_MS) {
        if (next === ledger) next = { ...ledger }
        next[key] = now
      }
      continue
    }
    if (next === ledger) next = { ...ledger }
    next[key] = now
    if (!seed && visibleKeys.has(key) && !isLessOfTheSame(item, next)) announce.push(item)
  }
  return { announce, ledger: next }
}

/** The notification category of an item (Settings ▸ Notifications). */
export function attentionCategoryOf(item: Pick<InboxItem, 'kind' | 'intent'>): 'question' | 'review' | 'failed' | 'budget' | 'done' | 'schedule' {
  // An amendment and a mission card wait on the person's answer, like a question; a delivery waits for their word.
  if (item.kind === 'amendment' || item.kind === 'mission') return 'question'
  if (item.kind === 'intent') return item.intent?.asks ? 'question' : 'review'
  if (item.kind === 'delivery') return 'review'
  if (item.kind === 'limit') return 'budget'
  if (item.kind === 'finished') return 'done'
  if (item.kind === 'missing' || item.kind === 'left') return 'schedule'
  return 'failed'
}
