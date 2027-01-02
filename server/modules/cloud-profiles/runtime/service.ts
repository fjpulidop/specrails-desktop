/**
 * Cloud profiles as the rest of Specrails sees them: what the person can do, what is shown,
 * and who may build what. It keeps the account (`session.ts`) and every profile (`sync.ts`)
 * in step with the server, one round after another, for as long as somebody is signed in.
 *
 * Signed out, or while no other computer has let this one in, every project behaves as one
 * that is only on this computer for what the person does. What was known of the cloud is kept,
 * so that signing in again to the same account merges instead of starting from nothing.
 */
import path from 'path'
import { createHash, randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import { PERSON, type ChangeAuthor } from '../../specs/domain/spec-history'
import { LOCAL_OWNERSHIP, OwnershipError, type Buildable, type SpecOwnership } from '../../specs/domain/spec-ownership'
import { progressOn, whatItDid } from '../../specs/domain/spec-progress'
import { AT_IT_MS, GONE_AFTER_MS, SYNC_INTERVAL_MS, documentName, isAccountNamed, parseDocumentName, type CloudErrorCode, type CloudNotice, type CloudProjectView, type CloudView, type ComesWithMission, type ConflictView, type SentThere, type DocumentKind, type Json, type JsonObject, type MissionAsk, type LocalName, type MissingView, type MissionDocument, type NoticeEnd, type OpeningPlan, type OrderRequest, type OrderView, type ProfileView, type ProjectMeta, type SpecDocument, type SyncProblem, type ToldToCome } from '../domain/contract'
import type { CriterionChange } from '../domain/merge'
import { projectsOf, type ScheduleAsk, type ScheduledThere, type ScheduleSaid } from '../domain/schedule-there'
import { wrongIn } from '../domain/shapes'
import { CloudRefusal, CloudUnreachable, hasNoNetwork, isToWait, type CloudApi, type Computers, type MissionAway, type MissionHomes, type ProjectComputers, type ProjectFiles, type ReadUntil, type SendPush } from '../ports'
import type { CloneFolders } from './clone-folders'
import { NoPlace, createConflicts } from './conflicts'
import { createComputerDocuments } from './computer-documents'
import { localOf, messageOf } from './documents'
import { createNotices } from './notices'
import { createOrderLedger } from './order-ledger'
import { sentThere } from './phone-calls'
import { createPlans, type PlanPorts } from './plans'
import { createPictures } from './pictures'
import type { PictureCache, PictureFiles } from './pictures-ports'
import { createPictureAsker, NotSeen, whyNotSeen, type Seen, type WhyNotSeen } from './picture-asker'
import type { PictureSize, WhichPicture } from '../domain/pictures'
import { createOrders, type OrderHost } from './orders'
import { whatIsMissing, type Equipment, type OpenedProject } from './missing'
import { createProfileOpener, twinOf, type CloudProject, type LocalProject, type OpenFrom, type RepositoryFolder } from './open-profile'
import { CloudError, MoreComes } from './refusal'
import type { NoAnswer } from './schedule-there'
import { matchRepositories } from './repository-match'
import { createRests } from './rests'
import type { CloudSession } from './session'
import { createCloudStore, type StoredProject } from './store'
import { NumbersTaken, ProjectGone, createCloudSync } from './sync'
import { asOwnership, isAboutSession, isBegun } from './turns'

export { CloudError } from './refusal'

/** Which repository of this computer each one of the cloud is. */
export interface RepositoryPairs { pairs(): Array<{ sharedId: string; localId: string }>; savePairs(pairs: Array<{ sharedId: string; localId: string }>): void }

export interface CloudProfilesDeps {
  db: DbInstance
  api: CloudApi
  session: CloudSession
  /** Also without a connection. Null while this computer has no key for it. */
  profileName(id: string): string | null
  /** Where the browser comes back to after signing in. */
  redirectUri: string
  settings: { get(key: string): string | undefined; set(key: string, value: string): void }
  projects: {
    /** Every project of this computer, in a profile or not. */
    ids(): string[]
    /** The files of a project of this computer. Throws when it is not loaded. */
    files(projectId: string, repositories: RepositoryPairs, computers: ProjectComputers): ProjectFiles
    /** Its main folder and its repositories' remotes, normalised. */
    describe(projectId: string): { name: string; repositories: Array<{ id: string; name: string; remote: string | null; primary: boolean }> } | null
    /** The project whose main folder this is, if any. */
    at(folder: string): string | null
    /** As it is now: a folder that had nothing a moment ago may have been cloned since. */
    remoteOf(folder: string): string | null
    /** Both through the app's own routes, with their checks. They throw with the reason in the message. */
    clone(remote: string, destination: string): Promise<string>
    /** `quiet`: the person is not taken to it. */
    register(folder: string, name: string, others: RepositoryFolder[], quiet: boolean): Promise<string>
  }
  /** Where the copies of a whole profile go. */
  folders: CloneFolders
  /** What this computer has to work with. */
  equipment: Equipment
  preferences: { read(): JsonObject; write(content: JsonObject): void }
  /** The person changes a criterion of a saved Spec, as an amendment. Throws when the app does not take it. */
  amend(by: ChangeAuthor, projectId: string, spec: number, change: CriterionChange): void
  /** What stops here when another computer takes it, and what is put in order when this one does. Of a chain, only what changed hands with it: until `taken` answers, `builds` is false for the Specs that were really taken. */
  handover: { lost(projectId: string, item: Buildable, computer: string): void; taken(projectId: string, item: Buildable, computer: string): void }
  missions: MissionHomes
  /** What the app does for what is asked of this computer from another one, or from a phone. */
  orders: OrderHost
  pictures: PictureFiles
  /** The ones of other computers, once they were seen here. */
  seenPictures: PictureCache
  /** What leaves for the phones of the person while their app is closed. `server`: the cloud of this computer. `isMuted`: a project they want to hear nothing of. */
  notices: { push: SendPush; server(): string; isMuted(projectId: string): boolean; quietUntil?(): number | null }
  /** The agents that can work on this computer, or null while it has not been looked at. */
  engines?(): string[] | null
  /** What is left of the plans that the agents run on here. */
  plans?: PlanPorts
  /** These have an hour on another computer now: what waited here for its own is taken off. */
  scheduledThere?(items: readonly ScheduledThere[]): void
  /** Somebody is looking: changes are looked for more often. */
  watched(): boolean
  changed(view: CloudView): void
  now?: () => Date
}
export type CloudProfiles = ReturnType<typeof createCloudProfiles>

const ACTIVE = 'cloud_active', RECENT = 'cloud_recent', ACCOUNT = 'cloud_account', COMPUTER = 'cloud_computer', FORMER = 'cloud_former_computers', TOLD = 'cloud_told_missions_travel', ENDED = 'cloud_ended'
const RECENT_KEPT = 100
/** Nobody is looking and nothing is being built: often enough for when they come back. */
const IDLE_INTERVAL_MS = 60_000
/** Two people-facing screens are waiting for each other: the letters, the approval. Not for ever: a computer may be forgotten there. */
const PAIRING_INTERVAL_MS = 3_000, PAIRING_MS = 10 * 60_000
const SOON_MS = 300
/** The app of a phone asks the cloud every few seconds while it is open. */
const LOOKED_MS = 5 * 60_000
/** How often who is in the account is asked again. What is in the profiles is asked at every round. */
const REFRESH_MS = 60_000
/** A computer that another one has just let in is not known here until it says so. Only when it lasts there is something to tell. */
const UNKNOWN_MS = 10 * 60_000
/** Closing does not wait for a server that does not answer: a round can be cut anywhere. */
const STOP_MS = 3_000
/** Keys change over what was read a moment ago. Others that write at the same time make it start again, and with several of them it settles in two or three. */
const KEY_TRIES = 5

/** The server cannot be reached, or cannot attend to anybody now. */
const isAway = (error: unknown): boolean => error instanceof CloudUnreachable || (error instanceof CloudRefusal && error.status >= 500) || (error instanceof OwnershipError && error.code === 'cloud-offline')
/** It is the server that fails, whatever it says or if it says nothing. Who this computer is, and that there is no network here, is not. */
const isFailing = (error: unknown): boolean => !hasNoNetwork(error) && (isAway(error) || (error instanceof CloudRefusal && !isAboutSession(error)))
/** What is left alone when it fails (`rests.ts`), besides each profile and the mailbox. */
const EVERYTHING = 'everything'
/** Its main repository. */
const mainOf = <T extends { primary: boolean }>(repositories: readonly T[] | undefined): T | undefined => repositories?.find(repository => repository.primary)

export function createCloudProfiles(deps: CloudProfilesDeps) {
  const { session, projects, settings } = deps
  const now = deps.now ?? (() => new Date()), at = (): number => now().getTime()
  const store = createCloudStore(deps.db)
  const files = new Map<string, ProjectFiles>()
  /** Profiles in the middle of a round, and the ones that could not be reached in the last one. */
  const running = new Set<string>(), unreached = new Set<string>()
  /** The ones that the round that goes on, or the last one, found news of and has not brought. */
  let behind = new Set<string>()
  /** Nothing of the account could be asked, or something went wrong before getting to the profiles. */
  let away = false, failure: SyncProblem | undefined
  /** In the last round the server asked to be left alone for a while. It is nothing that the person has to know until they ask for something. */
  let toWait: unknown = null
  let started = false, stopped = false, refreshedAt: number | null = null, timer: NodeJS.Timeout | undefined, current: Promise<void> | null = null, queued: Promise<void> | null = null, shown = ''

  const rests = createRests(at)
  /** Somebody has asked for something, and waits: the next round asks, also when the one that goes on fails. */
  let awaited = false

  const list = (key: string): string[] => { try { const value: unknown = JSON.parse(settings.get(key) ?? '[]'); return Array.isArray(value) ? value as string[] : [] } catch { return [] } }
  const recent = (): CloudNotice[] => list(RECENT) as unknown as CloudNotice[]
  const note = (notice: CloudNotice): void => settings.set(RECENT, JSON.stringify([notice, ...recent()].slice(0, RECENT_KEPT)))
  /** What goes on being so at every round is told once. Of what one computer writes that cannot be used there may be a lot: it is all one notice, which names as many as notices are kept. */
  function noteOnce(notice: CloudNotice): void {
    if (notice.code === 'unusable') {
      const isOne = (other: CloudNotice): other is typeof notice => other.code === 'unusable' && other.computer === notice.computer && other.projectId === notice.projectId, told = recent().find(isOne)?.items ?? []
      const items = notice.items.filter(({ kind, key }) => !told.some(other => other.kind === kind && other.key === key))
      if (items.length && told.length < RECENT_KEPT) settings.set(RECENT, JSON.stringify([{ ...notice, items: [...told, ...items] }, ...recent().filter(other => !isOne(other))].slice(0, RECENT_KEPT)))
      return
    }
    // It says everything there is now in that profile: the one of before is this one.
    if (notice.code === 'unopened') { settings.set(RECENT, JSON.stringify([notice, ...recent().filter(other => other.code !== 'unopened' || other.name !== notice.name)].slice(0, RECENT_KEPT))); return }
    if (notice.code !== 'missions_out' || !recent().some(other => other.code === notice.code && other.why === notice.why && other.name === notice.name && other.projectId === notice.projectId)) note(notice)
  }
  /** Who this computer was in the account before signing in again. Not what came with the files of another computer: that one may be working. */
  function formerly(): string[] {
    const last = settings.get(COMPUTER)
    return !last || session.copiedFrom().includes(last) ? [] : [...new Set([...list(FORMER), last])]
  }
  const isOurs = (deviceId: string): boolean => deviceId === session.deviceId() || formerly().includes(deviceId)
  /** What it said last is not taken for what it does now. One that is not in the account any more, or that nobody has been asked about yet, is not seen either. */
  function isGone(deviceId: string): boolean {
    const seen = session.view().computers.find(({ id }) => id === deviceId)?.lastSeenAt
    return !seen || at() - Date.parse(seen) > GONE_AFTER_MS
  }
  const isAtIt = (deviceId: string, wroteAt: number): boolean => !isGone(deviceId) && at() - session.clockAhead() - wroteAt < AT_IT_MS
  /** It is not in the account any more, as written down here: known from the start, and without a connection. */
  const hasLeft = (deviceId: string): boolean => session.view().left.includes(deviceId)
  /** Whoever signs in, the first thing is to know whether what is known is theirs: until then nothing of it is used or shown. */
  function state(): CloudView['session'] { const { session: where } = session.view(); if (where !== 'out') noteWhoWeAre(); return where }
  const isIn = (): boolean => state() === 'in'
  const sync = createCloudSync({
    api: deps.api, store, keys: session, preferences: deps.preferences, now, formerly,
    files: projectId => filesOf(projectId),
    taken: (projectId, item, computer) => { try { deps.handover.lost(projectId, item, computer) } catch (error) { console.error('[cloud-profiles] stopping what another computer took failed:', error) } },
    // Signed out meanwhile, nobody can say what was already this computer's (see `ownership`): it waits until it is signed in again.
    tookOver: (projectId, item, computer) => { needIn(); deps.handover.taken(projectId, item, computer) },
    notice: noteOnce,
    computerName: id => session.computerName(id) || namesAtTheEnd()[id] || '',
    profileName: deps.profileName,
    isGone,
    isAtIt,
    hasLeft,
    brought: giveUpOnTheWay,
    computer: profileId => said.own(profileId),
  })
  const ledger = createOrderLedger(deps.db)
  const plans = deps.plans && createPlans(deps.plans, at)
  /** A phone of the person has the app open. */
  const isLooked = (): boolean => session.view().computers.some(({ phone, lastSeenAt }) => phone === true && at() - Date.parse(lastSeenAt) < LOOKED_MS)
  const said = createComputerDocuments({ store, here: () => session.deviceId(), isOurs, version: () => deps.orders.version(), accepts: ledger.senders, isWanted: () => session.offers('orders') || session.offers('keys'), isLeaving: () => leaving, notices: () => notices.said(), ...(deps.engines && { engines: deps.engines }), ...(plans && { plans: before => plans.say(before, isLooked()) }) })
  const orders = createOrders({
    api: deps.api, session, store, ledger, rests, computers: said, settings, host: deps.orders, now: at, isOurs, isAway: () => away,
    read: asItIs,
    there: (project, local) => documentOf(project, local),
    mission: id => deps.missions.find(id),
    inStep, isBehind: profileId => behind.has(profileId),
    takeOver: (projectId, item, from) => takeOver(projectId, item, from),
    missing: async project => {
      const { tools, projects: [needs], unchecked } = await whatIsMissing(openedOf(project.profileId).filter(({ projectId }) => projectId === project.projectId), deps.equipment, false)
      return { tools, variables: needs?.variables ?? [], repositories: needs?.repositories ?? [], ...(unchecked ? { unchecked } : {}) }
    },
    note, changed: announce, soon: () => atOnce(),
    takePictures: (mission, from, sent) => pictures.take(mission, from, sent), takePicture: (from, id) => pictures.takeOne(from, id),
  })
  const pictures = createPictures({ api: deps.api, session, store, files: deps.pictures, read: asItIs, mission: id => deps.missions.find(id), now: at, hurry: () => { if (!current) schedule() } })
  const picturesElsewhere = createPictureAsker({
    self: () => isIn() ? session.self() : null, peer: session.compared, now: at,
    holders(projectId, mission) {
      const project = isIn() ? store.projectOf(projectId) : undefined, away = deps.missions.find(mission)
      if (!project || away === undefined) throw new NotSeen('not_there')
      if (!session.offers('shared_pictures')) throw new NotSeen('older')
      const compared = session.comparedComputers(), home = away && compared.includes(away.computerId) ? away.computerId : null, others = compared.filter(id => id !== home && !isOurs(id))
      if (!home && !others.length) throw new NotSeen(away ? 'not_here' : 'not_there')
      return { profile: project.profileId, project: project.id, home, others }
    },
    send: ({ body, ...ask }) => deps.api.askPictures({ ...ask, body: Buffer.from(body).toString('base64') }),
    answer: async id => { const body = await deps.api.picture(id); return body === null ? null : Buffer.from(body, 'base64') },
    drop: id => deps.api.dropPicture(id),
    kept: (key, mission) => deps.seenPictures.read(mission, key), keep: (key, seen, mission) => deps.seenPictures.write(mission, key, seen),
  })
  const notices = createNotices({
    db: deps.db, store, session, now: at, ...deps.notices,
    isActive: () => isIn() && !stopped && !leaving && !ending,
    ours: () => { const here = session.deviceId(); return [...(here ? [here] : []), ...formerly()] },
    nameOf: id => { const project = store.project(id); return (project && metaOf(project)?.name) ?? '' },
    asItIs: name => { const place = parseDocumentName(name), project = place && store.project(place.cloudProjectId); return project?.projectId ? asItIs({ ...project, projectId: project.projectId }, place!.local) : undefined },
    heard: orders.heard,
    askAgain: () => { refreshedAt = null; soon() },
    changed: isAwaited => { announce(); if (isAwaited) soon() },
  })
  // Before anything else is begun: a round may be asked for while Specrails is still opening, and what begins in it is not of before.
  orders.recover()
  const conflicts = createConflicts({ store, files: projectId => filesOf(projectId), preferences: deps.preferences, ownership: projectId => ownership(projectId), amend: deps.amend })
  const computers = { here: () => session.deviceId(), isHere: isOurs, nameOf: session.computerName, isGone } satisfies Computers & { isGone: typeof isGone }
  /** The person is signing out: the last round says that nothing goes on here. */
  let leaving = false
  /** The person is deleting the account: nothing that another computer asks for is taken any more. */
  let ending = false
  function filesOf(projectId: string): ProjectFiles {
    const known = files.get(projectId) ?? projects.files(projectId, {
      pairs: () => { const project = store.projectOf(projectId); return project ? store.repositories(project.id) : [] },
      savePairs: pairs => { const project = store.projectOf(projectId); if (project) store.saveRepositories(project.id, pairs) },
    }, { ...computers, hasTurn: spec => sync.hasTurn(projectId, spec), isAtIt: spec => sync.isAtIt(projectId, spec), isLeaving: () => leaving, carriesOrders: () => session.offers('orders') })
    files.set(projectId, known)
    return known
  }

  /** A document as this computer would write it now, whatever the last round took. Undefined: it is not here any more, or it cannot be read. */
  function asItIs(project: StoredProject & { projectId: string }, local: LocalName): Json | undefined { try { return filesOf(project.projectId).readOne(local, name => documentOf(project, name)) } catch { return undefined } }

  /** Projects shared with a Specrails that said that missions and spending stay on their computer: the person knows before they go up. */
  function tellWhatIsNew(): void {
    if (settings.get(TOLD)) return
    if (store.projects().some(({ projectId }) => projectId)) note({ code: 'travels_more', at: now().toISOString(), projectId: '' })
    settings.set(TOLD, '1')
  }

  // ── Keeping in step ──────────────────────────────────────────────────────────────────────

  /** Nothing of the account is known any more: every project of it goes on here as a local one, and so does what other computers had of them. */
  function letGo(): void { sync.letGo(); store.clear(); orders.clear(); pictures.forget(); picturesElsewhere.forget(); deps.seenPictures.clear(); notices.letGo(); unreached.clear(); rests.forget(); settings.set(RECENT, '[]'); settleMissions() }
  /**
   * The person deleted the account from here. It may only be known a while later, by another round or after a restart, and by then nobody remembers how
   * the other computers were called: it is written down before it is asked for (`ENDED`).
   */
  function noteEnd(): void {
    // While it is in hand it has not been asked for yet, or nobody has answered.
    if (stopped || ending || !settings.get(ENDED)) return
    if (session.accountId() === null) { letGo(); settings.set(ACCOUNT, '') } else if (session.isDeleting()) return
    settings.set(ENDED, '')
  }
  function namesAtTheEnd(): Record<string, string> { try { return JSON.parse(settings.get(ENDED) || '{}') as Record<string, string> } catch { return {} } }

  /** Signing in again gives this computer another identity; another person's account is another cloud. */
  function noteWhoWeAre(): void {
    const id = session.accountId(), here = session.deviceId()
    if (!id || !here) return
    const account = settings.get(ACCOUNT), before = settings.get(COMPUTER)
    if (account === id && before === here) return
    const former = account === id ? formerly() : []
    if (account && account !== id) letGo()
    settings.set(FORMER, JSON.stringify(former))
    settings.set(ACCOUNT, id)
    sync.signedInAgain()
    orders.signedInAgain()
    pictures.forget()
    notices.signedInAgain()
    settings.set(COMPUTER, here)
  }
  /** Its projects go on here as local ones. */
  async function forget(profileId: string, tell: boolean): Promise<void> {
    for (const { id, projectId } of store.projects().filter(project => project.profileId === profileId)) if (projectId) {
      await sync.leave(id)
      if (tell) note({ code: 'removed', at: now().toISOString(), projectId, computer: '' })
    }
    store.forgetProfile(profileId)
    unreached.delete(profileId); rests.over(profileId)
    settleMissions()
  }
  /** The ones the person deletes from here. */
  const deleting = new Set<string>()
  async function noteProfiles(): Promise<void> {
    const there = session.profiles()
    store.transaction(() => { for (const { id, position, format } of there) store.saveProfile({ id, position, format }) })
    for (const { id } of store.profiles()) if (!there.some(profile => profile.id === id)) await forget(id, !deleting.has(id))
  }

  /** Since when each one waits to be let in, this one too. */
  const waiting = new Map<string, number>()
  function isPairing(): boolean {
    const { session: state, computers } = session.view(), ids = state === 'waiting' ? [session.deviceId() ?? ''] : computers.filter(computer => computer.state === 'pending').map(computer => computer.id)
    for (const id of waiting.keys()) if (!ids.includes(id)) waiting.delete(id)
    for (const id of ids) if (!waiting.has(id)) waiting.set(id, at())
    return [...waiting.values()].some(since => Math.abs(at() - since) < PAIRING_MS)
  }

  /** What this computer has of a profile. Undefined: something stops it from having all of it. */
  const readUntil = (id: string): ReadUntil | undefined => { const known = store.profile(id); return known && !sync.problemOf(id) ? { seq: known.seq, tag: known.tag } : undefined }
  type Standing = { id: string; seq: number; tag: string | null }
  /** The mark of the mailbox when the profiles were asked about. Undefined: it is not known. When everything is looked at, so is the mailbox, whatever it says. */
  let mail: string | null | undefined, isWhole = false
  /** One request is enough to know that nothing has changed. Null: it is time to look at everything, or something is different. */
  async function latest(): Promise<Standing[] | null> {
    // Whatever way the clock jumps, it is not waited for.
    if (!isIn() || refreshedAt === null || Math.abs(at() - refreshedAt) > REFRESH_MS || isPairing()) return null
    isWhole = false
    try {
      const there = await deps.api.profiles(mark => { mail = mark }), known = store.profiles(), held = session.profiles()
      // With other keys, they are looked for at once.
      return there.length === known.length && there.every(profile => known.some(({ id }) => id === profile.id) && held.some(({ id, keyId }) => id === profile.id && keyId === profile.keyId)) ? there : null
    } catch (error) {
      // Who this computer is may be something else now. With a server that fails, looking at everything is asking it for more when it can do less.
      if (error instanceof CloudRefusal && isAboutSession(error) && !isToWait(error)) return null
      throw error
    }
  }
  async function everything(): Promise<Standing[]> {
    // Before asking: what is done meanwhile asks for another one.
    refreshedAt = at()
    mail = undefined; isWhole = true
    try { await session.refresh(readUntil, mark => { mail = mark }) } catch (error) { refreshedAt = null; throw error }
    if (!isIn()) return []
    await noteProfiles()
    return session.profiles()
  }
  /** Without asking anybody: what is changed here meanwhile is still counted. */
  async function measureAll(): Promise<void> { for (const { id } of isIn() ? store.profiles() : []) await sync.measure(id) }
  /** Never fails. What goes wrong with a profile is of that profile; only no connection and who this computer is are everybody's. */
  async function round(): Promise<void> {
    if (stopped || state() === 'out') return
    const isAwaited = awaited
    awaited = false
    if (isAwaited) rests.interrupt()
    try {
      if (rests.isOn(EVERYTHING)) return await measureAll()
      const there = await latest() ?? await everything()
      rests.over(EVERYTHING)
      away = false; failure = undefined; toWait = null
      behind = new Set(there.filter(profile => deps.profileName(profile.id) !== null && sync.needsRound(profile.id, profile)).map(({ id }) => id))
      if (isIn() && !leaving && !ending) pictures.attend(isWhole ? undefined : mail)
      // What another computer is asked for does not wait for what there is to bring. The person is leaving: nothing more is taken.
      if (isIn() && !leaving && !ending) await orders.attend(mail, { isWhole, isAwaited }).catch(error => { if (!stopped) console.warn('[cloud-profiles] the mailbox could not be looked at:', messageOf(error)) })
      for (const profile of there) {
        if (stopped) return
        if (deps.profileName(profile.id) === null) continue
        if (!sync.needsRound(profile.id, profile)) {
          // What the person did may have brought it in step before its rest ended.
          if (!sync.problemOf(profile.id)) { unreached.delete(profile.id); rests.over(profile.id) }
          continue
        }
        if (rests.isOn(profile.id)) { await sync.measure(profile.id); continue }
        running.add(profile.id)
        announce()
        try {
          await sync.sync(profile.id)
          orders.news()
          unreached.delete(profile.id); behind.delete(profile.id)
          if (sync.problemOf(profile.id)?.code === 'server') rests.failed(profile.id); else rests.over(profile.id)
        } catch (error) {
          if (!isAway(error)) throw error
          unreached.add(profile.id)
          if (isFailing(error)) rests.failed(profile.id)
          await sync.measure(profile.id)
        } finally { running.delete(profile.id) }
      }
    } catch (error) {
      if (stopped) return
      // It attends, and nothing of this account is wrong: it goes on by itself, and nothing is asked before its time (`cloud-api.ts`).
      if (isToWait(error)) { away = false; failure = undefined; toWait = error; return await measureAll() }
      if (!(error instanceof CloudUnreachable)) console.error('[cloud-profiles] a round failed:', messageOf(error))
      if (isFailing(error)) rests.failed(EVERYTHING)
      if (isAway(error)) {
        away = true
        await measureAll()
      } else if (isAboutSession(error)) { refreshedAt = null; await session.refresh().catch(() => undefined) }
      else failure = error instanceof CloudRefusal ? error.code === 'older_cloud' ? { code: error.code } : { code: 'server', detail: error.code } : { code: 'local', detail: messageOf(error) }
      return
    } finally { noteEnd(); settleMissions(); await notices.attend(); announce() }
    conflicts.forgetSettled()
  }
  /** Rounds never overlap. Asking for one while another runs gives one more after it, shared by everybody who asked meanwhile. */
  function run(): Promise<void> {
    if (!current) {
      clearTimeout(timer)
      // Closed in the middle, the database is not there any more.
      current = round().catch(error => { if (!stopped) console.error('[cloud-profiles] a round failed:', error) }).finally(() => { current = null; schedule() })
      return current
    }
    queued ??= current.then(() => { queued = null; return run() })
    return queued
  }
  /** Nobody was looking when the next round was planned. */
  let unhurried = false
  function schedule(ms?: number): void {
    clearTimeout(timer)
    if (!started || stopped || state() === 'out') return
    const isBuilding = (): boolean => store.profiles().some(profile => store.claims(profile.id).some(claim => claim.deviceId === session.deviceId()))
    const wait = ms ?? Math.min(isPairing() ? PAIRING_INTERVAL_MS : deps.watched() || orders.isLinked() || isBuilding() ? SYNC_INTERVAL_MS : IDLE_INTERVAL_MS, (isIn() && orders.rhythm()) || IDLE_INTERVAL_MS, (isIn() && pictures.rhythm()) || IDLE_INTERVAL_MS)
    timer = setTimeout(() => { void run() }, wait)
    unhurried = wait > SYNC_INTERVAL_MS
    timer.unref()
  }
  const soon = (): void => { if (current && started) void run(); else schedule(SOON_MS) }
  const atOnce = (): void => { awaited = true; soon() }

  /** That a round found nothing new is not news, nor that this computer was seen; of the others, often enough for nobody to take them for gone. */
  const newsOf = (view: CloudView): string => JSON.stringify({ ...view, profiles: view.profiles.map(({ sync: { at: _, ...sync }, ...profile }) => ({ ...profile, sync })) }, function (this: { here?: boolean }, key, value: unknown) {
    return key !== 'lastSeenAt' || typeof value !== 'string' ? value : this.here ? undefined : Math.floor(Date.parse(value) / (GONE_AFTER_MS / 2))
  })
  /** Whoever is looking is told, if there is something to tell. What was done stays done if they cannot be. */
  function announce(): void {
    if (stopped) return
    try {
      const next = view(), news = newsOf(next)
      if (news === shown) return
      deps.changed(next)
      shown = news
    } catch (error) { console.error('[cloud-profiles] what changed could not be told:', error) }
  }

  // ── What is shown ────────────────────────────────────────────────────────────────────────

  const metaOf = (project: StoredProject): ProjectMeta | null => { const name = documentName(project.id, 'meta'), content = store.document(project.profileId, name)?.content ?? null; return wrongIn(name, content) === null ? content as ProjectMeta | null : null }
  /** Of a project that is only here now, none. */
  const profileOf = (projectId: string | null): string | undefined => projectId === null ? store.profiles()[0]?.id : store.projectOf(projectId)?.profileId
  function profileViews(open: ConflictView[]): ProfileView[] {
    return store.profiles().map(profile => {
      const { id } = profile, status = sync.status(id), pending = status?.pending ?? 0, name = deps.profileName(id), problem = name === null ? { code: 'no_key' as const } : status?.problem ?? failure
      const state = away || unreached.has(id) ? 'offline' : problem || open.some(({ projectId }) => profileOf(projectId) === id) ? 'attention'
        // What has just changed here is not in the cloud until a round has taken it.
        : running.has(id) || pending || sync.needsRound(id, profile) ? 'syncing' : 'synced'
      const { all: count, known } = sync.unopened(id)
      return { id, name, sync: { state, at: profile.syncedAt, pending, ...(problem ? { problem } : {}), ...(count ? { unopened: { count, known } } : {}) } }
    })
  }
  /** Who would stop, for all that is known, if the keys changed now. Those that knew only the first one have already stopped at the others. */
  function stops(): Array<{ id: string; name: string }> {
    if (!session.profiles().some(({ name, keyId }) => name !== null && keyId === null)) return []
    const { computers, keys } = session.view()
    return computers.filter(({ id, here, phone, state: listed }) => !here && !phone && listed === 'approved' && !keys?.without.some(other => other.id === id) && !said.followsKeys(id)).map(({ id, name }) => ({ id, name }))
  }
  function projectViews(): CloudProjectView[] {
    return store.projects().map(project => {
      const meta = metaOf(project)
      return { id: project.id, profileId: project.profileId, projectId: project.projectId, remote: mainOf(meta?.repositories)?.remote ?? null, name: meta?.name ?? (project.projectId && projects.describe(project.projectId)?.name) ?? '' }
    })
  }
  function builds(): CloudView['builds'] {
    const { computers } = session.view()
    return store.profiles().flatMap(profile => store.claims(profile.id).flatMap(({ id, deviceId }) => {
      const place = parseDocumentName(store.nameOf(profile.id, id) ?? ''), projectId = place && store.project(place.cloudProjectId)?.projectId
      // One that this computer was given and never asked for is nobody's.
      if (!projectId || !place.key || !deviceId || sync.isGiven(profile.id, id)) return []
      const computer = computers.find(item => item.id === deviceId), here = isOurs(deviceId), said = here || place.kind === 'chain' ? null : progressOn(deviceId, store.progressOf(profile.id, id)), progress = said && isGone(deviceId) ? { ...whatItDid(said), ...(said.asks ? { asks: said.asks } : {}) } : said
      return [{ projectId, item: place.kind === 'chain' ? { chain: place.key } : { spec: Number(place.key) }, computer: { id: deviceId, name: computer?.name ?? session.computerName(deviceId), here, lastSeenAt: computer?.lastSeenAt ?? null }, ...(progress ? { progress } : {}) }]
    }))
  }
  /** One that nobody has vouched for is only worth saying when it lasts, and when there is something it could have wanted. */
  const untrusted = (profiles: ProfileView[]): CloudView['untrusted'] => session.untrusted()
    .filter(({ why, since }) => why !== 'unknown' || (Math.abs(at() - Date.parse(since)) >= UNKNOWN_MS && profiles.some(({ name }) => name !== null)))
    .map(({ id, name, why }) => ({ id, name, why }))
  function view(): CloudView {
    const inside = isIn(), { keys, ...who } = session.view(), account = { ...who, ...(keys && { keys: { ...keys, stops: stops() } }) }
    // What two computers changed at once is of the projects of this one, and waits for the person whoever is signed in.
    if (!inside) return { enabled: true, ...account, untrusted: [], profiles: [], active: 'local', projects: [], opening: null, builds: [], orders: { ready: false, from: [], sent: [] }, conflicts: conflicts.views(), recent: [] }
    // Until the person chooses: where their projects are. A computer that has just been let in has none of its own.
    const open = conflicts.views(), profiles = profileViews(open), active = settings.get(ACTIVE) ?? (projects.ids().some(id => !store.projectOf(id)) ? 'local' : profiles[0]?.id ?? 'local')
    return { enabled: true, ...account, computers: account.computers.map(computer => { const there = orders.there(computer.id), told = notices.view(computer.id); return { ...computer, ...(there && { there }), ...(told && { notices: told }) } }), untrusted: untrusted(profiles), profiles, active: active === 'local' || active === 'all' || profiles.some(profile => profile.id === active) ? active : 'local', projects: projectViews(), opening: opener.view(), builds: builds(), orders: orders.view(), conflicts: open, recent: recent() }
  }

  // ── What the person can do ───────────────────────────────────────────────────────────────

  /** Letters typed by hand are the same whatever their case and spaces. */
  const asShown = (typed: string, shown: string | undefined): string => { const plain = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0'); return shown && plain(typed) === plain(shown) ? shown : typed }
  /** It was in, and the cloud does not take it any more: there is nobody to ask, and signing in may not be in the hands of the person. */
  const isPutOut = (): boolean => session.view().putOut === true
  const needIn = (): void => { const where = state(); if (where !== 'in') throw new CloudError(where === 'waiting' ? 'waiting' : 'signed_out') }
  async function done<T>(work: () => Promise<T> | T): Promise<T> {
    try { return await work() } catch (error) { away ||= isAway(error); throw error } finally { if (!current) noteEnd(); refreshedAt = null; announce(); atOnce() }
  }
  const asked = new Map<string, { how: string; answer: Promise<unknown> }>()
  /** The name of deleting the account among them. */
  const DELETING = 'delete account'
  /**
   * Asked again while it is under way, from another window or with a second click, it is the same action: both get its answer.
   * Asked in another way (`how`: another profile, another folder), it waits, and then it is seen what it finds.
   */
  function once<T>(action: string, work: () => Promise<T>, how = ''): Promise<T> {
    const before = asked.get(action)
    if (before) { const again = (): Promise<T> => once(action, work, how); return before.how === how ? before.answer as Promise<T> : before.answer.then(again, again) }
    const answer = done(work).finally(() => asked.delete(action))
    asked.set(action, { how, answer })
    return answer
  }
  /** Let in just now, its profiles come with the answer and not a round later. */
  async function letIn(work: Promise<void>): Promise<void> { await work; await noteNewcomer() }
  async function noteNewcomer(): Promise<void> { if (isIn() && session.profiles().length) await noteProfiles() }
  /** Written down here it is done, and the rounds take to the server what does not get there now: the view says what is pending. */
  async function orLater(work: Promise<unknown>, isDone: () => boolean): Promise<void> {
    try { await work } catch (error) { if (!isAboutSession(error) || !isDone()) throw error; away ||= isAway(error) }
  }
  /** Brings a profile up to date before deciding on it, and says why when it cannot. */
  async function inStep(profileId: string, cloudProjectId?: string): Promise<void> {
    const problem = await sync.upToDate(profileId, cloudProjectId)
    if (problem) throw refusalFor(problem)
    orders.news()
  }
  /**
   * Brings what the others published before the cloud forgets it, and says what would still be missing on this computer, by its name: the projects
   * that are not open here, whose files cannot be read or are from before, that have something which could not be put in them or a change that waits for the
   * person, and the profiles that could not be read whole. An empty name is a profile that does not open here.
   */
  async function bringAll(): Promise<string[]> {
    await session.refresh(readUntil)
    needIn()
    await noteProfiles()
    const missing = new Set<string>()
    for (const { id, name } of session.profiles()) {
      if (name !== null) await sync.sync(id)
      if (name === null || !sync.isWhole(id)) missing.add(name ?? '')
    }
    const waits = new Set(conflicts.views().map(({ projectId }) => projectId)), views = projectViews()
    for (const project of store.projects()) if (!project.projectId || !sync.isInFiles(project) || sync.problemOf(project.profileId, project.id) || waits.has(project.projectId)) missing.add(views.find(({ id }) => id === project.id)!.name)
    // Of the preferences of the app, which go in the first profile.
    if (waits.has(null)) missing.add(session.profiles()[0]?.name ?? '')
    return [...missing].sort((a, b) => a.localeCompare(b))
  }
  /**
   * Keys change over everything that was written until now, once it is here: what arrives sealed with earlier ones after that is only believed
   * by whoever already had it. A profile that cannot be brought now does not stop the others, nor whoever has to go from going.
   */
  async function overWhatThereIs(work: (read: ReadonlyMap<string, ReadUntil>) => Promise<void>): Promise<void> {
    for (let time = 1; ; time++) {
      const read = new Map<string, ReadUntil>()
      for (const { id, name } of session.profiles()) if (name !== null && session.standing(id) !== 'waiting') {
        await sync.sync(id)
        const until = readUntil(id)
        if (until) read.set(id, until)
      }
      try { return await work(read) } catch (error) {
        if (!(error instanceof CloudRefusal) || !['keys_changed', 'envelopes_missing', 'key_changed'].includes(error.code)) throw error
        if (time === KEY_TRIES) throw new CloudError('keys_busy')
        // Somebody wrote meanwhile, changed them, or has just come in.
        await session.refresh()
        needIn()
        await noteProfiles()
      }
    }
  }
  /** One of the profiles, whose way out the person chooses. */
  const inProfile = (id: string, what: string, work: () => Promise<unknown>): Promise<void> => once(`${what} ${id}`, async () => { needIn(); if (!store.profile(id)) throw new CloudError('not_found'); await work() })
  const computerNamed = (id: string): CloudView['computers'][number] | undefined => session.view().computers.find(computer => computer.id === id)
  /** Only a phone whose letters were compared here is told anything. */
  function needPhone(id: string): void {
    needIn()
    const phone = computerNamed(id)
    if (!phone?.phone) throw new CloudError('not_found')
    if (!phone.compared) throw new CloudError('not_compared')
  }

  /** One word for what it is: what the server could not do is not a no. */
  const refusalFor = (problem: SyncProblem): CloudError => problem.detail === 'not_found' ? new CloudError('not_found') : problem.code === 'server' ? new CloudError('server', problem.detail) : new CloudError('refused', problem.code)

  /** Nobody else has it: the other computer left it meanwhile, or this one has already taken it. It goes on here, which is what was asked. */
  function isFree(projectId: string, item: Buildable): boolean {
    const project = store.projectOf(projectId), local = localOf(item)
    // Another computer took it out of the cloud meanwhile, or deleted it.
    if (!project) throw new CloudError('not_found')
    if (sync.problemOf(project.profileId, project.id, local)) return false
    const document = store.document(project.profileId, documentName(project.id, local)), claim = document && store.claim(project.profileId, document.recordId)
    if (!document?.content) throw new CloudError('not_found')
    return !claim || (claim.takenFrom === null && (claim.deviceId === null || isOurs(claim.deviceId)))
  }

  // ── Which computer has each mission ──────────────────────────────────────────────────────

  const missionName = (id: string): LocalName => `mission/${id}`
  const documentOf = <T>(project: StoredProject, local: LocalName): T | undefined => (store.document(project.profileId, documentName(project.id, local))?.content ?? undefined) as T | undefined
  /**
   * One that was being brought here is this computer's from the moment the cloud has it so, whatever was closed or cut in
   * between; and in a project that is only here, none is of another computer. Signed out, everything stays as it was.
   */
  function settleMissions(): void {
    if (stopped) return
    // A mission is long to read: only one that is on its way is.
    const isOursThere = (project: StoredProject, id: string): boolean => { const stored = store.document(project.profileId, documentName(project.id, missionName(id))); return !!stored && stored.rev > 0 && !stored.owed && isOurs((stored.content as MissionDocument | null)?.home ?? '') }
    for (const { id, projectId, coming } of deps.missions.away()) {
      const project = projectId === null ? undefined : store.projectOf(projectId)
      if (!project || (coming && isOursThere(project, id))) deps.missions.arrived(id)
    }
  }
  /** The ones that the person is bringing now. */
  const bringing = new Set<string>()
  /**
   * One was asked for and it never got to the cloud, which has moved on since: that was asked of what there was then, and nobody
   * is waiting for it now. It stays where the cloud says, and the person asks again if they still want it. Called in every round,
   * before anything is published.
   */
  function giveUpOnTheWay(profileId: string): void {
    for (const { id, projectId, coming } of deps.missions.away()) {
      const project = coming && !bringing.has(id) && projectId !== null ? store.projectOf(projectId) : undefined
      const said = project?.profileId === profileId ? documentOf<MissionDocument>(project, missionName(id)) : undefined
      if (said && !isOurs(said.home)) deps.missions.giveUp(id, said.home, said.workingSince)
    }
  }
  const recordThere = (project: StoredProject, spec: number): { state?: string; title?: string } => documentOf<{ record?: object }>(project, `spec/${spec}`)?.record ?? {}
  const chainThere = (project: StoredProject, spec: number): { id: string; name: string } | undefined => store.documents(project.profileId, documentName(project.id, 'chain/')).map(({ content }) => content as unknown as { id: string; name?: string; specs?: number[] } | null).filter(chain => chain?.specs?.includes(spec)).map(chain => ({ id: chain!.id, name: chain!.name ?? '' }))[0]
  /**
   * The Specs that the computer that has a mission really builds in it. That it has the turn of one is not enough: whoever moves a
   * chain has the turns of all its Specs, and one that has not begun opens a conversation of its own when it does.
   */
  function builtThere(project: StoredProject, mission: MissionAway): number[] {
    return store.claims(project.profileId).flatMap(({ id, deviceId }) => {
      const place = deviceId === mission.computerId && !mission.coming ? parseDocumentName(store.nameOf(project.profileId, id) ?? '') : null, spec = Number(place?.key)
      return place?.kind === 'spec' && place.cloudProjectId === project.id && isBegun(recordThere(project, spec).state) && documentOf<SpecDocument>(project, place.local)?.mission === mission.id ? [spec] : []
    })
  }
  /** Its agent is in the middle of something there, as far as that can be said: of a computer that is not seen, what it was doing is not what it does. */
  function isWorkingThere(project: StoredProject, { id, computerId, coming }: MissionAway): boolean {
    return !coming && !isGone(computerId) && !!documentOf<MissionDocument>(project, missionName(id))?.workingSince
  }
  /** What comes to this computer with a mission, for the person to know before they say yes. */
  function comesWith(project: StoredProject, mission: MissionAway): ComesWithMission[] {
    const has = (local: LocalName): boolean => { const record = store.recordOf(project.profileId, documentName(project.id, local)); return !!record && store.claim(project.profileId, record.recordId)?.deviceId === mission.computerId }
    const all = new Map<string, ComesWithMission & { state: string | undefined }>()
    for (const spec of builtThere(project, mission).sort((a, b) => a - b)) {
      // Of a chain that the same computer moves comes all of it (`takeOver` in `turns.ts`): the one in hand is named.
      const found = chainThere(project, spec), chain = found && has(`chain/${found.id}`) ? found : undefined, { state, title = '' } = recordThere(project, spec), key = chain?.id ?? `${spec}`
      if (!all.has(key) || (state === 'building' && all.get(key)!.state !== state)) all.set(key, { spec, title, state, ...(chain && { chain }) })
    }
    return [...all.values()].map(({ state: _, ...one }) => one)
  }
  /** A chain that was told may be with another of its Specs by now: it is the same one that comes. */
  const wasTold = (told: readonly ToldToCome[], { spec, chain }: ComesWithMission): boolean => told.some(one => chain ? one.chain === chain.id : one.spec === spec)
  /**
   * This computer goes on with a mission. It says so in what it publishes, on top of the last thing the cloud has: when another
   * one got there first, what that one said stands. Until the cloud has it, nothing can be said in it here. With the answer lost, the rounds finish it.
   */
  async function bringMission({ id, projectId, computerId }: MissionAway, here: string): Promise<void> {
    const project = store.projectOf(projectId!)!, name = documentName(project.id, missionName(id))
    bringing.add(id)
    deps.missions.bring(id, here)
    let problem: SyncProblem | undefined, failure: unknown
    try { problem = await sync.upToDate(project.profileId, project.id, missionName(id)) } catch (error) { failure = error } finally { bringing.delete(id) }
    settleMissions()
    const after = deps.missions.find(id)
    if (after === null) return
    if (after === undefined) throw new CloudError('not_found')
    if (!after.coming) throw elsewhereNow(after.computerId)
    const said = documentOf<MissionDocument>(project, missionName(id))
    // It never left, so nobody can have seen it: here nothing has changed.
    if (!isOurs(said?.home ?? '') && !store.outbox(project.profileId)?.documents.some(document => document.name === name)) deps.missions.giveUp(id, said?.home ?? computerId, said?.workingSince)
    throw failure ?? (problem ? refusalFor(problem) : new CloudError('refused'))
  }
  function elsewhereNow(computerId: string): CloudError {
    const name = session.computerName(computerId)
    return new CloudError('mission-elsewhere', `${name || 'Another computer'} has just gone on with this mission.`, name ? [name] : [])
  }
  /**
   * Whoever goes on with a Spec goes on with its mission, as far as it can: a Spec whose mission stays there is built in another
   * one. It stays with that computer when it builds something else in it, and when its agent is working there on something else.
   */
  async function withItsMissions(projectId: string, specs: (project: StoredProject) => readonly number[], isTaken: boolean): Promise<void> {
    try {
      const project = store.projectOf(projectId), here = session.deviceId()
      if (!project || !here || !deps.missions.away().some(mission => mission.projectId === projectId)) return
      const wanted = specs(project).flatMap(spec => {
        const id = documentOf<SpecDocument>(project, `spec/${spec}`)?.mission, mission = id ? deps.missions.find(id) : null
        // What is over is nobody's, so nobody goes on with it.
        if (mission?.projectId !== projectId || !sync.builds(projectId, { spec }) || builtThere(project, mission).length) return []
        // What its agent was doing there with a Spec that was taken over is what was taken.
        return isWorkingThere(project, mission) && !(isTaken && isBegun(recordThere(project, spec).state)) ? [] : [mission]
      })
      for (const mission of new Map(wanted.map(mission => [mission.id, mission])).values()) await bringMission(mission, here).catch(notBrought)
    } catch (error) { notBrought(error) }
  }
  /** A Spec of a chain comes with the whole chain. */
  function takenWith(project: StoredProject, item: Buildable): number[] {
    const chain = 'chain' in item ? item.chain : chainThere(project, item.spec)?.id
    return ['spec' in item ? [item.spec] : [], chain ? documentOf<{ specs?: number[] }>(project, `chain/${chain}`)?.specs ?? [] : []].flat()
  }
  /** Launching a chain brings none: each of its Specs is built in a conversation of its own, also the ones that a running one goes on with. */
  function startedWith(project: StoredProject, item: Buildable): number[] {
    if ('chain' in item) return []
    const files = filesOf(project.projectId!), chain = files.chainOf(item.spec), read = <T>(local: LocalName): T | undefined => files.readOne(local, name => documentOf(project, name)) as T | undefined
    const isNext = !!chain && read<{ state?: string }>(`chain/${chain}`)?.state === 'running' && !isBegun(read<{ record?: { state?: string } }>(`spec/${item.spec}`)?.record?.state)
    return isNext ? [] : [item.spec]
  }
  /** `from`: only while that computer has it. */
  const takeOver = (projectId: string, item: Buildable, from?: string): Promise<void> => once(`take ${projectId} ${localOf(item)}`, async () => {
    needIn()
    if (!store.projectOf(projectId)) throw new CloudError('not_found')
    await takeBuild(projectId, item, from)
    await withItsMissions(projectId, project => takenWith(project, item), true)
  }, from)
  const notBrought = (error: unknown): void => { console.warn('[cloud-profiles] a mission was not brought with its Spec:', messageOf(error)) }
  /** Another computer was building it, and this one goes on with it. */
  async function takeBuild(projectId: string, item: Buildable, from?: string): Promise<void> {
    try { await sync.takeOver(projectId, item, from) } catch (error) {
      needIn()
      if (error instanceof MoreComes) throw error
      if (isFree(projectId, item)) return
      // Before asking for its turn it brings what there is: without a connection, both are refused in the same words.
      throw error instanceof CloudUnreachable ? asOwnership(error) : error
    }
  }

  let linking: Promise<unknown> = Promise.resolve()
  /** Which project is which is decided by one action at a time. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> { const mine = linking.then(work, work); linking = mine.catch(() => undefined); return mine }
  /** A project of this computer becomes one that is already in the cloud. `accepts`: the person asked to open that one, and with it what it runs. */
  async function link(id: string, projectId: string, accepts: boolean): Promise<void> {
    if (store.projectOf(projectId) || store.project(id)?.projectId) throw new CloudError('already_shared')
    try { await orLater(sync.open(id, projectId, accepts), () => store.projectOf(projectId)?.id === id) }
    catch (error) { throw error instanceof NumbersTaken ? new CloudError('numbers_taken', error.message) : error instanceof ProjectGone ? new CloudError('not_found') : error }
  }
  /** The same for two computers that put their copy of a project in the same profile at once: it is one. One that was taken out of the cloud leaves its id used. */
  function newId(profileId: string, remote: string | null | undefined, name: string): string {
    if (!remote) return randomUUID()
    for (let time = 0; ; time++) {
      const hash = createHash('sha256').update(`${profileId} ${remote} ${name.toLowerCase()} ${time}`).digest('hex'), id = [hash.slice(0, 8), hash.slice(8, 12), `8${hash.slice(13, 16)}`, `8${hash.slice(17, 20)}`, hash.slice(20, 32)].join('-')
      if (!store.project(id) && !store.recordOf(profileId, documentName(id, 'meta'))) return id
    }
  }
  function sameRepository(meta: ProjectMeta | null, remote: string | null | undefined): void {
    const expected = mainOf(meta?.repositories)?.remote
    if (expected && (!remote || !matchRepositories([{ id: 'a', name: 'a', remote: expected, primary: false }], [{ id: 'b', name: 'b', remote, primary: false }], []).length)) throw new CloudError('other_repository', expected)
  }
  async function addFolder(meta: ProjectMeta | null, folder: string, others: RepositoryFolder[], quiet: boolean): Promise<string> {
    sameRepository(meta, projects.remoteOf(folder))
    try { return projects.at(folder) ?? await projects.register(folder, meta?.name || path.basename(folder), others, quiet) } catch (error) { throw new CloudError('folder', messageOf(error)) }
  }
  async function cloneInto(meta: ProjectMeta | null, destination: string, here: RepositoryFolder[], quiet: boolean): Promise<string> {
    const main = mainOf(meta?.repositories)
    if (!main?.remote) throw new CloudError('clone_failed', 'This project has no remote repository to clone.')
    let folder: string
    try { folder = await projects.clone(main.remote, destination) } catch (error) { throw new CloudError('clone_failed', messageOf(error)) }
    // Its other repositories go beside it. One that cannot be cloned now can be added to the project later, and is recognised then: the person is told which.
    const others = [...here], names: string[] = []
    for (const { name, remote, primary } of meta!.repositories) {
      if (primary || here.some(folder => folder.name === name)) continue
      try {
        if (!remote) throw new Error('It has no remote repository to clone.')
        others.push({ name, path: await projects.clone(remote, path.join(path.dirname(folder), path.basename(remote))) })
      } catch (error) { names.push(name); console.warn(`[cloud-profiles] ${name} was not cloned:`, messageOf(error)) }
    }
    const projectId = await addFolder(meta, folder, others, quiet)
    if (names.length) note({ code: 'not_cloned', at: now().toISOString(), projectId, names })
    return projectId
  }

  const open = (id: string, from: OpenFrom, quiet = false): Promise<string> => once(`open ${id}`, async () => {
    // Of an account that is being deleted, it would be left without what it has: first it is known what becomes of it.
    await asked.get(DELETING)?.answer.catch(() => undefined)
    needIn()
    const project = store.project(id)
    if (!project) throw new CloudError('not_found')
    if (project.projectId || ('projectId' in from && store.projectOf(from.projectId))) throw new CloudError('already_shared')
    await inStep(project.profileId, id)
    // Before any folder is touched: another computer may have taken it out of the cloud.
    if (!store.project(id)) throw new CloudError('not_found')
    const meta = metaOf(project)
    let projectId: string
    if ('projectId' in from) {
      const local = projects.describe(from.projectId)
      if (!local) throw new CloudError('not_found')
      sameRepository(meta, mainOf(local.repositories)?.remote)
      projectId = from.projectId
    } else projectId = 'path' in from ? await addFolder(meta, from.path, from.others ?? [], quiet) : await cloneInto(meta, from.destination, from.others ?? [], quiet)
    await inTurn(() => link(id, projectId, true))
    return projectId
  }, JSON.stringify(from))
  /** Nobody was left to hear that it failed: it is told as what happens by itself. Tried again, only the last time counts. */
  function notOpened(id: string, why: CloudErrorCode, detail: string): void {
    const project = store.project(id), name = project && metaOf(project)?.name
    // Another computer took it out of the cloud meanwhile: there is nothing to open any more.
    if (!name) return
    settings.set(RECENT, JSON.stringify(recent().filter(notice => notice.code !== 'not_opened' || notice.name !== name)))
    note({ code: 'not_opened', at: now().toISOString(), projectId: '', name, why, detail })
    announce()
  }
  const toOpen = (project: StoredProject): CloudProject => { const meta = metaOf(project); return { id: project.id, name: meta?.name ?? '', projectId: project.projectId, repositories: meta?.repositories ?? [] } }
  /** The projects of this computer that are in no profile, with where their main repository comes from. */
  const locals = (): LocalProject[] => projects.ids().filter(id => !store.projectOf(id)).flatMap(projectId => { const local = projects.describe(projectId); return local ? [{ projectId, name: local.name, remote: mainOf(local.repositories)?.remote ?? null }] : [] })
  /** Every project of a profile at once (`open-profile.ts`). */
  const opener = createProfileOpener({
    projects: profileId => store.profile(profileId) && store.projects().filter(project => project.profileId === profileId).map(toOpen),
    unopened: () => store.projects().filter(({ projectId }) => !projectId).map(toOpen),
    locals,
    isTaken: folder => projects.at(folder) !== null,
    open: (id, from) => open(id, from, true), notOpened, folders: deps.folders, changed: announce,
  })
  /** Of the projects of a profile that are open here. */
  const openedOf = (profileId: string): OpenedProject[] => store.projects().filter(project => project.profileId === profileId).flatMap(project => {
    const { id, projectId } = project, local = projectId && projects.describe(projectId), shared = metaOf(project)?.repositories ?? []
    if (!projectId || !local) return []
    const here = matchRepositories(shared, local.repositories, store.repositories(id))
    return [{ projectId, name: local.name, unset: filesOf(projectId).unset(), repositories: shared.filter(repository => !here.some(pair => pair.sharedId === repository.id)).map(({ name }) => name) }]
  })

  /**
   * Who may work on what in a project. A project that is in no profile is only on this computer. Signed out, it is too for
   * what the person does; by itself this computer does nothing with what another one had (`buildsApart`).
   */
  function ownership(projectId: string): SpecOwnership {
    const shared = (): boolean => isShared(projectId)
    return {
      builds: item => shared() ? sync.builds(projectId, item) : sync.buildsApart(projectId, item),
      elsewhere: item => shared() ? sync.elsewhere(projectId, item) : null,
      isDelivered: item => shared() && sync.isDelivered(projectId, item),
      abandoned: item => shared() && sync.abandoned(projectId, item),
      claim: item => {
        if (shared()) return sync.claim(projectId, item).then(async turn => { await withItsMissions(projectId, project => startedWith(project, item), false); awaited = true; return turn }).finally(() => { announce(); soon() })
        sync.startApart(projectId, item)
        return LOCAL_OWNERSHIP.claim(item)
      },
      confirm: item => shared() ? sync.confirm(projectId, item) : LOCAL_OWNERSHIP.confirm(item),
      publish: () => { if (shared()) soon() },
      told: spec => shared() ? sync.told(projectId, spec) : {},
      isAtIt: spec => shared() && sync.isAtIt(projectId, spec),
    }
  }

  const isShared = (projectId: string): boolean => isIn() && store.projectOf(projectId) !== undefined

  /** What changed there comes before the person is told. It is done all the same when it does not. */
  async function broughtUp(projectId: string, sent: SentThere): Promise<SentThere> {
    const project = store.projectOf(projectId)
    if (project && sent.order.state === 'done') await inStep(project.profileId, project.id).catch(() => undefined)
    return sent
  }

  return {
    view,
    computers,
    /** Something the view is made of may be different: whoever is looking is told. */
    changed: announce,
    /** Until the first round has ended: from then on it is known what the other computers did, or that they cannot be asked. */
    start(): Promise<void> { noteEnd(); tellWhatIsNew(); started = true; return run() },
    /** After it, nothing of a round is left to write. */
    async stop(): Promise<void> {
      stopped = true
      opener.stop()
      orders.stop()
      pictures.stop()
      notices.stop()
      clearTimeout(timer)
      let limit: NodeJS.Timeout | undefined
      await Promise.race([current, new Promise(resolve => { limit = setTimeout(resolve, STOP_MS) })])
      clearTimeout(limit)
    },
    /** A window has been opened: whoever looks at it does not wait for the round of when nobody did. */
    looked(): void { if (rests.areAny() && !awaited) atOnce(); else if (unhurried && !current) schedule(SOON_MS) },
    /** Everything up to date, now. How it went is in the view, but for a server that asks to be left alone: there it is no news, and whoever asks is told. */
    sync: async (): Promise<void> => { refreshedAt = null; awaited = true; await run(); if (toWait && isIn()) throw toWait },
    /** A project was removed from this computer: the cloud and the other computers keep it. */
    projectGone(projectId: string): void {
      files.delete(projectId)
      for (const project of store.projects()) if (!project.projectId || project.projectId === projectId) sync.gone(project)
      soon()
    },
    setActive(active: string): void {
      if (active !== 'local' && active !== 'all') { needIn(); if (!store.profile(active)) throw new CloudError('not_found') }
      settings.set(ACTIVE, active)
      announce()
    },

    signIn: (): { url: string } => session.beginSignIn(deps.redirectUri),
    /** The browser is back. */
    signedIn: async (answer: { code?: string; state?: string; error?: string }): Promise<'in' | 'waiting' | 'failed'> => {
      const result = await session.finishSignIn(answer)
      if (result === 'in') await noteNewcomer()
      refreshedAt = null
      awaited = true
      announce()
      if (result !== 'failed') schedule(0)
      return result
    },
    signOut: (force: boolean): Promise<void> => once(`sign out ${force}`, async () => {
      // What is not up yet goes up first, when it can. That it could not a while ago says nothing of now.
      try {
        if (isIn()) {
          leaving = true; awaited = true
          orders.unlink()
          await run()
          // Something failed. Once on its own is no reason to leave without publishing.
          if (!force && (away || rests.areAny())) { awaited = true; await run() }
        }
        // Asked for before, that the account was deleted is known by now if it can be. Otherwise the person only signs out, unless that is not done either.
        const ended = settings.get(ENDED) ?? ''
        settings.set(ENDED, '')
        try { await session.signOut({ force }) } catch (error) { if (session.isDeleting()) settings.set(ENDED, ended); throw error }
        notices.signedOut()
      } finally { leaving = false }
    }),
    /**
     * The whole account, for every computer and phone, for good. What each computer has stays on it, and here everything goes on as only of this one. What the
     * others published goes with the cloud, so it is brought first; what still would not be here is told, and nothing is deleted until the person says that
     * they know (`without`: the names they were told). Nothing goes up on purpose: nobody would read it.
     */
    deleteAccount: (typed: string, without: readonly string[] = []): Promise<void> => once(DELETING, async () => {
      needIn()
      if (!session.offers('account')) throw away ? new CloudError('offline') : new CloudError('account_unsupported')
      if (!isAccountNamed(typed, session.view().account?.name)) throw new CloudError('name_differs')
      // Without its account, a project that is still being opened would end with nothing in it.
      if (opener.view()?.running || [...asked.keys()].some(action => action.startsWith('open '))) throw new CloudError('opening')
      const wasAsked = session.isDeleting()
      ending = true
      orders.unlink()
      try {
        // What another computer asked for and is in hand here ends first.
        await current
        await orders.idle()
        // The first time it was asked for, it was done: only its answer was lost.
        const missing = await bringAll().catch(error => { if (wasAsked && session.accountId() === null) return null; throw error })
        if (!missing) return
        if (missing.some(name => !without.includes(name))) throw new CloudError('not_all_here', '', missing)
        settings.set(ENDED, JSON.stringify(session.computerNames()))
        await session.deleteAccount()
        // A round that went on meanwhile ends before what it uses is forgotten.
        await current
      } finally { ending = false }
    }, JSON.stringify([typed, without])),
    confirmApprover: (id: string, letters: string): Promise<void> => done(() => letIn(session.confirmApprover(id, asShown(letters, session.view().approvers.find(approver => approver.id === id)?.letters)))),
    compare: (id: string, letters: string): Promise<void> => done(() => session.compare(id, asShown(letters, computerNamed(id)?.compare))),
    /** A phone is given keys that do not let it write: the profiles that still have the first one change it before. */
    approve: (id: string, letters: string): Promise<void> => done(async () => {
      const computer = computerNamed(id), read = asShown(letters, computer?.letters)
      if (!computer?.phone) return session.approve(id, read)
      if (read !== computer.letters) throw new CloudError('letters_differ')
      await overWhatThereIs(until => session.approve(id, read, until))
      await noteProfiles()
    }),
    /** What is asked between the computers of the person (`orders.ts`). */
    orders: {
      send: (request: OrderRequest): Promise<OrderView> => { needIn(); return orders.send(request).finally(announce) },
      cancel: (id: string): Promise<OrderView> => { needIn(); return orders.cancel(id).finally(announce) },
      one: (id: string): OrderView => { needIn(); return orders.one(id) },
      page: (before?: string, size?: number): { orders: OrderView[]; next: string | null } => { needIn(); return orders.page(before, size) },
      asksOf: (id: string): { asks: MissionAsk[]; last: string | null } => { needIn(); return orders.asksOf(id) },
      accept: (id: string, on: boolean): void => { needIn(); orders.accept(id, on); announce(); atOnce() },
      /** Until nothing that came is in hand. */
      idle: async () => { await orders.idle(); await pictures.idle() },
    },
    /** A picture of a mission that another computer has. In words, why it cannot be seen. */
    async pictureElsewhere(projectId: string, mission: string, which: WhichPicture, size: PictureSize): Promise<Seen | { why: WhyNotSeen }> {
      try { return await picturesElsewhere.see(projectId, mission, which, size) } catch (error) { return { why: whyNotSeen(error) } }
    },
    /** The mission is deleted here for good. */
    forgetPictures: (mission: string): void => deps.seenPictures.clear(mission),
    /** What this computer tells a phone while its app is closed (`notices.ts`). */
    notices: {
      /** Whether it does. The phone has its own switch: this one is of this computer. */
      send(id: string, on: boolean): void { needPhone(id); notices.send(id, on); announce(); atOnce() },
      /** A test, now: how it went. */
      test: async (id: string): Promise<{ how: NoticeEnd }> => { needPhone(id); return notices.test(id) },
    },
    /** The version of Specrails of another computer, as it said it last. Null: one from before it was said. */
    versionOf: said.versionOf,
    renameComputer: (id: string, name: string): Promise<void> => done(() => session.renameDevice(id, name)),
    /** A computer or a phone. Where the server knows how to, the keys of the profiles change with it. */
    removeComputer: (id: string): Promise<void> => once(`remove ${id}`, async () => {
      needIn()
      // From the moment the person says it, whatever becomes of the rest: nothing more is done for it here, also of what it had asked and still waits.
      orders.accept(id, false)
      // One that waits was given nothing.
      const removed = computerNamed(id), changes = !!session.view().keys && removed?.state !== 'pending'
      try { await (changes ? overWhatThereIs(read => session.removeDevice(id, read)) : session.removeDevice(id)) } catch (error) {
        throw error instanceof CloudRefusal && error.code === 'only_key' ? new CloudError('only_key_there', session.computerName(id)) : error
      }
      if (!isIn()) return
      orders.forgetStrangers()
      if (removed?.state === 'approved' && !removed.phone) notices.removed()
      await noteProfiles()
    }),
    /** Other keys, for the computers and phones that are in and whose letters were compared here. `profileId`: only of that one, from the ones that this computer has. */
    changeKeys: (profileId?: string): Promise<void> => once(`change keys ${profileId ?? ''}`, async () => {
      needIn()
      if (!session.view().keys) throw new CloudError('keys_unsupported')
      if (profileId !== undefined && !store.profile(profileId)) throw new CloudError('not_found')
      await overWhatThereIs(read => session.changeKeys(read, profileId))
      await noteProfiles()
    }),
    /** What somebody wrote with earlier keys and this computer never had is not waited for any more. */
    goOnWithout: (profileId: string): Promise<void> => inProfile(profileId, 'go on', () => sync.goOnWithout(profileId)),
    /** What this computer has goes up again where the cloud has something that does not open. */
    writeOver: (profileId: string): Promise<void> => inProfile(profileId, 'write over', () => sync.writeOver(profileId)),
    createRecovery: (): Promise<string> => done(() => { needIn(); return session.createRecovery() }),
    recoveryKept: (code: string): Promise<void> => done(() => { needIn(); return session.recoveryKept(code) }),
    useRecovery: (code: string): Promise<void> => done(() => letIn(session.useRecovery(code))),

    createProfile: (name: string): Promise<string> => done(async () => { needIn(); const id = await session.createProfile(name); await noteProfiles(); return id }),
    renameProfile: (id: string, name: string): Promise<void> => done(() => { needIn(); return session.renameProfile(id, name) }),
    deleteProfile: (id: string): Promise<void> => once(`delete ${id}`, async () => {
      needIn()
      if (!store.profile(id)) throw new CloudError('not_found')
      // Who is building in it now. One that cannot be read can still be deleted.
      await sync.sync(id)
      const holder = store.claims(id).find(({ deviceId }) => deviceId !== null && !isOurs(deviceId))?.deviceId
      if (holder) { const computer = session.computerName(holder); throw new OwnershipError('built-elsewhere', `${computer || 'Another computer'} is building something of this profile.`, [computer]) }
      deleting.add(id)
      await session.deleteProfile(id)
      await forget(id, false)
    }),

    /**
     * A local project goes to a profile. When another computer already put it there, it becomes that one. A repository may have several
     * projects, and two that were put together cannot be taken apart: with a doubt it is another one, and the person can still open it as the other.
     */
    share: (projectId: string, profileId: string): Promise<string> => once(`share ${projectId}`, async () => {
      needIn()
      const local = projects.describe(projectId)
      if (!local || !store.profile(profileId)) throw new CloudError('not_found')
      if (store.projectOf(projectId)) throw new CloudError('already_shared')
      await inStep(profileId)
      const id = await inTurn(async () => {
        if (store.projectOf(projectId)) throw new CloudError('already_shared')
        const unopened = store.projects().filter(project => project.profileId === profileId && !project.projectId).map(toOpen), here = locals()
        const twin = unopened.find(project => twinOf(project, here, unopened)?.projectId === projectId)
        if (twin) { await link(twin.id, projectId, false); return twin.id }
        const id = newId(profileId, mainOf(local.repositories)?.remote, local.name)
        store.saveProject({ id, profileId, projectId, adopt: true })
        return id
      })
      announce()
      await orLater(sync.sync(profileId), () => true)
      return id
    }, profileId),
    open,
    /** What opening a whole profile would do, with this folder for its copies. */
    planOpening: (profileId: string, folder: string): Promise<OpeningPlan> => { needIn(); return opener.plan(profileId, folder) },
    /** Begins to open every project of a profile. How it goes is in the view. */
    openProfile(profileId: string, folder: string): void { needIn(); opener.start(profileId, folder) },
    closeOpening(profileId: string): void { opener.close(profileId) },
    missing: async (profileId: string, again = false): Promise<MissingView> => {
      needIn()
      if (!store.profile(profileId)) throw new CloudError('not_found')
      return whatIsMissing(openedOf(profileId), deps.equipment, again)
    },
    notOpened,
    /** What is no longer in the cloud is already left. */
    leave: (id: string): Promise<void> => once(`leave ${id}`, async () => {
      needIn()
      const project = store.project(id)
      if (!project) return
      // Whatever is known of the cloud, which may be of a while ago. Not a whole round: that one takes what is asked of this computer, and it could begin in the project that is being left.
      await sync.sync(project.profileId).catch(() => undefined)
      await sync.leave(id)
      settleMissions()
    }),
    remove: (id: string): Promise<void> => once(`remove ${id}`, async () => {
      needIn()
      const profileId = store.project(id)?.profileId
      try { await orLater(sync.erase(id), () => !store.project(id)) } catch (error) {
        needIn()
        // It went with its whole profile, which the server no longer has.
        if (profileId && sync.problemOf(profileId)?.detail !== 'not_found') throw error
      } finally { settleMissions() }
    }),

    /** The conflict is read when its turn comes: one that was already settled needs nothing more. `by`: the person, and from where they chose. */
    resolve: (id: string, keep: 'in-force' | 'other', by: ChangeAuthor = PERSON): Promise<void> => done(async () => {
      const conflict = store.conflict(id)
      if (!conflict) return
      try { await sync.alone(profileOf(conflict.projectId) ?? '', () => conflicts.decide(id, keep, by)) } catch (error) { throw error instanceof NoPlace ? new CloudError('cannot_choose', error.message) : error }
    }),
    takeOver,
    /** What going on here with that mission would bring besides it, as this computer knows it now. Nothing is asked of the network. */
    comesWithMission(id: string): ComesWithMission[] {
      if (!isPutOut()) needIn()
      const mission = deps.missions.find(id), project = mission?.projectId ? store.projectOf(mission.projectId) : undefined
      if (mission === undefined) throw new CloudError('not_found')
      // Without the account a Spec is taken from nobody: the person starts it here when they want (`startApart` in `turns.ts`).
      if (isPutOut()) return []
      return mission && project ? comesWith(project, mission) : []
    },
    /** A mission that begins on another computer, with what the person wrote here. It is here too by the time this is answered, if it could come. */
    startThere: ({ to, projectId, text, ...engine }: { to: string; projectId: string; text: string; provider?: string; model?: string; effort?: string }): Promise<SentThere> => done(async () => {
      needIn()
      return broughtUp(projectId, sentThere(await orders.carry(to, projectId, 'specrails_missions', { action: 'create', message: text, ...engine, options: { waitMs: 0 } })))
    }),
    /** Another computer goes on with a mission: with all that was said in it here until now. */
    sendThere: (id: string, { to, projectId, confirm }: { to: string; projectId: string; confirm?: string }): Promise<SentThere> => done(async () => {
      needIn()
      const project = store.projectOf(projectId)
      if (!project || deps.missions.find(id) === undefined) throw new CloudError('not_found')
      await inStep(project.profileId, project.id)
      return broughtUp(projectId, sentThere(await orders.carry(to, projectId, 'specrails_projects', { action: 'profiles', ref: `mission:${id}`, options: { op: 'continue_mission' }, ...(confirm ? { confirm } : {}) })))
    }),
    /** What is scheduled on another computer, looked at or changed from here (`domain/schedule-there.ts`). What is to be given an hour there leaves this one first. */
    async scheduleThere(to: string, ask: ScheduleAsk): Promise<ScheduleSaid | { no: NoAnswer; why?: string }> {
      needIn()
      const isNew = ask.path === '/items' && ask.method === 'POST'
      if (isNew) for (const id of projectsOf(ask)) { const project = store.projectOf(id); if (project) await inStep(project.profileId, project.id) }
      const said = await orders.schedule(to, ask)
      if (isNew && !('no' in said) && said.status < 400) {
        const { goes } = (said.answer ?? {}) as { goes?: ScheduledThere[] }
        if (Array.isArray(goes) && goes.length) deps.scheduledThere?.(goes.map(({ projectId, what }) => ({ projectId, what })))
      }
      return said
    },
    /** Another computer is working in that mission, or building a Spec in it, as far as it is seen: of one that is gone nobody waits for the end. */
    isMissionLive(id: string): boolean {
      const mission = deps.missions.find(id), project = mission?.projectId && isShared(mission.projectId) ? store.projectOf(mission.projectId) : undefined
      return !!mission && !!project && !isGone(mission.computerId) && (isWorkingThere(project, mission) || builtThere(project, mission).some(spec => recordThere(project, spec).state === 'building'))
    },
    /** The person goes on here with a mission of another computer, and with what is being built in it there. `told`: what they know that comes with it. */
    continueMission: (id: string, told: readonly ToldToCome[] = []): Promise<void> => once(`mission ${id}`, async () => {
      const known = deps.missions.find(id)
      if (known === null) return
      // As with a Spec: from here on it is this computer's. If it is let in again, that is what it says, and what both said is kept.
      if (known && isPutOut()) return deps.missions.arrived(id)
      needIn()
      /** Still of another computer. A project that is only here has none. */
      const find = (): MissionAway | null => { settleMissions(); const mission = deps.missions.find(id); if (mission === undefined) throw new CloudError('not_found'); return mission }
      const asked = find()
      if (!asked) return
      const project = store.projectOf(asked.projectId!)!
      await inStep(project.profileId, project.id)
      // What it builds comes first: with the mission here, nobody would go on with it there.
      for (let mission = find(); mission; mission = find()) {
        // Only now is it known what that is: it may have begun after the person was asked, or before anything of it had arrived here.
        const comes = comesWith(project, mission), [next, ...others] = comes, computer = session.computerName(mission.computerId)
        if (!next) break
        if (comes.some(one => !wasTold(told, one))) throw new MoreComes(comes, computer)
        // Asked for as it was told: a Spec that joined a chain a moment ago is told again.
        try { await takeBuild(asked.projectId!, next.chain ? { chain: next.chain.id } : { spec: next.spec }) } catch (error) { throw error instanceof MoreComes ? new MoreComes([...error.comes, ...others], computer) : error }
      }
      const mission = find()
      if (mission) await bringMission(mission, session.deviceId()!)
    }, JSON.stringify(told)),

    ownership,
    /** A project of this computer that is in the cloud, while somebody is signed in. */
    isShared,
    /** It is in the cloud, and nobody is signed in to say what of it is of this computer. */
    isSignedOut: (projectId: string): boolean => !isIn() && store.projectOf(projectId) !== undefined,
    /** What the cloud has of one, of one kind, for whoever only shows it. */
    documentsOf(projectId: string, kind: DocumentKind): Array<{ local: LocalName; content: Json }> {
      const project = isShared(projectId) ? store.projectOf(projectId) : undefined
      return project ? store.documents(project.profileId, documentName(project.id, `${kind}/`)).flatMap(({ name, content }) => { const place = parseDocumentName(name); return place ? [{ local: place.local, content }] : [] }) : []
    },
  }
}
