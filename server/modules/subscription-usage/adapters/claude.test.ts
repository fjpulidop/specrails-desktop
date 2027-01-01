import { describe, it, expect, vi } from 'vitest'
import { CLAUDE_PROFILE_TTL_MS, createClaudeReader } from './claude'
import { claudePlan } from '../domain'
import { UsageError } from './errors'
const signal = new AbortController().signal
const credentials = JSON.stringify({ claudeAiOauth: { accessToken: 'private-test-token' } })
describe('read-only Claude usage adapter', () => {
  it('uses active config OAuth, preserves zero and exposes no token', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ five_hour: { utilization: 0 } })))
    const reader = createClaudeReader({ configDir: '/test-config', platform: 'linux', readFile: vi.fn().mockResolvedValue(credentials), request })
    expect(await reader.context(signal)).not.toContain('private-test-token')
    const result = await reader.read(signal); expect(result.windows[0].usedPercent).toBe(0)
    expect(JSON.stringify(result)).not.toContain('private-test-token')
    expect(request).toHaveBeenCalledWith('https://api.anthropic.com/api/oauth/usage', expect.objectContaining({ redirect: 'error' }))
  })
  it('reports signed-out and API-key-only auth without making a request', async () => {
    const request = vi.fn(), readFile = vi.fn().mockResolvedValue(null)
    const reader = createClaudeReader({ configDir: '/test', platform: 'linux', request, readFile })
    expect((await reader.read(signal)).availability).toBe('signed-out')
    readFile.mockResolvedValue('{}'); expect((await reader.read(signal)).availability).toBe('unsupported-auth'); expect(request).not.toHaveBeenCalled()
  })
  it('returns safe auth, throttle and invalid response errors', async () => {
    const request = vi.fn(), reader = createClaudeReader({ configDir: '/test', platform: 'linux', readFile: vi.fn().mockResolvedValue(credentials), request })
    request.mockResolvedValueOnce(new Response('private', { status: 401 })); await expect(reader.read(signal)).rejects.toMatchObject({ code: 'signed-out', retryable: false })
    request.mockResolvedValueOnce(new Response('private', { status: 403 })); await expect(reader.read(signal)).rejects.toMatchObject({ code: 'permission-denied' })
    request.mockResolvedValueOnce(new Response('private', { status: 429, headers: { 'retry-after': '120' } })); await expect(reader.read(signal)).rejects.toMatchObject({ code: 'rate-limited', retryMs: 120_000 })
    request.mockResolvedValueOnce(new Response('invalid')); await expect(reader.read(signal)).rejects.toMatchObject({ code: 'invalid-response' })
  })
  it('tells a session that Claude Code renews by itself from one that ended', async () => {
    const NOW = Date.parse('2030-01-01T00:00:00Z'), request = vi.fn().mockImplementation(async () => new Response('private', { status: 401 }))
    const codeOf = async (oauth: object): Promise<unknown> => createClaudeReader({ configDir: '/test', platform: 'linux', now: () => NOW, request, readFile: vi.fn().mockResolvedValue(JSON.stringify({ claudeAiOauth: { accessToken: 'private-test-token', ...oauth } })) }).read(signal).catch((error: UsageError) => [error.code, error.retryable])
    expect(await codeOf({ refreshToken: 'private-renewal', expiresAt: NOW - 1 })).toEqual(['sign-in-expired', true])
    expect(await codeOf({ refreshToken: 'private-renewal', expiresAt: NOW + 60_000 })).toEqual(['signed-out', false])
    expect(await codeOf({ expiresAt: NOW - 1 })).toEqual(['signed-out', false])
  })
  it('uses scoped Keychain lookup and fails safely on denied credentials', async () => {
    const keychain = vi.fn().mockResolvedValue(credentials)
    const reader = createClaudeReader({ configDir: '/test-config', platform: 'darwin', readFile: vi.fn().mockResolvedValue(null), keychain })
    await reader.context(signal); expect(keychain).toHaveBeenCalledWith(expect.stringMatching(/^Claude Code-credentials-[0-9a-f]{8}$/), signal)
    keychain.mockRejectedValueOnce(new UsageError('credentials-unreadable'))
    await expect(reader.context(signal)).rejects.toMatchObject({ code: 'credentials-unreadable' })
  })
})

