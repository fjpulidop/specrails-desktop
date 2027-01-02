import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DbInstance } from '../../../db'
import { addProject, initDesktopDb } from '../../../desktop-db'
import type { Json } from '../domain/contract'
import { createComputerDocuments, isComputerDocument, type ComputerDocumentsDeps } from './computer-documents'
import { createCloudStore, type CloudStore } from './store'

let db: DbInstance, store: CloudStore, clock: number
beforeEach(() => { db = initDesktopDb(':memory:'); clock = 0; store = createCloudStore(db, () => ++clock) })
afterEach(() => { db.close() })
const documents = (change: Partial<ComputerDocumentsDeps> = {}) => createComputerDocuments({ store, here: () => 'mac', isOurs: id => id === 'mac', version: () => '4.2.0', accepts: () => ['pc', 'book'], isWanted: () => true, isLeaving: () => false, notices: () => ({}), ...change })
/** What the cloud has of a computer in a profile. */
const said = (profile: string, id: string, content: object | null, changedAt = ++clock): void => {
  store.saveDocument(profile, { name: `computer/${id}`, recordId: `${profile}-${id}`, rev: 1, changedAt, content: content as Json, applied: true, owed: false, fresh: false, writes: {} })
}

describe('what a computer says of itself', () => {
  beforeEach(() => {
    for (const id of ['work', 'home']) store.saveProfile({ id, position: 1, format: 1 })
    for (const [id, profile, projectId] of [['c-shop', 'work', 'shop'], ['c-blog', 'work', null], ['c-notes', 'home', 'notes']] as const) {
      if (projectId) addProject(db, { id: projectId, slug: projectId, name: projectId, path: `/${projectId}` })
      store.saveProject({ id, profileId: profile, projectId })
    }
  })

  it('is its version, whom it listens to and what it has open of that profile, and nothing of the others', () => {
    expect(documents().own('work')).toEqual([{ name: 'computer/mac', content: { app: '4.2.0', accepts: ['book', 'pc'], projects: ['c-shop'], notices: {}, pictures: true, calls: true, live: true } }])
    expect(documents().own('home')).toEqual([{ name: 'computer/mac', content: { app: '4.2.0', accepts: ['book', 'pc'], projects: ['c-notes'], notices: {}, pictures: true, calls: true, live: true } }])
  })
  it('is not said to a cloud that does not carry orders, nor when nobody is signed in', () => {
    expect([documents({ isWanted: () => false }).own('work'), documents({ here: () => null }).own('work')]).toEqual([[], []])
  })
  it('takes away who it was before signing in again, and itself when it leaves', () => {
    said('work', 'mac', { app: '4.1.0', accepts: [], projects: [] }); said('work', 'old-mac', { app: '4.1.0', accepts: ['pc'], projects: [] }); said('work', 'pc', { app: '4.1.0', accepts: [], projects: [] })
    const isOurs = (id: string): boolean => id === 'mac' || id === 'old-mac'
    expect(documents({ isOurs }).own('work').map(({ name, content }) => [name, content === null])).toEqual([['computer/mac', false], ['computer/old-mac', true]])
    expect(documents({ isOurs, isLeaving: () => true }).own('work')).toEqual([{ name: 'computer/mac', content: null }, { name: 'computer/old-mac', content: null }])
  })
  it('is read as the last thing it said, with what it has open in every profile', () => {
    const self = documents()
    expect([self.of('pc'), self.versionOf('pc')]).toEqual([null, null])
    said('work', 'pc', { app: '4.1.0', accepts: [], projects: ['c-shop'] }); said('home', 'pc', { app: '4.2.0', accepts: ['mac'], projects: ['c-notes'] })
    expect(self.of('pc')).toEqual({ app: '4.2.0', accepts: ['mac'], projects: ['c-notes', 'c-shop'] })
    expect(self.versionOf('pc')).toBe('4.2.0')
    said('work', 'pc', null); said('home', 'pc', null)
    expect(self.of('pc')).toBeNull()
  })
  it('says how its notices go as it said it last, and nothing of them when it does not', () => {
    const self = documents(), notices = { phone: { n: 2, sends: true, last: { n: 2, day: '2026-12-24', how: 'taken' } } }
    said('work', 'pc', { app: '4.1.0', accepts: [], projects: [], notices: { phone: { n: 1, sends: false } } }); said('home', 'pc', { app: '4.2.0', accepts: [], projects: [], notices })
    expect(self.of('pc')).toEqual({ app: '4.2.0', accepts: [], projects: [], notices })
    said('work', 'pc', { app: '4.3.0', accepts: ['mac'], projects: ['c-shop'], notices: { phone: { n: 'x' }, other: { n: 3, sends: false, last: { n: 3, day: 'today', how: 'taken' } } } })
    expect(self.of('pc')).toEqual({ app: '4.3.0', accepts: ['mac'], projects: ['c-shop'], notices: { other: { n: 3, sends: false } } })
    said('work', 'pc', { app: '4.1.0', accepts: [], projects: ['c-shop'] })
    expect(self.of('pc')).toEqual({ app: '4.1.0', accepts: [], projects: ['c-shop'] })
  })
  it('says which agents can work on it, and what it said before while it has not looked yet', () => {
    const engines = (change: Partial<ComputerDocumentsDeps>): unknown => (documents(change).own('work')[0]!.content as { engines?: unknown }).engines
    expect([engines({}), engines({ engines: () => null }), engines({ engines: () => ['claude', 'codex'] })]).toEqual([undefined, undefined, ['claude', 'codex']])
    said('work', 'mac', { app: '4.1.0', accepts: [], projects: [], engines: ['codex'] })
    expect([engines({ engines: () => null }), engines({ engines: () => [] })]).toEqual([['codex'], []])
    said('work', 'mac', { app: '4.1.0', accepts: [], projects: [], engines: ['codex', 7, '<b>', 'x'.repeat(80)] })
    expect(documents().of('mac')!.engines).toEqual(['codex'])
    said('work', 'mac', { app: '4.1.0', accepts: [], projects: [], engines: 'codex' })
    expect(documents().of('mac')).not.toHaveProperty('engines')
  })
  it('says what is left of its plans, knowing what it said before, and it is read back', () => {
    const plans = { providers: [], limits: [] }, before: unknown[] = []
    const self = documents({ plans: last => { before.push(last); return plans } })
    said('work', 'mac', { app: '4.1.0', accepts: [], projects: [], plans })
    expect(self.own('work')[0]!.content).toMatchObject({ plans })
    expect([before, self.of('mac')!.plans]).toEqual([[plans], plans])
    expect(documents({ plans: () => undefined }).own('work')[0]!.content).not.toHaveProperty('plans')
  })
  it('has a name of its own', () => { expect(['computer/mac', 'project/c-shop/meta', 'preferences'].map(isComputerDocument)).toEqual([true, false, false]) })
})
