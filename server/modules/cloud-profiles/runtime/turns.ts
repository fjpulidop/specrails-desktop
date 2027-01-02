/**
 * Whose turn it is: who may build each Spec and move each chain of a cloud project.
 *
 * Each document has its own turn, a claim on the server with the id of its record. Nothing else covers it: a chain that is
 * launched takes its own turn and the one of each Spec it still has to build, so its next Spec goes on without a connection.
 *
 * Nothing here depends on having been told. What another computer took is found by looking at what is under way here, and
 * what the person is taking from another one is written down before it is asked for: every round finishes it.
 *
 * The server says who has a turn, and it could say anything. So a turn is this computer's only if this computer asked for it,
 * which is written down before asking (`asked`): one that is handed out by itself starts nothing here, and is given back.
 */
import { OwnershipError, refuseElsewhere, type Buildable, type ToldOfSpec } from '../../specs/domain/spec-ownership'
import { totalProgress, whatItDid } from '../../specs/domain/spec-progress'
import type { ProfileCipher } from '../domain/encryption'
import { documentName, lastWriter, parseDocumentName, type CloudNotice, type LocalName } from '../domain/contract'
import { CloudRefusal, CloudUnreachable, isToWait, type CloudApi, type CloudKeys, type ProjectFiles, type WireClaim } from '../ports'
import { itemOf, localOf, messageOf, shortName, type CloudDocuments, type OpenProject } from './documents'
import { MoreComes } from './refusal'
import type { CloudStore, StoredClaim, StoredProject } from './store'

/** For how long whoever asks for something by its old number is told the new one. */
const RENUMBERED_MS = 60_000

export interface TurnsDeps {
  api: CloudApi
  store: CloudStore
  keys: CloudKeys
  documents: CloudDocuments
  holders: Holders
  /** Another computer took what was being built here: its agents must stop. */
  taken: (projectId: string, item: Buildable, computer: string) => void
  /** This computer has just taken it from another one: what nobody is building any more waits for the person. It may be asked twice. Until it answers, `builds` is false for what was taken and true for what was already this computer's. */
  tookOver: (projectId: string, item: Buildable, computer: string) => void
  notice: (notice: CloudNotice) => void
  computerName: (deviceId: string) => string
  /** It has not been seen for a while (`GONE_AFTER_MS`). */
  isGone: (deviceId: string) => boolean
  /** It wrote something then, by the clock of the server, and may still be doing what it says there. */
  isAtIt: (deviceId: string, wroteAt: number) => boolean
  /** It is not in the account any more, which is not the same: one that is gone may be back. */
  hasLeft: (deviceId: string) => boolean
  now: () => Date
  inOrder: <T>(profileId: string, work: () => Promise<T>) => Promise<T>
  /** Brings and publishes what there is, and refuses if that project or that document is not in step after it. */
  settle: (profileId: string, cloudProjectId: string, local: LocalName) => Promise<void>
  /** Something is to be done in the next round. */
  again: (profileId: string) => void
}

export type Holders = ReturnType<typeof createHolders>
/** Who has what, as this computer last heard. */
export function createHolders(store: CloudStore, keys: CloudKeys, formerly: () => string[]) {
  /** Also under the identity it had before signing in again. */
  const isOurs = (deviceId: string): boolean => deviceId === keys.deviceId() || formerly().includes(deviceId)
  /** Whether this computer asked for it. What it held when that began to be written down, and was not giving back, counts as asked. Null: nobody had it then, and it is not known. */
  const askedFor = (claim: StoredClaim | undefined): boolean | null => !claim ? false : claim.asked ?? (claim.takenFrom !== null || (claim.deviceId ? isOurs(claim.deviceId) && !claim.leaving : null))
  /** This computer has it, and nothing is left to do before it can be relied on. */
  const isHere = (claim: StoredClaim | undefined): claim is StoredClaim => !!claim?.deviceId && isOurs(claim.deviceId) && askedFor(claim) === true && claim.takenFrom === null && !claim.leaving
  return {
    isOurs,
    askedFor,
    /** The server says that it is this computer's, and here nobody asked for it or it is being given back: it counts as nobody's. */
    isGiven: (claim: StoredClaim | undefined): boolean => !!claim?.deviceId && isOurs(claim.deviceId) && (askedFor(claim) !== true || claim.leaving),
    /**
     * Whether this computer goes on by itself with a chain that nobody has. `id`: of its record, or none when the cloud has never had it.
     * That one of its Specs is built here says it only while the chain has not begun: this computer may build that one alone, and another one the chain.
     */
    isStartedHere(profileId: string, id: string | undefined, { here, moves }: { here: boolean; moves: boolean }): boolean {
      const asked = id === undefined ? null : askedFor(store.claim(profileId, id))
      return asked === true || (here && (!moves || asked === null)) || (id === undefined && moves)
    },
    isHere: (profileId: string, id: string): boolean => isHere(store.claim(profileId, id)),
    /** And the server knows it as this computer's. */
    isFirm: (profileId: string, id: string | undefined): boolean => { const claim = id ? store.claim(profileId, id) : undefined; return isHere(claim) && claim.deviceId === keys.deviceId() },
    /** What the server gave with the turn, which goes with what is written. Also while something of it is left to do here: without it the server refuses it, as any other's. */
    epochOf: (profileId: string, id: string): number | undefined => { const claim = store.claim(profileId, id); return claim?.deviceId === keys.deviceId() ? claim.epoch : undefined },
    elsewhere: (profileId: string, id: string): string | null => { const deviceId = store.claim(profileId, id)?.deviceId; return deviceId && !isOurs(deviceId) ? deviceId : null },
  }
}

