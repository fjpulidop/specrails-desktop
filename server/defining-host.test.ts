import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tieDefining } from './defining-host'
import { initDesktopDb } from './desktop-db'
import { setMissionHome } from './modules/agents/runtime/mission-home'
import { archiveAgentConversation, createAgentConversation, softDeleteAgentConversation } from './modules/agents/runtime/agent-store'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { getDefiningHost, setDefiningHost } from './modules/harness/runtime/harness-hosts'
import { noteTold } from './modules/harness/runtime/intent-news'
import { presentIntent } from './modules/harness/runtime/intent-service'
import { enqueueAgentInput } from './modules/missions/runtime/agent-input-store'
import { bindTurnNews, turnNews } from './modules/missions/runtime/turn-news'
import { changeIntentPart } from './modules/specs/domain/intent-card'
import { PERSON } from './modules/specs/domain/spec-history'
import { changeSpec } from './modules/specs/runtime/spec-records'

let root: string, env: BuildEnv, db: ReturnType<typeof initDesktopDb>, ended: ReturnType<typeof tieDefining>
const missions = { isBusy: vi.fn(() => false), startAutomaticTurn: vi.fn(async (): Promise<'started' | 'skipped'> => 'started') }
const mission = (project: string | null = 'shop'): string => createAgentConversation(db, { provider: 'claude', ...(project ? { pinnedProjectId: project } : {}) }).id
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'defining-host-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  db = initDesktopDb(':memory:')
  ended = tieDefining({ db, missions, envFor: project => project === 'shop' ? env : null })
})
afterEach(() => { setDefiningHost(null); bindTurnNews(null); db.close(); vi.clearAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

describe('the missions where Intents are defined', () => {
  it('begin their next turn with what the person did on the card, until one gets to its end', () => {
    const conversationId = mission()
    const { record } = presentIntent(PERSON, env, { conversationId }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'There is a button.' }] }, 'agent')
    noteTold(env, record)
    expect(turnNews(conversationId)).toBe('')
    changeSpec(PERSON, env, record.id, (now, at) => changeIntentPart(now, { criterion: 'C1', text: 'It is in the menu.' }, at))
    expect(turnNews(conversationId)).toContain('They rewrote C1: "It is in the menu."')
    ended(conversationId, false)
    expect(turnNews(conversationId)).toContain('They rewrote C1')
    ended(conversationId, true)
    expect(turnNews(conversationId)).toBe('')
  })
  it('have nothing to begin with when they are of no project, or of one that is not open', () => {
    for (const conversationId of [mission(null), mission('closed'), 'nobody']) {
      expect(turnNews(conversationId)).toBe('')
      expect(() => ended(conversationId, true)).not.toThrow()
    }
  })
  it('take messages while they are here and open', () => {
    const { takesMessages } = getDefiningHost()!, [open, archived, deleted, away] = [mission(), mission(), mission(), mission()]
    archiveAgentConversation(db, archived); archiveAgentConversation(db, deleted); softDeleteAgentConversation(db, deleted)
    setMissionHome(db, away, 'another-computer')
    expect([open, archived, deleted, away, 'nobody'].map(takesMessages)).toEqual([true, false, false, false, false])
  })
  it('are told something in a turn of their own, and it is known while it waits', async () => {
    const conversationId = mission(), host = getDefiningHost()!
    expect(await host.tell(conversationId, 'Settle M1.', 'intent:1')).toBe(true)
    expect(missions.startAutomaticTurn).toHaveBeenCalledWith(conversationId, 'Settle M1.', { turnKey: 'intent:1', label: 'Specrails' })
    missions.startAutomaticTurn.mockResolvedValueOnce('skipped')
    expect(await host.tell(conversationId, 'Settle M1.', 'intent:1')).toBe(false)
    expect(host.isWaiting(conversationId, 'intent:1')).toBe(false)
    enqueueAgentInput(db, { conversationId, queueId: 'intent:1', text: 'Settle M1.' })
    expect(host.isWaiting(conversationId, 'intent:1')).toBe(true)
  })
})
