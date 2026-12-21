import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toggleMissionTerminal } from '../mission-terminal-actions'
import { getMissionTerminalTabs, resetMissionTerminalTabsForTests } from '../mission-terminal-tabs'

describe('toggleMissionTerminal (keyboard shortcut in a mission)', () => {
  beforeEach(() => resetMissionTerminalTabsForTests())

  it('opens terminal "1", goes back to the mission, and returns to it without another session', async () => {
    const terminals = { create: vi.fn(async () => ({ id: 's1' }) as never), createAndType: vi.fn() }
    await toggleMissionTerminal(terminals, 'A', 'p1')
    expect(getMissionTerminalTabs('A').active).toBe('s1')
    await toggleMissionTerminal(terminals, 'A', 'p1')
    expect(getMissionTerminalTabs('A').active).toBeNull()
    await toggleMissionTerminal(terminals, 'A', 'p1')
    expect(getMissionTerminalTabs('A').active).toBe('s1')
    expect(terminals.create).toHaveBeenCalledTimes(1)
  })
})
