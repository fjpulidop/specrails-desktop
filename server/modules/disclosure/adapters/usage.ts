import type { DbInstance } from '../../../db'
import { onRail } from '../../harness/runtime/rail-view'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { readStore } from '../../specs/runtime/ticket-store'
import type { InstallUsage, ProjectUsage } from '../domain'
import type { DisclosureUsageSource } from '../ports'

/** Where one registered project keeps its Specs. */
interface UsageProjectHandle {
  id: string
  /** The project's spec store (the board's cards). */
  ticketsPath: string
  /** The project's own home (`~/.specrails/projects/<slug>`): Spec records and chains. */
  home: string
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

/** A count read from disk; anything unreadable counts as nothing (nothing is ever written here). */
function safely(read: () => number): number {
  try { return read() } catch { return 0 }
}

function projectUsage(project: UsageProjectHandle): ProjectUsage {
  return {
    projectId: project.id,
    specs: safely(() => Object.keys(readStore(project.ticketsPath).tickets ?? {}).length),
    chains: safely(() => listSpecChains(project.home).length),
    rails: safely(() => listSpecRecords(project.home).filter(onRail).length),
  }
}

/**
 * Usage read from each project's spec store and home (Specs, chains, rails)
 * plus the app database (projects, missions). Counts only: nothing is cached.
 */
export function createRegistryUsageSource(deps: {
  desktopDb: DbInstance
  projects: () => readonly UsageProjectHandle[]
}): DisclosureUsageSource {
  const missions = () => count(deps.desktopDb, 'SELECT COUNT(*) AS n FROM agent_conversations WHERE home_computer IS NULL')
  return {
    install: () => ({ projects: count(deps.desktopDb, 'SELECT COUNT(*) AS n FROM projects'), missions: missions() }),
    usage: (): InstallUsage => ({ projects: deps.projects().map(projectUsage), missions: missions() }),
  }
}
