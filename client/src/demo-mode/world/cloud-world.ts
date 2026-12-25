/**
 * The account of the demo's person as this computer knows it (`GET /api/cloud`): their computers and their phone, the profiles, and the
 * projects that are in them. What the screens can do with it is done here, and refused in the words of the server
 * (`server/modules/cloud-profiles/runtime/service.ts`). What goes from one computer to another is in `cloud-turns.ts`; what is asked
 * between them, in `cloud-orders.ts`.
 */
import { whatItDid } from '../../../../server/modules/specs/domain/spec-progress'
import { OwnershipError, type Buildable } from '../../../../server/modules/specs/domain/spec-ownership'
import type { BuildView, CloudErrorCode, CloudView, ComesWithMission, ComputerView, MissingView, NoticeEnd, NoticesView, OpeningPlan, OpeningView } from '../../features/cloud-profiles/lib/types'
import { inOwnWords } from '../own-words'
import { buildWorld, isBegun } from './build-world'
import { cloudOrders, type OrderPorts, type PastOrder } from './cloud-orders'
import { comeBack, comesWith, computerLeft, continueMission, forgetTurns, holderIn, homeOf, leaveAlone, readItem, release, takeOver } from './cloud-turns'
import { computers, type ComputersSeed } from './computers'
import { broadcast, onBroadcast } from './live'
import { missionWorld } from './mission-world'
import { projectWorld } from './project-world'
import { DemoRefusal } from './refusal'
import { specWorld } from './spec-world'

export interface CloudSeed {
  account: string
  /** The first one is this one. `letters`: what it and this one show when they are compared, which was done. `minutesAgo`: since when it says nothing; a computer without it is there. */
  computers: Array<{ id: string; name: string; platform: string; phone?: true; letters?: string; minutesAgo?: number }>
  profiles: Array<{ id: string; name: string }>
  /** The one that is open here. */
  active: string
  /** `with`: the other computers that have it open. */
  projects: Array<{ id: string; profileId: string; projectId: string; name: string; remote: string; with: string[] }>
  /** What other computers have, with the computer that has it (`spec/55`). */
  has: Record<string, string>
  /** The ones that this computer takes orders from. */
  accepts: string[]
  /** What was asked between them before the scene opens, newest first. */
  asked: PastOrder[]
  /** What the demo says to what needs an account, a recovery code or a second copy of a project. */
  own: { account: string; code: string; copy: string }
}

/** `testedAt`: when a test notice last left for it. */
type Inside = CloudSeed['computers'][number] & { compared: boolean; notices?: NoticesView; testedAt?: number }
/** `isOpen`: on this computer it is that project of the cloud. Otherwise, `projectId` is the one that it would be. */
type InCloud = CloudSeed['projects'][number] & { isOpen: boolean }
interface State {
  own: CloudSeed['own']
  account: string
  inside: Inside[]
  left: string[]
  profiles: Array<{ id: string; name: string; isSyncing?: boolean }>
  active: string
  projects: InCloud[]
  hasCode: boolean
  opening: OpeningView | null
  /** When this computer was last in step with the cloud, and when it heard of the others. */
  at: number
  heardAt: number
}

const MINUTE_MS = 60_000, SOON_MS = 300, TESTS_APART_MS = 10_000
let state: State | undefined
let pace = 1
let count = 0
let coming: number | undefined
let beating: number | undefined
let stopListening: (() => void) | undefined

const STATUS: Partial<Record<CloudErrorCode, number>> = { not_found: 404, bad_request: 400, slow_down: 429 }
const no = (code: CloudErrorCode, detail = ''): DemoRefusal => new DemoRefusal(code, detail, STATUS[code] ?? 409)
/** What needs something that the demo does not have. */
const ownWords = (what: keyof CloudSeed['own']): DemoRefusal => no('bad_request', inOwnWords(on().own[what]))
const on = (): State => state ?? (() => { throw new DemoRefusal('disabled', '', 404) })()
const pause = (ms: number): Promise<void> => new Promise(resolve => { window.setTimeout(resolve, pace * ms) })
const iso = (at: number): string => new Date(at).toISOString()

