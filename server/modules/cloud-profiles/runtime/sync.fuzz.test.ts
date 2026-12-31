/**
 * A random life of two or three computers: at each step one of them does one thing, sometimes with trouble (a request is
 * lost, the app is closed at any write, a write fails, somebody else does something meanwhile), and the server may go back to
 * a copy at any moment. What has to be true is looked at after every step. Then everybody settles, and all of them are equal.
 *
 * Every text that is written carries a mark of its own (`~12~`). At any moment each mark is in the documents of somebody, or
 * somebody who had it in front of them replaced it, or it was told in a conflict. And a Spec or a chain that was deleted is
 * not there again, also when the server went back once, unless somebody changed it who had not heard. A project that was
 * taken out never is.
 *
 * The server learns to change the keys at some moment. From then on computers are removed, keys change, and the server puts
 * in the place of a Spec something that does not open, or something made up by one that is out, with the keys that it had:
 * nobody ever takes it. Phones are let in: each one that is in at the end reads everything, and none is ever told how to seal for the recovery code.
 * The person also asks from one for things on another: only who was let to ask is obeyed, nothing is done twice, and in the end whoever asked knows
 * what whoever was asked wrote down.
 *
 * A failure prints the shortest sequence that still fails. To look for more: `FUZZ_SEEDS=300 FUZZ_FROM=1000 FUZZ_STEPS=60`
 * (a few hundred at a time: memory grows with them), and `FUZZ_WITHOUT=restore,leave` leaves out what is already known to fail.
 */
