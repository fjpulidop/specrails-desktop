/** The two ledgers of a computer, in memory, and runs to put in them. */
import { initDb, type DbInstance } from '../../../../db'
import { initDesktopDb, recordAgentInvocation, type AgentInvocationSurface } from '../../../../desktop-db'
import type { Surface } from '../ai-invocations'
import type { ProjectLedgers } from '../spend-sums'

export interface TestRun { at: string; usd?: number | null; estimated?: boolean; model?: string | null; provider?: string; tokens?: number; id?: string }
export interface TestLedgers extends ProjectLedgers {
  db: DbInstance
  /** Something the project did (`job`, `ai-edit`…). */
  run(surface: Surface, run: TestRun): string
  /** A turn of a mission (`agent-chat`), of a Spec being built (`flow`) or of its review. */
  turn(surface: AgentInvocationSurface, run: TestRun): string
  close(): void
}
let made = 0
export function testLedgers(projectId = 'shop', agentDb: DbInstance = initDesktopDb(':memory:')): TestLedgers {
  const db = initDb(':memory:')
  const values = ({ at, usd = 1, estimated = false, model = 'sonnet', provider = 'claude', tokens = 10, id = `run-${++made}` }: TestRun) =>
    ({ id, project_id: projectId, provider, model, status: 'success' as const, started_at: at, duration_ms: 1000, tokens_in: tokens, tokens_out: 1, tokens_cache_read: 2, tokens_cache_create: 3, total_cost_usd: usd, total_cost_usd_estimated: estimated })
  return {
    projectId, db, agentDb,
    run(surface, run) {
      const row = values(run)
      db.prepare(`INSERT INTO ai_invocations (id, project_id, provider, model, status, started_at, duration_ms, tokens_in, tokens_out, tokens_cache_read, tokens_cache_create, total_cost_usd, total_cost_usd_estimated, surface)
        VALUES (@id, @project_id, @provider, @model, @status, @started_at, @duration_ms, @tokens_in, @tokens_out, @tokens_cache_read, @tokens_cache_create, @total_cost_usd, @total_cost_usd_estimated, @surface)`).run({ ...row, total_cost_usd_estimated: row.total_cost_usd_estimated ? 1 : 0, surface })
      return row.id
    },
    turn(surface, run) { const row = values(run); recordAgentInvocation(agentDb, { ...row, conversation_id: 'mission-1', surface } as Parameters<typeof recordAgentInvocation>[1]); return row.id },
    close() { db.close(); if (agentDb.open) agentDb.close() },
  }
}
/** SQLite takes the local day from the system. On Windows the system does not read `TZ` as it changes, so there the only zone is the one of the computer. */
export const zoneCanChange = process.platform !== 'win32'
/** Runs the work with another time zone in the clock of this computer, where `zoneCanChange`. */
export function inZone<T>(zone: string, work: () => T): T {
  const before = process.env.TZ
  process.env.TZ = zone
  try { return work() } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before }
}
