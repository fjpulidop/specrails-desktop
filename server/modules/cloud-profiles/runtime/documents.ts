/**
 * The documents of this computer: what its files say now, and making them have what the cloud has.
 *
 * A failure is of one thing. A project whose files cannot be used, or a document that cannot be put in them, is noted as a
 * trouble and waits by itself: it is neither published nor overwritten until it can be. What the files are about to lose is
 * written down before they lose it, so stopping anywhere and doing it again gives the same result.
 */
import type { Buildable } from '../../specs/domain/spec-ownership'
import { isGoingOn, leavingSaid, whatItDid, type SpecProgress } from '../../specs/domain/spec-progress'
import { PREFERENCES_NAME, documentName, parseDocumentName, prefixesOf, type CloudNotice, type DocumentKind, type Json, type JsonObject, type LocalName, type MergeResult, type MissionDocument, type SpecDocument, type SyncProblem } from '../domain/contract'
import { asIfNotLeft, leftAlone } from '../domain/left-alone'
import { chainsWithoutRepeats, mergeDocument, sameContent, takeTheirs } from '../domain/merge'
import { wrongIn } from '../domain/shapes'
import type { CloudKeys, ProjectFiles } from '../ports'
import { isComputerDocument } from './computer-documents'
import type { CloudStore, StoredDocument, StoredProject, Writes } from './store'

const NOTHING_DONE: SpecProgress = { workedMs: 0, spentUsd: null, turns: 0 }

export type OpenProject = StoredProject & { projectId: string }
/** A document as its record brings it. */
export interface Arrived { name: string; content: Json; recordId: string; rev: number; changedAt: number; device: string; writes: Writes; /** As in `SealedContent`. */ out?: true }
/** What is about to enter, all of it at once. */
export interface Coming { name: string; content: Json; rev: number; changedAt: number }
/** What a document should be in the cloud, and what is known of it there. */
export interface Desired { name: string; content: Json; stored: StoredDocument | undefined }

export interface DocumentsDeps {
  store: CloudStore
  keys: CloudKeys
  /** What this computer says of itself in that profile (`computer-documents.ts`). */
  computer: (profileId: string) => Array<{ name: string; content: Json }>
  files: (projectId: string) => ProjectFiles
  preferences: { read(): JsonObject; write(content: JsonObject): void }
  notice: (notice: CloudNotice) => void
  computerName: (deviceId: string) => string
  /** The computer that holds it, when it is another one. */
  elsewhere: (profileId: string, recordId: string) => string | null
  /** This computer has its turn, so nobody else can have changed it. */
  isHere: (profileId: string, recordId: string) => boolean
  /** Of a chain that nobody has: this computer goes on with it (`Holders`). */
  isStartedHere: (profileId: string, recordId: string | undefined, chain: { here: boolean; moves: boolean }) => boolean
  /** This computer, also under the identity it had before signing in again. */
  isOurs: (deviceId: string) => boolean
  now: () => Date
}

/** Lets the rest of the app have its turn when a long piece of work has done this many things, or held it for this long: some are a line and some a mission of a whole day. */
const AT_ONCE = 50, HELD_MS = 25
export function breather(): () => Promise<void> {
  let since = performance.now(), done = 0
  return async () => {
    if (done++ < AT_ONCE && performance.now() - since < HELD_MS) return
    await new Promise(next => setImmediate(next))
    since = performance.now(); done = 1
  }
}
/** A deleted document and one that never was are the same thing for whoever compares contents. */
export const orNull = (content: Json | undefined): Json => content ?? null
export const localOf = (item: Buildable): LocalName => 'chain' in item ? `chain/${item.chain}` : `spec/${item.spec}`
export const itemOf = (local: LocalName): Buildable | null => { const [kind, key] = local.split('/'); return kind === 'spec' ? { spec: Number(key) } : kind === 'chain' ? { chain: key! } : null }
export const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
export const isMission = ({ name }: { name: string }): boolean => name.startsWith('mission/')
export const isHistory = ({ name }: { name: string }): boolean => name.startsWith('history/')
/** How a person knows it: `#15`, `K1`, `settings`. */
export const shortName = (local: LocalName): string => local.replace('spec/', '#').replace('chain/', '')
/** Of what a project is: somebody took it out of the cloud. */
export const isTakenOut = ({ name, content }: { name: string; content: Json }): boolean => content === null && parseDocumentName(name)?.kind === 'meta'
/** The marks of something that comes from both. */
export const together = (some: Writes, others: Writes): Writes => ({ ...some, ...Object.fromEntries(Object.entries(others).map(([device, mark]) => [device, Math.max(mark, some[device] ?? 0)])) })
/** What it and the files last had in common. */
const groundOf = (stored: StoredDocument | undefined): Json | undefined => stored?.applied ? stored.content : stored?.ground
/** When it was created says which one it is: a copy of the project that was apart for a while has the same ones. */
const createdAt = (content: Json): unknown => { const { card, createdAt: at } = (content ?? {}) as { card?: JsonObject; createdAt?: Json }; return card ? card.created_at : at }
/** They have the same name and are two different things. A name that was deleted stays used. */
export const isAnother = (mine: Json, content: Json): boolean => content === null || createdAt(mine) !== createdAt(content)
/** The same thing under two names: somebody had to give it another one. */
const isTwin = (mine: Json, content: Json): boolean => { const called = (side: Json): unknown => { const { card, name } = (side ?? {}) as { card?: JsonObject; name?: Json }; return card ? card.title : name }; return !isAnother(mine, content) && called(mine) === called(content) }
/** What a project is comes before what is in it, and a chain after the Specs it names, which may be given other numbers. The Specs that make others take another number go first: what names a number after that means the new one. The histories of the Specs and the missions, many and long, make nothing wait: they are the last. */
export const inOrderOfNeed = <T extends { name: string }>(documents: T[], takesAPlace: (document: T) => boolean = () => false): T[] => { const rank = (document: T): number => document.name.endsWith('/meta') ? 0 : /\/chain\/K\d+$/.test(document.name) ? 3 : isMission(document) ? 6 : isHistory(document) ? 5 : document.name.startsWith('spend/') ? 4 : takesAPlace(document) ? 1 : 2; return [...documents].sort((a, b) => rank(a) - rank(b)) }

