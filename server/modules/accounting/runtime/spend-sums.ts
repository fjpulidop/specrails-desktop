/**
 * What a project spent on this computer, added up by day, category, provider and model: what the other computers of the
 * person get to know of it. The same runs, costs and categories as `getSpending`, from the same two ledgers, with the days
 * of this computer (as the app's analytics and the limits count them).
 */
import type { DbInstance } from '../../../db'
import { addSpent, nothingSpent, spendKey, usdOf, type SpendSum } from '../domain/spend-sum'
import { categoryForSurface } from './spend-categories'
import { agentLedgerSurface } from './spending'

/** `agentDb`: the app's own database, with the turns of the missions. `db` is null for a project that was removed: only those turns are left of it. */
export interface ProjectLedgers { projectId: string; db: DbInstance | null; agentDb: DbInstance }

const LEDGERS = [
  { table: 'ai_invocations', of: (ledgers: ProjectLedgers): DbInstance | null => ledgers.db, categoryOf: (surface: string): string => categoryForSurface(surface) },
  { table: 'agent_invocations', of: (ledgers: ProjectLedgers): DbInstance | null => ledgers.agentDb, categoryOf: (surface: string): string => categoryForSurface(agentLedgerSurface(surface)) },
] as const
const each = <T>(ledgers: ProjectLedgers, ask: (db: DbInstance, table: string, categoryOf: (surface: string) => string) => T): T[] => LEDGERS.flatMap(({ table, of, categoryOf }) => { const db = of(ledgers); return db ? [ask(db, table, categoryOf)] : [] })

/** Another count of the days is another answer, with the same runs. */
const clock = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
/** Runs are only added, and a cost that is corrected changes the sum. */
const STANDING = `COUNT(*) || ' ' || COUNT(total_cost_usd) || ' ' || TOTAL(total_cost_usd) || ' ' || TOTAL(total_cost_usd * COALESCE(total_cost_usd_estimated, 0)) || ' ' || COALESCE(MAX(rowid), 0)`

/** The same while nobody writes anything in their databases, of this or anything else: asking costs nothing. Only for the same two connections. */
export const ledgersTouched = (ledgers: ProjectLedgers): string =>
  [clock(), ...each(ledgers, db => `${db.prepare('SELECT total_changes()').pluck().get()} ${db.pragma('data_version', { simple: true })}`)].join('\n')
/** Changes when anything that was spent does. */
export const spendingMark = (ledgers: ProjectLedgers): string =>
  [clock(), ...each(ledgers, (db, table) => db.prepare(`SELECT ${STANDING} FROM ${table} WHERE project_id = ?`).pluck().get(ledgers.projectId))].join('\n')

/** Every month something was spent in (`YYYY-MM`), with what changes when it does. */
export function spendingMonths(ledgers: ProjectLedgers): Map<string, string> {
  const months = new Map<string, string>()
  each(ledgers, (db, table) => {
    const rows = db.prepare(`SELECT strftime('%Y-%m', started_at, 'localtime') AS month, ${STANDING} AS mark FROM ${table} WHERE project_id = ? GROUP BY month`).all(ledgers.projectId) as Array<{ month: string | null; mark: string }>
    for (const { month, mark } of rows) if (month) months.set(month, [months.get(month) ?? clock(), table, mark].join('\n'))
  })
  return new Map([...months].sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** The instants a month can be in, wherever this computer is. */
function around(month: string): [string, string] {
  const [year, number] = month.split('-').map(Number) as [number, number], DAY = 86_400_000
  return [new Date(Date.UTC(year, number - 1, 1) - DAY).toISOString(), new Date(Date.UTC(year, number, 1) + DAY).toISOString()]
}
const WITHIN = 'project_id = ? AND started_at >= ? AND started_at < ?'

export interface MonthSpent { rows: SpendSum[]; /** The last run of the month in each ledger; null when it has none. */ last: Array<string | null> }
export function monthSpent(ledgers: ProjectLedgers, month: string): MonthSpent {
  const rows = new Map<string, SpendSum>(), range = [ledgers.projectId, ...around(month)], inMonth = `${WITHIN} AND strftime('%Y-%m', started_at, 'localtime') = ?`
  const nanos = (estimated: 0 | 1): string => `COALESCE(SUM(CASE WHEN (COALESCE(total_cost_usd_estimated, 0) = 1) = ${estimated} THEN CAST(ROUND(total_cost_usd * 1e9) AS INTEGER) END), 0)`
  const last = each(ledgers, (db, table, categoryOf) => {
    const sums = db.prepare(`
      SELECT strftime('%Y-%m-%d', started_at, 'localtime') AS day, surface, COALESCE(provider, 'claude') AS provider, model,
        ${nanos(0)} AS usd, ${nanos(1)} AS estimatedUsd,
        COUNT(*) - COUNT(total_cost_usd) AS unpriced, COUNT(*) AS runs, COALESCE(SUM(duration_ms), 0) AS workedMs,
        COALESCE(SUM(tokens_in), 0) AS tokensIn, COALESCE(SUM(tokens_out), 0) AS tokensOut,
        COALESCE(SUM(tokens_cache_read), 0) AS cacheRead, COALESCE(SUM(tokens_cache_create), 0) AS cacheCreate
      FROM ${table} WHERE ${inMonth} GROUP BY 1, 2, 3, 4
    `).all(...range, month) as Array<Omit<SpendSum, 'category'> & { surface: string }>
    for (const { surface, ...sum } of sums) {
      const row = { ...sum, category: categoryOf(surface), usd: usdOf(sum.usd), estimatedUsd: usdOf(sum.estimatedUsd) }, key = spendKey(row), known = rows.get(key)
      if (known) addSpent(known, row)
      else rows.set(key, { day: row.day, category: row.category, provider: row.provider, model: row.model, ...figuresOf(row) })
    }
    const newest = db.prepare(`SELECT MAX(started_at || char(10) || id) FROM ${table} WHERE ${inMonth}`).pluck().get(...range, month) as string | null
    return newest && newest.slice(newest.indexOf('\n') + 1)
  })
  return { rows: [...rows].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row), last }
}
const figuresOf = (row: SpendSum) => { const figures = nothingSpent(); addSpent(figures, row); return figures }

/** Every project whose missions spent something, also the ones that were removed: their turns stay in the app. */
export const projectsOfMissions = (agentDb: DbInstance): string[] => agentDb.prepare('SELECT DISTINCT project_id FROM agent_invocations WHERE project_id IS NOT NULL').pluck().all() as string[]

/** The runs of each ledger that may be of a month. */
export const runsAround = (ledgers: ProjectLedgers, month: string): string[][] =>
  each(ledgers, (db, table) => db.prepare(`SELECT id FROM ${table} WHERE ${WITHIN}`).pluck().all(ledgers.projectId, ...around(month)) as string[])
