import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MissionPaneControls } from '../../context/MissionSplitViewsContext'
import { fireEvent } from '@testing-library/react'
import { AgentModeSurface } from '../AgentModeSurface'

let activeThemeId = 'dracula'
let activeProjectId: string | null = 'project-1'
let providersReady: boolean | null = true
const refreshConversations = vi.fn()

vi.mock('../../../settings/context/ThemeContext', () => ({
  useActiveTheme: () => ({ id: activeThemeId }),
}))

vi.mock('../../context/AgentChatContext', () => ({
  useAgentChat: () => ({
    active: null,
    providersReady,
    refreshConversations,
    builderMode: { active: false, enter: () => {}, exit: () => {}, session: { phase: 'chat', blueprint: null } },
  }),
}))

vi.mock('../../context/AgentWorkspaceContext', () => ({
  useAgentWorkspace: () => ({
    codePaneOpen: false,
    jobsPaneOpen: false,
    browserOpen: false,
  }),
}))

vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ activeProjectId }),
}))

vi.mock('../../../settings/components/theme-effects/Starfield', () => ({
  Starfield: () => <div data-testid="agent-mode-starfield" />,
}))

vi.mock('../AgentComposer', () => ({
  AgentComposer: () => <div data-testid="agent-composer" />,
}))

vi.mock('../AgentConversationView', () => ({
  AgentConversationView: () => <div data-testid="agent-conversation" />,
}))

describe('AgentModeSurface', () => {
  beforeEach(() => {
    activeThemeId = 'dracula'
    activeProjectId = 'project-1'
    providersReady = true
    refreshConversations.mockClear()
  })

  it('teaches the composer on the empty state: starters append their trigger to the new-mission draft', async () => {
    const { composerDrafts, __clearComposerDrafts, NEW_MISSION_DRAFT_KEY } = await import('../../lib/agent-composer-drafts')
    __clearComposerDrafts()
    render(<AgentModeSurface />)
    const starters = screen.getByTestId('agent-empty-starters')
    expect(starters).toHaveTextContent('↑ brings back your last message')
    fireEvent.click(screen.getByRole('button', { name: /Reference a Spec/ }))
    expect(composerDrafts.get(NEW_MISSION_DRAFT_KEY)).toBe('@')
    fireEvent.click(screen.getByRole('button', { name: /Run an action/ }))
    expect(composerDrafts.get(NEW_MISSION_DRAFT_KEY)).toBe('@ /')
    __clearComposerDrafts()
    fireEvent.click(screen.getByRole('button', { name: 'Start from a problem' }))
    expect(composerDrafts.get(NEW_MISSION_DRAFT_KEY)).toBe('I want to solve this problem: ')
    __clearComposerDrafts()
  })

  it('says over a new mission that this computer has no AI provider', () => {
    const { rerender } = render(<AgentModeSurface />)
    expect(screen.queryByTestId('no-provider-notice')).toBeNull()
    providersReady = false
    rerender(<AgentModeSurface />)
    expect(screen.getByTestId('no-provider-notice')).toHaveTextContent('No AI provider installed')
  })

  it('exposes a narrow root styling hook', () => {
    const { container } = render(<AgentModeSurface />)

    expect(container.querySelector('[data-agent-mode-surface]')).not.toBeNull()
  })

  it('mounts Starfield only for the Galaxy theme', () => {
    activeThemeId = 'galaxy'
    const { rerender } = render(<AgentModeSurface />)

    expect(screen.getByTestId('agent-mode-starfield')).toBeInTheDocument()

    activeThemeId = 'dracula'
    rerender(<AgentModeSurface />)

    expect(screen.queryByTestId('agent-mode-starfield')).toBeNull()
  })

  it('does not mount an Integrations modal surface in Agent Mode', () => {
    render(<AgentModeSurface />)

    expect(screen.queryByTestId('agent-integrations-modal')).not.toBeInTheDocument()
  })
})

it('allows closing an unstarted mission pane and removes the empty heading', () => {
  const close = vi.fn()
  render(<MissionPaneControls onClose={close}><AgentModeSurface splitPane /></MissionPaneControls>)
  fireEvent.click(screen.getByRole('button', { name: 'Close split view' }))
  expect(close).toHaveBeenCalledOnce()
  expect(screen.queryByText("What's the mission?")).not.toBeInTheDocument()
})
