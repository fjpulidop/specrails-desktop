import { API_ORIGIN } from '../../../lib/origin'
import { readInboxSnapshot, type InboxItem, type InboxSnapshot } from './inbox-model'
import { jiraApi } from '../../integrations/lib/jira-api'

/** Desktop-level read-model: every project, read through its own state. */
export async function fetchInbox(signal?: AbortSignal): Promise<InboxSnapshot> {
  const res = await fetch(`${API_ORIGIN}/api/inbox`, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return readInboxSnapshot(await res.json())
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
