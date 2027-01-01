import { describe, expect, it } from 'vitest'
import type { MissionUsage } from '../../accounting/runtime/mission-usage'
import type { ProviderQuotaView } from '../../provider-quota/domain'
import { initialUsage, type ProviderUsage, type UsageSnapshot } from '../../subscription-usage/domain'
import { createPlans } from '../runtime/plans'
import { agentsFromAfar, agentsSaid, metersFromAfar, plansNow, plansSaid, type PlansSaid } from './plans'

const NOW = Date.parse('2026-03-02T10:00:00.000Z'), at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString()
const claude = (used: number, change: Partial<ProviderUsage> = {}): ProviderUsage => ({
  ...initialUsage('claude', 'one'), installed: true, availability: 'available', plan: 'max', freshness: 'fresh', observedAt: at(-1),
  windows: [{ id: 'five_hour', label: 'session', scope: 'account', model: null, usedPercent: used, durationMinutes: 300, resetsAt: at(120) }], ...change,
})
const meters = (...providers: ProviderUsage[]): UsageSnapshot => ({ scope: 'machine', instanceId: 'x', revision: 1, providers })
const limit = (level: ProviderQuotaView['level'], rejectedUntil: string | null = null): ProviderQuotaView => ({ providerId: 'claude', level, usedPercent: 41.6, windowId: null, rejectedUntil, rejectedIndefinitely: false, windows: [], observedAt: at(-1) })

describe('what is left of the plans of a computer', () => {
  it('goes with how each provider is paid, and with nothing of the ones that were never read', () => {
    const said = plansNow(meters(claude(41.6), initialUsage('codex', 'two')), [limit('ok'), { ...limit('unknown'), providerId: 'codex' }], undefined, {}, NOW)
    expect(said).toMatchObject({ providers: [{ providerId: 'claude', plan: 'max', fresh: true, billing: { billing: 'plan', plan: 'max' }, windows: [{ usedPercent: 42 }] }], limits: [{ providerId: 'claude', usedPercent: 42 }] })
    expect([said.providers.length, said.limits.length]).toEqual([1, 1])
    expect(plansNow(meters(claude(41)), [], undefined, { ANTHROPIC_API_KEY: 'x' }, NOW).providers[0]!.billing.billing).toBe('api')
  })
  it('keeps what it said before of one that has not been read since the app began, as old', () => {
    const before = plansNow(meters(claude(41)), [], undefined, {}, NOW), after = plansNow(meters(initialUsage('claude', 'three')), [], before, {}, NOW)
    expect(after.providers).toMatchObject([{ providerId: 'claude', observedAt: at(-1) }])
    expect(after.providers[0]).not.toHaveProperty('fresh')
    expect(plansNow(meters({ ...initialUsage('claude', 'four'), availability: 'signed-out' }), [], before, {}, NOW).providers).toMatchObject([{ availability: 'signed-out', windows: [] }])
  })
  it('goes on with what was read, as old, while a sign-in waits to be renewed, and says that it does', () => {
    const issue = { code: 'sign-in-expired', retryable: true }, before = plansNow(meters(claude(41)), [], undefined, {}, NOW)
    const waiting = meters({ ...initialUsage('claude', 'five'), installed: true, availability: 'unavailable', refreshState: 'error', issue })
    const [read] = plansNow(waiting, [], before, {}, NOW).providers
    expect(read).toMatchObject({ availability: 'available', observedAt: at(-1), windows: [{ usedPercent: 41 }], issue })
    expect(read).not.toHaveProperty('fresh')
    // Nothing was read, or it was said that nobody was signed in: only that it waits.
    const closed = plansNow(meters({ ...initialUsage('claude', 'four'), availability: 'signed-out' }), [], undefined, {}, NOW)
    for (const last of [undefined, closed]) expect(plansNow(waiting, [], last, {}, NOW).providers).toMatchObject([{ availability: 'unavailable', windows: [], issue }])
    const [still] = plansNow(meters(claude(41, { refreshState: 'error', freshness: 'stale', issue })), [], before, {}, NOW).providers
    expect(still).toMatchObject({ windows: [{ usedPercent: 41 }], issue }); expect(still).not.toHaveProperty('fresh')
  })
  it('is of now while that computer is there, of when it was heard of when it is not, and old once it stops reading them', () => {
    const plans = plansNow(meters(claude(41)), [], undefined, {}, NOW), later = NOW + 60 * 60_000
    const row = (said: PlansSaid, isThere: boolean) => { const [{ freshness, observedAt }] = metersFromAfar(said, { seenAt: NOW + 10 * 60_000, isThere }, later).providers; return [freshness, observedAt] }
    expect([row(plans, true), row(plans, false)]).toEqual([['fresh', at(60)], ['stale', at(10)]])
    expect(row(plansNow(meters(claude(41, { observedAt: at(-6) })), [], undefined, {}, NOW), true)).toEqual(['stale', at(-6)])
  })
  it('is left out when it is not what it should be', () => {
    expect([undefined, null, [], { providers: 3 }, { providers: [], limits: 'x' }].map(plansSaid)).toEqual(Array(5).fill(undefined))
    expect(plansSaid({ providers: [{ providerId: 'claude' }, 7], limits: [null] })).toEqual({ providers: [], limits: [] })
  })
  it('is said again when it moves, once a minute at most, and at once when a provider says no', () => {
    let now = NOW, used = 41, limits = [limit('ok')], reads = 0
    const plans = createPlans({ meters: () => meters(claude(used, { observedAt: new Date(now).toISOString() })), limits: () => limits, read: () => { reads++ } }, () => now, {})
    const percent = (isLooked = false): number | null => plans.say(undefined, isLooked)!.providers[0]!.windows[0]!.usedPercent
    expect(percent()).toBe(41)
    const first = plans.say(undefined, false)
    now += 20_000; expect(plans.say(undefined, false)).toBe(first)
    used = 50; expect(percent()).toBe(41)
    limits = [limit('rejected', at(60))]; expect(percent()).toBe(50)
    used = 51; now += 61_000; expect(percent()).toBe(51)
    expect(reads).toBe(0); percent(true); percent(true); expect(reads).toBe(1)
    now += 121_000; percent(true); expect(reads).toBe(2)
  })
})