/** A refusal that is about who this computer is, or no answer, or that this is no moment to ask: it is everybody's, not of what was being done. */
export const isAboutSession = (error: unknown): boolean => error instanceof CloudUnreachable || (error instanceof CloudRefusal && (error.status === 401 || ['not_invited', 'blocked', 'device_pending'].includes(error.code) || isToWait(error)))
/** In the words of whoever builds. */
export const asOwnership = (error: unknown): unknown => error instanceof CloudUnreachable ? new OwnershipError('cloud-offline', 'Specrails Cloud cannot be reached. In a cloud profile, starting and delivering need it, so that two computers never build the same thing.')
  : isToWait(error) ? new OwnershipError('cloud-slow-down', 'Too much has been asked of Specrails Cloud in a short time. Try again in a moment.')
  : error instanceof CloudRefusal ? new OwnershipError('cloud-not-ready', error.code === 'rewound' ? 'Specrails Cloud has just gone back to an earlier copy of itself: look at it again before repeating this.' : `Specrails Cloud refused it: ${error.code}.`) : error

type Known = { name?: string; specs?: number[]; state?: string; record?: { state?: string; title?: string } } | null | undefined
const isOver = (state: string | undefined): boolean => state === 'closed' || state === 'discarded'
/** Somebody has worked on that Spec, and it is not over. */
export const isBegun = (state: string | undefined): boolean => state === 'building' || state === 'stopped' || state === 'delivered'