describe('Enterprise OAuth spend', () => {
  const payload = { five_hour: null, seven_day: null, extra_usage: { is_enabled: true, monthly_limit: 100000, used_credits: 2078, currency: 'USD' } }
  function fixture(plan?: string) {
    const auth = JSON.stringify({ claudeAiOauth: { accessToken: 'private-enterprise-token', subscriptionType: plan } })
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload)))
    const reader = createClaudeReader({ configDir: '/test', platform: 'linux', readFile: vi.fn().mockResolvedValue(auth), request, now: () => Date.parse('2026-10-03T05:56:00Z') })
    return { reader, request }
  }
  it('accepts money-only Enterprise without administrator credentials', async () => {
    const f = fixture('enterprise'), result = await f.reader.read(signal)
    expect(result).toMatchObject({ availability: 'available', windows: [], plan: 'enterprise', source: 'oauth', spend: { usedAmount: 20.78, limitAmount: 1000 } })
    // The usage, and the profile once (it names no plan here: the stored one stands).
    expect(f.request).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(result)).not.toContain('private-enterprise-token')
  })
  it('resolves missing plan metadata with the same OAuth session profile', async () => {
    const f = fixture()
    f.request.mockResolvedValueOnce(new Response(JSON.stringify(payload))).mockResolvedValueOnce(new Response(JSON.stringify({ organization: { organization_type: 'claude_enterprise' } })))
    expect(await f.reader.read(signal)).toMatchObject({ plan: 'enterprise', spend: { limitAmount: 1000 } })
    expect(f.request).toHaveBeenNthCalledWith(2, 'https://api.anthropic.com/api/oauth/profile', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer private-enterprise-token' }), redirect: 'error' }))
  })
  it('does not classify an unknown or Team profile as Enterprise', async () => {
    for (const organization_type of [undefined, 'claude_team']) {
      const f = fixture()
      f.request.mockResolvedValueOnce(new Response(JSON.stringify(payload))).mockResolvedValueOnce(new Response(JSON.stringify({ organization: { organization_type } })))
      await expect(f.reader.read(signal)).rejects.toMatchObject({ code: 'usage-unavailable' })
    }
  })
  it('keeps conventional subscriptions and Enterprise windows even with extra spending', async () => {
    for (const plan of ['pro', 'max', 'team', 'enterprise']) {
      const f = fixture(plan)
      f.request.mockResolvedValueOnce(new Response(JSON.stringify({ ...payload, five_hour: { utilization: 12 } })))
      expect(await f.reader.read(signal)).toMatchObject({ plan, spend: null, windows: [expect.objectContaining({ usedPercent: 12 })] })
      expect(f.request).toHaveBeenCalledTimes(2)
    }
    const f = fixture('team')
    await expect(f.reader.read(signal)).rejects.toMatchObject({ code: 'usage-unavailable' })
    expect(f.request).toHaveBeenCalledTimes(2)
  })
  it('keeps profile authorization and throttle failures bounded and free of response bodies', async () => {
    const f = fixture()
    f.request.mockResolvedValueOnce(new Response(JSON.stringify(payload))).mockResolvedValueOnce(new Response('private profile body', { status: 403 }))
    await expect(f.reader.read(signal)).rejects.toMatchObject({ code: 'permission-denied' })
  })
})

