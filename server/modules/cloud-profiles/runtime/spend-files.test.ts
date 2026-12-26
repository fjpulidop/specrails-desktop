import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inZone, testLedgers, zoneCanChange, type TestLedgers } from '../../accounting/runtime/__fixtures__/ledgers'
import * as sums from '../../accounting/runtime/spend-sums'
import type { ProjectLedgers } from '../../accounting/runtime/spend-sums'
import type { ComputerSpend } from '../../accounting/runtime/spent-elsewhere'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { disk, putIn, type Disk } from '../__fixtures__/disk'
import { startFakeCloud } from '../__fixtures__/fake-cloud'
import { parseDocumentName, type Json, type LocalName, type SpendDocument } from '../domain/contract'
import { sameContent } from '../domain/merge'
import { createSpendFiles, spendingComputer, type SpendFiles } from './spend-files'

/** What the cloud has of the project, for every computer of the test. */
let cloud: Map<LocalName, Json>, open: TestLedgers[]
const NAMES: Record<string, string> = { d1: 'Laptop', d2: 'Tower' }
/** `others`: what its app has of other projects. */
interface Computer { ledgers: TestLedgers; others: ProjectLedgers[]; device: string; machine: string | null; account: string | null; files: SpendFiles; told: number; key: string }
/** `former`: who it was before signing in again. */
function computer(device: string, { machine = device as string | null, projectId = `shop-${device}`, ledgers = testLedgers(projectId), former = [] as string[] } = {}): Computer {
  const self: Computer = {
    ledgers, others: [], device, machine, account: 'ana', told: 0, files: undefined as unknown as SpendFiles,
    get key() { return spendingComputer({ account: self.account, machine: self.machine, device: self.device })! },
  }
  self.files = createSpendFiles({
    ledgers: () => self.ledgers, others: () => self.others, key: () => self.account && self.key, changed: () => { self.told++ },
    computers: { here: () => self.device, isHere: id => id === self.device || former.includes(id), nameOf: id => NAMES[id] ?? '' },
  })
  open.push(ledgers)
  return self
}
const known = (local: LocalName): Json | undefined => cloud.get(local)
/** A round: what it says enters the cloud. The names of what was different. */
function publish({ files }: Computer): LocalName[] {
  const changed = [...files.read(known)].filter(([local, content]) => !sameContent(cloud.get(local), content))
  for (const [local, content] of changed) cloud.set(local, structuredClone(content))
  return changed.map(([local]) => local)
}
const documents = (): Array<{ local: LocalName; content: Json }> => [...cloud].map(([local, content]) => ({ local, content: structuredClone(content) }))
const others = ({ files }: Computer, from = '2026-01-01', to = '2027-12-31'): ComputerSpend[] => files.between(documents(), from, to)
const cost = (rows: ComputerSpend['rows']): number => Number(rows.reduce((sum, { usd, estimatedUsd }) => sum + usd + estimatedUsd, 0).toFixed(6))
/** What each other one spent, as this computer shows it. */
const shown = (self: Computer, ...days: string[]): Record<string, number> => Object.fromEntries(others(self, ...days).map(({ id, name, here, rows }) => [here ? 'here before' : name || (id === self.key ? 'here?' : '?'), cost(rows)]))
const spentIn = (local: LocalName): number => cost(Object.values((cloud.get(local) as unknown as SpendDocument).ledgers).flatMap(({ rows }) => rows))
const at = (day: string, hour = 12): string => `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`

