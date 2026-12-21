/**
 * The Jira site of a scene: what it answers while a project is connected to it, the issues that
 * become cards, and how each one follows its Spec. Nothing goes to any Jira: it is all in memory.
 */
import type { LocalTicket } from '../../types'
import { boardStatus, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { ConnectionState, JiraSpecDetails, JiraStatusOption, OutboxCounts, SpecLogicalState } from '../../features/integrations/lib/jira-api'
import { DEMO_REPOSITORY } from './project'
import { specWorld } from './spec-world'

export interface JiraSeed {
  /** Who the account belongs to, as Jira says. */
  person: string
  projects: Array<{ key: string; name: string }>
  /** Its workflow, in order: to do, in progress, in review, done. */
  statuses: [todo: string, progress: string, review: string, done: string]
  issues: Array<{ id: number; key: string; title: string; description: string; priority?: LocalTicket['priority']; labels?: string[]; epic?: { key: string; name: string } }>
  /** The names of the fields it shows, in the person's language. */
  fields: { reporter: string; type: string; story: string }
}
type Connection = NonNullable<ConnectionState['connection']>
type Values = Record<string, unknown>

const STATES: SpecLogicalState[] = ['todo', 'in_progress', 'on_review', 'done']
let seed: JiraSeed | undefined
let sent = 0
const connections = new Map<string, Connection>()

const site = (): string => [...connections.values()][0]?.baseUrl ?? ''
/** The status of an issue: where its Spec stands, in the words of Jira. */
function statusOf(id: number): string {
  const record = specWorld.persisted(id) ? specWorld.get(id) : undefined, state = record ? boardStatus(record.state) : 'todo'
  const mapped = [...connections.values()][0]?.statusMap?.[state as SpecLogicalState]
  return mapped ?? seed!.statuses[Math.max(0, STATES.indexOf(state as SpecLogicalState))]!
}
/** The pull request of a delivered Spec, as Jira's development panel lists it. */
function development(record: SpecRecord | undefined): JiraSpecDetails['development'] {
  const { delivery } = record ?? {}
  if (!delivery?.prUrl) return { pullRequests: [], branches: [] }
  return {
    pullRequests: [{ id: String(delivery.prNumber ?? ''), title: record!.title, url: delivery.prUrl, status: record!.state === 'closed' ? 'MERGED' : 'OPEN', sourceBranch: delivery.branch ?? null, destBranch: 'main', author: null, lastUpdate: delivery.deliveredAt }],
    branches: [{ name: delivery.branch ?? '', url: delivery.prUrl, createPullRequestUrl: null, repo: DEMO_REPOSITORY.name, repoUrl: null, lastCommit: null }],
  }
}

export const jiraWorld = {
  reset(next: JiraSeed | undefined): void { seed = next; connections.clear(); sent = 0 },
  connection: (projectId: string): ConnectionState => { const connection = connections.get(projectId); return connection ? { connected: true, connection, outbox: jiraWorld.outbox() } : { connected: false } },
  test: () => ({ ok: true, deployment: 'cloud', displayName: seed?.person ?? null }),
  projects: (query: string) => ({ projects: (seed?.projects ?? []).filter(item => `${item.key} ${item.name}`.toLowerCase().includes(query.trim().toLowerCase())).map(item => ({ id: item.key, ...item })) }),
  statuses: (): { statuses: JiraStatusOption[] } => ({ statuses: (seed?.statuses ?? []).map((name, index) => ({ id: String(index + 1), name, category: ['new', 'indeterminate', 'indeterminate', 'done'][index]! })) }),
  connect(projectId: string, body: Values): { connection: Connection } {
    const key = String(body.jiraProjectKey ?? '')
    const connection: Connection = {
      projectId, baseUrl: String(body.baseUrl ?? '').replace(/\/$/, ''), deployment: 'cloud', apiVersion: '3', authScheme: 'basic', accountEmail: String(body.accountEmail ?? '') || null, jiraProjectKey: key, jiraProjectId: key,
      enabled: true, statusMap: (body.statusMap as Connection['statusMap']) ?? null, highWaterMs: null, discardStatus: (body.discardStatus as string | undefined) ?? null, hasToken: true,
    }
    connections.set(projectId, connection)
    return { connection }
  },
  change(projectId: string, body: Values): { connection: Connection } {
    const connection = { ...connections.get(projectId)!, ...body } as Connection
    connections.set(projectId, connection)
    return { connection }
  },
  disconnect(projectId: string): { connected: false } { connections.delete(projectId); return { connected: false } },
  /** The issues that are not on the board yet, as cards. */
  sync(projectId: string): LocalTicket[] {
    const connection = connections.get(projectId)
    if (!connection || !seed || sent) return []
    sent = seed.issues.length
    const at = new Date().toISOString()
    return seed.issues.map(({ id, key, title, description, priority = null, labels = [], epic }) => ({
      id, title, description, status: 'todo', priority, labels, assignee: seed!.person, prerequisites: [], metadata: {}, repositoryIds: [DEMO_REPOSITORY.id],
      jira_key: key, jira_url: `${connection.baseUrl}/browse/${key}`, jira_status: seed!.statuses[0], ...(epic ? { jira_epic_key: epic.key, jira_epic_name: epic.name } : {}),
      created_at: at, updated_at: at, created_by: 'jira', source: 'jira',
    }))
  },
  /** A card with the status its issue has now. */
  follow: (ticket: LocalTicket): LocalTicket => ticket.source === 'jira' && seed ? { ...ticket, jira_status: statusOf(ticket.id) } : ticket,
  outbox: (): OutboxCounts => ({ pending: 0, inflight: 0, done: sent, dead: 0 }),
  details: (id: number, record: SpecRecord | undefined): JiraSpecDetails => ({
    fields: seed ? [{ label: seed.fields.type, value: seed.fields.story }, { label: seed.fields.reporter, value: seed.person }, ...(site() ? [{ label: 'Jira', value: statusOf(id) }] : [])] : [],
    development: development(record),
  }),
}
