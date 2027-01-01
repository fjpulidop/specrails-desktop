import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbInstance } from '../db'
import { initDesktopDb } from '../desktop-db'
import { newTurn, said, type PieceChange, type TurnPieces } from '../modules/agent-sessions'
import { createAgentConversation, listAgentMessages } from '../modules/agents/runtime/agent-store'
import { liveTurnEnded, liveTurnStarted } from '../modules/missions/runtime/mission-live'
import { followProcessTurn, type ProcessTurn } from '../modules/missions/runtime/process-turn'
import { transcribe, type TranscriptPort } from '../modules/missions/runtime/turn-transcript'
import type { AdapterEvent } from '../providers/types'
import type { WsMessage } from '../types'
import { MobileWsBridge } from './mobile-ws'

type Frame = Record<string, unknown> & { event: string }

describe('what a phone hears of what the agent says and does', () => {
  let db: DbInstance, port: TranscriptPort, mission: string, turn: ProcessTurn, bridge: MobileWsBridge, allowed: Set<string> | null

  /** A phone on the mission's screen. */
  function phone(watched: string[] | null = [mission]) {
    const handlers: Record<string, (data: unknown) => void> = {}, frames: Frame[] = []
    bridge.attach({ readyState: 1, send: (data) => { frames.push(JSON.parse(data) as Frame) }, on: (event, run) => { handlers[event] = run }, ping: () => {}, terminate: () => {}, close: () => {} }, 'phone')
    handlers.message!(JSON.stringify({ type: 'subscribe', projects: ['p1'], topics: ['missions'] }))
    const watch = (ids: string[]): void => handlers.message!(JSON.stringify({ type: 'watch_missions', conversationIds: ids }))
    if (watched) watch(watched)
    return { frames, watch, of: (...events: string[]) => frames.filter(({ event }) => events.includes(event)) }
  }
  /** The texts, put together as a phone does: each part says where it goes. */
  function read(frames: Frame[], held = new Map<string, string>()): Map<string, string> {
    for (const { event, messageId, offset, delta } of frames as Array<Frame & { messageId: string; offset: number; delta: string }>) {
      if (event !== 'agent_stream') continue
      const before = held.get(messageId) ?? ''
      expect(offset).toBeLessThanOrEqual(before.length)
      held.set(messageId, before + delta.slice(before.length - offset))
    }
    return held
  }
  const say = (text: string): void => turn.hear({ kind: 'text-delta', text } as AdapterEvent)
  const call = (name: string, input: unknown, toolUseId: string): void => turn.hear({ kind: 'tool-use', name, input, inputPreview: JSON.stringify(input), toolUseId } as AdapterEvent)
  const over = (toolUseId: string, outputPreview = 'ok'): void => turn.hear({ kind: 'tool-result', toolUseId, outputPreview, isError: false } as AdapterEvent)

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 10) })
    db = initDesktopDb(':memory:'); allowed = null
    mission = createAgentConversation(db, { provider: 'claude', model: 'm' }).id
    bridge = new MobileWsBridge({ missionProjectFor: () => 'p1', allowedProjectsFor: () => allowed })
    port = { db, send: (message) => bridge.dispatch(message as unknown as WsMessage), importImage: (path) => `att:${path}` }
    turn = followProcessTurn(port, mission, 't1')
  })
  afterEach(() => { bridge.stop(); liveTurnEnded(mission, 'person'); liveTurnEnded(mission, 'background'); db.close(); vi.useRealTimers() })

  it('gathers the words into few frames, each saying where it goes, and closes the message without repeating it', () => {
    const { frames } = phone()
    for (const word of ['Three ', 'tests ', 'fail ', 'here.\n\n']) { say(word); vi.advanceTimersByTime(30) }
    vi.advanceTimersByTime(200)
    const [{ id, created_at }] = (turn.end(true), listAgentMessages(db, mission))
    expect(frames).toEqual([
      { type: 'mission.updated', projectId: 'p1', conversationId: mission, event: 'agent_stream', messageId: id, offset: 0, delta: 'Three tests fail here.\n\n', turnId: 't1', origin: 'user', startedAt: '2026-12-25T10:00:00.000Z' },
      { type: 'mission.updated', projectId: 'p1', conversationId: mission, event: 'agent_message', timestamp: '2026-12-25T10:00:00.320Z', complete: true, message: { id, role: 'assistant', created_at, turn_origin: 'user', core_turn_id: 't1', length: 22 } },
    ])
  })

  it('sends what it has gathered when it is asked to, once', () => {
    const { frames, of } = phone()
    say('Three tests '); say('fail ')
    expect(of('agent_stream')).toEqual([])
    bridge.tellMissionsNow()
    expect(of('agent_stream')).toMatchObject([{ offset: 0, delta: 'Three tests fail ' }])
    bridge.tellMissionsNow()
    expect(of('agent_stream')).toHaveLength(1)
    say('here.\n\n'); vi.advanceTimersByTime(200)
    expect([...read(frames).values()]).toEqual(['Three tests fail here.\n\n'])
  })

  it('what is said before the work, the work, and what is said after it are three messages, in their order', () => {
    const { frames, of } = phone()
    say('I look at the rules first.'); vi.advanceTimersByTime(200)
    call('Bash', { command: 'cat /private/keys' }, 'a'); vi.advanceTimersByTime(50); over('a', 'the secret of the file')
    say('Both '); say('are fine.'); turn.end(true)
    const rows = listAgentMessages(db, mission)
    expect([...read(frames)]).toEqual([[rows[0]!.id, 'I look at the rules first.'], [rows[2]!.id, 'Both are fine.']])
    expect(of('agent_message').map(({ message }) => message)).toMatchObject([
      { id: rows[0]!.id, length: 26 },
      { id: rows[1]!.id, role: 'system', core_turn_id: 't1', card: { kind: 'turn-work', turnId: 't1', calls: 1, running: 0, failed: 0, asked: 0, did: [{ do: 'run', n: 1 }], startedAt: '2026-12-25T10:00:00.200Z', endedAt: '2026-12-25T10:00:00.250Z' } },
      { id: rows[2]!.id, length: 14 },
    ])
    // The call that was running is told; that it ended is in the message with the work, which came at once.
    expect(of('agent_tool', 'agent_tool_result')).toMatchObject([{ event: 'agent_tool', tool: 'Bash', do: 'run', turnId: 't1', origin: 'user', workId: rows[1]!.id, startedAt: '2026-12-25T10:00:00.200Z', work: { calls: 1, running: 1, endedAt: null } }])
    vi.advanceTimersByTime(2_000)
    expect(JSON.stringify(frames)).not.toMatch(/keys|secret|cat /)
    expect(of('agent_tool', 'agent_tool_result')).toHaveLength(1)
  })

  it('a path never leaves, also when it comes in parts', () => {
    const { frames } = phone()
    const [, user, folder] = os.homedir().split('/')
    for (const part of ['It is in /', `${user}/${folder}`.slice(0, 5), `${user}/${folder}`.slice(5), '/shop/no', 'tes.md, and in /Vol', 'umes/Work/plan.md too.']) { say(part); vi.advanceTimersByTime(210) }
    turn.end(true)
    expect([...read(frames).values()]).toEqual(['It is in ~/shop/notes.md, and in [path] too.'])
    expect(frames.some(({ event }) => event === 'agent_text_changed')).toBe(false)
  })

  it('holds back a last word that could still grow, for a second at most, and never Chinese or Japanese', () => {
    const { frames } = phone()
    say('All of it works'); vi.advanceTimersByTime(900)
    expect([...read(frames).values()]).toEqual(['All of it '])
    vi.advanceTimersByTime(300)
    expect([...read(frames).values()]).toEqual(['All of it works'])
    turn.messageTaken(); frames.length = 0
    say('三つの試験が'); vi.advanceTimersByTime(210)
    expect([...read(frames).values()]).toEqual(['三つの試験が'])
  })

  it('says that the text changed when a word that had gone turns out to be the beginning of a path', () => {
    const { frames, of } = phone()
    say('Look in /Volumes'); vi.advanceTimersByTime(1_300)
    expect([...read(frames).values()]).toEqual(['Look in /Volumes'])
    say('/Work/plan.md for it.'); vi.advanceTimersByTime(1_300)
    expect(of('agent_text_changed')).toHaveLength(1)
    // The phone reads it again, and what comes goes after what it read.
    frames.length = 0
    say(' Done.'); vi.advanceTimersByTime(1_300)
    expect([...read(frames, new Map([[String(frames[0]!.messageId), 'Look in [path] for it.']])).values()]).toEqual(['Look in [path] for it. Done.'])
  })

  it('whoever comes in the middle gets what follows, and of what was said already only how long it is', () => {
    say('One thing. '); vi.advanceTimersByTime(210)
    const { frames, of } = phone()
    say('Another. '); vi.advanceTimersByTime(210)
    expect(frames).toMatchObject([{ event: 'agent_stream', offset: 11, delta: 'Another. ' }])
    expect(frames[0]).not.toHaveProperty('turnId')
    turn.messageTaken(); say('Whole.'); frames.length = 0
    const late = phone()
    turn.end(true)
    expect(late.of('agent_stream')).toMatchObject([{ offset: 0, delta: 'Whole.' }])
    expect(of('agent_message')).toMatchObject([{ complete: true, message: { length: 6 } }])
  })

  it('a text that nobody followed closes with its length, without its words', () => {
    say('Nobody was looking.'); vi.advanceTimersByTime(210)
    const { frames } = phone()
    turn.end(true)
    expect(frames).toMatchObject([{ event: 'agent_message', complete: true, message: { length: 19 } }])
  })

  it('two phones hear the same, and one that looks at another mission hears nothing of this one', () => {
    const one = phone(), two = phone(null), elsewhere = phone(['another'])
    say('Hello. '); vi.advanceTimersByTime(210); call('Read', { file_path: 'a.ts' }, 'a'); over('a'); turn.end(true)
    bridge.dispatch({ type: 'agent_done', conversationId: mission, fullText: 'Hello.', timestamp: 't' } as unknown as WsMessage)
    expect(two.frames).toEqual(one.frames)
    expect(one.frames.length).toBeGreaterThan(3)
    expect(elsewhere.frames).toEqual([{ type: 'mission.updated', projectId: 'p1', conversationId: mission, event: 'agent_done', timestamp: 't' }])
  })

  it('a phone that goes to another mission and comes back goes on from where the text is', () => {
    const { frames, watch } = phone()
    say('One. '); vi.advanceTimersByTime(210)
    watch(['another']); say('Two. '); vi.advanceTimersByTime(210)
    watch([mission]); say('Three. '); vi.advanceTimersByTime(210)
    expect(frames.map(({ offset, delta }) => [offset, delta])).toEqual([[0, 'One. '], [10, 'Three. ']])
  })

  it('sends a long text in parts, and stops following one that is very long until it is whole', () => {
    const { frames, of } = phone()
    const text = `${'word '.repeat(8_000)}\n`
    say(text); vi.advanceTimersByTime(210)
    expect(of('agent_stream').map(({ delta }) => String(delta).length)).toEqual([16_000, 16_000, 8_001])
    expect([...read(frames).values()]).toEqual([text])
    say('word '.repeat(12_000)); vi.advanceTimersByTime(210); say('And more.'); vi.advanceTimersByTime(1_200)
    expect([...read(frames).values()][0]).toHaveLength(80_000)
    turn.end(true)
    expect(frames.at(-1)).toMatchObject({ event: 'agent_message', complete: false })
    expect([...read(frames).values()][0]).toHaveLength(80_000)
  })

  it('says that what was being written is not there when it was the error of the provider, and says no more of it', () => {
    const { frames, of } = phone()
    const error = 'API Error: 529 Overloaded. Try again in a moment.'
    say('I look first.'); vi.advanceTimersByTime(210)
    call('Read', { file_path: 'a.ts' }, 'a'); over('a')
    // In pieces: whole, it is never told at all.
    say(error.slice(0, 6)); vi.advanceTimersByTime(210); say(error.slice(6)); vi.advanceTimersByTime(210); say(' '); turn.end(false, error); vi.advanceTimersByTime(2_000)
    const { messageId } = frames.filter(({ event }) => event === 'agent_stream').at(-1)!
    expect(of('agent_message_withdrawn')).toEqual([{ type: 'mission.updated', projectId: 'p1', conversationId: mission, event: 'agent_message_withdrawn', messageId, timestamp: expect.any(String) }])
    expect(frames.at(-1)!.event).toBe('agent_message_withdrawn')
    expect(listAgentMessages(db, mission).map(({ role }) => role)).toEqual(['assistant', 'system'])
  })

  it('an image has to be read', () => {
    const { frames } = phone()
    turn.hear({ kind: 'image', imageId: 'i', path: '/g/shop.png', mimeType: 'image/png' } as AdapterEvent)
    expect(frames).toMatchObject([{ event: 'agent_message', complete: false, message: { role: 'assistant', length: 0 } }])
  })

  it('tells the tools twice a second at most, the last news always', () => {
    const { of } = phone()
    for (let i = 0; i < 20; i++) { call('Read', { file_path: `${i}.ts` }, `c${i}`); vi.advanceTimersByTime(50); over(`c${i}`); vi.advanceTimersByTime(50) }
    vi.advanceTimersByTime(1_000)
    const told = of('agent_tool', 'agent_tool_result')
    expect(told.length).toBeGreaterThan(3)
    expect(told.length).toBeLessThanOrEqual(6)
    expect(told.at(-1)).toMatchObject({ event: 'agent_tool_result', work: { calls: 20, running: 0, did: [{ do: 'read', n: 20 }] } })
  })

  it('a turn the agent runs on its own is told apart from the person\'s', () => {
    const { of } = phone(), at = '2026-12-25T10:00:00.000Z'
    liveTurnStarted(mission, 'background', { turnId: 'b1', origin: 'subagent', startedAt: at })
    let own: TurnPieces = newTurn('b1', at)
    const sayOnItsOwn = (delta: string): void => {
      let changes: PieceChange[]
      ;[own, changes] = said(own, { delta, at })
      for (const change of changes) transcribe(port, { conversationId: mission, turnId: 'b1', origin: 'subagent', coreSessionId: mission }, change)
    }
    say('For you. '); sayOnItsOwn('The review is done. ')
    vi.advanceTimersByTime(210)
    expect(of('agent_stream')).toMatchObject([{ turnId: 't1', origin: 'user', delta: 'For you. ' }, { turnId: 'b1', origin: 'subagent', delta: 'The review is done. ' }])
    call('Read', { file_path: 'a.ts' }, 'a')
    expect(of('agent_tool')).toMatchObject([{ turnId: 't1', origin: 'user' }])
    // The end of one leaves the other as it was.
    turn.end(true); liveTurnEnded(mission, 'person')
    bridge.dispatch({ type: 'agent_done', conversationId: mission, timestamp: 't' } as unknown as WsMessage)
    sayOnItsOwn('All good. '); vi.advanceTimersByTime(210)
    expect(of('agent_stream').at(-1)).toMatchObject({ offset: 20, delta: 'All good. ' })
  })

  it('sends nothing of what it was holding to a phone that may no longer see the mission', () => {
    const { frames } = phone()
    say('Private. ')
    allowed = new Set(['p1'])
    vi.advanceTimersByTime(200); turn.end(true)
    expect(frames).toEqual([])
  })

  it('how far the plan is comes with its news, and of any other row only that there is one', () => {
    const { frames } = phone(), row = (content: object): void => bridge.dispatch({ type: 'agent_system_row', conversationId: mission, messageId: 'r', ...content, timestamp: 't' } as unknown as WsMessage)
    row({ kind: 'mission-plan', v: 2, title: 'Checkout', source: 'todo', at: '2026-12-25T10:00:00.000Z', steps: [{ id: 's1', content: 'Read /Users/anna/shop/rules.md', status: 'completed' }, { id: 's2', content: 'Write it', status: 'in_progress' }] })
    row({ kind: 'policy-denied', reason: 'why' })
    expect(frames.map(({ plan }) => plan)).toEqual([
      { title: 'Checkout', at: '2026-12-25T10:00:00.000Z', steps: [{ id: 's1', content: expect.not.stringContaining('/Users'), status: 'completed' }, { id: 's2', content: 'Write it', status: 'in_progress' }] },
      undefined,
    ])
    expect(JSON.stringify(frames)).not.toContain('why')
  })

  it('that the agent has read a message says which one', () => {
    const { frames } = phone()
    for (const messageId of ['m1', undefined]) bridge.dispatch({ type: 'agent_input_receipt', conversationId: mission, queueId: 'q', messageId, receipt: 'read', timestamp: 't' } as unknown as WsMessage)
    expect(frames).toMatchObject([{ event: 'agent_input_receipt', messageId: 'm1', receipt: 'read' }, { event: 'agent_input_receipt' }])
    expect(frames[1]).not.toHaveProperty('receipt')
  })

  it('says which notice it is only when the provider lost its connection', () => {
    const { frames } = phone()
    for (const code of ['provider.retrying', 'provider.other']) bridge.dispatch({ type: 'agent_session_notice', conversationId: mission, code, message: 'why', timestamp: 't' } as unknown as WsMessage)
    expect(frames.map(({ code }) => code)).toEqual(['provider.retrying', undefined])
    expect(JSON.stringify(frames)).not.toContain('why')
  })
})
