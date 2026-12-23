import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent } from '@testing-library/react'
import { render } from '../../../../test-utils'
import { Dialog, DialogContent } from '../../../../components/ui/dialog'

/** Matches a CostValue estimate (`~` + amount + sr-only "estimated"). */
const estimatedCost = (amount: string) => (_content: string, el: Element | null) =>
  !!el && el.getAttribute('title') != null && el.classList.contains('num')
  && (el.textContent ?? '').replace(/\s*estimated$/, '') === `~${amount}`

// Mock recharts
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Line: () => null,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}))

// Mock useSharedWebSocket — capture the registered handler so tests can drive
// the app-level refetch triggers (MED-11).
const wsMock = vi.hoisted(() => {
  let handler: ((msg: unknown) => void) | null = null
  return {
    register: (_id: string, fn: (msg: unknown) => void) => { handler = fn },
    unregister: () => {},
    emit: (msg: unknown) => handler?.(msg),
  }
})
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: wsMock.register,
    unregisterHandler: wsMock.unregister,
    connectionStatus: 'connected' as const,
  }),
}))

const mockAnalyticsData = {
  period: { label: 'Last 7 days', from: null, to: null },
  kpi: {
    totalCostUsd: 2.5,
    costToday: 0.12,
  },
  costTimeline: [
    { date: '2024-01-01', costUsd: 0.5 },
    { date: '2024-01-02', costUsd: 0.8 },
  ],
  projectBreakdown: [
    {
      projectId: 'proj-1',
      projectName: 'Project Alpha',
      totalCostUsd: 1.5,
    },
  ],
}

