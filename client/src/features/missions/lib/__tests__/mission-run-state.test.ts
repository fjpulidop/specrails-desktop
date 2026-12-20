import { describe, it, expect } from 'vitest'
import { RUN_STATES } from '../../../../components/ui/run-state/run-state'
import { MISSION_TONE_RUN_STATE, SUBAGENT_PHASE_RUN_STATE, missionRowRunState, missionToneRunState, subagentRunState } from '../mission-run-state'

describe('mission run states', () => {
  it('maps every value to a known RunState', () => {
    for (const table of [MISSION_TONE_RUN_STATE, SUBAGENT_PHASE_RUN_STATE]) {
      for (const state of Object.values(table)) expect(RUN_STATES).toContain(state)
    }
  })

  it('maps strip tones', () => {
    expect(missionToneRunState('running')).toBe('working')
    expect(missionToneRunState('launching')).toBe('queued')
    expect(missionToneRunState('decision')).toBe('review')
    expect(missionToneRunState('failed')).toBe('failed')
    expect(missionToneRunState('paused')).toBe('paused')
    expect(missionToneRunState('info')).toBe('stopped')
  })

  it('maps subagent phases', () => {
    expect(subagentRunState('running')).toBe('working')
    expect(subagentRunState('idle')).toBe('done')
    expect(subagentRunState('failed')).toBe('failed')
    expect(subagentRunState('killed')).toBe('stopped')
  })

  it('maps a mission row: what waits for the person first, then live work, then an unread reply', () => {
    const quiet = { attention: null, streaming: false, unread: false }
    expect(missionRowRunState(quiet)).toBeNull()
    expect(missionRowRunState({ ...quiet, unread: true })).toBe('needs-input')
    expect(missionRowRunState({ ...quiet, streaming: true, unread: true })).toBe('working')
    expect(missionRowRunState({ attention: 'decision', streaming: true, unread: true })).toBe('review')
    expect(missionRowRunState({ attention: 'failed', streaming: true, unread: false })).toBe('failed')
  })
})
