import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  fetchUsageSnapshot,
  formatUsdBand,
  isMeteredBilled,
  isPlanBilled,
  resetProviderBillingCache,
} from '../provider-billing'

beforeEach(() => resetProviderBillingCache())

describe('formatting', () => {
  it('formats a dollar band without ".00" on whole amounts and collapses an equal band', () => {
    expect(formatUsdBand(2, 4, 'en')).toBe('$2–$4')
    expect(formatUsdBand(2.1, 3.8, 'en')).toBe('$2.10–$3.80')
    expect(formatUsdBand(3, 3, 'en')).toBe('$3')
  })
})

describe('isPlanBilled', () => {
  const row = (over: Record<string, unknown>) => ({ providers: [{ providerId: 'claude', availability: 'available', plan: null, windows: [], spend: null, ...over }] })
  it('is a plan when signed in with a detected plan or usage windows', () => {
    expect(isPlanBilled(row({ plan: 'max' }), 'claude')).toBe(true)
    expect(isPlanBilled(row({ windows: [{ usedPercent: 12 }] }), 'claude')).toBe(true)
  })
  it('is not a plan for API-key auth, signed-out, enterprise on-demand spend, other providers or an unreadable snapshot', () => {
    expect(isPlanBilled(row({ availability: 'unsupported-auth', plan: 'max' }), 'claude')).toBe(false)
    expect(isPlanBilled(row({ availability: 'signed-out' }), 'claude')).toBe(false)
    expect(isPlanBilled(row({ plan: 'enterprise', spend: { kind: 'enterprise-on-demand' } }), 'claude')).toBe(false)
    expect(isPlanBilled(row({ plan: 'max' }), 'gemini')).toBe(false)
    expect(isPlanBilled(row({ plan: null, windows: [{ usedPercent: null }] }), 'claude')).toBe(false)
    expect(isPlanBilled(null, 'claude')).toBe(false)
    expect(isPlanBilled({ providers: 'x' }, 'claude')).toBe(false)
  })
})

describe('isMeteredBilled', () => {
  const row = (over: Record<string, unknown>) => ({ providers: [{ providerId: 'claude', availability: 'available', plan: null, windows: [], spend: null, ...over }] })
  it('is metered only when the provider is positively API-key or on-demand billed', () => {
    expect(isMeteredBilled(row({ availability: 'unsupported-auth' }), 'claude')).toBe(true)
    expect(isMeteredBilled(row({ plan: 'enterprise', spend: { kind: 'enterprise-on-demand' } }), 'claude')).toBe(true)
  })
  it('is not metered when it is a plan, signed out, missing from the snapshot or the snapshot is unreadable (unknown shows time only)', () => {
    expect(isMeteredBilled(row({ plan: 'max' }), 'claude')).toBe(false)
    expect(isMeteredBilled(row({ windows: [{ usedPercent: 12 }] }), 'claude')).toBe(false)
    expect(isMeteredBilled(row({ availability: 'signed-out' }), 'claude')).toBe(false)
    expect(isMeteredBilled(row({ availability: 'unavailable' }), 'claude')).toBe(false)
    expect(isMeteredBilled(row({}), 'claude')).toBe(false)
    expect(isMeteredBilled(row({ availability: 'unsupported-auth' }), 'gemini')).toBe(false)
    expect(isMeteredBilled(null, 'claude')).toBe(false)
    expect(isMeteredBilled({ providers: 'x' }, 'claude')).toBe(false)
  })
})

describe('usage snapshot cache', () => {
  const ok = (body: unknown) => vi.fn().mockResolvedValue({ ok: true, json: async () => body })

  it('asks once for concurrent callers and reuses a fresh answer', async () => {
    const request = ok({ providers: [] })
    const [a, b] = [fetchUsageSnapshot(request), fetchUsageSnapshot(request)]
    await Promise.all([a.load(), b.load()])
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toMatch(/\/api\/subscription-usage$/)
    expect(fetchUsageSnapshot(request).fresh).toEqual({ providers: [] })
  })

  it('treats a failed request as "unknown" (null) and does not poison the cache', async () => {
    const failing = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) })
    expect(await fetchUsageSnapshot(failing).load()).toBeNull()
    expect(fetchUsageSnapshot(failing).fresh).toBeNull()
    const rejecting = vi.fn().mockRejectedValue(new Error('offline'))
    expect(await fetchUsageSnapshot(rejecting).load()).toBeNull()
  })
})
