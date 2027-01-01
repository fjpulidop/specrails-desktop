/** The history of a Spec between computers: each one with its own project on its disk and its own database. */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { gunzipSync, gzipSync } from 'zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PERSON, SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'
import { acceptCriteria, amend, proposeIntent } from '../../specs/domain/spec-record'
import { createSpecHistory, type HistoryDocument, type HistoryLine, type HistoryNames, type SpecHistory } from '../../specs/runtime/spec-history'
import { bindSpecHistory, specHistoryOf } from '../../specs/runtime/spec-history-binding'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { changeSpec, createIntentCard } from '../../specs/runtime/spec-records'
import { mutateStore, readStore, type Ticket } from '../../specs/runtime/ticket-store'
import { purgeTrashedTicket, restoreTicket, softDeleteTicket, withTrash } from '../../specs/runtime/ticket-trash'
import { settle } from '../__fixtures__/atlas'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { disk, putIn, record, type Disk } from '../__fixtures__/disk'
import { FAKE_LIMITS, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { LIMITS, documentName, parseDocumentName, type Json, type JsonObject } from '../domain/contract'
import { createHistoryFiles } from './history-files'
import { spendingComputer } from './spend-files'

const SECRET = 'token-that-was-pasted'
interface Shop { self: TestComputer; on: Disk; history: SpecHistory; key: string; told: number[] }
let scratch: string, server: FakeCloud, shops: Shop[], unbind: Array<() => void>, clock: number, cloudId: string
const usual = { ...LIMITS }
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-history-')); server = startFakeCloud(); shops = []; unbind = []; clock = Date.now(); vi.stubEnv('SPECRAILS_REGISTRY_HOME', scratch)
})
afterEach(async () => {
  const broken = vi.mocked(console.error).mock.calls
  for (const { self } of shops) await self.cloud.stop()
  for (const undo of unbind) undo()
  for (const { on } of shops) { on.db.close(); on.desktopDb.close() }
  Object.assign(LIMITS, usual); vi.unstubAllEnvs(); vi.restoreAllMocks(); fs.rmSync(scratch, { recursive: true, force: true })
  // What goes wrong with a history is not told to anybody else.
  expect(broken).toEqual([])
})