export function createTurns(deps: TurnsDeps) {
  const { api, store, keys, documents, holders } = deps
  const { isFirm, elsewhere } = holders
  /** What is about to start, one for each who is starting something, with all the turns it needs: until it is seen under way, or already over, or whoever it was gives up. `given`: they know that they may start. */
  const starts = new Set<{ project: string; asked: LocalName; needs: Set<string>; given: boolean }>()
  const isStarting = (id: string): boolean => [...starts].some(({ needs }) => needs.has(id))
  const nameOf = (deviceId: string): string => (deviceId && deps.computerName(deviceId)) || 'Another computer'
  const recordId = (project: StoredProject, local: LocalName): string | undefined => store.recordOf(project.profileId, documentName(project.id, local))?.recordId
  const contentOf = (source: ProjectFiles, project: StoredProject, local: LocalName): Known => source.readOne(local, documents.known(project)) as Known
  /** It is under way, or it already was and is over. A chain, once it is launched: one of its Specs may be under way before. */
  const hasStarted = (source: ProjectFiles, project: StoredProject, local: LocalName): boolean => {
    const content = contentOf(source, project, local)
    return !content || (local.startsWith('chain/') ? content.state !== 'draft' : isOver(content.record?.state) || documents.underWay(source, project).some(one => one.local === local))
  }
  /** Whoever started them needs nothing kept any more: that they are under way is what keeps their turns. */
  const dropStarted = (source: ProjectFiles, project: StoredProject): void => { for (const start of starts) if (start.given && start.project === project.id && hasStarted(source, project, start.asked)) starts.delete(start) }
  const chainOf = (source: ProjectFiles, local: LocalName): LocalName | null => { const item = itemOf(local), chain = item && 'spec' in item ? source.chainOf(item.spec) : null; return chain && `chain/${chain}` }
  /** A Spec that nobody has begun, of a chain that another computer has: it is for whoever has the chain. */
  const waitsForAnother = (source: ProjectFiles, project: StoredProject, local: LocalName): boolean => { const chain = chainOf(source, local), id = chain && recordId(project, chain); return !!id && elsewhere(project.profileId, id) !== null && !isBegun(contentOf(source, project, local)?.record?.state) }

  // ── What the server says ─────────────────────────────────────────────────────────────────

  /**
   * Who holds what now. One this computer had, or was taking, and somebody else took is written down as lost until what it was
   * doing here stops. What is not as it was known is `fresh`: the next feed has to have it. Else it was said by a server that had
   * gone back and is again where this computer knows it, and nothing else would ever correct it. `writer`: who wrote last the document of one that is free again.
   */
  function heard(profileId: string, claims: readonly WireClaim[], { writer = () => undefined }: { writer?: (id: string) => string | undefined } = {}): void {
    for (const claim of claims) store.transaction(() => {
      const before = store.claim(profileId, claim.id), is = !!claim.device && holders.isOurs(claim.device), asked = holders.askedFor(before)
      // Free, it is still wanted here if it was: the server may have gone back to before it was given, and this round asks for it again (`claimUnderWay`).
      store.saveClaim(profileId, { id: claim.id, deviceId: claim.device, epoch: claim.epoch, asked: claim.device ? is && asked === true : asked }, !!before?.fresh || claim.device !== (before?.deviceId ?? null) || claim.epoch !== (before?.epoch ?? 0))
      const was = !!before && asked === true && ((!!before.deviceId && holders.isOurs(before.deviceId)) || (before.takenFrom !== null && claim.epoch > before.epoch))
      if (is) store.noteLost(profileId, claim.id, null)
      else if (was && (claim.device || claim.epoch > before!.epoch)) store.noteLost(profileId, claim.id, claim.device ?? writer(claim.id) ?? '')
    })
  }
  /** The server said no to something about a turn, and how it stands. */
  function refused(profileId: string, id: string, error: unknown): void {
    if (!(error instanceof CloudRefusal) || !['claimed', 'claim_changed', 'not_found'].includes(error.code)) throw error
    heard(profileId, (error.details.claims as WireClaim[] | undefined) ?? [{ id, device: null, epoch: 0 }])
  }
  /** A yes is that very turn, and this computer. Anything else is not an answer. */
  function granted(profileId: string, id: string, claim: WireClaim): true {
    if (claim.id !== id || claim.device !== keys.deviceId()) throw new CloudUnreachable('another turn than the one that was asked for')
    heard(profileId, [claim])
    return true
  }
  async function acquire(profileId: string, id: string): Promise<boolean> {
    store.noteAsked(profileId, id, true)
    try { return granted(profileId, id, await api.acquire(profileId, id)) } catch (error) { refused(profileId, id, error); return false }
  }
  /** Whoever takes it for the person has written it down before (`noteTaking`). */
  async function takeFrom(profileId: string, claim: StoredClaim): Promise<boolean> {
    try { return granted(profileId, claim.id, await api.takeover(profileId, claim.id, claim.epoch)) } catch (error) { refused(profileId, claim.id, error); return false }
  }
  /** What the person was taking is not coming: from here on it counts for nothing, whatever the server says later. */
  function giveUpTaking(profileId: string, id: string): void { store.noteTaking(profileId, id, null); store.noteAsked(profileId, id, false) }
  async function release(profileId: string, { id, epoch }: StoredClaim): Promise<void> {
    // From the moment it is asked, and until there is an answer, it may be somebody else's.
    store.noteLeaving(profileId, id)
    try { await api.release(profileId, id, epoch); store.saveClaim(profileId, { id, deviceId: null, epoch, asked: false }, true) } catch (error) { refused(profileId, id, error) }
  }

  // ── In every round ───────────────────────────────────────────────────────────────────────

  /** What this computer held before it signed in again is still its own: to go on with, or to be given back like any other. Whether it had asked for it stays as it was. */
  async function takeBack(profileId: string): Promise<void> {
    for (const claim of store.claims(profileId)) if (claim.deviceId !== keys.deviceId() && holders.isOurs(claim.deviceId!)) await takeFrom(profileId, claim)
  }

  /** What is under way here and another computer has is stopped here, whatever the way it was lost. */
  function tellLosses(profileId: string): void {
    for (const project of documents.open(profileId)) documents.within(project, source => {
      const under = documents.underWay(source, project), gone = new Map<LocalName, string>()
      const specsOf = (local: LocalName): LocalName[] => local.startsWith('chain/') ? (contentOf(source, project, local)?.specs ?? []).map(id => `spec/${id}`) : [], isHere = (local: LocalName): boolean => under.some(one => one.here && one.local === local)
      for (const { local, here } of under) {
        const id = recordId(project, local), claim = id ? store.claim(profileId, id) : undefined, holder = id ? elsewhere(profileId, id) : null
        // A chain with only finished Specs here is not being built here.
        if (claim && (claim.lostTo !== null || (holder && here && (!local.startsWith('chain/') || specsOf(local).some(isHere))))) gone.set(local, holder ?? claim.lostTo ?? '')
      }
      const tell = (local: LocalName, all: LocalName[]): void => {
        const holder = gone.get(local)!, item = itemOf(local)!, note = (to: string | null): void => { for (const name of all) store.noteLost(profileId, recordId(project, name)!, to) }
        // Written down until all of it is done: once its agents have stopped, nothing else says that it was being built here.
        note(holder)
        deps.taken(project.projectId, item, nameOf(holder))
        if (documents.underWay(source, project).some(one => one.here && all.includes(one.local))) throw new Error(`${shortName(local)} could not be stopped`)
        const kept = all.reduce((sum, name) => { gone.delete(name); return sum + documents.putBack(source, project, name) }, 0)
        store.transaction(() => { deps.notice({ code: 'taken', at: deps.now().toISOString(), projectId: project.projectId, item, computer: nameOf(holder), ...(kept ? { kept } : {}) }); note(null) })
      }
      for (const local of [...gone.keys()].filter(name => name.startsWith('chain/'))) {
        const specs = specsOf(local)
        // A Spec of it that is still this computer's goes on: only what was lost stops.
        if (!specs.some(name => isHere(name) && !gone.has(name))) tell(local, [local, ...specs.filter(name => gone.has(name))])
        else gone.delete(local)
      }
      for (const local of [...gone.keys()]) tell(local, [local])
    })
    for (const { id, lostTo } of store.unfinishedClaims(profileId)) {
      const place = parseDocumentName(store.nameOf(profileId, id) ?? '')
      if (lostTo !== null && !(place && documents.trouble(profileId).has(place.cloudProjectId))) store.noteLost(profileId, id, null)
    }
  }

  /** Finishes what the person was taking from another computer. True: something was taken just now, so what it published until then has to be brought first. */
  async function finishTaking(profileId: string): Promise<boolean> {
    let more = false
    const mine: Array<{ project: OpenProject; local: LocalName; claim: StoredClaim }> = []
    for (const { id } of store.unfinishedClaims(profileId)) {
      const claim = store.claim(profileId, id)
      if (!claim || claim.takenFrom === null) continue
      // It never got to the server, or another computer was faster.
      if (claim.deviceId !== keys.deviceId()) { giveUpTaking(profileId, claim.id); continue }
      const place = parseDocumentName(store.nameOf(profileId, claim.id) ?? ''), project = documents.open(profileId).find(({ id }) => id === place?.cloudProjectId)
      // Its project was taken out of the cloud meanwhile: there is nothing to put in order, now or later.
      if (place && !store.project(place.cloudProjectId)) store.noteTaking(profileId, claim.id, null)
      if (!place || !project) continue
      const members = documents.within(project, source => {
        const under = new Set(documents.underWay(source, project).map(({ local }) => local))
        return place.kind === 'chain' ? (contentOf(source, project, place.local)?.specs ?? []).map(spec => ({ id: recordId(project, `spec/${spec}`), begun: under.has(`spec/${spec}`) })) : []
      })
      if (!members) continue
      for (const { id, begun } of members) if (id) {
        const other = store.claim(profileId, id), theirs = !!claim.takenFrom && other?.deviceId === claim.takenFrom
        // Nobody had the chain, nor what is under way in it: it comes too, and that is what the person asked for.
        if (!theirs && (claim.takenFrom || !begun || (other?.deviceId && !holders.isGiven(other)))) continue
        // Each one is finished by itself, should the chain go away meanwhile.
        store.noteTaking(profileId, id, claim.takenFrom)
        if (theirs ? await takeFrom(profileId, other!) : await acquire(profileId, id)) more = true
        else { giveUpTaking(profileId, id); store.noteLost(profileId, id, null) }
      }
      mine.push({ project, local: place.local, claim })
    }
    if (more) return true
    // Chains first: putting one in order is putting its Specs in order.
    for (const { project, local, claim } of [...mine].sort((a, b) => Number(b.local.startsWith('chain/')) - Number(a.local.startsWith('chain/')))) documents.within(project, source => {
      const isReady = (name: LocalName): boolean => !!store.recordOf(profileId, documentName(project.id, name))?.applied && !documents.trouble(profileId).has(documentName(project.id, name))
      // What it published last is not in the files yet.
      if (store.claim(profileId, claim.id)?.takenFrom === null || !isReady(local)) return
      const under = documents.underWay(source, project), specs = local.startsWith('chain/') ? (contentOf(source, project, local)?.specs ?? []).map((spec): LocalName => `spec/${spec}`) : [local]
      const settled = (spec: LocalName): void => { const id = recordId(project, spec); if (id && store.claim(profileId, id)?.deviceId === keys.deviceId()) store.noteTaking(profileId, id, null) }
      // One that is being built here was started since it was asked for, as when the project was only on this computer for a while: it goes on, and what is left waits until it has its turn (`claimUnderWay`).
      const own = specs.filter(spec => under.some(one => one.here && one.local === spec))
      own.forEach(settled)
      if (own.some(spec => !holders.isHere(profileId, recordId(project, spec) ?? ''))) return
      if (store.claim(profileId, claim.id)?.takenFrom !== null && under.some(one => one.local === local)) {
        const name = documentName(project.id, local)
        try { deps.tookOver(project.projectId, itemOf(local)!, nameOf(claim.takenFrom!)) } catch (error) { documents.trouble(profileId).set(name, { code: 'local', detail: `${documents.labelOf(name)}: ${messageOf(error)}` }); return }
        for (const spec of specs) if (isReady(spec)) settled(spec)
      }
      store.noteTaking(profileId, claim.id, null)
    })
    return false
  }

  /** Takes the free turns of what is under way here, also the ones that the server says are this computer's and were not asked for. False: one of them has just gone to another computer. */
  async function claimUnderWay(profileId: string, cipher: ProfileCipher): Promise<boolean> {
    let all = true
    for (const project of documents.open(profileId)) {
      const found = documents.within(project, source => {
        dropStarted(source, project)
        return documents.underWay(source, project).map(({ local, here }) => {
          const content = contentOf(source, project, local), state = content?.record?.state ?? content?.state
          return { local, here, chain: chainOf(source, local), specs: content?.specs ?? [], begun: state === 'building' || state === 'stopped', waits: state === 'delivered', moves: state === 'running' || state === 'held', done: state === 'done' }
        })
      })
      if (!found) continue
      const ids = new Map(await Promise.all([...new Set(found.flatMap(({ local, chain }) => [local, ...(chain ? [chain] : [])]))].map(async local => [local, await cipher.id(documentName(project.id, local))] as const)))
      const isMine = (local: LocalName): boolean => isFirm(profileId, ids.get(local)), isFree = (local: LocalName): boolean => { const claim = store.claim(profileId, ids.get(local)!); return !claim?.deviceId || holders.isGiven(claim) }
      const take = async (wanted: typeof found): Promise<void> => { for (const { local } of wanted) if (isFree(local)) { store.nameClaim(profileId, ids.get(local)!, documentName(project.id, local)); all = await acquire(profileId, ids.get(local)!) && all } }
      const chains = found.filter(({ local }) => local.startsWith('chain/')), specs = found.filter(({ local }) => local.startsWith('spec/'))
      // Launched here without a connection, also before anything of it has begun, or its first Spec was.
      await take(chains.filter(({ local, here, moves }) => project.adopt || holders.isStartedHere(profileId, recordId(project, local), { here, moves })))
      // The Specs that a chain has still to build go with it: one that another computer began and nobody has waits for it, or for the person. Somebody has to watch the pull request of one that is delivered: whoever sees it first.
      await take(specs.filter(({ here, chain, begun, waits }) => here || project.adopt || (chain && !begun && isMine(chain)) || (waits && !(chain && ids.has(chain) && !isFree(chain)))))
      // Only once it is over: one that has not begun would go on here, and this computer is only watching what another one delivered.
      await take(chains.filter(({ done, specs: members }) => done && members.some(id => ids.has(`spec/${id}`) && isMine(`spec/${id}`))))
      if (project.adopt && found.every(({ local }) => !isFree(local))) store.setAdopted(project.id)
      // What was asked for and is not this computer's by now counts for nothing: given later, it would be a turn that nobody asked for then.
      for (const claim of store.allClaims(profileId)) {
        const asked = !!claim.deviceId && holders.isOurs(claim.deviceId) && holders.askedFor(claim) === true
        if (claim.asked !== asked && parseDocumentName(store.nameOf(profileId, claim.id) ?? '')?.cloudProjectId === project.id) store.noteAsked(profileId, claim.id, asked)
      }
    }
    return all
  }

  /** Gives back what was not asked for, and what is no longer needed, as soon as what was done with it is published. Not of a project that is closed here, or that cannot be read: it may still be being built. `unsent`: the documents that could not be published. */
  async function giveBack(profileId: string, unsent: ReadonlySet<string>): Promise<void> {
    /** What is needed of each project. Read again after each wait: a project of hundreds of Specs is not read for each turn, and one that was waited for is not out of date. */
    const needed = new Map<string, Set<LocalName> | undefined>()
    const isNeeded = (project: StoredProject, local: LocalName): boolean => {
      if (!needed.has(project.id)) {
        const open = documents.open(profileId).find(({ id }) => id === project.id)
        needed.set(project.id, open && documents.within(open, source => new Set(documents.underWay(source, open).filter(({ local: name, here }) => here || !waitsForAnother(source, open, name)).map(({ local: name }) => name))))
      }
      return needed.get(project.id)?.has(local) !== false
    }
    for (const claim of store.claims(profileId)) {
      if (claim.deviceId !== keys.deviceId() || claim.takenFrom !== null) continue
      const name = store.nameOf(profileId, claim.id), place = parseDocumentName(name ?? '')
      if (!name || !place || unsent.has(name) || isStarting(claim.id)) continue
      const project = store.project(place.cloudProjectId)
      if (project && !holders.isGiven(claim) && (store.recordOf(profileId, name)?.applied === false || isNeeded(project, place.local))) continue
      await release(profileId, claim)
      needed.clear()
    }
  }

  // ── For whoever builds (see `specs/domain/spec-ownership.ts`) ────────────────────────────

  /** The turn of something in a project of this computer. Null: only this computer has it. */
  function turnOf(projectId: string, item: Buildable): { project: OpenProject; local: LocalName; id: string | undefined; claim: StoredClaim | undefined } | null {
    const project = store.projectOf(projectId), local = localOf(item)
    if (!project) return null
    const record = store.recordOf(project.profileId, documentName(project.id, local))
    // Under a number that is something else's in the cloud, what is here is only here.
    if (record?.applied === false && reading({ ...project, projectId }, source => documents.isStranger(source, project, local), () => false)) return null
    return { project: { ...project, projectId }, local, id: record?.recordId, claim: record && store.claim(project.profileId, record.recordId) }
  }
  /** What has to be this computer's to start it: itself and, of a chain, every Spec that is not over. */
  function neededFor(source: ProjectFiles, project: StoredProject, local: LocalName): LocalName[] {
    const specs = local.startsWith('chain/') ? contentOf(source, project, local)?.specs ?? [] : [], stranger = specs.find(id => documents.isStranger(source, project, `spec/${id}`))
    if (stranger !== undefined) throw new OwnershipError('cloud-not-ready', `Spec #${stranger} of this chain is another one in the cloud: the one here is under way, and takes another number when it is over.`)
    return [local, ...specs.map(id => `spec/${id}`).filter(name => { const content = contentOf(source, project, name); return !!content && !isOver(content.record?.state) })]
  }
  /** Outside a round: what goes wrong is only of whoever asked. */
  function reading<T>(project: OpenProject, work: (source: ProjectFiles) => T, otherwise: (error: unknown) => T): T { try { return work(documents.filesOf(project)) } catch (error) { return otherwise(error) } }
  const files = <T>(project: OpenProject, work: (source: ProjectFiles) => T): T => reading(project, work, error => { throw error instanceof OwnershipError ? error : new OwnershipError('cloud-not-ready', `The files of this project cannot be used: ${messageOf(error)}`) })
  function refuseHeld(holder: string, asked: LocalName, local: LocalName): never {
    const computer = nameOf(holder), spec = local.replace('spec/', '')
    throw asked === local ? new OwnershipError('built-elsewhere', `${computer} is already building it.`, [computer]) : new OwnershipError('built-elsewhere', `${computer} is building Spec #${spec} of this chain.`, [computer, spec])
  }

  /** The other computer that has something of a project of this one. */
  function whoElseHas(projectId: string, item: Buildable): string | null { const turn = turnOf(projectId, item); return turn?.id ? elsewhere(turn.project.profileId, turn.id) : null }

  const ownership = {
    builds(projectId: string, item: Buildable): boolean { const turn = turnOf(projectId, item); return !turn || (!!turn.id && holders.isHere(turn.project.profileId, turn.id)) },
    elsewhere(projectId: string, item: Buildable): string | null { const holder = whoElseHas(projectId, item); return holder ? nameOf(holder) : null },
    isDelivered(projectId: string, item: Buildable): boolean {
      const turn = turnOf(projectId, item), content = turn && reading(turn.project, source => contentOf(source, turn.project, turn.local), () => null)
      return 'spec' in item ? content?.record?.state === 'delivered' : content?.state === 'done'
    },
    abandoned(projectId: string, item: Buildable): boolean { const holder = whoElseHas(projectId, item); return !!holder && deps.hasLeft(holder) },
    told(projectId: string, spec: number): ToldOfSpec {
      const turn = turnOf(projectId, { spec })
      if (!turn?.id) return {}
      const { project: { profileId }, id } = turn, holder = elsewhere(profileId, id), parts = Object.entries(store.progressOf(profileId, id))
      const others = parts.filter(([computer]) => holder ? computer !== holder : !holders.isOurs(computer)).map(([, part]) => part)
      const there = parts.find(([computer]) => computer === holder)?.[1] ?? null, gone = !!holder && deps.isGone(holder)
      return { ...(holder ? { there: there && gone ? whatItDid(there) : there } : {}), ...(gone ? { gone } : {}), ...(others.length ? { others: totalProgress(others) } : {}) }
    },
    isAtIt(projectId: string, spec: number): boolean {
      const turn = turnOf(projectId, { spec }), document = turn?.id ? store.documentByRecord(turn.project.profileId, turn.id) : undefined, writer = document && lastWriter(document.writes)
      return !!writer && !holders.isOurs(writer) && deps.isAtIt(writer, document.changedAt)
    },

    async claim(projectId: string, item: Buildable): Promise<{ abandon(): void }> {
      const turn = turnOf(projectId, item)
      if (!turn) return { abandon: () => {} }
      const { project, local } = turn, { profileId } = project, start = { project: project.id, asked: local, needs: new Set<string>(), given: false }
      const abandon = (): void => { starts.delete(start); deps.again(profileId) }
      const refuseEarlier = (): void => {
        const earlier = files(project, source => source.earlierWork(item))
        if (earlier) throw new OwnershipError('earlier-work-elsewhere', `Spec #${earlier.number}, which goes before it, was built on another computer and is not merged yet${earlier.prUrl ? ` (${earlier.prUrl})` : ''}. Merge it first: this one starts from it.`, [String(earlier.number), earlier.prUrl])
      }
      // The next Spec of a chain that is already this computer's: nobody else can have changed it, so it goes on without a connection.
      // What an earlier start had, no round has seen under way yet, and whoever takes that start back asks here first: it would never be given back.
      const needed = files(project, source => { dropStarted(source, project); return neededFor(source, project, local) }).map(name => recordId(project, name))
      if (needed.every((id): id is string => isFirm(profileId, id))) { refuseEarlier(); starts.add(Object.assign(start, { needs: new Set(needed), given: true })); return { abandon } }
      return deps.inOrder(profileId, async () => {
        const taken: string[] = []
        try {
          // Not to be given back by the round that comes now.
          start.needs = new Set(needed.filter(id => id !== undefined)); starts.add(start)
          await deps.settle(profileId, project.id, local)
          const other = documents.renamed.get(`${projectId}/${local}`)
          if (other && Math.abs(deps.now().getTime() - other.at) < RENUMBERED_MS) { documents.renamed.delete(`${projectId}/${local}`); throw new OwnershipError('renumbered', `Another computer had already used that number: this one is now ${shortName(other.to)}. Start it again.`, [other.to.split('/')[1]]) }
          for (let settled = false; !settled;) {
            settled = true
            for (const name of files(project, source => neededFor(source, project, local))) {
              const id = recordId(project, name)
              if (!id) throw new OwnershipError('cloud-not-ready', `${shortName(name)} is not in the cloud yet.`)
              start.needs.add(id)
              if (isFirm(profileId, id)) continue
              const { asked = false } = store.claim(profileId, id) ?? {}
              // The start has failed, so nothing is waited for: if the server did give it, it is given back.
              if (!await acquire(profileId, id).catch(error => { store.noteAsked(profileId, id, asked); throw error })) refuseHeld(elsewhere(profileId, id) ?? '', local, name)
              taken.push(id); settled = false
            }
            // The latest, now that nobody else can change it: a chain may have more Specs than it had.
            if (!settled) await deps.settle(profileId, project.id, local)
          }
          refuseEarlier()
        } catch (error) {
          abandon()
          // All of it or nothing. What cannot be given back now, the next round does.
          for (const id of taken) { const claim = store.claim(profileId, id); if (claim && isFirm(profileId, id) && !isStarting(id)) await release(profileId, claim).catch(() => undefined) }
          throw asOwnership(error)
        }
        start.given = true
        return { abandon }
      })
    },

    async confirm(projectId: string, item: Buildable): Promise<void> {
      /** Asked of the server. What it answers is kept, also when it is not what was expected. */
      const asked = async (): Promise<boolean> => {
        const turn = turnOf(projectId, item)
        if (!turn) return true
        const { project: { profileId }, id, claim } = turn
        refuseElsewhere({ elsewhere: one => ownership.elsewhere(projectId, one), isDelivered: one => ownership.isDelivered(projectId, one) }, item)
        if (!id || !claim || !isFirm(profileId, id)) return false
        const now = await api.claim(profileId, id) ?? { id, device: null, epoch: 0 }
        if (now.device === claim.deviceId && now.epoch === claim.epoch) return true
        heard(profileId, [now])
        return false
      }
      const profileId = store.projectOf(projectId)?.profileId
      try {
        if (!profileId || await asked()) return
        // The server may have gone back to a copy from before it was taken: what is under way here takes its turn again.
        const project = store.projectOf(projectId)!
        await deps.inOrder(profileId, () => deps.settle(profileId, project.id, localOf(item)))
        if (await asked()) return
      } catch (error) { throw asOwnership(error) }
      throw new OwnershipError('cloud-not-ready', 'This computer does not have its turn: nobody is building it.')
    },

    /**
     * The person takes what another computer was building, or what nobody has. A Spec of a chain that the same computer has comes
     * with the whole chain, so that is what has to be asked for: named alone, that was not known, and nothing is taken.
     * `expected`: the computer that had it for whoever asks from far away. With another one, nothing is taken.
     */
    takeOver(projectId: string, item: Buildable, expected?: string): Promise<void> {
      const linked = store.projectOf(projectId)
      if (!linked) throw new OwnershipError('cloud-not-ready', 'This project is only on this computer.')
      const project = { ...linked, projectId }, { profileId } = project, local = localOf(item)
      return deps.inOrder(profileId, async () => {
        // Asked to wait before or after it asks for the turn, the person is told the same.
        await deps.settle(profileId, project.id, local).catch(error => { throw isToWait(error) ? asOwnership(error) : error })
        const id = recordId(project, local), claim = id ? store.claim(profileId, id) : undefined, from = id ? elsewhere(profileId, id) : null, isTaken = !!claim?.deviceId && !holders.isGiven(claim)
        const { under, chain } = files(project, source => {
          const all = documents.underWay(source, project).map(one => one.local), name = chainOf(source, local), isWhole = !!name && all.includes(name) && (store.claim(profileId, recordId(project, name) ?? '')?.deviceId ?? null) === (claim?.deviceId ?? null)
          return { under: all.includes(local), chain: isWhole ? { id: name.replace('chain/', ''), name: contentOf(source, project, name)?.name ?? '', title: contentOf(source, project, local)?.record?.title ?? '' } : null }
        })
        if (expected !== undefined && from !== null && from !== expected) throw new OwnershipError('built-elsewhere', `${nameOf(from)} has it now.`, [nameOf(from)])
        // What is this computer's already is not taken from anybody.
        if (chain && 'spec' in item && (from || !isTaken)) throw new MoreComes([{ spec: item.spec, title: chain.title, chain: { id: chain.id, name: chain.name } }], from ? nameOf(from) : '')
        if (!id || (!from && (isTaken || !under))) throw new OwnershipError('cloud-not-ready', 'No other computer is building it.')
        // Written down first: with the answer lost, or closed here, the rounds finish it.
        store.noteTaking(profileId, id, from ?? '')
        try {
          if (!(from ? await takeFrom(profileId, claim!) : await acquire(profileId, id))) {
            giveUpTaking(profileId, id)
            store.noteLost(profileId, id, null)
            const now = elsewhere(profileId, id)
            throw now ? new OwnershipError('built-elsewhere', `${nameOf(now)} has just taken it.`, [nameOf(now)]) : new OwnershipError('cloud-not-ready', 'It has just changed on the other computer: look at it again.')
          }
          await deps.settle(profileId, project.id, local)
        } catch (error) { throw asOwnership(error) }
        const after = elsewhere(profileId, id)
        if (after) throw new OwnershipError('built-elsewhere', `${nameOf(after)} has just taken it.`, [nameOf(after)])
      })
    },

    /**
     * Signed out, whether this computer goes on with it by itself: not with what another one had when it was last seen, nor with what the
     * person was only taking from it. Of a chain, the server saying that nobody had it is not enough: another computer may be building it.
     */
    buildsApart(projectId: string, item: Buildable): boolean {
      const turn = turnOf(projectId, item), claim = turn?.claim
      if (claim?.deviceId && !holders.isGiven(claim)) return holders.isOurs(claim.deviceId) && claim.takenFrom === null
      if (!turn?.id || 'spec' in item) return true
      const { project, local, id } = turn
      return reading(project, source => {
        const here = documents.underWay(source, project).some(one => one.here && one.local === local), state = contentOf(source, project, local)?.state
        return holders.isStartedHere(project.profileId, id, { here, moves: state === 'running' || state === 'held' })
      }, () => false)
    },

    /** Signed out, the person starts what another computer had when it was last seen: from here on it is this computer's, until the server is asked again. */
    startApart(projectId: string, item: Buildable): void {
      const project = store.projectOf(projectId)
      if (!project) return
      const { profileId } = project
      const asked = localOf(item), names = reading({ ...project, projectId }, source => {
        // Launching a chain does not start the Spec that was being built there: it is still to be put in order, or to be started here.
        const under = documents.underWay(source, project), isTheirs = (name: LocalName): boolean => contentOf(source, project, name)?.record?.state === 'building' && !under.some(one => one.here && one.local === name)
        // The first Spec of a chain that nobody has launched puts the chain under way.
        const chain = chainOf(source, asked), chainId = chain && recordId(project, chain), begins = !!chainId && !elsewhere(profileId, chainId) && contentOf(source, project, chain!)?.state === 'draft'
        return [...neededFor(source, project, asked).filter(name => name === asked || !isTheirs(name)), ...(begins ? [chain!] : [])]
      }, () => [asked])
      store.transaction(() => {
        for (const name of names) {
          const id = recordId(project, name), claim = id ? store.claim(profileId, id) : undefined
          if (!id) continue
          // The person was taking it: started here, there is nothing left to put in order.
          if (claim && claim.takenFrom !== null) store.noteTaking(profileId, id, null)
          if (claim?.deviceId && !holders.isOurs(claim.deviceId)) store.saveClaim(profileId, { id, deviceId: null, epoch: claim.epoch, asked: true })
          else store.noteAsked(profileId, id, true)
        }
        store.readWhole(profileId)
      })
    },
  }

  return { heard, takeBack, tellLosses, finishTaking, claimUnderWay, giveBack, ownership }
}
