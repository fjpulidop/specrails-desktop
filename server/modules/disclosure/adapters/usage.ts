import type { DbInstance } from '../../../db'
import { readStore, resolveTicketStoragePath } from '../../specs/runtime/ticket-store'
import type { InstallUsage, ProjectUsage } from '../domain'
import type { DisclosureUsageSource } from '../ports'

export interface UsageProjectHandle {
  project: { id: string; path: string }
  db: DbInstance
}

/** `SELECT COUNT(*)`; a table this database does not have counts as nothing. */
function count(db: DbInstance, sql: string): number {
  try {
    const row = db.prepare(sql).get() as { n?: number } | undefined
    return typeof row?.n === 'number' && Number.isFinite(row.n) ? row.n : 0
  } catch {
    return 0
  }
}

/** Specs in the project's spec store; an unreadable store counts as nothing (it is never written here). */
function specCount(projectPath: string): number {
  try {
    return Object.keys(readStore(resolveTicketStoragePath(projectPath)).tickets ?? {}).length
  } catch {
    return 0
  }
}

/**
 * Usage read from the projects' own databases and spec stores plus the app
 * database (missions, loops). Counts only: nothing is cached, and each read
 * is a handful of `COUNT(*)` queries per project.
 */
export function createRegistryUsageSource(deps: {
  desktopDb: DbInstance
  contexts: () => readonly UsageProjectHandle[]
}): DisclosureUsageSource {
  return {
    install: () => ({
      projects: count(deps.desktopDb, 'SELECT COUNT(*) AS n FROM projects'),
      missions: count(deps.desktopDb, 'SELECT COUNT(*) AS n FROM agent_conversations'),
    }),
    usage(): InstallUsage {
      const projects: ProjectUsage[] = deps.contexts().map(({ project, db }) => ({
        projectId: project.id,
        specs: specCount(project.path),
        rails: count(db, 'SELECT COUNT(*) AS n FROM rails'),
        intents: count(db, 'SELECT COUNT(*) AS n FROM flow_sessions'),
        jobs: count(db, 'SELECT COUNT(*) AS n FROM jobs'),
        loopRuns: count(db, 'SELECT COUNT(*) AS n FROM loop_runs'),
      }))
      return { projects, customLoops: count(deps.desktopDb, 'SELECT COUNT(*) AS n FROM loops WHERE builtin_id IS NULL') }
    },
  }
}
