import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'

const renameConversation = vi.fn(async () => {})
const materializeDraftConversation = vi.fn(async () => ({ id: 'created', title: null, pinned_project_id: 'p1' }))
const deleteConversation = vi.fn(async () => {})
const refreshConversations = vi.fn(async () => {})
const startNewConversation = vi.fn()
const toggleFavoriteConversation = vi.fn()
let active: { id: string; title: string | null; pinned_project_id: string | null; elsewhere?: { computerId: string; name: string } } | null = {
  id: 'conv-1', title: 'Greeting And Friendly Introduction', pinned_project_id: 'p1',
}
let messages = [
  {
    id: 'msg-1',
    conversation_id: 'conv-1',
    role: 'user',
    content: 'Hello agent\nCan you help?',
    created_at: '2026-07-07T10:00:00.000Z',
  },
  {
    id: 'msg-2',
    conversation_id: 'conv-1',
    role: 'assistant',
    content: 'Yes, I can.',
    created_at: '2026-07-07T10:01:00.000Z',
  },
]
let favoriteConversationIds = new Set<string>()
let streamingConversationIds = new Set<string>()
vi.mock('../../context/AgentChatContext', () => ({
  useAgentChat: () => ({
    active,
    messages,
    renameConversation,
    deleteConversation,
    startNewConversation,
    favoriteConversationIds,
    toggleFavoriteConversation,
    streamingConversationIds,
    draftPinnedProjectId: 'p1',
    materializeDraftConversation,
    refreshConversations,
  }),
}))
const openPane = vi.fn()
vi.mock('../../context/MissionSplitViewsContext', async (original) => {
  const actual = await original<typeof import('../../context/MissionSplitViewsContext')>()
  return { ...actual, useMissionSplitViews: () => ({ ...actual.useMissionSplitViews(), open: openPane }) }
})
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [{ id: 'p1', slug: 'outrun', name: 'outrun', path: '/Users/javi/repos/outrun' }] }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({ registerHandler: () => {}, unregisterHandler: () => {}, connectionStatus: 'connected' }),
}))
vi.mock('../../lib/agent-api', async (orig) => ({
  ...(await orig<typeof import('../../lib/agent-api')>()),
  getAgentConversation: vi.fn(), branchAgentConversation: vi.fn(),
  getMissionPlanReminder: vi.fn(async () => ({
    settings: { planNudge: true, planStaleMinutes: 10 },
    overrides: {}, defaults: { planNudge: true, planStaleMinutes: 10 },
  })),
}))

import { AgentConversationHeader, formatMissionTranscript, safeTranscriptFilename } from '../AgentConversationHeader'
import { toast } from 'sonner'
import { branchAgentConversation, getAgentConversation } from '../../lib/agent-api'
import i18n, { loadLanguage } from '../../../../lib/i18n'
import type { AgentMessage } from '../../lib/agent-api'
import type { Translate } from '../../lib/turn-work'
import enAgent from '../../../../locales/en/agent.json'
import esAgent from '../../../../locales/es/agent.json'
import frAgent from '../../../../locales/fr/agent.json'
import deAgent from '../../../../locales/de/agent.json'
import ptAgent from '../../../../locales/pt/agent.json'
import itAgent from '../../../../locales/it/agent.json'
import zhAgent from '../../../../locales/zh/agent.json'
import jaAgent from '../../../../locales/ja/agent.json'

const writeText = vi.fn(async () => {})
const createObjectURL = vi.fn(() => 'blob:transcript')
const revokeObjectURL = vi.fn()
const t = i18n.getFixedT('en', 'agent') as unknown as Translate
const localeFiles = { en: enAgent, es: esAgent, fr: frAgent, de: deAgent, pt: ptAgent, it: itAgent, zh: zhAgent, ja: jaAgent }
const transcriptLocaleKeys = [
  'copyTranscript',
  'copyTranscriptSuccess',
  'copyTranscriptFailed',
  'exportTranscript',
  'exportTranscriptSuccess',
  'exportTranscriptFailed',
]
beforeEach(() => {
  vi.clearAllMocks()
  active = { id: 'conv-1', title: 'Greeting And Friendly Introduction', pinned_project_id: 'p1' }
  messages = [
    {
      id: 'msg-1',
      conversation_id: 'conv-1',
      role: 'user',
      content: 'Hello agent\nCan you help?',
      created_at: '2026-07-07T10:00:00.000Z',
    },
    {
      id: 'msg-2',
      conversation_id: 'conv-1',
      role: 'assistant',
      content: 'Yes, I can.',
      created_at: '2026-07-07T10:01:00.000Z',
    },
  ]
  favoriteConversationIds = new Set()
  Object.assign(navigator, { clipboard: { writeText } })
  Object.assign(URL, { createObjectURL, revokeObjectURL })
})