/** The shop on the disk of a computer. `machine`: two Specrails may be on the same one. */
function shop(name: string, machine = name): Shop {
  const self = testComputer(name, server), on = disk(scratch, name), told: number[] = []
  const history = createSpecHistory({ db: on.db, projectHome: on.projectHome, ticketStorePath: () => on.tickets, now: () => new Date(clock += 1000) })
  unbind.push(bindSpecHistory(() => on.tickets, history))
  const computers = { here: () => self.cloud.computers.here(), isHere: (id: string) => self.cloud.computers.isHere(id), nameOf: (id: string) => self.cloud.computers.nameOf(id) }
  const key = (): string | null => spendingComputer({ account: 'ana', machine, device: computers.here() })
  on.sources = names => [createHistoryFiles({ history: () => specHistoryOf(on.tickets), key, computers, names, changed: spec => { told.push(spec) } })]
  on.restart(); putIn(self, 'shop', on)
  const made: Shop = { self, on, history, told, get key() { return key()! } }
  shops.push(made)
  return made
}
/** The first one shares it and the others open it from there. */
async function together(first: Shop, ...others: Shop[]): Promise<void> {
  await first.self.signIn(); cloudId = await first.self.cloud.share('shop', await first.self.cloud.createProfile('Personal'))
  for (const { self } of others) { await self.signIn(); await letIn(first.self, self); await self.cloud.open(cloudId, { projectId: 'shop' }) }
  await settle(...[first, ...others].map(({ self }) => self))
}
const everybody = (): Promise<void> => settle(...shops.map(({ self }) => self))
const envOf = ({ on }: Shop) => ({ projectHome: on.projectHome, ticketStorePath: on.tickets })
function card(at: Shop, id: number, fields: Partial<Ticket> = {}, by: ChangeAuthor | null = PERSON): void {
  mutateStore(by, at.on.tickets, store => {
    store.tickets[id] = { id, title: `Spec ${id}`, description: 'What it does', status: 'todo', priority: 'medium', labels: ['ui'], assignee: null, prerequisites: [], metadata: {}, comments: [], origin_conversation_id: null, is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null, created_at: `2026-12-22T10:00:0${id % 10}.000Z`, updated_at: '2026-12-22T10:00:09.000Z', created_by: 'person', source: 'manual', ...fields } as Ticket
    store.next_id = Math.max(store.next_id, id + 1)
  })
}
const edit = (at: Shop, id: number, fields: Partial<Ticket>, by: ChangeAuthor | null = PERSON): void => mutateStore(by, at.on.tickets, store => { Object.assign(store.tickets[id]!, fields, { updated_at: new Date(clock).toISOString() }) })
const lines = (at: Shop, id: number): HistoryLine[] => at.history.view(id, { limit: 1000 })!.changes
/** `op who@where`, newest first. */
const story = (at: Shop, id: number): string[] => lines(at, id).map(({ op, actor, computer }) => `${op} ${actor}@${computer?.name ?? 'here'}`)
const said = (at: Shop, id: number, line: number) => at.history.version(id, lines(at, id)[line]!.id)?.content
const stored = ({ self }: Shop) => self.cloud.documentsOf('shop', 'history').filter(({ content }) => content !== null)
const synced = ({ self }: Shop): unknown => { const { at: _, ...sync } = self.cloud.view().profiles[0]!.sync; return sync }
/** Everything that is written of a history anywhere on a computer: its lines, and the documents of the cloud it has. */
const written = (at: Shop): string => JSON.stringify([...at.on.db.prepare('SELECT * FROM spec_histories').all(), ...at.on.db.prepare('SELECT id FROM spec_changes').all(), ...lines(at, 1).map(({ id }) => at.history.version(1, id)), ...stored(at).map(({ content }) => entriesOf(content))])
const entriesOf = (content: Json): Json => JSON.parse(gunzipSync(Buffer.from((content as JsonObject).entries as string, 'base64')).toString('utf8')) as Json
const quiet = async (): Promise<string[]> => { server.requests.length = 0; await everybody(); return server.requests.filter(request => !request.startsWith('GET')) }