describe('Claude plan from the live profile', () => {
  const usage = { five_hour: { utilization: 12 }, seven_day: null }
  function fixture(stored: string, clock: { now: number }) {
    const auth = JSON.stringify({ claudeAiOauth: { accessToken: 'private-token', subscriptionType: stored, rateLimitTier: `default_claude_${stored}_20x` } })
    const request = vi.fn()
    const reader = createClaudeReader({ configDir: '/test', platform: 'linux', readFile: vi.fn().mockResolvedValue(auth), request, now: () => clock.now })
    return { reader, request }
  }
  const json = (body: unknown) => new Response(JSON.stringify(body))
  const profile = (organization_type: string, rate_limit_tier: string) => json({ organization: { organization_type, rate_limit_tier } })

  // The real profile of an Ultra account (2026-12-13): Max 20x underneath, only the label says Ultra.
  // Its stored login still said `max` / `default_claude_max_5x`.
  const ultra = (where: 'organization' | 'account') => json({
    organization: { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_20x', ...(where === 'organization' ? { plan_display_label: 'Ultra plan' } : {}) },
    account: { has_claude_max: true, has_claude_pro: false, ...(where === 'account' ? { plan_display_label: 'Ultra plan' } : {}) },
  })

  it('reads Ultra from the plan\'s label, though the account is Max 20x underneath and its stored login says Max 5x', async () => {
    for (const where of ['organization', 'account'] as const) {
      const clock = { now: Date.parse('2026-12-13T15:00:00Z') }
      const f = fixture('max', clock)
      f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(ultra(where))
      expect(await f.reader.read(signal), where).toMatchObject({ plan: 'ultra', availability: 'available' })
      expect(f.request).toHaveBeenNthCalledWith(2, 'https://api.anthropic.com/api/oauth/profile', expect.anything())
    }
  })

  it('keeps a Max 20x account labelled Max (or with no label) as Max', async () => {
    for (const organization of [
      { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_20x', plan_display_label: 'Max plan' },
      { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_20x' },
    ]) {
      const clock = { now: Date.parse('2026-12-13T15:00:00Z') }
      const f = fixture('max', clock)
      f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(json({ organization }))
      expect(await f.reader.read(signal), JSON.stringify(organization)).toMatchObject({ plan: 'max' })
    }
  })

  it('reads the profile at most once an hour per sign-in', async () => {
    const clock = { now: Date.parse('2026-12-13T15:00:00Z') }
    const f = fixture('max', clock)
    f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(ultra('organization'))
    await f.reader.read(signal)
    clock.now += CLAUDE_PROFILE_TTL_MS - 1
    f.request.mockResolvedValueOnce(json(usage))
    expect(await f.reader.read(signal)).toMatchObject({ plan: 'ultra' })
    expect(f.request).toHaveBeenCalledTimes(3)
    clock.now += 1
    f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(profile('claude_max', 'default_claude_max_20x'))
    expect(await f.reader.read(signal)).toMatchObject({ plan: 'max' })
    expect(f.request).toHaveBeenCalledTimes(5)
  })

  it('keeps the stored plan when the profile fails, and tries it again five minutes later', async () => {
    const clock = { now: Date.parse('2026-12-13T15:00:00Z') }
    const f = fixture('max', clock)
    f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(new Response('busy', { status: 429 }))
    expect(await f.reader.read(signal)).toMatchObject({ plan: 'max', availability: 'available' })
    clock.now += 4 * 60_000
    f.request.mockResolvedValueOnce(json(usage))
    await f.reader.read(signal)
    expect(f.request).toHaveBeenCalledTimes(3)
    clock.now += 60_000
    f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(ultra('organization'))
    expect(await f.reader.read(signal)).toMatchObject({ plan: 'ultra' })
  })

  it('keeps Pro, Max, Team, Enterprise and Free as they were: the profile confirms them, or the stored plan stands', async () => {
    const cases: Array<[stored: string, organization: Record<string, unknown>, expected: string]> = [
      ['pro', { organization_type: 'claude_pro', rate_limit_tier: 'default_claude_ai' }, 'pro'],
      ['max', { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_5x' }, 'max'],
      ['max', { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_20x' }, 'max'],
      ['team', { organization_type: 'claude_team' }, 'team'],
      ['enterprise', { organization_type: 'claude_enterprise' }, 'enterprise'],
      ['free', { organization_type: 'claude_free' }, 'free'],
      // A profile that names no known plan (or none at all) leaves the stored one.
      ['pro', { organization_type: 'personal', rate_limit_tier: 'default_claude_ai' }, 'pro'],
      ['max', {}, 'max'],
    ]
    for (const [stored, organization, expected] of cases) {
      const clock = { now: Date.parse('2026-12-13T15:00:00Z') }
      const f = fixture(stored, clock)
      f.request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(json({ organization }))
      expect(await f.reader.read(signal), `${stored} / ${JSON.stringify(organization)}`).toMatchObject({ plan: expected, availability: 'available' })
    }
  })

  it('reads the profile again for a new sign-in (another token), at once', async () => {
    const clock = { now: Date.parse('2026-12-13T15:00:00Z') }
    let token = 'token-a'
    const request = vi.fn()
    const readFile = vi.fn().mockImplementation(async () => JSON.stringify({ claudeAiOauth: { accessToken: token, subscriptionType: 'max' } }))
    const reader = createClaudeReader({ configDir: '/test', platform: 'linux', readFile, request, now: () => clock.now })
    request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(profile('claude_max', 'default_claude_max_20x'))
    expect(await reader.read(signal)).toMatchObject({ plan: 'max' })
    token = 'token-b'
    request.mockResolvedValueOnce(json(usage)).mockResolvedValueOnce(ultra('organization'))
    expect(await reader.read(signal)).toMatchObject({ plan: 'ultra' })
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('names the higher plan when a value names two', () => {
    expect(claudePlan('Ultra plan')).toBe('ultra')
    expect(claudePlan('Max plan')).toBe('max')
    expect(claudePlan('default_claude_ultra')).toBe('ultra')
    expect(claudePlan('claude_max_ultra')).toBe('ultra')
    expect(claudePlan('default_claude_max_20x')).toBe('max')
    expect(claudePlan('claude_pro')).toBe('pro')
  })
})
