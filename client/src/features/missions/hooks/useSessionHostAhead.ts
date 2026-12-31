import { useEffect } from 'react'
import { startAgentSessionHost } from '../lib/agent-api'

/**
 * The first message to a project's agent since the app was opened needs the host of its sessions, which takes up to a second
 * to start. It starts while the person writes, not when they send. Nothing is said if it cannot: the message will tell.
 */
export function useSessionHostAhead(projectId: string | null, isWriting: boolean): void {
  useEffect(() => {
    if (isWriting) startAgentSessionHost(projectId).catch(() => {})
  }, [projectId, isWriting])
}
