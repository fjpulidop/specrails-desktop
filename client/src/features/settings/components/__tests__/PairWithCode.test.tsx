import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

import { PairWebCompanionModal } from '../PairWebCompanionModal'
import { PairWithCode, inHalves, type PairCodeState } from '../PairWithCode'

const WAITING: PairCodeState = { status: 'waiting', code: 'K7M29QXA', expiresAt: new Date(Date.now() + 180_000).toISOString(), device: null }
const CONFIRM: PairCodeState = { status: 'confirm', code: null, expiresAt: new Date(Date.now() + 120_000).toISOString(), device: { name: 'iPhone de Javi', platform: 'ios', check: '4821' } }
const ended = (status: PairCodeState['status']): PairCodeState => ({ status, code: null, expiresAt: null, device: null })

/** Desktop's pairing endpoints: `state` is what GET answers; POSTs are recorded and may move it. */
function desktop(initial: PairCodeState, on: Partial<Record<'start' | 'approve' | 'cancel', () => PairCodeState | { error: string }>> = {}) {
  const calls: string[] = []
  const server = { state: initial, calls }
  global.fetch = vi.fn(async (url: unknown, opts?: { method?: string }) => {
    const path = String(url).replace('/api/mobile/pair-code', '') || '/'
    const method = (opts?.method ?? 'GET').toUpperCase()
    if (method === 'POST') calls.push(path)
    const action = path.slice(1) as 'start' | 'approve' | 'cancel'
    const result = method === 'POST' ? (on[action]?.() ?? server.state) : server.state
    if ('error' in result) return { ok: false, status: 409, json: async () => result } as Response
    server.state = result
    return { ok: true, status: 200, json: async () => result } as Response
  }) as never
  return server
}

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { vi.useRealTimers() })

