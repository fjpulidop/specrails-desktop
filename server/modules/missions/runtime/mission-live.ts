/**
 * Turns a mission's session started on its own (after sub-agents finished, or
 * by policy), while they run. A user turn's live state is the mission
 * manager's; these only existed as broadcasts, so a client that opened the
 * mission in the middle of one (the phone, above all) saw an idle mission.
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

/** The turn ended; without a `turnId`, whatever turn was open did (its session is gone). */
export function backgroundTurnEnded(conversationId: string, turnId?: string): void {
  if (turnId === undefined || turns.get(conversationId)?.turnId === turnId) turns.delete(conversationId)
}

export function backgroundTurnOf(conversationId: string): BackgroundTurnLive | null {
  return turns.get(conversationId) ?? null
}
