/**
 * The files of one project as documents, and back (`ProjectFiles` in `ports.ts`).
 *
 * Its Specs, its chains and its settings stay where the rest of the app keeps them; this only says how each one looks on
 * its way to another computer and how one that arrives is written here. What is of a project and not in its files (its
 * missions) comes from the sources it is given. What never travels (attachments, folders, the values of variables) is not in
 * a document, and what arrives keeps it as it was. It is asked all the time: every file is read once per version, and what is
 * made of it, once.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash, randomUUID } from 'crypto'
import type { DbInstance } from '../../../db'
import type { ProjectRepository, ProjectRepositoryInput } from '../../../project-repositories'
import { getLinkByIssueId, getLinkByLocalId, relinkIssue, tombstoneLink } from '../../../jira/jira-db'
import type { JiraDeployment } from '../../../jira/types'
import { commandHashes } from '../../accepted-commands/domain/command-hash'
import { createProjectCommands } from '../../accepted-commands/runtime/project-commands'
import type { BuildEnv } from '../../harness/runtime/build-service'
import { chainNews } from '../../harness/runtime/chain-service'
import { summaryOf } from '../../harness/runtime/intent-shown'
import { writeRailState, type RailState } from '../../harness/runtime/rail-supervisor'
import { checkoutsInUse } from '../../harness/runtime/spec-workspace'
import type { SpecChain } from '../../specs/domain/spec-chain'
import type { Buildable } from '../../specs/domain/spec-ownership'
import { isGoingOn, leavingSaid, whatItDid, type SpecProgress } from '../../specs/domain/spec-progress'
import type { SpecRecord, SpecState } from '../../specs/domain/spec-record'
import { canonical, definitionOf, type SpecDefinition } from '../../specs/domain/spec-history'
import { deleteSpecChain, noteArrival, readSpecChain, readSpecRecord, reserveSpecChain, reservedSpecChain, specRecordDir, writeAtomic, writeSpecChain, writeStoredRecord, type StoredRecord } from '../../specs/runtime/spec-record-store'
import { tellHistory } from '../../specs/runtime/spec-history-binding'
import { loadSpec } from '../../specs/runtime/spec-records'
import { mutateStore, readStore, type Ticket, type TicketStore } from '../../specs/runtime/ticket-store'
import { readTrash, trashPathFor, withTrash, type TrashedTicket } from '../../specs/runtime/ticket-trash'
import type { Json, JsonObject, LocalName, ProjectMeta, SpecDocument } from '../domain/contract'
import { sameContent } from '../domain/merge'
import type { DocumentSource, ProjectComputers, ProjectFiles, SharedNames, WriteOrigin } from '../ports'
import { isObject } from './kept-values'
import { createPortablePaths, eachText, keepingLocal, portableText, type PortablePaths } from './portable'
import { CONFIGURATION_KINDS, createProjectConfiguration, ifThere, type ConfigurationKind } from './project-configuration'
import { createProjectRename } from './project-rename'
import { matchRepositories, sameRemote, type RepositoryPair } from './repository-match'

export interface ProjectFilesDeps {
  project: () => { id: string; slug: string; name: string; path: string }
  /** `~/.specrails/projects/<slug>`. */
  projectHome: string
  ticketStorePath: string
  /** The project's own database, and the app's. */
  db: DbInstance
  desktopDb: DbInstance
  repositories: () => ProjectRepository[]
  /** Normalised. Asked often: whoever gives it remembers the answer. */
  remoteOf: (folder: string) => string | null
  pairs: () => RepositoryPair[]
  savePairs: (pairs: RepositoryPair[]) => void
  updateRepository: (id: string, patch: Partial<ProjectRepositoryInput>) => void
  /** To the open windows. The project and the time are added by whoever sends it. */
  broadcast: (message: { type: string; [field: string]: unknown }) => void
  settingsChanged: (keys: string[]) => void
  /** Stops an automatic check that is reading or settling it. */
  stopChecks: (item: Buildable) => void
  /** Who builds a chain the person chose nobody for (`BuildEnv`): the windows show it. */
  chainEngine?: BuildEnv['chainEngine']
  computers?: ProjectComputers
  /** How the build of a Spec goes here. It changes when something happens, never with the clock: it is asked at every round, and what is different is published. Null: nothing is known of it. */
  progress?: (record: SpecRecord) => SpecProgress | null
  /** What of the project is not in its files. */
  sources?: (names: SharedNames) => readonly DocumentSource[]
}

/** `mission.json`: the mission another computer says that the Spec has, which is not here yet, and the one its record names here meanwhile. */
const RECORD = 'spec.json', DELETED_RECORD = 'spec.deleted.json', MISSION = 'mission.json', RAIL = 'supervisor.json', TEXTS = ['delivery.md', 'legacy-description.md'] as const, SKETCH = 'sketch.html'
/** What a document of a Spec is made of, and `workspace.json`, which says whether it is built here. */
const SPEC_FILES = [RECORD, MISSION, RAIL, ...TEXTS, SKETCH, 'workspace.json']
/** How every sketch begins, whatever is put before its head: the page can run and load nothing. One that says anything else is not kept. */
const CLOSED_PAGE = /^\s*(?:<!doctype html>\s*)?(?:<html(?:\s+lang="[\w-]*")?>\s*)?(?:<head>\s*)?<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">/i
const STARTED: ReadonlySet<unknown> = new Set<SpecState>(['building', 'stopped', 'delivered'])
/** Conversations, the files beside a card and what names something of this computer's database. */
const CARD_STAYS = ['attachments', 'origin_conversation_id', 'agentDraftMessageId'], METADATA_STAYS = ['flow', 'regressionOf'], ADDENDUM_STAYS = ['origin_conversation_id', 'run_id']
/** The turns of a conversation the supervisor has seen and what it told it, and the content of a checkout. */
const RAIL_STAYS = ['turnsSeen', 'idleTurns', 'lastContent', 'said', 'cut']
const DOCUMENT_KEYS = ['uid', 'card', 'record', 'mission', 'trashedAt', 'rail', 'texts', 'sketch', 'progress']
type JiraIssue = { issueId: string; projectId: string; deployment: string }

