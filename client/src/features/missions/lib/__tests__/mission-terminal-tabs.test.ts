import { beforeEach, describe, expect, it } from 'vitest'
import {
  activateMissionTerminalTab, addMissionTerminalTab, getMissionTerminalTabs, nextMissionTerminalName,
  pruneMissionTerminalTabs, removeMissionTerminalTab, renameMissionTerminalTab, resetMissionTerminalTabsForTests, restoreMissionTerminalTabs,
} from '../mission-terminal-tabs'

describe('mission terminal tabs', () => {
  beforeEach(() => resetMissionTerminalTabsForTests())

  it('first tab is "1" and becomes active (C13)', () => {
    expect(nextMissionTerminalName('A')).toBe('1')
    addMissionTerminalTab('A', 's1')
    expect(getMissionTerminalTabs('A').tabs.map(t => t.name)).toEqual(['1'])
    expect(getMissionTerminalTabs('A').active).toBe('s1')
  })

  it('after closing 3 of 1,2,3 the next is 4, and another mission starts at 1 (C18)', () => {
    for (const id of ['a1', 'a2', 'a3']) addMissionTerminalTab('A', id)
    removeMissionTerminalTab('A', 'a3')
    expect(addMissionTerminalTab('A', 'a4').name).toBe('4')
    expect(addMissionTerminalTab('B', 'b1').name).toBe('1')
  })

  it('restarts at 1 once every terminal tab is closed', () => {
    addMissionTerminalTab('A', 'a1'); addMissionTerminalTab('A', 'a2')
    removeMissionTerminalTab('A', 'a1'); removeMissionTerminalTab('A', 'a2')
    expect(addMissionTerminalTab('A', 'a3').name).toBe('1')
  })

  it('rename keeps the name across tab switches, ignores empty names, allows duplicates (C15)', () => {
    addMissionTerminalTab('A', 'a1'); addMissionTerminalTab('A', 'a2')
    renameMissionTerminalTab('A', 'a1', 'build')
    renameMissionTerminalTab('A', 'a2', '  ')
    activateMissionTerminalTab('A', null)
    activateMissionTerminalTab('A', 'a1')
    expect(getMissionTerminalTabs('A').tabs.map(t => t.name)).toEqual(['build', '2'])
    renameMissionTerminalTab('A', 'a2', 'build')
    expect(getMissionTerminalTabs('A').tabs.map(t => t.name)).toEqual(['build', 'build'])
    expect(addMissionTerminalTab('A', 'a3').name).toBe('3')
  })

  it('closing a tab only touches its own mission (C19) and moves focus to a neighbour', () => {
    addMissionTerminalTab('A', 'a1'); addMissionTerminalTab('A', 'a2'); addMissionTerminalTab('B', 'b1')
    removeMissionTerminalTab('A', 'a2')
    expect(getMissionTerminalTabs('A').active).toBe('a1')
    expect(getMissionTerminalTabs('B').tabs.map(t => t.sessionId)).toEqual(['b1'])
  })

  it('takes over the tabs of a moved mission and waits for their sessions', () => {
    restoreMissionTerminalTabs('A', { tabs: [{ sessionId: 'a1', name: 'build' }], active: 'a1', counter: 3 })
    pruneMissionTerminalTabs('A', new Set())
    expect(getMissionTerminalTabs('A')).toEqual({ tabs: [{ sessionId: 'a1', name: 'build' }], active: 'a1', counter: 3 })
    expect(addMissionTerminalTab('A', 'a2').name).toBe('4')
    restoreMissionTerminalTabs('B', undefined)
    expect(getMissionTerminalTabs('B').tabs).toEqual([])
  })

  it('prunes tabs whose session ended', () => {
    addMissionTerminalTab('A', 'a1'); addMissionTerminalTab('A', 'a2')
    pruneMissionTerminalTabs('A', new Set(['a1', 'a2']))
    pruneMissionTerminalTabs('A', new Set(['a2']))
    expect(getMissionTerminalTabs('A').tabs.map(t => t.sessionId)).toEqual(['a2'])
  })
})
