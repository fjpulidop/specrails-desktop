import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { IntentSpecLine } from '../components/IntentSpecLine'
import { specStatusLines, type IntentSpecHealth, type IntentSpecStatus } from '../lib/intent-api'

const health = (over: Partial<IntentSpecHealth> = {}): IntentSpecHealth => ({
  change: 'dunes', adopted: false,
  files: { changed: 40, explained: 39, unexplained: ['docs/NOTES.md'] },
  decisions: { total: 12, accounted: 10, missing: [{ id: 'D-004', text: 'gates do not save' }, { id: 'D-009', text: 'bats take turns' }] },
  requirements: { added: 6, modified: 2, touched: 8, tagged: 5, untested: [{ id: 'route/gates', name: 'Gates' }, { id: 'route/bats', name: 'Bats' }, { id: 'cart/ride', name: 'Ride' }], unknownTags: 0 },
  ...over,
})
const status = (over: Partial<IntentSpecStatus> = {}): IntentSpecStatus => ({ enabled: true, state: 'current', step: { ref: 'step:game/a', state: 'integrated', at: '2026-12-14T10:00:00.000Z' }, syncedAt: '2026-12-14T10:02:00.000Z', health: health(), ...over })
const clean = health({ files: { changed: 4, explained: 4, unexplained: [] }, decisions: { total: 2, accounted: 2, missing: [] }, requirements: { added: 2, modified: 0, touched: 2, tagged: 2, untested: [], unknownTags: 0 } })

describe('specStatusLines', () => {
  it('says nothing for an Intent whose spec Specrails does not keep and that never synced', () => {
    expect(specStatusLines(null)).toEqual({ headline: null, misses: [], canSync: false })
    expect(specStatusLines(status({ enabled: false, state: 'never', step: null, syncedAt: null, health: null }))).toEqual({ headline: null, misses: [], canSync: false })
  })

  it('names the state: not synced yet, syncing (no second sync), failed, synced', () => {
    expect(specStatusLines(status({ state: 'never', step: null, health: null }))).toEqual({ headline: { key: 'never' }, misses: [], canSync: true })
    expect(specStatusLines(status({ state: 'syncing' }))).toEqual({ headline: { key: 'syncing' }, misses: [], canSync: false })
    expect(specStatusLines(status({ state: 'failed', health: null })).headline).toEqual({ key: 'failed' })
    expect(specStatusLines(status({ health: null })).headline).toEqual({ key: 'currentUnknown' })
    // A sync done with the helper off afterwards still shows what it left.
    expect(specStatusLines(status({ enabled: false })).headline).toEqual({ key: 'currentTested', values: { tagged: 5, count: 8 } })
  })

  it('counts what the spec still misses, and only what is missing', () => {
    expect(specStatusLines(status()).misses).toEqual([{ key: 'missUntested', count: 3 }, { key: 'missDecisions', count: 2 }, { key: 'missFiles', count: 1 }])
    expect(specStatusLines(status({ health: clean }))).toEqual({ headline: { key: 'currentTested', values: { tagged: 2, count: 2 } }, misses: [], canSync: true })
    // No trace on this Core: requirements are counted, never called tested.
    const untraced = health({ requirements: { added: 6, modified: 2, touched: null, tagged: null, untested: [], unknownTags: null } })
    expect(specStatusLines(status({ health: untraced })).headline).toEqual({ key: 'currentRequirements', values: { count: 8 } })
  })
})

describe('IntentSpecLine', () => {
  let answers: { spec: IntentSpecStatus; sync?: IntentSpecStatus }
  let calls: Array<{ url: string; method: string }>
  const respond = (body: unknown): Response => ({ ok: true, status: 200, json: async () => body, clone() { return this } }) as unknown as Response

  beforeEach(() => {
    calls = []
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input), method = init?.method ?? 'GET'
      calls.push({ url, method })
      if (url.endsWith('/flow/f1/spec-sync')) return respond({ started: true, step: 'step:game/b', spec: answers.sync })
      if (url.endsWith('/flow/f1/spec')) return respond({ spec: answers.spec })
      return respond({})
    })
  })

  it('renders nothing while the spec is not kept: the card is as it was', async () => {
    answers = { spec: status({ enabled: false, state: 'never', step: null, syncedAt: null, health: null }) }
    const { container } = render(<IntentSpecLine projectId="p1" flowId="f1" />)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(container).toBeEmptyDOMElement()
  })

  it('shows how many requirements a tagged test claims and what is still missing', async () => {
    answers = { spec: status() }
    render(<IntentSpecLine projectId="p1" flowId="f1" />)
    expect(await screen.findByTestId('flow-hand-off-spec-headline')).toHaveTextContent('Spec: synced, 5 of 8 requirements have a tagged test')
    expect(screen.getByTestId('flow-hand-off-spec-misses')).toHaveTextContent('Still missing: 3 requirements with no test · 2 decisions not recorded · 1 changed file not explained')
  })

  it('brings the spec up to date on request and follows the sync without offering a second one', async () => {
    answers = { spec: status({ health: clean }), sync: status({ state: 'syncing', health: clean }) }
    render(<IntentSpecLine projectId="p1" flowId="f1" />)
    fireEvent.click(await screen.findByTestId('flow-hand-off-spec-sync'))
    await waitFor(() => expect(screen.getByTestId('flow-hand-off-spec-headline')).toHaveTextContent('Spec: being brought up to date'))
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.url)).toEqual([expect.stringContaining('/api/projects/p1/flow/f1/spec-sync')])
    expect(screen.queryByTestId('flow-hand-off-spec-sync')).toBeNull()
    expect(screen.queryByTestId('flow-hand-off-spec-misses')).toBeNull()
  })

  it('follows a sync Specrails started by itself: the socket message of this Intent replaces what the card shows', async () => {
    answers = { spec: status({ health: clean }) }
    const handlers = new Map<string, (message: unknown) => void>()
    const socket = { registerHandler: (id: string, fn: (message: unknown) => void) => { handlers.set(id, fn) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' as const }
    const { unmount } = render(<SharedWebSocketContext.Provider value={socket as never}><IntentSpecLine projectId="p1" flowId="f1" /></SharedWebSocketContext.Provider>)
    expect(await screen.findByTestId('flow-hand-off-spec-headline')).toHaveTextContent('2 of 2 requirements')
    const send = (message: unknown) => act(() => { for (const handler of handlers.values()) handler(message) })
    send({ type: 'flow.spec', projectId: 'p1', flowId: 'other', spec: status({ state: 'syncing' }) })
    send({ type: 'flow.spec', projectId: 'p2', flowId: 'f1', spec: status({ state: 'syncing' }) })
    expect(screen.getByTestId('flow-hand-off-spec-headline')).toHaveTextContent('2 of 2 requirements')
    send({ type: 'flow.spec', projectId: 'p1', flowId: 'f1', spec: status() })
    expect(screen.getByTestId('flow-hand-off-spec-headline')).toHaveTextContent('5 of 8 requirements')
    unmount()
    expect(handlers.size).toBe(0)
  })

  it('a status that cannot be read leaves the card alone', async () => {
    vi.mocked(fetch).mockImplementation(async () => { throw new Error('offline') })
    const { container } = render(<IntentSpecLine projectId="p1" flowId="f1" />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