import { randomUUID } from 'crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { LIMITS, documentName, parseDocumentName, type Json, type JsonObject, type LocalName, type OrderRequest } from '../domain/contract'
import type { Buildable } from '../../specs/domain/spec-ownership'
import { SpecRecordError, acceptCriteria, amend, applyReaderPass, boardStatus, closeSpec, discardSpec, markDelivered, newIntent, proposeIntent, recordDecision, registerProof, restoreSpec, saveSpec, setRule, startBuilding, stopBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { sameContent } from '../domain/merge'
import { CloudUnreachable } from '../ports'
import { firstKeys, profileCipher } from '../domain/encryption'
import { ALL_FEATURES, FAKE_LIMITS, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { told } from '../__fixtures__/atlas'
import { phone, type TestPhone } from '../__fixtures__/phones'
import type { HeldProfile } from './identity-file'
import { keysOf, olderOf } from './profile-keys'
import { seenOf } from './order-asks'
import { createOrderLedger, type OrderLedger } from './order-ledger'
import { MoreComes } from './refusal'
import { writeSealed } from './sealed'
import { createCloudStore, type CloudStore, type Writes } from './store'
import { letIn, testComputer, type MemoryProject, type TestComputer } from '../__fixtures__/computers'
import { archiveAgentConversation, deleteAgentConversation, restoreAgentConversation, softDeleteAgentConversation, unarchiveAgentConversation } from '../../agents/runtime/agent-store'
import { missionDeletedForGood } from './mission-files'

// Spelling the letters is slow on purpose, and here nobody reads them. Ids come from the seed, so that a run can be repeated.
vi.mock('../domain/encryption', async original => ({ ...await original<object>(), enteringLetters: async () => 'AAAA-AAAA', lettersBetween: async () => 'BBBB-BBBB' }))
const ids = vi.hoisted(() => ({ next: () => Math.trunc(0) }))
vi.mock('crypto', async original => ({ ...await original<object>(), randomUUID: () => `${ids.next().toString(16).padStart(8, '0')}-0000-4000-8000-${ids.next().toString(16).padStart(12, '0')}` }))

const env = (name: string, otherwise: number): number => Number(process.env[name] ?? otherwise)
const SEEDS = env('FUZZ_SEEDS', 30), FROM = env('FUZZ_FROM', 1), STEPS = env('FUZZ_STEPS', 40), WITHOUT = (process.env.FUZZ_WITHOUT ?? '').split(',')

interface Random { int(below: number): number; chance(of: number): boolean; pick<T>(list: readonly T[]): T | undefined }
function random(seed: number): Random {
  let state = seed >>> 0
  const next = (): number => { state = state + 0x6D2B79F5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32 }
  const int = (below: number): number => Math.floor(next() * below)
  return { int, chance: of => next() < of, pick: list => list[int(list.length)] }
}
const marksIn = (value: unknown): string[] => JSON.stringify(value ?? null).match(/~\d+~/g) ?? []

/** `lost`: the request does not arrive; `unanswered`: its answer does not. `closed`: the app is, at the n-th request; `cut`, at the n-th write; `fails`: only that write. `meanwhile`: somebody does something before the n-th request arrives. */
type Trouble = { kind: 'lost' | 'unanswered' | 'closed' | 'cut' | 'fails'; at: number } | { kind: 'meanwhile'; at: number; step: Step }
export interface Step { who: number; does: string; seed: number; trouble?: Trouble }
interface Computer extends TestComputer { offline: boolean; dead: boolean; trouble: Trouble | null; /** Who it has been in the account. */ known: Set<string>; /** Projects whose files cannot be read now. */ broken: Set<string>; store: CloudStore; ledger: OrderLedger; /** How often its app was asked for each thing by another computer. */ did: Record<string, number> }
class Closed extends Error {}
const atWrite = (trouble: Trouble | null): boolean => trouble?.kind === 'cut' || trouble?.kind === 'fails'
/** Small, so that the limits are met. */
const RECORD_BYTES = 20_000, BIG = 'x'.repeat(RECORD_BYTES)
/** Said by nobody. */
const MADE_UP = '~made up~'
/** What an idle minute may ask for: who is in the account, where each profile is, and the mailbox. */
const LIGHT = ['GET /v1/me', 'GET /v1/devices', 'GET /v1/profiles', 'GET /v1/envelopes/missing', 'GET /v1/orders']

/** The computers, and the account of what was written. */
class World {
  server: FakeCloud = startFakeCloud({ limits: { pageRecords: 6 } })
  computers: Computer[] = []
  problems: string[] = []
  log: string[] = []
  replaced = new Set<string>()
  told = new Set<string>()
  swapped = new Set<string>()
  written = new Map<string, string>()
  copies: Array<FakeCloud['data']> = []
  /** By Spec or chain of the cloud, all that it has been there, with whose writes, and the ones that whoever deleted it knew. */
  was = new Map<string, Map<string, Writes>>()
  deleted = new Map<string, Writes>()
  timesBack = 0
  /** By computer and project, when each Spec and chain that its files have was created; and those of the ones that somebody deleted. */
  private inFiles = new Map<string, Set<string>>()
  thrownAway = new Set<string>()
  profile = ''
  ending = false
  wentBack = false
  /** Somebody was removed: what it had is nobody's until a person takes it. */
  letGo = false
  /** The keys that each one had when it was removed. */
  out: HeldProfile[] = []
  phones: TestPhone[] = []
  /** The Specs that the server changed by itself. */
  spoiled = new Set<string>()
  wasFull = false
  private clock = Date.parse('2026-12-01T10:00:00Z')
  constructor(private readonly count: number) { vi.setSystemTime(this.clock) }

  now(ms = 1): string { this.clock += ms; vi.setSystemTime(this.clock); return new Date(this.clock).toISOString() }
  mark(what: string): string { const mark = `~${this.written.size + 1}~`; this.written.set(mark, what); return mark }
  /** The person or an agent changes files: what is no longer there had been seen by whoever changed it. */
  act<T>(computer: Computer, work: () => T): T {
    const before = marksIn(contents(computer)), last = this.written.size
    // What the app refused was never written.
    try { return work() } catch (error) { for (const mark of [...this.written.keys()].slice(last)) this.replaced.add(mark); throw error } finally { const after = new Set(marksIn(contents(computer))); for (const mark of before) if (!after.has(mark)) this.replaced.add(mark) }
  }
  look(): void {
    for (const computer of this.computers) {
      const { cloud, name, store, identity } = computer, id = identity.read()?.device.id
      if (id) computer.known.add(id)
      for (const { about, path, kept, other } of cloud.view().conflicts) if (sameContent(kept, other) && !WITHOUT.includes('blind')) this.problems.push(`blind: ${name} is told that ${about.kind}/${about.key} ${path.join('/')} differs, with twice the same: ${JSON.stringify(kept)}`)
      for (const conflict of store.conflicts()) for (const mark of marksIn(conflict)) this.told.add(mark)
      // Of settings that had nothing in common, only which ones changed is told.
      for (const notice of cloud.view().recent) if (notice.code === 'settings') for (const part of notice.names) this.swapped.add(`${notice.kind} ${part}`)
    }
    for (const computer of this.computers) if (JSON.stringify(contents(computer)).includes(MADE_UP)) this.problems.push(`forged: ${computer.name} has what nobody said`)
    const present = new Set(this.computers.flatMap(computer => marksIn(contents(computer))))
    for (const [mark, what] of this.written) if (!present.has(mark) && !this.replaced.has(mark) && !this.told.has(mark) && ![...this.swapped].some(part => what.startsWith(`${part} by`))) { this.problems.push(`lost: ${mark} ${what} (after ${this.ending ? 'the end began' : `step ${this.log.length}`})`); this.replaced.add(mark) }
    this.atWork()
    this.turns()
    this.noteDeletions()
    this.emptied()
    this.orders()
  }
  /** What was cut in the middle is not done again. */
  private orders(): void {
    for (const { name, did, db } of this.computers) for (const [what, kinds] of Object.entries(ORDERED)) {
      const { taken } = db.prepare(`SELECT COUNT(*) AS taken FROM cloud_orders WHERE direction = 'in' AND taken = 1 AND kind IN (${kinds.map(() => '?').join(', ')})`).get(...kinds) as { taken: number }
      if ((did[what] ?? 0) > taken) this.problems.push(`again: ${name} did ${what} ${did[what]} times, and was asked ${taken}`)
    }
  }
  /** Whoever asked knows how it ended, and it is what whoever was asked wrote down. */
  private async ordersEnd(): Promise<void> {
    // One whose end could not be written is over when Specrails is opened again, and what nobody says anything of, after a day.
    for (const computer of this.computers) restart(computer)
    this.now(25 * 3_600_000)
    await this.settle(2)
    for (const { name, ledger } of this.computers) for (const { id, direction, kind, item, state, reply } of ledger.page(undefined, 10_000)) {
      const what = `${name} ${direction} ${kind} ${item}: ${state} ${reply?.code ?? ''}`
      if (['sending', 'waiting', 'running'].includes(state)) this.problems.push(`open: ${what}`)
      const there = direction === 'out' ? this.computers.map(other => other.ledger.find('in', id)).find(row => row) : undefined
      if (direction === 'out' && (state === 'done' || (state === 'refused' && there)) && (there?.state !== state || there.reply?.code !== reply?.code)) this.problems.push(`told: ${what}, and there it is ${there?.state} ${there?.reply?.code ?? ''}`)
      if (there?.taken && (state === 'cancelled' || state === 'expired') && !this.wentBack) this.problems.push(`told: ${what}, and it was done`)
    }
  }
  /** Nothing goes from the files of a computer because its project was taken out: only what somebody deleted by itself. */
  private emptied(): void {
    for (const { name, projects } of this.computers) for (const [id, { documents }] of projects) {
      const place = `${name} ${id}`, now = new Set([...documents].filter(([local]) => isItem(`/${local}`)).map(([, content]) => createdAt(content)))
      for (const at of this.inFiles.get(place) ?? []) if (!now.has(at) && !this.thrownAway.has(at)) this.problems.push(`emptied: ${name} has not in ${id} what was created at ${at}, and nobody deleted it`)
      this.inFiles.set(place, now)
    }
  }
  private noteDeletions(): void {
    for (const { store } of this.computers) for (const { name, content, rev, owed, writes } of store.documents(this.profile, 'project/')) {
      if (!isItem(name) || !rev || owed) continue
      if (content === null) { this.deleted.set(name, { ...this.deleted.get(name), ...writes }); continue }
      const was = this.was.get(name) ?? new Map<string, Writes>()
      this.was.set(name, was)
      if (!was.has(JSON.stringify(content))) was.set(JSON.stringify(content), writes)
    }
  }
  /** No project that was taken out is there. And what was deleted is not there again as whoever deleted it had it. After the server goes back twice it may be, and with somebody who has its turn it is as that one says. */
  private comesBack(): void {
    const out = new Set(this.computers.flatMap(({ store }) => store.metas(this.profile).flatMap(({ name, gone }) => gone ? parseDocumentName(name)!.cloudProjectId : [])))
    for (const { name: who, cloud } of this.computers) for (const { id, name } of cloud.view().projects) if (out.has(id)) this.problems.push(`back: ${who} has the project ${name} again`)
    if (this.timesBack > 1) return
    for (const { name: who, store } of this.computers) for (const { name, recordId, content } of store.documents(this.profile, 'project/')) {
      const deleted = this.deleted.get(name), was = content === null ? undefined : this.was.get(name)?.get(JSON.stringify(content))
      if (deleted && was && Object.entries(was).every(([computer, mark]) => (deleted[computer] ?? 0) >= mark) && !this.server.data.profiles.get(this.profile)?.claims.get(recordId)?.device) this.problems.push(`back: ${who} has ${name} again`)
    }
  }
  /** What an agent is working on is not put away from another computer; where it was lost, the agent stopped. */
  private atWork(): void {
    for (const { name, missions } of this.computers) for (const id of [...missions.working.keys()]) {
      const row = missions.row(id)
      if (!row || row.home_computer) missions.working.delete(id)
      else if (row.archived_at || row.deleted_at) { this.problems.push(`put away: ${name} is working in ${id.slice(0, 8)}, and it is not there`); missions.working.delete(id) }
    }
  }
  /** Whoever knows how the server is now, with nothing fresh that it still has to see come back, does not believe that it has what the server says is somebody else's. */
  private turns(): void {
    for (const { cloud, store, projects, known, name } of this.computers) for (const { id, projectId, profileId } of cloud.view().projects) {
      const there = this.server.data.profiles.get(profileId), here = store.profile(profileId)
      if (!projectId || !there || there.seq !== here?.seq || there.tag !== here.tag || store.hasFresh(profileId)) continue
      for (const item of itemsOf(projects.get(projectId)!)) {
        const record = store.recordOf(profileId, documentName(id, key(item))), holder = record?.applied ? there.claims.get(record.recordId)?.device : null
        if (holder && !known.has(holder) && cloud.ownership(projectId).builds(item)) this.problems.push(`believes: ${name} has ${key(item)}, and the server says that it is another's`)
      }
    }
  }

  async start(): Promise<void> {
    const [first, ...others] = this.computers = ['Mac', 'PC', 'Mini'].slice(0, this.count).map(name => this.computer(name))
    await first!.signIn()
    this.profile = await first!.cloud.createProfile('Personal')
    const project = first!.addProject('atlas')
    for (const id of [1, 2, 3, 4]) project.set(`spec/${id}`, newSpec(this, id, id === 4 ? 'intent' : 'saved'))
    project.set('chain/K1', newChain(this, 'K1', [2, 3]))
    for (const name of SETTINGS) project.set(name, {})
    for (let count = 2; count--;) { const mission = randomUUID(); first!.missions.open(mission, 'atlas'); first!.missions.say(mission, randomUUID(), this.mark('said before the cloud')) }
    const id = await first!.cloud.share('atlas', this.profile)
    for (const other of others) { await other.signIn(); await letIn(first!, other); await other.cloud.open(id, { destination: `/${other.name}/atlas` }) }
    await this.settle()
  }
  private computer(name: string): Computer {
    const world = this, server = this.server
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const trouble = self.trouble && !atWrite(self.trouble) && self.trouble.at-- === 0 ? self.trouble : null
      if (trouble) self.trouble = null
      if (self.dead || self.offline || trouble?.kind === 'lost') throw new TypeError('fetch failed')
      if (trouble?.kind === 'meanwhile') await world.step(trouble.step, true)
      const answer = await server.fetch(input, init)
      if (trouble?.kind === 'closed') self.dead = true
      if (trouble?.kind === 'unanswered' || self.dead) throw new TypeError('fetch failed')
      return answer
    }
    const self = Object.assign(testComputer(name, Object.assign(Object.create(server) as FakeCloud, { fetch })), { offline: false, dead: false, trouble: null, known: new Set<string>(), broken: new Set<string>(), did: {} }) as Computer
    /** Something is about to stay written, whatever happens next. */
    const writes = (): void => {
      const trouble = atWrite(self.trouble) && self.trouble!.at-- === 0 ? self.trouble : null
      if (trouble) self.trouble = null
      if (trouble?.kind === 'fails') throw new Error('the disk is full')
      self.dead ||= trouble?.kind === 'cut'
      if (self.dead) throw new Closed('the app was closed')
    }
    const before = <T extends object>(target: T, ...methods: Array<keyof T>): T => { for (const method of methods) { const real = (target[method] as (...input: unknown[]) => unknown).bind(target); target[method] = ((...input: unknown[]) => { writes(); return real(...input) }) as T[keyof T] } return target }
    const prepare = self.db.prepare.bind(self.db), prepared = new WeakSet<object>()
    self.db.prepare = ((sql: string) => { const statement = prepare(sql); if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql) && !prepared.has(statement)) prepared.add(before(statement, 'run')); return statement }) as typeof self.db.prepare
    const add = self.projects.set.bind(self.projects)
    self.projects.set = (id, project) => {
      // As the app: when two computers put a Spec in two chains at once, the first of them counts.
      project.chainOf = spec => chainsOf(project).find(chain => chain.specs.includes(spec))?.id ?? null
      const revision = project.revision.bind(project)
      project.revision = () => { if (self.broken.has(id)) throw new Error('its files cannot be read'); return revision() }
      return add(id, before(project, 'write', 'rename'))
    }
    before(self.identity, 'write')
    self.store = createCloudStore(self.db)
    self.ledger = createOrderLedger(self.db)
    self.host.answer = route => doneByTheApp(this, self, route)
    return self
  }

  async step({ who, does, seed, trouble }: Step, within = false): Promise<void> {
    const computer = this.computers[who % this.computers.length]!, note = this.log.push(`${computer.name}: ${does}`) - 1
    const say = (text: string): void => { this.log[note] += ` ${text}` }
    this.now(1000)
    if (trouble) { computer.trouble = structuredClone(trouble); say(`[${trouble.kind} at ${trouble.at}${trouble.kind === 'meanwhile' ? `: ${this.computers[trouble.step.who % this.computers.length]!.name} ${trouble.step.does}` : ''}]`) }
    try { await DOES[does]![1](this, computer, random(seed), say) } catch (error) {
      const code = (error as { code?: string }).code
      if (code) say(`-> ${code}`)
      else if (error instanceof CloudUnreachable || computer.dead) say('-> cut')
      else if (/the disk is full/.test(String(error))) say('-> failed')
      else this.problems.push(`error: ${does}: ${String(error)}`)
    }
    // What it was asked for is done with the same trouble. In the middle of another, whoever is at it goes on after this.
    if (!within) for (const { cloud } of this.computers) await cloud.orders.idle()
    if (trouble) computer.trouble = null
    if (computer.dead) { computer.dead = false; restart(computer); say('(restarted)') }
    this.look()
    if (!within) await this.oneBuilder()
  }
  /** Who is told that it lost its turn finds out more by itself: until it has. */
  async quiet(): Promise<void> { for (let still = 0, asked = 0; still < 4; still++) { await new Promise(resolve => setTimeout(resolve, 1)); if (asked !== this.server.requests.length) { asked = this.server.requests.length; still = 0 } } }
  /** Two may believe it until they hear, but only one of them is let to deliver. */
  async oneBuilder(): Promise<void> {
    const builders = new Map<string, Array<() => Promise<unknown>>>()
    for (const { cloud, projects, name, store } of this.computers) for (const { id, projectId, profileId } of cloud.view().projects) if (projectId) for (const item of itemsOf(projects.get(projectId)!)) {
      const own = cloud.ownership(projectId)
      // One with a name that the cloud uses for something else is only on its computer.
      if (store.recordOf(profileId, documentName(id, key(item)))?.applied === false) continue
      if (own.builds(item) && ('chain' in item || projects.get(projectId)!.checkouts.has(key(item)))) builders.set(`${id} ${key(item)}`, [...builders.get(`${id} ${key(item)}`) ?? [], () => own.confirm(item).then(() => name)])
    }
    for (const [item, all] of builders) {
      if (all.length < 2) continue
      const sure = (await Promise.allSettled(all.map(confirm => confirm()))).filter(answer => answer.status === 'fulfilled')
      if (sure.length > 1) this.problems.push(`two builders: ${item}`)
      await this.quiet()
    }
  }
  async settle(times = 4): Promise<void> { for (let time = 0; time < times; time++) for (const computer of this.computers) { this.now(1000); await computer.cloud.sync(); await computer.cloud.orders.idle(); this.look() } }

  private endBuilds(computer: Computer): void {
    for (const [projectId, project] of computer.projects) {
      const own = computer.cloud.ownership(projectId), free = (item: Buildable): boolean => own.elsewhere(item) === null
      for (const id of specsOf(project)) if (free({ spec: id }) && ['building', 'stopped', 'delivered'].includes(recordOf(project, id).state)) this.act(computer, () => editRecord(project, id, record => closeSpec(markDelivered(record, {}, this.now()), this.now())))
      for (const { id, state } of chainsOf(project)) if (free({ chain: id }) && state !== 'draft' && state !== 'done') editChain(this, project, id, { state: 'done' })
      project.checkouts.clear()
    }
  }
  /** What is under way has somebody: who builds it, or could be asked for it because this project is not open there now, and who watches what is delivered. */
  private abandoned(): void {
    for (const { name, projects, store, cloud } of this.computers) for (const { id: cloudId, projectId, profileId } of cloud.view().projects) for (const id of projectId ? specsOf(projects.get(projectId)!) : []) {
      const { state } = recordOf(projects.get(projectId!)!, id), record = store.recordOf(profileId, documentName(cloudId, `spec/${id}`))
      // One with a number that the cloud uses for something else is only on its computer.
      if ((state !== 'building' && state !== 'delivered') || record?.applied === false) continue
      const holder = this.server.data.profiles.get(profileId)?.claims.get(record?.recordId ?? '')?.device, computer = this.computers.find(({ known }) => holder && known.has(holder))
      if (this.letGo) continue
      if (state === 'delivered') { if (!computer) this.problems.push(`unwatched: ${name} sees spec/${id} delivered, and nobody has it`); continue }
      // A server that went back may give it to who had it before, or to nobody: there the person takes it, or goes on with it.
      if (this.wentBack) continue
      const there = computer?.cloud.view().projects.find(project => project.id === cloudId)?.projectId
      if (!computer || (there && !computer.projects.get(there)!.checkouts.has(`spec/${id}`))) this.problems.push(`nobody: ${name} sees spec/${id} building, and ${computer?.name ?? 'nobody'} has it`)
    }
  }
  /** Whoever was told that it may start has the turn, unless it was taken from it and it has not heard. */
  hasTurn(computer: Computer, projectId: string, item: Buildable): void {
    const project = computer.cloud.view().projects.find(one => one.projectId === projectId), record = project && computer.store.recordOf(project.profileId, documentName(project.id, key(item)))
    const there = record && this.server.data.profiles.get(project!.profileId)?.claims.get(record.recordId), here = record && computer.store.claim(project!.profileId, record.recordId)
    if (record?.applied && !this.wentBack && !there?.device && there?.epoch === here?.epoch) this.problems.push(`turnless: ${computer.name} may start ${key(item)}, and nobody has its turn`)
  }
  /** Letters are compared by all of them. Where nobody who has the keys is left, they are changed from the ones there are. */
  private async keysForAll(): Promise<void> {
    for (const computer of this.computers) for (const other of this.computers) if (computer !== other) await compare(computer, other)
    await this.settle(2)
    for (const computer of this.computers) for (const { id } of computer.cloud.view().profiles.filter(({ sync: { problem } }) => problem?.code === 'waiting_key')) { await computer.cloud.changeKeys(id); await this.settle(1) }
  }
  /** What the server changed by itself is said again by who has it, and what is waited for from who is not there any more is not. */
  private async putRight(): Promise<void> {
    for (const computer of this.computers) for (const { id, sync: { problem } } of computer.cloud.view().profiles) if (problem?.code === 'waiting_seal') await computer.cloud.goOnWithout(id)
    for (const computer of this.computers) for (const { id, sync: { unopened } } of computer.cloud.view().profiles) if (unopened?.known) await computer.cloud.writeOver(id)
    await this.settle(2)
    // Nothing is opened from a profile that waits.
    await this.openAll()
    await this.settle(1)
    for (const name of this.spoiled) for (const computer of this.computers) {
      const project = computer.cloud.view().projects.find(({ id }) => name.startsWith(documentName(id, ''))), spec = Number(name.split('/').at(-1)), files = project?.projectId ? computer.projects.get(project.projectId) : undefined
      const record = project && computer.store.recordOf(project.profileId, name)
      if (!files?.documents.has(`spec/${spec}`) || !record?.applied || this.server.data.profiles.get(project!.profileId)?.records.get(record.recordId)?.keyVersion === this.server.data.profiles.get(project!.profileId)?.keyVersion) continue
      this.act(computer, () => files.edit(spec, ({ card }) => { card.priority = this.mark(`priority of spec/${spec} by ${computer.name}`) }))
      await this.settle(1)
    }
  }
  /** Every phone that is in reads all there is, and nothing with which it could pass for the recovery code. */
  private async phonesRead(): Promise<void> {
    const inside = this.phones.filter(({ id }) => this.server.data.devices.get(id)?.state === 'approved')
    if (!inside.length) return
    for (const computer of this.computers) for (const { id } of inside) { const letters = computer.cloud.view().computers.find(one => one.id === id)?.compare; if (letters) await computer.cloud.compare(id, letters) }
    await this.settle(2)
    for (const { compared } of inside) for (const { identity } of this.computers) compared(identity.read()!.device.id, identity.read()!.publicKey)
    for (const { id, read } of inside) for (const profileId of this.server.data.profiles.keys()) {
      const all = await Promise.any(this.computers.flatMap(({ known }) => [...known]).map(giver => read(profileId, giver))).catch(() => null)
      if (!all) this.problems.push(`phone: ${id.slice(0, 8)} does not read the profile`)
      else if (all.some(({ name, content }) => name === 'trust/recovery' && !!(content as JsonObject | null)?.seal)) this.problems.push(`phone: ${id.slice(0, 8)} reads how to seal for the recovery code`)
    }
  }
  private async openAll(): Promise<void> { for (const computer of this.computers) for (const { id, name, projectId } of computer.cloud.view().projects) if (!projectId) await openProject(computer, id, name) }
  async finish(): Promise<void> {
    this.ending = true
    this.server.limits.profileRecords = FAKE_LIMITS.profileRecords
    for (const computer of this.computers) { computer.offline = false; computer.broken.clear() }
    // For a mission that had no room, nobody asks again until something changes or Specrails is opened again.
    if (this.wasFull) for (const computer of this.computers) computer.restart()
    for (const { missions } of this.computers) missions.working.clear()
    await this.settle(2)
    // Who comes in again may have somebody else out, which it had removed and a server that went back had again.
    for (let left = 6; left--;) {
      await this.keysForAll()
      if (this.computers.every(({ cloud }) => cloud.view().session === 'in')) break
      for (const computer of this.computers) await signBackIn(this, computer)
    }
    for (const computer of this.computers) for (const project of computer.projects.values()) for (const id of specsOf(project)) if ((project.documents.get(`spec/${id}`) as SpecDoc).card.notes) this.act(computer, () => project.edit(id, ({ card }) => { delete card.notes }))
    await this.settle(2)
    await this.openAll()
    // What had no room is tried again after a while; and what the server forgot that was sealed again, after a longer one.
    this.now(this.wentBack ? 3_601_000 : 61_000)
    await this.settle()
    await this.putRight()
    this.now(61_000)
    await this.settle()
    await this.phonesRead()
    this.abandoned()
    this.comesBack()
    // Nobody ends what is being built in a project that is not open on its computer any more: another one takes it.
    for (const { store, cloud, projects } of this.computers) for (const { id, projectId, profileId } of cloud.view().projects) for (const item of projectId ? itemsOf(projects.get(projectId)!) : []) {
      const holder = this.server.data.profiles.get(profileId)?.claims.get(store.recordOf(profileId, documentName(id, key(item)))?.recordId ?? '')?.device, owner = this.computers.find(({ known }) => holder && known.has(holder))
      if (owner && !owner.cloud.view().projects.some(project => project.id === id && project.projectId)) await cloud.takeOver(projectId!, item).catch(error => { if (!(error instanceof MoreComes)) throw error; return cloud.takeOver(projectId!, { chain: error.comes[0]!.chain!.id }) })
    }
    // What is being built only its computer may change: whatever others had changed waits for it to end, and one build for another.
    for (const computer of [...this.computers, ...this.computers]) { this.endBuilds(computer); await computer.cloud.sync() }
    await this.openAll()
    this.now(11 * 60_000)
    await this.settle()
    let asked: string[] = []
    const silent = async (): Promise<boolean> => {
      this.server.requests.length = 0
      const writes = (): number => this.computers.flatMap(({ projects }) => [...projects.values()].map(project => project.writes.length)).reduce((sum, count) => sum + count, 0), before = writes()
      this.now(60_000)
      for (const computer of this.computers) await computer.cloud.sync()
      asked = this.server.requests.map(request => request.replace(/[0-9a-f-]{36}.*?(?=\/|$)|[\w-]{40,}/g, '*'))
      return before === writes() && asked.length <= 6 * this.computers.length && asked.every(request => LIGHT.includes(request))
    }
    let calm = await silent()
    for (let more = 0; more < 6 && !calm; more++) calm = await silent()
    if (!calm) this.problems.push(`traffic: it never ends: ${[...new Set(asked)].join(', ')}`)

    const plain = (content: Json | undefined): Json | undefined => (content as JsonObject | undefined)?.card ? { ...content as JsonObject, uid: '' } : content
    const seen = this.computers.map(({ name, cloud, projects, preferences }) => {
      const { session, profiles: [profile], projects: listed, recent } = cloud.view(), unusable = recent.find(notice => notice.code === 'unusable')
      // Everything here is written by the app itself.
      if (unusable) this.problems.push(`unusable: ${name} ${JSON.stringify(unusable)}`)
      if (session !== 'in' || profile?.sync.pending || profile?.sync.problem) this.problems.push(`stuck: ${name} is ${session} ${JSON.stringify(profile?.sync)}`)
      return { name, preferences, listed: listed.map(({ id, name }) => `${id} ${name}`).sort(), of: (id: string) => projects.get(listed.find(project => project.id === id)?.projectId ?? '')?.documents, ids: listed.map(({ id }) => id), missions: (id: string): Map<LocalName, Json> => projects.get(listed.find(project => project.id === id)?.projectId ?? '')?.missions?.read(() => undefined) ?? new Map<LocalName, Json>() }
    })
    for (const [at, one] of seen.entries()) for (const other of seen.slice(at + 1)) {
      if (!sameContent(one.preferences, other.preferences)) this.problems.push(`differs: preferences ${JSON.stringify([one.preferences, other.preferences])}`)
      if (!sameContent(one.listed, other.listed)) this.problems.push(`differs: projects ${JSON.stringify([one.listed, other.listed])}`)
      for (const id of one.ids) {
        const [here, there] = [one.of(id), other.of(id)]
        const [talked, elsewhere] = [one, other].map(side => side.missions(id))
        for (const [local, content] of talked!) if (elsewhere!.has(local) && !sameContent(content, elsewhere!.get(local))) this.problems.push(`differs: ${local}: ${one.name} ${difference(content, elsewhere!.get(local))} ${other.name}`)
        if (here && there) for (const local of new Set([...here.keys(), ...there.keys()])) if (!sameContent(plain(here.get(local)), plain(there.get(local)))) this.problems.push(`differs: ${local}: ${one.name} ${difference(plain(here.get(local)), plain(there.get(local)))} ${other.name}`)
      }
    }
    for (const { name, projects } of this.computers) for (const [id, { documents }] of projects) {
      const placed = chainsOf(projects.get(id)!).flatMap(chain => chain.specs)
      if (new Set(placed).size < placed.length) this.problems.push(`twice: ${name} has in ${id} a Spec in two chains: ${placed}`)
      // One that was under way when it was given another number is two from then on: the one that was built and the one that was not.
      const made = [...documents].filter(([local, content]) => local.startsWith('spec/') || (content as JsonObject | null)?.specs?.toString()).map(([local, content]) => [local, JSON.stringify((content as { card?: JsonObject }).card ? [(content as SpecDoc).card.created_at, (content as SpecDoc).card.title, (content as SpecDoc).card.status] : [(content as JsonObject).createdAt, (content as JsonObject).name, (content as JsonObject).specs])] as const)
      for (const [local, at] of made) if (made.some(([other, when]) => other < local && when === at)) this.problems.push(`twice: ${name} has in ${id} the same thing again as ${local}`)
    }
    for (const { records } of this.server.data.profiles.values()) for (const { body } of records.values()) if (/"card"|"specs"|"name"/.test(Buffer.from(body, 'base64').toString('latin1'))) this.problems.push('clear: a record can be read')
    await this.ordersEnd()
  }
}
const createdAt = (content: Json): string => { const { card, createdAt } = content as { card?: { created_at: string }; createdAt?: string }; return card?.created_at ?? createdAt! }
const isItem = (name: string): boolean => /\/(spec|chain)\//.test(name)
const contents = ({ projects, db }: TestComputer): unknown[] => [...[...projects.values()].map(({ documents }) => [...documents]), db.prepare('SELECT content FROM agent_messages').all()]
function difference(a: unknown, b: unknown, path = ''): string {
  const objects = [a, b].every(side => typeof side === 'object' && side !== null)
  if (objects) for (const name of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) { const [x, y] = [a, b].map(side => (side as Record<string, unknown>)[name]); if (!sameContent(x as Json, y as Json)) return difference(x, y, `${path}/${name}`) }
  return `${path} ${JSON.stringify(a)?.slice(0, 80)} / ${JSON.stringify(b)?.slice(0, 80)}`
}

