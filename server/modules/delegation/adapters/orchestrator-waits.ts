/**
 * Which orchestrators are blocked in `specrails_wait` right now (process-wide,
 * in memory): an orchestrator waiting on its steps writes nothing, so it is a
 * safe point to integrate a step into its worktree. The wait tool enters and
 * leaves; delegation reads and listens.
 */

const waiting = new Map<string, number>()
const listeners = new Set<(conversationId: string) => void>()

/** Marks the conversation as waiting until the returned function runs. */
export function enterOrchestratorWait(conversationId: string): () => void {
  waiting.set(conversationId, (waiting.get(conversationId) ?? 0) + 1)
  for (const listener of listeners) {
    try { listener(conversationId) } catch { /* a listener never breaks the wait */ }
  }
  let left = false
  return () => {
    if (left) return
    left = true
    const count = (waiting.get(conversationId) ?? 1) - 1
    if (count <= 0) waiting.delete(conversationId)
    else waiting.set(conversationId, count)
  }
}

export function isOrchestratorWaiting(conversationId: string): boolean {
  return (waiting.get(conversationId) ?? 0) > 0
}

/** Called each time a conversation starts waiting; returns the unsubscribe. */
export function onOrchestratorWait(listener: (conversationId: string) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
