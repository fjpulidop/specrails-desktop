import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '../../../../test-utils'

const terminals = vi.hoisted(() => ({ createAndType: vi.fn(async () => ({ id: 't1' })), create: vi.fn(async (_p: string, _o: any) => ({ id: 't1' })), kill: vi.fn(async () => {}), setVisibility: vi.fn() }))
const desktop = vi.hoisted(() => ({ activeProjectId: 'p1' as string | null }))
vi.mock('../../../terminals/context/TerminalsContext', () => ({ useTerminals: () => terminals }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: desktop.activeProjectId, projects: [] }) }))

import { AgentMessage } from '../AgentMessage'
import { MissionCommandProvider } from '../../context/MissionCommandContext'
import { resetMissionCommandRunsForTests } from '../../lib/mission-command-runs'
import { getMissionTerminalTabs, MissionTerminalHostContext, resetMissionTerminalTabsForTests } from '../../lib/mission-terminal-tabs'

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

  it('in a mission column shows the output in a box under the block, without opening a tab', async () => {
    resetMissionTerminalTabsForTests()
    resetMissionCommandRunsForTests()
    render(<MissionTerminalHostContext.Provider value><MissionCommandProvider target={{ projectId: 'p1', conversationId: 'm1' }}><AgentMessage role="assistant" content={REPLY} /></MissionCommandProvider></MissionTerminalHostContext.Provider>)
    await act(async () => { fireEvent.click(screen.getByTestId('agent-code-run')) })
    const [, opts] = terminals.create.mock.calls[0]!
    expect(opts.run.command).toBe('brew install swiftlint')
    expect(getMissionTerminalTabs('m1').tabs).toEqual([])
    act(() => { opts.run.onOutput('Downloading…\nInstalled') })
    expect(screen.getByRole('log')).toHaveTextContent('Installed')
    expect(screen.getByRole('log')).toHaveClass('max-h-64', 'overflow-auto')
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy output' })) })
    expect(writeText).toHaveBeenCalledWith('Downloading…\nInstalled')
    await act(async () => { opts.run.onEnd(0) })
    expect(within(screen.getByTestId('agent-command-output')).getByRole('status')).toHaveTextContent('Finished')
    expect(terminals.kill).toHaveBeenCalledWith('p1', 't1')
    // Once ended, the terminal gets the command typed, not started again.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open in terminal' })) })
    expect(terminals.createAndType).toHaveBeenCalledWith('p1', 'brew install swiftlint', { name: '1', conversationId: 'm1' })
  })

  it('moves a running command to a terminal tab, or stops it', async () => {
    resetMissionTerminalTabsForTests()
    resetMissionCommandRunsForTests()
    render(<MissionTerminalHostContext.Provider value><MissionCommandProvider target={{ projectId: 'p1', conversationId: 'm1' }}><AgentMessage role="assistant" content={REPLY} /></MissionCommandProvider></MissionTerminalHostContext.Provider>)
    await act(async () => { fireEvent.click(screen.getByTestId('agent-code-run')) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open in terminal' })) })
    expect(getMissionTerminalTabs('m1').active).toBe('t1')
    expect(terminals.createAndType).not.toHaveBeenCalled()
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Stop the command' })) })
    expect(terminals.kill).toHaveBeenCalledWith('p1', 't1')
    expect(within(screen.getByTestId('agent-command-output')).getByRole('status')).toHaveTextContent('Stopped')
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
