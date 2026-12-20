import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '../../test-utils'
import userEvent from '@testing-library/user-event'
import { CommandPalette } from '../CommandPalette'
import type { AgentConversation, MissionSearchHit } from '../../features/missions/lib/agent-api'

// Re-audit 7: a lighter empty palette (5 missions, open project first),
// settings ahead of a mission that only mentions the word, no duplicate "esc".

beforeEach(() => {
  global.ResizeObserver = vi.fn().mockImplementation(function () {
    return { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
  })
})

vi.mock('../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    projects: [
      { id: 'p1', slug: 'alpha', name: 'Alpha', path: '/a', db_path: '/a/db', provider: 'claude', added_at: '', last_seen_at: '' },
      { id: 'p2', slug: 'beta', name: 'Beta', path: '/b', db_path: '/b/db', provider: 'claude', added_at: '', last_seen_at: '' },
    ],
    activeProjectId: 'p1',
    setActiveProjectId: vi.fn(),
  }),
}))
vi.mock('../../lib/api', () => ({ getApiBase: () => '/api/projects/p1' }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => vi.fn() }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../context/UiModeContext', () => ({
  useUiMode: () => ({ uiMode: 'kanban', setUiMode: vi.fn(), toggleUiMode: vi.fn() }),
}))

function conv(id: string, title: string, minutesAgo: number, pinned: string | null = null): AgentConversation {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  return { id, title, provider: 'claude', model: null, session_id: null, pinned_project_id: pinned, reasoning_effort: null, created_at: at, updated_at: at }
}

// The two newest missions belong to ANOTHER project; twelve more of this one follow.
const conversations: AgentConversation[] = [
  conv('x1', 'Other project newest', 1, 'p2'),
  conv('x2', 'Other project second', 2, 'p2'),
  ...Array.from({ length: 12 }, (_, i) => conv(`m${i}`, `Own mission ${i}`, 10 + i, 'p1')),
]
vi.mock('../../features/missions/context/AgentChatContext', () => ({
  useAgentChat: () => ({ conversations, liveByConversation: new Map(), selectConversation: vi.fn(async () => {}), open: vi.fn() }),
}))

const searchMissions = vi.fn<(q: string, limit?: number, signal?: AbortSignal) => Promise<MissionSearchHit[]>>()
vi.mock('../../features/missions/lib/agent-api', () => ({
  searchMissions: (...args: [string, number?, AbortSignal?]) => searchMissions(...args),
}))

function groupHeadings(): string[] {
  return Array.from(document.querySelectorAll('[cmdk-group-heading]')).map((el) => el.textContent ?? '')
}
async function openPalette(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Meta>}k{/Meta}')
  await waitFor(() => expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument())
}

describe('CommandPalette: re-audit 7', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    searchMissions.mockResolvedValue([])
    global.fetch = vi.fn().mockImplementation(() => Promise.resolve({ ok: false, json: async () => ({}) }))
  })

  it('keeps the empty palette short: 5 missions (open project first)', async () => {
    const user = userEvent.setup()
    render(<CommandPalette />)
    await openPalette(user)
    await screen.findByTestId('palette-group-jump-back-in')

    // "Jump back in" takes the six most recent (another project's missions included, with their
    // project's name), with the open project's newest in front so Enter on open stays here…
    const jump = within(screen.getByTestId('palette-group-jump-back-in')).getAllByRole('option')
    expect(jump.map((row) => row.getAttribute('data-testid'))).toEqual([
      'palette-jump-mission-m0', 'palette-jump-mission-x1', 'palette-jump-mission-x2',
      'palette-jump-mission-m1', 'palette-jump-mission-m2', 'palette-jump-mission-m3',
    ])
    expect(jump[1]).toHaveTextContent('Beta')
    expect(jump[0]).not.toHaveTextContent('Alpha')
    // …and the Missions group lists the next five, never repeating a row (open project first).
    const missions = within(screen.getByTestId('palette-group-missions')).getAllByTestId(/^palette-mission-/)
    expect(missions).toHaveLength(5)
    expect(missions.map((m) => m.getAttribute('data-testid'))).toEqual(['m4', 'm5', 'm6', 'm7', 'm8'].map((id) => `palette-mission-${id}`))
  })

  it('puts a setting that starts with the query before a mission that only mentions it', async () => {
    searchMissions.mockResolvedValue([
      { conversation: conversations[2]!, match: 'content', messageId: 'mm', snippet: { text: 'mentions density somewhere', ranges: [[9, 16]] } },
    ])
    const user = userEvent.setup()
    render(<CommandPalette />)
    await openPalette(user)
    await user.keyboard('density')
    await waitFor(() => expect(screen.getByTestId('palette-group-settings')).toBeInTheDocument())
    await screen.findByTestId('palette-mission-m0')
    const headings = groupHeadings()
    expect(headings.indexOf('Settings')).toBeLessThan(headings.indexOf('Missions'))
  })

  it('keeps settings last when the query only matches a keyword', async () => {
    searchMissions.mockResolvedValue([
      { conversation: conversations[2]!, match: 'content', messageId: 'mm', snippet: { text: 'spacing notes', ranges: [[0, 7]] } },
    ])
    const user = userEvent.setup()
    render(<CommandPalette />)
    await openPalette(user)
    await user.keyboard('spacing')
    await screen.findByTestId('palette-mission-m0')
    const headings = groupHeadings()
    if (headings.includes('Settings')) expect(headings.indexOf('Settings')).toBeGreaterThan(headings.indexOf('Missions'))
  })

  it('has one "esc" hint (the footer), not a second chip beside the input', async () => {
    const user = userEvent.setup()
    render(<CommandPalette />)
    await openPalette(user)
    expect(screen.getAllByText('esc')).toHaveLength(1)
  })
})
