/**
 * The demo's side of the app's WebSocket. The app opens one socket; whatever the scene does
 * (a Spec that changed, a word of the agent) reaches the screen through it, as from the server.
 */
type Listener = (message: Record<string, unknown>) => void
const listeners = new Set<Listener>()

export function onBroadcast(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function broadcast(message: Record<string, unknown>): void {
  const stamped = { timestamp: new Date().toISOString(), ...message }
  for (const listener of [...listeners]) listener(stamped)
}
