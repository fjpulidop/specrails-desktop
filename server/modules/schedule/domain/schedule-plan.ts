import type { Said } from './plan-said'
import type { Scheduled } from './schedule'

/** What the agent of a mission proposes to leave for an hour: a ```schedule-plan block, that only the person accepts. */
export interface SchedulePlan {
  /** In the order to start. `project`: as it is called in a ref, or null for the one of its mission. */
  specs: Array<{ project: string | null; what: Scheduled }>
  /** As it was written: «tonight» is read when the card is looked at, and not when it was proposed. */
  said: Said & { at: string }
  /** Left out: what the person chose last. */
  spendUsd?: number | null
  keepFree?: number | null
  reason: string | null
  /** Another computer of the person where they start, by its name or its id. Left out: this one. */
  computer?: string
}
const MOST = 50, LONGEST = 280
const REF = /^(spec|chain):(?:([^/\s]{1,80})\/)?([A-Za-z0-9][\w-]{0,79})$/
const FENCE = /```schedule-plan[^\S\n]*\n([\s\S]*?)\n[^\S\n]*```/g

/** The JSON of every ```schedule-plan block of a message, in order (null: it is not JSON). */
export function schedulePlanBlocks(content: string): unknown[] {
  return [...content.matchAll(FENCE)].map(([, body]) => { try { return JSON.parse(body!) as unknown } catch { return null } })
}
const isAmount = (value: unknown): value is number | null | undefined => value === undefined || value === null || (typeof value === 'number' && Number.isFinite(value))
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 200
function specOf(ref: unknown): SchedulePlan['specs'][number] | null {
  const [, kind, project = null, id] = typeof ref === 'string' ? REF.exec(ref.trim()) ?? [] : []
  if (!id) return null
  return kind === 'chain' ? { project, what: { chain: id } } : /^\d{1,9}$/.test(id) ? { project, what: { spec: Number(id) } } : null
}
/** Null: it cannot be read, and the card says so. What an agent writes besides is left out. */
export function parseSchedulePlan(raw: unknown): SchedulePlan | null {
  const { specs, at, until, spendUsd, keepFree, reason, computer } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (!Array.isArray(specs) || !specs.length || specs.length > MOST || !isText(at) || (until !== undefined && until !== null && !isText(until)) || (computer !== undefined && computer !== null && !isText(computer)) || !isAmount(spendUsd) || !isAmount(keepFree)) return null
  const read = specs.map(specOf)
  if (read.includes(null)) return null
  const why = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : ''
  return {
    specs: read as SchedulePlan['specs'], said: { at: at.trim(), ...(until ? { until: until.trim() } : {}) }, ...(spendUsd === undefined ? {} : { spendUsd }), ...(keepFree === undefined ? {} : { keepFree }),
    reason: why ? why.length > LONGEST ? `${why.slice(0, LONGEST - 1)}…` : why : null, ...(computer ? { computer: computer.trim() } : {}),
  }
}
