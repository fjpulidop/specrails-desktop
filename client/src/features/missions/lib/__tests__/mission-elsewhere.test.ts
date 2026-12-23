import { describe, expect, it } from 'vitest'
import { ApiResponseError } from '../../../../lib/api-response'
import type { AgentConversation, AgentMessage } from '../agent-api'
import { keepingRows } from '../agent-chat-transcript'
import { elsewhereOf, placedAt, withoutElsewhere } from '../mission-elsewhere'

const tower = { computerId: 'tower', name: 'Tower' }
const mission = (id: string, over: Partial<AgentConversation> = {}) => ({ id, title: id, ...over }) as AgentConversation

describe('missions that another computer has', () => {
  it('reads who has it from a refused write, and nothing from any other refusal', () => {
    const refusal = (status: number, body: unknown) => new ApiResponseError('httpError', status, undefined, body, true)
    expect(elsewhereOf(refusal(409, { error: 'mission-elsewhere', details: ['Tower'] }))).toEqual({ computerId: '', name: 'Tower' })
    expect(elsewhereOf(refusal(409, { error: 'mission-elsewhere' }))).toEqual({ computerId: '', name: '' })
    expect(elsewhereOf(refusal(409, { error: 'conflict', details: ['Tower'] }))).toBeNull()
    expect(elsewhereOf(refusal(500, { error: 'mission-elsewhere', details: ['Tower'] }))).toBeNull()
    expect(elsewhereOf(new Error('mission-elsewhere'))).toBeNull()
  })

  it('moves a mission there and back', () => {
    expect(placedAt(mission('a'), tower)).toEqual({ ...mission('a'), elsewhere: tower })
    expect(placedAt(mission('a', { elsewhere: tower }), null)).toEqual(mission('a'))
    expect('elsewhere' in placedAt(mission('a', { elsewhere: tower }), null)).toBe(false)
  })

  it('leaves out what runs there, and is the same set when nothing does', () => {
    const live = new Set(['a', 'b'])
    expect([...withoutElsewhere(live, [mission('a'), mission('b', { elsewhere: tower })])]).toEqual(['a'])
    expect(withoutElsewhere(live, [mission('a'), mission('c', { elsewhere: tower })])).toBe(live)
  })
})

describe('what is read again', () => {
  const row = (id: string, content: string) => ({ id, content, role: 'assistant', conversation_id: 'c1', created_at: '' }) as AgentMessage
  it('keeps the rows that say the same, and the list itself when all do', () => {
    const current = [row('1', 'one'), row('2', 'two')]
    expect(keepingRows(current, [row('1', 'one'), row('2', 'two')])).toBe(current)
    const next = keepingRows(current, [row('1', 'one'), row('2', 'two, edited'), row('3', 'three')])
    expect(next[0]).toBe(current[0])
    expect(next[1]).not.toBe(current[1])
    expect(next.map(({ content }) => content)).toEqual(['one', 'two, edited', 'three'])
    expect(keepingRows(current, [row('1', 'one')])).toHaveLength(1)
  })
})
