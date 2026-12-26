import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newChain } from '../domain/spec-chain'
import { PERSON } from '../domain/spec-history'
import { newIntent, touch, type SpecRecord, type SpecState } from '../domain/spec-record'
import { writeSpecChain, writeSpecRecord } from './spec-record-store'
import { SpecNotFoundError, buildOfConversation, changeSpec, decidedIn, intentOfConversation, loadSpec, onBoard, specOfConversation, summarizeSpec, watchSpec, type SpecRecordsEnv } from './spec-records'
import { mutateStore } from './ticket-store'
import { restoreTicket, softDeleteTicket } from './ticket-trash'

let root: string, env: SpecRecordsEnv
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-records-')); env = { projectHome: root, ticketStorePath: join(root, 'tickets.json') } })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

/** A card with its Spec, made and last changed at that hour of the day. */
function spec(id: number, state: SpecState, conversationId: string, { made = 10, changed = made, origin = null as string | null } = {}): SpecRecord {
  const at = (hour: number): string => `2026-12-18T${hour}:00:00.000Z`
  mutateStore({ actor: 'person', via: 'app' }, env.ticketStorePath, store => { store.tickets[String(id)] = { id, title: `Spec ${id}`, description: '', status: 'todo', priority: 'medium', labels: [], origin_conversation_id: origin } as never })
  return writeSpecRecord(env.projectHome, { ...newIntent(id, at(made), { conversationId }), state, updatedAt: at(changed) }) ?? readBack(id)
}
const readBack = (id: number): SpecRecord => changeSpec(PERSON, env, id, record => record).record

describe('the Spec a mission is about', () => {
  it('is for its turns the one it builds now, before one that changed later', () => {
    spec(1, 'delivered', 'm', { changed: 15 }); spec(2, 'building', 'm', { made: 11 })
    expect(buildOfConversation(env, 'm')?.id).toBe(2)
    expect(specOfConversation(env, 'm')?.id).toBe(2)
  })

  it('is, for whoever shows it, the Intent it defines before what it built, and then the newest one', () => {
    spec(1, 'delivered', 'm', { changed: 15 }); spec(2, 'intent', 'm', { made: 11 })
    expect(specOfConversation(env, 'm')?.id).toBe(2)
    spec(2, 'saved', 'm', { made: 11 })
    expect(specOfConversation(env, 'm')?.id).toBe(2)
    spec(1, 'closed', 'm'); spec(2, 'discarded', 'm')
    expect(specOfConversation(env, 'm')).toBeUndefined()
  })

  it('is an Intent apart from the plan it holds before a step of that one, whichever changed last', () => {
    spec(1, 'intent', 'm', { made: 11, changed: 15 }); spec(2, 'intent', 'm')
    const chain = (key: string, id: number, over: object = {}) => writeSpecChain(env.projectHome, { ...newChain(key, { name: 'A plan', specs: [id] }, id => ({ id, title: 'One', state: 'intent' }), () => undefined, '2026-12-18T10:00:00.000Z'), ...over })
    chain('K1', 1, { conversationId: 'm' })
    expect(specOfConversation(env, 'm')?.id).toBe(2)
    // In a chain that they made on the board: nothing here shows that one.
    chain('K2', 2)
    expect(specOfConversation(env, 'm')?.id).toBe(2)
    spec(2, 'discarded', 'm')
    expect(specOfConversation(env, 'm')?.id).toBe(1)
  })

  it('is also one that was agreed to there and is built in another conversation, unless it is a step of a plan', () => {
    spec(1, 'building', 'rail', { origin: 'm' })
    expect([specOfConversation(env, 'm')?.id, buildOfConversation(env, 'm'), specOfConversation(env, 'rail')?.id]).toEqual([1, undefined, 1])
    writeSpecChain(env.projectHome, newChain('K1', { name: 'A plan', specs: [1] }, id => ({ id, title: 'One', state: 'saved' }), () => undefined, '2026-12-18T10:00:00.000Z'))
    expect(specOfConversation(env, 'm')).toBeUndefined()
  })
})

describe('what a person decided of the Specs of a mission', () => {
  it('is the last yes, delivery or end of any of them, also once it is about none', () => {
    const at = (hour: number): string => `2026-12-18T${hour}:00:00.000Z`
    const now = (id: number, over: Partial<SpecRecord>): Array<string | undefined> => {
      const record = writeSpecRecord(env.projectHome, { ...loadSpec(env, id).record, ...over })
      return [summarizeSpec(record).decidedAt, ...['m', 'n', 'o', 'other'].map(mission => decidedIn(env, mission))]
    }
    spec(1, 'saved', 'n', { origin: 'm' }); spec(2, 'intent', 'n')
    expect(now(1, { cameFrom: ['o'] })).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(now(1, { agreed: { at: at(11), via: 'app', then: 'live' } })).toEqual([at(11), at(11), at(11), at(11), undefined])
    expect(now(1, { state: 'delivered', delivery: { deliveredAt: at(12), commits: [] } as never })).toEqual([at(12), at(12), at(12), at(12), undefined])
    expect(now(1, { state: 'closed', updatedAt: at(13) })).toEqual([at(13), at(13), at(13), at(13), undefined])
    // Of another one of the same mission, later.
    expect(now(2, { state: 'discarded', updatedAt: at(14) })).toEqual([at(14), at(13), at(14), at(13), undefined])
  })
})

