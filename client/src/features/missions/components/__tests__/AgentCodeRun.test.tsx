import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '../../../../test-utils'
import type { TerminalRun } from '../../../terminals/context/TerminalsContext'

type Opened = { id: string; runId?: string } | null
const terminals = vi.hoisted(() => ({
  createAndType: vi.fn(async (_project: string, _text: string, _opts: object): Promise<Opened> => ({ id: 'typed' })),
  create: vi.fn(async (_project: string, _opts: { shared?: boolean; conversationId?: string; run: TerminalRun }): Promise<Opened> => ({ id: 't1', runId: 'r1' })),
  kill: vi.fn(async () => {}), stopRun: vi.fn(async () => true), isOpen: vi.fn(() => true), setVisibility: vi.fn(), setActive: vi.fn(),
}))
const desktop = vi.hoisted(() => ({ activeProjectId: 'p1' as string | null }))
vi.mock('../../../terminals/context/TerminalsContext', () => ({ useTerminals: () => terminals }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: desktop.activeProjectId, projects: [] }) }))

import { AgentMessage } from '../AgentMessage'
import { MissionCommandProvider } from '../../context/MissionCommandContext'
import { resetMissionCommandRunsForTests } from '../../lib/mission-command-runs'
import { addMissionTerminalTab, getMissionTerminalTabs, MissionTerminalHostContext, resetMissionTerminalTabsForTests } from '../../lib/mission-terminal-tabs'

const REPLY = 'Install SwiftLint:\n\n```bash\nbrew install swiftlint\n```\n\nThen:\n\n```bash\nbrew update\nbrew upgrade\n```\n'

const inTheApp = (column: boolean) => render(
  <MissionTerminalHostContext.Provider value={column}><MissionCommandProvider target={{ projectId: 'p1', conversationId: 'm1' }}><AgentMessage role="assistant" content={REPLY} /></MissionCommandProvider></MissionTerminalHostContext.Provider>,
)
const play = () => act(async () => { fireEvent.click(screen.getByTestId('agent-code-run')) })
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
/** The command as the last terminal was given it. */
const given = () => terminals.create.mock.lastCall![1]
const box = () => within(screen.getByTestId('agent-command-output'))
const status = () => box().getByRole('status').textContent

beforeEach(() => { resetMissionTerminalTabsForTests(); resetMissionCommandRunsForTests() })
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); terminals.isOpen.mockReturnValue(true); desktop.activeProjectId = 'p1' })

