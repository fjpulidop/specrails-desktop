/** What the work of a project would have cost on another model: the server's own sums (`what-if.ts`), over the demo's ledger. */
import type { DbInstance } from '../../../../server/db'
import { clampDays, computeWhatIf } from '../../../../server/modules/accounting/runtime/what-if'
import type { InvocationRow } from '../../features/analytics/types/spending'

/** The turns of a project since a moment, which is all it asks of a database. */
const ledger = (rows: readonly InvocationRow[]): DbInstance =>
  ({ prepare: () => ({ all: (projectId: string, since: string) => rows.filter(row => row.project_id === projectId && row.started_at >= since) }) }) as unknown as DbInstance

function modelOf(given: string | null): { provider: string; model: string } | null {
  const at = given?.indexOf(':') ?? -1
  return given && at > 0 ? { provider: given.slice(0, at), model: given.slice(at + 1) } : null
}

export function whatIf(rows: readonly InvocationRow[], projectId: string, query: URLSearchParams) {
  const from = modelOf(query.get('from')), to = modelOf(query.get('to')), isAgent = ({ ledger: kept }: InvocationRow): boolean => kept === 'agent'
  return computeWhatIf(ledger(rows.filter(row => !isAgent(row))), projectId, clampDays(query.get('days') ?? undefined), from && to ? { from, to } : null, { agentLedgerDb: ledger(rows.filter(isAgent)) })
}
