/**
 * Turns a mission's session started on its own (after sub-agents finished, by
 * policy, or the provider CLI's own continuation), while they run. A user
 * turn's live state is the mission manager's; these only existed as
 * broadcasts, so a client that opened the mission in the middle of one (the
 * phone, above all) saw an idle mission. The mission manager also reads them
 * to route input: a message sent while one runs is queued or steered into it,
 * never started as a parallel turn.
 * In memory: a turn does not outlive the server that runs it.
 */
export interface BackgroundTurnLive {
  turnId: string
  startedAt: string
  /** What the agent has said so far (its last {@link MAX_TEXT} characters). */
  text: string
  /** The tool it called last, by the provider's own name; null before the first. */
  tool: string | null
}

const MAX_TEXT = 40_000
const turns = new Map<string, BackgroundTurnLive>()
const endListeners = new Set<(conversationId: string, outcome?: BackgroundTurnOutcome) => void>()

export function backgroundTurnStarted(conversationId: string, turnId: string, startedAt: string): void {
  turns.set(conversationId, { turnId, startedAt, text: '', tool: null })
}

export function backgroundTurnSaid(conversationId: string, turnId: string, delta: string): void {
  const turn = turns.get(conversationId)
  if (turn?.turnId !== turnId) return
  turn.text = (turn.text + delta).slice(-MAX_TEXT)
}

export function backgroundTurnUsed(conversationId: string, turnId: string, tool: string): void {
  const turn = turns.get(conversationId)
  if (turn?.turnId === turnId) turn.tool = tool
}

/** How a background turn ended, when its session said (a gone session says nothing). */
export interface BackgroundTurnOutcome {
  status: string
  error: string | null
  /** Core's typed cause (contract 5.25): the provider's service or network failed. */
  failure: { kind: 'provider_unavailable'; network: boolean } | null
}

/** The turn ended; without a `turnId`, whatever turn was open did (its session is gone). */
export function backgroundTurnEnded(conversationId: string, turnId?: string, outcome?: BackgroundTurnOutcome): void {
  if (turnId !== undefined && turns.get(conversationId)?.turnId !== turnId) return
  if (!turns.delete(conversationId)) return
  for (const listener of [...endListeners]) {
    try { listener(conversationId, outcome) } catch { /* a listener never breaks the projection */ }
  }
}

export function backgroundTurnOf(conversationId: string): BackgroundTurnLive | null {
  return turns.get(conversationId) ?? null
}

/** Called after a background turn of a mission ended (the queue it held can move). Returns the unsubscribe. */
export function onBackgroundTurnEnded(listener: (conversationId: string, outcome?: BackgroundTurnOutcome) => void): () => void {
  endListeners.add(listener)
  return () => { endListeners.delete(listener) }
}