// ── The things there are ───────────────────────────────────────────────────────────────────

const SETTINGS = ['settings', 'rules', 'instructions']
interface SpecDoc { [key: string]: Json; card: JsonObject }
interface Chain { id: string; specs: number[]; state: string; name: string }
const recordOf = (project: MemoryProject, id: number): SpecRecord => (project.documents.get(`spec/${id}`) as unknown as { record: SpecRecord }).record
const trashed = (project: MemoryProject, id: number): boolean => !!(project.documents.get(`spec/${id}`) as JsonObject | undefined)?.trashedAt
const specsOf = (project: MemoryProject): number[] => [...project.documents.keys()].filter(name => name.startsWith('spec/')).map(name => Number(name.slice(5))).sort((a, b) => a - b)
const chainsOf = (project: MemoryProject): Chain[] => [...project.documents].filter(([name]) => name.startsWith('chain/')).map(([name, chain]) => ({ ...chain as unknown as Chain, id: name.slice(6) })).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
const itemsOf = (project: MemoryProject): Buildable[] => [...specsOf(project).map(spec => ({ spec })), ...chainsOf(project).map(({ id }) => ({ chain: id }))]
const key = (item: Buildable): LocalName => 'chain' in item ? `chain/${item.chain}` : `spec/${item.spec}`
/** The card says what its record says. */
function withRecord(document: SpecDoc, record: SpecRecord): SpecDoc {
  return { ...document, record: JSON.parse(JSON.stringify(record)) as Json, card: { ...document.card, title: record.title, description: `${record.problem} ${record.outcome}`, status: boardStatus(record.state), updated_at: record.updatedAt } }
}
const read = (record: SpecRecord, at: string): SpecRecord => applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at)
function newSpec(world: World, id: number, state: 'intent' | 'saved'): Json {
  const at = world.now(), text = (what: string): string => `${what} ${world.mark(`${what} of new spec/${id}`)}`
  let record = proposeIntent(newIntent(id, at), { title: text('Title'), problem: text('Problem'), outcome: text('Outcome'), criteria: [text('First'), text('Second')].map(line => ({ text: line })) }, 'agent', at)
  if (state === 'saved') record = saveSpec(read(record, at), at)
  return withRecord({ uid: '', card: { id, priority: null, labels: [], comments: [], created_at: at, updated_at: at } }, record)
}
function newChain(world: World, id: string, specs: number[]): Json { const at = world.now(); return { id, name: world.mark(`name of new chain/${id}`), specs, state: 'draft', createdAt: at, updatedAt: at } }