const without = (value: JsonObject, keys: readonly string[]): JsonObject => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))
const namesRepository = (key: string): boolean => key === 'repositoryId' || key === 'repositoryIds'
const isAbsolute = (text: string): boolean => path.posix.isAbsolute(text) || path.win32.isAbsolute(text)

export function createProjectFiles(deps: ProjectFilesDeps): ProjectFiles {
  const { projectHome, ticketStorePath, db } = deps
  const sources = deps.sources?.({ sharedOf: id => sharedOf(id), localOf: id => localOf(id), portable: text => portable(text), ofSpec: spec => { const way = leaving(spec); return { standing: way.standing, text: text => way.text(text, 'text', '') } } }) ?? []
  const sourceOf = (kind: string): DocumentSource | undefined => sources.find(({ kinds }) => (kinds as readonly string[]).includes(kind))
  const trashPath = trashPathFor(ticketStorePath)
  const commands = createProjectCommands({ db, project: deps.project, projectHome })
  const env = { projectHome, ticketStorePath, commands, ...(deps.chainEngine ? { chainEngine: deps.chainEngine } : {}) } as Partial<BuildEnv> as BuildEnv
  const renaming = createProjectRename(deps)

  // ── Reading each file once ───────────────────────────────────────────────────────────────

  const contents = new Map<string, { version: string; value: unknown }>()
  /** An atomic write makes another file: its number tells apart two versions of one instant and size. */
  const versionOf = (file: string): string => { const stat = fs.statSync(file, { throwIfNoEntry: false }); return stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : '' }
  function once<T>(file: string, read: () => T): T | undefined {
    const version = versionOf(file), known = contents.get(file)
    if (!version) { contents.delete(file); return undefined }
    if (known?.version === version) return known.value as T
    const value = ifThere(read)
    contents.set(file, { version, value })
    return value
  }
  /** One that is broken says nothing: the copy of the cloud takes its place. */
  const readObject = (file: string): JsonObject | undefined => once(file, () => { const text = fs.readFileSync(file, 'utf8'); try { const value = JSON.parse(text) as Json; return isObject(value) ? value : undefined } catch { return undefined } })
  /** What is made of something that was read, while neither it nor the folders and repositories of this computer change. */
  const made = new WeakMap<object, { standing: string; value: Json }>()
  function madeOnce(source: object, standing: string, make: () => Json): Json {
    const known = made.get(source)
    if (known?.standing === standing) return known.value
    const value = make()
    made.set(source, { standing, value })
    return value
  }

  const board = (): TicketStore => once(ticketStorePath, () => readStore(ticketStorePath)) ?? { schema_version: '', revision: 0, last_updated: '', next_id: 1, tickets: {} }
  const trash = (): Record<string, TrashedTicket> => once(trashPath, () => readTrash(trashPath).items) ?? {}
  const cardOf = (id: number): Ticket | undefined => board().tickets[id] ?? trash()[id]?.ticket
  const cards = (): number[] => [...new Set([...Object.keys(board().tickets), ...Object.keys(trash())])].map(Number).filter(id => Number.isSafeInteger(id) && id > 0)
  const fileOf = (id: number, name: string): string => path.join(specRecordDir(projectHome, id), name)
  const recordOf = (id: number): JsonObject | undefined => { const record = readObject(fileOf(id, RECORD)); return record?.id === id ? record : undefined }
  const listed = (folder: string, name: RegExp): string[] => (ifThere(() => fs.readdirSync(path.join(projectHome, folder))) ?? []).flatMap(entry => name.exec(entry)?.[1] ?? [])
  const folders = (): number[] => listed('specs', /^([1-9]\d*)$/).map(Number)
  const chainIds = (): string[] => listed('chains', /^(K[1-9]\d*)\.json$/).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
  const chainFile = (id: string): string => path.join(projectHome, 'chains', `${id}.json`)
  /** The store says that there is none when it cannot read it: reading it before tells one thing from the other. */
  const chainNow = (id: string): SpecChain | undefined => once(chainFile(id), () => { fs.readFileSync(chainFile(id)); return readSpecChain(projectHome, id) })
  const chains = (): SpecChain[] => chainIds().flatMap(id => chainNow(id) ?? [])

  // ── Which repository is which, and where everything is ───────────────────────────────────

  let meta: ProjectMeta | undefined
  let pairs: RepositoryPair[] = []
  /** Two computers added the same repository before hearing of each other: the first of its ids is the one that stays. */
  let twins = new Map<string, string>()
  /** A repository that was taken out of the project and added again has another id here: what names it by the old one means the same. */
  const former = new Map<string, string>()
  let portable: PortablePaths = text => text
  /** All of the above, for what depends on it. */
  let standing = '', settledFor = ''
  const sharedOf = (id: string): string => pairs.find(pair => pair.localId === id)?.sharedId ?? former.get(id) ?? twins.get(id) ?? id
  /** Undefined when this computer does not have it: what names it goes on naming it by its shared id. */
  const localOf = (id: string): string | undefined => { const shared = former.get(id) ?? twins.get(id) ?? id, pair = pairs.find(item => item.sharedId === shared); return pair && deps.repositories().some(repository => repository.id === pair.localId) ? pair.localId : undefined }
  const localRepositories = () => deps.repositories().map(repository => ({ id: repository.id, name: repository.name, path: repository.path, remote: deps.remoteOf(repository.path), primary: repository.isPrimary }))

  /** Every repository of this computer gets its shared id: the one the cloud has for it, or a new one. */
  function settle(known: Json | undefined): void {
    if (isObject(known) && Array.isArray(known.repositories)) meta = known as unknown as ProjectMeta
    const here = localRepositories(), saved = deps.pairs(), { path: folder, name } = deps.project()
    const state = JSON.stringify([meta?.repositories, here, saved, folder, name])
    if (state === settledFor && sameContent(pairs as unknown as Json, saved as unknown as Json)) return
    const all = meta?.repositories ?? []
    const firstOf = (repository: ProjectMeta['repositories'][number]) => all.find(other => other.name === repository.name && sameRemote(other.remote, repository.remote)) ?? repository
    twins = new Map(all.flatMap(repository => firstOf(repository).id === repository.id ? [] : [[repository.id, firstOf(repository).id]]))
    const before = [...new Map(saved.map(pair => [twins.get(pair.sharedId) ?? pair.sharedId, pair.localId])).entries()].map(([sharedId, localId]) => ({ sharedId, localId }))
    const matched = matchRepositories(all.filter(repository => !twins.has(repository.id)), here, before)
    const free = before.filter(pair => !matched.some(item => item.sharedId === pair.sharedId || item.localId === pair.localId))
    const ours = here.map(({ id }) => matched.find(pair => pair.localId === id) ?? free.find(pair => pair.localId === id) ?? pairs.find(pair => pair.localId === id && !before.some(item => item.sharedId === pair.sharedId)) ?? { sharedId: randomUUID(), localId: id })
    // One that is no longer here: what still names it goes on being understood.
    pairs = [...ours, ...free.filter(pair => !ours.includes(pair))]
    const roots = [...here.map(repository => repository.path), folder, projectHome]
    portable = createPortablePaths(roots, os.homedir())
    standing = JSON.stringify([roots, pairs, [...twins]])
    const arrived = matched.filter(pair => !saved.some(item => item.sharedId === pair.sharedId && item.localId === pair.localId)).map(pair => pair.sharedId)
    for (const { sharedId, localId } of before) if (arrived.includes(sharedId)) former.set(localId, sharedId)
    if (arrived.length) adopt(arrived)
    // Last: if this stops half-way it is done again, and nothing goes on under a name that nobody understands.
    if (!sameContent(pairs as unknown as Json, saved as unknown as Json)) deps.savePairs(pairs)
    settledFor = JSON.stringify([meta?.repositories, here, deps.pairs(), folder, name])
  }
  /** A repository the others already had is here now: what names it by its shared id, or by the one it had here before, names the one of this computer. */
  function adopt(sharedIds: string[]): void {
    const names = [...sharedIds, ...[...former].filter(([, shared]) => sharedIds.includes(shared)).map(([local]) => local)]
    for (const id of cards()) {
      const said = JSON.stringify([cardOf(id), recordOf(id)])
      if (names.some(name => said.includes(name))) writeSpec(id, readSpec(id, undefined)!)
    }
    configuration.tryAgain(sharedIds)
  }
  function metaDocument(known: Json | undefined): Json {
    const theirs = isObject(known) ? known as unknown as ProjectMeta : undefined, here = localRepositories()
    const listed = (theirs?.repositories ?? []).map(repository => {
      const mine = repository.remote === null ? here.find(({ id }) => sharedOf(id) === repository.id)?.remote : undefined
      return mine ? { ...repository, remote: mine } : repository
    })
    const added = here.filter(({ id }) => !listed.some(repository => repository.id === sharedOf(id)))
      .map(({ id, name, remote, primary }) => ({ id: sharedOf(id), name, remote, primary: primary && !listed.some(repository => repository.primary) }))
    return { ...theirs, name: theirs?.name ?? deps.project().name, repositories: [...listed, ...added] } as unknown as Json
  }

  /** Before anything: a renaming that was left half-way is finished, and it is known which repository is which. */
  function ready(known?: Json): void {
    const finished = renaming.finish()
    if (finished) renamed(finished.from, finished.to)
    settle(known)
  }

  const configuration = createProjectConfiguration({
    ...deps, commands, sharedOf, localOf, portable: (text, from) => portable(text, from),
    instructionsChanged: () => deps.broadcast({ type: 'project.agent_instructions_changed' }),
  })

  // ── Telling the windows ──────────────────────────────────────────────────────────────────

  const nothing = () => ({ board: false, gone: new Set<number>(), specs: new Set<number>(), chains: new Set<string>() })
  let news = nothing(), telling: NodeJS.Immediate | undefined
  /** The numbers that had another Spec until a moment ago: the windows still show what they knew of it. */
  const reused = new Set<number>()
  /** Many things written at once are told once: the board is read again as a whole, without announcing each card as new. */
  function tell(change: (told: ReturnType<typeof nothing>) => void): void {
    change(news)
    telling ??= setImmediate(() => {
      const { board: changed, gone, specs, chains: moved } = news
      news = nothing(); telling = undefined
      const send = (message: () => Parameters<typeof deps.broadcast>[0] | undefined): void => { try { const said = message(); if (said) deps.broadcast(said) } catch (error) { console.error('[cloud-profiles] the windows could not be told of a change:', error) } }
      for (const ticketId of gone) send(() => board().tickets[ticketId] ? undefined : { type: 'ticket_deleted', ticketId })
      if (changed) send(() => ({ type: 'ticket_updated', ticket: { id: 0 } }))
      for (const ticketId of specs) send(() => board().tickets[ticketId] ? { type: 'spec_record_updated', ticketId, summary: summaryOf(env, loadSpec(env, ticketId).record) } : undefined)
      for (const chainId of moved) send(() => { const chain = chainNow(chainId); return { type: 'spec_chain_updated', chainId, chain: chain ? chainNews(env, chain) : null } })
    })
  }

  /** The chain a card is in is told again as well: it says how each of them stands, and counts only those on the board. */
  const tellItsChain = (told: ReturnType<typeof nothing>, id: number): void => { for (const chain of chains()) if (chain.specs.includes(id)) told.chains.add(chain.id) }

  // ── A Spec ───────────────────────────────────────────────────────────────────────────────

  interface Leaving { standing: string; text: Parameters<typeof eachText>[1] }
  const ways = new Map<number, Leaving>()
  /** How the texts of a Spec leave: paths are told from its checkouts and its own folder too, and a file of this computer only by its name. */
  function leaving(id: number): Leaving {
    const workspace = readObject(fileOf(id, 'workspace.json')), checkouts = Array.isArray(workspace?.repositories) ? workspace.repositories.flatMap(item => isObject(item) && typeof item.path === 'string' ? [item.path] : []) : []
    const now = [standing, ...checkouts].join('\n'), known = ways.get(id)
    if (known?.standing === now) return known
    const inside = createPortablePaths([...checkouts, specRecordDir(projectHome, id)], '')
    const way: Leaving = {
      standing: now,
      text: (text, key, from) => {
        if (namesRepository(key)) return sharedOf(text)
        const said = portableText((way, back) => portable(inside(way, back), back), text, key, from)
        return key === 'artifact' && isAbsolute(said) ? said.split(/[\\/]/).at(-1)! : said
      },
    }
    ways.set(id, way)
    return way
  }
  const jiraIssueOf = (id: number): JiraIssue | undefined => { const link = getLinkByLocalId(db, id); return link && !link.tombstoned ? { issueId: link.jiraIssueId, projectId: link.jiraProjectId, deployment: link.deployment } : undefined }

  const missionIn = (record: JsonObject | undefined): string | null => typeof record?.conversationId === 'string' && record.conversationId ? record.conversationId : null
  const isMissionHere = (id: string): boolean => deps.desktopDb.prepare('SELECT 1 FROM agent_conversations WHERE id = ? AND deleted_at IS NULL').get(id) !== undefined
  /** The mission of a Spec: the one this computer builds it in, or the one another computer says while that one is not here. */
  function missionOf(id: number, record: JsonObject | undefined, known: Json | undefined): string | null {
    const own = missionIn(record), awaited = readObject(fileOf(id, MISSION))
    // One that it was given here since then is the one it has.
    if (awaited && (awaited.instead ?? null) === own) return typeof awaited.id === 'string' ? awaited.id : null
    return own ?? (isObject(known) && typeof known.mission === 'string' ? known.mission : null)
  }
  /** Missions arrive after their Specs: each is linked to its own as soon as it is here. What the document says does not change. */
  function linkMissions(known: (local: LocalName) => Json | undefined): void {
    for (const id of cards()) {
      const record = recordOf(id), mission = record ? missionOf(id, record, known(`spec/${id}`)) : null
      if (!record || !mission || mission === missionIn(record) || !isMissionHere(mission)) continue
      writeStoredRecord(projectHome, { ...record, conversationId: mission } as unknown as StoredRecord)
      fs.rmSync(fileOf(id, MISSION), { force: true })
      tell(told => told.specs.add(id))
    }
  }
  /**
   * What this computer says now of a Spec that it builds: its checkouts are its own, or it has the turn back and has not started it
   * again. One that another computer took is no longer its to tell (undefined). Null: it is, and nothing is known of it any more.
   */
  function ownProgress(id: number): SpecProgress | null | undefined {
    const { computers } = deps, record = recordOf(id), workspace = record && deps.progress && computers?.here() ? readObject(fileOf(id, 'workspace.json')) : undefined
    if (!Array.isArray(workspace?.repositories) || (workspace.left && !computers!.hasTurn?.(id))) return undefined
    const told = deps.progress!(record as unknown as SpecRecord), said = told?.asks && !computers!.carriesOrders?.() ? without(told as unknown as JsonObject, ['asks']) as unknown as SpecProgress : told
    if (!said) return null
    if (computers!.isLeaving?.()) { const rail = readObject(fileOf(id, RAIL)); return leavingSaid(said, record!, !rail || rail.finished === true) }
    return { ...said, ...(said.step ? { step: { ...said.step, text: leaving(id).text(said.step.text, 'text', '') } } : {}) }
  }
  /** What each computer that worked on it says of how it goes: here only the part of this one is written, and what the others said stays. */
  function progressOf(id: number, known: Json | undefined): SpecDocument['progress'] {
    const parts = isObject(known) && isObject(known.progress) ? known.progress as unknown as Record<string, SpecProgress> : undefined, isMine = (computer: string): boolean => !!deps.computers?.isHere(computer)
    const over = !STARTED.has(stateOf(id)), isStale = ([computer, part]: [string, SpecProgress]): boolean => isMine(computer) && isGoingOn(part)
    // Once it is over it is told one last time: what it took, and that nobody works on it.
    const own = over && !Object.entries(parts ?? {}).some(isStale) ? undefined : ownProgress(id)
    if (own === undefined || (!own && !parts)) return parts
    // Its conversation is not here any more, so nothing goes on in it: what it did stays as it was told.
    if (!own) return Object.fromEntries(Object.entries(parts!).map(entry => isStale(entry) ? [entry[0], whatItDid(entry[1])] : entry))
    // Signed in again it is another computer for the rest: what it said as the one before is in what it says now.
    const others = Object.entries(parts ?? {}).filter(([computer]) => !isMine(computer))
    return { ...Object.fromEntries(others), [deps.computers!.here()!]: over ? whatItDid(own) : own }
  }

  function readSpec(id: number, known: Json | undefined): SpecDocument | undefined {
    const live = board().tickets[id], trashed = live ? undefined : trash()[id], ticket = live ?? trashed?.ticket
    if (!ticket) return undefined
    const out = leaving(id), leave = (value: JsonObject, stays: readonly string[] = []): JsonObject => madeOnce(value, out.standing, () => eachText(without(value, stays), out.text)) as JsonObject
    const card = madeOnce(ticket, out.standing, () => {
      const { metadata, addenda, ...rest } = without(ticket as unknown as JsonObject, CARD_STAYS)
      return eachText({ ...rest, ...(isObject(metadata) ? { metadata: without(metadata, METADATA_STAYS) } : {}), ...(Array.isArray(addenda) ? { addenda: addenda.map(item => isObject(item) ? without(item, ADDENDUM_STAYS) : item) } : {}) }, out.text)
    }) as JsonObject
    // The inbound sync knows an issue by its link, not by what the card says.
    const issue = ticket.jira_key ? jiraIssueOf(id) : undefined, record = recordOf(id), mission = missionOf(id, record, known), rail = readObject(fileOf(id, RAIL))
    const progress = progressOf(id, known), texts = Object.fromEntries(TEXTS.flatMap(name => { const text = once(fileOf(id, name), () => ({ text: fs.readFileSync(fileOf(id, name), 'utf8') })); return text ? [[name, leave(text).text as string]] : [] }))
    // One that is not here, because it could not be kept, is still the others'.
    const page = isObject(record?.sketch) ? once(fileOf(id, SKETCH), () => ({ html: fs.readFileSync(fileOf(id, SKETCH), 'utf8') })) : undefined, drawn = page ? leave(page) : isObject(record?.sketch) && isObject(known) ? known.sketch : undefined
    return {
      // What a newer Specrails added to the document is not lost by passing through here.
      ...(isObject(known) ? without(known, DOCUMENT_KEYS) : {}),
      uid: isObject(known) && typeof known.uid === 'string' ? known.uid : '',
      card: { ...card, ...(issue ? { jira_link: issue } : {}), ...(trashed?.orphaned_child_ids?.length ? { orphaned_child_ids: trashed.orphaned_child_ids } : {}) },
      ...(record ? { record: leave(record, ['conversationId']) } : {}),
      ...(mission ? { mission } : {}),
      ...(trashed ? { trashedAt: trashed.deleted_at } : {}),
      ...(rail ? { rail: leave(rail, RAIL_STAYS) } : {}),
      ...(Object.keys(texts).length ? { texts } : {}),
      ...(drawn ? { sketch: drawn as SpecDocument['sketch'] } : {}),
      ...(progress ? { progress } : {}),
    }
  }

  /** Its number can still be read by nobody as a Spec, and what was done for it (receipts, reviews, evidence) stays. */
  function putRecordAside(id: number): void {
    if (fs.existsSync(fileOf(id, RECORD))) fs.renameSync(fileOf(id, RECORD), fileOf(id, DELETED_RECORD))
    fs.rmSync(fileOf(id, 'spec.md'), { force: true })
    fs.rmSync(fileOf(id, MISSION), { force: true })
  }
  /** What is left in the folder of a number nobody uses here may be of another Spec: that one keeps it, under a name that is not a number. */
  function clearTheWay(id: number, record: JsonObject | undefined): void {
    const left = recordOf(id) ?? readObject(fileOf(id, DELETED_RECORD))
    if (left && left.createdAt !== record?.createdAt) fs.renameSync(specRecordDir(projectHome, id), `${specRecordDir(projectHome, id)}-${Date.now()}`)
  }

  /** The inbound sync made this card, nobody has written on it and nothing names it: deleting it loses nothing. */
  function onlyTheIssue(id: number): boolean {
    const card = cardOf(id)
    return !!card && card.created_by === 'jira' && !card.parent_epic_id && [card.comments, card.addenda, card.attachments, card.prerequisites].every(list => !list?.length) && !fs.existsSync(specRecordDir(projectHome, id))
      && !Object.values(board().tickets).some(ticket => ticket.parent_epic_id === id || ticket.prerequisites?.includes(id)) && !chains().some(chain => chain.specs.includes(id))
  }
  /**
   * An issue of Jira is one card. The inbound sync of this computer may have made its own of an issue another computer
   * brings: the lower number stays, unless the other is more than the issue. False: it is of another card.
   */
  function linkIssue(id: number, issue: JiraIssue | undefined, key: string | null): boolean {
    const mine = getLinkByLocalId(db, id)
    if (!issue) { if (mine && !mine.tombstoned) tombstoneLink(db, mine.jiraIssueId); return true }
    const holder = getLinkByIssueId(db, issue.issueId)
    if (holder && holder.localId !== id && cardOf(holder.localId)) {
      if (holder.localId < id || !onlyTheIssue(holder.localId)) return false
      removeSpec(holder.localId)
    }
    relinkIssue(db, { localId: id, jiraIssueId: issue.issueId, jiraKey: key, jiraProjectId: issue.projectId, deployment: issue.deployment as JiraDeployment })
    return true
  }

  /**
   * Every change of a card on the board. Its number is never given again. `read`: the card this change was made from; one
   * that another process has written since is not lost: this fails, and the next round merges both.
   */
  function changeCard(id: number, read: Ticket | undefined, change: (tickets: TicketStore['tickets']) => void): void {
    mutateStore(null, ticketStorePath, store => {
      if (!sameContent(store.tickets[id] as unknown as Json | undefined, read as unknown as Json | undefined)) throw new Error(`#${id} was changed while another version of it was being written`)
      change(store.tickets)
      store.next_id = Math.max(store.next_id || 1, id + 1)
    })
  }
  const numberTaken = (id: number): boolean => board().next_id > id

  /** What a Spec says here, in the words of this computer. */
  const saidHere = (id: number): SpecDefinition | undefined => { const card = cardOf(id); return card && definitionOf(card, readSpecRecord(projectHome, id)) }
  /** Its history is told what it says now and where that comes from. Nobody changed it here, unless the person chose it or it comes out of two that were apart. */
  function tellItsHistory(id: number, content: SpecDocument, before: { here: SpecDefinition; travelled: SpecDocument; at: string } | undefined, origin: WriteOrigin | undefined): void {
    const ticket = cardOf(id), here = saidHere(id)
    if (!ticket || !here) return
    const card = { id, createdAt: ticket.created_at }, was = before && { definition: before.here, at: before.at }, saidBy = ({ card, record }: SpecDocument): SpecDefinition => definitionOf(card, record)
    tellHistory(ticketStorePath, history => {
      if (origin && 'chosen' in origin) { history.chosen(origin.chosen, card, was ?? null, here); return }
      const told = saidBy(content), theirs = origin && saidBy(origin.merged.with as unknown as SpecDocument)
      history.arrived({ ...card, uid: content.uid }, { told, here, ...(before && was ? { was, wasTold: saidBy(before.travelled) } : {}), merged: !!theirs && canonical(told) !== canonical(theirs) })
    })
  }

  function writeSpec(id: number, content: SpecDocument, origin?: WriteOrigin): void {
    const live = board().tickets[id], before = readSpec(id, undefined), saidBefore = saidHere(id), changedAt = cardOf(id)?.updated_at ?? ''
    if (!before) {
      // Before anything of it is here: left half-way, the next card of the person would get this number, and this record.
      if (!numberTaken(id)) changeCard(id, live, () => {})
      clearTheWay(id, content.record)
    }
    const arriving = (local: Json | undefined, travelled: Json | undefined, value: Json): JsonObject => eachText(keepingLocal(local, travelled, value), (text, key) => namesRepository(key) ? localOf(text) ?? text : text) as JsonObject

    const recordBefore = recordOf(id), mission = content.mission ?? null
    let own = missionIn(recordBefore)
    // How it goes on another computer changes many times and is in no card: the windows read that Spec again, and not the board.
    const isNews = !before || !sameContent(without(before as unknown as JsonObject, ['uid', 'progress']), without(content as unknown as JsonObject, ['uid', 'progress']))
    if (content.record) {
      if (mission && isMissionHere(mission)) own = mission
      const record = { ...arriving(recordBefore, before?.record, content.record), id, ...(own ? { conversationId: own } : {}) }
      if (!sameContent(record, recordBefore)) {
        writeStoredRecord(projectHome, record as unknown as StoredRecord)
        if ((record as { state?: unknown }).state === 'intent') noteArrival(projectHome, id, new Date().toISOString())
      }
    } else if (recordBefore) { putRecordAside(id); own = null }
    const awaited = { id: mission, instead: own }
    if (mission === own) fs.rmSync(fileOf(id, MISSION), { force: true })
    else if (!sameContent(awaited, readObject(fileOf(id, MISSION)))) writeAtomic(fileOf(id, MISSION), `${JSON.stringify(awaited)}\n`)
    const railBefore = readObject(fileOf(id, RAIL))
    if (!content.rail) fs.rmSync(fileOf(id, RAIL), { force: true })
    else if (!railBefore || !sameContent(before?.rail, content.rail)) writeRailState(env, id, { turnsSeen: 0, idleTurns: 0, ...arriving(railBefore, before?.rail, content.rail) } as unknown as RailState)
    for (const name of TEXTS) {
      const text = content.texts?.[name]
      if (text === undefined) fs.rmSync(fileOf(id, name), { force: true })
      else if (text !== before?.texts?.[name]) writeAtomic(fileOf(id, name), text)
    }
    const sketch = content.record?.sketch, page = content.sketch?.html
    if (!isObject(sketch) || (page === undefined ? !sameContent(sketch, before?.record?.sketch) : !CLOSED_PAGE.test(page))) fs.rmSync(fileOf(id, SKETCH), { force: true })
    else if (page !== undefined && page !== before?.sketch?.html) writeAtomic(fileOf(id, SKETCH), page)

    const { jira_link: issue, orphaned_child_ids: orphans, ...card } = content.card
    const linked = linkIssue(id, issue as JiraIssue | undefined, typeof card.jira_key === 'string' ? card.jira_key : null)
    const ticketBefore = cardOf(id), { jira_link: _before, ...travelled } = before?.card ?? {}
    const ticket = { origin_conversation_id: null, ...arriving(ticketBefore as unknown as Json | undefined, before && travelled, card), id, ...(linked ? {} : { jira_link: issue }) } as unknown as Ticket
    // As the trash does it: a card is in both places for a moment, never in none.
    if (content.trashedAt) {
      const entry: TrashedTicket = { ticket, deleted_at: content.trashedAt, orphaned_child_ids: (orphans ?? []) as number[] }
      if (!sameContent(entry as unknown as Json, trash()[id] as unknown as Json | undefined)) withTrash(ticketStorePath, items => { items.items[id] = entry })
    }
    const changed = content.trashedAt ? !!live : !sameContent(ticket as unknown as Json, live as unknown as Json | undefined)
    if (changed || !numberTaken(id)) changeCard(id, live, tickets => { if (content.trashedAt) delete tickets[id]; else tickets[id] = ticket })
    if (!content.trashedAt && trash()[id]) withTrash(ticketStorePath, items => { delete items.items[id] })
    tellItsHistory(id, content, before && saidBefore && { here: saidBefore, travelled: before, at: changedAt }, origin)
    const again = reused.delete(id)
    if (isNews || again) tell(told => { told.board = true; if (content.record || again) told.specs.add(id) })
    else if (content.record) tell(told => told.specs.add(id))
    if (!!live === !!content.trashedAt) tell(told => tellItsChain(told, id))
  }

  /** Gone for good, as when the trash is emptied. Its number stays used, and the work done for it stays where it is. */
  function removeSpec(id: number): void {
    const live = board().tickets[id], there = !!cardOf(id), createdAt = cardOf(id)?.created_at
    if (there) deps.stopChecks({ spec: id })
    // The card goes after its record: while it is there the deletion is done again, and a record without it would be of nobody.
    putRecordAside(id)
    if (live || !numberTaken(id)) changeCard(id, live, tickets => { delete tickets[id] })
    if (trash()[id]) withTrash(ticketStorePath, items => { delete items.items[id] })
    fs.rmSync(path.join(projectHome, 'attachments', String(id)), { recursive: true, force: true })
    if (createdAt !== undefined) tellHistory(ticketStorePath, history => { history.removed(id, createdAt) })
    if (there) tell(told => { told.gone.add(id); tellItsChain(told, id) })
  }

  // ── A chain ──────────────────────────────────────────────────────────────────────────────

  const leavingChain = (chain: SpecChain): JsonObject => madeOnce(chain, standing, () => eachText(without(chain as unknown as JsonObject, ['conversationId']), text => portable(text))) as JsonObject
  /** One that is there and cannot be read has not been deleted: the cloud's stands. */
  const readChain = (id: string, known: Json | undefined): Json | undefined => { const chain = chainNow(id); return chain ? leavingChain(chain) : fs.existsSync(chainFile(id)) ? known ?? undefined : undefined }
  function writeChain(id: string, content: Json): void {
    const before = chainNow(id)
    reserveSpecChain(projectHome, id)
    if (before && sameContent(leavingChain(before), content)) return
    if (content === null) { if (before) deps.stopChecks({ chain: id }); deleteSpecChain(projectHome, id) }
    else writeSpecChain(projectHome, { ...keepingLocal(before as unknown as Json | undefined, before && leavingChain(before), content) as object, id } as SpecChain)
    if (before || content !== null) tell(told => told.chains.add(id))
  }

  function renamed(from: LocalName, to: LocalName): void {
    const chain = from.startsWith('chain/')
    if (!chain) reused.add(Number(from.slice(5)))
    tell(told => {
      if (chain) { told.chains.add(from.slice(6)).add(to.slice(6)); return }
      told.board = true
      told.gone.add(Number(from.slice(5)))
      told.specs.add(Number(to.slice(5)))
      tellItsChain(told, Number(to.slice(5)))
    })
  }

  function readOne(local: LocalName, known: (local: LocalName) => Json | undefined): Json | undefined {
    const [kind, key] = local.split('/') as [string, string]
    if (kind === 'meta') return metaDocument(known(local))
    if (kind === 'spec') return readSpec(Number(key), known(local)) as unknown as Json | undefined
    if (kind === 'chain') return readChain(key, known(local))
    const source = sourceOf(kind)
    return source ? source.readOne(local, known) : configuration.read(kind as ConfigurationKind, known(local))
  }
  const stateOf = (id: number): Json | undefined => cardOf(id) && recordOf(id)?.state

  return {
    read(known, versions) {
      ready(known('meta'))
      linkMissions(known)
      const ids = chainIds(), names = ['meta', ...cards().map(id => `spec/${id}`), ...ids.map(id => `chain/${id}`), ...CONFIGURATION_KINDS]
      // Once it is in the cloud its id is used, whatever happens to it here.
      if (ids.length) reserveSpecChain(projectHome, ids.at(-1)!)
      return new Map(names.flatMap(name => { const content = readOne(name, known); return content === undefined ? [] : [[name, content] as const] }).concat(sources.flatMap(source => [...source.read(known, versions)])))
    },
    readOne(local, known) { ready(known('meta')); return readOne(local, known) },
    write(local, content, origin, from) {
      const [kind, key] = local.split('/') as [string, string], source = sourceOf(kind)
      // What is here is known before anything enters: from then on, a command that comes is one that nobody has accepted.
      commands.ready()
      ready(kind === 'meta' ? content : undefined)
      if (source) { source.write(local, content); return }
      if (kind === 'spec') { if (content === null) removeSpec(Number(key)); else writeSpec(Number(key), content as unknown as SpecDocument, origin) }
      else if (kind === 'chain') writeChain(key, content)
      else if (kind !== 'meta') configuration.write(kind as ConfigurationKind, content, from)
    },
    canRename(from) { ready(); return renaming.can(from) },
    rename(from, to) {
      ready()
      if (!renaming.rename(from, to)) return false
      renamed(from, to)
      return true
    },
    names() {
      ready()
      const linked = (db.prepare('SELECT MAX(local_id) AS id FROM jira_links').get() as { id: number | null }).id ?? 0
      const specs = [...cards(), ...folders(), Math.max(board().next_id - 1, linked)].filter(id => id > 0), highest = reservedSpecChain(projectHome)
      return [...new Set([...specs.map(id => `spec/${id}`), ...[...chainIds(), ...(highest ? [`K${highest}`] : [])].map(id => `chain/${id}`)])]
    },
    revision() { ready(); return board().revision },
    fingerprint() {
      ready()
      const specs = folders(), progress = specs.map(id => { const own = STARTED.has(recordOf(id)?.state) ? ownProgress(id) : undefined; return own === null ? 'unknown' : own })
      const versions = [ticketStorePath, trashPath, ...specs.flatMap(id => SPEC_FILES.map(name => fileOf(id, name))), ...chainIds().map(chainFile)].map(file => `${file}=${versionOf(file)}`)
      const links = db.prepare('SELECT COUNT(*) AS count, MAX(updated_at) AS at, SUM(tombstoned) AS gone FROM jira_links').get()
      return createHash('sha1').update([standing, JSON.stringify([localRepositories(), links, progress]), configuration.version(), ...sources.map(source => source.fingerprint()), ...versions].join('\n')).digest('hex')
    },
    chainOf(spec) { ready(); return chains().find(chain => chain.specs.includes(spec))?.id ?? null },
    underWay() {
      ready()
      const all = chains(), here = (id: number): boolean => !!checkoutsInUse(projectHome, id), started = (id: number): boolean => STARTED.has(stateOf(id))
      const moving = all.filter(chain => chain.state === 'running' || chain.state === 'held'), next = new Set(moving.flatMap(chain => chain.specs))
      return [
        ...all.filter(chain => moving.includes(chain) || chain.specs.some(started)).map(chain => ({ item: { chain: chain.id }, here: chain.specs.some(here) })),
        ...cards().filter(id => started(id) || (next.has(id) && !['closed', 'discarded'].includes(String(stateOf(id))))).map(id => ({ item: { spec: id }, here: here(id) })),
      ]
    },
    earlierWork(item) {
      ready()
      const chain = chains().find(candidate => 'chain' in item ? candidate.id === item.chain : candidate.specs.includes(item.spec))
      // Where the chain goes on: one that stopped is started again before any after it, and there is nothing of it to merge.
      const next = 'spec' in item ? item.spec : chain?.specs.find(id => !!cardOf(id) && !['delivered', 'closed', 'discarded'].includes(String(stateOf(id))))
      if (!chain || next === undefined) return null
      const number = chain.specs.slice(0, chain.specs.indexOf(next)).find(id => STARTED.has(stateOf(id)) && !checkoutsInUse(projectHome, id))
      if (number === undefined) return null
      const delivery = recordOf(number)?.delivery, prUrl = isObject(delivery) && typeof delivery.prUrl === 'string' ? delivery.prUrl : undefined
      return { number, ...(prUrl ? { prUrl } : {}) }
    },
    unset() { ready(); return configuration.unset() },
    acceptCommands(contents) {
      const specs = [...contents].flatMap(([local, content]) => local.startsWith('spec/') ? [content] : [])
      if (commands.accept(commandHashes({ settings: contents.get('settings'), specs }))) deps.settingsChanged(['checks'])
    },
  }
}