describe('between two computers', () => {
  it('each one tells what was done there, with who did it, and both end the same and quiet', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); edit(mac, 1, { title: 'Export invoices' })
    await together(mac, pc)
    expect([story(mac, 1), story(pc, 1)]).toEqual([['edited person@here', 'created person@here'], ['edited person@Mac', 'created person@Mac']])
    expect(pc.history.view(1)).toMatchObject({ unexplained: false, changes: [{ current: true, changed: ['title'], kept: true }, { current: false }] })
    edit(pc, 1, { priority: 'high' }, SPECRAILS); await everybody()
    expect([story(mac, 1), story(pc, 1)]).toEqual([['edited specrails@PC', 'edited person@here', 'created person@here'], ['edited specrails@here', 'edited person@Mac', 'created person@Mac']])
    expect([said(mac, 1, 0), mac.history.version(1, lines(mac, 1)[0]!.id)!.before]).toMatchObject([{ title: 'Export invoices', priority: 'high' }, { title: 'Export invoices', priority: 'medium' }])
    for (const at of [mac, pc]) expect([at.history.view(1)!.unexplained, at.history.view(1)!.changes[0]!.current, synced(at)]).toEqual([false, true, { state: 'synced', pending: 0 }])
    expect(mac.told).toContain(1)
    expect(await quiet()).toEqual([])
  })

  it('says the folders and repositories of each one in its own words', async () => {
    const mac = shop('Mac'), pc = shop('PC'), code = (at: Shop, repository = 0): string => at.on.repositories[repository]!.path
    card(mac, 1, { description: `See ${code(mac)}/README.md`, repositoryIds: [mac.on.repositories[0]!.id] } as Partial<Ticket>)
    await together(mac, pc)
    expect(JSON.stringify(said(pc, 1, 0))).not.toContain(mac.on.home)
    expect(said(pc, 1, 0)).toMatchObject({ repositories: [pc.on.repositories[0]!.id] })
    expect([pc.history.view(1)!.unexplained, lines(pc, 1)[0]!.current]).toEqual([false, true])
    expect(await quiet()).toEqual([])
  })

  it('of a Spec with its criteria: how it was defined, and each change, wherever it was made', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    const { id } = createIntentCard(PERSON, envOf(mac), { title: 'Export invoices' }).record
    changeSpec(PERSON, envOf(mac), id, (intent, at) => proposeIntent(intent, { problem: 'Nobody can.', outcome: 'They can.', criteria: [{ text: 'A file is written.' }] }, 'agent', at))
    await together(mac, pc)
    changeSpec(PERSON, envOf(pc), id, (intent, at) => acceptCriteria(intent, undefined, at))
    changeSpec(PERSON, envOf(pc), id, (intent, at) => proposeIntent(intent, { criteria: [{ id: 'C1', text: 'A file with every row is written.' }] }, 'agent', at))
    await everybody()
    expect(story(mac, id)[0]).toBe('edited person@PC')
    expect(story(mac, id).map(line => line.replace('@here', '@Mac').replace('@PC', '@here'))).toEqual(story(pc, id))
    expect(said(mac, id, 0)).toMatchObject({ criteria: [{ id: 'C1', text: 'A file with every row is written.' }] })
    for (const at of [mac, pc]) expect(at.history.view(id)).toMatchObject({ unexplained: false })
  })

  it('puts what was changed on both at once together as a change of its own', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    server.offline = true; edit(mac, 1, { title: 'Export invoices' }); edit(pc, 1, { priority: 'high' }); server.offline = false
    await everybody()
    for (const at of [mac, pc]) {
      expect(story(at, 1)[0]).toMatch(/^merged specrails@/)
      expect(at.history.view(1)).toMatchObject({ unexplained: false, changes: [{ current: true, via: 'merge' }, {}, {}, {}] })
      expect(said(at, 1, 0)).toMatchObject({ title: 'Export invoices', priority: 'high' })
    }
    expect(await quiet()).toEqual([])
  })

  it('says that the person chose it when they settle a conflict', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    edit(mac, 1, { title: 'Export invoices' }); edit(pc, 1, { title: 'Send invoices' }); await everybody()
    const computer = [mac, pc].find(({ self }) => self.cloud.view().conflicts.length)!, [conflict] = computer.self.cloud.view().conflicts
    await computer.self.cloud.resolve(conflict!.id, 'other', { actor: 'person', via: 'mcp' })
    await everybody()
    expect(lines(computer, 1)[0]).toMatchObject({ op: 'edited', actor: 'person', via: 'mcp', computer: null })
    for (const at of [mac, pc]) expect([at.history.view(1)!.unexplained, lines(at, 1)[0]!.current]).toEqual([false, true])
    expect(said(mac, 1, 0)!.title).toBe(said(pc, 1, 0)!.title)
  })

  it('never attributes what an older Specrails, or something else, changed', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    // As one that keeps no history does it.
    unbind.splice(1, 1)[0]!(); edit(pc, 1, { title: 'Export invoices' }); await everybody()
    expect([story(mac, 1), mac.history.view(1)!.unexplained]).toEqual([['created person@here'], true])
    edit(mac, 1, { priority: 'high' })
    expect(story(mac, 1)).toEqual(['edited person@here', 'outside unknown@here', 'created person@here'])
    expect(said(mac, 1, 1)).toMatchObject({ title: 'Export invoices', priority: 'medium' })
  })

  it('claims nothing of a project from before there was any history, and begins where it is first changed', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, {}, null); writeSpecRecord(mac.on.projectHome, record(1)); await together(mac, pc)
    expect([mac.history.view(1), pc.history.view(1), stored(mac)]).toEqual([...[1, 2].map(() => ({ changes: [], total: 0, older: 0, unexplained: false, next: null })), []])
    changeSpec(PERSON, envOf(pc), 1, (spec, at) => amend(spec, { by: 'person', reason: 'Clearer', change: 'changed', criterionId: 'C1', text: 'It answers in a second' }, 'alone', at).record); await everybody()
    expect([story(pc, 1), story(mac, 1)]).toEqual([['amended person@here', 'baseline unknown@here'], ['amended person@PC', 'baseline unknown@PC']])
    expect(said(mac, 1, 1)).toMatchObject({ criteria: [{ text: 'The page answers' }] })
  })
})

