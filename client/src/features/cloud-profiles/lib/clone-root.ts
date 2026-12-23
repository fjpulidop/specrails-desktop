import { API_ORIGIN } from '../../../lib/origin'

/** The folder new copies of repositories go to (Settings > Mission agent). Empty when it cannot be read. */
export async function cloneRoot(): Promise<string> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/settings`)
    if (!res.ok) return ''
    const { agentCloneRoot, agentCloneRootDefault } = await res.json() as { agentCloneRoot?: string; agentCloneRootDefault?: string }
    return agentCloneRoot || agentCloneRootDefault || ''
  } catch { return '' }
}
