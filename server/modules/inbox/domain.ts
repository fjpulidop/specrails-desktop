/**
 * "Needs you" inbox: pure vocabulary. The inbox is a read-model projected from
 * state other capabilities already own (the Specs and their chains, the
 * outbox, the spend limits, missions); it has no store of its own. Dismissal
 * (Snooze / Done) is kept apart, per viewer.
 */

/**
 * What waits for the person:
 * - `stopped`: a Spec stopped (a rule stopped it on a rail, or its delivery was taken back);
 * - `amendment`: the agent asked to change a criterion and waits for the answer;
 * - `intent`: an Intent, or a plan of several, waits for the person's yes, or for an answer only they can give;
 * - `start`: a Spec, or a plan, they agreed to have built and whose building could not start: it is saved, and nobody builds it;
 * - `delivery`: everything passes and publishing waits for the person's word, or review findings still block and only the person can let it out;
 * - `chain`: a chain that Specrails held, or that waits because one of its Specs stopped;
 * - `finished`: a plan whose Specs are all built, with something it delivered still to be merged;
 * - `abandoned`: a Spec or a chain that was being built on a computer that is not in the person's account any more: nobody goes on with it until it is continued here;
 * - `limit`: a spend limit of the project or the app is reached;
 * - `mission`: a mission that stopped waiting for its provider's network;
 * - `engine`: Specs on rails wait for an engine (or for git, to deliver) that asks to sign in, or that does not work and does not come back by itself;
 * - `missing`: something that has an hour lacks what only the person can put right, and there is still time;
 * - `left`: what did not start by its hour limit or was left halfway, or a list that stopped and waits for their word.
 */
const INBOX_KINDS = ['stopped', 'amendment', 'intent', 'start', 'delivery', 'chain', 'finished', 'abandoned', 'limit', 'mission', 'engine', 'missing', 'left'] as const
export type InboxKind = (typeof INBOX_KINDS)[number]

/** Where the item's primary action leads (each surface maps it to its own screen or call). */
export const INBOX_ACTIONS = ['open-spec', 'open-chain', 'raise-limit', 'open-mission', 'retry-engine', 'open-schedule'] as const
export type InboxAction = (typeof INBOX_ACTIONS)[number]

export interface InboxItem {
  /** Stable identity of the thing that needs the person: `<projectId>:<kind>:<sourceId>`. */
  id: string
  projectId: string
  projectName: string
  kind: InboxKind
  title: string
  /** `mission`: it has no title yet. `title` says so in English, for whoever has no words of its own. */
  untitled?: true
  /** One short plain-language line (the reason it stopped, what is asked), never a log tail. */
  detail: string | null
  /** When the item started waiting (ISO). */
  at: string
  /**
   * Changes whenever the underlying state changes in a way that deserves a
   * fresh look. "Done" hides an item only while its version is unchanged.
   */
  version: string
  action: InboxAction
  /** What the action addresses: a Spec id, a chain id, an outbox id, a limit, a mission card. */
  subjectId: string
  /** The mission that defines or builds the Spec, when known (deep link target). */
  conversationId: string | null
  /** The Spec the item is about (`stopped`, `amendment`, `intent`, `start`, `delivery`, `abandoned`; the Spec that stopped a `chain`; the step of a plan that asks, or its first one). */
  specId?: number
  /** `stopped`: the rule that stopped it (`person` when someone did) and why. */
  stop?: { rule: string; reason: string; code?: string }
  /** `amendment`: what the agent asks to change. */
  amendment?: InboxAmendment
  /** `intent`: what holds it back. */
  intent?: InboxIntent
  /** `start`: how it was to be built, and why it could not start. `code`: for whoever tells it in the person's language. */
  start?: { mode: 'live' | 'alone'; reason: string; code?: string; details?: string[] }
  /** `delivery`: what publishing waits for. */
  delivery?: { waits: 'word' | 'findings'; findings?: string[] }
  /** `chain`: the chain that waits. `finished`: the plan that ended. */
  chain?: InboxChain
  /** `abandoned`: the name of the computer that was building it. */
  computer?: string
  /** `limit`: which limit and where it stands. */
  limit?: InboxLimit
  /** `engine`: what is asked of the person, and of which provider (or `git`). The item is of one of the Specs that wait for it. */
  engine?: { of: string; why: 'signin' | 'engine'; /** What to type in a terminal to sign in, when there is one. */ command?: string }
  /** `missing` and `left`: of which list, why, and how many. */
  schedule?: InboxSchedule
  /** `mission`: the mission card that waits for the person's decision. */
  card?: InboxMissionCard
}