describe('PairWithCode', () => {
  it('splits codes in two halves', () => {
    expect(inHalves('K7M29QXA')).toBe('K7M2 9QXA')
    expect(inHalves('4821')).toBe('48 21')
  })

  it('asks for a code on opening and shows it, readable digit by digit', async () => {
    const server = desktop(WAITING)
    render(<PairWithCode onPaired={vi.fn()} onDone={vi.fn()} />)
    expect(await screen.findByText('K7M2 9QXA')).toBeTruthy()
    expect(screen.getByLabelText('Pairing code: K 7 M 2 9 Q X A')).toBeTruthy()
    expect(screen.getByText(/Valid for [23]:\d\d/)).toBeTruthy()
    expect(server.calls).toEqual(['/start'])
  })

  it('shows who asks to pair with the check number, and pairs when confirmed', async () => {
    const server = desktop(WAITING, { approve: () => ended('paired') })
    const onPaired = vi.fn()
    const onDone = vi.fn()
    render(<PairWithCode onPaired={onPaired} onDone={onDone} />)
    await screen.findByText('K7M2 9QXA')
    server.state = CONFIRM
    expect(await screen.findByText('“iPhone de Javi” wants to pair', {}, { timeout: 3000 })).toBeTruthy()
    expect(screen.getByText('48 21')).toBeTruthy()
    expect(screen.getByLabelText('Check number: 4 8 2 1')).toBeTruthy()
    // The code is spent: it is no longer on screen.
    expect(screen.queryByText('K7M2 9QXA')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Pair' }))
    expect(await screen.findByText('✓ Paired')).toBeTruthy()
    expect(server.calls).toEqual(['/start', '/approve'])
    await waitFor(() => expect(onDone).toHaveBeenCalled(), { timeout: 3000 })
    expect(onPaired).toHaveBeenCalled()
  })

  it('closes after pairing even when the owner passes new callbacks on every render, refreshing the list twice and no more', async () => {
    desktop(CONFIRM, { start: () => CONFIRM, approve: () => ended('paired') })
    const refreshed = vi.fn()
    const closed = vi.fn()
    // As Settings does: refreshing the device list re-renders it, with new functions.
    function Owner() {
      const [, setTick] = useState(0)
      return <PairWithCode onPaired={() => { refreshed(); setTick((n) => n + 1) }} onDone={() => closed()} />
    }
    render(<Owner />)
    fireEvent.click(await screen.findByRole('button', { name: 'Pair' }))
    await waitFor(() => expect(closed).toHaveBeenCalledOnce(), { timeout: 3000 })
    expect(refreshed).toHaveBeenCalledTimes(2)
  })

  it('declining says nothing was paired and offers a new code', async () => {
    const server = desktop(CONFIRM, { start: () => CONFIRM, cancel: () => ended('denied') })
    render(<PairWithCode onPaired={vi.fn()} onDone={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }))
    expect(await screen.findByText('Pairing declined. Nothing was paired.')).toBeTruthy()
    expect(server.calls).toEqual(['/start', '/cancel'])
    expect(screen.getByRole('button', { name: 'New code' })).toBeTruthy()
  })

  it('an expired code offers a new one', async () => {
    let n = 0
    const server = desktop(WAITING, { start: () => (n++ === 0 ? WAITING : { ...WAITING, code: 'ZZZZ2222' }) })
    render(<PairWithCode onPaired={vi.fn()} onDone={vi.fn()} />)
    await screen.findByText('K7M2 9QXA')
    server.state = ended('expired')
    expect(await screen.findByText('The code expired. Get a new one to pair.', {}, { timeout: 3000 })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'New code' }))
    expect(await screen.findByText('ZZZZ 2222')).toBeTruthy()
  })

  it('says why pairing cannot start, and lets the person try again', async () => {
    let fail = true
    desktop(WAITING, { start: () => (fail ? { error: 'Enable mobile access first' } : WAITING) })
    render(<PairWithCode onPaired={vi.fn()} onDone={vi.fn()} />)
    expect((await screen.findByRole('alert')).textContent).toContain('Enable mobile access first')
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'New code' }))
    expect(await screen.findByText('K7M2 9QXA')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('closing withdraws a code in course, and leaves a finished pairing alone', async () => {
    const server = desktop(WAITING)
    const first = render(<PairWithCode onPaired={vi.fn()} onDone={vi.fn()} />)
    await screen.findByText('K7M2 9QXA')
    first.unmount()
    await waitFor(() => expect(server.calls).toEqual(['/start', '/cancel']))

    const done = desktop(ended('expired'), { start: () => ended('expired') })
    const second = render(<PairWithCode onPaired={vi.fn()} onDone={vi.fn()} />)
    await screen.findByText('The code expired. Get a new one to pair.')
    second.unmount()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(done.calls).toEqual(['/start'])
  })
})

describe('PairWebCompanionModal', () => {
  it('opens on the QR as before, and the short code is one tap away', async () => {
    const calls: string[] = []
    global.fetch = vi.fn(async (url: unknown, opts?: { method?: string }) => {
      const u = String(url)
      if ((opts?.method ?? 'GET') === 'POST') calls.push(u)
      if (u.includes('/pair-code')) return { ok: true, status: 200, json: async () => WAITING } as Response
      return { ok: true, status: 200, json: async () => ({ sdp: 'v=0', secret: 's', hubName: 'Mac', hubInstanceId: 'i' }) } as Response
    }) as never
    render(<PairWebCompanionModal open onClose={vi.fn()} onPaired={vi.fn()} />)
    expect(await screen.findByRole('button', { name: "Scan phone's code" })).toBeTruthy()
    expect(screen.getByText('Open specrails.dev/companion-app on your phone, then scan this code with it.')).toBeTruthy()
    // No code is made, and nothing reaches the mailbox, until the person asks for one.
    expect(calls).toEqual(['/api/mobile/webrtc/offer'])
    // The long code to copy by hand is gone: the short one replaces it.
    expect(screen.queryByText('Copy code')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Pair with a code instead' }))
    expect(await screen.findByText('K7M2 9QXA')).toBeTruthy()
    expect(calls).toContain('/api/mobile/pair-code/start')
    // Going back to the QR withdraws the code.
    fireEvent.click(screen.getByRole('button', { name: 'Pair with a QR code instead' }))
    await waitFor(() => expect(calls).toContain('/api/mobile/pair-code/cancel'))
  })
})
