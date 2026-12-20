/**
 * How a provider is billed, read from the machine's subscription-usage
 * snapshot (`GET /api/subscription-usage`). Honest-metrics rule: a dollar
 * figure shows only when the provider is positively known to be metered
 * (API key / on-demand); on a plan, or while the billing mode is unknown,
 * no dollar figure is shown.
 */
import { API_ORIGIN } from './origin'

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

/** "$2–$4" / "$2.10–$3.80": no ".00" on whole dollars, locale aware. */
export function formatUsdBand(low: number, high: number, lang: string): string {
  const money = (value: number): string => {
    const digits = Math.round(value * 100) % 100 === 0 ? 0 : 2
    try {
      return new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
    } catch {
      return new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
    }
  }
  const a = money(low)
  const b = money(high)
  return a === b ? a : `${a}–${b}`
}

// ─── Billing mode ────────────────────────────────────────────────────────────

/**
 * Is `provider` billed through a subscription plan (so a dollar figure would
 * mislead)? Read from the machine's subscription-usage snapshot: the provider
 * must be signed in with a detected plan or usage windows, and must not be an
 * on-demand enterprise account (that one is metered, with its own spend).
 * Anything unknown is NOT a plan, but it is not metered either: see
 * {@link isMeteredBilled}.
 */
export function isPlanBilled(snapshot: unknown, provider: string): boolean {
  const providers = record(snapshot)?.providers
  if (!Array.isArray(providers)) return false
  const row = providers.map(record).find((entry) => entry?.providerId === provider)
  if (!row || row.availability !== 'available' || row.spend) return false
  const hasPlan = typeof row.plan === 'string' && row.plan.length > 0
  const windows = Array.isArray(row.windows) ? row.windows : []
  const hasWindow = windows.some((w) => finite(record(w)?.usedPercent))
  return hasPlan || hasWindow
}

/**
 * Is `provider` POSITIVELY known to be billed per use (API-key auth, or an
 * on-demand enterprise account with its own spend)? Only then may the forecast
 * show a dollar figure. An unreadable snapshot, a provider the snapshot does
 * not list or a signed-out row is "unknown": a plan user must never see a $.
 */
export function isMeteredBilled(snapshot: unknown, provider: string): boolean {
  const providers = record(snapshot)?.providers
  if (!Array.isArray(providers)) return false
  const row = providers.map(record).find((entry) => entry?.providerId === provider)
  if (!row) return false
  if (row.availability === 'unsupported-auth') return true
  return row.availability === 'available' && !!row.spend
}

// ─── Fetching (small shared cache, in-flight dedupe) ─────────────────────────

const BILLING_TTL_MS = 60_000

interface Entry<T> { at: number; value: T | null; pending: Promise<T | null> | null }

function cached<T>(store: Map<string, Entry<T>>, key: string, ttl: number, load: () => Promise<T | null>): { fresh: T | null; load: () => Promise<T | null> } {
  const entry = store.get(key)
  const now = Date.now()
  return {
    fresh: entry && entry.value !== null && now - entry.at < ttl ? entry.value : null,
    load: () => {
      const current = store.get(key)
      if (current?.pending) return current.pending
      const pending = load().then((value) => {
        store.set(key, { at: Date.now(), value, pending: null })
        return value
      }, () => {
        store.set(key, { at: current?.at ?? 0, value: current?.value ?? null, pending: null })
        return null
      })
      store.set(key, { at: current?.at ?? 0, value: current?.value ?? null, pending })
      return pending
    },
  }
}

const billing = new Map<string, Entry<unknown>>()

export function fetchUsageSnapshot(request: typeof fetch = (...args) => fetch(...args)): { fresh: unknown; load: () => Promise<unknown> } {
  return cached(billing, 'usage', BILLING_TTL_MS, async () => {
    const res = await request(`${API_ORIGIN}/api/subscription-usage`)
    return res.ok ? await res.json() : null
  })
}

/** Test seam: forget everything cached. */
export function resetProviderBillingCache(): void {
  billing.clear()
}
