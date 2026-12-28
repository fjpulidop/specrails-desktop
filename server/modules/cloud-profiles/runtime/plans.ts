/** The plans of this computer, as it says them in its document (`computer-documents.ts`): what a phone shows of it through the cloud. */
import type { ProviderQuotaView } from '../../provider-quota/domain'
import type { UsageSnapshot } from '../../subscription-usage/domain'
import { isUrgent, plansNow, samePlans, type PlansSaid } from '../domain/plans'

/** What is left moves while an agent works: every one of these is a write in each profile. */
const EVERY_MS = 60_000
/** As often as the window reads them. */
const READ_MS = 2 * 60_000

export interface PlanPorts {
  meters(): UsageSnapshot | null
  limits(): ProviderQuotaView[]
  /** Reads the meters again, without anybody waiting. */
  read(): void
}
export function createPlans(ports: PlanPorts, now: () => number, env: Record<string, string | undefined> = process.env) {
  let last: PlansSaid | undefined, saidAt = 0, readAt = 0
  return {
    /** `before`: what the cloud has. `isLooked`: a phone of the person is reading, so what is said is worth reading again. */
    say(before: PlansSaid | undefined, isLooked: boolean): PlansSaid | undefined {
      last ??= before
      if (isLooked && now() - readAt >= READ_MS) { readAt = now(); ports.read() }
      const meters = ports.meters()
      if (!meters) return last
      const next = plansNow(meters, ports.limits(), last, env, now())
      if (!last ? next.providers.length + next.limits.length > 0 : !samePlans(last, next) && (isUrgent(last, next) || now() - saidAt >= EVERY_MS)) { last = next; saidAt = now() }
      return last
    },
  }
}
export type Plans = ReturnType<typeof createPlans>
