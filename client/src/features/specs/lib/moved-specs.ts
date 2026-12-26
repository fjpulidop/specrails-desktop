// A Spec agreed to in a mission may be built in a conversation of its own, and nothing of the Spec says where it was
// defined. The window remembers it, so that the mission goes on showing it, with the way to where it is built.

type Listener = () => void
const moved = new Map<string, number>()
const listeners = new Set<Listener>()
const keyOf = (projectId: string, conversationId: string): string => `${projectId}:${conversationId}`

export const movedSpecs = {
  /** The Spec that was defined in that conversation and left it, or null. */
  read(projectId: string | null, conversationId: string | null): number | null { return projectId && conversationId ? moved.get(keyOf(projectId, conversationId)) ?? null : null },
  set(projectId: string, conversationId: string, specId: number | null): void {
    if (specId === null) moved.delete(keyOf(projectId, conversationId))
    else moved.set(keyOf(projectId, conversationId), specId)
    for (const listener of [...listeners]) listener()
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** Tests start from nothing. */
  reset(): void { moved.clear() },
}
