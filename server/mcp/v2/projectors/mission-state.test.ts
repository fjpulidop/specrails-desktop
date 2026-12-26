import { describe, expect, it } from 'vitest'
import { projectCards, projectMissionState, type MissionFacts } from './mission-state'

describe('mission delivery state', () => {
  const facts = (patch: Partial<MissionFacts> = {}): MissionFacts => ({
    ref: 'mission:c1' as MissionFacts['ref'], conversationId: 'c1', updatedAt: '2026-12-12T11:52:59.000Z', archived: false, busy: false,
    queued: 0, cards: [], limitContinueAt: null, limit: null, ...patch,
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
      expect(state.hold).toMatchObject({ kind: 'input', code: kind, reasonKey: key, params: { count: 1 }, since: '2026-12-12T11:53:00.000Z' })
    }
    expect(projectMissionState(facts({ deliveryHold: { kind: 'stuck', since: null } })).hold).toBeNull()
  })

  it('what they say while it defines or builds in a project reaches the turn that runs, and waits in a mission without one', () => {
    const say = (patch: Partial<MissionFacts>) => projectMissionState(facts({ busy: true, ...patch })).offers.find((offer) => offer.id === 'send')
    for (const spec of [null, { ref: 'spec:shop/7' as MissionFacts['ref'], state: 'intent' }, { ref: 'spec:shop/7' as MissionFacts['ref'], state: 'building' }]) {
      expect(say({ inProject: true, spec })).toMatchObject({ labelKey: 'missions.offer.steer', call: { args: { options: { deliveryMode: 'steer' } } } })
    }
    expect(say({})).toMatchObject({ labelKey: 'missions.offer.queue' })
  })

  it('waits for what its Spec waits for, once nobody is at work in it and nothing else is in the way', () => {
    const call = { tool: 'specrails_specs', args: { action: 'record', ref: 'spec:shop/7' } }
    const waits: MissionFacts['waits'] = { status: 'needs_you', hold: { kind: 'intent', reasonKey: 'inbox.hold.intent_ready' }, offers: [{ id: 'agree.live', labelKey: 'specs.offer.agree_live', call }, { id: 'open', labelKey: 'core.offer.spec.open', call }], recommended: 'agree.live', versionFacts: { v: 1 } }
    const spec = { ref: 'spec:shop/7' as MissionFacts['ref'], state: 'intent' }, state = projectMissionState(facts({ inProject: true, spec, waits }))
    expect(state).toMatchObject({ status: 'needs_you', hold: waits.hold, recommended: 'agree.live' })
    // Its Spec is opened by the offer the mission always has.
    expect(state.offers.map((offer) => offer.id)).toEqual(['agree.live', 'send', 'spec'])
    for (const patch of [{ busy: true }, { agentTurn: true }, { archived: true }, { limit: { resumeAt: null, provider: 'claude', at: 't' } }]) {
      const other = projectMissionState(facts({ inProject: true, spec, waits, ...patch }))
      expect(other.status).not.toBe('needs_you')
      expect(other.offers.map((offer) => offer.id)).not.toContain('agree.live')
    }
    expect(projectMissionState(facts({ inProject: true, spec })).status).toBe('succeeded')
  })

  it('asks no more what the person decided by another way since, and asks what came after that', () => {
    const asked = (id: string, created_at: string) => ({ id, role: 'assistant', content: 'Shall I deliver it?\n```options\n["Yes, deliver it","Not yet"]\n```', created_at })
    const pending = (created_at: string, answeredAt?: string | null) => projectCards([asked('a', created_at)], { busy: false, answeredAt }).map((card) => [card.pending, card.decisions])
    // What the database keeps has no zone: it is UTC.
    expect(pending('2026-12-22 10:59:00', '2026-12-22T11:00:00.000Z')).toEqual([[false, undefined]])
    for (const answeredAt of ['2026-12-22T10:00:00.000Z', null, undefined]) expect(pending('2026-12-22 10:59:00', answeredAt)).toEqual([[true, ['0', '1']]])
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
