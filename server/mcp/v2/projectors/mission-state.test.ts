import { describe, expect, it } from 'vitest'
import { projectCards, projectMissionState, type MissionFacts } from './mission-state'

const draft = (ready: boolean) => '```intent-draft\n' + JSON.stringify({
  title: 'Greeting', problem: 'People are not greeted.', outcome: 'A greeting shows on load.',
  successSignals: ['The greeting shows'], affects: ['Visitors'], constraints: [], openQuestions: [],
  readings: { restated: 'Show a greeting.', alternative: 'Send a greeting email.', discriminator: 'On screen or by email?' }, ready,
}) + '\n```'

describe('intent-draft card decisions', () => {
  it('an open intent asks which reading; a settled one offers only Explore or Delegate, as the card does', () => {
    const open = projectCards([{ id: 'm1', role: 'assistant', content: draft(false), created_at: 'now' }], { busy: false })
    expect(open.find((card) => card.kind === 'intent-draft')?.decisions).toEqual(['restated', 'alternative'])
    const settled = projectCards([{ id: 'm2', role: 'assistant', content: draft(true), created_at: 'now' }], { busy: false })
    expect(settled.find((card) => card.kind === 'intent-draft')?.decisions).toEqual(['explore', 'delegate'])
  })
})

describe('mission delivery state', () => {
  const facts = (patch: Partial<MissionFacts> = {}): MissionFacts => ({
    ref: 'mission:c1' as MissionFacts['ref'], conversationId: 'c1', updatedAt: '2026-12-12T11:52:59.000Z', archived: false, busy: false,
    queued: 0, cards: [], limitContinueAt: null, limit: null, projectSlug: null, ...patch,
  })

  it('the agent\'s own turn is work in flight: running, Stop offered, input queued', () => {
    const state = projectMissionState(facts({ agentTurn: true, queued: 2 }))
    expect(state.status).toBe('running')
    expect(state.phase).toBe('agent turn · 2 queued')
    expect(state.offers.map((offer) => offer.id)).toEqual(['abort', 'send'])
    expect(state.offers[1]!.labelKey).toBe('missions.offer.queue')
  })

  it('what holds the input while the mission works becomes the hold, and nothing when idle', () => {
    for (const [kind, key] of [['input_waiting', 'missions.hold.input_waiting'], ['behind_agent_turn', 'missions.hold.behind_agent_turn'], ['stuck', 'missions.hold.input_stuck']] as const) {
      const state = projectMissionState(facts({ busy: true, queued: 1, deliveryHold: { kind, since: '2026-12-12T11:53:00.000Z' } }))
      expect(state.hold).toMatchObject({ kind: 'queued', code: kind, reasonKey: key, params: { count: 1 }, since: '2026-12-12T11:53:00.000Z' })
    }
    expect(projectMissionState(facts({ deliveryHold: { kind: 'stuck', since: null } })).hold).toBeNull()
  })

  it('keeps the healed and continued rows as settled cards with their facts', () => {
    const cards = projectCards([
      { id: 'h', role: 'system', content: JSON.stringify({ kind: 'mission-healed', action: 'settled-turn', detail: 'released', at: 't1' }), created_at: 't1' },
      { id: 'a', role: 'system', content: JSON.stringify({ kind: 'mission-auto-continue', status: 'capped', reason: 'stalled', stoppedAt: 't0', max: 6, at: 't2' }), created_at: 't2' },
    ], { busy: false })
    expect(cards).toEqual([
      expect.objectContaining({ id: 'h:mission-healed:0', kind: 'mission-healed', pending: false, data: { action: 'settled-turn', detail: 'released' } }),
      expect.objectContaining({ id: 'a:mission-auto-continue:0', kind: 'mission-auto-continue', pending: false, data: { status: 'capped', reason: 'stalled', stoppedAt: 't0', max: 6 } }),
    ])
  })
})
