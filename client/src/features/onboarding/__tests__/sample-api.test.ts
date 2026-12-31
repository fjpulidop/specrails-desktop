import { describe, expect, it, vi, beforeEach } from 'vitest'
import { launchFirstSpec, createSampleProject, removeSampleProject, SampleApiError } from '../lib/sample-api'

type Call = { url: string; method: string; body: unknown }
function mockBuild(response: { ok: boolean; status?: number; body?: unknown } = { ok: true }) {
  const calls: Call[] = []
  global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body as string) : undefined })
    return { ok: response.ok, status: response.status ?? 202, json: async () => response.body ?? {} }
  })
  return calls
}

describe('launchFirstSpec (built alone, on a rail)', () => {
  const agent = { provider: 'claude', model: 'sonnet' }
  beforeEach(() => { vi.restoreAllMocks() })

  it('starts building the first spec alone through the Spec route, with the agent it was offered with', async () => {
    const calls = mockBuild()
    await expect(launchFirstSpec('p1', 11, agent)).resolves.toEqual({ ok: true })
    expect(calls).toHaveLength(1)
    expect(`${calls[0].method} ${calls[0].url.replace(/^.*\/api\/projects\/p1/, '')}`).toBe('POST /tickets/11/build/start')
    expect(calls[0].body).toEqual({ mode: 'alone', engine: agent })
  })

  it('maps a spent limit and any other failure', async () => {
    mockBuild({ ok: false, status: 409, body: { error: 'daily_budget_exceeded', detail: "Today's spend has reached the limit.", budgetUsd: 5, spentUsd: 5, resetsAt: null } })
    expect(await launchFirstSpec('p1', 11, agent)).toEqual({ ok: false, code: 'over_budget', detail: "Today's spend has reached the limit." })
    mockBuild({ ok: false, status: 409, body: { error: 'spec_not_ready', detail: 'Save the Spec first' } })
    expect(await launchFirstSpec('p1', 11, agent)).toEqual({ ok: false, code: 'failed', detail: 'Save the Spec first' })
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'))
    expect(await launchFirstSpec('p1', 11, agent)).toEqual({ ok: false, code: 'failed' })
  })
})

describe('create / remove', () => {
  it('surfaces the server error code', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'path_exists', detail: 'That folder already exists' }) })
    await expect(createSampleProject({ locale: 'en', path: '/h/x' })).rejects.toMatchObject({ code: 'path_exists' })
    await expect(removeSampleProject(true)).rejects.toBeInstanceOf(SampleApiError)
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][0]).toContain('?deleteFolder=1')
  })
})
