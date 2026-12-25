import { requestJson } from '../../../lib/api-response'
import { API_ORIGIN } from '../../../lib/origin'
import { GIT } from './inbox-item-text'
import { readInboxSnapshot, type InboxItem, type InboxSnapshot } from './inbox-model'
import { jiraApi } from '../../integrations/lib/jira-api'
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

type InboxActionOutcome =
  | { kind: 'ok' }
  | { kind: 'failed'; detail: string }

const projectBase = (projectId: string): string => `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}`

/** Re-queue a dead-lettered Jira op: the Jira outbox panel's Retry, addressed to the ITEM's project (the inbox is app-wide). */
export async function retryInboxJira(item: InboxItem): Promise<InboxActionOutcome> {
  try {
    await jiraApi.retryOutbox(Number(item.subjectId), projectBase(item.projectId))
    return { kind: 'ok' }
  } catch (err) {
    return { kind: 'failed', detail: err instanceof Error ? err.message : String(err) }
  }
}
