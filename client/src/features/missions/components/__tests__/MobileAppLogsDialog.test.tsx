import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { MobileAppLogsDialog } from '../MobileAppLogsDialog'
import type { AppLogEntry, AppLogPage } from '../../lib/mobile-app-logs'

const entry = (i: number, over: Partial<AppLogEntry> = {}): AppLogEntry => ({ i, t: new Date(2026, 10, 29, 12, 0, i).getTime(), l: 'notice', tag: 'com.shop:cart', pid: 42, tid: 7, m: `line ${i}`, own: true, ...over })
const LOG: AppLogEntry[] = [
  entry(0, { k: 'marker', tag: 'Specrails', m: 'App started (pid 42)' }),
  entry(1, { m: 'Cart loaded' }),
  entry(2, { l: 'error', m: 'Payment failed: card declined' }),
  entry(3, { l: 'debug', m: 'Retrying payment' }),
  entry(4, { l: 'fault', k: 'crash', tag: 'Specrails', m: 'App crashed (pid 42): EXC_BREAKPOINT (SIGTRAP) — Fatal error: Index out of range' }),
]
const session = {
  sessionId: 's1', runId: 'r1', platform: 'ios' as const, deviceId: 'U1', deviceName: 'iPhone 17 Pro', app: { id: 'com.shop', name: 'Shop' },
  startedAt: 0, endedAt: null, endReason: null, truncated: false, live: false,
  crash: { at: 4, title: 'EXC_BREAKPOINT (SIGTRAP)', reason: 'Fatal error: Index out of range', entry: 4, frames: [{ text: 'libswiftCore.dylib  _assertionFailure + 236', own: false }, { text: 'Shop.debug.dylib  CartView.total() (CartView.swift:23)', own: true }] },
}
const requests: URLSearchParams[] = []

beforeEach(() => {
  requests.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const params = new URL(url, 'http://x').searchParams
    requests.push(params)
    const levels = params.get('levels')?.split(',')
    const query = params.get('query')?.toLowerCase()
    if (params.get('regex') === '1' && query === '(') return new Response(JSON.stringify({ error: 'Invalid regular expression: Unterminated group' }), { status: 400 })
    const entries = LOG.filter((line) => line.k || ((!levels || levels.includes(line.l)) && (!query || line.m.toLowerCase().includes(query))))
    const page: AppLogPage = { session, counts: { debug: 1, info: 0, notice: 1, warning: 0, error: 1, fault: 0 }, tags: [{ tag: 'com.shop:cart', count: 3 }], matched: entries.length, entries, hasBefore: false, hasAfter: false, first: 0, next: 5 }
    return new Response(JSON.stringify(page), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('[spec:mobile-app-logs/log-explorer] app log explorer', () => {
  it('shows the session, its lines, markers, level counts and the crash with the app\'s frames marked', async () => {
    render(<MobileAppLogsDialog projectId="p1" sessionId="s1" onClose={() => {}} />)
    expect(await screen.findByText('Payment failed: card declined')).toBeInTheDocument()
    expect(screen.getByText('Shop on iPhone 17 Pro')).toBeInTheDocument()
    expect(screen.getByTestId('mobile-app-logs-status')).toHaveAttribute('data-status', 'crashed')
    expect(screen.getAllByTestId('mobile-app-logs-marker').map((marker) => marker.getAttribute('data-kind'))).toEqual(['marker', 'crash'])
    expect(screen.getByTestId('mobile-app-logs-level-error')).toHaveTextContent('Error1')
    const crash = screen.getByTestId('mobile-app-logs-crash')
    expect(crash).toHaveTextContent('Fatal error: Index out of range')
    expect(crash.querySelector('[data-own]')).toHaveTextContent('CartView.total() (CartView.swift:23)')
    expect(requests[0]!.get('scope')).toBe('app')
  })

  it('filters by level (option-click: only that one) and by text, highlighting the match', async () => {
    render(<MobileAppLogsDialog projectId="p1" sessionId="s1" onClose={() => {}} />)
    await screen.findByText('Cart loaded')
    fireEvent.click(screen.getByTestId('mobile-app-logs-level-error'), { altKey: true })
    await waitFor(() => expect(requests.at(-1)!.get('levels')).toBe('error'))
    await waitFor(() => expect(screen.queryByText('Cart loaded')).toBeNull())
    expect(screen.getByTestId('mobile-app-logs-clear')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('mobile-app-logs-search'), { target: { value: 'declined' } })
    await waitFor(() => expect(requests.at(-1)!.get('query')).toBe('declined'))
    await waitFor(() => expect(document.querySelector('mark')).toHaveTextContent('declined'))
  })

  it('says what is wrong with a regular expression', async () => {
    render(<MobileAppLogsDialog projectId="p1" sessionId="s1" onClose={() => {}} />)
    await screen.findByText('Cart loaded')
    fireEvent.click(screen.getByTestId('mobile-app-logs-regex'))
    fireEvent.change(screen.getByTestId('mobile-app-logs-search'), { target: { value: '(' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('That regular expression is not valid: Unterminated group')
  })

  it('opens an entry and shows it in context with the filters cleared', async () => {
    render(<MobileAppLogsDialog projectId="p1" sessionId="s1" onClose={() => {}} />)
    fireEvent.click((await screen.findByText('Payment failed: card declined')).closest('[role="button"]')!)
    expect(screen.getByText('Error · pid 42 · thread 7')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Show in context'))
    await waitFor(() => expect(requests.at(-1)!.get('around')).toBe('2'))
    expect(requests.at(-1)!.get('scope')).toBe('all')
    expect(requests.at(-1)!.get('levels')).toBeNull()
  })

  it('jumps to the crash from its banner', async () => {
    render(<MobileAppLogsDialog projectId="p1" sessionId="s1" onClose={() => {}} />)
    fireEvent.click(await screen.findByTestId('mobile-app-logs-crash-jump'))
    await waitFor(() => expect(requests.at(-1)!.get('around')).toBe('4'))
  })
})

describe('[spec:mobile-app-logs/console-capture] capturing print() from the explorer', () => {
  it('offers it on a live iOS log and asks the server to relaunch with the console', async () => {
    const posts: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { posts.push(url.replace(/^.*\/api/, '/api')); return new Response(JSON.stringify({ capturing: true }), { status: 200 }) }
      const page: AppLogPage = { session: { ...session, live: true, crash: null, consoleSince: null }, counts: { debug: 0, info: 0, notice: 1, warning: 0, error: 0, fault: 0 }, tags: [], matched: 1, entries: [LOG[1]!], hasBefore: false, hasAfter: false, first: 0, next: 1 }
      return new Response(JSON.stringify(page), { status: 200 })
    }))
    render(<MobileAppLogsDialog projectId="p1" sessionId="s1" onClose={() => {}} />)
    fireEvent.click(await screen.findByTestId('mobile-app-logs-capture-console'))
    await waitFor(() => expect(posts).toEqual(['/api/projects/p1/mobile-test/logs/s1/console']))
  })
})