describe('the Spec it is about', () => {
  it('keeps it when it has to take another number', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    server.offline = true; card(mac, 2, { title: 'Of the Mac', created_at: '2026-12-22T11:00:00.000Z' }); edit(mac, 2, { priority: 'high' }); card(pc, 2, { title: 'Of the PC', created_at: '2026-12-22T12:00:00.000Z' }); server.offline = false
    await everybody()
    for (const at of [mac, pc]) for (const id of [2, 3]) {
      const { title } = said(at, id, 0)!
      expect(story(at, id).map(line => line.split('@')[0])).toEqual(title === 'Of the Mac' ? ['edited person', 'created person'] : ['created person'])
      expect(at.history.view(id)!.unexplained).toBe(false)
    }
    expect(said(mac, 2, 0)!.title).toBe(said(pc, 2, 0)!.title)
  })

  it('goes with it to the trash and back, and is gone everywhere once it is deleted for good', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    softDeleteTicket(PERSON, pc.on.tickets, 1); await everybody()
    restoreTicket(PERSON, mac.on.tickets, 1); await everybody()
    expect(story(pc, 1)).toEqual(['restored person@Mac', 'trashed person@here', 'created person@Mac'])
    softDeleteTicket(PERSON, mac.on.tickets, 1); await everybody(); purgeTrashedTicket(mac.on.tickets, 1); await everybody()
    for (const at of [mac, pc]) expect([at.on.db.prepare('SELECT COUNT(*) AS n FROM spec_changes').get(), stored(at)]).toEqual([{ n: 0 }, []])
    expect(await quiet()).toEqual([])
  })

  it('is not brought back by a computer that was away when it was deleted', async () => {
    const mac = shop('Mac'), pc = shop('PC'), away = shop('Laptop')
    card(mac, 1); await together(mac, pc, away)
    softDeleteTicket(PERSON, mac.on.tickets, 1); purgeTrashedTicket(mac.on.tickets, 1); await settle(mac.self, pc.self)
    edit(away, 1, { title: 'Meanwhile' }); await everybody()
    const alive = !!mac.history.now(1)
    for (const at of shops) expect([!!at.history.now(1), stored(at).length > 0]).toEqual([alive, alive])
  })

  it('goes on when the Spec stays because it was changed on another computer meanwhile', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc); edit(pc, 1, { priority: 'low' }); await everybody()
    server.offline = true
    softDeleteTicket(PERSON, mac.on.tickets, 1); purgeTrashedTicket(mac.on.tickets, 1); edit(pc, 1, { title: 'Meanwhile' })
    server.offline = false; await settle(pc.self); await settle(mac.self); await everybody()
    expect(mac.history.now(1)!.definition.title).toBe('Meanwhile')
    expect(await quiet()).toEqual([])
    expect(story(mac, 1).slice(0, 2)).toEqual(['edited person@PC', 'edited person@PC']); expect(story(pc, 1).slice(0, 2)).toEqual(['edited person@here', 'edited person@here'])
    edit(mac, 1, { title: 'Export' }); await everybody()
    expect(story(pc, 1)[0]).toBe('edited person@Mac')
  })

  it('goes on when the person has back a Spec that was deleted, and says so', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    const [{ content }] = mac.self.cloud.documentsOf('shop', 'spec') as [{ content: Json }]
    softDeleteTicket(PERSON, pc.on.tickets, 1); purgeTrashedTicket(pc.on.tickets, 1); await everybody()
    expect([mac, pc].map(at => at.history.now(1))).toEqual([null, null])
    mac.on.files.write('spec/1', content, { chosen: PERSON }); await everybody()
    expect([story(mac, 1), story(pc, 1)]).toEqual([['restored person@here'], ['restored person@Mac']])
    expect(await quiet()).toEqual([])
    edit(pc, 1, { title: 'Export' }); await everybody()
    expect(story(mac, 1)).toEqual(['edited person@PC', 'restored person@here'])
  })

  it('goes on after the project leaves the cloud and comes back to it', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    await mac.self.cloud.leave(cloudId); edit(mac, 1, { title: 'Alone' }); await everybody()
    expect(story(mac, 1)).toEqual(['edited person@here', 'created person@here'])
    await mac.self.cloud.open(cloudId, { projectId: 'shop' }); await everybody()
    for (const at of [mac, pc]) expect(new Set(lines(at, 1).map(({ id }) => id)).size).toBe(lines(at, 1).length)
    expect(story(pc, 1).filter(line => line.startsWith('created'))).toEqual(['created person@Mac'])
  })
})