/** What waits in the schedule, in codes: whoever shows it has the words. */
export interface InboxSchedule {
  groupId: string
  startsAt: string
  endsAt: string
  /** `over`: its hour limit came. The last three stopped the whole list: what all of it may spend, and two in a row that stopped for the same or as they began. */
  why: 'missing' | 'over' | 'spend' | 'sameCause' | 'atOnce'
  count: number
  /** Of them, the ones that had begun. */
  halfway?: number
  /** `missing`: what is missing. */
  lack?: { code: string; detail?: string; command?: string }
  /** `over`: why the first one did not start. */
  reason?: { code: string; detail?: string }
  usd?: number
}

/** A change to a criterion that the agent asked for and that waits for the person's answer. */
export interface InboxAmendment {
  id: string
  change: string
  criterionId: string
  /** The criterion as it would read (absent when it is retired). */
  text?: string
  reason: string
}

/** An Intent, or a plan of them, that waits for the person. */
export interface InboxIntent {
  /** How its card stands (`IntentView`): never what is still being written or read. */
  stage: 'ready' | 'asks' | 'unread' | 'failed'
  /** How many questions only the person can answer. None: their yes is all that is missing. */
  asks: number
  /** The first of them, in the Spec of the item: its place among the questions of that Intent, what it asks and the options it gives. */
  first?: { question: number; asked: string; options?: string[] }
  /** Of a plan that asks something: how the Spec it starts with stands. When that one asks nothing, building it with them can begin. */
  starts?: string
  /** They had said yes, it waited to be read, and it holds no more: what they asked for (`then`), and why (`LapsedYes`). `code`: for whoever tells the reason in the person's language. */
  lapsed?: { then: 'live' | 'alone' | 'save'; why: string; at: string; reason?: string; code?: string; details?: string[] }
  /** What comes after one of them can be defined too (`RestOfPlan`): `spec`, the one it comes after. `failed`: it was asked for and not written. */
  rest?: { spec: number; state: 'offered' | 'failed' }
}

/** A chain of Specs that waits for the person, or that ended. */
export interface InboxChain {
  id: string
  name: string
  /** `stopped`: one of its Specs stopped and the ones behind it wait; `held`: Specrails held it and says why; `done`: all of them are built. */
  standing: 'stopped' | 'held' | 'done'
  heldReason?: string
  /** Held because one of its Specs could not be started: which one, and what refused it. */
  heldStart?: { spec: number; reason: string; code?: string; details?: string[] }
  /** The Spec the chain waits on. */
  current?: number
  done: number
  total: number
}

export const INBOX_CARD_KINDS = ['network-wait'] as const
type InboxCardKind = (typeof INBOX_CARD_KINDS)[number]

/**
 * A mission card that waits for the person (`open-mission`): a mission whose provider could not be reached
 * and that stopped waiting for the network (the window ran out or its one retry was spent; mission-network-wait.ts).
 */
export interface InboxMissionCard {
  /** `<key>:<kind>:<index>`, the id `specrails_missions(card_decide)` takes. */
  id: string
  kind: InboxCardKind
  /** The provider that could not be reached. */
  provider?: string
}

/** A spend limit that is reached right now. */
export interface InboxLimit {
  scope: 'project' | 'desktop'
  period: 'day' | 'week' | 'month'
  limitUsd: number
  spentUsd: number
  resetsAt: string
  /** What waits behind it: Specs on rails that get nothing new until it resets, and the chains waiting on them. */
  waiting?: LimitWaiting
}

export interface LimitWaiting { rails: number; chains: number }

export interface ProjectInbox {
  projectId: string
  projectName: string
  count: number
}

export interface InboxSnapshot {
  items: InboxItem[]
  projects: ProjectInbox[]
  generatedAt: string
}

export const MAX_ITEMS_PER_PROJECT = 50

export function inboxItemId(projectId: string, kind: InboxKind, sourceId: string): string {
  return `${projectId}:${kind}:${sourceId}`
}

/** Newest first; ties broken by id so the order is deterministic. */
export function compareInboxItems(a: InboxItem, b: InboxItem): number {
  const delta = Date.parse(b.at) - Date.parse(a.at)
  if (Number.isFinite(delta) && delta !== 0) return delta
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Bound a free-text fragment to a single short line. */
export function oneLine(value: string | null | undefined, max = 140): string | null {
  if (!value) return null
  const flat = value.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** SQLite `datetime('now')` is UTC without a zone: make it ISO so clients parse it right. */
export function toIso(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  return Number.isNaN(Date.parse(normalized)) ? fallback : new Date(normalized).toISOString()
}
