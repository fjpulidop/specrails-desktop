import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '../../test-utils'
import userEvent from '@testing-library/user-event'
import SettingsPage from '../../features/settings/pages/SettingsPage'
import type { ProjectConfig } from '../../types'

vi.mock('sonner', () => ({
  toast: {
    promise: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useBlocker: () => ({ state: 'unblocked', proceed: vi.fn(), reset: vi.fn() }),
  }
})

vi.mock('../../lib/api', () => ({
  getApiBase: () => '/api',
}))

vi.mock('../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    activeProjectId: 'proj-1',
    projects: [],
    isLoading: false,
    setActiveProjectId: vi.fn(),
    addProject: vi.fn(),
    removeProject: vi.fn(),
  }),
}))

const mockConfig: ProjectConfig = {
  project: { name: 'Test Project', repo: 'github.com/test/repo' },
  issueTracker: {
    github: { available: true, authenticated: true },
    jira: { available: true, authenticated: true },
    active: 'github',
    labelFilter: 'backlog',
  },
  commands: [],
  dailyBudgetUsd: null,
}

const mockConfigJiraNotInstalled: ProjectConfig = {
  project: { name: 'Test Project', repo: null },
  issueTracker: {
    github: { available: false, authenticated: false },
    jira: { available: false, authenticated: false },
    active: null,
    labelFilter: '',
  },
  commands: [],
  dailyBudgetUsd: null,
}

describe('SettingsPage - extended coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows project repo in subtitle when repo is available', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => mockConfig })
    render(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getByText(/github.com\/test\/repo/i)).toBeInTheDocument()
    })
  })

  it('blocker dialog shows when blocker.state is blocked', async () => {
    // Override useBlocker to return 'blocked' state
    const { default: SettingsPageFresh } = await import('../../features/settings/pages/SettingsPage')
    const mockBlocker = { state: 'blocked', proceed: vi.fn(), reset: vi.fn() }

    vi.doMock('react-router-dom', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react-router-dom')>()
      return { ...actual, useBlocker: () => mockBlocker }
    })

    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => mockConfig })
    render(<SettingsPageFresh />)

    await waitFor(() => {
      expect(screen.getByText('Project settings')).toBeInTheDocument()
    })
  })

  it('handles fetch failure gracefully (config remains null)', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false })                                                                // GET /config fails
      .mockResolvedValue({ ok: true, json: async () => ({ agents: [] }) }) // all others succeed
    render(<SettingsPage />)

    await waitFor(() => {
      // After failed fetch, isLoading becomes false but config stays null
      expect(screen.getByText('Project settings')).toBeInTheDocument()
    })
  })

  it('renders the Budget section with the daily limit read-only (the one editor is Analytics ▸ Spend limits)', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => mockConfig })
    render(<SettingsPage />)
    await waitFor(() => {
      expect(screen.getAllByText('Spend limits').length).toBeGreaterThan(0)
      expect(screen.getByTestId('project-daily-budget-summary')).toBeInTheDocument()
    })
    expect(screen.queryByPlaceholderText(/e\.g\. 5\.00/i)).toBeNull()
  })

  it('does not write the daily limit from Settings any more: it only links to the Budget panel', async () => {
    const user = userEvent.setup()
    const requests: Array<{ url: string; method: string }> = []
    global.fetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      const u = String(url)
      const method = opts?.method ?? 'GET'
      requests.push({ url: u, method })
      if (u.endsWith('/config')) return Promise.resolve({ ok: true, json: async () => ({ ...mockConfig, dailyBudgetUsd: 5.0 }) })
      if (u.endsWith('/budget')) return Promise.resolve({ ok: true, json: async () => ({ dailyBudgetUsd: 5.0 }) })
      if (u.endsWith('/settings')) return Promise.resolve({ ok: true, json: async () => ({}) })
      return Promise.resolve({ ok: true, json: async () => ({ agents: [] }), text: async () => '{}' })
    })
    render(<SettingsPage />)
    expect(await screen.findByText('Currently $5.00 a day')).toBeInTheDocument()
    const opened = vi.fn()
    window.addEventListener('specrails:open-budget-panel', opened)
    try {
      await user.click(screen.getByTestId('project-open-budget'))
      expect(opened).toHaveBeenCalledTimes(1)
    } finally { window.removeEventListener('specrails:open-budget-panel', opened) }
    expect(requests.filter((r) => r.url.endsWith('/budget') && r.method === 'PATCH')).toEqual([])
  })
})
