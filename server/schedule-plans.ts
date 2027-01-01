/** How much of the plan of each agent is used, as the usage of this computer reads it: for the lists that leave part of it free. */
import { getAdapter, hasAdapter } from './providers'
import { providerName } from './providers/names'
import type { PlanLeft } from './modules/schedule/ports'
import type { PlanUse } from './modules/schedule/domain/moment'
import { providerBilling, USAGE_PROVIDERS, type ProviderUsage, type UsageProvider, type UsageSnapshot, type UsageWindow } from './modules/subscription-usage/domain'

/** Long turns say nothing of their plan until they end: while something of a list works, it is asked for this often. */
const FRESH_MS = 4 * 60_000

export interface SchedulePlansDeps {
  snapshot(): UsageSnapshot | null
  refresh(provider: UsageProvider): void
  /** It can work on this computer. */
  isUsable(provider: string): boolean
  now?(): number
  env?: Record<string, string | undefined>
}

const isOfUsage = (provider: string): provider is UsageProvider => (USAGE_PROVIDERS as readonly string[]).includes(provider)
const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export function createSchedulePlans({ snapshot, refresh, isUsable, now = Date.now, env = process.env }: SchedulePlansDeps) {
  /** Null: it has no plan, or nothing is known of it. */
  function rowOf(provider: string): ProviderUsage | null {
    const all = snapshot()
    return all && providerBilling(all, provider, env).billing === 'plan' ? all.providers.find(({ providerId }) => providerId === provider) ?? null : null
  }
  /** The windows that count for a model: those of the whole account, and its own. One that began again since it was read is empty. */
  function windowsOf(row: ProviderUsage, model: string | null): Array<UsageWindow & { usedPercent: number }> {
    return row.windows.filter((window): window is UsageWindow & { usedPercent: number } => window.usedPercent !== null && (window.scope === 'account' || (!!model && !!window.model && plain(model).includes(plain(window.model)))))
      .map(window => window.resetsAt && Date.parse(window.resetsAt) <= now() ? { ...window, usedPercent: 0, resetsAt: null } : window)
  }
  return {
    of(provider: string, model: string | null): PlanUse | null {
      const row = rowOf(provider)
      if (!row) return null
      const windows = windowsOf(row, model ?? (hasAdapter(provider) ? getAdapter(provider).defaultModel() ?? null : null))
      return windows.length ? { agent: providerName(provider), windows: windows.map(({ usedPercent, resetsAt }) => ({ usedPercent, ...(resetsAt ? { until: resetsAt } : {}) })) } : null
    },
    /** The agents that are paid by what they use: they have no plan to leave free, and only an amount limits them. */
    paid: (): string[] => { const all = snapshot(); return all ? USAGE_PROVIDERS.filter(provider => isUsable(provider) && providerBilling(all, provider, env).billing === 'api').map(providerName) : [] },
    /** What is left of each window of each agent that has a plan. */
    left(): PlanLeft[] {
      return USAGE_PROVIDERS.filter(isUsable).flatMap(provider => {
        const row = rowOf(provider)
        return !row ? [] : windowsOf(row, null).map(({ label, usedPercent, resetsAt }) => ({
          agent: providerName(provider), left: Math.max(0, Math.round(100 - usedPercent)), window: (['session', 'weekly', 'monthly'] as const).find(known => known === label) ?? 'window', ...(resetsAt ? { until: resetsAt } : {}),
        }))
      })
    },
    /** Asks again for what was read too long ago. What cannot be read now says by itself when it may be. */
    keepFresh(providers: Iterable<string>): void {
      const rows = new Map(snapshot()?.providers.map(row => [row.providerId as string, row]))
      for (const provider of new Set(providers)) {
        const row = rows.get(provider), last = Math.max(0, ...[row?.observedAt, row?.attemptedAt].flatMap(at => at ? [Date.parse(at)] : []))
        if (isOfUsage(provider) && row?.refreshState !== 'refreshing' && now() - last >= FRESH_MS) refresh(provider)
      }
    },
  }
}
export type SchedulePlans = ReturnType<typeof createSchedulePlans>