interface Talk { id: string; home: string | null; archived: string | null; deleted: string | null }
/** Its agents end with it. */
const restart = (computer: TestComputer): void => { computer.missions.working.clear(); computer.restart() }
/** As the app: nobody puts away one that is live, here or on another computer. */
const isLive = (computer: TestComputer, id: string): boolean => computer.missions.working.has(id) || computer.cloud.isMissionLive(id)
const missionsIn = ({ db }: TestComputer, projectId: string): Talk[] => db.prepare('SELECT id, home_computer AS home, archived_at AS archived, deleted_at AS deleted FROM agent_conversations WHERE pinned_project_id = ? ORDER BY id').all(projectId) as Talk[]
const mine = (computer: Computer, r: Random): [projectId: string, project: MemoryProject] | undefined => r.pick([...computer.projects])
/** Something of a project that no other computer is building. */
function free<T>(computer: Computer, projectId: string, list: T[], item: (one: T) => Buildable): T[] { const own = computer.cloud.ownership(projectId); return list.filter(one => own.elsewhere(item(one)) === null) }
const freeSpecs = (computer: Computer, [id, project]: [string, MemoryProject]): number[] => free(computer, id, specsOf(project), spec => ({ spec }))
const freeChains = (computer: Computer, [id, project]: [string, MemoryProject]): Chain[] => free(computer, id, chainsOf(project), chain => ({ chain: chain.id }))
const editRecord = (project: MemoryProject, id: number, change: (record: SpecRecord) => SpecRecord): void => project.set(`spec/${id}`, withRecord(project.documents.get(`spec/${id}`) as SpecDoc, change(recordOf(project, id))))
const editChain = (world: World, project: MemoryProject, id: string, change: Partial<Chain>): void => project.set(`chain/${id}`, { ...project.documents.get(`chain/${id}`) as JsonObject, ...change as JsonObject, updatedAt: world.now() })
const begun = (project: MemoryProject, id: number): boolean => ['building', 'stopped', 'delivered', 'closed'].includes(recordOf(project, id).state)

/** A project of the computer that is already another one of the cloud stays so: two computers shared it at once. */
async function openProject(computer: Computer, id: string, name: string): Promise<void> {
  const local = [name, `${computer.name}-${name}`].find(known => computer.projects.has(known))
  if (computer.cloud.view().projects.some(({ projectId }) => projectId !== null && projectId === local)) return
  await computer.cloud.open(id, local ? { projectId: local } : { destination: `/${computer.name}/${name}` }).catch(error => { if (!(error as { code?: string }).code) throw error })
}
const isLetIn = ({ cloud, identity }: Computer, { devices }: FakeCloud['data']): boolean => cloud.view().session === 'in' && devices.get(identity.read()!.device.id)?.state === 'approved'
async function signBackIn(world: World, computer: Computer): Promise<void> {
  if (computer.cloud.view().session === 'out') await computer.signIn()
  await computer.cloud.sync()
  // Any of the ones that it says that may let it in.
  const inside = world.computers.filter(one => one !== computer && !one.offline && one.cloud.view().session === 'in'), may = new Set(computer.cloud.view().approvers.map(({ id }) => id)), other = inside.find(one => may.has(one.identity.read()!.device.id)) ?? inside[0]
  if (computer.cloud.view().session !== 'waiting' || !other) return
  await other.cloud.sync()
  // It may be listed twice, when the answer to its first try was lost.
  const id = computer.identity.read()!.device.id, letters = other.cloud.view().computers.find(one => one.id === id)?.letters, approver = computer.cloud.view().approvers.find(({ id: known }) => known === other.identity.read()!.device.id)
  // Who had let it in was removed before it heard: it asks to come in again.
  if (!letters && approver) { await computer.cloud.signOut(); await computer.signIn(); return }
  if (!letters) return
  // It had removed the only one there is, which a server that went back has again: with a code of that one.
  if (!approver) { const code = await other.cloud.createRecovery(); await other.cloud.recoveryKept(code); await computer.cloud.useRecovery(code); return }
  await computer.cloud.confirmApprover(approver.id, letters); await other.cloud.approve(id, letters); await computer.cloud.sync()
}

