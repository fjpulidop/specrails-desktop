import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { MobileLiveReloadRows } from '../MobileLiveReloadRows'
import { emitLiveReload, type LiveReloadDevice } from '../../lib/mobile-live-reload'

const device = (over: Partial<LiveReloadDevice> = {}): LiveReloadDevice => ({
  projectId: 'p1', runId: 'r1', platform: 'ios', deviceId: 'U1', deviceName: 'iPhone 17', mode: 'hot-reload', state: 'ready', onSave: true, detail: null, last: null, ...over,
})

const requests: Array<{ method: string; url: string; body: unknown }> = []
beforeEach(() => {
  requests.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ method: init?.method ?? 'GET', url: url.replace(/^.*\/api/, '/api'), body: init?.body ? JSON.parse(String(init.body)) : null })
    if (init?.method === 'POST') return new Response(JSON.stringify({ outcome: { ok: true, kind: 'hot-restart', trigger: 'request', at: 1, ms: 900, summary: 'Restarted', errors: [] } }), { status: 200 })
    return new Response(JSON.stringify({ devices: [device()] }), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('[spec:mobile-live-reload/live-reload-card] live reload under the run card', () => {
  it('shows how edits reach the app and applies them on request', async () => {
    render(<MobileLiveReloadRows projectId="p1" runId="r1" />)
    const row = await screen.findByTestId('agent-mobile-live-reload-ios')
    expect(row).toHaveTextContent('Hot reload')
    expect(row).toHaveTextContent('saved files apply by themselves')
    fireEvent.click(screen.getByTestId('agent-mobile-live-reload-restart-ios'))
    await waitFor(() => expect(requests.find((request) => request.method === 'POST')).toMatchObject({ url: '/api/projects/p1/mobile-test/runs/r1/reload', body: { platform: 'ios', full: true } }))
  })

  it('follows the server: a failed reload shows its compile errors; other runs are ignored', async () => {
    render(<MobileLiveReloadRows projectId="p1" runId="r1" />)
    await screen.findByTestId('agent-mobile-live-reload-ios')
    act(() => {
      emitLiveReload(device({ runId: 'other', state: 'unavailable' }))
      emitLiveReload(device({ last: { ok: false, kind: 'hot-reload', trigger: 'save', at: 1, ms: 300, summary: 'The edit does not compile (1 error); the app keeps running the previous code.', errors: ['lib/main.dart:3:1: Error: Expected a declaration'] } }))
    })
    expect(screen.getByTestId('agent-mobile-live-reload-ios')).toHaveAttribute('data-state', 'ready')
    expect(screen.getByTestId('agent-mobile-live-reload-last')).toHaveTextContent('Not applied: The edit does not compile')
    expect(screen.getByText(/lib\/main\.dart:3:1/)).toBeInTheDocument()
  })

  it('renders nothing for a run nothing follows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ devices: [] }), { status: 200 })))
    const { container } = render(<MobileLiveReloadRows projectId="p1" runId="r1" />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
