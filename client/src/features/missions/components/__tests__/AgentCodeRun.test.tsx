import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '../../../../test-utils'

const terminals = vi.hoisted(() => ({ createAndType: vi.fn(async () => ({ id: 't1' })), setVisibility: vi.fn() }))
const desktop = vi.hoisted(() => ({ activeProjectId: 'p1' as string | null }))
vi.mock('../../../terminals/context/TerminalsContext', () => ({ useTerminals: () => terminals }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: desktop.activeProjectId, projects: [] }) }))

import { AgentMessage } from '../AgentMessage'
import { MissionCommandProvider } from '../../context/MissionCommandContext'

const REPLY = 'Install SwiftLint:\n\n```bash\nbrew install swiftlint\n```\n\nThen:\n\n```bash\nbrew update\nbrew upgrade\n```\n'

afterEach(() => { vi.clearAllMocks(); desktop.activeProjectId = 'p1' })

describe('Run on a shell block', () => {
  it('[spec:mission-run-commands/run] runs a one-command block in a new terminal of the mission\'s project, opened in the panel', async () => {
    render(<MissionCommandProvider target={{ projectId: 'p1', conversationId: 'm1' }}><AgentMessage role="assistant" content={REPLY} /></MissionCommandProvider>)
    const blocks = screen.getAllByTestId('agent-code-block')
    // A script of several lines gets Copy only.
    expect(within(blocks[1]!).queryByTestId('agent-code-run')).toBeNull()
    const run = within(blocks[0]!).getByRole('button', { name: 'Run in a terminal: brew install swiftlint' })
    await act(async () => { fireEvent.click(run) })
    expect(terminals.createAndType).toHaveBeenCalledWith('p1', 'brew install swiftlint\n', { name: 'brew install swiftlint', conversationId: 'm1' })
    expect(terminals.setVisibility).toHaveBeenCalledWith('p1', 'restored')
    expect(run).toHaveAccessibleName('Running in the terminal')
  })

  it('offers no Run outside a mission with a project, or when the panel shows another project', () => {
    const { unmount } = render(<AgentMessage role="assistant" content={REPLY} />)
    expect(screen.queryByTestId('agent-code-run')).toBeNull()
    unmount()
    desktop.activeProjectId = 'p2'
    render(<MissionCommandProvider target={{ projectId: 'p1', conversationId: 'm1' }}><AgentMessage role="assistant" content={REPLY} /></MissionCommandProvider>)
    expect(screen.queryByTestId('agent-code-run')).toBeNull()
  })
})
