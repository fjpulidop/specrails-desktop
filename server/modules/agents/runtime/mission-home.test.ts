import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { createAgentConversation, getAgentConversation } from './agent-store'
import { bindMissionHomes, elsewhereText, missionHome, missionsElsewhere, setMissionHome, settleMissionHome } from './mission-home'

let db: DbInstance, mission: string
const SINCE = '2026-12-23T09:00:00.000Z'
const elsewhere = () => getAgentConversation(db, mission)!.elsewhere
beforeEach(() => {
  db = initDesktopDb(':memory:')
  mission = createAgentConversation(db, { provider: 'claude' }).id
  bindMissionHomes({ isHere: id => id === 'laptop', nameOf: id => id === 'tower' ? 'Tower' : '' })
})
afterEach(() => { bindMissionHomes(null); db.close() })

describe('which computer has a mission', () => {
  it('is this one unless something else is known, also with nobody signed in', () => {
    expect([elsewhere(), missionHome(db, mission), missionsElsewhere(db)]).toEqual([undefined, { id: mission, projectId: null }, []])
    bindMissionHomes(null)
    setMissionHome(db, mission, 'tower')
    expect(elsewhere()).toEqual({ computerId: 'tower', name: '' })
    expect(elsewhereText(elsewhere()!)).toContain('another of your computers')
  })
  it('is this one for all of them while profiles are switched off, as nobody could bring one here, and is known again afterwards', () => {
    setMissionHome(db, mission, 'tower')
    bindMissionHomes('all-here')
    expect([elsewhere(), missionHome(db, mission)?.elsewhere]).toEqual([undefined, undefined])
    bindMissionHomes({ isHere: () => false, nameOf: () => 'Tower' })
    expect(elsewhere()).toEqual({ computerId: 'tower', name: 'Tower' })
  })
  it('says what changed, and leaves its place in the lists as it was', () => {
    db.prepare("UPDATE agent_conversations SET updated_at = '2026-01-01 00:00:00' WHERE id = ?").run(mission)
    expect([setMissionHome(db, mission, 'tower', SINCE), setMissionHome(db, mission, 'tower', SINCE), setMissionHome(db, mission, 'tower')]).toEqual([true, false, true])
    expect([setMissionHome(db, mission, null, SINCE), setMissionHome(db, mission, null)]).toEqual([true, false])
    expect(getAgentConversation(db, mission)).toMatchObject({ updated_at: expect.stringContaining('2026-01-01') })
    expect(elsewhere()).toBeUndefined()
  })
  it('one that is being brought here is of here only when that is settled, and does not say who works in it', () => {
    setMissionHome(db, mission, 'laptop', SINCE)
    expect(elsewhere()).toEqual({ computerId: 'laptop', name: '', coming: true })
    expect([setMissionHome(db, mission, null), elsewhere()?.coming]).toEqual([false, true])
    expect([settleMissionHome(db, mission), settleMissionHome(db, mission), elsewhere()]).toEqual([true, false, undefined])
  })
  it('whose computer nobody sees says so beside what it was doing, and nothing of one that was not working', () => {
    let gone = false
    bindMissionHomes({ isHere: id => id === 'laptop', nameOf: () => 'Tower', isGone: () => gone })
    setMissionHome(db, mission, 'tower', SINCE)
    expect(elsewhere()).toEqual({ computerId: 'tower', name: 'Tower', workingSince: SINCE })
    gone = true
    expect(elsewhere()).toEqual({ computerId: 'tower', name: 'Tower', workingSince: SINCE, gone: true })
    setMissionHome(db, mission, 'tower')
    expect(elsewhere()).toEqual({ computerId: 'tower', name: 'Tower' })
  })
  it('one in the trash is of nobody who asks for it, and still frees itself with the others', () => {
    setMissionHome(db, mission, 'tower')
    db.prepare('UPDATE agent_conversations SET deleted_at = ? WHERE id = ?').run(SINCE, mission)
    expect([missionHome(db, mission), missionsElsewhere(db).map(({ id }) => id), missionsElsewhere(db, 'shop')]).toEqual([undefined, [mission], []])
  })
})
