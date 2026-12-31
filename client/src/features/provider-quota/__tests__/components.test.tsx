import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { act, render, screen, waitFor } from '../../../test-utils'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { MissionUsageLimitCard } from '../components/MissionUsageLimitCard'
import { ProviderQuotaBridge } from '../components/ProviderQuotaBridge'
import { quotaStore } from '../lib/quota-store'
import type { AttentionCenter } from '../../../lib/attention/attention-center'
import type { ProviderQuota } from '../lib/types'

const handlers = new Map<string, (msg: unknown) => void>()
const ws = { registerHandler: (id: string, fn: (msg: unknown) => void) => { handlers.set(id, fn) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' as const }
const withWs = (ui: React.ReactElement) => <SharedWebSocketContext.Provider value={ws}>{ui}</SharedWebSocketContext.Provider>
const push = (msg: unknown) => act(() => { for (const fn of handlers.values()) fn(msg) })
const quota = (over: Partial<ProviderQuota> = {}): ProviderQuota => ({ providerId: 'claude', level: 'ok', usedPercent: 40, windowId: 'five_hour', rejectedUntil: null, rejectedIndefinitely: false, windows: [], observedAt: null, ...over })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  handlers.clear()
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/provider-quota')) return new Response(JSON.stringify({ providers: [] }), { status: 200 })
    if (url.includes('/limit-continue')) return new Response(JSON.stringify({ at: init?.method === 'POST' ? JSON.parse(String(init.body)).at : null }), { status: 200 })
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); quotaStore.accept({ providers: [] }) })

describe('MissionUsageLimitCard', () => {
  it('offers to continue at the reset (never automatic) and on another provider', async () => {
    const resumeAt = new Date(Date.now() + 3_600_000).toISOString()
    const onContinueWith = vi.fn(async () => {})
    render(withWs(<MissionUsageLimitCard row={{ kind: 'usage-limit', provider: 'claude', resumeAt, message: 'limit', at: 't' }} conversationId="c1" latest installedProviders={['claude', 'codex']} onContinueWith={onContinueWith} />))
    expect(screen.queryByTestId('mission-usage-limit-scheduled')).toBeNull()
    await userEvent.click(await screen.findByTestId('mission-usage-limit-schedule'))
    expect(await screen.findByTestId('mission-usage-limit-scheduled')).toHaveTextContent('Continues on its own at')
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]!.body))).toEqual({ at: resumeAt })
    push({ type: 'agent_limit_continue', conversationId: 'c1', at: null })
    expect(screen.queryByTestId('mission-usage-limit-scheduled')).toBeNull()
    await userEvent.click(screen.getByTestId('mission-usage-limit-switch-codex'))
    expect(onContinueWith).toHaveBeenCalledWith('codex', expect.stringContaining('Check what was already done'))
    expect(screen.queryByTestId('mission-usage-limit-switch-claude')).toBeNull()
  })
})

describe('what the provider said of its limit', () => {
  it('is folded in its card', async () => {
    const said = "You've hit your session limit · resets 11pm"
    render(withWs(<MissionUsageLimitCard row={{ kind: 'usage-limit', provider: 'claude', resumeAt: null, message: said, at: 't' }} conversationId="c1" latest={false} installedProviders={['claude']} onContinueWith={async () => {}} />))
    expect(screen.getByText('Claude usage limit reached')).toBeVisible()
    expect(screen.getByText(said)).not.toBeVisible()
    await userEvent.click(screen.getByText('Technical details'))
    expect(screen.getByText(said)).toBeVisible()
  })
})

describe('ProviderQuotaBridge', () => {
  it('keeps the quota store live from pushes and announces escalations once, as budget attention', async () => {
    const dispatch = vi.fn(async () => 'toast' as const)
    const center = { dispatch, takeAway: () => [], forget: () => {} } as unknown as AttentionCenter
    render(withWs(<ProviderQuotaBridge center={center} />))
    await waitFor(() => expect(quotaStore.getSnapshot().loaded).toBe(true))
    push({ type: 'provider_quota.updated', providers: [quota({ level: 'warning', usedPercent: 82 })] })
    push({ type: 'provider_quota.updated', providers: [quota({ level: 'warning', usedPercent: 85 })] })
    push({ type: 'provider_quota.updated', providers: [quota({ level: 'rejected', usedPercent: 100, rejectedUntil: '2099-01-01T15:00:00.000Z' })] })
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(dispatch.mock.calls[0]![0]).toMatchObject({ category: 'budget', title: 'Claude usage at 82%' })
    expect(dispatch.mock.calls[1]![0]).toMatchObject({ category: 'budget', title: 'Claude usage limit reached' })
  })
})
