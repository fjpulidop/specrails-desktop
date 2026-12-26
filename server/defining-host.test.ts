import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tieDefining, type DefiningTies } from './defining-host'
import { initDesktopDb } from './desktop-db'
import { setMissionHome } from './modules/agents/runtime/mission-home'
import { archiveAgentConversation, createAgentConversation, softDeleteAgentConversation } from './modules/agents/runtime/agent-store'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { getDefiningHost, setDefiningHost } from './modules/harness/runtime/harness-hosts'
import { noteTold } from './modules/harness/runtime/intent-news'
import { presentIntent } from './modules/harness/runtime/intent-service'
import { summaryOf } from './modules/harness/runtime/intent-shown'
import { askForRest } from './modules/harness/runtime/rest-service'
import { deletePendingAgentInput, deliverAgentInput, enqueueAgentInput } from './modules/missions/runtime/agent-input-store'
import { bindTurnNews, turnNews } from './modules/missions/runtime/turn-news'
import { changeIntentPart } from './modules/specs/domain/intent-card'
import { PERSON } from './modules/specs/domain/spec-history'
import { changeSpec, loadSpec } from './modules/specs/runtime/spec-records'

let root: string, env: BuildEnv, db: ReturnType<typeof initDesktopDb>, turns: ReturnType<typeof tieDefining>
/** What they say in a mission waits in its queue while its agent is at work, as in the one that is running. */
const queued = async (conversationId: string, text: string, { queueId }: { queueId?: string } = {}): Promise<void> => { enqueueAgentInput(db, { conversationId, queueId, text }) }
const missions = {
  isBusy: vi.fn(() => false), startAutomaticTurn: vi.fn(async (): Promise<'started' | 'skipped'> => 'started'), sendMessage: vi.fn(queued),
  networkWait: vi.fn((): object | null => null), controlNetworkWait: vi.fn(() => ({ ok: true })),
}
const moved = vi.fn()
const mission = (project: string | null = 'shop'): string => createAgentConversation(db, { provider: 'claude', ...(project ? { pinnedProjectId: project } : {}) }).id
// A turn that ends is looked at a moment later: with a clock of its own, no test hears of the one before.
beforeEach(() => {
  vi.useFakeTimers()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'defining-host-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
  db = initDesktopDb(':memory:')
  turns = tieDefining({ db, missions: missions as unknown as DefiningTies['missions'], envFor: project => project === 'shop' ? env : null, moved })
})
afterEach(() => { vi.useRealTimers(); setDefiningHost(null); bindTurnNews(null); db.close(); vi.clearAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

describe('the missions where Intents are defined', () => {
  it('begin their next turn with what the person did on the card, until one gets to its end', () => {
    const conversationId = mission()
    const { record } = presentIntent(PERSON, env, { conversationId }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'There is a button.' }] }, 'agent')
    noteTold(env, record)
    expect(turnNews(conversationId)).toBe('')
    changeSpec(PERSON, env, record.id, (now, at) => changeIntentPart(now, { criterion: 'C1', text: 'It is in the menu.' }, at))
    expect(turnNews(conversationId)).toContain('They rewrote C1: "It is in the menu."')
    turns.ended(conversationId, false)
    expect(turnNews(conversationId)).toContain('They rewrote C1')
    turns.ended(conversationId, true)
    expect(turnNews(conversationId)).toBe('')
  })
  it('have nothing to begin with when they are of no project, or of one that is not open', () => {
    for (const conversationId of [mission(null), mission('closed'), 'nobody']) {
      expect(turnNews(conversationId)).toBe('')
      expect(() => { turns.ended(conversationId, true); turns.takenBack(conversationId) }).not.toThrow()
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

  describe('and what comes after an Intent is asked for', () => {
    const LATER = ['Import them from a file.', 'Send the list by mail.'], TEXT = 'Define this too: import them, and send the list.'
    let conversationId: string, id: number
    const now = () => { const record = loadSpec(env, id).record; return summaryOf(env, record).rest }
    beforeEach(() => {
      conversationId = mission()
      id = presentIntent(PERSON, env, { conversationId }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'There is a button.' }], later: LATER }, 'agent').record.id
    })
    const press = (): void => askForRest(env, id, TEXT, { language: 'en' })
    const ends = async (): Promise<void> => { turns.ended(conversationId, false); await vi.advanceTimersByTimeAsync(600) }

    it('is one more message of theirs, that waits its turn, and its agent is told what to write when it takes it', async () => {
      press()
      const [sent] = missions.sendMessage.mock.calls
      expect(sent).toEqual([conversationId, TEXT, { language: 'en', queueId: expect.stringMatching(/^define-later:/), deliveryMode: 'queue' }])
      expect(now()).toEqual({ state: 'writing' })
      expect(turnNews(conversationId)).toBe('')
      // The turn that was going on ends: this one is still to begin.
      await ends()
      expect(now()).toEqual({ state: 'writing' })
      deliverAgentInput(db, conversationId, sent![2]!.queueId!)
      expect(turnNews(conversationId)).toContain('1. Import them from a file.')
      expect(moved).not.toHaveBeenCalled()
    })
    it('and says why it is not written, once nothing is at work there, to every window', async () => {
      press()
      deliverAgentInput(db, conversationId, missions.sendMessage.mock.calls[0]![2]!.queueId!)
      missions.isBusy.mockReturnValueOnce(true).mockReturnValueOnce(true)
      turns.ended(conversationId, false)
      await vi.advanceTimersByTimeAsync(1_100)
      expect(now()).toEqual({ state: 'writing' })
      await vi.advanceTimersByTimeAsync(600)
      expect(now()).toEqual({ state: 'failed', why: 'unfinished' })
      expect(moved).toHaveBeenCalledWith('shop', expect.objectContaining({ id }))
      // Its agent goes on with it at its next turn, and that is seen too.
      expect(turnNews(conversationId)).toContain('just as it stands')
      expect([now(), moved.mock.calls.length]).toEqual([{ state: 'writing' }, 2])
    })
    it('and goes on when the network is what it waits for', async () => {
      press()
      deliverAgentInput(db, conversationId, missions.sendMessage.mock.calls[0]![2]!.queueId!)
      missions.networkWait.mockReturnValue({ since: 'now' })
      await ends()
      expect(now()).toEqual({ state: 'failed', why: 'network' })
      press()
      expect(missions.controlNetworkWait).toHaveBeenCalledWith(conversationId, 'resume')
      expect([now(), missions.sendMessage.mock.calls.length]).toEqual([{ state: 'writing' }, 1])
    })
    it('and is offered again when they take the message back, or when it cannot be said', () => {
      press()
      turns.takenBack(conversationId)
      expect(moved).not.toHaveBeenCalled()
      deletePendingAgentInput(db, conversationId, missions.sendMessage.mock.calls[0]![2]!.queueId!)
      turns.takenBack(conversationId)
      expect(now()).toEqual({ state: 'offered' })
      expect(moved).toHaveBeenCalledWith('shop', expect.objectContaining({ id }))
      missions.sendMessage.mockImplementationOnce(async () => { throw new Error('its queue is full') })
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      expect(press).toThrow()
      expect(now()).toEqual({ state: 'offered' })
      said.mockRestore()
    })
  })
})
