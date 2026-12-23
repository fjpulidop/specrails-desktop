import { useLocation } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '../../../../test-utils'
import AnalyticsPage from '../AnalyticsPage'

// The page with its real cards: what is checked is what the person reads.
vi.mock('../../../../lib/api', async (original) => ({ ...await original<object>(), getApiBase: () => '/api/projects/shop' }))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({ useAvailableProviders: () => ({ available: {}, availableIds: [], issues: {}, launchDescriptors: {}, labels: {}, loading: false }) }))
vi.mock('../../../../hooks/useDesktop', () => ({ projectProviders: () => ['claude'], useDesktop: () => ({ activeProjectId: 'shop', projects: [] }) }))
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
vi.mock('../../components/BudgetCard', () => ({ BudgetCard: () => null }))
vi.mock('../../components/CostScatter', () => ({ CostScatter: () => null }))

const spent = (costUsd: number, count = 1) => ({ costUsd, estimatedCostUsd: 0, count, unpricedCount: 0, tokens: 0 })
const none = { implementation: 0, missions: 0, specs: 0, code: 0, support: 0 }
const mine = {
  summary: { totalCostUsd: 4, totalEstimatedCostUsd: 0, totalRuns: 2, failureRate: 0, prevTotalCostUsd: 0, deltaPct: null, avgCostPerRun: 2, pricedRuns: 2, unpricedRuns: 0 },
  bySurface: [], scatter: [], topTickets: [], trackingStartedAt: '2026-10-04T10:00:00.000Z', rangeFrom: '', rangeTo: '',
  byCategory: [{ category: 'implementation', ...spent(4, 2), surfaces: [{ surface: 'job', costUsd: 4, count: 2, tokens: 0 }] }],
  byProvider: [{ provider: 'claude', count: 2, costUsd: 4, estimatedCostUsd: 0, pricedCount: 2, unpricedCount: 0 }],
  byModel: [{ provider: 'claude', model: 'opus', count: 2, costUsd: 4, estimatedCostUsd: 0 }],
  dailyTimeline: [{ date: '2026-10-04', jobsCostUsd: 4, quickCostUsd: 0, exploreCostUsd: 0, aiEditCostUsd: 0, totalCostUsd: 4, byCategory: { ...none, implementation: 4 } }],
}
const elsewhere = {
  ...spent(9, 6), prev: spent(0, 0),
  computers: [{ id: 'b', name: 'Tower', ...spent(6, 3) }, { id: 'c', name: '', ...spent(2, 2) }, { id: 'a', name: 'Laptop', here: true, ...spent(1) }],
  byDay: [{ date: '2026-10-04', ...spent(9, 6), byCategory: { ...none, implementation: 9 } }],
  byCategory: [{ category: 'implementation', ...spent(9, 6) }],
  byProvider: [{ provider: 'codex', ...spent(9, 6) }], byModel: [{ provider: 'codex', model: 'gpt', ...spent(9, 6) }],
}
let answer: object
const Address = () => <output data-testid="address">{useLocation().search}</output>
const show = (route = '/') => render(<><AnalyticsPage /><Address /></>, { route })

beforeEach(() => {
  answer = { ...mine, elsewhere }
  global.fetch = vi.fn(async (input: RequestInfo | URL) => ({ ok: true, json: async () => String(input).includes('/spending') ? answer : String(input).includes('/invocations') ? { rows: [], total: 0, truncated: false, totalAvailable: 0 } : {} })) as never
})

describe('the analytics of a project that several computers work on', () => {
  it('shows the total of all of them, and how much is of each one', async () => {
    show()
    const computers = await screen.findByTestId('spend-by-computer')
    expect(screen.getByTestId('hero-total')).toHaveTextContent('$13.00')
    expect(within(computers).getAllByTestId('spend-of-computer').map((item) => item.textContent)).toEqual([
      'This computer$4.00', 'Tower$6.00', 'Another computer$2.00', expect.stringMatching(/^This computer, before.*\$1\.00$/),
    ])
    expect(screen.getByTestId('breakdown-cost-implementation')).toHaveTextContent('$13.00')
    expect(screen.getByTestId('computers-only-here')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('breakdown-toggle-implementation'))
    expect(screen.getByTestId('breakdown-elsewhere-implementation')).toHaveTextContent('Other computers')
    expect(screen.getByTestId('breakdown-elsewhere-implementation')).toHaveTextContent('$9.00')
  })

  it('shows only this one when asked, and remembers it as the other filters', async () => {
    show()
    await userEvent.click(await screen.findByTestId('computers-here'))
    expect(screen.getByTestId('hero-total')).toHaveTextContent('$4.00')
    expect(screen.getByTestId('breakdown-cost-implementation')).toHaveTextContent('$4.00')
    expect(screen.queryByTestId('spend-by-computer')).not.toBeInTheDocument()
    expect(screen.queryByTestId('computers-only-here')).not.toBeInTheDocument()
    expect(screen.getByTestId('address')).toHaveTextContent('computers=here')
    await userEvent.click(screen.getByTestId('computers-all'))
    expect(screen.getByTestId('hero-total')).toHaveTextContent('$13.00')
    expect(screen.getByTestId('address')).not.toHaveTextContent('computers')
  })

  it('opens as it was left', async () => {
    show('/?computers=here')
    expect(await screen.findByTestId('hero-total')).toHaveTextContent('$4.00')
    expect(screen.getByTestId('computers-here')).toHaveAttribute('aria-pressed', 'true')
  })

  it('does not speak of other computers when what is missing here was spent on this one', async () => {
    answer = { ...mine, elsewhere: { ...elsewhere, computers: [{ id: 'a', name: 'Laptop', here: true, ...spent(9, 6) }] } }
    show()
    await userEvent.click(await screen.findByTestId('breakdown-toggle-implementation'))
    expect(screen.getByTestId('breakdown-elsewhere-implementation')).toHaveTextContent('This computer, before')
    expect(screen.queryByTestId('computers-only-here')).not.toBeInTheDocument()
  })

  it('compares with what everybody spent before, also when nobody else spends now', async () => {
    const none = { ...spent(0, 0), computers: [], byDay: [], byCategory: [], byProvider: [], byModel: [] }
    answer = { ...mine, summary: { ...mine.summary, prevTotalCostUsd: 2, deltaPct: 100 }, elsewhere: { ...none, prev: spent(38) } }
    show()
    expect(await screen.findByTestId('hero-total')).toHaveTextContent('$4.00')
    expect(screen.getByText(/^90% vs/)).toBeInTheDocument()
    // Everything in the page is of this computer: there is nothing to tell apart, except in the comparison.
    for (const id of ['spend-by-computer', 'computers-only-here', 'computers-left-out']) expect(screen.queryByTestId(id), id).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId('computers-here'))
    expect(screen.getByText(/^100% vs/)).toBeInTheDocument()
  })

  it('is the page of always when nobody else spent anything', async () => {
    answer = mine
    show()
    expect(await screen.findByTestId('hero-total')).toHaveTextContent('$4.00')
    for (const id of ['spend-by-computer', 'computers-all', 'computers-only-here', 'computers-left-out']) expect(screen.queryByTestId(id), id).not.toBeInTheDocument()
  })

  it('says that it is only of this computer when the filters cannot be asked of the others', async () => {
    answer = { ...mine, elsewhereLeftOut: true }
    show()
    expect(await screen.findByTestId('computers-left-out')).toHaveTextContent('only what this computer spent')
    expect(screen.getByTestId('hero-total')).toHaveTextContent('$4.00')
    expect(screen.queryByTestId('computers-all')).not.toBeInTheDocument()
  })
})