/** The person reads on one what the other shows, and on the other what the one shows: with letters on only one of the screens there is nothing to compare. */
async function compare(computer: Computer, other: Computer): Promise<boolean> {
  await computer.cloud.sync(); await other.cloud.sync()
  const seen = (on: Computer, who: Computer) => on.cloud.view().computers.find(({ id }) => id === who.identity.read()?.device.id)?.compare
  const [here, there] = [seen(computer, other), seen(other, computer)]
  if (!here || here !== there) return false
  await computer.cloud.compare(other.identity.read()!.device.id, here)
  await other.cloud.compare(computer.identity.read()!.device.id, there)
  return true
}

// ── What one is asked from another ─────────────────────────────────────────────────────────

/** Each thing that the app does for another computer, and what is asked for it. */
const ORDERED: Record<string, string[]> = { 'build/start': ['spec.start'], 'build/stop-by-person': ['spec.stop', 'spec.discard'], 'record/discard': ['spec.discard'], launch: ['chain.launch'], hold: ['chain.hold'], abort: ['mission.stop'] }
const STOP = seenOf('stop')
/** Its own routes: a build begins with the turn, and what cannot be is refused in the words of the app. */
async function doneByTheApp(world: World, computer: Computer, route: string): Promise<{ status: number; body?: unknown }> {
  const { from } = computer.host.calls.at(-1)!, [, where, id, what] = /^\/(projects\/.+\/(?:tickets|spec-chains)|agent\/conversations)\/([^/]+)\/(.+)$/.exec(route)!, [, projectId = ''] = where!.split('/'), project = computer.projects.get(projectId)!
  computer.did[what!] = (computer.did[what!] ?? 0) + 1
  if (computer.ledger.acceptedSince(from) === null) world.problems.push(`obeyed: ${computer.name} did ${route} for who it does not take orders from`)
  const no = (error: string): { status: number; body: unknown } => ({ status: 409, body: { error } }), spec = Number(id), now = world.now()
  const change = (work: (record: SpecRecord) => SpecRecord): void => world.act(computer, () => editRecord(project, spec, work))
  try {
    switch (what) {
      case 'abort': return computer.missions.working.delete(id!) ? { status: 200 } : no('NOT_RUNNING')
      case 'record/discard': change(record => discardSpec(record, now)); break
      case 'build/stop-by-person':
        if (!project.checkouts.has(`spec/${id}`)) return no('not-building')
        change(record => stopBuilding(record, { rule: 'person', reason: 'from another one' }, now)); break
      case 'hold':
        if (chainsOf(project).find(chain => chain.id === id)?.state !== 'running') return no('not-running')
        world.act(computer, () => editChain(world, project, id!, { state: 'held' })); break
      default: {
        const item: Buildable = what === 'launch' ? { chain: id! } : { spec }, turn = await computer.cloud.ownership(projectId).claim(item)
        world.hasTurn(computer, projectId, item)
        const isReady = 'chain' in item ? ['draft', 'held'].includes(chainsOf(project).find(chain => chain.id === id)?.state ?? '') : project.documents.has(`spec/${id}`) && ['saved', 'stopped'].includes(recordOf(project, spec).state) && !trashed(project, spec)
        if (!isReady) { turn.abandon(); return no('not-ready') }
        if ('chain' in item) world.act(computer, () => editChain(world, project, id!, { state: 'running' }))
        else {
          project.checkouts.add(`spec/${id}`); change(record => startBuilding(record, 'alone', now))
          world.act(computer, () => project.edit(spec, document => { document.progress = { [computer.identity.read()!.device.id]: { workedMs: 0, spentUsd: null, turns: 0, asks: { build: STOP } } } }))
        }
      }
    }
    return { status: 200 }
  } catch (error) { const { code } = error as { code?: string }; if (!code) throw error; return no(code) }
}

// ── What they do ───────────────────────────────────────────────────────────────────────────