type Titled = { record?: { title?: string }; card?: { title?: string }; name?: string; title?: string | null } | null | undefined
/** What a person calls a Spec, a chain or a mission. */
export const titleIn = (content: Json | undefined): string | undefined => { const { record, card, name, title } = (typeof content === 'object' ? content as Titled : null) ?? {}; return record?.title || card?.title || name || title || undefined }
/** What a person calls a mission. One that nobody has written in has no title: it is known by when it was opened. */
export const missionTitle = (content: Json | undefined): string => { const { title, createdAt } = (content ?? {}) as { title?: string | null; createdAt?: string }; return title || createdAt || '' }

export type CloudDocuments = ReturnType<typeof createDocuments>
export function createDocuments(deps: DocumentsDeps) {
  const { store, keys } = deps
  const at = (): string => deps.now().toISOString()
  /** By profile, what waits and why: by the id of a cloud project, or the name of a document. */
  const troubles = new Map<string, Map<string, SyncProblem>>()
  function trouble(profileId: string): Map<string, SyncProblem> { const known = troubles.get(profileId) ?? new Map<string, SyncProblem>(); troubles.set(profileId, known); return known }
  /** What got another name since the process started: whoever was looking at the old one is told. */
  const renamed = new Map<string, { to: LocalName; at: number }>()

  const open = (profileId: string): OpenProject[] => store.projects().filter((project): project is OpenProject => project.profileId === profileId && project.projectId !== null)
  /** The app's own preferences live in one profile only, the same for every computer. */
  const keepsPreferences = (profileId: string): boolean => store.profiles()[0]?.id === profileId
  const titleOf = (project: StoredProject): string => (store.document(project.profileId, documentName(project.id, 'meta'))?.content as { name?: string } | null | undefined)?.name ?? project.projectId ?? ''
  const known = (project: StoredProject) => (local: LocalName): Json | undefined => groundOf(store.document(project.profileId, documentName(project.id, local)))
  /** What a document is called in a problem: its project's name first. */
  function labelOf(name: string): string { const place = parseDocumentName(name), project = place && store.project(place.cloudProjectId); return place ? `${project ? `${titleOf(project)} ` : ''}${place.kind === 'mission' ? missionTitle(project ? store.document(project.profileId, name)?.content : undefined) : shortName(place.local)}` : name }

  /** The files of a project. Throws when they cannot be used now. */
  function filesOf(project: OpenProject): ProjectFiles {
    const source = deps.files(project.projectId), revision = source.revision(), seen = store.project(project.id)?.revision ?? 0
    // A board that was lost or replaced by an older copy is not a board whose cards were deleted: that would delete them everywhere.
    if (revision < seen) throw new Error('its board went back to an earlier copy')
    if (revision > seen) store.setRevision(project.id, revision)
    return source
  }
  /** Does something with the files of a project in a round, if they can be used. Undefined: they cannot, and that is noted for the rest of the round. */
  function within<T>(project: OpenProject, work: (source: ProjectFiles) => T): T | undefined {
    const wrong = trouble(project.profileId)
    if (wrong.has(project.id)) return undefined
    try { return work(filesOf(project)) } catch (error) { wrong.set(project.id, { code: 'local', detail: `${titleOf(project)}: ${messageOf(error)}` }); return undefined }
  }

  // ── What the files say ───────────────────────────────────────────────────────────────────

  function readProject(project: OpenProject): Desired[] {
    return within(project, source => {
      const stored = new Map(store.documents(project.profileId, ...prefixesOf(project.id)).map(document => [parseDocumentName(document.name)?.local, document]))
      const versions = new Map([...stored].flatMap(([local, { rev, changedAt, applied }]) => local ? [[local, `${rev}:${changedAt}:${applied}`]] : []))
      const documents = source.read(local => groundOf(stored.get(local)), versions)
      for (const [local, content] of documents) {
        if (!local.startsWith('spec/')) continue
        // Nothing in the app removes the record of a Spec: if it is gone, its folder was lost.
        const before = groundOf(stored.get(local)) as unknown as SpecDocument | null | undefined
        if (before?.record && !(content as unknown as SpecDocument).record) { source.write(local, before as unknown as Json); documents.set(local, before as unknown as Json) }
      }
      const desired = [...documents].map(([local, content]): Desired => ({ name: documentName(project.id, local), content, stored: stored.get(local) }))
      // What the cloud and this computer had, and is no longer here, was deleted here.
      for (const [local, document] of stored) if (local && itemOf(local) && document.applied && document.content !== null && !documents.has(local)) desired.push({ name: document.name, content: null, stored: document })
      return desired
    }) ?? []
  }
  /** Everything of a profile that this computer has. Of a project that is not open, or cannot be read, nothing. */
  function readAll(profileId: string): Desired[] {
    const others = [...keys.trustDocuments(profileId), ...deps.computer(profileId), ...(keepsPreferences(profileId) ? [{ name: PREFERENCES_NAME, content: deps.preferences.read() as Json }] : [])]
    return [...others.map(document => ({ ...document, stored: store.document(profileId, document.name) })), ...open(profileId).flatMap(readProject)]
  }
  /** Changes when anything of a profile may have changed here. */
  function standing(profileId: string): string {
    const print = ({ projectId }: OpenProject): string => { try { return deps.files(projectId).fingerprint() } catch (error) { return messageOf(error) } }
    return JSON.stringify([keys.trustDocuments(profileId), deps.computer(profileId), keepsPreferences(profileId) && deps.preferences.read(), open(profileId).map(project => [project.id, print(project)])])
  }

  // ── Making them have what arrives ────────────────────────────────────────────────────────

  /** What has not the shape of what it says it is does not enter anywhere (`shapes.ts`). */
  const isUsable = ({ name, content }: Pick<Coming, 'name' | 'content'>): boolean => wrongIn(name, content) === null
  /**
   * What is said here of what has no number (what a project is, its settings), when nothing of it is known from the cloud: it is taken for
   * what both had in common, so that it does not go up over what could not be used. Undefined: it cannot be known.
   */
  function saidHere(profileId: string, name: string): Json | undefined {
    if (name === PREFERENCES_NAME) return keepsPreferences(profileId) ? deps.preferences.read() : undefined
    const place = parseDocumentName(name), project = open(profileId).find(({ id }) => id === place?.cloudProjectId)
    return place && project && !place.key ? within(project, source => source.readOne(place.local, () => undefined)) : undefined
  }
  /**
   * It cannot be used: none of it is written down, the person is told and everything else goes on. What this computer and the cloud had
   * in common goes on being that, over the new revision: it is not published by itself again, and what is changed here from now on is.
   * A Spec, a chain or a mission that was never here is as one that was deleted: its number is of something, and nothing of here takes it.
   */
  function leaveOut(profileId: string, { name, recordId, rev, changedAt, content, writes }: Omit<Arrived, 'device'>): void {
    const before = store.document(profileId, name), place = parseDocumentName(name), title = titleIn(before && isUsable(before) ? before.content : null)
    console.warn(`[cloud-profiles] ${name} has not the shape it should (${wrongIn(name, content)}), so it is not used`)
    // One that a newer Specrails wrote has no name that a person knows here.
    if (place || name === PREFERENCES_NAME) deps.notice({ code: 'unusable', at: at(), projectId: (place && store.project(place.cloudProjectId)?.projectId) ?? '', computer: lastWriter(writes), items: [{ kind: place?.kind ?? 'preferences', ...(place?.key ? { key: place.key } : {}), ...(title ? { title } : {}) }] })
    // What is kept is not what that record says: it is not to be sealed again as if it were, nor this written over it.
    store.saveAside(profileId, { recordId, rev, changedAt, why: 'shape' })
    const keep = (known: Pick<StoredDocument, 'content' | 'applied' | 'ground' | 'owed'>): void => store.saveDocument(profileId, { ...known, name, recordId, rev, changedAt, writes, fresh: true })
    if (before && (before.applied || isUsable(before))) return keep(before)
    // It was waiting to enter since before anybody looked at its shape: what the files have is what there was until then.
    if (before?.ground !== undefined) return keep({ content: before.ground, applied: true, owed: false })
    const here = saidHere(profileId, name)
    if (here !== undefined) return keep({ content: here, applied: true, owed: false })
    // Without what it is, a project would be one that was deleted. Until somebody says it well, this computer does not know of it.
    if (place?.kind !== 'meta') keep({ content: null, applied: false, owed: false })
  }
  /** The same with what is known of a project since before anybody looked at the shape of what arrives. */
  function leaveOutUnusable(profileId: string, cloudProjectId: string): void {
    for (const document of store.documents(profileId, ...prefixesOf(cloudProjectId))) if (!document.applied && !isUsable(document)) leaveOut(profileId, document)
  }

  /** By cloud project, the Specs and chains here that are under a name the cloud does not know, or no longer, or is about to use for something else. */
  const misplaced = new Map<string, Set<LocalName>>()
  /** By profile, the chains that went with a Spec of theirs to its new number: the same numbers in what comes are not the same Specs. */
  const followers = new Map<string, Set<string>>()
  /** Before all of that enters. */
  function expect(profileId: string, coming: readonly Coming[]): void {
    followers.set(profileId, new Set())
    const next = new Map(coming.filter(isUsable).map(({ name, content }) => [name, content]))
    if (coming.length) for (const project of open(profileId)) within(project, source => {
      const isMisplaced = (local: LocalName): boolean => {
        const name = documentName(project.id, local), record = store.recordOf(profileId, name)
        // What enters under its name: now, or as soon as it can.
        const content = next.has(name) ? next.get(name) : record?.rev && !record.applied ? store.document(profileId, name)?.content : undefined
        if (content === undefined) return !record?.rev
        const mine = source.readOne(local, () => undefined)
        return mine !== undefined && isAnother(mine, content)
      }
      misplaced.set(project.id, new Set(source.names().filter(local => itemOf(local) !== null && isMisplaced(local))))
    })
  }
  /** What enters has the number of something else of here. A deletion does not take it: what was there may be coming under another one. */
  const takesAPlace = ({ name, content }: Coming): boolean => { const place = parseDocumentName(name); return content !== null && !!place && !!misplaced.get(place.cloudProjectId)?.has(place.local) }
  /** The number or the chain id is of something else in the cloud: this computer's takes the next free one. */
  function makeRoom(source: ProjectFiles, project: OpenProject, local: LocalName, coming: readonly Coming[]): void {
    const [kind, key] = local.split('/') as ['spec' | 'chain', string], { profileId } = project
    const number = (name: LocalName): number => { const [place, id] = name.split('/'); return place === kind ? Number(id!.replace(/^K/, '')) : 0 }
    const used = [...source.names(), ...[...store.documents(profileId, documentName(project.id, `${kind}/`)), ...coming].flatMap(({ name }) => { const place = parseDocumentName(name); return place?.cloudProjectId === project.id ? [place.local] : [] })]
    const to: LocalName = `${kind}/${kind === 'chain' ? 'K' : ''}${Math.max(0, ...used.map(number)) + 1}`
    // A chain that came from the cloud means what the cloud has under that number. When that was this one, until the server went back
    // and somebody used the number again, it goes with it; when this one was only waiting for a number, the renaming must not take it along.
    // Nor what has entered just before this one: whoever wrote it had the new one there (a Spec that needs another, both new).
    const naming = kind === 'spec' ? store.documentsNaming(profileId, documentName(project.id, ''), Number(key)) : [], before = store.document(profileId, documentName(project.id, local)), mine = source.readOne(local, () => undefined)
    const wasThere = !!before && mine !== undefined && !isAnother(mine, before.content)
    const follows = ({ name, rev, changedAt }: StoredDocument): boolean => wasThere && !coming.some(other => other.name === name && other.rev === rev && other.changedAt === changedAt)
    for (const document of naming) if (follows(document)) followers.get(profileId)?.add(document.name)
    const asItCame = naming.filter(document => !follows(document)).map(document => ({ local: parseDocumentName(document.name)!.local, content: document.content })).filter(other => other.local !== local && sameContent(orNull(source.readOne(other.local, known(project))), other.content))
    if (!source.rename(local, to)) throw new Error(`${shortName(local)} could not be given another number`)
    for (const other of asItCame) if (!sameContent(orNull(source.readOne(other.local, known(project))), other.content)) source.write(other.local, other.content)
    noteRenamed(project, local, to)
    misplaced.get(project.id)?.add(to)
  }
  function noteRenamed(project: OpenProject, from: LocalName, to: LocalName): void {
    const { projectId } = project, when = deps.now().getTime(), [kind, key] = from.split('/') as ['spec' | 'chain', string]
    store.moveConflicts(projectId, from, to)
    for (const [before, after] of renamed) if (before.startsWith(`${projectId}/`) && after.to === from) renamed.set(before, { to, at: when })
    renamed.set(`${projectId}/${from}`, { to, at: when })
    misplaced.get(project.id)?.delete(from)
    deps.notice({ code: 'renumbered', at: at(), projectId, kind, from: key, to: to.split('/')[1]! })
  }
  /** It is here under another number: another computer had to give it this one. */
  function takeItsNumber(source: ProjectFiles, project: OpenProject, local: LocalName, content: Json): Json | undefined {
    for (const other of misplaced.get(project.id) ?? []) {
      const mine = other.split('/')[0] === local.split('/')[0] ? source.readOne(other, () => undefined) : undefined
      if (mine === undefined || !isTwin(mine, content) || !source.rename(other, local)) continue
      noteRenamed(project, other, local)
      return source.readOne(local, () => undefined)
    }
    return undefined
  }

  /** The name of the other computer that wrote last. Each one says it of itself, sealed with the content: who the server says that brought it is not proof of anything. */
  const lastWriter = (writes: Writes): string => { const [last] = Object.entries(writes).filter(([computer]) => !deps.isOurs(computer)).sort(([, a], [, b]) => b - a); return last ? deps.computerName(last[0]) : '' }
  /** What is here stands whole, and what the cloud has different is told. */
  function takeMine(kind: DocumentKind, mine: Json, theirs: Json): MergeResult {
    const { conflicts } = takeTheirs(kind, mine, theirs, mine)
    return { content: mine, conflicts: conflicts.map(conflict => ({ ...conflict, kept: 'mine', mine: conflict.theirs, theirs: conflict.mine })) }
  }
  /**
   * Makes the files have a document. `ground`: what both had in common before it came. `diverged`: the server went back to a
   * copy and another computer wrote this on top of it, so nothing is in common, and every difference is told. False: it waits.
   */
  function put(source: ProjectFiles, project: OpenProject, document: Pick<StoredDocument, 'name' | 'recordId' | 'content' | 'writes'>, ground: Json | undefined, coming: readonly Coming[], diverged: boolean): boolean {
    const { name, content } = document, { local, kind } = parseDocumentName(name)!, item = itemOf(local)
    let mine = source.readOne(local, known(project))
    // A deletion written in another past says that the number was left there, not that this one was seen and deleted. What is under way goes on as it is, below.
    if (item && mine !== undefined && (content !== null || (orNull(ground) === null && (!diverged || source.canRename(local)))) && isAnother(mine, content) && (ground === undefined || diverged || !sameContent(mine, ground))) {
      if (!source.canRename(local)) { trouble(project.profileId).set(name, { code: 'number', detail: labelOf(name) }); return false }
      makeRoom(source, project, local, coming)
      mine = ground = undefined
    }
    if (item && content !== null && mine === undefined && ground === undefined) mine = takeItsNumber(source, project, local, content)
    // Deleted here while it was still in the cloud; or not here because it never was.
    const own = kind === 'mission' || kind === 'spend' || kind === 'history' ? mine : mine ?? (ground === undefined ? undefined : null), elsewhere = deps.elsewhere(project.profileId, document.recordId) !== null
    // The same thing, apart for a while.
    const apart = kind !== 'meta' && (diverged || (orNull(ground) === null && !!own && !!item))
    const alike = own && kind === 'spec' && content !== null ? { ...(own as JsonObject), uid: (content as unknown as SpecDocument).uid } : own
    const merged: MergeResult = alike === undefined ? { content, conflicts: [] }
      // It was this computer's all the time: what the cloud has is what this one published before.
      : apart && item && alike !== null && !diverged && deps.isHere(project.profileId, document.recordId) ? { content: alike, conflicts: [] }
      // What is being built here goes on here, unless somebody else has it.
      : apart && item && alike !== null && !elsewhere && underWay(source, project).some(one => one.here && one.local === local) ? takeMine(kind, alike, content)
        : apart ? takeTheirs(kind, content, asIfNotLeft(kind, alike, content), content)
          : (elsewhere ? takeTheirs : mergeDocument)(kind, ground, alike, content)
    if (merged.conflicts.length) store.saveConflicts(project.projectId, local, merged.conflicts, at())
    if (merged.replaced) deps.notice({ code: 'settings', at: at(), projectId: project.projectId, kind, names: merged.replaced })
    if (!sameContent(merged.content, orNull(alike)) || (own === undefined && content === null)) source.write(local, merged.content, { merged: { with: content } }, lastWriter(document.writes))
    return true
  }
  function apply(project: OpenProject, document: Pick<StoredDocument, 'name' | 'recordId' | 'content' | 'writes'>, ground: Json | undefined, coming: readonly Coming[], diverged = false): boolean {
    return within(project, source => {
      try { return put(source, project, document, ground, coming, diverged) }
      catch (error) { trouble(project.profileId).set(document.name, { code: 'local', detail: `${labelOf(document.name)}: ${messageOf(error)}` }); return false }
    }) ?? false
  }

  /** A record that this computer did not have. `diverged`: see `put`. */
  function arrive(profileId: string, record: Arrived, coming: readonly Coming[], diverged: boolean): void {
    const before = store.document(profileId, record.name), ground = diverged ? undefined : groundOf(before), place = parseDocumentName(record.name), { name, recordId, rev, changedAt, content, writes } = record
    // A project that was taken out of the cloud stays out: also when somebody who had not heard changes what it is, or puts it there again because the
    // server went back to a copy. That one goes on with it as a local project, and is told. If it came back, what was deleted with it would be deleted there.
    if (before && isTakenOut(before) && content !== null) { store.saveDocument(profileId, { ...before, rev, changedAt, writes, owed: true, fresh: true }); return }
    if (!isUsable(record)) return leaveOut(profileId, record)
    let applied = false
    if (record.name.startsWith('trust/')) { if (record.content !== null) keys.learnTrust(profileId, record.name, record.content); applied = true }
    else if (isComputerDocument(record.name)) applied = true
    else if (record.name === PREFERENCES_NAME) {
      if (keepsPreferences(profileId) && record.content !== null) {
        const mine = deps.preferences.read(), { content, conflicts, replaced } = mergeDocument('preferences', ground, mine, record.content)
        if (conflicts.length) store.saveConflicts(null, record.name, conflicts, at())
        if (replaced) deps.notice({ code: 'settings', at: at(), projectId: '', kind: 'preferences', names: replaced })
        if (!sameContent(content, mine)) deps.preferences.write(content as JsonObject)
        applied = true
      }
    } else if (place) {
      let project = store.project(place.cloudProjectId)
      if (place.kind === 'meta' && record.content === null) { takenOut(profileId, record); project = undefined }
      else if (place.kind === 'meta' && !project) store.saveProject(project = { id: place.cloudProjectId, profileId, projectId: null })
      if (project?.projectId) applied = apply({ ...project, projectId: project.projectId }, record, ground, coming, diverged)
    }
    const quiet = atRest(profileId, record)
    store.saveDocument(profileId, { name, recordId, rev, changedAt, content: quiet ?? content, applied, ...(ground === undefined ? {} : { ground }), owed: quiet !== null, fresh: true, writes })
  }
  /**
   * Nobody tells from here how anything goes in a project that is not open here, so the cloud must not have it as being worked on
   * by this computer: what it should have instead of `content`, or null when nothing of it says so. What this computer builds
   * stays its own, and what it did stays told. Its rails say that they wait for a connection, as those of a computer nobody can see.
   */
  function atRest(profileId: string, { name, recordId, content }: Pick<StoredDocument, 'name' | 'recordId' | 'content'>): Json | null {
    const here = keys.deviceId(), place = parseDocumentName(name), project = place && store.project(place.cloudProjectId)
    if (!here || !project || project.projectId || content === null) return null
    if (place.kind === 'mission') { const { workingSince, asks, ...mission } = content as unknown as MissionDocument; return (workingSince || asks) && deps.isOurs(mission.home) ? mission as unknown as Json : null }
    if (place.kind !== 'spec' || !deps.isHere(profileId, recordId)) return null
    const { progress = {}, record, rail } = content as unknown as SpecDocument
    const next = Object.fromEntries(Object.entries(progress).map(([computer, part]) => [computer, deps.isOurs(computer) && isGoingOn(part) ? whatItDid(part) : part]))
    const said = leavingSaid(next[here] ?? NOTHING_DONE, record ?? {}, !rail || rail.finished === true)
    if (next[here] || isGoingOn(said)) next[here] = said
    return sameContent(next as unknown as Json, progress as unknown as Json) ? null : { ...content as JsonObject, progress: next as unknown as Json }
  }
  /** A project that is not open here any more: what is known of it is put `atRest`, and the next rounds take it to the cloud. */
  function rest({ id, profileId }: StoredProject): void {
    const claimed = store.claims(profileId).flatMap(claim => parseDocumentName(store.nameOf(profileId, claim.id) ?? '')?.cloudProjectId === id ? store.documentByRecord(profileId, claim.id) ?? [] : [])
    for (const document of [...claimed, ...store.workingMissions(profileId, documentName(id, 'mission/'))]) {
      const quiet = atRest(profileId, document)
      if (quiet !== null) store.saveDocument(profileId, { ...document, content: quiet, owed: true })
    }
  }
  /**
   * Another computer took the project of this record out of the cloud: here it goes on as a local one. The record is what says so, or something that
   * was deleted because of that. A server can keep to itself the one that says so, and one by one the others would pass for things that somebody
   * deleted in the project. So any of them is enough, and this computer says it again.
   */
  function takenOut(profileId: string, record: Arrived): void {
    const project = store.project(parseDocumentName(record.name)?.cloudProjectId ?? ''), known = store.document(profileId, record.name)?.writes ?? {}
    if (!project) return
    letGo(project)
    // Whoever brought it may only have said it again: what is told is who wrote what was not known here.
    const news = Object.fromEntries(Object.entries(record.writes).filter(([computer, mark]) => mark > (known[computer] ?? 0)))
    store.transaction(() => {
      if (project.projectId) deps.notice({ code: 'removed', at: at(), projectId: project.projectId, computer: lastWriter(news) || deps.computerName(record.device) })
      store.unapply(profileId, prefixesOf(project.id)); store.forgetProject(project.id)
      const meta = store.document(profileId, documentName(project.id, 'meta'))
      if (!meta) return
      store.saveDocument(profileId, { ...meta, content: null, applied: false, ground: undefined, owed: true, writes: together(meta.writes, record.writes) })
    })
  }
  /** What says that the project of a document was taken out of the cloud, if it was. */
  function endOf(profileId: string, name: string): StoredDocument | undefined {
    const place = parseDocumentName(name), meta = place && place.kind !== 'meta' ? store.document(profileId, documentName(place.cloudProjectId, 'meta')) : undefined
    return meta?.content === null ? meta : undefined
  }
  /** A project whose `meta` was deleted is no longer in the cloud: whatever is left of it goes too, and nothing of it is shown. */
  function forgetGone(profileId: string): void {
    // A name that only looks like the one of a `meta` is of no project.
    for (const cloudProjectId of store.metas(profileId).flatMap(({ name, gone }) => gone ? parseDocumentName(name)?.cloudProjectId ?? [] : [])) {
      const project = store.project(cloudProjectId)
      store.transaction(() => {
        for (const document of store.documents(profileId, ...prefixesOf(cloudProjectId))) if (document.content !== null) store.saveDocument(profileId, { ...document, content: null, applied: false, ground: undefined, owed: true })
        if (project) store.forgetProject(cloudProjectId)
      })
    }
    // One that was never published, and is not here any more.
    for (const project of store.projects()) if (project.profileId === profileId && !project.projectId && !store.recordOf(profileId, documentName(project.id, 'meta'))) store.forgetProject(project.id)
  }
  /**
   * What is known of the projects open here and is not in their files yet: one that has just been opened, or that had to wait.
   * The app goes on answering while a big one enters. What it does meanwhile counts, as after having been closed half-way.
   */
  async function catchUp(profileId: string): Promise<void> {
    for (const project of open(profileId)) {
      leaveOutUnusable(profileId, project.id)
      // Of a kind that this version does not know, there is nothing to do yet.
      const waiting = inOrderOfNeed(store.documents(profileId, ...prefixesOf(project.id)).filter(document => !document.applied && parseDocumentName(document.name)))
      expect(profileId, waiting)
      const breathe = breather()
      for (const document of waiting) {
        await breathe()
        // Nobody deletes the settings of a project: without them, it is that the ones there are could not be used.
        const here = document.content === null && document.ground === undefined ? saidHere(profileId, document.name) : undefined
        if (here !== undefined) store.saveDocument(profileId, { ...document, content: here, applied: true })
        else if (apply(project, document, document.ground, waiting)) store.saveDocument(profileId, { ...document, applied: true })
      }
    }
  }

  // ── What another computer decides ────────────────────────────────────────────────────────

  /** What another computer has can only be changed there: the files go back to what is published, and what they had different is told. How many things. */
  function putBack(source: ProjectFiles, project: OpenProject, local: LocalName): number {
    const { profileId } = project, stored = store.document(profileId, documentName(project.id, local)), mine = orNull(source.readOne(local, known(project)))
    if (!stored || stored.content === null || sameContent(mine, stored.content)) return 0
    // What is here under that name is something else, or was deleted: it is seen to when the other one enters.
    if (!stored.applied && isAnother(stored.content, mine)) return 0
    const { conflicts } = takeTheirs(parseDocumentName(stored.name)!.kind, groundOf(stored) ?? stored.content, mine, stored.content)
    store.saveConflicts(project.projectId, local, conflicts, at())
    // One that waits to enter does it as if nothing had been changed here.
    if (stored.applied) source.write(local, stored.content); else store.saveDocument(profileId, { ...stored, ground: mine })
    return conflicts.length
  }
  /** Two computers can have put a Spec in two chains: it stays in one, the same for everybody. `alone`: nobody else has a say any more. */
  function oneChainEach(source: ProjectFiles, project: OpenProject, alone = false): void {
    const chains = source.names().filter(name => name.startsWith('chain/')).flatMap(local => {
      const stored = store.document(project.profileId, documentName(project.id, local)), content = stored && !stored.applied && !alone ? undefined : source.readOne(local, known(project))
      return content ? [{ local, stored, content }] : []
    })
    const holder = (local: LocalName): string | null => { const record = store.recordOf(project.profileId, documentName(project.id, local)); return record ? store.claim(project.profileId, record.recordId)?.deviceId ?? null : null }
    for (const { id, loses, content } of chains.length > 1 ? chainsWithoutRepeats(chains.map(chain => chain.content), holder) : []) {
      const { local, stored } = chains.find(chain => chain.local === `chain/${id}`)!
      if (stored && !alone && deps.elsewhere(project.profileId, stored.recordId)) continue
      const before = (stored?.content as { specs?: number[] } | null | undefined)?.specs ?? []
      for (const spec of loses) if (!before.includes(spec)) deps.notice({ code: 'unchained', at: at(), projectId: project.projectId, spec, chain: id })
      source.write(local, content)
    }
  }
  /**
   * From here on it is a local project. A round that was cut may have brought only one of the two chains that a Spec moved
   * between. And what this computer was not building waits here for the person (`leftAlone`): two would start the next Spec of
   * a chain, and a Spec would be being built by nobody, which this computer would say of itself once this copy is shared again.
   */
  function letGo(project: StoredProject): void {
    const { projectId, profileId } = project
    if (projectId) within({ ...project, projectId }, source => {
      oneChainEach(source, { ...project, projectId }, true)
      for (const { local, here } of underWay(source, project)) {
        const { kind } = parseDocumentName(documentName(project.id, local))!, id = store.recordOf(profileId, documentName(project.id, local))?.recordId, holder = id && (deps.elsewhere(profileId, id) ?? store.claim(profileId, id)?.takenFrom)
        if (!id || deps.isHere(profileId, id)) continue
        const content = source.readOne(local, known(project)), { state } = (content ?? {}) as { state?: string }
        // A Spec with its checkout here is really being built here, whoever has its turn. A chain goes on where it was started.
        if (kind === 'chain' ? !holder && deps.isStartedHere(profileId, id, { here, moves: state === 'running' || state === 'held' }) : here) continue
        const waiting = content && leftAlone(kind, content, holder ? deps.computerName(holder) : '', at())
        if (waiting) source.write(local, waiting)
      }
    })
  }
  /** What is here and only somebody else can decide is put as they have it. */
  function tidy(profileId: string): void {
    for (const project of open(profileId)) within(project, source => {
      for (const { deviceId, id } of store.claims(profileId)) {
        const place = deviceId && deps.elsewhere(profileId, id) ? parseDocumentName(store.nameOf(profileId, id) ?? '') : null
        if (place?.cloudProjectId === project.id) putBack(source, project, place.local)
      }
      oneChainEach(source, project)
    })
  }

  /** What is under way here and has a number that the cloud uses for something else: until it can be given another one, it is only on this computer. */
  function isStranger(source: ProjectFiles, project: StoredProject, local: LocalName): boolean {
    if (store.recordOf(project.profileId, documentName(project.id, local))?.applied !== false) return false
    const stored = store.document(project.profileId, documentName(project.id, local))!, mine = source.readOne(local, known(project))
    return mine !== undefined && orNull(stored.ground) === null && isAnother(mine, stored.content)
  }
  /** What is under way here, of what the cloud knows: a chain that names a stranger means the Spec that has that number in the cloud, which is not the one here. */
  function underWay(source: ProjectFiles, project: StoredProject): Array<{ local: LocalName; here: boolean }> {
    const all = source.underWay().map(({ item, here }) => ({ local: localOf(item), here })), strangers = new Set(all.filter(({ local }) => isStranger(source, project, local)).map(({ local }) => local))
    if (!strangers.size) return all
    const rest = all.filter(({ local }) => !strangers.has(local)), specs = new Map(rest.filter(({ local }) => local.startsWith('spec/')).map(({ local, here }) => [local as string, here]))
    return rest.flatMap(({ local, here }) => {
      const { specs: numbers = [], state } = (local.startsWith('chain/') ? source.readOne(local, known(project)) ?? {} : {}) as { specs?: number[]; state?: string }, members = numbers.map(id => `spec/${id}`)
      if (!members.some(name => strangers.has(name))) return [{ local, here }]
      return state === 'running' || state === 'held' || members.some(name => specs.has(name)) ? [{ local, here: members.some(name => specs.get(name)) }] : []
    })
  }

  const wentWithItsSpec = (profileId: string, name: string): boolean => !!followers.get(profileId)?.has(name)

  return { open, trouble, isUsable, leaveOutUnusable, underWay, filesOf, within, readAll, standing, expect, takesAPlace, wentWithItsSpec, arrive, atRest, rest, takenOut, endOf, forgetGone, catchUp, putBack, tidy, letGo, isStranger, labelOf, known, renamed }
}