describe('a Spec whose card is in the trash', () => {
  it('is not on the board until it comes back, and a board that cannot be read hides nothing', () => {
    spec(1, 'building', 'm'); spec(2, 'building', 'n')
    softDeleteTicket(PERSON, env.ticketStorePath, 1)
    expect([1, 2].map(id => onBoard(env)({ id }))).toEqual([false, true])
    restoreTicket(PERSON, env.ticketStorePath, 1)
    expect(onBoard(env)({ id: 1 })).toBe(true)
    writeFileSync(env.ticketStorePath, '{')
    expect(onBoard(env)({ id: 1 })).toBe(true)
  })
})

describe('a mission whose Spec’s card was deleted', () => {
  it('is free of it until it comes back', () => {
    spec(1, 'intent', 'm'); spec(2, 'building', 'n'); spec(3, 'saved', 'elsewhere', { origin: 'o' })
    const held = (): Array<number | undefined> => [intentOfConversation(env, 'm')?.id, buildOfConversation(env, 'n')?.id, ...['m', 'n', 'o'].map(mission => specOfConversation(env, mission)?.id)]
    expect(held()).toEqual([1, 2, 1, 2, 3])
    for (const id of [1, 2, 3]) softDeleteTicket(PERSON, env.ticketStorePath, id)
    expect(held()).toEqual([undefined, undefined, undefined, undefined, undefined])
    for (const id of [1, 2, 3]) restoreTicket(PERSON, env.ticketStorePath, id)
    expect(held()).toEqual([1, 2, 1, 2, 3])
  })

  it('has nothing written for it when somebody changes it all the same', () => {
    spec(1, 'intent', 'm')
    softDeleteTicket(PERSON, env.ticketStorePath, 1)
    const before = loadSpec(env, 1).record
    expect(() => changeSpec(PERSON, env, 1, (record, at) => touch(record, at, { title: 'Another' }))).toThrow(SpecNotFoundError)
    expect(loadSpec(env, 1).record).toEqual(before)
  })
})

describe('watching a Spec', () => {
  it('tells of every change of that one, whoever makes it, until it is no longer watched', async () => {
    spec(1, 'intent', 'm'); spec(2, 'intent', 'n')
    const seen = vi.fn(), stop = watchSpec(env, 1, ({ record }) => seen(record.title)), rename = (id: number, title: string) => changeSpec(PERSON, env, id, (record, at) => touch(record, at, { title }))
    rename(1, 'First'); rename(2, 'Second')
    // Not from inside the change itself.
    expect(seen).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(seen.mock.calls).toEqual([['First']]))
    stop(); rename(1, 'Third')
    await new Promise(resolve => { setImmediate(resolve) })
    expect(seen).toHaveBeenCalledTimes(1)
  })
})

describe('the short form of a Spec', () => {
  it('says that an Intent has to name its repositories when the project has several', () => {
    const record = touch(spec(1, 'intent', 'm'), '2026-12-18T10:00:00.000Z', { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ id: 'C1', text: 'It is there.', kind: 'checkable', accepted: false, proposedBy: 'agent' }] })
    const several = [{ id: 'a', name: 'web' }, { id: 'b', name: 'api' }]
    expect([summarizeSpec(record).intent?.stage, summarizeSpec(record, undefined, several).intent?.stage]).toEqual(['unread', 'incomplete'])
    expect(summarizeSpec(record, undefined, several).missing).toEqual(expect.arrayContaining([expect.stringMatching(/repositor/)]))
  })

  it('counts the decisions that hold, and what is still empty for the person to give', () => {
    const decision = { reason: 'R', at: '', by: 'agent' as const }, record = spec(1, 'building', 'm')
    const summed = summarizeSpec({ ...record, decisions: [{ ...decision, id: 'D1', text: 'Ten a page.', replacedBy: 'D2' }, { ...decision, id: 'D2', text: 'Twenty a page.', replaces: ['D1'] }, { ...decision, id: 'D3', text: 'The phone is missing in the footer.', beforePublishing: true }] })
    expect([summed.decisions, summed.toFillIn]).toEqual([2, 1])
    expect(summarizeSpec(record)).not.toHaveProperty('toFillIn')
  })
})
