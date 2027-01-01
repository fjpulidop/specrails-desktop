/**
 * Whole computers for tests: the service, its session and its database, with the projects of each kept in memory.
 * They talk to one fake cloud. `restart()` is the same computer after closing Specrails: only what is written is left.
 */
import { afterEach } from 'vitest'
import { initDesktopDb, addProject } from '../../../desktop-db'
import type { ComputerSays, PhoneSays } from '../domain/live-link'
import type { MissionWatcher } from '../runtime/orders'
import type { DbInstance } from '../../../db'
import { bindMissionHomes, missionHome, missionsElsewhere, setMissionHome, settleMissionHome, type MissionHome } from '../../agents/runtime/mission-home'
import type { Buildable } from '../../specs/domain/spec-ownership'
import { SpecRecordError } from '../../specs/domain/spec-record'
import { commandHashes } from '../../accepted-commands/domain/command-hash'
import type { CloudView, Json, JsonObject, LocalName, ProjectMeta } from '../domain/contract'
import type { CriterionChange } from '../domain/merge'
import type { DocumentSource, MissionAway, ProjectComputers, ProjectFiles, PushMessage, SendPush, WriteOrigin } from '../ports'
import { createCloudApi } from '../runtime/cloud-api'
import { createMemoryIdentity, type IdentityStore } from '../runtime/identity-file'
import type { Equipment } from '../runtime/missing'
import type { OrderHost } from '../runtime/orders'
import type { RepositoryFolder } from '../runtime/open-profile'
import { createCloudProfiles, type CloudProfiles, type CloudProfilesDeps, type RepositoryPairs } from '../runtime/service'
import { createRests } from '../runtime/rests'
import { createCloudSession, type CloudSession } from '../runtime/session'
import type { WhichPicture } from '../domain/pictures'
import type { ScheduleAsk, ScheduleSaid, ScheduledThere } from '../domain/schedule-there'
import type { PictureCache, PictureFile } from '../runtime/pictures-ports'
import type { FakeCloud } from './fake-cloud'
import { ProjectMissions, missionsOf, type Missions } from './missions'

const CALLBACK = 'http://127.0.0.1:4200/api/cloud/callback'
const copy = <T>(value: T): T => structuredClone(value)
const STARTED = ['building', 'stopped', 'delivered'], OVER = ['closed', 'discarded']
/** None goes on after its test: the timer that it sets by itself would be one of the next test, which moves its own and waits for them. */
const open = new Set<CloudProfiles>()
afterEach(async () => { const left = [...open]; open.clear(); await Promise.all(left.map(cloud => cloud.stop())) })

/** A project in memory. `documents` is what its files say, already without what never travels. */
export class MemoryProject implements ProjectFiles {
  documents = new Map<LocalName, Json>()
  /** Specs and chains this computer has a checkout for. */
  checkouts = new Set<LocalName>()
  boardRevision = 1
  highest = { spec: 0, chain: 0 }
  writes: LocalName[] = []
  /** Variables that its checks need and have no value here. */
  withoutValue: string[] = []
  /** Stops the app at the n-th write from now: before it is done. */
  crashAtWrite: number | null = null
  /** What it may run here, by hash, and who wrote each thing that was written. */
  accepted: string[] = []
  writers: Array<[LocalName, string | undefined]> = []
  /** The other repositories that it was given here. */
  private others: ProjectMeta['repositories'] = []
  /** Its missions, which are in the database of its computer. */
  missions: DocumentSource | undefined
  /** The same ones, in the words of the tests of who has each. */
  said!: ProjectMissions
  constructor(readonly name: string, readonly remote: string | null) {}

