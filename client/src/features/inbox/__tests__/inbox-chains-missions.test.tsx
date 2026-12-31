import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, type Location } from 'react-router-dom'
import i18n, { loadLanguage } from '../../../lib/i18n'

const h = vi.hoisted(() => ({
  desktop: { projects: [{ id: 'p1', name: 'Alpha' }], activeProjectId: 'p1' as string | null, setActiveProjectId: vi.fn() },
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: h.toast }))
vi.mock('../../../hooks/useDesktop', () => ({ useDesktop: () => h.desktop }))
vi.mock('../../../context/UiModeContext', () => ({ useUiMode: () => ({ uiMode: 'agent' }) }))

import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { OPEN_MISSION_EVENT } from '../../../lib/mission-events'
import { InboxProvider } from '../context/InboxContext'
import { InboxDialog } from '../components/InboxDialog'
import { inboxItemText } from '../lib/inbox-item-text'
import { attentionCategoryOf, primaryLabelKey, readInboxSnapshot, type InboxItem } from '../lib/inbox-model'
import { inboxAttentionCopy } from '../hooks/useInboxAttention'
import { inboxItemRunState } from '../lib/inbox-run-state'

const base = { projectId: 'p1', projectName: 'Alpha', detail: null, at: new Date(Date.now() - 60_000).toISOString(), version: 'v' }
const chainItem = (over: Partial<InboxItem> = {}): InboxItem => ({
  ...base, id: 'p1:chain:ch1', kind: 'chain', title: 'Checkout', detail: 'Pay with a card', action: 'open-chain', subjectId: 'ch1', conversationId: 'conv-9', specId: 4,
  chain: { id: 'ch1', name: 'Checkout', standing: 'stopped', current: 4, done: 1, total: 3 }, ...over,
})
const missionItem = (over: Partial<InboxItem> = {}): InboxItem => ({
  ...base, id: 'p1:mission:network:c1:1:network-wait:0', kind: 'mission', title: 'Ship the checkout', detail: "API Error: Can't reach the API server", action: 'open-mission',
  subjectId: 'network:c1:1:network-wait:0', conversationId: 'conv-1', card: { id: 'network:c1:1:network-wait:0', kind: 'network-wait', provider: 'claude' }, ...over,
})
const text = (item: InboxItem) => inboxItemText(item, i18n.t.bind(i18n))

describe('inbox model: chains and mission cards', () => {
  it('words a chain by why it waits, or by where it stands when the server says nothing', () => {
    expect(text(chainItem())).toEqual({ title: 'Checkout', kindLabel: 'Chain waiting on a stopped Spec', detail: 'Pay with a card' })
    const held = chainItem({ detail: null, chain: { ...chainItem().chain!, standing: 'held', heldReason: 'conflict' } })
    expect(text(held)).toMatchObject({ kindLabel: 'Chain held', detail: '1 of 3 Specs done' })
    expect(primaryLabelKey(chainItem())).toBe('actions.openChain')
    expect(inboxItemRunState(chainItem())).toBe('blocked')
    expect(inboxItemRunState(held)).toBe('paused')
    expect(attentionCategoryOf(chainItem())).toBe('failed')
  })

  it('says that a plan ended and is not merged, once for all of it, and opens the plan', async () => {
    const over = chainItem({ id: 'p1:finished:ch1', kind: 'finished', detail: null, version: 'finished:2026-12-26', chain: { id: 'ch1', name: 'Checkout', standing: 'done', done: 3, total: 3 } })
    expect(text(over)).toEqual({ title: 'Checkout', kindLabel: 'Plan finished', detail: '3 of 3 Specs done · not merged yet' })
    expect([primaryLabelKey(over), inboxItemRunState(over), attentionCategoryOf(over), inboxAttentionCopy(over).kind]).toEqual(['actions.openPlan', 'done', 'done', 'done'])
    // As the server sends it.
    const { items } = readInboxSnapshot({ items: [{ ...over, projectName: 'Alpha' }], projects: [], generatedAt: '' })
    expect(items).toEqual([expect.objectContaining({ kind: 'finished', chain: over.chain })])
    await loadLanguage('es')
    expect(inboxItemText(over, i18n.getFixedT('es'))).toEqual({ title: 'Checkout', kindLabel: 'Plan terminado', detail: '3 de 3 Specs hechas · sin fusionar todavía' })
  })

  it('words a mission that stopped waiting for its network, in the person\'s language', async () => {
    // Never the CLI's own words, which are in English.
    expect(text(missionItem())).toEqual({ title: 'Ship the checkout', kindLabel: 'Connection lost · waiting for you', detail: 'Waiting ended. Retry when the network is back.' })
    expect(primaryLabelKey(missionItem())).toBe('actions.openMission')
    expect(attentionCategoryOf(missionItem())).toBe('question')
    await loadLanguage('es')
    expect(inboxItemText(chainItem(), i18n.getFixedT('es'))).toMatchObject({ title: 'Checkout', kindLabel: 'Cadena a la espera de una Spec parada' })
    expect(inboxItemText(missionItem(), i18n.getFixedT('es')).detail).toBe('La espera terminó. Reintenta cuando vuelva la red.')
  })
})

