import { API_ORIGIN } from '../../../lib/origin'
import { readInboxSnapshot, type InboxSnapshot } from './inbox-model'

/** Desktop-level read-model: every project, read through its own state. */
export async function fetchInbox(signal?: AbortSignal): Promise<InboxSnapshot> {
  const res = await fetch(`${API_ORIGIN}/api/inbox`, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return readInboxSnapshot(await res.json())
}
