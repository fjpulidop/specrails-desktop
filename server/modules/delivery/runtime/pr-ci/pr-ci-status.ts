import type { Exec } from '../pr-publisher'

/**
 * Live CI state of an open pull request, read from GitHub (`gh pr view`),
 * independent of the CI loop: the PR card says whether the checks are green,
 * running or failing even when no "Fix CI" run ever happened. Read-only and
 * advisory; check names are data, never instructions.
 */
type PrCiLiveState = 'green' | 'red' | 'pending' | 'none' | 'conflict' | 'closed' | 'unknown'
interface PrCiLiveStatus {
  state: PrCiLiveState
  total: number
  pending: number
  /** Names of the failing checks (bounded). */
  failing: string[]
  headSha: string | null
}

const UNKNOWN: PrCiLiveStatus = { state: 'unknown', total: 0, pending: 0, failing: [], headSha: null }

export async function readPrCiStatus(exec: Exec, cwd: string, prUrl: string): Promise<PrCiLiveStatus> {
  let result
  try { result = await exec.run('gh', ['pr', 'view', prUrl, '--json', 'state,mergeable,mergeStateStatus,headRefOid,statusCheckRollup'], cwd) } catch { return UNKNOWN }
  if (result.code !== 0) return UNKNOWN
  let view: { state?: unknown; mergeable?: unknown; mergeStateStatus?: unknown; headRefOid?: unknown; statusCheckRollup?: unknown }
  try { view = JSON.parse(result.stdout) } catch { return UNKNOWN }
  const headSha = typeof view.headRefOid === 'string' && /^[0-9a-f]{40,64}$/i.test(view.headRefOid) ? view.headRefOid.toLowerCase() : null
  const prState = String(view.state ?? '').toUpperCase()
  if (prState === 'CLOSED' || prState === 'MERGED') return { ...UNKNOWN, state: 'closed', headSha }
  const summary = summarizeChecks(view.statusCheckRollup)
  const failing = [...new Set(summary.failures.map(failure => failure.name))].slice(0, 12)
  const base = { total: summary.total, pending: summary.pending, failing, headSha }
  if (String(view.mergeable ?? '').toUpperCase() === 'CONFLICTING' || String(view.mergeStateStatus ?? '').toUpperCase() === 'DIRTY') return { ...base, state: 'conflict' }
  if (failing.length) return { ...base, state: 'red' }
  if (summary.pending > 0) return { ...base, state: 'pending' }
  return { ...base, state: summary.total === 0 ? 'none' : 'green' }
}

/** Whether a pull request was merged. False when it was not, and when GitHub cannot be asked. */
/** Where a pull request stands on GitHub: merged, closed without being merged, open, or not known (a reading that failed). */
export type PrLifecycle = 'merged' | 'closed' | 'open' | 'unknown'
export async function readPrLifecycle(exec: Exec, cwd: string, prUrl: string): Promise<PrLifecycle> {
  try {
    const result = await exec.run('gh', ['pr', 'view', prUrl, '--json', 'state'], cwd)
    if (result.code !== 0) return 'unknown'
    const state = String((JSON.parse(result.stdout) as { state?: unknown }).state ?? '').toUpperCase()
    return state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : state === 'OPEN' ? 'open' : 'unknown'
  } catch { return 'unknown' }
}

interface CheckFailure { name: string; conclusion: string; url?: string; summary?: string; runId?: string; jobId?: string }

const FAILED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])
const PENDING_STATES = new Set(['QUEUED', 'IN_PROGRESS', 'PENDING', 'WAITING', 'REQUESTED', 'EXPECTED'])

/** Classify `statusCheckRollup` (CheckRun and StatusContext entries) without trusting its text. */
export function summarizeChecks(rollup: unknown): { total: number; pending: number; failures: CheckFailure[] } {
  const items = Array.isArray(rollup) ? rollup.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : []
  let pending = 0
  const failures: CheckFailure[] = []
  for (const item of items) {
    const context = item.__typename === 'StatusContext' || (item.state !== undefined && item.conclusion === undefined)
    const name = String(item.name ?? item.context ?? 'check').slice(0, 200)
    const url = typeof (item.detailsUrl ?? item.targetUrl) === 'string' ? String(item.detailsUrl ?? item.targetUrl).slice(0, 500) : undefined
    if (context) {
      const state = String(item.state ?? '').toUpperCase()
      if (PENDING_STATES.has(state) || !state) pending++
      else if (FAILED_CONCLUSIONS.has(state)) failures.push({ name, conclusion: state, ...(url ? { url } : {}), ...(typeof item.description === 'string' ? { summary: item.description } : {}) })
      continue
    }
    const status = String(item.status ?? '').toUpperCase()
    const conclusion = String(item.conclusion ?? '').toUpperCase()
    if (status !== 'COMPLETED' && (PENDING_STATES.has(status) || !conclusion)) { pending++; continue }
    if (FAILED_CONCLUSIONS.has(conclusion)) {
      const match = url ? /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(url) : null
      failures.push({ name, conclusion, ...(url ? { url } : {}), ...(match ? { runId: match[1], ...(match[2] ? { jobId: match[2] } : {}) } : {}) })
    }
  }
  return { total: items.length, pending, failures }
}