beforeEach(() => { cloud = new Map(); open = []; vi.stubEnv('TZ', 'UTC') })
afterEach(() => { for (const ledgers of open) if (ledgers.db.open) ledgers.close(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('who spends', () => {
  const ana = { account: 'ana', machine: 'M1', device: 'd1' }
  it('is the same after signing in again, another one on another machine or account, and says nothing of either', () => {
    const key = spendingComputer(ana)!
    expect(parseDocumentName(`spend/${'a'.repeat(36)}/${key}/2026-12`)).toMatchObject({ kind: 'spend', key: `${key}/2026-12` })
    expect(spendingComputer({ ...ana, device: 'd9' })).toBe(key)
    expect(new Set([key, spendingComputer({ ...ana, machine: 'M2' }), spendingComputer({ ...ana, account: 'bea' })]).size).toBe(3)
    for (const said of ['ana', 'M1', 'd1']) expect(key).not.toContain(said)
  })
  it('is of the session where the machine cannot be known, and nobody while signed out', () => {
    expect(spendingComputer({ ...ana, machine: null })).not.toBe(spendingComputer({ ...ana, machine: null, device: 'd9' }))
    expect([spendingComputer({ ...ana, account: null }), spendingComputer({ ...ana, device: null })]).toEqual([null, null])
    const out = computer('d1'); out.ledgers.run('job', { at: at('2026-12-01') }); out.account = null
    expect(publish(out)).toEqual([]); expect(out.files.readOne(`spend/${out.key}/2026-12`, known)).toBeUndefined()
  })
})

describe('what this computer says', () => {
  it('one document for each month, always the same, with nothing of a run in it', () => {
    const laptop = computer('d1')
    laptop.ledgers.run('job', { id: 'run-of-november', at: at('2026-11-05'), usd: 2 }); laptop.ledgers.turn('agent-chat', { id: 'turn-of-december', at: at('2026-12-05'), usd: 0.1 + 0.2, estimated: true })
    expect(publish(laptop)).toEqual([`spend/${laptop.key}/2026-11`, `spend/${laptop.key}/2026-12`])
    expect(publish(laptop)).toEqual([])
    const [local, content] = [`spend/${laptop.key}/2026-12`, cloud.get(`spend/${laptop.key}/2026-12`)!]
    expect(content).toMatchObject({ computer: 'd1' })
    expect(Object.values((content as unknown as SpendDocument).ledgers)[0]!.rows).toEqual([{ day: '2026-12-05', category: 'missions', provider: 'claude', model: 'sonnet', usd: 0, estimatedUsd: 0.3, unpriced: 0, runs: 1, workedMs: 1000, tokensIn: 10, tokensOut: 1, cacheRead: 2, cacheCreate: 3 }])
    expect(JSON.stringify([...cloud])).not.toMatch(/run-of|turn-of|mission-1|shop-d1/)
    // Written and read again, it is what it was; and another start of the app says the same.
    laptop.files.write(local, content)
    expect(sameContent(laptop.files.readOne(local, known), content)).toBe(true); expect(sameContent(laptop.files.readOne(local, () => undefined), content)).toBe(true)
    expect(publish(computer('d1', { ledgers: laptop.ledgers }))).toEqual([])
  })
  it('a month that is over is not added up again, and a cost that is corrected later still arrives', () => {
    const laptop = computer('d1'), added = vi.spyOn(sums, 'monthSpent')
    const late = laptop.ledgers.run('job', { at: at('2026-10-05'), usd: null }); laptop.ledgers.run('job', { at: at('2026-11-05') }); laptop.ledgers.run('job', { at: at('2026-12-05') })
    publish(laptop); expect(added.mock.calls.map(([, month]) => month)).toEqual(['2026-10', '2026-11', '2026-12'])
    added.mockClear(); laptop.ledgers.run('job', { at: at('2026-12-06') })
    expect(publish(laptop)).toEqual([`spend/${laptop.key}/2026-12`]); expect(added.mock.calls.map(([, month]) => month)).toEqual(['2026-12'])
    added.mockClear(); laptop.ledgers.db.prepare('UPDATE ai_invocations SET total_cost_usd = 3, total_cost_usd_estimated = 1 WHERE id = ?').run(late)
    expect(publish(laptop)).toEqual([`spend/${laptop.key}/2026-10`]); expect(spentIn(`spend/${laptop.key}/2026-10`)).toBe(3); expect(added).toHaveBeenCalledTimes(1)
  })
  it('knows that it may have changed without adding anything up', () => {
    const laptop = computer('d1'), months = vi.spyOn(sums, 'spendingMonths'), mark = vi.spyOn(sums, 'spendingMark'), before = laptop.files.fingerprint()
    expect(laptop.files.fingerprint()).toBe(before); expect(mark).toHaveBeenCalledTimes(1)
    laptop.ledgers.turn('flow', { at: at('2026-12-05') }); const after = laptop.files.fingerprint()
    expect(after).not.toBe(before); laptop.device = 'd9'; expect(laptop.files.fingerprint()).not.toBe(after)
    expect(months).not.toHaveBeenCalled()
  })
  it('after signing in again it goes on in the same documents, with its new name in the account', () => {
    const laptop = computer('d1', { former: ['d1'] }); laptop.ledgers.run('job', { at: at('2026-12-05'), usd: 5 }); publish(laptop)
    laptop.device = 'd2'
    expect(publish(laptop)).toEqual([`spend/${laptop.key}/2026-12`]); expect(cloud.size).toBe(1)
    expect(shown(computer('d3'))).toEqual({ Tower: 5 })
  })
  it('what a newer Specrails added to a document stays in it', () => {
    const laptop = computer('d1'); laptop.ledgers.run('job', { at: at('2026-12-05') }); publish(laptop)
    const local = `spend/${laptop.key}/2026-12`; cloud.set(local, { ...cloud.get(local) as object, later: 'x' } as Json)
    laptop.ledgers.run('job', { at: at('2026-12-06') }); publish(laptop)
    expect(cloud.get(local)).toMatchObject({ later: 'x' }); expect(spentIn(local)).toBe(2)
  })
  it.skipIf(!zoneCanChange)('the days and the months are the ones of its clock, and a clock that changes moves what was spent without repeating it', () => {
    const laptop = computer('d1'), months = (): Array<[string, number]> => [...cloud.keys()].sort().map(local => [local.slice(-7), spentIn(local)])
    laptop.ledgers.run('job', { at: '2026-11-30T23:30:00.000Z', usd: 2 }); laptop.ledgers.run('job', { at: '2026-12-31T23:30:00.000Z', usd: 4 })
    inZone('Europe/Madrid', () => { publish(laptop); expect(months()).toEqual([['2026-12', 2], ['2027-01', 4]]) })
    inZone('America/New_York', () => { publish(laptop); expect(publish(laptop)).toEqual([]); expect(months()).toEqual([['2026-11', 2], ['2026-12', 4], ['2027-01', 0]]) })
    expect(shown(computer('d3'))).toEqual({ Laptop: 6 })
  })
})

describe('a ledger that is lost, or is an older one', () => {
  it('a computer that is installed again, or a project that is added again, does not take away what was spent before', () => {
    const before = computer('d1'), tower = computer('d2')
    before.ledgers.run('job', { at: at('2026-11-05'), usd: 10 }); before.ledgers.run('job', { at: at('2026-12-05'), usd: 20 }); publish(before)
    const after = computer('d1', { projectId: 'shop-again' })
    expect(publish(after)).toEqual([]); expect(shown(after)).toEqual({ 'here before': 30 })
    after.ledgers.run('job', { at: at('2026-12-05', 18), usd: 3 })
    expect(publish(after)).toEqual([`spend/${after.key}/2026-12`]); expect(publish(after)).toEqual([])
    expect(shown(tower)).toEqual({ Laptop: 33 }); expect(shown(after)).toEqual({ 'here before': 30 })
    after.ledgers.run('job', { at: at('2026-12-06'), usd: 1 }); publish(after)
    expect(shown(tower)).toEqual({ Laptop: 34 }); expect(shown(after, '2026-12-01', '2026-12-31')).toEqual({ 'here before': 20 })
  })
  it('an older copy keeps what it does not have, for everybody, however much is spent afterwards', () => {
    const laptop = computer('d1'), tower = computer('d2')
    laptop.ledgers.run('job', { id: 'a', at: at('2026-11-05'), usd: 1 }); laptop.ledgers.run('job', { id: 'b', at: at('2026-12-01'), usd: 2 })
    const copy = (): TestLedgers => { const older = testLedgers('shop-d1'); older.run('job', { id: 'a', at: at('2026-11-05'), usd: 1 }); older.run('job', { id: 'b', at: at('2026-12-01'), usd: 2 }); open.push(older); return older }
    for (const [day, usd] of [['2026-12-01', 4], ['2026-12-10', 8], ['2027-01-03', 16]] as const) laptop.ledgers.run('job', { at: at(day, 15), usd })
    publish(laptop); expect(shown(tower)).toEqual({ Laptop: 31 })
    laptop.ledgers = copy()
    // January is not in the copy: its document stays as it is, and this computer shows it as well.
    expect(shown(laptop)).toEqual({ 'here before': 28 })
    expect(publish(laptop)).toEqual([`spend/${laptop.key}/2026-12`]); expect(publish(laptop)).toEqual([])
    for (let run = 0; run < 5; run++) laptop.ledgers.run('job', { at: at('2026-12-11', run), usd: 1 })
    laptop.ledgers.run('job', { at: at('2027-01-04'), usd: 1 })
    publish(laptop); expect(publish(laptop)).toEqual([])
    expect(shown(tower)).toEqual({ Laptop: 37 }); expect(shown(laptop)).toEqual({ 'here before': 28 })
  })
  it('runs that an update tells in another way are not runs that were lost', () => {
    const laptop = computer('d1'); laptop.ledgers.run('loop', { id: 'whole', at: at('2026-12-01'), usd: 3, provider: 'per-role', model: null, tokens: 40 }); publish(laptop)
    laptop.ledgers.db.prepare('DELETE FROM ai_invocations').run()
    for (const [id, usd, tokens] of [['part-1', 1, 20], ['part-2', 2, 20]] as const) laptop.ledgers.run('loop', { id, at: at('2026-12-01'), usd, tokens })
    publish(laptop); expect(shown(computer('d2'))).toEqual({ Laptop: 3 }); expect(shown(laptop)).toEqual({})
  })
  it('one that has it again does not repeat it', () => {
    const laptop = computer('d1'), whole = laptop.ledgers, older = testLedgers('shop-d1'); open.push(older)
    for (const ledgers of [whole, older]) ledgers.run('job', { id: 'a', at: at('2026-12-01'), usd: 1 })
    whole.run('job', { id: 'b', at: at('2026-12-02'), usd: 2 }); publish(laptop)
    laptop.ledgers = older; publish(laptop); expect(shown(computer('d2'))).toEqual({ Laptop: 3 })
    laptop.ledgers = whole; publish(laptop); expect(shown(computer('d2'))).toEqual({ Laptop: 3 }); expect(shown(laptop)).toEqual({})
  })
  it('only the ledger of the project was lost: the turns of its missions are not repeated', () => {
    const laptop = computer('d1'); laptop.ledgers.run('job', { at: at('2026-12-01'), usd: 1 }); laptop.ledgers.turn('flow', { at: at('2026-12-01'), usd: 2 }); publish(laptop)
    const { agentDb } = laptop.ledgers; laptop.ledgers.db.close(); laptop.ledgers = testLedgers('shop-d1', agentDb); open.push(laptop.ledgers)
    publish(laptop); expect(shown(computer('d2'))).toEqual({ Laptop: 3 }); expect(shown(laptop)).toEqual({ 'here before': 1 })
  })
  it('two that are open at once on one machine do not fight for its document', () => {
    // Each one signed in on its own: for the account they are two computers.
    const one = computer('d1', { machine: 'M' }), two = computer('d2', { machine: 'M', projectId: 'shop-probe' }), name = (month: string): LocalName => `spend/${one.key}/${month}`
    for (const month of ['2026-11', '2026-12']) { one.ledgers.run('job', { at: at(`${month}-01`), usd: 1 }); two.ledgers.run('job', { at: at(`${month}-01`), usd: 2 }) }
    publish(one); publish(two)
    expect([publish(one), publish(two), publish(one), publish(two), cloud.size]).toEqual([[], [], [], [], 2]); expect(shown(computer('d3'))).toEqual({ Tower: 6 })
    // Whoever has something new to say signs what it says, and only that.
    one.ledgers.run('job', { at: at('2026-12-02'), usd: 4 })
    expect([publish(one), publish(two), publish(one)]).toEqual([[name('2026-12')], [], []])
    expect(['2026-11', '2026-12'].map(month => (cloud.get(name(month)) as { computer: string }).computer)).toEqual(['d2', 'd1'])
    expect(cost(others(computer('d3')).flatMap(({ rows }) => rows))).toBe(10)
  })
  it('one that was signed by a computer that is not in the account any more is signed again', () => {
    const laptop = computer('d1'); laptop.ledgers.run('job', { at: at('2026-12-01') }); publish(laptop)
    const local = `spend/${laptop.key}/2026-12`; cloud.set(local, { ...cloud.get(local) as object, computer: 'd7' } as Json)
    expect(publish(laptop)).toEqual([local]); expect(cloud.get(local)).toMatchObject({ computer: 'd1' }); expect(publish(laptop)).toEqual([])
  })
  it('a page of the whole app is not told again what the app still counts under the id the project had', () => {
    const before = computer('d1'), toldIn = (self: Computer, inApp: boolean, month = '2026-12'): Array<[boolean, string, number]> => self.files.between(documents(), `${month}-01`, `${month}-31`, inApp).flatMap(({ here, rows }) => rows.map(({ category, usd, estimatedUsd }): [boolean, string, number] => [here, category, usd + estimatedUsd]))
    before.ledgers.run('job', { at: at('2026-12-05'), usd: 3 }); before.ledgers.turn('agent-chat', { at: at('2026-12-05'), usd: 10 }); before.ledgers.turn('flow', { at: at('2026-12-06'), usd: 5 }); before.ledgers.turn('flow', { at: at('2026-11-06'), usd: 7 })
    publish(before)
    const after = computer('d1', { projectId: 'shop-again' }), tower = computer('d2')
    const all: Array<[boolean, string, number]> = [[true, 'implementation', 3], [true, 'missions', 10], [true, 'implementation', 5]]
    // It was removed: its own ledger went with it, and the turns of its missions are still in the app.
    after.others = [{ projectId: 'notes', db: null, agentDb: before.ledgers.agentDb }, { projectId: 'shop-d1', db: null, agentDb: before.ledgers.agentDb }]
    expect(toldIn(after, false)).toEqual(all); expect(toldIn(after, true)).toEqual([[true, 'implementation', 3]]); expect(toldIn(after, true, '2026-11')).toEqual([])
    // It is still in the app, out of the cloud, and was opened again beside it: nothing is missing here.
    after.others = [before.ledgers]; expect(toldIn(after, true)).toEqual([]); expect(toldIn(after, false)).toEqual(all)
    // The app has nothing of it: installed again.
    after.others = []; expect(toldIn(after, true)).toEqual(all)
    // What another computer says is of that computer, whatever this one has.
    tower.others = [before.ledgers]; expect(toldIn(tower, true)).toEqual(all.map(([, ...rest]) => [false, ...rest]))
  })
})

describe('what the others say', () => {
  it('is told of each one, by its name in the account, between two days', () => {
    const laptop = computer('d1'), tower = computer('d2'), gone = computer('d3')
    for (const [self, usd] of [[laptop, 1], [tower, 2], [gone, 4]] as const) { self.ledgers.run('job', { at: at('2026-11-30'), usd }); self.ledgers.run('job', { at: at('2026-12-01'), usd }); publish(self) }
    expect(shown(laptop)).toEqual({ Tower: 4, '?': 8 }); expect(shown(laptop, '2026-12-01', '2026-12-31')).toEqual({ Tower: 2, '?': 4 }); expect(shown(laptop, '2026-10-01', '2026-10-31')).toEqual({})
    expect(shown(tower)).toEqual({ Laptop: 2, '?': 8 })
  })
  it('is never written by this computer; the windows are told once of all that arrives', async () => {
    const laptop = computer('d1'), tower = computer('d2'); tower.ledgers.run('job', { at: at('2026-12-01') }); publish(tower)
    const [[local, content]] = [...cloud] as [[LocalName, Json]]
    expect(laptop.files.readOne(local, known)).toBeUndefined(); expect([...laptop.files.read(known)]).toEqual([])
    laptop.files.write(local, content); laptop.files.write(local, content)
    await new Promise(resolve => setImmediate(resolve)); expect(laptop.told).toBe(1)
  })
  it('a home folder copied to another computer: what both have from before is counted once, wherever it is looked at', () => {
    const laptop = computer('d1', { projectId: 'shop-1' }), copied = testLedgers('shop-1'), looking = computer('d9')
    for (const ledgers of [laptop.ledgers, copied]) { ledgers.run('job', { id: 'a', at: at('2026-11-05'), usd: 10 }); ledgers.turn('flow', { id: 'b', at: at('2026-12-05'), usd: 20 }) }
    const tower = computer('d2', { ledgers: copied })
    laptop.ledgers.run('job', { at: at('2026-12-08'), usd: 1 }); tower.ledgers.run('job', { at: at('2026-12-09'), usd: 2 })
    publish(laptop); publish(tower)
    expect(shown(laptop)).toEqual({ Tower: 2 }); expect(shown(tower)).toEqual({ Laptop: 1 })
    expect(Object.values(shown(looking)).reduce((a, b) => a + b)).toBe(33)
  })
  it('the same computer under the identity it had, where its machine cannot be known, is not another one', () => {
    const before = computer('d1', { machine: null }); before.ledgers.run('job', { at: at('2026-12-05'), usd: 5 }); publish(before)
    const after = computer('d2', { machine: null, ledgers: before.ledgers, former: ['d1'] }); after.ledgers.run('job', { at: at('2026-12-06'), usd: 1 }); publish(after)
    expect(cloud.size).toBe(2); expect(shown(after)).toEqual({}); expect(Object.values(shown(computer('d9'))).reduce((a, b) => a + b)).toBe(6)
  })
  it('what is not understood is not counted', () => {
    const tower = computer('d2').key, name = (month: string): string => `spend/${tower}/${month}`
    cloud.set(name('2026-09'), null); cloud.set(name('2026-10'), 'x'); cloud.set(name('2026-11'), { computer: 7, ledgers: { a: null, b: { rows: 'x' } } })
    cloud.set(name('2026-12'), { computer: 'd2', ledgers: { a: { last: 3, rows: [null, { day: 'x', usd: 5 }, { day: '2026-12-01', category: 'missions', provider: 'claude', model: 4, usd: 2, estimatedUsd: 'x', runs: -3 }] } } } as unknown as Json)
    expect(others(computer('d1'))).toEqual([expect.objectContaining({ name: 'Tower', rows: [expect.objectContaining({ day: '2026-12-01', model: null, usd: 2, estimatedUsd: 0, runs: 0 })] })])
  })
})

describe('between computers', () => {
  let scratch: string, disks: Disk[], computers: TestComputer[]
  beforeEach(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-spend-')); disks = []; computers = []; vi.stubEnv('SPECRAILS_REGISTRY_HOME', scratch) })
  afterEach(async () => { for (const { cloud: service } of computers) await service.stop(); for (const { db, desktopDb } of disks) { db.close(); desktopDb.close() } vi.restoreAllMocks(); fs.rmSync(scratch, { recursive: true, force: true }) })
  /** The shop of a computer on its disk, with its two ledgers. */
  function shopOf(self: TestComputer, name = self.name, machine = self.name): { on: Disk; ledgers: TestLedgers; spend: SpendFiles; told: () => number } {
    const on = disk(scratch, name); disks.push(on); if (!computers.includes(self)) computers.push(self)
    const ledgers = testLedgers(on.project.id, on.desktopDb); ledgers.db.close(); let told = 0
    const real: TestLedgers = { ...ledgers, db: on.db, run: (surface, run) => { on.db.prepare("INSERT INTO ai_invocations (id, project_id, provider, surface, model, status, started_at, total_cost_usd) VALUES (?, ?, 'claude', ?, 'opus', 'success', ?, ?)").run(run.id ?? `${name}-${run.at}`, on.project.id, surface, run.at, run.usd ?? 1); return '' } }
    const spend = createSpendFiles({ ledgers: () => real, others: () => [], computers: { here: () => self.cloud.computers.here(), isHere: id => self.cloud.computers.isHere(id), nameOf: id => self.cloud.computers.nameOf(id) }, key: () => spendingComputer({ account: 'ana', machine, device: self.cloud.computers.here() }), changed: () => { told++ } })
    on.sources = () => [spend]; on.restart(); on.ticket(1); putIn(self, 'shop', on)
    return { on, ledgers: real, spend, told: () => told }
  }
  const sees = (self: TestComputer, spend: SpendFiles): Record<string, number> => Object.fromEntries(spend.between(self.cloud.documentsOf('shop', 'spend'), '2026-01-01', '2027-12-31').map(({ name, here, rows }) => [here ? 'here before' : name, cost(rows)]))

  it('two Specrails of one machine send nothing while neither of them spends', async () => {
    const server = startFakeCloud(), installed = testComputer('Laptop', server), probe = testComputer('Probe', server), tower = testComputer('Tower', server)
    const a = shopOf(installed, undefined, 'M'), b = shopOf(probe, undefined, 'M'), c = shopOf(tower), settle = async (): Promise<void> => { for (let time = 0; time < 3; time++) for (const self of [installed, probe, tower]) await self.cloud.sync() }
    a.ledgers.run('job', { at: at('2026-12-05'), usd: 1 }); a.ledgers.run('job', { at: at('2026-11-05'), usd: 2 }); b.ledgers.run('job', { at: at('2026-12-05'), usd: 4 }); b.ledgers.run('job', { at: at('2026-11-05'), usd: 8 })
    await installed.signIn(); const cloudId = await installed.cloud.share('shop', await installed.cloud.createProfile('Personal'))
    for (const other of [probe, tower]) { await other.signIn(); await letIn(installed, other); await other.cloud.open(cloudId, { projectId: 'shop' }) }
    await settle(); server.requests.length = 0; await settle()
    expect(server.requests.filter(request => /\/profiles\/./.test(request))).toEqual([])
    expect(Object.values(sees(tower, c.spend))).toEqual([15])
  })
  it('each one gets to know what the other spent, corrections too, and after a while there is nothing left to say', async () => {
    const server = startFakeCloud(), laptop = testComputer('Laptop', server), tower = testComputer('Tower', server)
    const a = shopOf(laptop), b = shopOf(tower), settle = async (): Promise<void> => { for (let time = 0; time < 3; time++) for (const self of [tower, laptop]) await self.cloud.sync() }
    a.ledgers.run('job', { at: at('2026-11-05'), usd: 1 }); a.ledgers.turn('flow', { at: at('2026-12-05'), usd: 2 }); b.ledgers.run('job', { at: at('2026-12-05'), usd: 4 })
    await laptop.signIn(); const cloudId = await laptop.cloud.share('shop', await laptop.cloud.createProfile('Personal'))
    expect(sees(laptop, a.spend)).toEqual({})
    await tower.signIn(); await letIn(laptop, tower); await tower.cloud.open(cloudId, { projectId: 'shop' }); await settle()
    expect([sees(laptop, a.spend), sees(tower, b.spend)]).toEqual([{ Tower: 4 }, { Laptop: 3 }]); expect([a.told(), b.told()].every(count => count > 0)).toBe(true)

    b.ledgers.run('job', { at: at('2026-12-06'), usd: 8 }); a.on.db.prepare('UPDATE ai_invocations SET total_cost_usd = 1.5').run()
    await settle()
    expect([sees(laptop, a.spend), sees(tower, b.spend)]).toEqual([{ Tower: 12 }, { Laptop: 3.5 }])
    server.requests.length = 0; await settle()
    expect(server.requests.filter(request => /\/profiles\/./.test(request))).toEqual([])
    for (const { cloud: { view } } of [laptop, tower]) { expect(view().profiles[0]!.sync).toMatchObject({ state: 'synced', pending: 0 }); expect(view().conflicts).toEqual([]) }

    // Out of the cloud, or with nobody signed in, the others are nobody.
    await tower.cloud.signOut(false); expect(tower.cloud.documentsOf('shop', 'spend')).toEqual([]); expect(tower.cloud.isShared('shop')).toBe(false)
    await laptop.cloud.leave(cloudId); expect(sees(laptop, a.spend)).toEqual({}); expect(laptop.cloud.isShared('shop')).toBe(false)
  })
})