type Doing = (world: World, computer: Computer, r: Random, say: (text: string) => void) => unknown
/** How often, and what. The ones that need no answer from anybody can also happen in the middle of another. */
const DOES: Record<string, [often: number, work: Doing]> = {
  sync: [22, (_, computer) => computer.cloud.sync()],
  edit: [22, (world, computer, r, say) => {
    const at = mine(computer, r), id = at && r.pick(freeSpecs(computer, at))
    if (!id) return
    const [, project] = at, where = `spec/${id}`, now = world.now(), { state } = recordOf(project, id), criterion = r.pick(recordOf(project, id).criteria.filter(item => !item.retiredBy))
    const mark = (what: string): string => { say(`${where} ${what}`); return world.mark(`${what} of ${where} by ${computer.name}`) }
    const onCard = (change: (card: JsonObject) => void): void => project.edit(id, ({ card }) => change(card)), onRecord = (change: (record: SpecRecord) => SpecRecord): void => editRecord(project, id, change)
    world.act(computer, () => r.pick<() => void>([
      () => onCard(card => { card.priority = mark('priority') }),
      () => onCard(card => { card.assignee = mark('assignee') }),
      () => onCard(card => { const labels = card.labels as string[]; if (labels.length && r.chance(.4)) labels.splice(r.int(labels.length), 1); else labels.push(mark('label')) }),
      () => onCard(card => { const comments = card.comments as JsonObject[]; comments.push({ id: Math.max(0, ...comments.map(comment => comment.id as number)) + 1, text: mark('comment'), createdAt: now }) }),
      ...state === 'intent' ? [
        () => onRecord(record => proposeIntent(record, { [r.pick(['title', 'problem', 'outcome'])!]: mark('text') }, 'person', now)),
        () => onRecord(record => proposeIntent(record, { criteria: [...record.criteria, { text: mark('new criterion') }] }, 'agent', now)),
        () => onRecord(record => proposeIntent(record, { criteria: record.criteria.map(item => item === criterion ? { id: item.id, text: mark(`criterion ${item.id}`) } : item) }, 'person', now)),
        () => onRecord(record => proposeIntent(record, { criteria: record.criteria.filter(item => item !== criterion) }, 'person', now)),
        () => onRecord(record => proposeIntent(record, { openQuestions: [...record.openQuestions.map(item => r.chance(.5) ? { ...item, answer: mark('answer') } : item), { question: mark('question') }] }, 'agent', now)),
        () => onRecord(record => proposeIntent(record, { constraints: [...record.constraints.slice(r.int(2)), mark('constraint')] }, 'person', now)),
        () => onRecord(record => saveSpec(read(proposeIntent(record, { openQuestions: record.openQuestions.map(item => ({ ...item, answer: item.answer ?? mark('answer') })) }, 'person', now), now), now)),
      ] : [
        () => onRecord(record => amend(record, { change: 'changed', criterionId: criterion?.id, text: mark(`criterion ${criterion?.id}`), reason: mark('reason'), by: r.chance(.7) ? 'person' : 'agent' }, 'live', now).record),
        () => onRecord(record => amend(record, { change: 'added', text: mark('new criterion'), reason: 'because', by: 'person' }, 'live', now).record),
        () => onRecord(record => amend(record, { change: 'retired', criterionId: criterion?.id, reason: mark('reason'), by: 'person' }, 'live', now).record),
        () => onRecord(record => recordDecision(record, { text: mark('decision'), reason: 'because', by: 'person' }, now).record),
        () => onRecord(record => setRule(record, 'machine', { strict: true, allow: [mark('rule')] }, now)),
      ],
      () => onRecord(record => { say(`${where} discarded or back`); return record.state === 'discarded' ? restoreSpec(record, now) : begun(project, id) ? record : discardSpec(record, now) }),
    ])!())
  }],
  create: [6, (world, computer, r, say) => { const at = mine(computer, r); if (at) { const id = at[1].highest.spec + 1; say(`spec/${id}`); at[1].set(`spec/${id}`, newSpec(world, id, r.chance(.4) ? 'intent' : 'saved')) } }],
  // As the app: one more than any there ever was.
  chain: [4, (world, computer, r, say) => {
    const at = mine(computer, r)
    if (!at) return
    const [, project] = at, id = `K${project.highest.chain + 1}`, specs = freeSpecs(computer, at).filter(spec => !project.chainOf(spec) && !begun(project, spec) && !trashed(project, spec) && r.chance(.6))
    say(`chain/${id} ${specs}`)
    project.set(`chain/${id}`, newChain(world, id, specs))
  }],
  arrange: [6, (world, computer, r, say) => {
    const at = mine(computer, r), chain = at && r.pick(freeChains(computer, at).filter(one => one.state !== 'done'))
    if (!chain) return
    const [, project] = at, first = chain.specs.filter(id => project.documents.has(`spec/${id}`) && begun(project, id)), rest = chain.specs.filter(id => !first.includes(id)), more = freeSpecs(computer, at).filter(id => !project.chainOf(id) && !begun(project, id) && !trashed(project, id) && recordOf(project, id).state === 'saved')
    world.act(computer, () => r.pick([
      () => { rest.splice(r.int(rest.length + 1), 0, ...rest.splice(r.int(rest.length + 1), 1)); editChain(world, project, chain.id, { specs: [...first, ...rest] }) },
      () => { rest.splice(r.int(rest.length), 1); editChain(world, project, chain.id, { specs: [...first, ...rest] }) },
      () => { rest.splice(r.int(rest.length + 1), 0, ...more.slice(0, 1)); editChain(world, project, chain.id, { specs: [...first, ...rest] }) },
      () => editChain(world, project, chain.id, { name: world.mark(`name of chain/${chain.id} by ${computer.name}`) }),
    ])!())
    say(`chain/${chain.id} ${chainsOf(project).find(({ id }) => id === chain.id)!.specs}`)
  }],
  remove: [6, (world, computer, r, say) => {
    const at = mine(computer, r)
    if (!at) return
    const [, project] = at, forGood = (local: LocalName): void => { world.thrownAway.add(createdAt(project.documents.get(local)!)); project.set(local, null) }
    const ids = freeSpecs(computer, at).filter(id => !['building', 'delivered'].includes(recordOf(project, id).state)), chain = r.pick(freeChains(computer, at).filter(one => one.state === 'draft' || one.state === 'done'))
    if (chain && r.chance(.3)) { say(`chain/${chain.id}`); world.act(computer, () => forGood(`chain/${chain.id}`)); return }
    const id = r.pick(ids)
    if (!id) return
    if (!trashed(project, id) || r.chance(.3)) { say(`spec/${id} to or from the trash`); project.edit(id, document => { if (document.trashedAt) delete document.trashedAt; else document.trashedAt = world.now() }); return }
    say(`spec/${id} for good`)
    world.act(computer, () => { const place = project.chainOf(id); if (place) editChain(world, project, place, { specs: chainsOf(project).find(one => one.id === place)!.specs.filter(spec => spec !== id) }); forGood(`spec/${id}`) })
  }],
  // Two may have it at once until they hear, and both go on talking.
  talk: [12, (world, computer, r, say) => {
    const at = mine(computer, r)
    if (!at) return
    const [projectId] = at, when = world.now().slice(0, 19).replace('T', ' '), here = missionsIn(computer, projectId).filter(({ home, deleted }) => !deleted && (!home || computer.known.has(home)))
    const id = r.chance(.3) ? undefined : r.pick(here)?.id, mission = id ?? randomUUID()
    say(`${id ? '' : 'new '}${mission.slice(0, 8)}`)
    if (!id) computer.missions.open(mission, projectId, { title: null, created_at: when, updated_at: when })
    for (let one = 0; one <= r.int(3); one++) computer.missions.say(mission, randomUUID(), world.mark(`said in a mission by ${computer.name}`), { role: one ? 'assistant' : 'user', created_at: when })
    if (r.chance(.4)) computer.missions.set(mission, { title: `Title ${r.int(1000)}` })
    // The app writes, changes and takes back what is its own: nobody misses what it said before.
    const row = computer.db.prepare("SELECT id FROM agent_messages WHERE conversation_id = ? AND role = 'system'").get(mission) as { id: string } | undefined, note = `noted ${r.int(1000)}`
    if (!row) computer.missions.say(mission, randomUUID(), note, { role: 'system', created_at: when })
    else if (r.chance(.5)) computer.db.prepare('UPDATE agent_messages SET content = ? WHERE id = ?').run(note, row.id)
    else computer.db.prepare('DELETE FROM agent_messages WHERE id = ?').run(row.id)
  }],
  continueHere: [3, (_, computer, r, say) => { const at = mine(computer, r), mission = at && r.pick(missionsIn(computer, at[0]).filter(({ home }) => home)); if (mission) { say(mission.id.slice(0, 8)); computer.missions.set(mission.id, { home_computer: null, home_working_since: null }) } }],
  // The same, asked of the cloud, which may not hear of it.
  carryOn: [5, async (_, computer, r, say) => {
    const at = mine(computer, r), mission = at && r.pick(missionsIn(computer, at[0]).filter(({ home, deleted }) => home && !deleted))
    if (!mission) return
    say(mission.id.slice(0, 8))
    // Asked again when more comes than what they were told, they say yes, or leave it there.
    const goOn = (): Promise<void> => computer.cloud.continueMission(mission.id, told(computer, mission.id))
    await goOn().catch(error => { if (!(error instanceof MoreComes) || r.chance(.3)) throw error; say('more comes'); return goOn() })
    say('-> ok')
  }],
  archive: [6, (_, computer, r, say) => {
    const at = mine(computer, r), mission = at && r.pick(missionsIn(computer, at[0]).filter(({ deleted }) => !deleted))
    if (!mission || (!mission.archived && isLive(computer, mission.id))) return
    say(`${mission.id.slice(0, 8)} ${mission.archived ? 'back' : 'archived'}`)
    if (mission.archived) unarchiveAgentConversation(computer.db, mission.id); else archiveAgentConversation(computer.db, mission.id)
  }],
  // It begins to work in one that is here, or ends.
  agent: [8, (_, computer, r, say) => {
    const at = mine(computer, r), mission = at && r.pick(missionsIn(computer, at[0]).filter(({ home, archived, deleted }) => !home && !archived && !deleted)), { working } = computer.missions
    if (!mission) return
    say(`${working.has(mission.id) ? 'ends' : 'works'} in ${mission.id.slice(0, 8)}`)
    if (!working.delete(mission.id)) working.set(mission.id, new Date().toISOString())
  }],
  bin: [4, (world, computer, r, say) => {
    const at = mine(computer, r), mission = at && r.pick(missionsIn(computer, at[0]))
    if (!mission) return
    const { id, deleted } = mission
    if (isLive(computer, id)) return
    say(`${id.slice(0, 8)} ${deleted ? 'back, or for good' : 'deleted'}`)
    if (!deleted) { archiveAgentConversation(computer.db, id); softDeleteAgentConversation(computer.db, id) } else if (r.chance(.5)) restoreAgentConversation(computer.db, id)
    else world.act(computer, () => { missionDeletedForGood(computer.db, id); deleteAgentConversation(computer.db, id) })
  }],
  settings: [4, (world, computer, r, say) => {
    const at = mine(computer, r), name = r.pick([...SETTINGS, 'preferences'])!
    say(name)
    if (name === 'preferences') { computer.preferences = { ...computer.preferences, [r.pick(['theme', 'language'])!]: r.int(1000) }; return }
    const part = r.pick(['one', 'two'])!
    if (at) world.act(computer, () => at[1].set(name, { ...at[1].documents.get(name) as JsonObject ?? {}, [part]: { value: world.mark(`${name} ${part} by ${computer.name}`) } }))
  }],
  start: [9, async (world, computer, r, say) => {
    const at = mine(computer, r)
    if (!at) return
    const [projectId, project] = at, own = computer.cloud.ownership(projectId), chain = r.chance(.35) ? r.pick(chainsOf(project).filter(one => (one.state === 'draft' || one.state === 'held') && one.specs.length && one.specs.every(id => project.documents.has(`spec/${id}`) && recordOf(project, id).state !== 'intent'))) : undefined
    const spec = r.pick(specsOf(project).filter(id => ['saved', 'stopped'].includes(recordOf(project, id).state) && !trashed(project, id) && chainsOf(project).find(one => one.specs.includes(id))?.state !== 'running')), item: Buildable | undefined = chain ? { chain: chain.id } : spec ? { spec } : undefined
    if (!item) return
    say(key(item))
    const turn = await own.claim(item)
    say('-> ok')
    world.hasTurn(computer, projectId, item)
    const ready = 'chain' in item ? ['draft', 'held'].includes(chainsOf(project).find(({ id }) => id === item.chain)?.state ?? '') : project.documents.has(`spec/${item.spec}`) && ['saved', 'stopped'].includes(recordOf(project, item.spec).state) && !trashed(project, item.spec)
    if (!ready || r.chance(.15)) { say('(abandoned)'); turn.abandon(); return }
    if ('chain' in item) world.act(computer, () => editChain(world, project, item.chain, { state: 'running' }))
    else {
      project.checkouts.add(`spec/${item.spec}`); world.act(computer, () => editRecord(project, item.spec, record => startBuilding(record, 'alone', world.now())))
      const mission = r.pick(missionsIn(computer, projectId).filter(({ home, archived, deleted }) => !home && !archived && !deleted))
      if (mission && r.chance(.6)) { say(`in ${mission.id.slice(0, 8)}`); project.edit(item.spec, document => { document.mission = mission.id }) }
    }
  }],
  // What its agents and their supervisor do with everything that is this computer's.
  work: [14, async (world, computer, r, say) => {
    for (const [projectId, project] of computer.projects) {
      const own = computer.cloud.ownership(projectId)
      for (const { id, specs } of chainsOf(project)) {
        const chain = (): Chain | undefined => chainsOf(project).find(one => one.id === id), next = specs.filter(spec => project.documents.has(`spec/${spec}`)).find(spec => recordOf(project, spec).state !== 'closed' && recordOf(project, spec).state !== 'discarded')
        if (chain()?.state !== 'running' || !own.builds({ chain: id }) || (next && recordOf(project, next).state !== 'saved')) continue
        if (!next) { editChain(world, project, id, { state: 'done' }); continue }
        await own.claim({ spec: next })
        say(`next spec/${next}`)
        project.checkouts.add(`spec/${next}`); world.act(computer, () => editRecord(project, next, record => startBuilding(record, 'alone', world.now())))
      }
      for (const id of specsOf(project)) {
        const { state, criteria } = recordOf(project, id), now = world.now(), change = (what: string, work: (record: SpecRecord) => SpecRecord): void => { say(`spec/${id} ${what}`); world.act(computer, () => editRecord(project, id, work)) }
        const mark = (what: string): string => world.mark(`${what} of spec/${id} by the agent on ${computer.name}`)
        if (!project.checkouts.has(`spec/${id}`) || !own.builds({ spec: id })) continue
        if (state === 'building') {
          if (r.chance(.4)) change('decides', record => { const next = recordDecision(record, { text: mark('decision'), reason: 'because', by: 'agent' }, now).record, shown = r.pick(criteria.filter(item => !item.retiredBy)); return shown ? registerProof(next, { criterionId: shown.id, kind: 'evidence', artifact: mark('proof') }, now) : next })
          else if (r.chance(.3)) change('stops', record => stopBuilding(record, { rule: 'person', reason: mark('stop') }, now))
          else if (r.chance(.6)) { await own.confirm({ spec: id }).catch(async error => { await world.quiet(); throw error }); if (recordOf(project, id).state === 'building') change('delivers', record => markDelivered(record, { prUrl: `https://example.test/${mark('delivery')}` }, now)) }
        } else if (state === 'delivered' && r.chance(.6)) { change('closes', record => closeSpec(record, now)); project.checkouts.delete(`spec/${id}`) }
      }
    }
  }],
  takeOver: [5, async (world, computer, r, say) => {
    const at = mine(computer, r)
    if (!at) return
    const [projectId, project] = at, own = computer.cloud.ownership(projectId), item = r.pick(itemsOf(project).filter(one => own.elsewhere(one) !== null))
    if (!item) return
    say(key(item))
    // Told that its chain comes too, the person says yes to all of it.
    await computer.cloud.takeOver(projectId, item).catch(async error => { if (!(error instanceof MoreComes)) throw error; const { id } = error.comes[0]!.chain!; say(`with chain/${id}`); await computer.cloud.takeOver(projectId, { chain: id }) })
    say('-> ok')
  }],
  leave: [3, async (_, computer, r, say) => { const project = r.pick(computer.cloud.view().projects.filter(({ projectId }) => projectId)); if (project) { say(project.name); await computer.cloud.leave(project.id) } }],
  open: [6, async (_, computer, r, say) => { const project = r.pick(computer.cloud.view().projects.filter(({ projectId }) => !projectId)); if (project) { say(project.name); await openProject(computer, project.id, project.name) } }],
  // With nobody left to let the others in, only the recovery code helps.
  // Not one that is alone, also when a server that went back has another one that it had removed.
  signOut: [2, async (world, computer, r) => { if (world.computers.some(other => other !== computer && isLetIn(other, world.server.data) && !computer.identity.read()?.computers[other.identity.read()!.device.id]?.removed)) await computer.cloud.signOut(r.chance(.4)) }],
  signIn: [6, async (world, computer) => { if (computer.cloud.view().session !== 'in') await signBackIn(world, computer) }],
  second: [3, async (world, computer, _, say) => {
    if (['beta', `${computer.name}-beta`].some(id => computer.projects.has(id))) return
    const project = computer.addProject('beta')
    for (const id of [1, 2]) project.set(`spec/${id}`, newSpec(world, id, 'saved'))
    project.set('chain/K1', newChain(world, 'K1', [2, 1]))
    for (const name of SETTINGS) project.set(name, {})
    await computer.cloud.share('beta', world.profile)
    say('-> ok')
  }],
  shareAgain: [3, async (world, computer, r, say) => { const id = r.pick([...computer.projects.keys()].filter(id => !computer.cloud.view().projects.some(({ projectId }) => projectId === id))); if (id) { say(id); await computer.cloud.share(id, world.profile) } }],
  erase: [1, async (_, computer, r, say) => { const project = r.pick(computer.cloud.view().projects); if (project) { say(project.name); await computer.cloud.remove(project.id) } }],
  // More than what fits in a record, until somebody makes it shorter.
  swell: [2, (world, computer, r, say) => {
    const at = mine(computer, r), id = at && r.pick(freeSpecs(computer, at))
    if (id) { say(`spec/${id}`); world.act(computer, () => at[1].edit(id, ({ card }) => { if (card.notes) delete card.notes; else card.notes = `${world.mark(`notes of spec/${id} by ${computer.name}`)} ${BIG}` })) }
  }],
  // A profile without room for anything new.
  full: [1, world => { world.wasFull = true; world.server.limits.profileRecords = world.server.data.profiles.get(world.profile)!.records.size }],
  room: [2, world => { world.server.limits.profileRecords = FAKE_LIMITS.profileRecords }],
  unreadable: [2, (_, computer, r, say) => { const at = mine(computer, r); if (at) { say(at[0]); if (!computer.broken.delete(at[0])) computer.broken.add(at[0]) } }],
  resolve: [5, async (world, computer, r, say) => {
    const conflict = r.pick(computer.cloud.view().conflicts)
    if (!conflict) return
    // Whoever chooses has it in front, however lately it came.
    for (const mark of marksIn(computer.store.conflict(conflict.id))) world.told.add(mark)
    const keep = r.pick(['in-force', 'other'] as const)!
    say(`${conflict.about.kind}/${conflict.about.key} ${conflict.path.join('/')} ${keep}`)
    const before = marksIn(contents(computer))
    try { await computer.cloud.resolve(conflict.id, keep) } finally { const after = new Set(marksIn(contents(computer))); for (const mark of before) if (!after.has(mark)) world.replaced.add(mark) }
  }],
  restart: [3, (_, computer) => restart(computer)],
  offline: [4, (_, computer) => { computer.offline = true }],
  online: [6, (_, computer) => { computer.offline = false }],
  wait: [3, (world, _computer, r) => world.now(r.pick([2, 11, 90])! * 60_000)],
  copy: [3, world => { world.copies.push(structuredClone(world.server.data)) }],
  // The server that is published learns to change the keys (most lives begin with it, see `plan`).
  learns: [3, world => { world.server.features = [...ALL_FEATURES] }],
  dismiss: [4, async (world, computer, r, say) => {
    const other = r.pick(computer.cloud.view().computers.filter(({ here }) => !here)), who = other && world.computers.find(({ known }) => known.has(other.id))
    if (!other) return
    say(other.name)
    const held = other.id === who?.identity.read()?.device.id ? structuredClone(who.identity.read()!.profiles[world.profile]) : undefined
    world.letGo = true
    if (held) world.out.push(held)
    await computer.cloud.removeComputer(other.id)
    say('-> ok')
  }],
  keys: [4, async (world, computer, r, say) => { const waits = computer.cloud.view().profiles.some(({ sync: { problem } }) => problem?.code === 'waiting_key'); await computer.cloud.changeKeys(waits && r.chance(.5) ? world.profile : undefined); say('-> ok') }],
  compare: [5, async (world, computer, r, say) => { const other = r.pick(world.computers.filter(one => one !== computer && !one.offline)); if (other && await compare(computer, other)) say(`${other.name} -> ok`) }],
  phone: [3, async (world, computer, _, say) => {
    // One that waits already, let in with the letters that it shows.
    const waits = (): TestPhone | undefined => world.phones.find(({ id }) => world.server.data.devices.get(id)?.state === 'pending')
    if (!world.server.features?.includes('phones') || (!waits() && world.phones.length > 2)) return
    if (!waits()) world.phones.push(await phone(world.server))
    const { id, compared } = waits()!
    await computer.cloud.sync()
    const letters = computer.cloud.view().computers.find(one => one.id === id)?.letters, { device, publicKey } = computer.identity.read() ?? {}
    if (letters) { compared(device!.id, publicKey!); await computer.cloud.approve(id, letters); say('-> ok') }
  }],
  goOn: [2, async (world, computer, _, say) => { if (computer.cloud.view().profiles.some(({ sync: { problem } }) => problem?.code === 'waiting_seal')) { await computer.cloud.goOnWithout(world.profile); say('-> ok') } }],
  writeOver: [2, async (world, computer, _, say) => { if (computer.cloud.view().profiles.some(({ sync: { unopened } }) => unopened?.known)) { await computer.cloud.writeOver(world.profile); say('-> ok') } }],
  ask: [14, async (world, computer, r, say) => {
    // They have both at hand, most times.
    if (r.chance(.7)) await compare(computer, r.pick(world.computers.filter(one => one !== computer))!)
    const { computers, projects } = computer.cloud.view(), to = r.pick(computers.filter(({ here, phone, compared }) => !here && !phone && compared)), projectId = r.pick(projects.filter(one => one.projectId))?.projectId
    if (!to || !projectId) return
    const files = computer.projects.get(projectId)!, stops = (id: number): string | undefined => ((files.documents.get(`spec/${id}`) as JsonObject).progress as Record<string, { asks?: { build?: string } }> | undefined)?.[to.id]?.asks?.build
    const asks = [
      ...specsOf(files).flatMap(id => { const { state } = recordOf(files, id), item = `spec/${id}`; return [...(['saved', 'stopped'].includes(state) ? [{ kind: 'spec.start', item }, { kind: 'spec.start', item }, { kind: 'spec.discard', item }] : []), ...(stops(id) ? [{ kind: 'spec.stop', item, seen: stops(id) }, { kind: 'spec.discard', item }] : [])] }),
      ...chainsOf(files).filter(({ state }) => state !== 'done').map(({ id, state }) => ({ kind: state === 'running' ? 'chain.hold' : 'chain.launch', item: `chain/${id}` })),
      ...missionsIn(computer, projectId).filter(({ home, deleted }) => home && !deleted).map(({ id }) => ({ kind: 'mission.stop', item: `mission/${id}` })),
    ], asked = r.pick(asks), other = world.computers.find(({ known }) => known.has(to.id))!
    if (!asked) return
    // There the person let it, most times.
    if (r.chance(.8) && computers.find(({ here }) => here)) try { other.cloud.orders.accept(computer.identity.read()!.device.id, true) } catch (error) { if (!(error as { code?: string }).code) throw error }
    world.now()
    say(`${to.name} ${asked.kind} ${asked.item}`)
    const { id } = await computer.cloud.orders.send({ to: to.id, projectId, ...asked } as OrderRequest)
    say('-> ok')
    if (r.chance(.15)) { const { state } = await computer.cloud.orders.cancel(id); say(`-> ${state}`) }
    if (r.chance(.6)) await other.cloud.sync()
  }],
  forbid: [2, (_, computer, r, say) => { const from = r.pick(computer.cloud.view().orders.from); if (from) { say(computer.cloud.view().computers.find(({ id }) => id === from)?.name ?? ''); computer.cloud.orders.accept(from, false) } }],
  // Over a Spec that everybody has as it is there: what a server hides, nobody can know.
  spoil: [5, async (world, computer, r, say) => {
    for (const other of world.computers) await other.cloud.sync()
    const there = world.server.data.profiles.get(world.profile), at = mine(computer, r), project = at && computer.cloud.view().projects.find(({ projectId }) => projectId === at[0]), id = at && r.pick(specsOf(at[1]))
    if (!there || !project || !id) return
    const name = documentName(project.id, `spec/${id}`), record = there.records.get(computer.store.recordOf(world.profile, name)?.recordId ?? '')
    if (!record || world.computers.some(({ store, cloud }) => { if (cloud.view().session !== 'in') return false; const known = store.recordOf(world.profile, name); return !known?.applied || known.rev !== record.rev })) return
    const old = r.pick(world.out.filter(held => (held.now?.version ?? 1) < there.keyVersion)), made = structuredClone(at[1].documents.get(`spec/${id}`)) as SpecDoc
    if (!old && r.chance(.5)) return
    made.card.priority = MADE_UP
    const cipher = old && await profileCipher(world.profile, old.now ? await keysOf(world.profile, old) : await firstKeys(world.profile, Buffer.from(old.key, 'base64')), olderOf(old))
    const body = cipher ? Buffer.from(await cipher.seal(record.id, record.rev + 1, Buffer.from(writeSealed({ name, content: made, writes: {} })))) : Buffer.alloc(300, r.int(256))
    there.history.set(++there.seq, there.tag = ids.next().toString(16).padStart(16, '0'))
    there.records.set(record.id, { ...record, rev: record.rev + 1, seq: there.seq, keyVersion: cipher?.version ?? there.keyVersion, body: body.toString('base64'), bytes: body.length, changedAt: Date.now() })
    world.spoiled.add(name)
    say(`${name} ${cipher ? `with the keys of before (${cipher.version})` : 'with what does not open'}`)
  }],
  // Of one where somebody is still let in.
  restore: [3, (world, _computer, r, say) => {
    const copy = r.pick(world.copies.filter(copy => world.computers.some(computer => isLetIn(computer, world.server.data) && isLetIn(computer, copy))))
    if (copy) { say('-> ok'); world.wentBack = true; world.timesBack++; Object.assign(world.server.data, structuredClone(copy)) }
  }],
}
const ALONE = ['talk', 'continueHere', 'archive', 'agent', 'bin', 'edit', 'create', 'chain', 'arrange', 'remove', 'settings'], SLOW = ['sync', 'ask', 'ask', 'start', 'takeOver', 'carryOn', 'leave', 'open', 'signIn', 'signOut', 'second', 'work', 'shareAgain', 'erase', 'resolve', 'dismiss', 'dismiss', 'keys', 'compare', 'phone']