const profileOf = (id: string): State['profiles'][number] => on().profiles.find(profile => profile.id === id) ?? (() => { throw no('not_found') })()
const projectOf = (id: string): InCloud => on().projects.find(project => project.id === id) ?? (() => { throw no('not_found') })()
/** Another one of the account. */
const otherOf = (id: string): Inside => on().inside.slice(1).find(one => one.id === id) ?? (() => { throw no('not_found') })()
const phoneOf = (id: string): Inside & { notices: NoticesView } => { const one = on().inside.find(item => item.id === id); if (!one?.notices) throw no('not_compared'); return one as Inside & { notices: NoticesView } }
const isHere = (projectId: string): boolean => projectWorld.list().some(({ id }) => id === projectId)
const isOpenHere = ({ isOpen, projectId }: InCloud): boolean => isOpen && isHere(projectId)
/** The one that a project of this computer is in the cloud. */
const linked = (projectId: string): InCloud | undefined => state?.projects.find(project => project.projectId === projectId && isOpenHere(project))
const seenAt = ({ minutesAgo }: Inside): string => iso(on().heardAt - (minutesAgo ?? 0) * MINUTE_MS)

function computerView(one: Inside, index: number): ComputerView {
  const { id, platform, phone, letters, compared, notices } = one, here = index === 0
  return {
    id, name: computers.name(id), platform, state: 'approved', here, lastSeenAt: seenAt(one), ...(phone ? { phone } : {}), ...(letters ? { compare: letters } : {}), ...(compared && !here ? { compared: true as const } : {}),
    ...(here || phone ? {} : { there: { app: '', accepts: true, projects: on().projects.filter(project => project.with.includes(id)).map(project => project.id) } }), ...(notices ? { notices } : {}),
  }
}
/** What the others are building, as they tell it. Of one that is not in the account any more, what it left said. */
const builds = (): BuildView[] => computers.held().flatMap(([item, computer]) => {
  const projectId = homeOf(item), one = readItem(item), there = on().inside.find(({ id }) => id === computer), record = 'spec' in one ? specWorld.get(one.spec) : undefined
  if (!linked(projectId)) return []
  const progress = record && isBegun(record.state) ? buildWorld.progress(record) : undefined
  return [{
    projectId, item: one, computer: { id: computer, name: computers.name(computer), here: false, lastSeenAt: there ? seenAt(there) : null },
    ...(progress ? { progress: there ? progress : { ...whatItDid(progress), ...(progress.asks ? { asks: progress.asks } : {}) } } : {}),
  }]
})
function view(): CloudView {
  const { account, inside, left, profiles, active, projects, hasCode, opening, at } = on()
  return {
    enabled: true, session: 'in', account: { name: account, canDelete: true }, computers: inside.map(computerView), left, untrusted: [], approvers: [], recovery: { exists: hasCode }, keys: { kept: [], without: [], stops: [] },
    profiles: profiles.map(({ id, name, isSyncing }) => ({ id, name, sync: { state: isSyncing ? 'syncing' : 'synced', at: iso(at), pending: 0 } })), active,
    projects: projects.map(project => ({ id: project.id, profileId: project.profileId, name: project.name, projectId: isOpenHere(project) ? project.projectId : null, remote: project.remote })),
    orders: cloudOrders.view(), opening, builds: builds(), conflicts: [], recent: [],
  }
}

