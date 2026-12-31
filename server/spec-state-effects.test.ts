import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindProjectOwnership } from './modules/cloud-profiles/runtime/binding'
import { FakeOwnership } from './modules/harness/__fixtures__/fake-ownership'
import type { SpecRecord } from './modules/specs/domain/spec-record'
import { specStateEffects, webhookData, webhookEventOf } from './spec-state-effects'

const record = (over: Partial<SpecRecord> = {}): SpecRecord => ({ id: 7, title: 'Export customers', state: 'stopped', mode: 'alone', ...over } as SpecRecord)

describe('what follows a Spec when it moves', () => {
  afterEach(() => { bindProjectOwnership(null) })

  it('has the person\'s other computers told at once, in the project it belongs to', () => {
    const shared = new FakeOwnership(), asked: string[] = []
    bindProjectOwnership(projectId => { asked.push(projectId); return shared })
    specStateEffects({ project: { id: 'p1' }, jiraSyncManager: { onSpecMoved: vi.fn() } }, null)({ id: 7, from: 'saved', to: 'building', at: 't', record: record({ state: 'building' }) })
    expect([asked, shared.asked]).toEqual([['p1'], ['publish']])
  })

  it('tells its Jira issue and the webhooks, with the move named by its own instant', () => {
    const onSpecMoved = vi.fn(), deliver = vi.fn()
    const follow = specStateEffects({ project: { id: 'p1' }, jiraSyncManager: { onSpecMoved } }, { deliver })
    follow({ id: 7, from: 'building', to: 'stopped', at: '2026-12-19T10:00:00.000Z', record: record({ stop: { rule: 'budget', reason: 'Its limit ran out.', at: '2026-12-19T10:00:00.000Z' } }) })
    expect(onSpecMoved).toHaveBeenCalledWith(7, 'stopped', 'spec:7:2026-12-19T10:00:00.000Z', { prUrl: null, from: 'building' })
    expect(deliver).toHaveBeenCalledWith('p1', 'spec.stopped', { specId: 7, title: 'Export customers', from: 'building', to: 'stopped', mode: 'alone', stop: { rule: 'budget', reason: 'Its limit ran out.' } })
  })

  it('stops the processes its build left running once it is over, and only then', async () => {
    const stop = vi.fn(async () => ({ stopped: 1, unresolved: [] }))
    const follow = specStateEffects({ project: { id: 'p1' }, jiraSyncManager: { onSpecMoved: vi.fn() } }, null, stop)
    follow({ id: 7, from: 'building', to: 'stopped', at: 't', record: record() })
    follow({ id: 7, from: 'delivered', to: 'closed', at: 't', record: record({ state: 'closed' }) })
    follow({ id: 8, from: 'saved', to: 'discarded', at: 't', record: record({ id: 8, state: 'discarded' }) })
    expect(stop.mock.calls).toEqual([['spec-7', 'p1'], ['spec-8', 'p1']])
  })

  it('names an event for every state a webhook can be told of, and none for an Intent or a Spec saved again', () => {
    const to = (state: string, from = 'delivered') => webhookEventOf({ from: from as SpecRecord['state'], to: state as SpecRecord['state'] })
    expect(['building', 'delivered', 'stopped', 'closed', 'discarded'].map((state) => to(state)))
      .toEqual(['spec.started', 'spec.delivered', 'spec.stopped', 'spec.closed', 'spec.discarded'])
    expect([to('intent', 'saved'), to('saved', 'discarded'), to('saved', 'intent')]).toEqual([null, null, null])
    const deliver = vi.fn()
    specStateEffects({ project: { id: 'p1' }, jiraSyncManager: { onSpecMoved: vi.fn() } }, { deliver })({ id: 7, from: 'discarded', to: 'saved', at: 't', record: record({ state: 'saved' }) })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('tells a webhook that heard of its start when the person takes that back', () => {
    const deliver = vi.fn(), follow = specStateEffects({ project: { id: 'p1' }, jiraSyncManager: { onSpecMoved: vi.fn() } }, { deliver })
    follow({ id: 7, from: 'building', to: 'intent', at: 't', record: record({ state: 'intent', mode: undefined }) })
    expect(deliver).toHaveBeenCalledWith('p1', 'spec.stopped', { specId: 7, title: 'Export customers', from: 'building', to: 'intent', stop: { rule: 'person', reason: 'The person took back its start.' } })
  })

  it('tells a webhook the pull request of a delivery, never the text or the code of the Spec', () => {
    const data = webhookData({ id: 7, from: 'building', to: 'delivered', at: 't', record: record({ state: 'delivered', delivery: { prUrl: 'https://example.test/pr/1' } as SpecRecord['delivery'], problem: 'secret problem text' } as Partial<SpecRecord>) })
    expect(data).toEqual({ specId: 7, title: 'Export customers', from: 'building', to: 'delivered', mode: 'alone', prUrl: 'https://example.test/pr/1' })
  })
})