describe('AgentConversationHeader', () => {
  it('defines transcript action header keys in every agent locale', () => {
    for (const [locale, resource] of Object.entries(localeFiles)) {
      for (const key of transcriptLocaleKeys) {
        expect(resource.header, `${locale} missing header.${key}`).toHaveProperty(key)
      }
    }
  })

  it('formats a plain-text transcript with mission metadata and loaded messages in order', () => {
    const transcript = formatMissionTranscript(
      { id: 'conv-1', title: 'Greeting And Friendly Introduction' },
      messages,
      { name: 'outrun', path: '/Users/javi/repos/outrun' },
      t,
      { exportedAt: '2026-07-07T10:02:00.000Z' },
    )

    expect(transcript).toContain('Mission: Greeting And Friendly Introduction')
    expect(transcript).toContain('Mission ID: conv-1')
    expect(transcript).toContain('Project: outrun')
    expect(transcript).toContain('Project path: /Users/javi/repos/outrun')
    expect(transcript).toContain('Exported at: 2026-07-07T10:02:00.000Z')
    expect(transcript).toContain('[2026-07-07T10:00:00.000Z] You')
    expect(transcript).toContain('Hello agent\nCan you help?')
    expect(transcript).toContain('[2026-07-07T10:01:00.000Z] Agent')
    expect(transcript.indexOf('Hello agent')).toBeLessThan(transcript.indexOf('Yes, I can.'))
  })

  it('copies the conversation as it reads: the work in words, how a turn ended, and what Specrails said under its own name', () => {
    const at = '2026-07-07T10:02:00.000Z'
    const row = (role: AgentMessage['role'], content: string, more: Partial<AgentMessage> = {}): AgentMessage => ({ id: content, conversation_id: 'conv-1', role, content, created_at: at, ...more })
    const transcript = formatMissionTranscript({ id: 'conv-1', title: 'Discounts' }, [
      row('user', 'The checks of the pull request failed.', { context_refs: [{ kind: 'system-briefing', id: 'rail:p1:7:ci:2::' } as never] }),
      row('system', JSON.stringify({ kind: 'turn-work', turnId: 't1', startedAt: at, endedAt: '2026-07-07T10:02:34.000Z', calls: 5, running: 0, failed: 1, asked: 0, did: [{ do: 'read', n: 4 }, { do: 'edit', n: 1, added: 12, removed: 3 }] })),
      row('assistant', 'It was the rounding.'),
      row('system', JSON.stringify({ kind: 'turn-end', turnId: 't1', status: 'failed', code: 'budget', detail: 'Used $5 of $5.' })),
    ], null, t, { exportedAt: at })
    expect(transcript.split('Messages:\n')[1]!.split('\n\n')).toEqual([
      `[${at}] Specrails\nThe checks of the pull request failed.`,
      `[${at}] Agent\nRead 4 files · edited 1 file +12 −3 · 1 failed · 34s`,
      `[${at}] Agent\nIt was the rounding.`,
      `[${at}] Specrails\n${t('turnEnd.budget')}\nUsed $5 of $5.`,
    ])
  })

  it('copies the conversation in the language of the app', async () => {
    await loadLanguage('es')
    const transcript = formatMissionTranscript(
      { id: 'conv-1', title: null }, messages, { name: 'outrun', path: '/repos/outrun' },
      i18n.getFixedT('es', 'agent') as unknown as Translate, { exportedAt: '2026-07-07T10:02:00.000Z' },
    )
    expect(transcript).toBe([
      'Misión: Misión sin título', 'ID de la misión: conv-1', 'Proyecto: outrun', 'Ruta del proyecto: /repos/outrun',
      'Exportada el: 2026-07-07T10:02:00.000Z', '', 'Mensajes:',
      '[2026-07-07T10:00:00.000Z] Tú', 'Hello agent', 'Can you help?', '',
      '[2026-07-07T10:01:00.000Z] Agente', 'Yes, I can.',
    ].join('\n'))
  })

  it('puts the terminal button first among the header controls (C12)', () => {
    render(<AgentConversationHeader />)
    const terminal = screen.getByTestId('mission-terminal-button')
    const others = Array.from(terminal.parentElement!.querySelectorAll('button')).filter(b => b !== terminal)
    expect(others.length).toBeGreaterThan(0)
    expect(terminal.compareDocumentPosition(others[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(terminal.parentElement!.querySelector('button')).toBe(terminal)
  })

  it('renders the breadcrumb: project path / conversation title', () => {
    render(<AgentConversationHeader />)
    expect(screen.getByText('outrun')).toBeInTheDocument()
    expect(screen.getByText('Greeting And Friendly Introduction')).toBeInTheDocument()
  })

  it('gives a new mission the same header: its project, "New mission", and only what applies in ⋮', async () => {
    active = null
    renameConversation.mockClear()
    render(<AgentConversationHeader />)
    expect(screen.getByText('outrun')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New mission/ })).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'Add to favorites', 'Copy project name', 'Copy project path'])
    // Naming it creates the mission, as its first message would.
    fireEvent.click(screen.getByTestId('agent-conv-rename'))
    const input = screen.getByPlaceholderText(/name/i)
    fireEvent.change(input, { target: { value: 'Ship the CLI' } })
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(materializeDraftConversation).toHaveBeenCalledOnce()
    expect(renameConversation).toHaveBeenCalledWith('created', 'Ship the CLI')
  })

  it('gives the focus back to ⋮ when its menu closes, and takes it from nobody when it is mounted', async () => {
    render(<AgentConversationHeader />)
    const trigger = screen.getByTestId('agent-conv-menu-trigger')
    expect(document.body).toHaveFocus()
    fireEvent.click(trigger)
    fireEvent.click(trigger)
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('opens the ⋮ menu with Rename + copy items', () => {
    render(<AgentConversationHeader />)
    expect(screen.queryByTestId('agent-conv-menu')).toBeNull()
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    expect(screen.getByTestId('agent-conv-menu')).toBeInTheDocument()
    expect(screen.getByTestId('agent-conv-rename')).toBeInTheDocument()
    expect(screen.getByTestId('agent-conv-favorite')).toHaveTextContent('Add to favorites')
    expect(screen.getByTestId('agent-conv-copy-name')).toBeInTheDocument()
    expect(screen.getByTestId('agent-conv-copy-id')).toBeInTheDocument()
    expect(screen.getByTestId('agent-conv-copy-project')).toBeInTheDocument()
    expect(screen.getByTestId('agent-conv-copy-path')).toBeInTheDocument()
  })

  it('Advanced… opens the mission\'s plan reminder settings in place; closing the menu returns to it', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-advanced'))
    expect(await screen.findByTestId('mission-plan-reminder-panel')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('mission-plan-reminder-nudge')).toBeChecked())
    expect(screen.queryByTestId('agent-conv-rename')).toBeNull()
    fireEvent.click(screen.getByText('Advanced'))
    expect(screen.getByTestId('agent-conv-rename')).toBeInTheDocument()
  })

  it('Rename → inline input → Enter commits via renameConversation', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-rename'))
    const input = screen.getByPlaceholderText(/mission name/i) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Deploy checklist' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(renameConversation).toHaveBeenCalledWith('conv-1', 'Deploy checklist'))
  })

  it('Escape in the rename input cancels without renaming', () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-rename'))
    const input = screen.getByPlaceholderText(/mission name/i)
    fireEvent.change(input, { target: { value: 'nope' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(renameConversation).not.toHaveBeenCalled()
  })

  it('Copy Conversation ID writes the id to the clipboard', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-copy-id'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('conv-1'))
  })

  it('Copy project path writes the absolute path', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-copy-path'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/javi/repos/outrun'))
  })

  it('Copy transcript writes the full formatted mission transcript to the clipboard', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-copy-transcript'))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Mission: Greeting And Friendly Introduction'))
    })
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Hello agent\nCan you help?'))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('[2026-07-07T10:01:00.000Z] Agent'))
  })

  it('Copy transcript shows a localized failure toast when clipboard write fails', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'))
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-copy-transcript'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not copy transcript'))
    expect(active?.id).toBe('conv-1')
    expect(messages).toHaveLength(2)
  })

  it('Export transcript downloads a plain-text Blob with a safe mission-title filename', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    const anchor = document.createElement('a')
    const click = vi.spyOn(anchor, 'click').mockImplementation(() => {})
    const createElement = vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
      if (tagName === 'a') return anchor
      return Document.prototype.createElement.call(document, tagName, options)
    })

    fireEvent.click(screen.getByTestId('agent-conv-export-transcript'))

    expect(createObjectURL).toHaveBeenCalledOnce()
    const blob = createObjectURL.mock.calls[0][0] as Blob
    expect(blob.type).toBe('text/plain;charset=utf-8')
    await expect(blob.text()).resolves.toContain('Mission: Greeting And Friendly Introduction')
    await expect(blob.text()).resolves.toContain('Hello agent\nCan you help?')
    expect(anchor.download).toBe('greeting-and-friendly-introduction.txt')
    expect(anchor.href).toBe('blob:transcript')
    expect(click).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:transcript')
    createElement.mockRestore()
  })

  it('falls back to the mission id when the transcript filename title is unsafe', () => {
    expect(safeTranscriptFilename('!!!', 'conv-1')).toBe('conv-1.txt')
    expect(safeTranscriptFilename('   ', 'conv-1')).toBe('conv-1.txt')
  })

  it('Add to favorites toggles the active mission favorite state', () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-favorite'))
    expect(toggleFavoriteConversation).toHaveBeenCalledWith('conv-1')
  })

  it('shows Remove from favorites when the active mission is already favorited', () => {
    favoriteConversationIds = new Set(['conv-1'])
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    expect(screen.getByTestId('agent-conv-favorite')).toHaveTextContent('Remove from favorites')
    fireEvent.click(screen.getByTestId('agent-conv-favorite'))
    expect(toggleFavoriteConversation).toHaveBeenCalledWith('conv-1')
  })
})

