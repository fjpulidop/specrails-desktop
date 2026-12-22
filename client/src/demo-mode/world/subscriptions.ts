import type { ProviderUsage, UsageSnapshot } from '../../features/subscription-usage/lib/types'

const DAY_MINUTES = 24 * 60

/** The invented plans of the demo's person, for the usage rings of the status bar. */
export function demoSubscriptionUsage(): UsageSnapshot {
  const now = new Date().toISOString()
  const provider = (providerId: 'claude' | 'codex', source: 'oauth' | 'app-server', usedPercent: number, daysToReset: number): ProviderUsage => ({
    providerId, installed: true, generation: 'demo', availability: 'available', refreshState: 'idle', freshness: 'fresh', plan: 'pro', source,
    windows: [{
      id: 'seven_day', label: 'weekly', scope: 'account', model: null, usedPercent, durationMinutes: 7 * DAY_MINUTES,
      resetsAt: new Date(Date.now() + daysToReset * DAY_MINUTES * 60_000).toISOString(),
    }],
    spend: null, observedAt: now, attemptedAt: now, retryAt: null, issue: null,
  })
  return { scope: 'machine', instanceId: 'demo', revision: 1, providers: [provider('claude', 'oauth', 34, 4), provider('codex', 'app-server', 12, 5)] }
}
