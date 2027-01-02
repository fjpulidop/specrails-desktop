/**
 * Event journal: pure vocabulary. The journal records the STATE TRANSITIONS the
 * app already broadcasts (spec status, repository clones, mission turns) as
 * small rows, so an agent can wait for "what changed" or "what needs me"
 * instead of polling. Stream frames (logs, deltas, tool output) never become
 * rows. Rows written by older builds (runs, deliveries, chains, Intent
 * sessions, spend caps, installs) stay readable through the same vocabulary.
 *
 * `classifyMessage` maps one broadcast message to zero or more drafts. It knows
 * the domain words; mapping them to the MCP status vocabulary is the reader's job.
 */

/** Entity kinds a row may name. Matches the MCP ref kinds of the same name. */
export const JOURNAL_REF_KINDS = ['run', 'delivery', 'chain', 'intent', 'spec', 'mission', 'project', 'blueprint', 'milestone', 'clone', 'step', 'order', 'schedule'] as const
export type JournalRefKind = (typeof JOURNAL_REF_KINDS)[number]

/** Why the person is the next actor. Null on a row = nobody needs to act. */
const ATTENTION_KINDS = ['question', 'approval', 'review', 'failed', 'blocked', 'budget'] as const
export type Attention = (typeof ATTENTION_KINDS)[number]

/** A run question in the compact shape a wake-up carries (enough to answer without another read). */
interface JournalQuestion {
  interruptId: string
  kind: 'question' | 'approval'
  text: string
  options: Array<{ id: string; label: string }>
  recommended?: string
  canReject?: boolean
}

/** Small structured extras. Everything here is bounded by `boundData`. */
export interface JournalData {
  question?: JournalQuestion
  railIndex?: number
  prUrl?: string
  prNumber?: number
  ticketIds?: number[]
  resumeAt?: string
  waitingFor?: string
  scope?: 'project' | 'desktop'
  spentUsd?: number
  budgetUsd?: number
  /** Content fingerprint of a spec (title, body, priority, labels): a content edit changes it. */
  version?: string
  /** A repository clone: destination folder, Git phase and percent, the registered project, a failure code. */
  path?: string
  phase?: string
  percent?: number
  projectId?: string
  slug?: string
  code?: string
  /** Whose turn it was, when it did not end by itself (`code`: why). */
  provider?: string
  /** What refused a building or a yes, for whoever words it: `detail` is that reason as it came. `unstarted`: the Spec of a plan that could not start. */
  refused?: { code: string; details?: string[] }
  unstarted?: number
}

/** What `classifyMessage` produces; the journal assigns `seq` and `at`. */
export interface JournalDraft {
  projectId: string | null
  refKind: JournalRefKind
  refId: string
  /** `<refKind>.<what>`, e.g. `run.status`, `run.hold`, `delivery.decision`. */
  kind: string
  /** The domain word (job status, PR decision, chain status, …). */
  status: string
  /** Run hold kind (`question`, `approval`, `provider_limit`, `budget`, `queued`, `stuck`, `paused`), when held. */
  hold: string | null
  attention: Attention | null
  /** Terminal for the entity (finished, failed, cancelled, decided): a `settled` wait wakes on it. */
  settled: boolean
  /** Short, untrusted (spec title, branch). */
  title: string | null
  /** One short line, untrusted (failure code, hold reason, question text). */
  detail: string | null
  data: JournalData | null
  /** The broadcast type it came from. */
  source: string
}

export interface JournalEvent extends JournalDraft {
  seq: number
  /** When the journal recorded it (ISO); rows are in time order. */
  at: string
  /** The previous status of the same ref, when the journal knew it. */
  prevStatus: string | null
}

// ── Retention ────────────────────────────────────────────────────────────────

export const JOURNAL_RETENTION = {
  /** Rows older than this are deleted. */
  maxAgeMs: 7 * 24 * 60 * 60 * 1000,
  /** Hard row cap across the app (oldest go first). */
  maxRows: 200_000,
  /** Intermediate rows (not the latest of their ref, no attention) older than this are compacted away. */
  compactAfterMs: 24 * 60 * 60 * 1000,
  /** Compaction runs after this many appends, and on a timer. */
  compactEveryAppends: 2_000,
  compactIntervalMs: 15 * 60 * 1000,
} as const

export interface RetentionPolicy {
  maxAgeMs: number
  maxRows: number
  compactAfterMs: number
}

// ── Bounds ───────────────────────────────────────────────────────────────────