  set(local: LocalName, content: Json): void {
    this.boardRevision++
    this.note(local)
    if (content === null) this.documents.delete(local); else this.documents.set(local, copy(content))
  }
  addRepository(name: string): void { this.boardRevision++; this.others.push({ id: name, name, remote: null, primary: false }) }
  /** Changes part of a Spec, as the person or an agent would. */
  edit(number: number, change: (document: { uid: string; card: JsonObject; record: JsonObject; [key: string]: Json }) => void): void {
    const document = copy(this.documents.get(`spec/${number}`)) as Parameters<typeof change>[0]
    change(document)
    this.set(`spec/${number}`, document)
  }
  spec(number: number): { uid: string; card: JsonObject; record: JsonObject } { return this.documents.get(`spec/${number}`) as ReturnType<MemoryProject['spec']> }
  private note(local: LocalName): void { const [kind, key] = local.split('/'); if (kind === 'spec' || kind === 'chain') this.highest[kind] = Math.max(this.highest[kind], Number(key!.replace('K', ''))) }

  read(known: (local: LocalName) => Json | undefined, versions?: ReadonlyMap<LocalName, string>): Map<LocalName, Json> {
    return new Map([['meta', this.meta(known)], ...[...this.documents.keys()].map(local => [local, this.readOne(local, known)!] as const), ...this.missions?.read(known, versions) ?? []])
  }
  private meta(known: (local: LocalName) => Json | undefined): Json {
    const meta = known('meta') ?? { name: this.name, repositories: [{ id: 'main', name: this.name, remote: this.remote, primary: true }] } satisfies ProjectMeta
    const { repositories = [] } = meta as Partial<ProjectMeta>, added = this.others.filter(({ id }) => !repositories.some(there => there.id === id))
    return added.length ? { ...meta as JsonObject, repositories: [...repositories, ...added] } as unknown as Json : meta
  }
  readOne(local: LocalName, known: (local: LocalName) => Json | undefined): Json | undefined {
    if (local === 'meta') return this.meta(known)
    if (local.startsWith('mission/')) return this.missions?.readOne(local, known)
    const content = this.documents.get(local)
    return content === undefined ? undefined : local.startsWith('spec/') ? { ...copy(content) as JsonObject, uid: ((known(local) ?? {}) as { uid?: string }).uid ?? '' } : copy(content)
  }
  acceptCommands(contents: ReadonlyMap<LocalName, Json>): void { this.accepted.push(...commandHashes({ settings: contents.get('settings'), specs: [...contents].flatMap(([name, content]) => name.startsWith('spec/') ? [content] : []) })) }
  write(local: LocalName, content: Json, _origin?: WriteOrigin, from?: string): void {
    if (this.crashAtWrite !== null && --this.crashAtWrite < 0) throw new Error('the app was closed')
    this.writes.push(local)
    this.writers.push([local, from])
    if (local.startsWith('mission/')) this.missions?.write(local, content); else if (local !== 'meta') this.set(local, content)
  }
  canRename(from: LocalName): boolean {
    const content = this.documents.get(from) as { specs?: number[]; state?: string } | undefined
    const idle = (local: LocalName): boolean => { const state = this.stateOf(Number(local.slice(5))); return OVER.includes(state) || (!STARTED.includes(state) && !this.checkouts.has(local)) }
    return !!content && (from.startsWith('spec/') ? idle(from) : ['draft', 'done'].includes(content.state!) && content.specs!.every(id => idle(`spec/${id}`)))
  }
  rename(from: LocalName, to: LocalName): boolean {
    if (!this.canRename(from)) return false
    const content = copy(this.documents.get(from)) as JsonObject, [before, after] = [from, to].map(name => Number(name.split('/')[1])), { card, record } = content as { card?: JsonObject; record?: JsonObject }
    if (from.startsWith('chain/')) content.id = to.slice(6)
    for (const part of [card, record]) if (part?.id !== undefined) part.id = after!
    this.set(from, null)
    this.set(to, content)
    if (this.checkouts.delete(from)) this.checkouts.add(to)
    if (from.startsWith('spec/')) for (const [name, chain] of this.documents) if (name.startsWith('chain/')) (chain as { specs: number[] }).specs = (chain as { specs: number[] }).specs.map(id => id === before ? after! : id)
    return true
  }
  names(): LocalName[] { return [...new Set([...this.documents.keys(), `spec/${this.highest.spec}`, `chain/K${this.highest.chain}`])].filter(name => !name.endsWith('/0') && !name.endsWith('/K0')) }
  revision(): number { return this.boardRevision }
  fingerprint(): string { return `${this.boardRevision} ${this.missions?.fingerprint() ?? ''}` }
  private chains(): Array<{ id: string; specs: number[]; state: string }> { return [...this.documents].filter(([name]) => name.startsWith('chain/')).map(([name, chain]) => ({ ...(chain as unknown as { specs: number[]; state: string }), id: name.slice(6) })) }
  chainOf(spec: number): string | null { return this.chains().find(chain => chain.specs.includes(spec))?.id ?? null }
  private stateOf(spec: number): string { return String((this.documents.get(`spec/${spec}`) as { record?: { state?: string } } | undefined)?.record?.state) }
  underWay(): Array<{ item: Buildable; here: boolean }> {
    const started = (spec: number): boolean => STARTED.includes(this.stateOf(spec)), here = (spec: number): boolean => this.checkouts.has(`spec/${spec}`)
    const moving = this.chains().filter(chain => chain.state === 'running' || chain.state === 'held'), next = moving.flatMap(chain => chain.specs)
    const specs = [...this.documents.keys()].filter(name => name.startsWith('spec/')).map(name => Number(name.slice(5))).filter(spec => started(spec) || (next.includes(spec) && !OVER.includes(this.stateOf(spec))))
    return [...this.chains().filter(chain => moving.some(({ id }) => id === chain.id) || chain.specs.some(started)).map(chain => ({ item: { chain: chain.id }, here: chain.specs.some(here) })), ...specs.map(spec => ({ item: { spec }, here: here(spec) }))]
  }
  earlierWork(item: Buildable): { number: number; prUrl?: string } | null {
    const chain = this.chains().find(candidate => 'chain' in item ? candidate.id === item.chain : candidate.specs.includes(item.spec))
    for (const spec of chain?.specs ?? []) {
      if ('spec' in item ? spec === item.spec : ![...OVER, 'delivered'].includes(this.stateOf(spec))) return null
      if (STARTED.includes(this.stateOf(spec)) && !this.checkouts.has(`spec/${spec}`)) return { number: spec }
    }
    return null
  }
  unset(): string[] { return this.withoutValue }
}

