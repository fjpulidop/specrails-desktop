/**
 * Ticket-store access bound to one project.
 *
 * Owns resolving the project's ticket file (workspace store when relocated,
 * repo-relative store otherwise) and reading a card's own fields. Every call
 * re-reads `project`, which the registry updates in place when the repository
 * catalog changes.
 */
import type { ProjectRow } from './desktop-db'
import { readStore } from './modules/specs/runtime/ticket-store'
import { resolveProjectTicketsPath } from './workspace-resolution'

/** What a card says about its Spec at a glance: what names a checkout or a file's story needs. */
export interface TicketSpec {
  id: number
  title: string
  status: string
  priority: string | null
  labels: string[]
  repositoryIds?: string[]
  jira_key: string | null
  jira_url: string | null
}

interface ProjectTicketAccess {
  /** The ticket file the project's specs live in right now. */
  ticketStorePath: () => string
  /** A card's own fields; undefined when there is no such card or its store cannot be read. */
  getTicketSpec: (ticketId: number) => TicketSpec | undefined
}

export function createProjectTicketAccess(project: Pick<ProjectRow, 'slug' | 'path'>): ProjectTicketAccess {
  const ticketStorePath = (): string => resolveProjectTicketsPath({ slug: project.slug, path: project.path })

  const getTicketSpec = (ticketId: number): TicketSpec | undefined => {
    try {
      const t = readStore(ticketStorePath()).tickets[String(ticketId)]
      if (!t) return undefined
      return {
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority ?? null,
        labels: t.labels,
        ...(t.repositoryIds ? { repositoryIds: t.repositoryIds } : {}),
        jira_key: t.jira_key ?? null,
        jira_url: t.jira_url ?? null,
      }
    } catch {
      return undefined
    }
  }

  return { ticketStorePath, getTicketSpec }
}
