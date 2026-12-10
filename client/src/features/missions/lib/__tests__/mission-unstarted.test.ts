import { expect, it } from 'vitest'
import { isUnstartedMission } from '../mission-unstarted'

const mission = { session_id: null, forkSource: undefined }

it('a new mission, and a mission nobody has written in, read as unstarted', () => {
  expect(isUnstartedMission(null, 0, false)).toBe(true)
  expect(isUnstartedMission(mission, 0, false)).toBe(true)
})

it('messages, a turn in flight, an agent session or a branch make it a mission in progress', () => {
  expect(isUnstartedMission(mission, 1, false)).toBe(false)
  expect(isUnstartedMission(mission, 0, true)).toBe(false)
  // Messages still loading for a mission that ran: never the new-mission screen.
  expect(isUnstartedMission({ ...mission, session_id: 'sess' }, 0, false)).toBe(false)
  expect(isUnstartedMission({ ...mission, forkSource: { conversationId: 'c0', messageId: 'm1', title: null } }, 0, false)).toBe(false)
})
