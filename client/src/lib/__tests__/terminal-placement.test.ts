import { describe, expect, it } from 'vitest'
import { missionInFocus, terminalLivesInMission } from '../terminal-placement'

describe('terminalLivesInMission', () => {
  it('is true only inside an open mission in agent mode (C21)', () => {
    expect(terminalLivesInMission({ uiMode: 'agent', onGlobalRoute: false, hasActiveMission: true })).toBe(true)
  })
  it('keeps the bottom panel everywhere else (C20)', () => {
    expect(terminalLivesInMission({ uiMode: 'kanban', onGlobalRoute: false, hasActiveMission: true })).toBe(false)
    expect(terminalLivesInMission({ uiMode: 'agent', onGlobalRoute: false, hasActiveMission: false })).toBe(false)
    expect(terminalLivesInMission({ uiMode: 'agent', onGlobalRoute: true, hasActiveMission: true })).toBe(false)
  })
})

describe('missionInFocus', () => {
  const [main, beside] = [{ id: 'main' }, { id: 'beside' }]

  it('is the mission of the column the person is in, never the one next to it', () => {
    expect(missionInFocus(null, main, [main, beside])).toBe(main)
    expect(missionInFocus('beside', main, [main, beside])).toBe(beside)
    expect(missionInFocus('beside', null, [beside])).toBe(beside)
    expect(missionInFocus('gone', main, [main])).toBeNull()
    expect(missionInFocus(null, null, [beside])).toBeNull()
  })
})
