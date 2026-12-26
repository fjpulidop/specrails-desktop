/**
 * What happened outside a mission that its agent has to know when its next turn begins, such as what the person did on
 * the card of an Intent. Bound when the server starts: a mission does not know who tells it, nor of what.
 */
let read: ((conversationId: string) => string) | null = null
export function bindTurnNews(reader: ((conversationId: string) => string) | null): void { read = reader }
/** Empty: nothing. Never a reason for a turn not to begin. */
export function turnNews(conversationId: string): string {
  try { return read?.(conversationId) ?? '' } catch (error) { console.error(`[agent-chat] the news of ${conversationId} could not be read:`, error); return '' }
}