describe('Run on a shell block', () => {
  it('[spec:mission-run-commands/run] runs a one-command block in the terminal of its mission: the output shows in a box under the block, without opening a tab', async () => {
    inTheApp(true)
    // A script of several lines gets Copy only.
    expect(within(screen.getAllByTestId('agent-code-block')[1]!).queryByTestId('agent-code-run')).toBeNull()
    await press('Run in a terminal: brew install swiftlint')
    expect(terminals.create).toHaveBeenCalledExactlyOnceWith('p1', { conversationId: 'm1', shared: true, cols: 120, run: expect.objectContaining({ command: 'brew install swiftlint' }) })
    expect(getMissionTerminalTabs('m1').tabs).toEqual([])
    expect(status()).toBe('Running…')
    act(() => { given().run.onOutput('Downloading…\nInstalled') })
    expect(screen.getByRole('log')).toHaveTextContent('Installed')
    expect(screen.getByRole('log')).toHaveClass('max-h-64', 'overflow-auto')
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    await press('Copy output')
    expect(writeText).toHaveBeenCalledWith('Downloading…\nInstalled')
    // Its terminal stays, with what it left, and is the one to open.
    await act(async () => { given().run.onEnd(2, null) })
    expect(status()).toBe('Finished with code 2')
    expect(terminals.kill).not.toHaveBeenCalled()
    await press('Open in terminal')
    expect(getMissionTerminalTabs('m1').active).toBe('t1')
    expect(terminals.createAndType).not.toHaveBeenCalled()
  })

  it('one that ends before its terminal is known keeps how it ended', async () => {
    let answer!: (opened: Opened) => void
    terminals.create.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    inTheApp(true)
    await play()
    act(() => { given().run.onOutput('hi'); given().run.onEnd(0, null) })
    await act(async () => { answer({ id: 't1', runId: 'r1' }) })
    expect(status()).toBe('Finished')
    expect(screen.getByRole('log')).toHaveTextContent('hi')
  })

  it('stops it as a terminal does, and by force when it does not listen', async () => {
    inTheApp(true)
    await play()
    await press('Stop the command')
    expect(terminals.stopRun).toHaveBeenCalledExactlyOnceWith('p1', 't1', 'r1')
    expect(status()).toBe('Stopping…')
    await press('Stop by force')
    expect(terminals.stopRun).toHaveBeenCalledTimes(2)
    act(() => { given().run.onEnd(137, null) })
    expect(status()).toBe('Stopped')
    expect(box().queryByRole('button', { name: /Stop/ })).toBeNull()
    expect(terminals.kill).not.toHaveBeenCalled()
  })

  it('says that it goes on when nobody could stop it', async () => {
    terminals.stopRun.mockResolvedValueOnce(false)
    inTheApp(true)
    await play()
    await press('Stop the command')
    expect(status()).toBe('Running…')
  })

  it('run again while it goes on, stops it first; pressed twice before it begins, runs once', async () => {
    vi.useFakeTimers()
    const { unmount } = inTheApp(true)
    await play()
    const first = given().run
    await play()
    expect(terminals.stopRun).toHaveBeenCalledTimes(1)
    expect(terminals.create).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(terminals.stopRun).toHaveBeenCalledTimes(2)
    terminals.create.mockImplementationOnce(() => new Promise(() => {}))
    await act(async () => { first.onEnd(137, null) })
    expect(terminals.create).toHaveBeenCalledTimes(2)
    // What is told of the first one is not of this box any more.
    act(() => { first.onOutput('late') })
    expect(status()).toBe('Running…')
    expect(screen.queryByRole('log')).toBeNull()
    unmount()
    inTheApp(true)
    await play()
    expect(terminals.create).toHaveBeenCalledTimes(2)
  })

  it('when the terminal ends with its command, lets it go unless the person has it as a tab', async () => {
    inTheApp(true)
    await play()
    await act(async () => { expect(given().run.onEnd(0, 't1')).toBe(false) })
    expect(terminals.kill).toHaveBeenCalledExactlyOnceWith('p1', 't1')
    // Its terminal is gone: a new one gets the command typed, not started again.
    terminals.isOpen.mockReturnValue(false)
    await press('Open in terminal')
    expect(terminals.createAndType).toHaveBeenCalledWith('p1', 'brew install swiftlint', { name: '1', conversationId: 'm1' })
    await play()
    addMissionTerminalTab('m1', 't1')
    await act(async () => { expect(given().run.onEnd(0, 't1')).toBe(true) })
    expect(terminals.kill).toHaveBeenCalledTimes(1)
  })

  it('where a terminal cannot be shared, the command has one of its own: it is stopped by closing it', async () => {
    terminals.create.mockResolvedValueOnce({ id: 'own' })
    inTheApp(true)
    await play()
    await press('Stop the command')
    expect(terminals.kill).toHaveBeenCalledExactlyOnceWith('p1', 'own')
    expect(terminals.stopRun).not.toHaveBeenCalled()
    expect(status()).toBe('Stopped')
  })

  it('a shell that takes no commands leaves it to a terminal of its own', async () => {
    inTheApp(true)
    await play()
    terminals.create.mockResolvedValueOnce({ id: 'own' })
    await act(async () => { given().run.onUnanswered!() })
    expect(terminals.create.mock.calls.map(([, opts]) => opts.shared)).toEqual([true, false])
    act(() => { given().run.onOutput('done here') })
    expect(screen.getByRole('log')).toHaveTextContent('done here')
    await act(async () => { given().run.onEnd(0, 'own') })
    expect(terminals.kill).toHaveBeenCalledExactlyOnceWith('p1', 'own')
    expect(status()).toBe('Finished')
  })

  it('leaves no box when no terminal could be opened', async () => {
    terminals.create.mockResolvedValueOnce(null)
    inTheApp(true)
    await play()
    expect(screen.queryByTestId('agent-command-output')).toBeNull()
  })

  it('outside a mission column runs it in that same terminal, shown in the panel', async () => {
    inTheApp(false)
    await play()
    expect(given()).toMatchObject({ conversationId: 'm1', shared: true, run: { command: 'brew install swiftlint' } })
    expect(terminals.setActive).toHaveBeenCalledWith('p1', 't1')
    expect(terminals.setVisibility).toHaveBeenCalledWith('p1', 'restored')
    expect(screen.getByTestId('agent-code-run')).toHaveAccessibleName('Running in the terminal')
    expect(screen.queryByTestId('agent-command-output')).toBeNull()
    expect(given().run.onEnd(0, 't1')).toBe(true)
    // Where the shell takes none, it is typed in a new one.
    await act(async () => { given().run.onUnanswered!() })
    expect(terminals.createAndType).toHaveBeenCalledWith('p1', 'brew install swiftlint\n', { name: 'brew install swiftlint', conversationId: 'm1' })
    expect(terminals.setActive).toHaveBeenLastCalledWith('p1', 'typed')
  })

  it('offers no Run outside a mission with a project, or when the panel shows another project', () => {
    const { unmount } = render(<AgentMessage role="assistant" content={REPLY} />)
    expect(screen.queryByTestId('agent-code-run')).toBeNull()
    unmount()
    desktop.activeProjectId = 'p2'
    inTheApp(false)
    expect(screen.queryByTestId('agent-code-run')).toBeNull()
  })
})