const announce = (): void => broadcast({ type: 'desktop.cloud', cloud: view() })
/** Something that the others tell may be different: whoever is looking hears it, once for all that changes at the same time. */
function soon(): void {
  if (coming !== undefined) return
  coming = window.setTimeout(() => {
    coming = undefined
    release()
    heard()
    announce()
  }, pace * SOON_MS)
}
function heard(): void {
  const now = Date.now(), all = on()
  all.at = now
  if (Math.abs(now - all.heardAt) >= MINUTE_MS) all.heardAt = now
}
/** The same for as long as nobody moves the hour of the page, as a film does. */
const hourNow = (): number => Date.now() - performance.now()
/** The computers say that they are there every minute, whatever they do. Once the hour is another one, what they had told would be of another time: they tell it again. */
function beat(hour = hourNow()): void {
  beating = window.setTimeout(() => {
    const now = hourNow(), isMoved = Math.abs(now - hour) >= MINUTE_MS
    if (isMoved || Date.now() - on().heardAt >= MINUTE_MS) { heard(); announce() }
    if (isMoved) {
      for (const { id, elsewhere } of missionWorld.list()) if (elsewhere?.workingSince) missionWorld.touch(id)
      for (const [item] of computers.held()) { const one = readItem(item); if ('spec' in one) specWorld.touch(one.spec) }
    }
    beat(now)
  }, 1_000)
}

/** What another computer does reaches the screens as a change of the world: with it comes what this one is told. */
const NEWS: ReadonlySet<unknown> = new Set(['agent_conversation_changed', 'agent_conversation_created', 'spec_record_updated', 'spec_chain_updated', 'desktop.projects', 'desktop.project_added', 'desktop.project_removed'])

/** From now on it is the project of the cloud on this computer. */
function link(project: InCloud): void { project.isOpen = true; comeBack(project.id) }
/** Out of the cloud for everybody: each computer goes on with its own. */
function takeOut(project: InCloud): void {
  const all = on()
  all.projects = all.projects.filter(other => other !== project)
  if (isOpenHere(project)) leaveAlone(project.id, project.projectId)
}
/** Nobody loses what they are building: while another computer has something of it, it stays. */
function needFree(projects: readonly InCloud[], what: 'project' | 'profile'): void {
  release()
  const holder = projects.map(({ projectId }) => holderIn(projectId)).find(Boolean)
  if (holder) throw new OwnershipError('built-elsewhere', `${computers.name(holder)} is building something of this ${what}.`, [computers.name(holder)])
}
const toOpen = (profileId: string): InCloud[] => on().projects.filter(project => project.profileId === profileId && !isOpenHere(project))