describe('what the person wants gone', () => {
  it('is forgotten on every computer that hears of it, whoever wrote it', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, { description: SECRET }); await together(mac, pc)
    edit(mac, 1, { description: 'Clean' }); await everybody()
    expect([written(mac), written(pc)].map(text => text.includes(SECRET))).toEqual([true, true])
    expect(pc.history.forget(1, lines(pc, 1)[1]!.id)).toBe(true); await everybody()
    for (const at of [mac, pc]) {
      expect(written(at)).not.toContain(SECRET)
      expect(lines(at, 1)).toMatchObject([{ op: 'edited', kept: true }, { op: 'created', kept: false, forgotten: true }])
    }
    expect(await quiet()).toEqual([])
  })

  it('is not told again by a computer that was away, or by one that comes later', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, { description: SECRET }); await together(mac, pc)
    edit(mac, 1, { description: 'Clean' }); await everybody()
    edit(pc, 1, { priority: 'high' })
    mac.history.forget(1, lines(mac, 1)[1]!.id); await settle(mac.self)
    await everybody()
    const later = shop('Laptop'); await later.self.signIn(); await letIn(mac.self, later.self); await later.self.cloud.open(cloudId, { projectId: 'shop' }); await everybody()
    for (const at of shops) { expect(written(at)).not.toContain(SECRET); expect(story(at, 1)).toHaveLength(3) }
  })

  it('is cleared on all of them, and only what was there then', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, { description: SECRET }); await together(mac, pc)
    edit(pc, 1, { description: 'Clean' }); await everybody()
    mac.history.clear(1, PERSON); await everybody()
    for (const at of [mac, pc]) expect(written(at)).not.toContain(SECRET)
    expect([story(mac, 1), story(pc, 1)]).toEqual([['cleared person@here'], ['cleared person@Mac']])
    edit(pc, 1, { priority: 'high' }); await everybody()
    expect(story(mac, 1)).toEqual(['edited person@PC', 'cleared person@here'])
    for (const at of [mac, pc]) expect(at.history.view(1)!.unexplained).toBe(false)
    expect(await quiet()).toEqual([])
  })

  it.each<[string, (mac: Shop, pc: Shop) => void]>([
    ['forgotten by who had only heard it', (_, pc) => { pc.history.forget(1, lines(pc, 1)[0]!.id) }], ['forgotten by who wrote it', mac => { mac.history.forget(1, lines(mac, 1)[0]!.id) }],
    ['cleared by who had only heard it', (_, pc) => { pc.history.clear(1, PERSON) }], ['cleared by who wrote it', mac => { mac.history.clear(1, PERSON) }],
  ])('is not written again when the Spec still said it, %s, and another computer changes it', async (_, leaveOut) => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, { description: SECRET }); await together(mac, pc)
    leaveOut(mac, pc); await everybody()
    edit(pc, 1, { description: 'Clean' }); await everybody()
    for (const at of [mac, pc]) { expect(written(at)).not.toContain(SECRET); expect(story(at, 1).filter(line => line.startsWith('outside'))).toEqual([]) }
    expect(lines(pc, 1)[0]).toMatchObject({ op: 'edited', kept: true, current: true })
  })

  it('is not written again where nobody had said who wrote it, once it is cleared on another computer', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    edit(pc, 1, { description: SECRET }, null); await everybody()
    mac.history.clear(1, PERSON); await everybody()
    edit(pc, 1, { description: 'Clean' }); await everybody()
    for (const at of [mac, pc]) expect(written(at)).not.toContain(SECRET)
    expect(story(mac, 1)).toEqual(['edited person@PC', 'cleared person@here'])
  })

  it.each<[string, (mac: Shop) => void]>([['forgotten', mac => { mac.history.forget(1, lines(mac, 1)[1]!.id) }], ['cleared', mac => { mac.history.clear(1, PERSON) }]])('stays %s when the Spec is deleted too, and comes back from a computer that was away', async (_, leaveOut) => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, { description: SECRET }); await together(mac, pc); edit(mac, 1, { description: 'Clean' }); await everybody()
    leaveOut(mac); await settle(mac.self)
    softDeleteTicket(PERSON, mac.on.tickets, 1); purgeTrashedTicket(mac.on.tickets, 1); await settle(mac.self)
    edit(pc, 1, { title: 'Meanwhile' }); await everybody()
    for (const at of [mac, pc]) { expect(at.history.now(1)!.definition.title).toBe('Meanwhile'); expect(written(at)).not.toContain(SECRET) }
    expect(await quiet()).toEqual([])
  })

  it('leaves what is changed later on a computer whose clock goes back', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc); edit(pc, 1, { title: 'Export' }); await everybody()
    mac.history.clear(1, PERSON); await everybody()
    clock -= 3_600_000
    edit(pc, 1, { title: 'Export invoices' }); await everybody()
    for (const at of [mac, pc]) expect(story(at, 1).map(line => line.split('@')[0]).sort()).toEqual(['cleared person', 'edited person'])
  })

  it('goes even when there is no more room for histories', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1, { description: SECRET }); await together(mac, pc)
    edit(mac, 1, { description: 'Clean' }); await everybody()
    LIMITS.historyBytes = 1
    mac.history.forget(1, lines(mac, 1)[1]!.id); await everybody()
    expect(written(pc)).not.toContain(SECRET)
  })
})

