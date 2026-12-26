import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))
// The live device-list refresh subscribes to the shared socket; stub it so the
// section renders without a SharedWebSocketProvider.
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }),
}))

import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { cloudView, OFFICE } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { MobileAccessSection } from '../MobileAccessSection'

interface Handler { match: (u: string, m: string) => boolean; ok?: boolean; status?: number; body?: unknown }

function mockApi(handlers: Handler[]) {
  global.fetch = vi.fn(async (url: unknown, opts?: { method?: string }) => {
    const u = String(url)
    const m = (opts?.method ?? 'GET').toUpperCase()
    const h = handlers.find((x) => x.match(u, m))
    return {
      ok: h?.ok ?? true,
      status: h?.status ?? 200,
      json: async () => h?.body ?? {},
    } as Response
  }) as never
}

const OFF = { enabled: false, running: false, port: 4202, certFingerprint: null, desktopName: 'Mac' }
const ON = { enabled: true, running: true, port: 4202, certFingerprint: 'a'.repeat(64), desktopName: 'Mac' }

beforeEach(() => { vi.clearAllMocks(); cloudStore.reset() })

describe('MobileAccessSection', () => {
  it('renders the off state with a Turn on button', async () => {
    mockApi([
      { match: (u) => u.endsWith('/status'), body: OFF },
      { match: (u) => u.endsWith('/devices'), body: { devices: [] } },
    ])
    render(<MobileAccessSection />)
    await screen.findByText('Mobile companion')
    expect(screen.getByText('Mobile access off')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeInTheDocument()
  })

  it('enabling reveals the pair button + fingerprint', async () => {
    mockApi([
      { match: (u, m) => u.endsWith('/status') && m === 'GET', body: OFF },
      { match: (u) => u.endsWith('/devices'), body: { devices: [] } },
      { match: (u, m) => u.endsWith('/enable') && m === 'POST', body: ON },
    ])
    render(<MobileAccessSection />)
    const turnOn = await screen.findByRole('button', { name: 'Turn on' })
    fireEvent.click(turnOn)
    await screen.findByRole('button', { name: /Pair web companion/ })
    expect(screen.getByText(/aaaaaaaa…aaaaaaaa/)).toBeInTheDocument()
  })

  it('lists paired devices and calls DELETE on revoke', async () => {
    const devices = [{ id: 'd1', name: 'iPhone', platform: 'ios', createdAt: '', lastSeenAt: null, revoked: false }]
    mockApi([
      { match: (u) => u.endsWith('/status'), body: ON },
      { match: (u, m) => u.endsWith('/devices') && m === 'GET', body: { devices } },
      { match: (u, m) => u.includes('/devices/d1') && m === 'DELETE', body: { ok: true } },
    ])
    render(<MobileAccessSection />)
    await screen.findByText('iPhone')
    fireEvent.click(screen.getByRole('button', { name: 'Revoke iPhone' }))
    await waitFor(() => {
      const calls = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      const del = calls.find((c) => String(c[0]).includes('/devices/d1') && (c[1] as { method?: string })?.method === 'DELETE')
      expect(del).toBeTruthy()
    })
  })

  it('says that one could not be revoked, and it stays in the list', async () => {
    mockApi([
      { match: (u) => u.endsWith('/status'), body: ON },
      { match: (u, m) => u.endsWith('/devices') && m === 'GET', body: { devices: [{ id: 'd1', name: 'iPhone', platform: 'ios', createdAt: '', lastSeenAt: null, revoked: false }] } },
      { match: (u, m) => u.includes('/devices/d1') && m === 'DELETE', ok: false, status: 500 },
    ])
    render(<MobileAccessSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke iPhone' }))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Could not revoke iPhone: it can still come in', expect.anything()))
    expect(screen.getByText('iPhone')).toBeInTheDocument()
  })

  it('says where the phones that come in through the cloud are removed, only when there are', async () => {
    mockApi([{ match: (u) => u.endsWith('/status'), body: ON }, { match: (u) => u.endsWith('/devices'), body: { devices: [] } }])
    render(<MobileAccessSection />)
    await screen.findByText('No devices paired yet.')
    expect(screen.queryByTestId('phones-in-cloud')).toBeNull()
    act(() => { cloudStore.apply(cloudView({ computers: [{ ...OFFICE, id: 'phone', phone: true }] })) })
    expect(screen.getByTestId('phones-in-cloud')).toHaveTextContent('Revoking a phone here only ends its direct pairing. A phone that reads your profiles through the cloud is removed in Settings > Profiles.')
  })

  it('lists them, told apart by when each was last here, and revokes them, with the access turned off too', async () => {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString(), device = (id: string, lastSeenAt: string | null) => ({ id, name: 'Web browser', platform: 'web', createdAt: new Date().toISOString(), lastSeenAt, revoked: false })
    mockApi([{ match: (u) => u.endsWith('/status'), body: OFF }, { match: (u, m) => u.endsWith('/devices') && m === 'GET', body: { devices: [device('d1', at), device('d2', null)] } }])
    render(<MobileAccessSection />)
    expect(await screen.findByText(/web · Last seen 3 days ago/)).toBeInTheDocument()
    expect(screen.getByText(/web · Last seen less than a minute ago/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pair web companion/ })).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Revoke Web browser' })[0]!)
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/devices/d1'), { method: 'DELETE' }))
  })

  it('with the access turned off and none paired says only where the ones of the cloud are', async () => {
    mockApi([{ match: (u) => u.endsWith('/status'), body: OFF }, { match: (u) => u.endsWith('/devices'), body: { devices: [] } }])
    render(<MobileAccessSection />)
    await screen.findByText('Mobile access off'); await act(async () => {})
    expect(screen.queryByText('Paired devices')).toBeNull()
    act(() => { cloudStore.apply(cloudView({ computers: [{ ...OFFICE, id: 'phone', phone: true }] })) })
    expect(screen.getByTestId('phones-in-cloud')).toBeInTheDocument()
  })

  it('does not take a list that did not open for an empty one, and tries again', async () => {
    const list: Handler = { match: (u) => u.endsWith('/devices'), ok: false, status: 500 }
    mockApi([{ match: (u) => u.endsWith('/status'), body: ON }, list])
    render(<MobileAccessSection />)
    expect(await screen.findByTestId('devices-unknown')).toHaveTextContent('The list of paired devices did not open.')
    expect(screen.queryByText('No devices paired yet.')).toBeNull()
    Object.assign(list, { ok: true, status: 200, body: { devices: [] } })
    fireEvent.click(within(screen.getByTestId('devices-unknown')).getByRole('button'))
    expect(await screen.findByText('No devices paired yet.')).toBeInTheDocument()
    expect(screen.queryByTestId('devices-unknown')).toBeNull()
  })

  it('reset identity rotates the cert after confirm', async () => {
    const ROT = { ...ON, certFingerprint: 'b'.repeat(64) }
    mockApi([
      { match: (u) => u.endsWith('/status'), body: ON },
      { match: (u) => u.endsWith('/devices'), body: { devices: [] } },
      { match: (u, m) => u.endsWith('/cert/rotate') && m === 'POST', body: ROT },
    ])
    render(<MobileAccessSection />)
    const reset = await screen.findByRole('button', { name: 'Reset' })
    fireEvent.click(reset)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Reset mobile identity?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }))
    await waitFor(() => expect(screen.getByText(/bbbbbbbb…bbbbbbbb/)).toBeInTheDocument())
  })
})
