/**
 * The Auto Checks of whole plans, as they stand: what runs now and how the last one of each plan ended.
 *
 * Kept in memory. What each Spec went through is in its own record and outlives a restart; this
 * only says how far the walk is, so whoever shows the chain can say it too.
 */
import type { SpecRecordsEnv } from '../../specs/runtime/spec-records'

export interface PlanAutoCheck {
  /** `stopped`: by the person. `failed`: Specrails could not have an Intent read, so it did not go on with the rest. */
  state: 'running' | 'done' | 'stopped' | 'failed'
  startedAt: string
  /** The Intents it goes through, and how many it has gone through. */
  total: number
  done: number
  /** The Spec it is on. */
  current?: number
  /** What it left as an Intent, for the person. */
  left: number[]
}
/** The ticket store's path tells the projects apart. */
const plans = new Map<string, PlanAutoCheck>()
const keyOf = (env: Pick<SpecRecordsEnv, 'ticketStorePath'>, chainId: string): string => `${env.ticketStorePath}\n${chainId}`

export function planAutoCheckOf(env: Pick<SpecRecordsEnv, 'ticketStorePath'>, chainId: string): PlanAutoCheck | undefined { return plans.get(keyOf(env, chainId)) }
export function notePlanAutoCheck(env: Pick<SpecRecordsEnv, 'ticketStorePath'>, chainId: string, run: PlanAutoCheck | undefined): void {
  if (run) plans.set(keyOf(env, chainId), run)
  else plans.delete(keyOf(env, chainId))
}