const TEXT_MAX = 240

function clip(value: unknown, max = TEXT_MAX): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

const str = (value: unknown): string | null => typeof value === 'string' && value ? value : null
const num = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined
const obj = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

function boundData(data: JournalData): JournalData | null {
  const out: JournalData = {}
  for (const [key, value] of Object.entries(data)) if (value !== undefined && value !== null) (out as Record<string, unknown>)[key] = value
  return Object.keys(out).length ? out : null
}

// ── Classification ───────────────────────────────────────────────────────────

const SETTLED_SPEC = new Set(['done', 'cancelled', 'on_review'])

interface Base { projectId: string | null; source: string }

function draft(base: Base, fields: Partial<JournalDraft> & Pick<JournalDraft, 'refKind' | 'refId' | 'kind' | 'status'>): JournalDraft {
  return {
    projectId: base.projectId, source: base.source,
    hold: null, attention: null, settled: false, title: null, detail: null, data: null,
    ...fields,
  }
}

/**
 * Drafts for one broadcast message. Pure and total: an unknown or malformed
 * message yields `[]`, never throws.
 */
export function classifyMessage(message: unknown): JournalDraft[] {
  const msg = obj(message)
  if (!msg || typeof msg.type !== 'string') return []
  const type = msg.type
  const base: Base = { projectId: str(msg.projectId), source: type }
  try {
    return classify(type, msg, base)
  } catch {
    return []
  }
}

/** Why a turn of a mission did not end by itself, by its code and its provider. */
const whyOf = ({ code, provider }: Record<string, unknown>): JournalData | null => boundData({ code: clip(code, 40) ?? undefined, provider: clip(provider, 40) ?? undefined })

function classify(type: string, msg: Record<string, unknown>, base: Base): JournalDraft[] {
  switch (type) {
    case 'ticket_created':
    case 'ticket_updated': {
      const ticket = obj(msg.ticket)
      if (!ticket || ticket.id === undefined || ticket.id === null) return []
      const status = str(ticket.status) ?? 'unknown'
      return [draft(base, {
        refKind: 'spec', refId: String(ticket.id), kind: 'spec.status', status,
        settled: SETTLED_SPEC.has(status), title: clip(ticket.title, 120),
        data: { version: specVersion(ticket) },
      })]
    }
    case 'ticket_deleted': {
      const id = msg.ticketId
      return typeof id === 'number' ? [draft(base, { refKind: 'spec', refId: String(id), kind: 'spec.status', status: 'deleted', settled: true })] : []
    }
    // ── Repository clones (app-global; `clone:<cloneId>`) ──
    case 'repository.clone_started':
    case 'repository.clone_progress':
    case 'repository.clone_done':
    case 'repository.clone_failed': {
      const id = str(msg.cloneId)
      if (!id) return []
      const data = boundData({ path: clip(msg.path, 400) ?? undefined, phase: clip(msg.phase, 20) ?? undefined, percent: num(msg.percent), projectId: str(msg.newProjectId) ?? undefined, slug: str(msg.slug) ?? undefined, code: clip(msg.code, 40) ?? undefined })
      const clone = { projectId: null, source: type }
      if (type === 'repository.clone_done') return [draft(clone, { refKind: 'clone', refId: id, kind: 'clone.status', status: 'completed', settled: true, data })]
      if (type === 'repository.clone_failed') return [draft(clone, { refKind: 'clone', refId: id, kind: 'clone.status', status: 'failed', settled: true, attention: 'failed', detail: clip(msg.error), data })]
      const percent = num(msg.percent)
      const phase = str(msg.phase)
      return [draft(clone, { refKind: 'clone', refId: id, kind: 'clone.status', status: 'running', detail: phase ? clip(percent !== undefined ? `${phase} ${Math.round(percent)}%` : phase, 40) : null, data })]
    }

    // ── Missions (app-global) ──
    // A turn starts (a direct message, or a queued one leaving the queue): the mission is working, so
    // a wait for "settled" never mistakes the previous turn's end for this one's.
    case 'agent_input_started':
    case 'agent_dequeued': {
      const id = str(msg.conversationId)
      return id ? [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: 'running', settled: false })] : []
    }
    case 'agent_done': {
      const id = str(msg.conversationId)
      return id ? [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: 'completed', settled: true })] : []
    }
    case 'agent_turn_done': {
      // Core-session turns (background / steered) close with their own status.
      const id = str(msg.conversationId)
      if (!id) return []
      const status = str(msg.status) ?? 'completed'
      const failed = status === 'failed'
      return [draft({ ...base, projectId: null }, {
        refKind: 'mission', refId: id, kind: 'mission.turn', status: failed ? 'failed' : status === 'completed' ? 'completed' : 'cancelled', settled: true,
        ...(failed ? { attention: 'failed' as const } : {}),
      })]
    }
    case 'agent_system_row': {
      // How a turn that did not end by itself ended. When it had said nothing, nothing else says that it is over.
      const id = str(msg.conversationId)
      if (!id || msg.kind !== 'turn-end') return []
      const failed = msg.status === 'failed'
      return [draft({ ...base, projectId: null }, {
        refKind: 'mission', refId: id, kind: 'mission.turn', status: failed ? 'failed' : 'cancelled', settled: true, detail: clip(msg.detail),
        ...(failed ? { attention: 'failed' as const } : {}), data: whyOf(msg),
      })]
    }
    case 'agent_error': {
      const id = str(msg.conversationId)
      if (!id) return []
      // The turn of a rail that waits: nobody asked for it, and it runs again by itself.
      if (typeof msg.waits === 'string') return [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: 'waiting', hold: msg.waits, settled: true })]
      // Its row in the conversation has told it already.
      return msg.stored ? [] : [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: 'failed', settled: true, attention: 'failed', detail: clip(msg.error), data: whyOf(msg) })]
    }
    case 'agent_network_wait': {
      // A mission waiting for its provider's network: it continues by itself, or (manual, paused) the person decides.
      const id = str(msg.conversationId)
      const wait = msg.wait && typeof msg.wait === 'object' ? msg.wait as Record<string, unknown> : null
      if (!id) return []
      if (!wait) return [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: 'idle', settled: true })]
      const asksPerson = wait.mode === 'manual' || wait.paused === true
      return [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: asksPerson ? 'paused' : 'waiting', hold: 'network', attention: asksPerson ? 'blocked' : null, settled: true, detail: clip(str(wait.reason)) })]
    }
    case 'agent_limit_continue': {
      const id = str(msg.conversationId)
      return id ? [draft({ ...base, projectId: null }, { refKind: 'mission', refId: id, kind: 'mission.turn', status: 'paused', hold: 'provider_limit', attention: 'blocked', settled: true, data: boundData({ resumeAt: str(msg.at) ?? undefined }) })] : []
    }
    default:
      return []
  }
}

