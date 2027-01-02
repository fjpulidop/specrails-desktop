/**
 * The two rows that the server writes of a turn beside what the agent says: what a group of its calls did (`turn-work`)
 * and how a turn that did not end by itself ended (`turn-end`). Their shape and their words. Pure.
 */
import { formatElapsed } from '../../../lib/format-duration'
import { providerLabel } from '../../providers/lib/provider-capabilities'
import type { AgentMessage } from './agent-api'

export type WorkKind = 'read' | 'search' | 'edit' | 'run' | 'web' | 'agent' | 'app' | 'tool'

export interface TurnWork {
  kind: 'turn-work'
  turnId: string
  startedAt: string
  /** Null while more calls may come. */
  endedAt: string | null
  calls: number
  running: number
  failed: number
  /** Commands that ended with an error. They are part of the work, not a failure of it. */
  erred?: number
  asked: number
  /** What is over, by kind, in the order it was first done. `n`: files for `read` and `edit`, calls for the rest. */
  did: Array<{ do: WorkKind; n: number; added?: number; removed?: number }>
  /** How many of its calls launched sub-agents. */
  agents?: { calls: number; running: number; failed: number }
  /** Its calls can be read again here, from the journal of its session. */
  canOpen?: boolean
}

export interface TurnEnd {
  kind: 'turn-end'
  turnId: string
  status: 'stopped' | 'interrupted' | 'failed'
  code: string
  provider?: string
  /** What the provider said last, without secrets or the path of the home. */
  detail?: string
  startedAt?: string
  endedAt?: string
}

/** A row is read once: it does not change, another one takes its place. */
const read = new WeakMap<AgentMessage, TurnWork | TurnEnd | null>()

export function turnRowOf(message: AgentMessage): TurnWork | TurnEnd | null {
  if (message.role !== 'system') return null
  const known = read.get(message)
  if (known !== undefined) return known
  let row: TurnWork | TurnEnd | null = null
  if (message.content.includes('"turn-')) {
    try {
      const parsed = JSON.parse(message.content) as Partial<TurnWork> | Partial<TurnEnd>
      if (parsed.kind === 'turn-end' || (parsed.kind === 'turn-work' && Array.isArray((parsed as Partial<TurnWork>).did))) row = parsed as TurnWork | TurnEnd
    } catch { /* another row that names it */ }
  }
  read.set(message, row)
  return row
}

export type Translate = (key: string, options?: Record<string, unknown>) => string

const DID: Record<WorkKind, string> = { read: 'read', search: 'search', edit: 'files', run: 'run', web: 'web', agent: 'agent', app: 'app', tool: 'tools' }

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The same work without the calls that launched sub-agents. */
export function withoutAgents(work: TurnWork): TurnWork {
  const { agents } = work
  if (!agents) return work
  return { ...work, calls: work.calls - agents.calls, running: work.running - agents.running, failed: work.failed - agents.failed, did: work.did.filter(({ do: kind }) => kind !== 'agent') }
}

/** From one second on. */
export function elapsedWords(startedAt: string | undefined, endedAt: string | null | undefined): string | null {
  const ms = startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : 0
  return ms >= 1_000 ? formatElapsed(ms) : null
}

export interface WorkWords {
  did: Array<{ text: string; added?: number; removed?: number }>
  asked: string | null
  failed: string | null
  erred: string | null
  time: string | null
}

/**
 * `Read 4 files`, `ran 3 commands`, `edited 2 files` +12 −3; `1 failed`; `34s`. The first of all begins in capital.
 * `isRunning`: some of its calls are not over. The ones that a turn left without an end are told as calls, when there is
 * nothing else to tell.
 */
export function workWords(work: TurnWork, t: Translate, isRunning = false): WorkWords {
  const isUntold = !isRunning && !work.did.length
  const did = (isUntold ? [{ do: 'tool' as const, n: work.calls }] : work.did).map(({ do: kind, n, ...lines }: TurnWork['did'][number], index) => {
    const text = t(`toolRow.summary.${DID[kind] ?? DID.tool}`, { count: n })
    return { text: index ? text : capitalized(text), ...(lines.added ? { added: lines.added } : {}), ...(lines.removed ? { removed: lines.removed } : {}) }
  })
  return {
    did,
    asked: work.asked ? t('toolRow.summary.asked', { count: work.asked }) : null,
    failed: work.failed ? t('toolRow.summary.failed', { count: work.failed }) : null,
    erred: work.erred ? t('toolRow.summary.erred', { count: work.erred }) : null,
    time: elapsedWords(work.startedAt, work.endedAt),
  }
}

/** The whole line as text: `Read 4 files · edited 2 files +12 −3 · 1 failed · 34s`. */
export function workText(work: TurnWork, t: Translate): string {
  const { did, asked, failed, erred, time } = workWords(work, t)
  return [...did.map(({ text, added, removed }) => [text, added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' ')), erred, asked, failed, time].filter(Boolean).join(' · ')
}

/** Why it ended, in the person's language. */
export function endWords({ code, provider: id }: Pick<TurnEnd, 'code' | 'provider'>, t: Translate): string {
  const provider = providerLabel(id)
  switch (code) {
    case 'stopped': return t('turnEnd.stopped')
    case 'budget': return t('turnEnd.budget')
    case 'plan_kept': return t('turnEnd.planKept')
    case 'specrails_failure': return t('turnEnd.specrailsFailure')
    case 'other_computer': return t('turnEnd.otherComputer')
    case 'other_mission': return t('turnEnd.otherMission')
    case 'closed': return t('turnEnd.closed')
    case 'stop_unconfirmed': return t('turnEnd.stopUnconfirmed')
    case 'not_installed': return t('turnEnd.notInstalled', { provider })
    case 'not_started': return t('turnEnd.notStarted', { provider })
    case 'exited': return t('turnEnd.exited', { provider })
    case 'no_network': return t('networkWait.title', { provider })
    case 'service_down': return t('turnEnd.serviceDown', { provider })
    case 'signed_out': return t('turnEnd.signedOut', { provider })
    case 'limit': return t('providerQuota:mission.title', { provider })
    case 'refused': return t('turnEnd.refused', { provider })
    case 'no_answer': return t('turnEnd.noAnswer')
    case 'provider_inactivity': return t('turnErrors.providerInactivity')
    case 'tool_inactivity': return t('turnErrors.toolInactivity')
    case 'policy_unenforceable': return t('subagents.policyUnenforceable', { provider })
    default: return t('turnErrors.generic')
  }
}