describe('two Specrails on one machine', () => {
  it('are one computer in the history, put together what each one did, and end quiet', async () => {
    const installed = shop('Mac', 'M'), other = shop('Probe', 'M'), pc = shop('PC')
    card(installed, 1); await together(installed, other, pc)
    edit(installed, 1, { title: 'Export invoices' }); await everybody(); edit(other, 1, { priority: 'high' }); await everybody()
    expect([story(installed, 1), story(other, 1)]).toEqual([1, 2].map(() => ['edited person@here', 'edited person@here', 'created person@here']))
    expect([stored(pc).length, lines(pc, 1).length]).toEqual([1, 3])
    expect(await quiet()).toEqual([])
  })
})

describe('the room it takes', () => {
  it('nothing of a Spec waits when its history does not fit, and nobody is told', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    LIMITS.historyBytes = 10
    card(mac, 1); await together(mac, pc)
    expect([pc.history.now(1)!.definition.title, stored(pc), synced(mac), mac.self.cloud.view().recent]).toEqual(['Spec 1', [], { state: 'synced', pending: 0 }, []])
    expect([pc.history.view(1)!.changes, story(mac, 1)]).toEqual([[], ['created person@here']])
    LIMITS.historyBytes = usual.historyBytes; edit(mac, 1, { title: 'Export' }); await everybody()
    expect(story(pc, 1)).toEqual(['edited person@Mac', 'created person@Mac'])
  })

  it('has so many documents, and what is there goes on', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    LIMITS.historyRecords = 1
    card(mac, 1); await together(mac, pc); card(mac, 2); edit(mac, 1, { title: 'Export' }); await everybody()
    expect([story(pc, 1), lines(pc, 2), stored(pc).length, synced(mac)]).toEqual([['edited person@Mac', 'created person@Mac'], [], 1, { state: 'synced', pending: 0 }])
  })

  it('a profile that is full takes the Spec before its history, and has no other problem', async () => {
    const mac = shop('Mac'), pc = shop('PC')
    card(mac, 1); await together(mac, pc)
    server.limits.profileRecords = [...server.data.profiles.values()][0]!.records.size + 1
    card(mac, 2, { title: 'The last one' }); await everybody()
    expect([pc.history.now(2)!.definition.title, lines(pc, 2), synced(mac)]).toEqual(['The last one', [], { state: 'synced', pending: 0 }])
    server.limits.profileRecords = FAKE_LIMITS.profileRecords; edit(mac, 2, { priority: 'high' }); await everybody()
    expect(story(pc, 2)).toEqual(['edited person@Mac', 'created person@Mac'])
  })
})