// ── A run ──────────────────────────────────────────────────────────────────────────────────

const often = Object.entries(DOES).filter(([name]) => !WITHOUT.includes(name)).flatMap(([name, [times]]) => Array<string>(times).fill(name))
function plan(seed: number): { computers: number; steps: Step[] } {
  const r = random(seed), computers = 2 + r.int(2), any = (): number => r.int(2 ** 31)
  const steps = Array.from({ length: STEPS }, () => {
    const step: Step = { who: r.int(computers), does: r.pick(often)!, seed: any() }, kind = r.pick(['lost', 'unanswered', 'closed', 'cut', 'cut', 'fails', 'meanwhile', 'meanwhile'] as const)!
    if (!SLOW.includes(step.does) || !r.chance(.35) || WITHOUT.includes(kind)) return step
    const who = r.int(computers)
    return { ...step, trouble: kind === 'meanwhile' ? { kind, at: r.int(10), step: { who, does: r.pick(who === step.who ? ALONE : [...ALONE, 'sync', 'sync', 'start', 'work', 'takeOver', 'restore'])!, seed: any() } } : { kind, at: r.int(kind === 'cut' || kind === 'fails' ? 24 : 12) } }
  })
  if (r.chance(.7) && !WITHOUT.includes('learns')) steps.unshift({ who: 0, does: 'learns', seed: 0 })
  return { computers, steps }
}
export async function play(computers: number, steps: readonly Step[]): Promise<{ problems: string[]; log: string[] }> {
  const source = random(7)
  ids.next = () => source.int(2 ** 32)
  // What the app writes in its log is a failure, unless it is what was done to it. On a copy from before a computer signed in, it is nobody.
  const expected = (line: string): boolean => /the app was closed|the disk is full/.test(line) || (world.wentBack && line.endsWith('signed_out'))
  const world = new World(computers), said = vi.spyOn(console, 'error').mockImplementation((...text: unknown[]) => { const line = text.join(' '); if (!expected(line)) world.problems.push(`error: ${line}`) })
  try { await world.start(); for (const step of steps) await world.step(step); await world.finish() }
  catch (error) { world.problems.push(`error: ${error instanceof SpecRecordError ? 'the simulation: ' : ''}${error instanceof Error ? error.stack : String(error)}`) } finally { said.mockRestore() }
  return { problems: world.problems, log: world.log }
}
const kindOf = (problems: readonly string[]): string => problems.map(problem => problem.split(':')[0]).sort()[0] ?? ''
/** The fewest steps that still fail in the same way. */
export async function shorten(computers: number, steps: Step[], kind: string): Promise<Step[]> {
  const fails = async (some: Step[]): Promise<boolean> => (await play(computers, some)).problems.some(problem => problem.startsWith(`${kind}:`))
  for (let size = Math.ceil(steps.length / 2); size >= 1; size = size > 1 ? Math.ceil(size / 2) : 0) for (let at = 0; at < steps.length;) { const some = [...steps.slice(0, at), ...steps.slice(at + size)]; if (await fails(some)) steps = some; else at += size }
  for (const [at, step] of steps.entries()) if (step.trouble) { const calm = steps.map((one, index) => index === at ? { ...one, trouble: undefined } : one); if (await fails(calm)) steps = calm }
  return steps
}

