import { describe, expect, it, vi } from 'vitest'
import './providers'
import type { ProviderUsage, UsageProvider, UsageWindow } from './modules/subscription-usage/domain'
import { createSchedulePlans } from './schedule-plans'

const NOW = Date.parse('2026-12-24T22:00:00.000Z'), at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString()
const window = (more: Partial<UsageWindow>): UsageWindow => ({ id: 'w', label: 'weekly', scope: 'account', model: null, usedPercent: 29, durationMinutes: 10_080, resetsAt: at(600), ...more })
const usage = (providerId: UsageProvider, more: Partial<ProviderUsage> = {}): ProviderUsage => ({
  providerId, installed: true, generation: '1', availability: 'available', refreshState: 'idle', freshness: 'fresh', plan: 'Max', windows: [window({})], spend: null, source: 'oauth', observedAt: at(-1), attemptedAt: at(-1), retryAt: null, issue: null, ...more,
}) as ProviderUsage
function plansOf(providers: ProviderUsage[] | null, env: Record<string, string> = {}, usable: string[] = ['claude', 'codex']) {
  const refresh = vi.fn()
  return { refresh, ...createSchedulePlans({ snapshot: () => providers && { scope: 'machine', instanceId: 'i', revision: 1, providers }, refresh, isUsable: provider => usable.includes(provider), now: () => NOW, env }) }
}

describe('how much of the plan of an agent is used', () => {
  it('counts the windows of the whole account and those of the model that builds, and no others', () => {
    const plans = plansOf([usage('claude', { windows: [window({ label: 'session', usedPercent: 40, resetsAt: at(120) }), window({}), window({ scope: 'model', model: 'Opus', usedPercent: 90 }), window({ usedPercent: null })] })])
    expect(plans.of('claude', 'claude-sonnet-5')).toEqual({ agent: 'Claude', windows: [{ usedPercent: 40, until: at(120) }, { usedPercent: 29, until: at(600) }] })
    expect(plans.of('claude', 'claude-opus-5')!.windows.map(({ usedPercent }) => usedPercent)).toEqual([40, 29, 90])
  })
  it('takes as empty a window that began again since it was read', () => {
    expect(plansOf([usage('claude', { windows: [window({ usedPercent: 95, resetsAt: at(-1) })] })]).of('claude', null)).toEqual({ agent: 'Claude', windows: [{ usedPercent: 0 }] })
  })
  it('says nothing of who is paid by use, of who is signed out and of what has not been read', () => {
    expect(plansOf([usage('claude')], { ANTHROPIC_API_KEY: 'of-a-test' }).of('claude', null)).toBeNull()
    expect(plansOf([usage('codex', { availability: 'unsupported-auth' })]).of('codex', null)).toBeNull()
    expect(plansOf([usage('claude', { windows: [] })]).of('claude', null)).toBeNull()
    expect([plansOf(null).of('claude', null), plansOf(null).paid(), plansOf(null).left()]).toEqual([null, [], []])
  })
  it('names the agents that only an amount limits, of those that work here', () => {
    const both = [usage('claude'), usage('codex', { availability: 'unsupported-auth' })]
    expect([plansOf(both).paid(), plansOf(both, {}, ['claude']).paid()]).toEqual([['Codex'], []])
  })
  it('says what is left of each window, by its name', () => {
    const windows = [window({ label: 'session', usedPercent: 33.4, resetsAt: null }), window({ usedPercent: 100 }), window({ label: 'of-tomorrow' })]
    expect(plansOf([usage('claude', { windows }), usage('codex')], {}, ['claude']).left()).toEqual([
      { agent: 'Claude', left: 67, window: 'session' }, { agent: 'Claude', left: 0, window: 'weekly', until: at(600) }, { agent: 'Claude', left: 71, window: 'window', until: at(600) },
    ])
  })
  it('asks again only for what was read, or tried, some minutes ago', () => {
    const plans = plansOf([usage('claude', { observedAt: at(-30), attemptedAt: at(-5) }), usage('codex', { observedAt: at(-30), attemptedAt: at(-1) })])
    plans.keepFresh(['claude', 'claude', 'codex', 'gemini-of-nobody'])
    expect(plans.refresh.mock.calls).toEqual([['claude']])
    const busy = plansOf([usage('claude', { observedAt: at(-30), attemptedAt: at(-30), refreshState: 'refreshing' })]); busy.keepFresh(['claude'])
    const never = plansOf([]); never.keepFresh(['claude'])
    expect([busy.refresh.mock.calls, never.refresh.mock.calls]).toEqual([[], [['claude']]])
  })
})