export type OpenFrom = { projectId: string } | { path: string } | { destination: string }
export const cloudWorld = {
  /** After the rest of the world, which it listens to. */
  reset(seed: CloudSeed | undefined, options: { pace: number; answer: OrderPorts['answer'] }): void {
    stopListening?.()
    window.clearTimeout(coming)
    window.clearTimeout(beating)
    coming = undefined
    forgetTurns()
    pace = options.pace
    state = seed && {
      own: seed.own, account: seed.account, left: [], profiles: seed.profiles.map(profile => ({ ...profile })), active: seed.active, hasCode: true, opening: null, at: Date.now(), heardAt: Date.now(),
      inside: seed.computers.map((one, index) => ({ ...one, compared: index > 0, ...(one.phone ? { notices: { on: true, sends: true } } : {}) })), projects: seed.projects.map(project => ({ ...project, isOpen: true })),
    }
    cloudOrders.reset({
      here: seed?.computers[0]!.id ?? '', pause, changed: announce, answer: options.answer, inCloud: projectId => linked(projectId)?.id,
      computer: id => { const one = state?.inside.slice(1).find(item => item.id === id); return one && { app: '', phone: one.phone, compared: one.compared, projects: state!.projects.filter(project => project.with.includes(id)).map(project => project.id) } },
    }, { accepts: seed?.accepts ?? [], past: seed?.asked ?? [] })
    if (!seed) return
    stopListening = onBroadcast(({ type }) => { if (NEWS.has(type)) soon() })
    if (pace) beat()
  },
  /** What `computers.ts` has to know before anything else is put in place. */
  places: (seed: CloudSeed | undefined): ComputersSeed | undefined => seed && { here: seed.computers[0]!.id, names: Object.fromEntries(seed.computers.map(({ id, name }) => [id, name])), has: seed.has },
  isOn: (): boolean => state !== undefined,
  /** Other computers may be working in it. */
  isShared: (projectId: string): boolean => linked(projectId) !== undefined,
  view: (): CloudView => view(),
  ownWords,

  async sync(): Promise<void> {
    const { profiles } = on()
    for (const profile of profiles) profile.isSyncing = true
    announce()
    await pause(700)
    for (const profile of profiles) delete profile.isSyncing
    heard()
    announce()
  },
  setActive(active: string): void {
    if (active !== 'local' && active !== 'all') profileOf(active)
    on().active = active
    announce()
  },

  // ── The computers and the phone ──
  async renameComputer(id: string, name: string): Promise<void> {
    if (!on().inside.some(one => one.id === id)) throw no('not_found')
    await pause(400)
    computers.rename(id, name)
    for (const { id: mission, elsewhere } of missionWorld.list()) if (elsewhere?.computerId === id) missionWorld.touch(mission)
    announce()
  },
  compare(id: string, letters: string): void {
    const one = otherOf(id)
    if (letters !== one.letters) throw no('letters_differ')
    one.compared = true
    announce()
  },
  /** The keys of the profiles change with it, and the recovery code goes too: whoever leaves knew of it. */
  async removeComputer(id: string): Promise<void> {
    const gone = otherOf(id), all = on()
    // From the moment the person says it, whatever becomes of the rest.
    cloudOrders.accept(id, false)
    await pause(1_200)
    all.inside = all.inside.filter(one => one !== gone)
    all.left = [...all.left, id]
    all.hasCode = false
    computerLeft(id)
    cloudOrders.left(id)
    announce()
  },
  acceptOrders(id: string, accept: boolean): void { cloudOrders.accept(id, accept); announce() },
  sendNotices(id: string, send: boolean): void { const phone = phoneOf(id); phone.notices = { ...phone.notices, sends: send }; announce() },
  async testNotice(id: string): Promise<{ how: NoticeEnd }> {
    const phone = phoneOf(id)
    if (!phone.notices.sends) throw no('notices_off')
    if (Math.abs(Date.now() - (phone.testedAt ?? -Infinity)) < TESTS_APART_MS) throw no('slow_down')
    phone.testedAt = Date.now()
    await pause(900)
    phone.notices = { ...phone.notices, last: { at: iso(Date.now()), how: 'taken', test: true } }
    announce()
    return { how: 'taken' }
  },
  async changeKeys(): Promise<void> { on(); await pause(1_300); heard(); announce() },

  // ── The profiles and their projects ──
  async createProfile(name: string): Promise<{ id: string }> {
    const { profiles } = on(), id = `profile-${++count}`
    if (profiles.some(profile => profile.name.toLowerCase() === name.toLowerCase())) throw no('profile_exists')
    await pause(600)
    profiles.push({ id, name })
    announce()
    return { id }
  },
  async renameProfile(id: string, name: string): Promise<void> { const profile = profileOf(id); await pause(400); profile.name = name; announce() },
  async deleteProfile(id: string): Promise<void> {
    const profile = profileOf(id), all = on(), own = all.projects.filter(({ profileId }) => profileId === id)
    await pause(900)
    needFree(own, 'profile')
    own.forEach(takeOut)
    all.profiles = all.profiles.filter(other => other !== profile)
    if (all.active === id) all.active = 'local'
    if (all.opening?.profileId === id) all.opening = null
    announce()
  },
  /** One that another computer already put in that profile, and is not open here, becomes that one. */
  async share(projectId: string, profileId: string): Promise<{ id: string }> {
    const all = on(), local = projectWorld.list().find(({ id }) => id === projectId)
    if (!local || !profileOf(profileId)) throw no('not_found')
    if (linked(projectId)) throw no('already_shared')
    await pause(900)
    const twin = toOpen(profileId).find(project => project.projectId === projectId)
    if (twin) link(twin)
    const project = twin ?? { id: `project-${++count}`, profileId, projectId, name: local.name, remote: `github.com/example/${local.slug}`, with: [], isOpen: true }
    if (!twin) all.projects = [...all.projects, project]
    announce()
    return { id: project.id }
  },
  async open(id: string, from: OpenFrom): Promise<{ projectId: string }> {
    const project = projectOf(id), { projectId, remote } = project
    if (isOpenHere(project) || ('projectId' in from && linked(from.projectId))) throw no('already_shared')
    if ('projectId' in from) {
      if (!isHere(from.projectId)) throw no('not_found')
      await pause(700)
      if (from.projectId !== projectId) throw no('other_repository', remote)
    } else if ('path' in from) {
      await pause(700)
      const there = projectWorld.list().find(({ path }) => path === from.path)?.id ?? projectWorld.removedFrom(from.path)
      if (there !== projectId) throw no('other_repository', remote)
      projectWorld.bringBack(projectId, from.path)
    } else {
      // The project that this computer has would be there twice, each with its own Specs: the demo knows one.
      if (isHere(projectId)) throw ownWords('copy')
      await pause(2_400)
      projectWorld.bringBack(projectId, from.destination)
    }
    link(project)
    announce()
    return { projectId }
  },
  async leave(id: string): Promise<void> {
    const project = projectOf(id)
    await pause(700)
    const wasOpen = isOpenHere(project)
    project.isOpen = false
    if (wasOpen) leaveAlone(id, project.projectId)
    announce()
  },
  async remove(id: string): Promise<void> {
    const project = projectOf(id)
    await pause(700)
    needFree([project], 'project')
    takeOut(project)
    announce()
  },
  planOpening: (id: string, folder: string): { plan: OpeningPlan } => { profileOf(id); return { plan: { folder, items: toOpen(id).map(project => ({ id: project.id, name: project.name, how: isHere(project.projectId) ? 'link' : 'clone' })) } } },
  /** Each project of a profile, one after another. How it goes is in the view. */
  openProfile(id: string, folder: string): void {
    profileOf(id)
    const all = on(), projects = toOpen(id)
    const mine: OpeningView = { profileId: id, folder, running: true, items: projects.map(project => ({ id: project.id, name: project.name, state: 'waiting' })) }
    const say = (now: Partial<OpeningView>): void => { Object.assign(mine, now); if (state === all && all.opening === mine) announce() }
    all.opening = mine
    announce()
    void (async () => {
      for (const project of projects) {
        const put = (next: 'opening' | 'opened'): void => say({ items: mine.items.map(item => item.id === project.id ? { ...item, state: next, ...(next === 'opened' ? { projectId: project.projectId } : {}) } : item) })
        put('opening')
        await pause(1_600)
        if (state !== all || all.opening !== mine) return
        projectWorld.bringBack(project.projectId, `${folder.replace(/\/+$/, '')}/${project.name}`)
        link(project)
        put('opened')
      }
      say({ running: false })
    })()
  },
  closeOpening(id: string): void { const all = on(); if (all.opening?.profileId === id) { all.opening = null; announce() } },
  async missing(id: string): Promise<{ missing: MissingView }> { profileOf(id); await pause(700); return { missing: { tools: [], providers: [], projects: [] } } },

  // ── What goes from one computer to another ──
  async takeOver(projectId: string, item: Buildable): Promise<void> {
    if (!linked(projectId)) throw no('not_found')
    await pause(800)
    takeOver(item)
    announce()
  },
  comesWith(mission: string): { comes: ComesWithMission[] } { if (!missionWorld.get(mission)) throw no('not_found'); return { comes: comesWith(mission) } },
  async continueMission(mission: string, told: ReadonlyArray<{ spec: number; chain?: string }>): Promise<void> {
    if (!missionWorld.get(mission)) throw no('not_found')
    await pause(900)
    continueMission(mission, told)
    announce()
  },
}