describe('what another computer writes', () => {
  const UID = '11111111-1111-4111-8111-111111111111', THEIRS = '22222222-2222-4222-8222-222222222222', ME = '33333333-3333-4333-8333-333333333333', LINE = '44444444-4444-4444-8444-444444444444'
  const names: HistoryNames = { sharedOf: id => id, localOf: id => id, standing: () => '', text: (_, text) => text }
  const pack = (value: unknown): string => gzipSync(JSON.stringify(value)).toString('base64')
  const line = (change: object = {}) => ({ id: LINE, at: '2026-12-22T10:00:01.000Z', actor: 'person', via: 'app', op: 'edited', changed: ['title'], content: { title: 'Theirs' }, ...change })
  const document = (change: Partial<HistoryDocument> = {}): HistoryDocument => ({ computer: THEIRS, name: 'PC', older: 0, forgotten: [], cleared: {}, entries: pack([line()]), ...change })
  let mac: Shop
  beforeEach(() => { mac = shop('Mac'); card(mac, 1); mac.history.documents({ key: ME, name: 'Mac' }, names, [{ id: 1, createdAt: mac.history.now(1)!.createdAt, uid: UID }], () => []) })
  const take = (content: unknown, computer = THEIRS): number | null => mac.history.take({ uid: UID, computer }, ME, content, names)

  it('has its place among the documents of a profile', () => {
    expect(parseDocumentName(documentName(UID, `history/${UID}/${ME}`))).toMatchObject({ kind: 'history', key: `${UID}/${ME}` })
    for (const wrong of [`history/${UID}`, `history/../${ME}`, `history/${UID}/${ME}/1`]) expect(parseDocumentName(documentName(UID, wrong as never))).toBeNull()
  })

  it('is shown as what that computer says', () => {
    expect(take(document())).toBe(1)
    expect(story(mac, 1)).toEqual(['created person@here', 'edited person@PC'])
  })

  it.each<[string, unknown, string?]>([
    ['speaks for another computer', document({ computer: ME })], ['is in the place of this one and says it is another', document(), ME],
    ['is not an object', 'nothing'], ['has no lines', { ...document(), entries: undefined }], ['is not compressed', document({ entries: 'plain' })], ['is not a list', document({ entries: pack({ length: 3 }) })],
    ['grows without end when it is opened', document({ entries: gzipSync(Buffer.alloc(9 * 1024 * 1024, 32)).toString('base64') })], ['is longer than any of them', document({ entries: 'A'.repeat(300_000) })],
    ['has more lines than anybody keeps', document({ entries: pack(Array.from({ length: 1001 }, () => line())) })],
  ])('is left out when it %s', (_, content, computer) => {
    expect(take(content, computer)).toBeNull()
    expect(story(mac, 1)).toEqual(['created person@here'])
  })

  it('leaves out the lines that are not lines, and what is not said in words', () => {
    take(document({ name: `PC\u202e\n${'x'.repeat(500)}`, entries: pack([null, 4, line({ id: '../x' }), line({ at: 'yesterday' }), line({ changed: ['title', 7] }), line({ content: { title: 'Theirs', criteria: 'all' } }), line({ id: UID, actor: 'root', op: 'rm', via: '<b>', content: { title: 'Theirs', state: 'closed', constructor: 1 } })]) }))
    const [, theirs] = lines(mac, 1)
    expect(lines(mac, 1)).toHaveLength(2)
    expect(theirs).toMatchObject({ id: UID, actor: 'unknown', op: 'edited', via: 'app' })
    expect([theirs!.computer!.name.length <= 100, /[\u202e\n]/.test(theirs!.computer!.name)]).toEqual([true, false])
    expect(mac.history.version(1, UID)!.content).toEqual({ title: 'Theirs' })
  })

  it('cannot change a line of this computer or of a third one, by using its name', () => {
    const [own] = lines(mac, 1), third = '55555555-5555-4555-8555-555555555555'
    take(document({ computer: third, name: 'Laptop', entries: pack([line({ id: UID })]) }), third)
    take(document({ entries: pack([line({ id: own!.id, content: { title: 'Mine now' } }), line({ id: UID, content: { title: 'Mine now' } })]) }))
    expect(lines(mac, 1).map(({ id, computer }) => [id, computer?.name])).toEqual([[own!.id, undefined], [UID, 'Laptop']])
    expect([mac.history.version(1, own!.id)!.content.title, mac.history.version(1, UID)!.content.title]).toEqual(['Spec 1', 'Theirs'])
  })

  it('does not clear what is still to come with a time far ahead', () => {
    take(document({ cleared: { [ME]: '2999-01-01T00:00:00.000Z', 'not an id': '2026-12-22T10:00:01.000Z' } }))
    edit(mac, 1, { title: 'After' })
    expect(story(mac, 1)).toEqual(['edited person@here', 'created person@here', 'edited person@PC'])
  })

  it('goes with a Spec that was already in the trash when it arrived, once that one is deleted for good', () => {
    const OTHER = '55555555-5555-4555-8555-555555555555', where = { uid: OTHER, computer: THEIRS }
    card(mac, 2, {}, null)
    const { createdAt } = mac.history.now(2)!, ticket = readStore(mac.on.tickets).tickets[2]!
    withTrash(mac.on.tickets, trash => { trash.items[2] = { ticket, deleted_at: ticket.updated_at, orphaned_child_ids: [] } }); mutateStore(null, mac.on.tickets, store => { delete store.tickets[2] })
    mac.history.take(where, ME, document({ entries: pack([line({ content: { title: SECRET } })]) }), names)
    const told = () => mac.history.documents({ key: ME, name: 'Mac' }, names, [{ id: 2, createdAt, uid: OTHER }], uid => [`${uid}/${THEIRS}`])
    expect(told().size).toBe(0)
    purgeTrashedTicket(mac.on.tickets, 2)
    expect(mac.on.db.prepare("SELECT computer FROM spec_changes WHERE computer <> ''").all()).toEqual([])
    expect([...told()]).toEqual([[`${OTHER}/${THEIRS}`, null]])
  })

  it('clears what a computer whose clock is far ahead had already told', () => {
    const at = '2999-01-01T00:00:00.000Z', OTHER = '66666666-6666-4666-8666-666666666666'
    take(document({ entries: pack([line({ at, content: { title: SECRET } })]) }))
    take(document({ computer: OTHER, name: 'Laptop', entries: pack([]), cleared: { [THEIRS]: at } }), OTHER)
    expect(story(mac, 1)).toEqual(['created person@here'])
    take(document({ entries: pack([line({ at, content: { title: SECRET } }), line({ id: OTHER, at: '2999-01-01T00:00:00.001Z' })]) }))
    expect(lines(mac, 1).map(({ id }) => id)).toEqual([OTHER, expect.any(String)])
  })

  it('changes nothing of the Spec', () => {
    const before = mac.history.now(1)
    take(document({ entries: pack([line({ op: 'brought_back', content: { title: 'Theirs', criteria: [] } })]) }))
    expect(mac.history.now(1)).toEqual(before)
  })
})