describe('what the agents of a mission used, from afar', () => {
  const tokens = { inputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 20 }
  const usage: MissionUsage = {
    conversationId: 'm', flowId: null, measuredAt: at(0), totals: { tokens, processedTokens: 30, allTokens: 35, costUsd: 0.5, costEstimated: false, unpricedTurns: 0 }, mainContext: null, mainContextAgent: null,
    agents: [{ id: 'main', role: 'main', coreSessionId: 'SECRET', parentId: null, flowId: 'flow', description: 'x'.repeat(400), agentType: null, planStep: null, provider: 'claude', model: 'opus', state: 'idle', tokens, processedTokens: 30, itemized: 'full', costUsd: 0.5, costEstimated: false, context: null, toolUses: null, durationMs: null, startedAt: null }],
    counts: { subagents: 0, running: 0, listed: 0 }, coverage: { tokens: 'complete', notes: [] }, billing: [{ provider: 'claude', billing: 'plan', plan: 'max' }], headline: 'tokens',
  }
  it('is the same, without its sessions, and paid as the plans of that computer say', () => {
    const said = JSON.parse(JSON.stringify(agentsSaid(usage)))
    expect(JSON.stringify(said)).not.toMatch(/SECRET|measuredAt|"flow"/)
    const plans = plansNow(meters(claude(4)), [], undefined, {}, NOW)
    expect(agentsFromAfar('m', said, plans)).toMatchObject({ conversationId: 'm', headline: 'tokens', billing: usage.billing, totals: usage.totals, agents: [{ id: 'main', processedTokens: 30, coreSessionId: null }] })
    expect(agentsFromAfar('m', said, plansNow(meters(claude(4)), [], undefined, { ANTHROPIC_API_KEY: 'x' }, NOW))).toMatchObject({ headline: 'cost' })
    expect(agentsFromAfar('m', said, null)).toMatchObject({ headline: 'tokens', billing: [{ billing: 'unknown' }] })
    expect([null, {}, { totals: {}, agents: 1 }].map(wrong => agentsFromAfar('m', wrong as never, null))).toEqual([null, null, null])
  })
})
