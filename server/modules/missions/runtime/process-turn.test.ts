import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import type { AdapterEvent } from '../../../providers/types'
import { createAgentConversation, listAgentMessages } from '../../agents/runtime/agent-store'
import { liveTurnEnded, liveTurnOf } from './mission-live'
import { followProcessTurn, type ProcessTurn } from './process-turn'
import { pieceIdOf } from './turn-transcript'

describe('a turn that does not run in Core', () => {
  let db: DbInstance, mission: string, told: Array<Record<string, unknown>>, turn: ProcessTurn
  const say = (text: string): AdapterEvent => ({ kind: 'text-delta', text })
  const call = (name: string, input: unknown, toolUseId?: string): AdapterEvent => ({ kind: 'tool-use', name, input, inputPreview: JSON.stringify(input), ...(toolUseId ? { toolUseId } : {}) }) as AdapterEvent
  const rows = () => listAgentMessages(db, mission).map(({ role, content }) => role === 'assistant' ? content : (JSON.parse(content) as { did: unknown[] }).did)

  beforeEach(() => {
    db = initDesktopDb(':memory:'); told = []
    mission = createAgentConversation(db, { provider: 'gemini', model: 'm' }).id
    turn = followProcessTurn({ db, send: (message) => told.push(message), importImage: (path) => `att:${path}` }, mission, 'attempt-1')
  })
  afterEach(() => { liveTurnEnded(mission, 'person'); db.close(); vi.restoreAllMocks() })

  it('leaves the same messages as one that does: what it said, and the work between one thing and the next', () => {
    for (const event of [say('I look at '), say('the rules.'), call('Read', { file_path: 'a.ts' }, 'a'), { kind: 'tool-result', toolUseId: 'a', outputPreview: 'ok', isError: false } as AdapterEvent, call('Bash', { command: 'npm test' }, 'b'), { kind: 'tool-result', toolUseId: 'b', outputPreview: 'Exit code 1', isError: true } as AdapterEvent, say('One test fails.')]) turn.hear(event)
    expect(liveTurnOf(mission, 'person')).toMatchObject({ turnId: 'attempt-1', piece: { kind: 'said', text: 'One test fails.' } })
    turn.end(true)
    expect(rows()).toEqual(['I look at the rules.', [{ do: 'read', n: 1 }, { do: 'run', n: 1 }], 'One test fails.'])
    const messages = listAgentMessages(db, mission)
    expect(messages.map(({ id, core_turn_id }) => [id, core_turn_id])).toEqual([0, 1, 2].map((index) => [pieceIdOf({ conversationId: mission, turnId: 'attempt-1', coreSessionId: null }, index), 'attempt-1']))
    // Its calls are nowhere to be read again.
    expect(JSON.parse(messages[1]!.content)).toMatchObject({ failed: 0, erred: 1 })
    expect(JSON.parse(messages[1]!.content)).not.toHaveProperty('session')
    expect(told.filter(({ type }) => type === 'agent_message')).toHaveLength(3)
  })

  it('a call whose provider says neither its id nor its end is over when something else comes', () => {
    turn.hear(call('read_file', { path: 'a.ts' }))
    expect(liveTurnOf(mission, 'person')!.piece).toMatchObject({ work: { running: 1 } })
    turn.hear(call('read_file', { path: 'b.ts' }))
    expect(liveTurnOf(mission, 'person')!.piece).toMatchObject({ work: { running: 1, did: [{ do: 'read', n: 1 }] } })
    // Empty lines are not something else.
    turn.hear(say('\n'))
    expect(liveTurnOf(mission, 'person')!.piece).toMatchObject({ work: { running: 1 } })
    turn.hear(say('Both are fine.'))
    turn.end(true)
    expect(rows()).toEqual([[{ do: 'read', n: 2 }], 'Both are fine.'])
  })

  it('a message that the agent takes in the middle ends what it was saying', () => {
    turn.hear(say('I will use red.')); turn.messageTaken(); turn.hear(say('Blue, then.')); turn.end(true)
    expect(rows()).toEqual(['I will use red.', 'Blue, then.'])
  })

  it('an image is a thing said of its own', () => {
    turn.hear({ kind: 'image', imageId: 'i', path: '/g/shop.png', mimeType: 'image/png' } as AdapterEvent); turn.end(true)
    expect(listAgentMessages(db, mission)).toMatchObject([{ content: '', attachment_ids: ['att:/g/shop.png'] }])
  })

  it('goes on, without a word, when its mission was deleted or its database fails', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    turn.hear(say('I look.'))
    db.prepare('DELETE FROM agent_conversations WHERE id = ?').run(mission)
    expect(() => { turn.hear(say(' More.')); turn.end(true) }).not.toThrow()
    expect([rows(), error.mock.calls]).toEqual([[], []])
    const other = createAgentConversation(db, { provider: 'gemini', model: 'm' }).id
    const broken = followProcessTurn({ db, send: () => {}, importImage: () => null }, other, 'attempt-2')
    db.exec('DROP TABLE agent_messages')
    expect(() => { broken.hear(say('Hello')); broken.end(true) }).not.toThrow()
    expect(error).toHaveBeenCalled()
    liveTurnEnded(other, 'person')
  })
})
