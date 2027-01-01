import { requestJson } from '../../../lib/api-response'
import { API_ORIGIN } from '../../../lib/origin'
import { GIT } from './inbox-item-text'
import { readInboxSnapshot, type InboxSnapshot } from './inbox-model'
import { providerLabel } from '../../providers/lib/provider-capabilities'

/** What the app calls an engine. A local one is called as the person named its connection, which only the server knows. */
async function engineName(id: string): Promise<string> {
  const known = id === GIT ? 'Git' : providerLabel(id)
  if (known !== id) return known
  try { return (await requestJson<{ labels?: Record<string, string> }>(`${API_ORIGIN}/api/available-providers`)).labels?.[id] || id }
  catch { return id }
}

/** Desktop-level read-model: every project, read through its own state. An item of an engine comes with its id as title: whoever reads it gets its name. */
export async function fetchInbox(signal?: AbortSignal): Promise<InboxSnapshot> {
  const res = await fetch(`${API_ORIGIN}/api/inbox`, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const snapshot = readInboxSnapshot(await res.json())
  return { ...snapshot, items: await Promise.all(snapshot.items.map(async (item) => item.engine ? { ...item, title: await engineName(item.engine.of) } : item)) }
}