describe('DesktopAnalyticsPage', () => {
  // Warm the module once: the first dynamic import pays the whole transform
  // (page + dialog primitives) and can exceed a single test's 5 s budget.
  beforeAll(async () => { await import('../DesktopAnalyticsPage') }, 30_000)

  beforeEach(() => {
    vi.clearAllMocks()
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => mockAnalyticsData,
    })
  })

  it('renders Desktop analytics heading', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    expect(screen.getByText('Desktop analytics')).toBeInTheDocument()
  })

  it('renders loading skeleton initially', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise(() => {}) // never resolves
    )

    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    // Loading skeleton uses data-skeleton
    const skeletons = document.querySelectorAll('[data-skeleton]')
    expect(skeletons.length).toBeGreaterThan(0)
  })

  it('renders KPI cards after loading', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('Total cost')).toBeInTheDocument()
    })
    // Spend only: nothing counts jobs or runs any more.
    expect(screen.queryByText('Total jobs')).toBeNull()
    expect(screen.queryByText('Success rate')).toBeNull()
  })

  it('renders project comparison section', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('Project comparison')).toBeInTheDocument()
    })
    expect(screen.getByText('Project Alpha')).toBeInTheDocument()
  })

  it('renders error state when fetch fails', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 500,
    })

    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText(/analytics couldn’t be loaded/i)).toBeInTheDocument()
    })
  })

  it('renders period selector buttons', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('7d')).toBeInTheDocument()
    })
    expect(screen.getByText('30d')).toBeInTheDocument()
  })

  it('renders refresh button', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByLabelText('Refresh analytics')).toBeInTheDocument()
    })
  })

  it('changes period when a preset button is clicked', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('30d')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('30d'))

    await waitFor(() => {
      // fetch should have been called again with period=30d
      const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls
      const has30d = calls.some(([url]: [string]) => url.includes('period=30d'))
      expect(has30d).toBe(true)
    })
  })

  it('renders cost data values in KPI cards', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('$2.50')).toBeInTheDocument()
    })
  })

  it('renders unavailable instead of $0 for Kimi-only cost telemetry', async () => {
    const kimiData = {
      ...mockAnalyticsData,
      kpi: {
        ...mockAnalyticsData.kpi,
        totalCostUsd: 0,
        costToday: 0,
        pricedRuns: 0,
        unpricedRuns: 1,
        pricedTodayRuns: 0,
        unpricedTodayRuns: 1,
      },
      costTimeline: [{ date: '2024-01-01', costUsd: 0, unpricedCount: 1 }],
      projectBreakdown: [{
        ...mockAnalyticsData.projectBreakdown[0],
        projectName: 'Kimi Project',
        totalCostUsd: 0,
        pricedRuns: 0,
        unpricedRuns: 1,
      }],
    }
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => kimiData,
    })

    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByTestId('kpi-cost-coverage-note')).toHaveTextContent(/cost telemetry is unavailable/i)
    })
    expect(screen.getByTestId('desktop-timeline-cost-unavailable')).toBeInTheDocument()
    expect(screen.getByTestId('desktop-project-cost-unavailable')).toBeInTheDocument()
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument()
  })

  it('renders "No projects registered." when projectBreakdown is empty', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ ...mockAnalyticsData, projectBreakdown: [] }),
    })

    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('No projects registered.')).toBeInTheDocument()
    })
  })

  // ─── Estimated (codex/gemini) split — BUG-ANALYTICS-24/25/26/28 ──────────────

  const estimatedData = {
    period: { label: 'Last 7 days', from: null, to: null },
    kpi: {
      totalCostUsd: 3.0,
      costToday: 0.5,
      estimatedCostUsd: 1.2, // codex/gemini rate-card portion
      estimatedCostToday: 0.3,
      includesEstimated: true,
    },
    costTimeline: [
      { date: '2024-01-01', costUsd: 1.0, estimatedCostUsd: 0.4 },
      { date: '2024-01-02', costUsd: 2.0, estimatedCostUsd: 0 },
    ],
    projectBreakdown: [
      {
        projectId: 'proj-codex',
        projectName: 'Codex Project',
        totalCostUsd: 2.0,
        estimatedCostUsd: 2.0, // wholly estimated
      },
      {
        projectId: 'proj-claude',
        projectName: 'Claude Project',
        totalCostUsd: 1.0,
        estimatedCostUsd: 0, // wholly authoritative
      },
    ],
  }

  it('marks grand-total cost with ~ and shows estimated footnote (BUG-24)', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => estimatedData,
    })
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText(estimatedCost('$3.00'))).toBeInTheDocument()
    })
    expect(screen.getByTestId('kpi-estimated-footnote')).toBeInTheDocument()
  })

  it('marks estimate-heavy project rows with ~ via CostValue, no EST badge (BUG-25)', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => estimatedData,
    })
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('Codex Project')).toBeInTheDocument()
    })
    // The codex project is wholly estimated → ~ figure (sr-only "estimated"), no badge
    expect(screen.queryByTestId('project-estimated-badge')).not.toBeInTheDocument()
    expect(screen.getByText(estimatedCost('$2.00'))).toBeInTheDocument()
    // Claude project shows an authoritative figure (no ~)
    expect(screen.getByText('$1.00')).toBeInTheDocument()
  })

  it('shows the timeline estimated note when any day is estimated (BUG-26)', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => estimatedData,
    })
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByTestId('timeline-estimated-note')).toBeInTheDocument()
    })
  })

  // ── MED-10 · window label on the "Total cost" KPI ────────────────────────────

  it('MED-10: states the active window once, in the header (default 7d)', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    await waitFor(() => expect(screen.getByText('Total cost')).toBeInTheDocument())
    expect(screen.getByTestId('analytics-window-label')).toHaveTextContent('Last 7 days')
    // No per-card duplicate of the window.
    expect(screen.queryByTestId('kpi-window-label')).not.toBeInTheDocument()
    expect(screen.getAllByText('Last 7 days')).toHaveLength(1)
  })

  it('inside the analytics dialog, the visible heading is the DialogTitle (one string, no sr-only twin)', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(
      <Dialog open>
        <DialogContent size="workspace">
          <DesktopAnalyticsPage inDialog />
        </DialogContent>
      </Dialog>,
    )
    const dialog = await screen.findByRole('dialog', { name: 'Desktop analytics' })
    await waitFor(() => expect(screen.getByText('Total cost')).toBeInTheDocument())
    // The accessible name comes from the one visible heading — no sr-only twin.
    expect(screen.getAllByText('Desktop analytics')).toHaveLength(1)
    expect(screen.getByText('Desktop analytics')).not.toHaveClass('sr-only')
    expect(dialog).toHaveAccessibleDescription('Last 7 days')
    expect(screen.getAllByText('Last 7 days')).toHaveLength(1)
    // One close button, in the header row next to the period controls.
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1)
  })

  // ── MED-11 · app-level auto-refresh on real broadcasts ───────────────────────

  it('MED-11: refetches on spending.invalidated from any project, not on the retired rail.job_completed', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    await waitFor(() => expect(screen.getByText('Total cost')).toBeInTheDocument())

    const before = fetchMock.mock.calls.length
    // Cross-project page: a spend broadcast from ANY project must refetch.
    wsMock.emit({ type: 'spending.invalidated', projectId: 'some-other-project' })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))

    await waitFor(() => expect(screen.getByText('Total cost')).toBeInTheDocument())
    const mid = fetchMock.mock.calls.length
    wsMock.emit({ type: 'rail.job_completed', projectId: 'x', jobId: 'j', status: 'completed' })
    await new Promise((r) => setTimeout(r, 30))
    expect(fetchMock.mock.calls.length).toBe(mid)
  })

  it('MED-11: ignores the legacy log/job_done message the server never emits', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    await waitFor(() => expect(screen.getByText('Total cost')).toBeInTheDocument())

    const before = fetchMock.mock.calls.length
    wsMock.emit({ type: 'log', event_type: 'job_done' })
    // Give any (erroneous) refetch a chance to fire, then assert none did.
    await new Promise((r) => setTimeout(r, 30))
    expect(fetchMock.mock.calls.length).toBe(before)
  })

  it('does NOT mark anything estimated on a claude-only rollup (legacy)', async () => {
    // mockAnalyticsData has no estimated fields → byte-identical legacy behaviour
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)

    await waitFor(() => {
      expect(screen.getByText('$2.50')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('kpi-estimated-footnote')).not.toBeInTheDocument()
    expect(screen.queryByTestId('timeline-estimated-note')).not.toBeInTheDocument()
    expect(screen.queryByTestId('project-estimated-badge')).not.toBeInTheDocument()
    // No ~-prefixed figure anywhere
    expect(screen.queryByText(/^~\$/)).not.toBeInTheDocument()
  })
  it('shows Without a project as its own row with agent turns, and mission turns on a project row', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({
        ...mockAnalyticsData,
        projectBreakdown: [
          { ...mockAnalyticsData.projectBreakdown[0], kind: 'project', agentTurns: 4 },
          { projectId: 'app:no-project', projectName: 'Without a project', kind: 'app', agentTurns: 3, totalCostUsd: 0.75, pricedRuns: 3, unpricedRuns: 0 },
        ],
      }),
    })
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    const row = await screen.findByTestId('desktop-app-ledger-row')
    expect(row).toHaveTextContent('Without a project')
    expect(row).toHaveTextContent('3 agent turns')
    // No row shows a job count or a success rate.
    expect(row).not.toHaveTextContent(/jobs?\b/)
    expect(row).not.toHaveTextContent('% success')
    expect(screen.getByText('4 agent turns')).toBeInTheDocument()
  })

  it('renders the category split the server sends, with shares of the total', async () => {
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({
        ...mockAnalyticsData,
        byCategory: [
          { category: 'implementation', costUsd: 1.5, estimatedCostUsd: 0, count: 10, tokens: 100, unpricedCount: 0 },
          { category: 'missions', costUsd: 1, estimatedCostUsd: 0.5, count: 6, tokens: 50, unpricedCount: 0 },
          { category: 'code', costUsd: 0, estimatedCostUsd: 0, count: 2, tokens: 0, unpricedCount: 2 },
          { category: 'specs', costUsd: 0, estimatedCostUsd: 0, count: 0, tokens: 0, unpricedCount: 0 },
        ],
      }),
    })
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    const split = await screen.findByTestId('desktop-category-split')
    expect(split).toHaveTextContent('Where the money went')
    expect(screen.getByTestId('desktop-category-implementation')).toHaveTextContent('60%')
    expect(screen.getByTestId('desktop-category-missions')).toHaveTextContent('40%')
    expect(screen.getByTestId('desktop-category-missions')).toHaveTextContent('6 calls')
    // A category with calls but no cost data says so instead of $0.
    expect(screen.getByTestId('desktop-category-code')).toHaveTextContent('unavailable')
    expect(screen.queryByTestId('desktop-category-specs')).not.toBeInTheDocument()
    expect(screen.getByTestId('desktop-category-bar-missions')).toBeInTheDocument()
  })

  it('omits the category split for an older server that sends none', async () => {
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    await screen.findByText('$2.50')
    expect(screen.queryByTestId('desktop-category-split')).not.toBeInTheDocument()
  })

  it('adds what the other computers spent, says how much is of each one, and can show only this one', async () => {
    const spent = (costUsd: number) => ({ costUsd, estimatedCostUsd: 0, count: 1, unpricedCount: 0, tokens: 0 })
    ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ ...mockAnalyticsData, elsewhere: { ...spent(6), today: spent(1), computers: [{ id: 'b', name: 'Tower', ...spent(6) }], byDay: [], byCategory: [], byProject: [{ projectId: 'proj-1', ...spent(6) }] } }),
    })
    const DesktopAnalyticsPage = (await import('../DesktopAnalyticsPage')).default
    render(<DesktopAnalyticsPage />)
    expect(await screen.findByText('$8.50')).toBeInTheDocument()
    expect(screen.getByText(/\$1\.12/)).toBeInTheDocument()
    expect(screen.getAllByTestId('spend-of-computer').map((item) => item.textContent)).toEqual(['This computer$2.50', 'Tower$6.00'])
    expect(screen.getByText('$7.50')).toBeInTheDocument() // Project Alpha: 1.5 here and 6 there
    fireEvent.click(screen.getByTestId('computers-here'))
    expect(screen.getByText('$2.50')).toBeInTheDocument()
    expect(screen.queryByTestId('spend-by-computer')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('computers-all'))
    expect(screen.getByText('$8.50')).toBeInTheDocument()
  })
})
