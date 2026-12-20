/**
 * Project-scoped WebSocket broadcast for one ProjectContext: every message of
 * a project carries its `projectId`. Wired by `project-registry.ts`.
 */
import type { WsMessage } from './types'

export function createProjectBroadcast(opts: {
  projectId: string
  broadcast: (msg: WsMessage) => void
}): (msg: WsMessage) => void {
  const { projectId, broadcast } = opts
  return (msg: WsMessage): void => { broadcast({ ...msg, projectId } as WsMessage) }
}