beforeAll(() => { Object.assign(LIMITS, { recordBytes: RECORD_BYTES, batchRecords: 5 }); vi.useFakeTimers({ toFake: ['Date'] }); vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks() })

/** Lives that once ended badly, in the fewest steps. */
it.each<[string, number, Array<[number, string, number]>]>([
  ['two that put right the same thing at once lose nothing of what only one of them knew', 3, [[1, 'edit', 1098954685], [1, 'sync', 1541193190], [1, 'dismiss', 815374472], [2, 'spoil', 1763134815]]],
  ['one that was removed and is there again is not offered to be compared', 3, [[0, 'learns', 0], [1, 'spoil', 2110179338], [2, 'copy', 1373131823], [2, 'dismiss', 479998225], [0, 'restore', 2098431936], [1, 'dismiss', 1267183411]]],
  ['what goes with a project that is taken out is not deleted on who had not heard, when the server goes back', 3, [[2, 'copy', 659571964], [0, 'second', 1713634582], [0, 'swell', 936287763], [1, 'sync', 1], [1, 'erase', 518848242], [0, 'restore', 25021895]]],
  ['what somebody seals again after the person went on without it is taken', 2, [[0, 'learns', 0], [0, 'spoil', 2017192365], [1, 'edit', 936426127], [1, 'keys', 610092569], [0, 'keys', 1199508555], [0, 'goOn', 1518207528]]],
  ['one that only the server had said was removed, and is there again, has the keys once its letters are compared', 3, [[0, 'learns', 0], [1, 'compare', 251806379], [2, 'copy', 444688731], [1, 'dismiss', 1403444118], [2, 'sync', 770938129], [2, 'edit', 1476572682], [2, 'restore', 2102397433], [2, 'dismiss', 1381354611]]],
  ['one that signs in again to the first keys, after others, asks for nothing more', 3, [[0, 'learns', 0], [0, 'spoil', 95337210], [0, 'copy', 190052091], [0, 'keys', 790242162], [0, 'signOut', 1645529081], [0, 'restore', 524141382]]],
  ['nor does one that was removed, came in as another one and left a project', 3, [[0, 'learns', 0], [1, 'dismiss', 7], [2, 'copy', 7], [0, 'sync', 7], [0, 'signIn', 7], [1, 'sync', 7], [0, 'keys', 7], [0, 'leave', 7], [0, 'restore', 7]]],
])('%s', async (_what, computers, steps) => {
  const { log, problems } = await play(computers, steps.map(([who, does, seed]) => ({ who, does, seed })))
  expect(problems, log.join('\n')).toEqual([])
  // It is still the life that it was.
  expect(log.filter(line => /spoil|-> ok/.test(line)).length).toBeGreaterThan(1)
})

it(`agrees after anything that may happen, and nothing is lost in silence (${SEEDS} lives)`, async () => {
  const failed: string[] = []
  // The steps a failure printed, once more.
  if (process.env.FUZZ_PLAY) { const { log, problems } = await play(env('FUZZ_COMPUTERS', 3), JSON.parse(process.env.FUZZ_PLAY) as Step[]); expect([...log, ...problems].join('\n')).toBe(''); return }
  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    const { computers, steps } = plan(seed), { problems } = await play(computers, steps)
    if (!problems.length) continue
    const short = await shorten(computers, steps, kindOf(problems)), again = await play(computers, short)
    failed.push(`seed ${seed}, ${computers} computers\n${again.log.map(line => `  ${line}`).join('\n')}\n${again.problems.slice(0, 6).map(line => `  ! ${line}`).join('\n')}\n  ${JSON.stringify(short)}`)
    if (failed.length >= env('FUZZ_STOP', 1)) break
  }
  expect(failed.join('\n\n')).toBe('')
}, 3_600_000)

/** Lives that failed once, as short as they were. One computer builds a Spec; another leaves the project, and shares its own copy of it again. */
it.each<[number, number, Array<[who: number, does: string, seed: number]>]>([
  [5173, 3, [[0, 'start', 897087770], [0, 'sync', 1801463515], [1, 'leave', 1700736918], [1, 'shareAgain', 36885615]]],
  [5213, 3, [[2, 'start', 1161205200], [2, 'signOut', 1191331060], [1, 'leave', 122285382], [1, 'shareAgain', 1797866545]]],
  [5266, 3, [[0, 'start', 139839201], [0, 'start', 1383187502], [2, 'leave', 1701834040], [2, 'shareAgain', 57997626]]],
  [110, 2, [[0, 'start', 1982408855], [0, 'signOut', 343240116], [1, 'leave', 1563173704], [1, 'shareAgain', 606775617]]],
])('nobody has a Spec as being built that nobody builds (seed %i, %i computers)', async (_seed, computers, steps) => {
  const { problems, log } = await play(computers, steps.map(([who, does, seed]) => ({ who, does, seed })))
  expect(problems, log.join('\n')).toEqual([])
})
