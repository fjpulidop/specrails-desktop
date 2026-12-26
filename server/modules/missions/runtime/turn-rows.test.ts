import { describe, expect, it } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import { addAgentMessage, createAgentConversation, type AgentMessage } from '../../agents/runtime/agent-store'
import { buildAgentHistoryBlock, buildResolvedAgentContextBlock } from './agent-context-resolver'
import { buildMovedMissionSeed, buildSeedCatchUpBlock, buildSessionSeedBlock, buildSessionSummaryEvidence, SESSION_SUMMARY_KIND } from './mission-session-summary'
import { buildSideQuestionEvidence } from './mission-side-question'
import { asTurns, isLastStopped } from './turn-rows'

describe('the messages as an agent is told them', () => {
  const words = 'The cart adds up the lines of the person. '.repeat(12)
  let next = 0
  const row = (role: AgentMessage['role'], content: string, change: Partial<AgentMessage> = {}): AgentMessage => ({
    id: `m${++next}`, conversation_id: 'c1', role, content, attachment_ids: [], context_refs: [], intents: [], created_at: '2026-12-25 10:00:00.000', ...change,
  })
  const work = (turn: string) => row('system', `{"kind":"turn-work","v":1,"turnId":"${turn}","calls":3,"did":[{"do":"read","n":3}]}`, { core_turn_id: turn })
  /** Twenty turns: as they are kept, and as one answer for each. `gap`: what is between two things said. */
  const mission = (between: (turn: string) => AgentMessage[]): AgentMessage[] => {
    next = 0
    return Array.from({ length: 20 }, (_, at) => `t${at}`).flatMap((turn) => [
      row('user', `Question of ${turn}`),
      ...between(turn),
      row('system', `{"kind":"mission-plan","turn":"${turn}"}`),
      ...(turn === 't7' ? [row('user', 'And the prices?'), row('assistant', `They are in cents. ${words}`, { core_turn_id: turn })] : []),
    ])
  }
  const things = (turn: string): string[] => [`First ${turn}. ${words}`, `Then ${turn}. ${words}`, `At last ${turn}. ${words}`]
  const kept = mission((turn) => [...things(turn).slice(0, 2).flatMap((text) => [row('assistant', text, { core_turn_id: turn }), work(turn)]), row('assistant', things(turn)[2]!, { core_turn_id: turn, attachment_ids: [`${turn}.png`] }), row('system', `{"kind":"turn-end","turnId":"${turn}","status":"stopped"}`)])
  const before = mission((turn) => [row('assistant', things(turn).map((text) => text.trim()).join('\n\n'), { core_turn_id: turn, attachment_ids: [`${turn}.png`] })])
  const told = (messages: readonly AgentMessage[]) => messages.map(({ role, content, attachment_ids }) => [role, content, attachment_ids])

  it('are one for all that a turn said between two of the person, without what only the person needs', () => {
    expect(told(asTurns(kept))).toEqual(told(before))
    expect(asTurns(asTurns(kept))).toEqual(asTurns(kept))
  })

  it('of before, or without a turn, are left as they are', () => {
    const old = [row('user', 'Hello'), row('assistant', 'One'), row('assistant', 'Two'), row('system', '{"kind":"needs-you"}')]
    expect(asTurns(old)).toEqual(old)
  })

  it('say of a request that was stopped before it was answered that it is not pending, and nothing of the other ends', () => {
    const end = (status: string, code: string) => row('system', JSON.stringify({ kind: 'turn-end', v: 1, turnId: 't1', status, code, startedAt: null, endedAt: '2026-12-25T10:00:00.000Z' }))
    const asked = row('user', 'Write the guide'), notPending = ['system', 'The person stopped the agent before it answered this. It is not pending.', []]
    expect(told(asTurns([asked, end('stopped', 'stopped')]))).toEqual([['user', 'Write the guide', []], notPending])
    expect(told(asTurns([asked, work('t1'), end('stopped', 'stopped'), row('user', 'And the hours?')]))).toEqual([['user', 'Write the guide', []], notPending, ['user', 'And the hours?', []]])
    expect(told(asTurns([asked, row('assistant', 'I begin', { core_turn_id: 't1' }), end('stopped', 'stopped')]))).toEqual([['user', 'Write the guide', []], ['assistant', 'I begin', []]])
    for (const [status, code] of [['interrupted', 'closed'], ['failed', 'service_down'], ['stopped', 'budget']] as const) expect(told(asTurns([asked, end(status, code)]))).toEqual([['user', 'Write the guide', []]])
    expect(buildAgentHistoryBlock([asked, end('stopped', 'stopped')])).toContain('It is not pending.')
  })

  it('tell whether the person stopped the last turn there was, until something else is said', () => {
    const end = (status: string, code: string) => row('system', JSON.stringify({ kind: 'turn-end', v: 1, turnId: 't1', status, code, startedAt: null, endedAt: '2026-12-25T10:00:00.000Z' }))
    const asked = row('user', 'Write the guide'), said = row('assistant', 'I begin', { core_turn_id: 't1' }), plan = row('system', '{"kind":"mission-plan","turn":"t1"}')
    for (const stopped of [[asked, end('stopped', 'stopped')], [asked, said, work('t1'), end('stopped', 'stopped'), plan]]) expect(isLastStopped(stopped)).toBe(true)
    for (const other of [[], [asked], [asked, said], [asked, end('stopped', 'stopped'), row('user', 'And the hours?')], [asked, end('stopped', 'stopped'), end('failed', 'service_down')], [asked, end('stopped', 'other_mission')], [asked, end('interrupted', 'closed')]]) expect(isLastStopped(other)).toBe(false)
  })

  it('fill the same room in all that is written for one: a new session, a summary, a move, a side question', () => {
    const summary = row('system', JSON.stringify({ kind: SESSION_SUMMARY_KIND, summary: 'So far, so good', at: '2026-12-25T09:00:00.000Z' }))
    const seeded = (messages: AgentMessage[]) => { const at = messages.findIndex(({ content }) => content === 'Question of t15'); return [...messages.slice(0, at), summary, ...messages.slice(at)] }
    const last = (messages: AgentMessage[]) => messages.filter(({ role }) => role === 'assistant').at(-1)!.id
    for (const write of [
      buildAgentHistoryBlock,
      (messages: AgentMessage[]) => buildSessionSeedBlock(seeded(messages)),
      (messages: AgentMessage[]) => buildSessionSummaryEvidence(messages, 'Shop'),
      (messages: AgentMessage[]) => buildMovedMissionSeed(messages),
      (messages: AgentMessage[]) => buildSeedCatchUpBlock(messages, { seeded: new Set(messages.slice(0, messages.findIndex(({ content }) => content === 'Question of t18')).map(({ id }) => id)) }),
      (messages: AgentMessage[]) => buildSideQuestionEvidence(messages, { throughMessageId: last(messages), selection: [], thread: [], question: 'Why?', language: 'en' } as never, 'Shop'),
    ]) expect(write(kept)).toEqual(write(before))
    expect(buildSeedCatchUpBlock([work('t1')], { seeded: new Set() })).toBe('')
  })

  it('fill the same room when another conversation is quoted', () => {
    const db = initDesktopDb(':memory:')
    const quoted = (messages: AgentMessage[]) => {
      const id = createAgentConversation(db, { title: 'Shop', provider: 'claude', model: 'haiku' }).id
      for (const { role, content, core_turn_id } of messages) addAgentMessage(db, { conversationId: id, role, content, ...(core_turn_id ? { coreTurnId: core_turn_id } : {}) })
      const text = buildResolvedAgentContextBlock([{ kind: 'conversation', id, label: 'Shop', token: '@Shop' }], { desktopDb: db })
      return text.slice(text.indexOf('conversation.recent_messages'))
    }
    expect(quoted(kept)).toBe(quoted(before))
    expect(quoted(kept)).toContain('First t19')
    db.close()
  })
})