describe('AgentConversationHeader — delete mission', () => {
  beforeEach(() => { streamingConversationIds = new Set() })

  it('deletes an idle mission at once (no confirm) and returns to New Mission', async () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    const del = screen.getByTestId('agent-conv-delete')
    expect(del).toBeInTheDocument()
    fireEvent.click(del)
    expect(screen.queryByTestId('agent-conv-delete-confirm')).toBeNull()
    // Delete + jump back to the "+ New Mission" screen (pinned project).
    await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith('conv-1'))
    expect(startNewConversation).toHaveBeenCalledWith('p1')
  })

  it('still asks first when the mission has a turn in flight (stopping it cannot be undone)', async () => {
    streamingConversationIds = new Set(['conv-1'])
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-delete'))
    expect(deleteConversation).not.toHaveBeenCalled()
    expect(screen.getByTestId('agent-conv-delete-confirm')).toHaveTextContent('The agent is working. Delete anyway?')
    fireEvent.click(screen.getByTestId('agent-conv-delete-confirm-btn'))
    await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith('conv-1'))
  })

  it('Cancel on the live-turn confirm drops back to the menu without deleting', () => {
    streamingConversationIds = new Set(['conv-1'])
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    fireEvent.click(screen.getByTestId('agent-conv-delete'))
    fireEvent.click(screen.getByRole('button', { name: /cancel|cancelar/i }))
    expect(screen.queryByTestId('agent-conv-delete-confirm')).toBeNull()
    expect(screen.getByTestId('agent-conv-rename')).toBeInTheDocument() // back to the menu
    expect(deleteConversation).not.toHaveBeenCalled()
  })

  describe('of a mission that another computer has', () => {
    const open = (rows: Array<{ id: string }>) => {
      active = { ...active!, elsewhere: { computerId: 'tower', name: 'Tower' } }
      vi.mocked(getAgentConversation).mockResolvedValue({ conversation: active, messages: rows } as unknown as Awaited<ReturnType<typeof getAgentConversation>>)
      vi.mocked(branchAgentConversation).mockResolvedValue({ id: 'fork' } as Awaited<ReturnType<typeof branchAgentConversation>>)
      render(<AgentConversationHeader />)
      fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    }

    it('forks it up to its last saved message and opens the fork, ready to write in', async () => {
      open([{ id: 'saved-1' }, { id: 'saved-2' }])
      fireEvent.click(screen.getByRole('menuitem', { name: 'Create a fork' }))
      await waitFor(() => expect(openPane).toHaveBeenCalledWith('fork', { focusComposer: true }))
      expect(branchAgentConversation).toHaveBeenCalledWith('conv-1', 'saved-2', 'fork')
      expect(refreshConversations).toHaveBeenCalled()
    })

    it('says so when nothing of it has arrived yet, or the fork could not be made', async () => {
      open([])
      fireEvent.click(screen.getByTestId('agent-conv-fork'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(branchAgentConversation).not.toHaveBeenCalled()
      vi.mocked(getAgentConversation).mockRejectedValue(new Error('no'))
      fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
      fireEvent.click(await screen.findByTestId('agent-conv-fork'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
      expect(openPane).not.toHaveBeenCalled()
    })

    it('keeps rename, favourite and delete, and leaves its settings to that computer', () => {
      open([])
      for (const id of ['rename', 'favorite', 'delete', 'copy-transcript']) expect(screen.getByTestId(`agent-conv-${id}`)).toBeInTheDocument()
      expect(screen.queryByTestId('agent-conv-advanced')).toBeNull()
    })
  })

  it('offers no fork in the menu of a mission that is here', () => {
    render(<AgentConversationHeader />)
    fireEvent.click(screen.getByTestId('agent-conv-menu-trigger'))
    expect(screen.queryByTestId('agent-conv-fork')).toBeNull()
    expect(screen.getByTestId('agent-conv-advanced')).toBeInTheDocument()
  })
})