/** One end of a direct line, as the phone at the other one uses it. */
export interface TestLine { offer: string; told: ComputerSays[]; isClosed: boolean; says(what: PhoneSays | string): void; cut(): void }

/** What the app of a computer does for what is asked of it from another one. */
export interface TestHost {
  version: string
  /** Its own routes, as they were called: `POST /projects/…`. */
  calls: Array<{ from: string; route: string; body: object }>
  /** What they answer. Without it: done. */
  answer: ((route: string, body: object) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>) | null
  delivery: Promise<unknown> | undefined
  /** Why nothing can begin here. */
  wrong: Awaited<ReturnType<OrderHost['preflight']>>
  preflights: Array<{ projectId: string; item: Buildable; engine?: object }>
  /** What phones did here from afar. */
  /** The direct lines that phones asked for, and what each one was told over it. */
  lines: TestLine[]
  /** Who follows what happens in the missions. Null: nobody. */
  following: { of: (projectId: string) => MissionWatcher[]; tell: (watcher: MissionWatcher, frame: Record<string, unknown>) => void } | null
  /** What other computers asked of the schedule of this one, and what it says. */
  scheduled: Array<{ device: string; shared: readonly string[]; ask: ScheduleAsk }>
  onSchedule: (ask: ScheduleAsk) => ScheduleSaid | Promise<ScheduleSaid>
  phoned: Array<{ device: string; projectId: string; tool: string; args: Record<string, unknown> }>
  onPhone?: (tool: string, args: Record<string, unknown>) => unknown
  toAccept: Array<{ hash: string; line: string }>
  accepted: string[]
  /** The missions that build a Spec alone. */
  rails: string[]
  /** The orders whose message is in its mission. */
  messages: string[]
}
export interface TestComputer {
  name: string
  db: DbInstance
  identity: IdentityStore
  cloud: CloudProfiles
  session: CloudSession
  projects: Map<string, MemoryProject>
  preferences: JsonObject
  /** What stopped here because another computer took it, and what this one was told to put in order after taking it. */
  lost: Array<{ projectId: string; item: Buildable; computer: string }>
  took: Array<{ projectId: string; item: Buildable; computer: string }>
  /** What its conversations were told of its missions: `lost m`, `taken m`. */
  missionNews: string[]
  amended: Array<{ spec: number } & CriterionChange>
  clones: string[]
  /** Repositories it cannot clone. */
  unreadable: string[]
  /** What is on its disk beside its projects: a folder, and the remote of the repository in it (null: it is something else). */
  disk: Map<string, string | null>
  /** The other repositories its projects were registered with. */
  others: RepositoryFolder[]
  /** The folders of the new projects that the person was taken to. */
  takenTo: string[]
  /** Folders it made for the copies. */
  made: Set<string>
  /** Runs before each clone. */
  cloning: ((remote: string, destination: string) => Promise<void> | void) | null
  /** What it does not have. */
  equipment: { [Part in keyof Equipment]: Awaited<ReturnType<Equipment[Part]>> }
  missions: Missions
  host: TestHost
  /** The files of its missions. */
  pictureOf: ((mission: string, which: WhichPicture) => PictureFile | null) | null
  seenPictures: PictureCache
  /** What left for the companies that deliver the notices of the phones, in order. */
  pushed: PushMessage[]
  /** What was given an hour on another computer from this one. */
  scheduledThere: ScheduledThere[]
  /** What they answer. Without it: taken. */
  delivers: ((message: PushMessage) => ReturnType<SendPush>) | null
  /** The projects that the person wants to hear nothing of. */
  /** The night of something scheduled, until this moment. */
  quiet?: number | null
  muted: string[]
  /** What its windows were told, in order. */
  shown: CloudView[]
  /** Which of the computers of the account it is, as its projects are told. */
  who: ProjectComputers
  /** How wrong its clock is, in ms. */
  clock: number
  /** Whether it has a window open. */
  watched: boolean
  /** Runs before each of its requests leaves (`POST /v1/profiles`). */
  before: ((request: string) => Promise<void> | void) | null
  signIn(person?: string): Promise<string>
  addProject(id: string, remote?: string | null, folder?: string): MemoryProject
  restart(): void
}
const specsOf = (project: MemoryProject, item: Buildable): number[] => 'spec' in item ? [item.spec] : (project.documents.get(`chain/${item.chain}`) as { specs: number[] } | undefined)?.specs ?? []
/** `handover`: what the harness of the app does when something changes hands, for a computer whose projects are on the disk. */
export function testComputer(name: string, server: FakeCloud, handover?: CloudProfilesDeps['handover']): TestComputer {
  const db = initDesktopDb(':memory:'), identity = createMemoryIdentity(), settings = new Map<string, string>()
  const projects = new Map<string, MemoryProject>(), folders = new Map<string, string>()
  const pairs = new Map<string, RepositoryPairs>()
  // One process, several computers: the names are those of whoever is asked.
  const bind = (): void => bindMissionHomes({ ...self.cloud.computers, isLive: self.cloud.isMissionLive })
  const add = (id: string, remote: string | null, folder: string): MemoryProject => {
    addProject(db, { id, slug: id, name: id, path: folder })
    folders.set(folder, id)
    const project = new MemoryProject(id, remote)
    project.said = new ProjectMissions(self.missions, id, name, bind)
    projects.set(id, project)
    return project
  }
  const awayOf = ({ id, projectId, elsewhere }: MissionHome): MissionAway | null => elsewhere ? { id, projectId, computerId: elsewhere.computerId, coming: elsewhere.coming === true } : null
  const changing = (projectId: string, item: Buildable): number[] => specsOf(projects.get(projectId)!, item).filter(spec => 'spec' in item || !self.cloud.ownership(projectId).builds({ spec }))
  const start = (): CloudProfiles => {
    const api = createCloudApi({ server: () => server.url, token: () => identity.read()?.token ?? null, rests: createRests(() => Date.now() + self.clock), fetch: (async (input: string, init?: RequestInit) => { await self.before?.(`${init?.method ?? 'GET'} ${new URL(input).pathname}`); return server.fetch(input, init) }) as typeof fetch })
    const session = createCloudSession({ api, identity, server: () => server.url, device: () => ({ name, platform: 'test' }), now: () => Date.now() + self.clock, changed: () => { service?.changed() } })
    self.session = session
    const service: CloudProfiles = createCloudProfiles({ pictures: { find: async (mission, which) => self.pictureOf?.(mission, which) ?? null, reduce: async () => null, keep: async () => 'kept' }, seenPictures: self.seenPictures,
      db, api, session, redirectUri: CALLBACK, profileName: id => identity.read()?.profiles[id]?.name ?? null, watched: () => self.watched, changed: view => { self.shown.push(copy(view)) }, now: () => new Date(Date.now() + self.clock),
      settings: { get: key => settings.get(key), set: (key, value) => { settings.set(key, value) } },
      scheduledThere: items => { self.scheduledThere.push(...items) },
      notices: { push: async message => { self.pushed.push(message); return await self.delivers?.(message) ?? { status: 201, retryAfter: null } }, server: () => server.url, isMuted: projectId => self.muted.includes(projectId), quietUntil: () => self.quiet ?? null },
      projects: {
        files: (id, repositories, computers) => { const project = projects.get(id); if (!project) throw new Error('not loaded'); pairs.set(id, repositories); const source = self.missions.source(id, computers); project.missions = { ...source, write: (local, content) => { bind(); source.write(local, content) } }; self.who = computers; return project },
        ids: () => [...projects.keys()],
        describe: id => { const project = projects.get(id); return project ? { name: project.name, repositories: [{ id: `primary-${id}`, name: project.name, remote: project.remote, primary: true }] } : null },
        at: folder => folders.get(folder) ?? null,
        remoteOf: folder => /remote=(.*)$/.exec(folder)?.[1] ?? null,
        clone: async (remote, destination) => { self.clones.push(remote); await self.cloning?.(remote, destination); if (self.unreadable.includes(remote)) throw new Error('no access'); return `${destination}?remote=${remote}` },
        register: async (folder, title, others, quiet) => { self.others.push(...others); if (!quiet) self.takenTo.push(folder); add(`${name}-${title}`, /remote=(.*)$/.exec(folder)?.[1] ?? null, folder); return `${name}-${title}` },
      },
      // Its folders are `/PC/code/shop?remote=…`: what a folder is, is in its name.
      folders: {
        check: folder => { if (!folder.startsWith('/')) throw new Error('Choose a folder by its whole path.'); return folder },
        make: folder => { self.made.add(folder) },
        repositories: async folder => [...self.disk].flatMap(([place, remote]) => remote && place.startsWith(`${folder}/`) ? [{ path: `${place}?remote=${remote}`, remote }] : []),
        free: (folder, wanted) => { for (let time = 1; ; time++) { const place = `${folder}/${wanted}${time === 1 ? '' : `-${time}`}`; if (!self.disk.has(place) && ![...folders.keys()].some(known => known.split('?')[0] === place)) return place } },
      },
      orders: {
        version: () => self.host.version,
        async call(from, method, route, body) { self.host.calls.push({ from, route: `${method} ${route}`, body }); const { status, body: said = null } = await self.host.answer?.(route, body) ?? { status: 200 }; return { status, body: said } },
        schedule: async (device, shared, ask) => { self.host.scheduled.push({ device, shared, ask }); return self.host.onSchedule(ask) },
        phone: async (device, projectId, tool, args, shared) => { self.host.phoned.push({ device, projectId, tool, args, ...(shared ? { shared } : {}) }); return { status: 200, json: await self.host.onPhone?.(tool, args) ?? { v: 2, ok: true } } },
        slug: projectId => `${name.toLowerCase()}-${projectId}`,
        async answerPeer(offer, hears) {
          if (offer === 'nonsense') return null
          const line: TestLine = { offer, told: [], isClosed: false, says: text => hears.said(typeof text === 'string' ? text : JSON.stringify(text)), cut: () => { line.isClosed = true; hears.closed() } }
          self.host.lines.push(line)
          return { sdp: `answer to ${offer}`, peer: { send: text => { if (!line.isClosed) line.told.push(JSON.parse(text) as ComputerSays) }, close: () => { line.isClosed = true; hears.closed() } } }
        },
        followMissions(of, tell) { self.host.following = { of, tell }; return { tellNow: () => undefined, stop: () => { self.host.following = null } } },
        deliveryOf: () => self.host.delivery,
        preflight: async (projectId, item, engine) => { self.host.preflights.push({ projectId, item, ...(engine ? { engine } : {}) }); return self.host.wrong },
        toAccept: () => self.host.toAccept,
        accept: (_projectId, _item, hashes) => { self.host.accepted.push(...hashes); self.host.toAccept = self.host.toAccept.filter(({ hash }) => !hashes.includes(hash)) },
        agents: async () => [{ id: 'claude', name: 'Claude', usual: true, models: [{ id: 'opus', name: 'Opus' }], efforts: ['high'] }],
        places: () => ({ total: 2, taken: 1 }),
        isRail: (_projectId, mission) => self.host.rails.includes(mission),
        hasMessage: (_mission, order) => self.host.messages.includes(order),
      },
      equipment: { tools: async () => self.equipment.tools, providers: async () => self.equipment.providers, variables: async (_projectId, checks) => ({ ...self.equipment.variables, ofChecks: checks }) },
      preferences: { read: () => copy(self.preferences), write: content => { self.preferences = copy(content) } },
      amend: (_by, projectId, spec, change) => {
        const { id, change: what, text } = change, isNew = what === 'added' || what === 'restored', project = projects.get(projectId)!
        // As the app does (`specs/domain/spec-record.ts`).
        if (project.spec(spec).record.state === 'closed') throw new SpecRecordError('invalid-state', 'This Spec is closed.')
        self.amended.push({ spec, ...change })
        project.edit(spec, ({ record }) => {
          const criteria = record.criteria as JsonObject[], criterion = criteria.find(item => item.id === id)
          if (isNew) criteria.push({ id: `C${criteria.length + 1}`, text, kind: change.kind ?? 'checkable', accepted: true, proposedBy: 'person' })
          else if (criterion) Object.assign(criterion, what === 'retired' ? { retiredBy: 'A1' } : { text })
        })
      },
      missions: {
        find: id => { bind(); const home = missionHome(db, id); return home && awayOf(home) },
        away: () => { bind(); return missionsElsewhere(db).map(home => awayOf(home)!) },
        bring: (id, here) => { bind(); setMissionHome(db, id, here) },
        giveUp: (id, computerId, workingSince) => { bind(); setMissionHome(db, id, computerId, workingSince) },
        arrived: id => { bind(); self.missionNews.push(`taken ${id}`); settleMissionHome(db, id) },
      },
      handover: {
        // What the harness is asked for (`ownership-handover.ts`): the checkouts stay on the disk, and are no longer used. A Spec of a chain that this computer builds under its own turn stays as it is.
        lost: (projectId, item, computer) => {
          self.lost.push({ projectId, item, computer })
          if (handover) return handover.lost(projectId, item, computer)
          for (const spec of changing(projectId, item)) projects.get(projectId)!.checkouts.delete(`spec/${spec}`)
        },
        taken: (projectId, item, computer) => {
          self.took.push({ projectId, item, computer })
          if (handover) return handover.taken(projectId, item, computer)
          const project = projects.get(projectId)!, chain = 'chain' in item ? project.documents.get(`chain/${item.chain}`) as JsonObject | undefined : undefined
          for (const spec of changing(projectId, item).filter(spec => !self.cloud.ownership(projectId).elsewhere({ spec }))) {
            project.checkouts.delete(`spec/${spec}`)
            if (project.spec(spec)?.record?.state === 'building') project.edit(spec, document => { document.record.state = 'stopped' })
          }
          if (chain?.state === 'running') project.set(`chain/${chain.id}`, { ...chain, state: 'held' })
        },
      },
    })
    open.add(service)
    return service
  }
  const self: TestComputer = {
    name, db, identity, projects, pictureOf: null, seenPictures: memoryPictures(), pushed: [], scheduledThere: [], delivers: null, muted: [], preferences: {}, lost: [], took: [], missionNews: [], amended: [], clones: [], unreadable: [], watched: true, missions: missionsOf(db, () => Date.now() + self.clock, news => { self.missionNews.push(news) }), disk: new Map(), made: new Set(), others: [], takenTo: [], cloning: null, equipment: { tools: [], providers: [], variables: { names: [], ofChecks: [], sure: true } }, shown: [], who: { here: () => null, isHere: () => false, nameOf: () => '' }, clock: 0, before: null, cloud: undefined as unknown as CloudProfiles, session: undefined as unknown as CloudSession, host: { version: '4.2.0', calls: [], answer: null, delivery: undefined, wrong: null, preflights: [], lines: [], following: null, phoned: [], scheduled: [], onSchedule: () => ({ status: 200, answer: {} }), toAccept: [], accepted: [], rails: [], messages: [] },
    signIn: person => self.cloud.signedIn(server.signIn(self.cloud.signIn().url, person)),
    addProject: (id, remote = `github.com/acme/${id}`, folder = `/${name}/${id}`) => add(id, remote, folder),
    restart() { void self.cloud.stop(); self.cloud = start() },
  }
  self.missions.building = id => [...projects].some(([projectId, project]) => [...project.documents].some(([name, content]) => { const { mission, record } = content as { mission?: string; record?: JsonObject }; return name.startsWith('spec/') && mission === id && record?.state === 'building' && self.cloud.ownership(projectId).builds({ spec: Number(name.slice(5)) }) }))
  self.cloud = start()
  return self
}
function memoryPictures(): PictureCache {
  const all = new Map<string, Awaited<ReturnType<PictureCache['read']>>>()
  return {
    read: async (mission, key) => all.get(`${mission}/${key}`) ?? null, write: async (mission, key, picture) => { all.set(`${mission}/${key}`, picture) },
    clear: mission => { for (const key of all.keys()) if (mission === undefined || key.startsWith(`${mission}/`)) all.delete(key) },
  }
}
/** The person compares the letters on both screens and says yes on both. */
export async function letIn(approver: TestComputer, newcomer: TestComputer): Promise<void> {
  await approver.cloud.sync()
  const waiting = approver.cloud.view().computers.find(computer => computer.state === 'pending')!
  await newcomer.cloud.confirmApprover(newcomer.cloud.view().approvers.find(item => item.name === approver.name)!.id, waiting.letters!)
  await approver.cloud.approve(waiting.id, waiting.letters!)
  await newcomer.cloud.sync()
}
