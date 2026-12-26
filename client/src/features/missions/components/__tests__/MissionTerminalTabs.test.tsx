import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

const sessions: { id: string }[] = []
const create = vi.fn(async (_p: string, opts?: { name?: string }) => {
  const s = { id: `s${sessions.length + 1}`, name: opts?.name ?? '' }
  sessions.push(s)
  return s
})
const kill = vi.fn(async (_p: string, id: string) => { const i = sessions.findIndex(s => s.id === id); if (i >= 0) sessions.splice(i, 1) })
const rename = vi.fn(async () => true)

vi.mock('../../../terminals/context/TerminalsContext', () => ({
  useTerminals: () => ({ create, kill, rename }),
  useProjectTerminals: () => ({ sessions: [...sessions] }),
}))
vi.mock('../../../terminals/components/terminal/TerminalViewport', () => ({
  TerminalViewport: ({ activeId }: { activeId: string | null }) => <div data-testid="viewport">{activeId}</div>,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: { name?: string }) => o?.name ? `${k}:${o.name}` : k }) }))

import { MissionTerminalTabs, useMissionTerminalActions } from '../MissionTerminalTabs'
import { activateMissionTerminalTab, addMissionTerminalTab, resetMissionTerminalTabsForTests } from '../../lib/mission-terminal-tabs'

function Harness({ id }: { id: string }) {
  const a = useMissionTerminalActions(id, 'p1')
  return (
    <div>
      <button data-testid={`open-${id}`} onClick={() => void a.openTerminal()}>open</button>
      <MissionTerminalTabs conversationId={id} projectId="p1"><div data-testid={`chat-${id}`}>chat {id}</div></MissionTerminalTabs>
    </div>
  )
}
const wrap = (n: ReactNode) => n

