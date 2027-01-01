/**
 * The one status vocabulary of the catalog (`DecisionState.status`). Finer than
 * the app's nine states (DESIGN.md "Status vocabulary") because agents act on
 * the difference between delivered and integrated, or blocked and paused;
 * `appState` maps every value back to the app's word (`core.appState.*`, the
 * client's `common:runState.*` text) so Claude and Codex speak the app's words.
 *
 * Agents must tolerate unknown values: new statuses are additive.
 */
export const CANONICAL_STATUSES = [
  'queued', 'running', 'paused', 'waiting', 'needs_you', 'blocked', 'failed', 'succeeded',
  'cancelled', 'ready_for_review', 'delivered', 'integrated', 'discarded',
] as const
export type CanonicalStatus = (typeof CANONICAL_STATUSES)[number]

/** The app's nine run states (client `run-state.ts`). */
export type AppRunState = 'queued' | 'working' | 'needs-input' | 'review' | 'paused' | 'blocked' | 'failed' | 'done' | 'stopped'

const APP_STATE: Record<CanonicalStatus, AppRunState> = {
  queued: 'queued', running: 'working', paused: 'paused', waiting: 'queued', needs_you: 'needs-input',
  blocked: 'blocked', failed: 'failed', succeeded: 'done', cancelled: 'stopped', ready_for_review: 'review',
  delivered: 'done', integrated: 'done', discarded: 'stopped',
}

export function appState(status: CanonicalStatus): AppRunState {
  return APP_STATE[status]
}

/**
 * A Spec (`SpecRecord.state`), finer on a rail when its standing is known
 * (harness `RailStanding`): what the person must do decides the word. A rail at
 * rest waits for them to sign in, or to say that it goes on past the hour of its list, or for something that passes.
 */
export function statusFromSpecState(state: string, standing?: string | null): CanonicalStatus {
  if (standing?.startsWith('paused-')) return standing === 'paused-signin' || standing === 'paused-hour' ? 'needs_you' : 'blocked'
  switch (state) {
    case 'intent': return 'waiting'
    case 'saved': return 'queued'
    case 'building': return standing === 'queued' ? 'queued' : 'running'
    case 'stopped': return 'needs_you'
    case 'delivered': return standing === 'watching-ci' ? 'waiting' : 'delivered'
    case 'closed': return 'integrated'
    case 'discarded': return 'discarded'
    default: return statusFromWord(state)
  }
}

/** The same of a rail, of which only its standing is known. */
export const statusFromRail = (standing: string): CanonicalStatus =>
  statusFromSpecState(standing === 'stopped' ? 'stopped' : standing === 'delivered' || standing === 'watching-ci' ? 'delivered' : 'building', standing)

/** A chain of Specs (its `standing`); a chain Specrails held says why and waits for the person. */
export function statusFromChain(standing: string, heldBySpecrails = false): CanonicalStatus {
  switch (standing) {
    case 'plan': return 'waiting'
    case 'ready': return 'queued'
    case 'working': return 'running'
    case 'checks': return 'waiting'
    case 'asks': case 'stopped': return 'needs_you'
    case 'held': return heldBySpecrails ? 'needs_you' : 'paused'
    case 'done': return 'succeeded'
    default: return statusFromWord(standing)
  }
}

/** A card (`TicketStatus`): where its Spec stands as the board says it. */
export function statusFromSpec(status: string): CanonicalStatus {
  switch (status) {
    case 'draft': return 'waiting'
    case 'todo': return 'queued'
    case 'in_progress': return 'running'
    case 'on_review': return 'ready_for_review'
    case 'done': return 'succeeded'
    case 'cancelled': return 'cancelled'
    default: return statusFromWord(status)
  }
}

/** What was asked of another computer: that it was not there in time is not that it went wrong. */
export function statusFromOrder(state: string): CanonicalStatus {
  switch (state) {
    case 'refused': case 'unknown': return 'failed'
    case 'expired': return 'cancelled'
    default: return statusFromWord(state)
  }
}

const WORDS: Record<string, CanonicalStatus> = {
  pending: 'queued', launching: 'queued', starting: 'queued', waiting: 'waiting', idle: 'waiting',
  running: 'running', working: 'running', streaming: 'running', in_progress: 'running', iterating: 'running', active: 'running',
  paused: 'paused', stalled: 'paused', interrupted: 'paused', budget_paused: 'paused',
  needs_input: 'needs_you', 'needs-input': 'needs_you', awaiting_input: 'needs_you', question: 'needs_you',
  review: 'ready_for_review', on_review: 'ready_for_review',
  blocked: 'blocked', stuck: 'blocked', error: 'failed', failed: 'failed', failure: 'failed',
  done: 'succeeded', completed: 'succeeded', complete: 'succeeded', succeeded: 'succeeded', success: 'succeeded', passed: 'succeeded',
  canceled: 'cancelled', cancelled: 'cancelled', aborted: 'cancelled', stopped: 'cancelled', skipped: 'cancelled', closed: 'cancelled',
  delivered: 'delivered', merged: 'integrated', integrated: 'integrated', discarded: 'discarded', superseded: 'discarded',
}

/** Best-effort mapping of any other domain word (missions, CI, inbox); unknown words read as `waiting`. */
export function statusFromWord(word: string | null | undefined): CanonicalStatus {
  if (!word) return 'waiting'
  return WORDS[word.trim().toLowerCase().replace(/\s+/g, '_')] ?? 'waiting'
}
