import { describe, expect, it } from 'vitest'
import { CHAIN_LIMITS, SpecChainError, adoptChain, chainListOrder, chainOfSpec, chainPlace, chainProgress, chainStep, changeChain, finishChain, holdAgain, holdChain, holdForClosedPullRequest, holdForStart, launchChain, mayTakeBackInChain, memberFinished, newChain, personStartRefusal, reopenChain, type ChainMember, type SpecChain } from './spec-chain'

const T0 = '2026-12-19T10:00:00.000Z', T1 = '2026-12-19T11:00:00.000Z'
const member = (id: number, state: ChainMember['state'], over: Partial<ChainMember> = {}): ChainMember => ({ id, title: `Spec ${id}`, state, ...over })
const world = (members: ChainMember[], taken: Record<number, string> = {}) => ({ find: (id: number) => members.find(item => item.id === id), taken: (id: number) => taken[id] })
const code = (act: () => unknown): string | undefined => { try { act(); return undefined } catch (error) { return error instanceof SpecChainError ? error.code : `not a chain error: ${String(error)}` } }
const make = (members: ChainMember[], specs: number[] = members.map(item => item.id), over: Partial<SpecChain> = {}): SpecChain => {
  const { find, taken } = world(members)
  return { ...newChain('K1', { name: 'Milestone 1', specs }, find, taken, T0), ...over }
}