describe('MissionTerminalTabs', () => {
  beforeEach(() => { resetMissionTerminalTabsForTests(); sessions.length = 0; vi.clearAllMocks() })

  it('renames the mission by double-clicking its tab; Escape and an empty name keep it', () => {
    act(() => { addMissionTerminalTab('a', 's1') })
    const onRename = vi.fn()
    render(<MissionTerminalTabs conversationId="a" projectId="p1" missionName="Login" onRenameMission={onRename}><div>chat</div></MissionTerminalTabs>)
    const edit = (value: string, key: string) => {
      fireEvent.doubleClick(screen.getByText('Login'))
      const input = screen.getByRole('textbox')
      expect(input).toHaveValue('Login')
      fireEvent.change(input, { target: { value } })
      fireEvent.keyDown(input, { key })
    }
    edit('Otro', 'Escape')
    edit('   ', 'Enter')
    expect(onRename).not.toHaveBeenCalled()
    edit('Registro', 'Enter')
    expect(onRename).toHaveBeenCalledWith('Registro')
  })

  it('names the mission tab after the mission, or generically while it has no title', () => {
    act(() => { addMissionTerminalTab('a', 's1') })
    const view = (name: string | null) => <MissionTerminalTabs conversationId="a" projectId="p1" missionName={name}><div>chat</div></MissionTerminalTabs>
    const { rerender } = render(view('Arreglar el login'))
    expect(screen.getAllByRole('tab')[0]).toHaveTextContent('Arreglar el login')
    rerender(view('  '))
    expect(screen.getAllByRole('tab')[0]).toHaveTextContent('terminalTabs.mission')
  })

  it('shows no tabs until the button is pressed, then Mission + "1" with the terminal active; the other mission is untouched (C11, C13)', async () => {
    render(wrap(<><Harness id="A" /><Harness id="B" /></>))
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
    await act(async () => { fireEvent.click(screen.getByTestId('open-A')) })
    const tabs = screen.getAllByRole('tab').map(t => t.textContent)
    expect(tabs).toEqual(['terminalTabs.mission', '1'])
    expect(screen.getAllByTestId('viewport')).toHaveLength(1)
    expect(screen.getByTestId('chat-B')).toBeTruthy()
    expect(create).toHaveBeenCalledWith('p1', expect.objectContaining({ conversationId: 'A' }))
  })

  it('returns to the mission without unmounting the conversation (C16)', async () => {
    render(<Harness id="A" />)
    await act(async () => { fireEvent.click(screen.getByTestId('open-A')) })
    const chat = screen.getByTestId('chat-A')
    fireEvent.click(screen.getAllByRole('tab')[0])
    expect(screen.getByTestId('chat-A')).toBe(chat)
    expect(screen.queryByTestId('viewport')).toBeNull()
    expect(kill).not.toHaveBeenCalled()
  })

  it('never remounts the conversation when the first terminal opens or the last one closes (C16)', async () => {
    render(<Harness id="A" />)
    const chat = screen.getByTestId('chat-A')
    await act(async () => { fireEvent.click(screen.getByTestId('open-A')) })
    expect(screen.getByTestId('chat-A')).toBe(chat)
    await act(async () => { fireEvent.click(screen.getByLabelText('terminalTabs.close:1')) })
    expect(screen.getByTestId('chat-A')).toBe(chat)
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
  })

  describe('coming back to the mission', () => {
    const column = (id: string) => <MissionTerminalTabs conversationId={id} projectId="p1" missionName={id}><div data-mission-composer><div role="textbox" tabIndex={0} aria-label={`chat ${id}`} /></div></MissionTerminalTabs>
    const chat = (id: string) => screen.getByRole('textbox', { name: `chat ${id}` })
    const inTerminal = (id: string, session: string) => act(() => { sessions.push({ id: session }); addMissionTerminalTab(id, session) })

    it('gives the focus to the chat box of that column, by its tab, by the shortcut and on closing the last terminal', async () => {
      render(<>{column('A')}{column('B')}</>)
      inTerminal('A', 's1')
      expect(chat('A')).not.toHaveFocus()
      act(() => { fireEvent.click(screen.getByRole('tab', { name: /^A/ })) })
      expect(chat('A')).toHaveFocus()
      act(() => { activateMissionTerminalTab('A', 's1') })
      chat('B').focus()
      act(() => { activateMissionTerminalTab('A', null) })
      expect(chat('A')).toHaveFocus()
      act(() => { activateMissionTerminalTab('A', 's1') })
      await act(async () => { fireEvent.click(screen.getByLabelText('terminalTabs.close:1')) })
      expect(chat('A')).toHaveFocus()
    })

    it('leaves the focus in the name when the person renames the mission from there', () => {
      render(column('A'))
      inTerminal('A', 's1')
      fireEvent.click(screen.getByRole('tab', { name: /^A/ }))
      fireEvent.doubleClick(screen.getByText('A'))
      expect(screen.getByRole('textbox', { name: 'header.rename' })).toHaveFocus()
    })

    it('takes it from no other field when it is the terminal that ended by itself', () => {
      const view = (id: string) => <><input aria-label="search" />{column(id)}</>
      const { rerender } = render(view('A'))
      inTerminal('A', 's1')
      screen.getByRole('textbox', { name: 'search' }).focus()
      act(() => { sessions.length = 0; rerender(view('A')) })
      expect(screen.queryAllByRole('tab')).toHaveLength(0)
      expect(screen.getByRole('textbox', { name: 'search' })).toHaveFocus()
      inTerminal('A', 's2')
      act(() => { (document.activeElement as HTMLElement).blur(); sessions.length = 0; rerender(view('A')) })
      expect(chat('A')).toHaveFocus()
    })
  })

  it('"+" adds the next number; closing kills only that session (C18, C19)', async () => {
    render(<Harness id="A" />)
    await act(async () => { fireEvent.click(screen.getByTestId('open-A')) })
    await act(async () => { fireEvent.click(screen.getByLabelText('terminalTabs.add')) })
    await act(async () => { fireEvent.click(screen.getByLabelText('terminalTabs.add')) })
    await act(async () => { fireEvent.click(screen.getByLabelText('terminalTabs.close:3')) })
    expect(kill).toHaveBeenCalledWith('p1', 's3')
    await act(async () => { fireEvent.click(screen.getByLabelText('terminalTabs.add')) })
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['terminalTabs.mission', '1', '2', '4'])
  })

  it('double-click renames: Enter saves, Escape discards, empty keeps (C15)', async () => {
    render(<Harness id="A" />)
    await act(async () => { fireEvent.click(screen.getByTestId('open-A')) })
    const edit = (value: string, key: string) => {
      fireEvent.doubleClick(screen.getByTitle('terminalTabs.renameHint'))
      const input = screen.getByLabelText('terminalTabs.rename')
      fireEvent.change(input, { target: { value } })
      fireEvent.keyDown(input, { key })
    }
    edit('build', 'Escape')
    expect(screen.getAllByRole('tab')[1].textContent).toBe('1')
    edit('', 'Enter')
    expect(screen.getAllByRole('tab')[1].textContent).toBe('1')
    edit('build', 'Enter')
    expect(screen.getAllByRole('tab')[1].textContent).toBe('build')
    fireEvent.click(screen.getAllByRole('tab')[0])
    fireEvent.click(screen.getAllByRole('tab')[1])
    expect(screen.getAllByRole('tab')[1].textContent).toBe('build')
    expect(rename).toHaveBeenCalledWith('p1', 's1', 'build')
  })
})
