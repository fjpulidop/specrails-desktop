import { describe, expect, it } from 'vitest'
import { terminalLivesInMission } from '../terminal-placement'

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