describe('inbox panel: chains and mission cards', () => {
  let loc: Location
  let fetchMock: ReturnType<typeof vi.fn>
  function Probe() { loc = useLocation(); return null }
  const ws = { registerHandler: () => {}, unregisterHandler: () => {}, connectionStatus: 'connected' as const }
  const mount = () => render(
    <MemoryRouter initialEntries={['/?inbox=1']}>
      <SharedWebSocketContext.Provider value={ws as never}><InboxProvider><InboxDialog /><Probe /></InboxProvider></SharedWebSocketContext.Provider>
    </MemoryRouter>,
  )
  let items: InboxItem[]
  const requests: string[] = []
  const listener = (event: Event) => { requests.push((event as CustomEvent<{ conversationId: string }>).detail.conversationId) }

  beforeEach(() => {
    localStorage.clear()
    requests.length = 0
    h.toast.success.mockClear(); h.toast.error.mockClear()
    items = [chainItem(), missionItem()]
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/inbox')) return { ok: true, status: 200, json: async () => ({ items, projects: [], generatedAt: '' }) }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    global.fetch = fetchMock as never
  })

  const openRow = async (id: string): Promise<HTMLElement> => {
    const row = (await screen.findAllByTestId('inbox-row')).find((r) => r.getAttribute('data-item-id') === id)!
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    return row
  }

  it('Open chain opens the mission that holds the chain\'s plan and closes the inbox, calling nothing', async () => {
    window.addEventListener(OPEN_MISSION_EVENT, listener)
    try {
      mount()
      const row = await openRow('p1:chain:ch1')
      expect(row).toHaveTextContent('Pay with a card')
      expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Open chain')
      await waitFor(() => expect(requests).toEqual(['conv-9']))
      await waitFor(() => expect(loc.search).not.toContain('inbox'))
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/projects/'))).toBe(false)
    } finally {
      window.removeEventListener(OPEN_MISSION_EVENT, listener)
    }
  })

  it('an Intent, or a plan, opens its card where it was defined, and is never agreed to from the list', async () => {
    window.addEventListener(OPEN_MISSION_EVENT, listener)
    try {
      items = [chainItem({ id: 'p1:intent:ch1', kind: 'intent', title: 'Customers', detail: null, chain: null, specId: null, intent: { asks: 0 } })]
      mount()
      const row = await openRow('p1:intent:ch1')
      expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Open plan')
      await waitFor(() => expect(requests).toEqual(['conv-9']))
      await waitFor(() => expect(loc.search).not.toContain('inbox'))
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/projects/'))).toBe(false)
    } finally {
      window.removeEventListener(OPEN_MISSION_EVENT, listener)
    }
  })
  it('an Intent opens over the mission that defines it', async () => {
    items = [chainItem({ id: 'p1:intent:7', kind: 'intent', title: 'Export the customers', detail: null, chain: null, action: 'open-spec', specId: 7, intent: { asks: 1 } })]
    mount()
    const row = await openRow('p1:intent:7')
    expect(row).toHaveTextContent('One question waits for you')
    expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Open Intent')
    await waitFor(() => expect(`${loc.pathname}${loc.search}`).toBe('/?mission=conv-9&spec=7'))
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/projects/'))).toBe(false)
  })

  it('a chain no mission holds opens the Spec it waits on', async () => {
    items = [chainItem({ conversationId: null })]
    mount()
    await openRow('p1:chain:ch1')
    await waitFor(() => expect(`${loc.pathname}${loc.search}`).toBe('/?spec=4'))
  })

  it('Open mission asks the missions feature to open it and closes the inbox', async () => {
    window.addEventListener(OPEN_MISSION_EVENT, listener)
    try {
      mount()
      const row = await openRow('p1:mission:network:c1:1:network-wait:0')
      expect(row).toHaveTextContent('Connection lost · waiting for you')
      // In the words of its card, never the provider's own error.
      expect(row).toHaveTextContent('Waiting ended. Retry when the network is back.')
      expect(row).not.toHaveTextContent('API Error')
      expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Open mission')
      await waitFor(() => expect(requests).toEqual(['conv-1']))
      await waitFor(() => expect(loc.search).not.toContain('inbox'))
    } finally {
      window.removeEventListener(OPEN_MISSION_EVENT, listener)
    }
  })
})
