import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addMissionTerminal, toggleMissionTerminal } from '../mission-terminal-actions'
import { getMissionTerminalTabs, resetMissionTerminalTabsForTests } from '../mission-terminal-tabs'

const opening = (...ids: string[]) => ({ create: vi.fn(async () => ({ id: ids.length > 1 ? ids.shift()! : ids[0] }) as never), createAndType: vi.fn() })

describe('toggleMissionTerminal (keyboard shortcut in a mission)', () => {
  beforeEach(() => resetMissionTerminalTabsForTests())

  it('opens the terminal of the mission\'s commands as "1", goes back to the mission, and returns to it without another session', async () => {
    const terminals = opening('s1')
    await toggleMissionTerminal(terminals, 'A', 'p1')
    expect(getMissionTerminalTabs('A')).toMatchObject({ active: 's1', tabs: [{ sessionId: 's1', name: '1' }] })
    await toggleMissionTerminal(terminals, 'A', 'p1')
    expect(getMissionTerminalTabs('A').active).toBeNull()
    await toggleMissionTerminal(terminals, 'A', 'p1')
    expect(getMissionTerminalTabs('A').active).toBe('s1')
    expect(terminals.create).toHaveBeenCalledExactlyOnceWith('p1', { conversationId: 'A', shared: true })
  })

  it('pressed twice before it opens, there is one tab of it', async () => {
    const terminals = opening('s1')
    await Promise.all([toggleMissionTerminal(terminals, 'A', 'p1'), toggleMissionTerminal(terminals, 'A', 'p1')])
    expect(getMissionTerminalTabs('A')).toMatchObject({ active: 's1', tabs: [{ sessionId: 's1' }] })
  })

  it('the person\'s "+" is a terminal apart', async () => {
    const terminals = opening('s1', 's2')
    await toggleMissionTerminal(terminals, 'A', 'p1')
    await addMissionTerminal(terminals, 'A', 'p1')
    expect(terminals.create).toHaveBeenLastCalledWith('p1', { conversationId: 'A', name: '2' })
    expect(getMissionTerminalTabs('A').tabs.map((tab) => tab.sessionId)).toEqual(['s1', 's2'])
  })
})