/** The signature a row is deduplicated by: the same signature twice in a row for one ref is one transition. */
export function signatureOf(d: Pick<JournalDraft, 'kind' | 'status' | 'hold' | 'attention' | 'detail'> & { data?: JournalData | null }): string {
  return [d.status, d.hold ?? '', d.attention ?? '', d.detail ?? '', d.data?.question?.interruptId ?? '', d.data?.version ?? ''].join('|')
}

/** FNV-1a over the fields a person edits: same content, same version (pure). */
function specVersion(ticket: Record<string, unknown>): string {
  const text = JSON.stringify([ticket.title ?? null, ticket.description ?? null, ticket.priority ?? null, ticket.labels ?? null, ticket.acceptance_criteria ?? ticket.acceptanceCriteria ?? null])
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** What a row is about. A Spec and a chain are numbered in their project: `projectId` says which one it is. */
export interface JournalRef { kind: string; id: string; projectId?: string | null }
/** The kinds whose ids are only of their project: every project has a Spec 1. */
export const NUMBERED_BY_PROJECT = ['spec', 'chain'] as const satisfies readonly JournalRefKind[]
const projectOf = ({ kind, projectId }: JournalRef): string | null => (NUMBERED_BY_PROJECT as readonly string[]).includes(kind) && projectId ? projectId : null
export const refKey = (ref: JournalRef): string => { const project = projectOf(ref); return `${ref.kind}:${project ? `${project}/` : ''}${ref.id}` }
/** Whether a row is about `ref`. One that says no project is of any. */
export const isAbout = (ref: JournalRef, event: Pick<JournalEvent, 'refKind' | 'refId' | 'projectId'>): boolean =>
  ref.kind === event.refKind && ref.id === event.refId && (projectOf(ref) ?? event.projectId) === event.projectId
export const journalRefOf = (event: Pick<JournalDraft, 'refKind' | 'refId' | 'projectId'>): JournalRef => ({ kind: event.refKind, id: event.refId, projectId: event.projectId })