describe('a chain of Specs', () => {
  it('is a plan again when its launch is taken back, and stays as it is once one of its Specs has begun', () => {
    const members = [member(1, 'saved'), member(2, 'saved')], draft = make(members), launched = launchChain(draft, members, T0)
    expect(reopenChain(launched, members, T1)).toEqual({ ...draft, updatedAt: T1 })
    expect(reopenChain(draft, members, T1)).toBe(draft)
    expect(reopenChain(launched, [member(1, 'building'), member(2, 'saved')], T1)).toBe(launched)
  })

  it('whose pull request was closed is held, says it stopped instead of done, and builds its stopped Specs again once launched again', () => {
    const members = [member(1, 'stopped', { prClosed: true }), member(2, 'stopped', { prClosed: true })]
    const done = finishChain(launchChain(make([member(1, 'saved'), member(2, 'saved')]), [member(1, 'saved'), member(2, 'saved')], T0), T0)
    expect(chainProgress(done, members).standing).toBe('stopped')
    const held = holdForClosedPullRequest(done, T1)
    expect(held).toMatchObject({ state: 'held', heldReason: 'prClosed' })
    expect(held.doneAt).toBeUndefined()
    expect(holdForClosedPullRequest(held, T1)).toBe(held)
    expect(chainStep(held, members)).toEqual({ kind: 'idle' })
    const again = launchChain(held, members, T1)
    expect(again).toMatchObject({ state: 'running' })
    expect(again.heldReason).toBeUndefined()
    expect(chainStep(again, members)).toEqual({ kind: 'start', id: 1 })
    // A Spec that stopped for another reason still waits for the person.
    expect(chainStep(again, [member(1, 'stopped')])).toEqual({ kind: 'wait', id: 1, why: 'stopped' })
  })

  it('is a name and an order, and may still hold Intents while it is a plan', () => {
    const members = [member(1, 'saved'), member(2, 'intent'), member(3, 'saved')]
    const { find, taken } = world(members)
    const chain = newChain('K1', { name: '  Milestone\n 1 ', specs: [3, '1', 2], conversationId: 'conv-1', engine: { provider: 'claude', model: 'sonnet', effort: '' } }, find, taken, T0)
    expect(chain).toEqual({ id: 'K1', name: 'Milestone 1', specs: [3, 1, 2], state: 'draft', conversationId: 'conv-1', engine: { provider: 'claude', model: 'sonnet' }, createdAt: T0, updatedAt: T0 })
    expect(newChain('K2', { name: 'Empty' }, find, taken, T0).specs).toEqual([])
    expect(chainProgress(chain, [members[2], members[0], members[1]])).toEqual({ standing: 'plan', total: 3, done: 0, current: 3 })
  })

  it('refuses what is not a chain: no name, a Spec that does not exist, one twice, one in another chain, one already worked on', () => {
    const members = [member(1, 'saved'), member(2, 'building'), member(3, 'discarded'), member(4, 'saved'), member(5, 'closed')]
    const { find, taken } = world(members, { 4: 'K9' })
    expect(code(() => newChain('K1', { name: ' ', specs: [1] }, find, taken, T0))).toBe('missing-field')
    expect(code(() => newChain('K1', { specs: [1] }, find, taken, T0))).toBe('missing-field')
    expect(code(() => newChain('K1', { name: 'x'.repeat(CHAIN_LIMITS.name + 1), specs: [1] }, find, taken, T0))).toBe('too-long')
    expect(code(() => newChain('K1', { name: 'A', specs: '1,2' }, find, taken, T0))).toBe('missing-field')
    expect(code(() => newChain('K1', { name: 'A', specs: [1, 'two'] }, find, taken, T0))).toBe('missing-field')
    expect(code(() => newChain('K1', { name: 'A', specs: [1, 1] }, find, taken, T0))).toBe('missing-field')
    expect(code(() => newChain('K1', { name: 'A', specs: [1, 99] }, find, taken, T0))).toBe('unknown-spec')
    expect(code(() => newChain('K1', { name: 'A', specs: [1, 4] }, find, taken, T0))).toBe('in-another-chain')
    // Work that already has a branch of its own does not move into the chain's.
    for (const id of [2, 3, 5]) expect(code(() => newChain('K1', { name: 'A', specs: [1, id] }, find, taken, T0))).toBe('invalid-state')
    expect(code(() => newChain('K1', { name: 'A', specs: Array.from({ length: CHAIN_LIMITS.specs + 1 }, (_, index) => index + 1) }, find, taken, T0))).toBe('too-many')
    expect(code(() => newChain('K1', { name: 'A', specs: [1], engine: { model: 'sonnet' } }, find, taken, T0))).toBe('missing-field')
    // A Spec the chain itself holds is not "in another chain".
    expect(newChain('K9', { name: 'A', specs: [4] }, find, taken, T0).specs).toEqual([4])
  })

  it('changes only what is sent: its name, its order, who builds it', () => {
    const members = [member(1, 'saved'), member(2, 'saved'), member(3, 'intent')]
    const { find, taken } = world(members)
    const chain = make(members, [1, 2])
    expect(changeChain(chain, { name: 'Milestone one' }, find, taken, T1)).toMatchObject({ name: 'Milestone one', specs: [1, 2], updatedAt: T1 })
    expect(changeChain(chain, { specs: [3, 2] }, find, taken, T1)).toMatchObject({ name: 'Milestone 1', specs: [3, 2] })
    const built = changeChain(chain, { engine: { provider: 'codex' } }, find, taken, T1)
    expect(built.engine).toEqual({ provider: 'codex' })
    expect(changeChain(built, { engine: null }, find, taken, T1).engine).toBeUndefined()
    expect(code(() => changeChain(finishChain(chain, T1), { name: 'Again' }, find, taken, T1))).toBe('invalid-state')
  })

  it('is launched only when every Spec is saved, and says which ones are not', () => {
    const members = [member(1, 'saved'), member(2, 'intent'), member(3, 'discarded')]
    const chain = make([member(1, 'saved'), member(2, 'intent')])
    let refusal: SpecChainError | undefined
    try { launchChain(chain, members, T1) } catch (error) { refusal = error as SpecChainError }
    expect(refusal).toMatchObject({ code: 'not-saved', details: ['#2 Spec 2 is still an Intent.'] })
    expect(code(() => launchChain(make([]), [], T1))).toBe('missing-field')
    expect(code(() => launchChain(make([member(3, 'saved')]), [member(3, 'discarded')], T1))).toBe('missing-field')
    const saved = [member(1, 'saved'), member(2, 'saved')]
    const running = launchChain(make(saved), saved, T1)
    expect(running).toMatchObject({ state: 'running', launchedAt: T1, updatedAt: T1 })
    expect(launchChain(running, saved, '2026-12-19T12:00:00.000Z')).toBe(running)
    expect(code(() => launchChain(finishChain(running, T1), saved, T1))).toBe('invalid-state')
  })

  it('starts the next Spec when the one before it has finished, and never skips one that stopped', () => {
    const running = { state: 'running' as const }
    expect(chainStep({ state: 'draft' }, [member(1, 'saved')])).toEqual({ kind: 'idle' })
    expect(chainStep({ state: 'held' }, [member(1, 'saved')])).toEqual({ kind: 'idle' })
    expect(chainStep(running, [member(1, 'saved'), member(2, 'saved')])).toEqual({ kind: 'start', id: 1 })
    expect(chainStep(running, [member(1, 'building', { mode: 'alone' }), member(2, 'saved')])).toEqual({ kind: 'wait', id: 1, why: 'building' })
    // Delivered alone is not finished until its rail ends: its checks pass, or there are none.
    expect(chainStep(running, [member(1, 'delivered', { mode: 'alone' }), member(2, 'saved')])).toEqual({ kind: 'wait', id: 1, why: 'checks' })
    expect(chainStep(running, [member(1, 'delivered', { mode: 'alone', railFinished: true }), member(2, 'saved')])).toEqual({ kind: 'start', id: 2 })
    // Delivered with the person present, or closed (its pull request was merged), is finished.
    expect(chainStep(running, [member(1, 'delivered', { mode: 'live' }), member(2, 'closed'), member(3, 'saved')])).toEqual({ kind: 'start', id: 3 })
    expect(chainStep(running, [member(1, 'closed'), member(2, 'stopped', { mode: 'alone' }), member(3, 'saved')])).toEqual({ kind: 'wait', id: 2, why: 'stopped' })
    // A discarded Spec is out of the way; an Intent that slipped in holds the rest.
    expect(chainStep(running, [member(1, 'discarded'), member(2, 'saved')])).toEqual({ kind: 'start', id: 2 })
    expect(chainStep(running, [member(1, 'intent'), member(2, 'saved')])).toEqual({ kind: 'wait', id: 1, why: 'intent' })
    expect(chainStep(running, [member(1, 'closed'), member(2, 'delivered', { mode: 'alone', railFinished: true }), member(3, 'discarded')])).toEqual({ kind: 'done' })
    expect(memberFinished(member(1, 'delivered', { mode: 'alone' }))).toBe(false)
  })

  it('says where it stands and how far it is', () => {
    const draft = { state: 'draft' as const }, running = { state: 'running' as const }
    expect(chainProgress(draft, [member(1, 'saved'), member(2, 'saved')])).toEqual({ standing: 'ready', total: 2, done: 0, current: 1 })
    expect(chainProgress(draft, [])).toEqual({ standing: 'plan', total: 0, done: 0 })
    expect(chainProgress(running, [member(1, 'closed'), member(2, 'building', { mode: 'alone' }), member(3, 'saved'), member(4, 'discarded')])).toEqual({ standing: 'working', total: 3, done: 1, current: 2 })
    expect(chainProgress(running, [member(1, 'closed'), member(2, 'saved')])).toEqual({ standing: 'working', total: 2, done: 1, current: 2 })
    // Nobody works on it: it is the turn of one that they have not agreed to.
    expect(chainProgress(running, [member(1, 'delivered'), member(2, 'intent'), member(3, 'saved')])).toEqual({ standing: 'asks', total: 3, done: 1, current: 2 })
    expect(chainProgress(running, [member(1, 'delivered', { mode: 'alone', published: true }), member(2, 'saved')])).toEqual({ standing: 'checks', total: 2, done: 0, current: 1 })
    // With no pull request there are no checks to wait for: the next one is about to start.
    expect(chainProgress(running, [member(1, 'delivered', { mode: 'alone' }), member(2, 'saved')])).toEqual({ standing: 'working', total: 2, done: 0, current: 1 })
    expect(chainProgress(running, [member(1, 'stopped', { mode: 'alone' }), member(2, 'saved')])).toEqual({ standing: 'stopped', total: 2, done: 0, current: 1 })
    // Held with a Spec stopped: the stop is what the person has to look at.
    expect(chainProgress({ state: 'held' }, [member(1, 'stopped'), member(2, 'saved')]).standing).toBe('stopped')
    expect(chainProgress({ state: 'held' }, [member(1, 'closed'), member(2, 'saved')])).toEqual({ standing: 'held', total: 2, done: 1, current: 2 })
    expect(chainProgress(running, [member(1, 'closed')])).toEqual({ standing: 'done', total: 1, done: 1 })
    expect(chainProgress({ state: 'done' }, [member(1, 'closed')]).standing).toBe('done')
  })

  it('tells each Spec its place, and the one it waits for once the chain is launched', () => {
    const members = [member(1, 'closed'), member(2, 'discarded'), member(3, 'building', { mode: 'alone' }), member(4, 'saved'), member(5, 'saved')]
    const chain = { id: 'K1', name: 'Milestone 1', state: 'running' as const }
    expect(chainPlace(chain, members, 1)).toEqual({ id: 'K1', name: 'Milestone 1', position: 1, total: 4 })
    expect(chainPlace(chain, members, 3)).toEqual({ id: 'K1', name: 'Milestone 1', position: 2, total: 4 })
    expect(chainPlace(chain, members, 4)).toEqual({ id: 'K1', name: 'Milestone 1', position: 3, total: 4, waitsFor: 3 })
    expect(chainPlace(chain, members, 5)).toMatchObject({ position: 4, waitsFor: 3 })
    // Not launched, nothing is waiting for anything yet.
    expect(chainPlace({ ...chain, state: 'draft' }, members, 5)).toEqual({ id: 'K1', name: 'Milestone 1', position: 4, total: 4 })
    expect(chainPlace(chain, members, 9)).toBeUndefined()
    // The next one to start waits for nothing.
    expect(chainPlace(chain, [member(1, 'closed'), member(2, 'saved')], 2)).toEqual({ id: 'K1', name: 'Milestone 1', position: 2, total: 2 })
    expect(chainOfSpec([{ specs: [1, 2] }, { specs: [3] }], 3)).toEqual({ specs: [3] })
    expect(chainOfSpec([{ specs: [1, 2] }], 7)).toBeUndefined()
  })

  it('once launched, keeps what was built at the front and takes only saved Specs', () => {
    const members = [member(1, 'closed'), member(2, 'building', { mode: 'alone' }), member(3, 'saved'), member(4, 'saved'), member(5, 'intent'), member(6, 'saved')]
    const { find, taken } = world(members)
    // It was put together and launched while all four were saved; since then two were worked on.
    const before = [1, 2, 3, 4].map(id => member(id, 'saved'))
    const chain = launchChain(make(before), before, T0)
    // What is still to be built can change order, leave, and be joined by another saved Spec.
    expect(changeChain(chain, { specs: [1, 2, 6, 4] }, find, taken, T1).specs).toEqual([1, 2, 6, 4])
    expect(code(() => changeChain(chain, { specs: [2, 1, 3, 4] }, find, taken, T1))).toBe('already-started')
    expect(code(() => changeChain(chain, { specs: [1, 3, 4] }, find, taken, T1))).toBe('already-started')
    expect(code(() => changeChain(chain, { specs: [1, 2, 3, 5] }, find, taken, T1))).toBe('not-saved')
    // A plan that was never launched may put anything anywhere.
    expect(changeChain(make(members.slice(2)), { specs: [5, 3] }, find, taken, T1).specs).toEqual([5, 3])
  })

  it('of a mission may begin with a Spec that is under way, and takes more Intents while it is built', () => {
    const members = [member(1, 'building'), member(2, 'intent'), member(3, 'intent'), member(4, 'delivered')], { find, taken } = world(members)
    const plan = newChain('K1', { name: 'Customers', specs: [1, 2], conversationId: 'conv' }, find, taken, T0)
    expect(plan.specs).toEqual([1, 2])
    const running = adoptChain(plan, members.slice(0, 2), T0)!
    expect(changeChain(running, { specs: [1, 2, 3] }, find, taken, T1)).toMatchObject({ state: 'running', specs: [1, 2, 3] })
    // Only what it begins with: work with a branch of its own goes nowhere else, and one put together by hand takes none.
    expect(code(() => newChain('K1', { name: 'Customers', specs: [2, 1], conversationId: 'conv' }, find, taken, T0))).toBe('invalid-state')
    expect(code(() => changeChain(running, { specs: [1, 2, 4] }, find, taken, T1))).toBe('invalid-state')
    expect(code(() => newChain('K1', { name: 'Customers', specs: [1, 2] }, find, taken, T0))).toBe('invalid-state')
  })

  it('orders what is left to build also when one that was never built stands before what has begun', () => {
    const members = [member(1, 'closed'), member(2, 'discarded'), member(3, 'building', { mode: 'alone' }), member(4, 'saved'), member(5, 'saved')]
    const { find, taken } = world(members), before = members.map(({ id }) => member(id, 'saved')), chain = launchChain(make(before), before, T0)
    expect(changeChain(chain, { specs: [1, 2, 3, 5, 4] }, find, taken, T1).specs).toEqual([1, 2, 3, 5, 4])
    expect(changeChain(chain, { specs: [1, 3, 2, 4, 5] }, find, taken, T1).specs).toEqual([1, 3, 2, 4, 5])
    expect(code(() => changeChain(chain, { specs: [1, 2, 4, 3, 5] }, find, taken, T1))).toBe('already-started')
  })

  it('keeps the place of a Spec whose card was deleted for when it comes back, and takes none that is not on the board', () => {
    const members = [member(1, 'saved'), member(2, 'saved', { gone: true }), member(3, 'saved', { gone: true }), member(4, 'saved'), member(5, 'saved'), member(6, 'saved', { gone: true })]
    const { find, taken } = world(members), chain = make(members.map(({ id }) => member(id, 'saved')), [1, 2, 3, 4, 5])
    // Whoever orders them sends only those that are shown.
    expect(changeChain(chain, { specs: [5, 4, 1] }, find, taken, T1).specs).toEqual([5, 4, 1, 2, 3])
    // The one they follow is taken out: they follow whatever was before it.
    expect(changeChain(chain, { specs: [4, 5] }, find, taken, T1).specs).toEqual([2, 3, 4, 5])
    expect(code(() => changeChain(chain, { specs: [1, 4, 5, 6] }, find, taken, T1))).toBe('unknown-spec')
  })

  it('builds one at a time, though one that was not there comes back before the one being built', () => {
    const running = { id: 'K1', name: 'Shop', state: 'running' as const }, building = member(2, 'building', { mode: 'alone' }), back = member(1, 'saved'), behind = member(3, 'saved')
    expect(chainStep(running, [back, building, behind])).toEqual({ kind: 'wait', id: 2, why: 'building' })
    expect(chainProgress(running, [back, building, behind])).toEqual({ standing: 'working', total: 3, done: 0, current: 2 })
    expect([back, behind].map(({ id }) => chainPlace(running, [back, building, behind], id)?.waitsFor)).toEqual([2, 2])
    expect(personStartRefusal({ ...running, state: 'held' }, [back, building, behind], 1)).toContain('comes after #2')
    // The checkout is still that one's while its checks are watched, and while it is stopped with its work in it.
    const checked = member(2, 'delivered', { mode: 'alone', published: true }), stopped = member(2, 'stopped', { mode: 'alone' })
    expect([checked, stopped].map(at => chainStep(running, [back, at, behind]))).toEqual([{ kind: 'wait', id: 2, why: 'checks' }, { kind: 'wait', id: 2, why: 'stopped' }])
    expect([checked, stopped].map(at => chainProgress(running, [back, at, behind]).standing)).toEqual(['checks', 'stopped'])
    // It is its turn once that one has finished, before the ones behind.
    const finished = member(2, 'delivered', { mode: 'alone', railFinished: true })
    expect(chainStep(running, [back, finished, behind])).toEqual({ kind: 'start', id: 1 })
    expect(chainPlace(running, [back, finished, behind], 3)?.waitsFor).toBe(1)
    // One whose pull request was closed takes its turn again, as if nothing had begun.
    expect(chainStep(running, [back, member(2, 'stopped', { prClosed: true }), behind])).toEqual({ kind: 'start', id: 1 })
  })

  it('does not wait, before its turn, for one that another computer builds by itself', () => {
    const running = { id: 'K1', name: 'Shop', state: 'running' as const }, apart = member(3, 'building', { mode: 'alone', apart: true }), members = [member(1, 'saved'), apart, member(2, 'saved')]
    expect(chainStep(running, members)).toEqual({ kind: 'start', id: 1 })
    expect(chainProgress(running, members)).toEqual({ standing: 'working', total: 3, done: 0, current: 1 })
    expect([1, 2].map(id => chainPlace(running, members, id)?.waitsFor)).toEqual([undefined, 1])
    expect(personStartRefusal({ ...running, state: 'held' }, members, 1)).toBeNull()
    // In its turn, it is waited for like any other.
    expect(chainStep(running, [member(1, 'closed'), ...members.slice(1)])).toEqual({ kind: 'wait', id: 3, why: 'building' })
  })

  it('that had finished is held when one that was not built comes back, and done again once that one is', () => {
    const done = finishChain(launchChain(make([member(1, 'saved')]), [member(1, 'saved')], T0), T0), members = [member(1, 'closed'), member(2, 'saved')]
    const held = holdAgain(done, T1)
    expect(held).toMatchObject({ state: 'held', updatedAt: T1 })
    expect([held.doneAt, held.heldReason]).toEqual([undefined, undefined])
    expect(chainProgress(held, members)).toEqual({ standing: 'held', total: 2, done: 1, current: 2 })
    expect(chainStep(launchChain(held, members, T1), members)).toEqual({ kind: 'start', id: 2 })
    // Also when they built it by itself, without launching the chain again: nothing is left to hold.
    expect(chainProgress(held, [member(1, 'closed'), member(2, 'delivered', { mode: 'live' })])).toEqual({ standing: 'done', total: 2, done: 2 })
  })

  it('is held and launched again, and a hold of Specrails says why', () => {
    const members = [member(1, 'saved')]
    const running = launchChain(make(members), members, T0)
    const held = holdChain(running, T1, 'The checkout could not be prepared.')
    expect(held).toMatchObject({ state: 'held', heldReason: 'The checkout could not be prepared.' })
    expect(code(() => holdChain(held, T1))).toBe('invalid-state')
    const again = launchChain(held, members, '2026-12-19T12:00:00.000Z')
    expect(again).toMatchObject({ state: 'running', launchedAt: T0 })
    expect(again.heldReason).toBeUndefined()
    expect(holdChain(running, T1).heldReason).toBeUndefined()
    expect(finishChain(running, T1)).toMatchObject({ state: 'done', doneAt: T1 })
  })

  it('held because one of its Specs could not start, says which one and what refused it until it goes on', () => {
    const members = [member(1, 'saved'), member(2, 'saved')], running = launchChain(make(members), members, T0)
    const held = holdForStart(running, T1, { spec: 2, reason: 'This repository has no commits yet.', code: 'repository_has_no_commits', details: [] })
    expect(held).toMatchObject({ state: 'held', heldReason: 'Spec #2 could not be started: This repository has no commits yet.', heldStart: { spec: 2, reason: 'This repository has no commits yet.', code: 'repository_has_no_commits' }, updatedAt: T1 })
    expect(held.heldStart).not.toHaveProperty('details')
    expect(holdForStart(running, T1, { spec: 1, reason: 'x'.repeat(5000), details: ['#1'] }).heldStart).toEqual({ spec: 1, reason: 'x'.repeat(1000), details: ['#1'] })
    for (const after of [launchChain(held, members, T1), holdForClosedPullRequest(held, T1), reopenChain(held, members, T1)]) expect(after).not.toHaveProperty('heldStart')
  })

  it('is listed with what waits for the person first, what finished last, and the newest change first within each', () => {
    const listed = [
      { id: 'done', standing: 'done' as const, updatedAt: '2026-12-19T12:00:00.000Z' },
      { id: 'plan', standing: 'plan' as const, updatedAt: '2026-12-19T09:00:00.000Z' },
      { id: 'ready', standing: 'ready' as const, updatedAt: '2026-12-19T10:00:00.000Z' },
      { id: 'held-by-person', standing: 'held' as const, updatedAt: '2026-12-19T11:00:00.000Z' },
      { id: 'working', standing: 'working' as const, updatedAt: '2026-12-19T08:00:00.000Z' },
      { id: 'checks', standing: 'checks' as const, updatedAt: '2026-12-19T08:30:00.000Z' },
      { id: 'held-by-specrails', standing: 'held' as const, heldReason: 'No checkout.', updatedAt: '2026-12-19T07:00:00.000Z' },
      { id: 'stopped', standing: 'stopped' as const, updatedAt: '2026-12-19T07:30:00.000Z' },
    ]
    expect(listed.sort(chainListOrder).map(chain => chain.id)).toEqual(['stopped', 'held-by-specrails', 'checks', 'working', 'held-by-person', 'ready', 'plan', 'done'])
  })

  it('lets a delivery be undone only while nothing was built on top of it', () => {
    const members = [member(1, 'delivered', { mode: 'alone', railFinished: true }), member(2, 'delivered', { mode: 'alone' }), member(3, 'saved')]
    expect(mayTakeBackInChain(members, 2)).toBe(true)
    expect(mayTakeBackInChain(members, 1)).toBe(false)
    expect(mayTakeBackInChain(members, 7)).toBe(true)
  })
})
