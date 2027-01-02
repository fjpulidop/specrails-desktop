/**
 * The supervisor of the rails, running: on every pass it looks at each Spec that is
 * being built with nobody present, decides (`superviseRail`) and acts. It talks to
 * the agent, stops the work when a rule says so, watches the pull request's checks
 * after a delivery, and writes one line for each thing it does, so the person sees
 * on their return what happened while they were away.
 *
 * Everything it knows between passes is in the Spec's own folder: a restart of the
 * app loses nothing, and the next pass simply carries on.
 */
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { isAppClosing } from '../../../process-admission'
import { closeSpec, pullRequestClosed, startBuilding, stopBuilding, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { buildsHere, changeSpec, onBoard, saveChain, specRules, type SpecChange } from '../../specs/runtime/spec-records'
import { listSpecChains, listSpecRecords, readSpecRecord, specRecordDir } from '../../specs/runtime/spec-record-store'
import { chainOfSpec, holdForClosedPullRequest, type SpecChain } from '../../specs/domain/spec-chain'
import type { SpecProgress } from '../../specs/domain/spec-progress'
import { inOneLine } from '../../../turn-failure'
import { isDue, tryAfter, type EngineWait, type WaitReason } from '../domain/engine-wait'
import { RAIL_TEXTS, superviseRail, type CiState, type RailAction, type RailFacts } from '../domain/supervisor'
import { coreWorkspace, type BuildEnv } from './build-service'
import { checkoutsInUse, readSpecWorkspace, readStoredVerification } from './spec-workspace'
import { SPECRAILS } from '../../specs/domain/spec-history'
import { shareOpened, unopenedParts } from './unopened-pull-requests'
import type { Gap } from '../../power/awake'
import { GIT } from '../../../delivery-failure'
import type { Needs } from './harness-failure'

type RailLogCode = 'started' | 'continued' | 'warned-budget' | 'warned-no-progress' | 'woken-ci' | 'woken-conflict' | 'stopped' | 'finished' | 'ended-budget' | 'ended-failure' | 'ended-mission' | 'waiting-quota' | 'waiting-network' | 'waiting-provider' | 'waiting-signin' | 'waiting-engine' | 'waiting-limit' | 'waiting-hour' | 'waiting-delivery' | 'waiting-ci' | 'waiting-queue' | 'resumed' | 'rejoined' | 'slept' | 'closed'
/** `checks`: what those of its pull request said when it ended without them passing. Still running, how they end is written later (`noteLateChecks`). */
export interface RailLogLine { at: string; code: RailLogCode; detail?: string; checks?: CiState }
/** What a delivery could not go out for: git, or the engine of its reviewer. */
export interface DeliveryWait extends Needs {
  since: string
  /** How many went out for the same, one after another, and when the next one does. */
  tries: number; next: string
}
export interface RailState {
  started: boolean
  turnsSeen: number
  idleTurns: number
  lastContent?: string
  /** Its last turns failed with nothing done: how many in a row, when the last one was seen, and why. */
  failing?: { times: number; at: string } & TurnFailure
  told: { budget?: boolean; noProgress?: boolean }
  /** The delivered commit whose failing checks the agent was already woken for. */
  wokenFor?: string
  /** The head whose merge conflict the agent was already woken for, after its rail had finished. */
  conflictFor?: string
  harnessFailures: number
  finished?: boolean
  /** Why it is waiting. */
  waiting?: string
  /** The work is done and its delivery waits for something that passes. */
  deliver?: DeliveryWait
  /** The person is asked for what it waits for, for all that wait for the same (`of`: an engine, or git): what, since when they wait, and what was said. */
  asks?: { why: 'signin' | 'engine'; of: string; said: string; since: string }
  /** The person launched it then: they were here, so what had failed before may be there now. */
  launchedAt?: string
  /** It left its rail then, because the person wrote: it goes back once they have not written for a while. */
  leftAt?: string
  /** The person asked its agent to put its delivered pull request right, at this head (see spec-merge). */
  resolving?: { reason: 'conflict' | 'checks-failing' | 'behind'; head: string; at: string }
  /** What its agent was told last: how many of its turns had ended by then, which run of the app said it, and until when the agent was seen at it. */
  said?: { about: string; turns: number; run: string; at: string; seen?: string }
  /** Its turns that the app cut when it closed or fell, which are not among the ended ones: how many, and how long they had worked. */
  cut?: { turns: number; workedMs: number }
  log: RailLogLine[]
}

/** Why its agent could not do a turn (see `SpecStop`), and what it said. */
interface TurnFailure { code: NonNullable<SpecStop['code']>; said: string }
export interface ConversationFacts {
  turnLive: boolean
  /** Why its engine takes no work now. */
  held: 'no' | WaitReason
  /** The same, as its last turns say it: which engine, since when, and when one more is worth a try. */
  wait?: EngineWait & { engine: string }
  /** Its own last turns failed, for whatever it was: when it may try again, and what was said. */
  own?: EngineWait & { engine: string }
  /** Its last turn was cut by something that passes: it says nothing about the work. */
  isLastCut?: boolean
  isUnheard?: boolean
  /** Up to this moment, with the turn that is running. */
  workedMs: number
  spentUsd: number | null
  /** How many turns of the agent have ended so far. */
  turnsEnded: number
  /** The last one failed. */
  failure?: TurnFailure
  /** What those took: it changes when a turn ends, and not with the clock. */
  endedMs?: number
  /** The turn that is running started then, and what it takes is in `workedMs`. */
  workingSince?: string
  /** The step of its plan the agent is on. */
  step?: SpecProgress['step']
}
export interface RailPorts {
  /** The projects whose Specs may be on a rail. */
  projects(): Array<{ projectId: string; env: BuildEnv }>
  conversation(conversationId: string, since: string): ConversationFacts | undefined
  /** Why nothing said in a conversation would get anywhere until the person does something about it. Null: it would, or it is on its way here. */
  unattended?(conversationId: string): Pick<SpecStop, 'rule' | 'reason'> | null
  /** A new turn for an agent that is idle. The same key is delivered once: `skipped` when it was already. */
  say(conversationId: string, text: string, key: string): void | Promise<'started' | 'skipped'>
  /** When the last thing was said in a conversation, by anybody. */
  lastSaidAt?(conversationId: string): string | null
  /** Whether the person asked for what the agent of a conversation is at, wherever they were (server/asked-by-person.ts). */
  askedByPerson?(conversationId: string): boolean
  /** A note into the turn that is running. */
  note(conversationId: string, text: string): void
  /** Cuts the turn that is running. `by`: the rule that ran out, or another computer, which goes on with it. */
  interrupt(conversationId: string, by: 'budget' | 'specrailsFailure' | 'computer' | 'plan'): Promise<void>
  /** Asks again for the delivery of a finished Spec, without its agent. How it ends is noted in its state (`noteDelivery`). */
  deliverAgain?(projectId: string, id: number): void
  /** What the checks of the delivered pull request say. */
  ci(projectId: string, record: SpecRecord): Promise<{ state: CiState; head?: string; detail?: string }>
  /** How many rails may work at once. */
  capacity(): number
  /** A chain changed because the supervisor held it (its pull request was closed): tell whoever shows it. */
  chainMoved?(projectId: string, chain: SpecChain): void
  /** Where a pull request stands: merged, closed without being merged, open, or not known (a reading that failed). */
  pullRequest(projectId: string, prUrl: string): Promise<'merged' | 'closed' | 'open' | 'unknown'>
  /** Whether what a Spec delivered on a branch of this computer, where there is no remote, is in the branch it goes into. One answer for each. */
  branches?(projectId: string, record: SpecRecord): Promise<Array<'merged' | 'open' | 'unknown'>>
  changed(projectId: string, change: SpecChange): void
  /**
   * The supervisor did something on a rail that changes where it stands (it started, waits, was
   * woken, finished) while the Spec itself stays as written: whoever shows that rail reads it again.
   */
  moved(projectId: string, record: SpecRecord): void
  /** Specrails is delivering this Spec right now: its verification, its review or its commit is running. */
  delivering(projectId: string, id: number): boolean
  /** Why no rail of this project may work now: a spending limit of the project or of the app is used up. Null when none is. */
  limitSpent?(projectId: string): string | null
  /** What the list a Spec was launched by has against its going on: its hour limit came while it waited, or what all of them may spend is used up. */
  holds?(projectId: string, id: number): 'hour' | 'limit' | 'plan' | null
  /** How long nothing ran on this computer between two moments. */
  lost?(from: number, to: number): number
  now(): Date
}

export const LOG_LIMIT = 200
const kept = (log: RailLogLine[]): RailLogLine[] => log.slice(-LOG_LIMIT)
const stateFile = (env: Pick<BuildEnv, 'projectHome'>, id: number): string => path.join(specRecordDir(env.projectHome, id), 'supervisor.json')
export const fresh = (log: RailLogLine[] = []): RailState => ({ started: false, turnsSeen: 0, idleTurns: 0, told: {}, harnessFailures: 0, log })

export function readRailState(env: Pick<BuildEnv, 'projectHome'>, id: number): RailState | undefined {
  try { return JSON.parse(fs.readFileSync(stateFile(env, id), 'utf8')) as RailState } catch { return undefined }
}
/** Nothing of a Spec another computer has is written: what is remembered of its rail is that one's. */
export function writeRailState(env: Pick<BuildEnv, 'projectHome' | 'ownership'>, id: number, state: RailState): void {
  if (env.ownership?.elsewhere({ spec: id })) return
  const file = stateFile(env, id), temp = `${file}.${randomUUID()}.tmp`, text = JSON.stringify(state, null, 2) + '\n'
  // One that waits is looked at four times a minute, for hours: what says the same is not written again.
  try { if (fs.readFileSync(file, 'utf8') === text) return } catch { /* Nothing is remembered of it yet. */ }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try { fs.writeFileSync(temp, text, { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file) }
  finally { fs.rmSync(temp, { force: true }) }
}
/** The lines of a wait that ends when something outside answers. A place, and the checks of a pull request, are not one. */
/** What is said of a wait for a plan that is not used up: the list of the Spec leaves the rest of it for the person. */
export const PLAN_KEPT = 'plan-kept'
export const WAITS = /^waiting-(?!queue$|ci$)/
const launches = new Set<() => void>()
/** What is there again: the next pass tries it once, without waiting for its hour. For the turns that wait for it, and for the deliveries. */
const again = { turns: new Set<string>(), deliveries: new Set<string>() }
/** The engines that took no work in the last look. */
let refusing: ReadonlySet<string> = new Set()
/** The person says that what was missing is there, or somebody got past it. `of`: an engine, or git. */
export const tryAgain = (of: string): void => { again.turns.add(of); again.deliveries.add(of) }
/** Tells `listener` each time a Spec is launched. Returns how to stop telling it. */
export function onRailLaunched(listener: () => void): () => void { launches.add(listener); return () => { launches.delete(listener) } }
/**
 * A Spec is launched on a rail, or relaunched after a stop: what the supervisor
 * remembered of the earlier run no longer applies. Its log is kept. Whoever runs the
 * supervisor is told, so that a rail with a place starts at once.
 */
export function resetRailState(env: BuildEnv, id: number): void {
  const previous = readRailState(env, id)
  if (previous || readSpecRecord(env.projectHome, id)?.mode === 'alone') writeRailState(env, id, { ...fresh(previous?.log), ...(previous?.cut ? { cut: previous.cut } : {}), launchedAt: new Date().toISOString() })
  for (const launched of launches) launched()
}
/** Its launch was taken back: nothing is remembered of it. */
export function forgetRailState(env: BuildEnv, id: number): void { fs.rmSync(stateFile(env, id), { force: true }) }
/** A failure of Specrails itself while this Spec was being worked on (a proof, a verification), and closing is not one; any success clears the count. */
export function noteHarnessOutcome(env: BuildEnv, id: number, failed: boolean): void {
  const state = readRailState(env, id)
  if (!state || (failed ? isAppClosing() : state.harnessFailures === 0)) return
  writeRailState(env, id, { ...state, harnessFailures: failed ? state.harnessFailures + 1 : 0 })
}
/** Without a connection the next try is never far: it costs nothing, and what is finished goes out soon after it is back. */
const SOON_MS = 5 * 60_000
/** A delivery ended: it went out, the gate asks something of its agent, Specrails itself failed, or what it needs is not there now and it is asked for again. */
export function noteDelivery(env: BuildEnv, id: number, ended: 'delivered' | 'refused' | 'failed' | Needs, at = Date.now()): void {
  const state = readRailState(env, id)
  if (ended === 'delivered') again.deliveries.add(GIT)
  if (!state) return
  const { deliver } = state
  if (typeof ended === 'string') {
    // It got past what it waited for: whatever waits for the same follows, a turn too.
    if (deliver && ended !== 'failed') tryAgain(deliver.of)
    // One that waited has no turn running: what it waited for is over, and its checks are watched from now on, if it has any.
    const waited = ended === 'delivered' && !!state.waiting, isWatched = waited && !!readSpecRecord(env.projectHome, id)?.delivery?.prUrl
    writeRailState(env, id, { ...state, deliver: undefined, harnessFailures: ended === 'failed' ? state.harnessFailures + 1 : 0, ...(waited ? { waiting: undefined } : {}), ...(isWatched ? { waiting: 'ci', log: kept([...state.log, { at: new Date(at).toISOString(), code: 'waiting-ci' }]) } : {}) })
    return
  }
  const isSame = deliver?.of === ended.of, tries = isSame ? deliver!.tries + 1 : 1, pause = Math.min(tryAfter(tries), ended.why === 'network' ? SOON_MS : Infinity)
  writeRailState(env, id, { ...state, deliver: { ...ended, said: inOneLine(ended.said), since: isSame ? deliver!.since : new Date(at).toISOString(), tries, next: new Date(at + pause).toISOString() } })
}

/** This run of the app: a turn that another one began and that is not among the ended ones was cut. */
const THIS_RUN = randomUUID()
/** What it was told last left no turn behind. It is told again, which takes a mark of its own: the same message is never given twice. */
function afterCut({ said, cut, wokenFor, ...rest }: RailState, workedMs = 0): RailState {
  const isDelivery = said?.about === 'ci' || said?.about === 'conflict'
  return { ...rest, ...(wokenFor && !isDelivery ? { wokenFor } : {}), cut: { turns: (cut?.turns ?? 0) + 1, workedMs: (cut?.workedMs ?? 0) + workedMs } }
}
/** What became of what its agent was told last: until when it was seen at it, or that its turn was cut, and how long it had worked. */
function withLastTurn(state: RailState, { turnLive, turnsEnded }: ConversationFacts, at: string, lost: RailPorts['lost']): RailState {
  const { said } = state
  if (!said || said.turns !== turnsEnded) return state
  if (said.run === THIS_RUN) return turnLive ? { ...state, said: { ...said, seen: at } } : state
  const from = Date.parse(said.at), to = Date.parse(said.seen ?? said.at)
  return afterCut(state, Math.max(0, to - from - (lost?.(from, to) ?? 0)))
}

/** The Specs that are looked after, and shown in Rails. Not one whose card is in the trash, unless a chain still counts on it. */
export function lookedAfter(env: Pick<BuildEnv, 'projectHome' | 'ticketStorePath'>): (record: Pick<SpecRecord, 'id'>) => boolean {
  const here = onBoard(env)
  let chains: SpecChain[] | undefined
  return record => here(record) || !!chainOfSpec(chains ??= listSpecChains(env.projectHome), record.id)
}
export const isRail = (record: SpecRecord): boolean => record.mode === 'alone' && (record.state === 'building' || record.state === 'delivered') && !!record.conversationId
/**
 * This computer works on it, in checkouts that have all that was done so far. What another computer builds is
 * that one's to supervise, and what was just taken from it (with no checkout here, or an old one) waits for
 * the person to start it again here.
 */
export function workedHere(env: Pick<BuildEnv, 'projectHome' | 'ownership'>, record: SpecRecord): boolean {
  return !env.ownership || (env.ownership.builds({ spec: record.id }) && !!checkoutsInUse(env.projectHome, record.id))
}
/**
 * It has one of the places there are, or the next one that is free: it was started just now. One in line, or held by a limit before
 * it began, has none; nor has one that was delivered with no pull request to watch, which the next pass only writes down as finished.
 */
export function hasPlace(env: Pick<BuildEnv, 'projectHome' | 'ownership'>, record: SpecRecord): boolean {
  if (!isRail(record) || !workedHere(env, record) || (record.state === 'delivered' && !deliveredPullRequests(record).length)) return false
  const state = readRailState(env, record.id)
  return !state || (!state.finished && !state.waiting)
}
/** How long the checks of a live delivery are watched: long enough for any CI, short enough that an old delivery never wakes an agent. */
const LIVE_CI_WATCH_MS = 24 * 60 * 60 * 1000
/** A Spec delivered with the person present whose pull request may still fail its checks. */
const isLiveDelivery = (record: SpecRecord, now: number): boolean => (record.mode ?? 'live') === 'live' && record.state === 'delivered' && !!record.conversationId
  && deliveredPullRequests(record).length > 0 && now - Date.parse(record.delivery?.deliveredAt ?? '') < LIVE_CI_WATCH_MS

/** An engine that opens nothing may be back by itself in a while: the person is asked when it is not. */
const ASK_AFTER_MS = 30 * 60_000
/** What only the person can put right, when it has shown that it does not pass by itself. */
function needsPerson({ deliver }: RailState, wait: ConversationFacts['wait'], now: number): RailState['asks'] {
  const failing = deliver ?? (wait && { ...wait, of: wait.engine, said: wait.said ?? '' })
  if (!failing || (failing.why === 'signin' ? failing.tries < 2 : failing.why !== 'engine' || now - Date.parse(failing.since) < ASK_AFTER_MS)) return undefined
  return { why: failing.why as 'signin' | 'engine', of: failing.of, said: failing.said, since: failing.since }
}
/** How long nobody has to say anything for a Spec that the person took off its rail by writing to go back to it. */
const BACK_AFTER_MS = 30 * 60_000
/** Somebody asked something of a Spec that was being built alone, was answered, and has said nothing since: it goes on by itself, as it did. */
function returnToRail(ports: RailPorts, projectId: string, env: BuildEnv, record: SpecRecord, looked: ReturnType<typeof lookedAfter>): SpecRecord {
  if ((record.mode ?? 'live') !== 'live' || record.state !== 'building' || !record.conversationId || !workedHere(env, record)) return record
  const state = readRailState(env, record.id)
  if (!state?.leftAt || !looked(record) || ports.conversation(record.conversationId, record.savedAt ?? record.createdAt)?.turnLive) return record
  const quietSince = Math.max(Date.parse(state.leftAt), Date.parse(ports.lastSaidAt?.(record.conversationId) ?? '') || 0), now = ports.now()
  if (now.getTime() - quietSince < BACK_AFTER_MS) return record
  const change = changeSpec(SPECRAILS, env, record.id, (current, at) => current.state === 'building' ? startBuilding(current, 'alone', at) : current)
  // Its place may be another one's by now: it goes in line.
  writeRailState(env, record.id, { ...state, leftAt: undefined, asks: undefined, waiting: 'queue', log: kept([...state.log, { at: now.toISOString(), code: 'rejoined' }]) })
  ports.changed(projectId, change)
  return change.record
}

/** What a delivery that ends, or the person, leaves in the state of a rail. A look takes seconds: it reads this again and never writes over it. */
function writtenBeside(env: BuildEnv, id: number): Partial<RailState> {
  const now = readRailState(env, id)
  return now ? { harnessFailures: now.harnessFailures, deliver: now.deliver, leftAt: now.leftAt, launchedAt: now.launchedAt, resolving: now.resolving } : {}
}
const writeSeen = (env: BuildEnv, id: number, state: RailState): void => writeRailState(env, id, { ...state, ...writtenBeside(env, id) })

/** One pass over every rail, or only over those that have not started. Returns what it did, for whoever wants to show or test it. */
export async function superviseRails(ports: RailPorts, onlyWaiting = false): Promise<Array<{ projectId: string; id: number; action: RailAction }>> {
  const done: Array<{ projectId: string; id: number; action: RailAction }> = []
  const now = ports.now().getTime()
  const failed = (projectId: string, id: number, error: unknown): void => console.error(`[harness] the rail of ${projectId} #${id} could not be looked at:`, error)
  // One that finished is left alone, before anything else of it is read.
  const states = new Map(ports.projects().flatMap(project => {
    const looked = lookedAfter(project.env)
    return listSpecRecords(project.env.projectHome)
      .map(record => { try { return onlyWaiting ? record : returnToRail(ports, project.projectId, project.env, record, looked) } catch (error) { failed(project.projectId, record.id, error); return record } })
      .filter(record => isRail(record) || isLiveDelivery(record, now))
      .map(record => [{ ...project, record }, readRailState(project.env, record.id) ?? fresh()] as const)
      .filter(([{ env, record }, state]) => !state.finished && workedHere(env, record) && looked(record))
  }))
  const rails = [...states.keys()]
  type Rail = (typeof rails)[number]
  // The places there are go to the rails that already started; the rest wait in the order they were saved.
  // Only a rail takes one of the places: a live delivery whose checks are watched works no more, even one that began on a rail.
  const isPlaced = (rail: Rail): boolean => { const state = states.get(rail)!; return isRail(rail.record) && state.started && !state.waiting }
  let working = rails.filter(isPlaced).length
  // What failed is tried by one at a time: the others wait until it answers that one. Whoever works is read first: they say whether an engine does.
  const trying = new Set<string>(), delivering = new Set<string>(), refused = new Set<string>(), read = ({ record }: Rail) => ports.conversation(record.conversationId!, record.savedAt ?? record.createdAt)
  /** When each one that waits for its engine tried it last in this wait, and which engines were tried in it. */
  const triedAt = new Map<Rail, number>(), tried = new Set<string>()
  // The one that asks the person for all of them, and since when they wait: whoever asks next keeps that hour.
  const asking = new Map<string, Rail>(), since = new Map<string, string>()
  for (const rail of rails) read(rail)
  for (const rail of rails) {
    const facts = read(rail), { deliver, asks } = states.get(rail)!
    if (asks && !asking.has(asks.of)) { asking.set(asks.of, rail); since.set(`${asks.why}:${asks.of}`, asks.since) }
    if (deliver && ports.delivering(rail.projectId, rail.record.id)) delivering.add(deliver.of)
    if (!facts?.wait) continue
    refused.add(facts.wait.engine)
    if (facts.turnLive) trying.add(facts.wait.engine)
    if (facts.own && facts.own.last >= facts.wait.since) { tried.add(facts.wait.engine); triedAt.set(rail, Date.parse(facts.own.last)) }
  }
  // An engine that takes work again, whoever it answered: what is finished and waits for its reviewer goes out too.
  for (const engine of refusing) if (!refused.has(engine)) again.deliveries.add(engine)
  refusing = refused
  // Who has a place, then who gave it up while it waited, then who never began: within each, in the order they were saved.
  // Who already tried in this wait goes behind them all, and first who did it longest ago: the Specs that an engine refuses must not be the only ones that ask.
  const turn = (rail: Rail): number => isPlaced(rail) ? 0 : triedAt.has(rail) ? 3 : states.get(rail)!.started ? 1 : 2
  for (const rail of rails.sort((a, b) => turn(a) - turn(b) || (triedAt.get(a) ?? 0) - (triedAt.get(b) ?? 0) || (a.record.savedAt ?? '').localeCompare(b.record.savedAt ?? ''))) {
    const { env, projectId, record } = rail
    const { launchedAt, resolving } = states.get(rail)!
    let state: RailState = { ...states.get(rail)!, ...writtenBeside(env, record.id) }
    try {
      if (onlyWaiting && (state.started || !isRail(record))) continue
      const unattended = ports.unattended?.(record.conversationId!) ?? undefined
      // With the person there is nothing to stop: its checks are watched again when its mission is back.
      if (unattended && !isRail(record)) continue
      const conversation: ConversationFacts | undefined = read(rail)
        ?? (unattended && { turnLive: false, held: 'no', workedMs: 0, spentUsd: null, turnsEnded: state.turnsSeen })
      if (!conversation) continue
      // A turn ended since the last pass: did the content move?
      if (!conversation.turnLive && conversation.turnsEnded > state.turnsSeen) {
        const workspace = readSpecWorkspace(env.projectHome, record.id)
        // Named as a verification names it: it is compared with what one said of it.
        const content = workspace ? await env.verification.identify(coreWorkspace(env, record.id, workspace)).catch(() => undefined) : undefined
        const isIdle = content !== undefined && content === state.lastContent
        // What passes by itself says nothing of it. Of its first turn nobody knows what was there before it.
        const failed = conversation.failure && !conversation.isLastCut && state.waiting !== 'plan' && (isIdle || state.lastContent === undefined) ? { times: (state.failing?.times ?? 0) + 1, at: ports.now().toISOString(), ...conversation.failure } : undefined
        state = { ...state, turnsSeen: conversation.turnsEnded, idleTurns: conversation.isLastCut || state.waiting === 'plan' ? 0 : state.deliver ? state.idleTurns : isIdle ? state.idleTurns + 1 : 0, failing: failed, ...(content !== undefined ? { lastContent: content } : {}) }
      }
      state = withLastTurn(state, conversation, ports.now().toISOString(), ports.lost)
      const standing = readStoredVerification(env.projectHome, record.id).standing
      /** What the checks of its pull request say now, and of which commit. A turn that its engine cut told it nothing. */
      const readChecks = async (): Promise<{ ci?: RailFacts['ci']; head?: string }> => {
        const checks = await ports.ci(projectId, record).catch(() => ({ state: 'pending' as CiState }))
        const head = (checks as { head?: string }).head ?? record.delivery?.commits.at(-1)
        return { ci: { state: checks.state, wokenForThis: head !== undefined && state.wokenFor === head && !(isRail(record) && conversation.isLastCut), ...('detail' in checks && checks.detail ? { detail: checks.detail } : {}) }, head }
      }
      let { ci, head }: Awaited<ReturnType<typeof readChecks>> = record.state === 'delivered' && !conversation.turnLive ? await readChecks() : {}
      // Since this look began the person may have written, stopped it, launched it again or asked for its pull request to be put right, or another computer taken it: the next look sees it as it is.
      const current = readSpecRecord(env.projectHome, record.id)
      state = { ...state, ...writtenBeside(env, record.id) }
      if (!buildsHere(env, { spec: record.id }) || current?.state !== record.state || current.mode !== record.mode || current.conversationId !== record.conversationId || state.launchedAt !== launchedAt || state.resolving?.at !== resolving?.at) continue
      // Only a rail takes one of the places: a live delivery is watched beside them. What is delivered and has something to put right has one more for all of them.
      const isPlacedNow = isPlaced(rail)
      const queued = isRail(record) && !isPlacedNow && working >= ports.capacity() + (record.state === 'delivered' ? 1 : 0)
      const { wait, own } = conversation, { deliver } = state
      // Whoever launches a Spec is here: what failed before that may be there now.
      const isLaunchedSince = (last: string): boolean => !!launchedAt && launchedAt > last
      // Its own failures in a row space its tries, also when the engine answers the others.
      const failing = wait ?? own
      const mayOwn = !own || isDue(own.next, now) || isLaunchedSince(own.last), isToldTo = !!failing && !trying.has(failing.engine) && (again.turns.has(failing.engine) || isLaunchedSince(failing.last))
      // A mission that waits for the network, from before it was on its rail, holds nothing: what is said next goes on with it.
      const mayTry = isToldTo || (mayOwn && (wait ? conversation.held === wait.why && isDue(wait.next, now) && !trying.has(wait.engine) : !!own || (conversation.held === 'network' && isRail(record))))
      // A spent limit of the project or the app holds the rail like a provider's usage limit: the turn that
      // runs ends, nothing new is said, and it goes on by itself once the limit resets or is raised.
      const hold = isRail(record) ? ports.holds?.(projectId, record.id) ?? null : null
      const limit = conversation.held === 'no' || mayTry || deliver || hold === 'limit' ? ports.limitSpent?.(projectId) ?? (hold === 'limit' ? 'What all of its list may spend is used up.' : null) : null
      // Nothing is cut under a delivery: it is about to end, and it is not the agent who works.
      const isKept = hold === 'plan' && !(conversation.turnLive && ports.delivering(projectId, record.id))
      const held: RailFacts['held'] = hold === 'hour' ? 'hour' : isKept ? 'plan' : conversation.held !== 'no' && !mayTry ? conversation.held : limit ? 'limit' : 'no'
      // What is finished and only waits for git has nothing left to pay for.
      const isHeldToo = !!deliver && (!!limit || isKept) && deliver.of !== GIT
      const undelivered = deliver && { why: isHeldToo ? (limit ? 'limit' as const : 'plan' as const) : deliver.why, isDue: !isHeldToo && !delivering.has(deliver.of) && !ports.delivering(projectId, record.id) && (again.deliveries.has(deliver.of) || isDue(deliver.next, now)) }
      // What they had asked for before they left it alone is, from then on, what it does by itself.
      const isAsked = conversation.turnLive && isRail(record) && (conversation.workingSince ?? '') > (launchedAt ?? '') && !!ports.askedByPerson?.(record.conversationId!)
      // What it was to begin with never reached an agent that failed before it did anything: it is said again.
      const isUnheard = conversation.isUnheard || (!!state.failing && state.said?.about === 'start')
      const decide = (turnLive: boolean): RailAction => superviseRail({ state: record.state, mode: record.mode, rules: specRules(env, record).rules, turnLive, ...(isAsked ? { isAsked } : {}), started: state.started, queued, held, ...(undelivered && isRail(record) ? { undelivered } : {}), workedMs: conversation.workedMs + (state.cut?.workedMs ?? 0), spentUsd: conversation.spentUsd,
        idleTurns: state.idleTurns, sameFailure: standing && standing.candidateHash === state.lastContent && !standing.deliverable ? standing.repeats : 0, harnessFailures: state.harnessFailures, told: state.told, ...(state.failing ? { failing: { ...state.failing, agoMs: now - Date.parse(state.failing.at) } } : {}), ...(failing?.said ? { lastSaid: failing.said } : {}), ...(isUnheard ? { isUnheard } : {}), ...(unattended ? { unattended } : {}), ...(ci ? { ci } : {}) })
      let action = decide(conversation.turnLive)
      const at = ports.now().toISOString()
      const log = (code: RailLogCode, detail?: string, checks?: CiState): RailLogLine[] => kept([...state.log, { at, code, ...(detail ? { detail } : {}), ...(checks ? { checks } : {}) }])
      // Asked by one of those that wait for it, once one of them has tried, until it is there again. One that is over, whose checks run or whose hour limit has come needs nobody for it.
      const isOver = !isRail(record) || action.kind === 'finish' || action.kind === 'stop' || (action.kind === 'wait' && (action.why === 'ci' || action.why === 'hour'))
      const need = isOver || (wait && !deliver && !tried.has(wait.engine)) ? undefined : needsPerson(state, wait, now), { asks } = state
      if (need && (asking.get(need.of) ?? rail) === rail) { asking.set(need.of, rail); if (asks?.of !== need.of || asks.why !== need.why) state = { ...state, asks: { ...need, since: since.get(`${need.why}:${need.of}`) ?? need.since } } }
      else if (asks) state = { ...state, asks: undefined }
      if (asks && asks.of !== state.asks?.of && asking.get(asks.of) === rail) asking.delete(asks.of)
      // One that has only waited since it was launched begins with the first turn that its engine answers, whatever it was told.
      const hasBegun = state.log.some(line => line.at >= (launchedAt ?? '') && !line.code.startsWith('waiting-'))
      // Its engine answers: the wait is over. The last line says whether there was one. That of a delivery ends when it goes out.
      if (conversation.turnLive && conversation.held === 'no' && !deliver && WAITS.test(state.log.at(-1)?.code ?? '')) state = { ...state, log: log(hasBegun ? 'resumed' : 'started') }
      const conversationId = record.conversationId!
      // A delivery in flight is Specrails' own work (verification, review, commit), not the agent's, and it may be
      // about to succeed: nothing is stopped, cut or ended under it. The next pass decides, on what the delivery left.
      if ((action.kind === 'stop' || action.kind === 'finish') && ports.delivering(projectId, record.id)) {
        states.set(rail, state)
        writeSeen(env, record.id, state)
        done.push({ projectId, id: record.id, action: { kind: 'none' } })
        continue
      }
      if (action.kind === 'tell') {
        if (conversation.turnLive) ports.note(conversationId, action.text)
        else {
          // Written before it is said. What cannot be remembered is not said: each look would say it again, and each time would be paid.
          state = { ...state, said: { about: action.about, turns: state.turnsSeen, run: THIS_RUN, at } }
          writeSeen(env, record.id, state)
          const answer = await ports.say(conversationId, action.text, `rail:${projectId}:${record.id}:${action.about}:${state.turnsSeen}:${head ?? ''}:${record.savedAt ?? ''}${state.cut ? `:${state.cut.turns}` : ''}`)
          // Said before, and no turn runs nor has ended since: the next look says it anew.
          if (answer === 'skipped') { state = afterCut(state); states.set(rail, state); writeSeen(env, record.id, state); continue }
        }
        if (wait) { trying.add(wait.engine); again.turns.delete(wait.engine) }
        if (isRail(record) && !conversation.turnLive && !isPlacedNow) working++
        // A try of a wait says nothing new: that it is over is written when the engine answers.
        const isWorth = !(wait && conversation.held !== 'no') && !WAITS.test(state.log.at(-1)?.code ?? '')
        if (action.about === 'start') state = { ...state, started: true, waiting: undefined, ...(isWorth ? { log: log('started') } : {}) }
        else if (action.about === 'continue') state = { ...state, waiting: undefined, ...(isWorth ? { log: log(hasBegun ? 'continued' : 'started') } : {}) }
        else if (action.about === 'budget') state = { ...state, told: { ...state.told, budget: true }, log: log('warned-budget') }
        else if (action.about === 'noProgress') state = { ...state, told: { ...state.told, noProgress: true }, waiting: undefined, log: log('warned-no-progress') }
        else state = { ...state, ...(head ? { wokenFor: head, ...(action.about === 'conflict' ? { conflictFor: head } : {}) } : {}), waiting: undefined, ...(isWorth ? { log: log(action.about === 'ci' ? 'woken-ci' : 'woken-conflict', ci?.detail?.slice(0, 300)) } : {}) }
      } else if (action.kind === 'deliver') {
        delivering.add(deliver!.of)
        again.deliveries.delete(deliver!.of)
        ports.deliverAgain?.(projectId, record.id)
      } else if (action.kind === 'wait') {
        if (action.interrupt) await ports.interrupt(conversationId, isKept ? 'plan' : 'budget').catch(() => undefined)
        const code: RailLogCode = deliver && action.why === deliver.why ? 'waiting-delivery' : action.why === 'plan' ? 'waiting-quota' : `waiting-${action.why}`
        const detail = action.why === 'limit' ? limit : action.why === 'plan' ? PLAN_KEPT : code === 'waiting-delivery' ? deliver!.said : action.why === own?.why ? own.said : undefined
        state = { ...state, waiting: action.why, ...(state.log.at(-1)?.code === code && (state.log.at(-1)?.detail === PLAN_KEPT) === (detail === PLAN_KEPT) ? {} : { log: log(code, detail ?? undefined) }) }
      } else if (action.kind === 'stop') {
        if (action.interrupt) await ports.interrupt(conversationId, action.rule).catch(() => undefined)
        if (!buildsHere(env, { spec: record.id })) continue
        // Only work that is still being built is stopped: a Spec that reached its delivery meanwhile keeps it.
        const { rule, reason, code } = action
        const change = changeSpec(SPECRAILS, env, record.id, (current, when) => current.state === 'building' ? stopBuilding(current, { rule, reason, code }, when) : current)
        if (change.record.state === 'stopped') {
          ports.changed(projectId, change)
          state = { ...state, waiting: undefined, log: log('stopped', `${rule}: ${reason}`) }
          // A clean stop: one last short turn to leave written where the work is, if it went on since it was launched and there is somebody to say it to. Said once per stop.
          if (state.started && !unattended && !code) ports.say(conversationId, `The work on this Spec has been stopped: ${reason} In one short turn, record with decide where you are leaving it: what is done and what would come next. Change nothing else.`, `rail:${projectId}:${record.id}:stopped:${state.turnsSeen}`)
        }
      } else if (action.kind === 'finish') {
        if (action.interrupt) {
          await ports.interrupt(conversationId, action.why).catch(() => undefined)
          // Its checks are not read while a turn runs, and how it ended depends on them.
          ;({ ci, head } = await readChecks())
          if (!buildsHere(env, { spec: record.id })) continue
          const ended = decide(false)
          if (ended.kind === 'finish') action = ended
        }
        state = { ...state, finished: true, waiting: undefined, log: log(action.why === 'passing' ? 'finished' : action.why === 'budget' ? 'ended-budget' : action.why === 'mission' ? 'ended-mission' : 'ended-failure', undefined, action.why === 'passing' && ci?.state !== 'none' ? undefined : ci?.state) }
      }
      // The place it leaves is for the next one in line, in this same pass.
      if (isPlacedNow && (state.finished || state.waiting || state.log.at(-1)?.code === 'stopped')) working--
      const last = state.log.at(-1)
      states.set(rail, state)
      writeSeen(env, record.id, state)
      // A stop already went out with the Spec it changed; anything else the supervisor noted is only known here.
      // So is what it asks of the person: a try writes no line.
      if ((last && last.at === at && last.code !== 'stopped') || state.asks !== asks) ports.moved(projectId, record)
      done.push({ projectId, id: record.id, action })
    } catch (error) { failed(projectId, record.id, error) }
  }
  // Whoever waited for it has tried it in this look, or nobody waits for it.
  if (!onlyWaiting) for (const said of [again.turns, again.deliveries]) for (const of of said) if (!trying.has(of) && !delivering.has(of)) said.delete(of)
  return done
}

/** The pull requests a delivery opened, one per repository that has a remote. */
export function deliveredPullRequests(record: Pick<SpecRecord, 'delivery'>): string[] {
  return [...new Set([record.delivery?.prUrl, ...(record.delivery?.pullRequests ?? []).map(item => item.prUrl)].filter((url): url is string => !!url))]
}
/**
 * A delivered Spec whose pull requests were all merged is closed: its work is in. So is one that stayed on a
 * branch of this computer, once the person brought it in by hand. One whose pull request was closed without
 * being merged stops (`prClosed`): its work did not go in, and the person launches it again or discards it
 * instead of it waiting forever. Every delivered Spec this computer has is looked at, live or on a rail, and
 * far less often than the rails. A reading that fails changes nothing.
 */
export async function closeMergedSpecs(ports: Pick<RailPorts, 'projects' | 'pullRequest' | 'branches' | 'changed' | 'chainMoved'>): Promise<Array<{ projectId: string; id: number; state: 'closed' | 'stopped' }>> {
  const settled: Array<{ projectId: string; id: number; state: 'closed' | 'stopped' }> = []
  for (const { projectId, env } of ports.projects()) {
    const looked = lookedAfter(env)
    // The Specs of a chain share one: it is asked for once.
    const asked = new Map<string, ReturnType<RailPorts['pullRequest']>>()
    const stateOf = (url: string): ReturnType<RailPorts['pullRequest']> => {
      const answer = asked.get(url) ?? ports.pullRequest(projectId, url).catch(() => 'unknown' as const)
      asked.set(url, answer)
      return answer
    }
    for (const change of shareOpened(env)) ports.changed(projectId, change)
    for (const record of listSpecRecords(env.projectHome)) {
      // One that still has a part with no pull request is not in, whatever became of the others.
      if (record.state !== 'delivered' || !buildsHere(env, { spec: record.id }) || unopenedParts(env, record).length) continue
      const urls = deliveredPullRequests(record), stayed = record.delivery?.pullRequests?.some(({ local }) => local)
      if (!(urls.length || stayed) || !looked(record)) continue
      const states: string[] = stayed ? await ports.branches?.(projectId, record).catch(() => ['unknown']) ?? ['unknown'] : []
      for (const url of urls) states.push(await stateOf(url))
      if (!states.length) continue
      const next = states.every(state => state === 'merged') ? 'closed' as const : states.includes('closed') && !states.includes('unknown') ? 'stopped' as const : null
      // It may have moved while GitHub was asked, or be another computer's by now: only a Spec that is still delivered, here, changes.
      if (!next || !buildsHere(env, { spec: record.id })) continue
      const change = changeSpec(SPECRAILS, env, record.id, (current, at) => current.state !== 'delivered' ? current : next === 'closed' ? closeSpec(current, at, true) : pullRequestClosed(current, at))
      if (change.record.state !== next) continue
      ports.changed(projectId, change)
      settled.push({ projectId, id: record.id, state: next })
      // Its chain neither goes on nor says it is done: it waits, held, for the person to launch it again or discard it. One that another computer has, that one holds.
      if (next === 'stopped') {
        const chain = chainOfSpec(listSpecChains(env.projectHome), record.id)
        if (chain && buildsHere(env, { chain: chain.id })) {
          const held = holdForClosedPullRequest(chain, change.record.updatedAt)
          if (held !== chain) ports.chainMoved?.(projectId, saveChain(env, held))
        }
      }
    }
  }
  return settled
}

/** The rail of a delivered Spec that ended while the checks of its pull request were running, as long as nobody has gone on with it. */
function leftRunning(env: BuildEnv, record: SpecRecord | undefined): RailState | undefined {
  const state = record?.mode === 'alone' && record.state === 'delivered' && buildsHere(env, { spec: record.id }) ? readRailState(env, record.id) : undefined
  return state?.finished && state.log.at(-1)?.checks === 'pending' ? state : undefined
}
/**
 * How those checks ended, written once: whoever was told that its limit ran out is told the rest. Nobody is woken, and no other
 * rail waits for it. What passes may be what the next Spec of its chain delivered on top; what fails has to be its own, and what
 * somebody else put there is in their hands. Looked at after the merges, so what is in, or was closed, says nothing any more.
 */
export async function noteLateChecks(ports: Pick<RailPorts, 'projects' | 'ci' | 'moved' | 'now'>): Promise<void> {
  for (const { projectId, env } of ports.projects()) {
    for (const record of listSpecRecords(env.projectHome).filter(one => leftRunning(env, one))) {
      const checks = await ports.ci(projectId, record).catch(() => null)
      if (checks?.state !== 'passing' && checks?.state !== 'failing') continue
      const isOf = ({ delivery }: SpecRecord): boolean => !checks.head || !!delivery?.commits.includes(checks.head)
      if (!isOf(record) && !(checks.state === 'passing' && listSpecRecords(env.projectHome).some(isOf))) continue
      const state = leftRunning(env, readSpecRecord(env.projectHome, record.id)), at = ports.now().toISOString()
      if (!state) continue
      writeRailState(env, record.id, { ...state, log: checks.state === 'passing' ? [...state.log, { at, code: 'finished' as const }].slice(-LOG_LIMIT) : [...state.log.slice(0, -1), { ...state.log.at(-1)!, at, checks: checks.state }] })
      ports.moved(projectId, record)
    }
  }
}

/** How long after its delivery a pull request that stops merging cleanly still wakes its agent. */
const CONFLICT_WATCH_MS = 7 * 24 * 60 * 60 * 1000
/** Whether `record` was delivered after `other`; within the same millisecond the later Spec (a chain's next one) is. */
export function deliveredLater(record: SpecRecord, other: SpecRecord): boolean {
  const at = record.delivery?.deliveredAt ?? '', otherAt = other.delivery?.deliveredAt ?? ''
  return at === otherAt ? record.id > other.id : at > otherAt
}
/**
 * A delivered pull request that no longer merges cleanly (another one went in first) wakes the agent that
 * delivered it, once per head: on a rail it brings its branch up to date and delivers again; with the person
 * present it tells them first. The CI of what it then delivers is watched again. Specs that share a pull
 * request (a chain) wake only the one that delivered last. Looked at far less often than the rails.
 */
export async function wakeConflictedDeliveries(ports: Pick<RailPorts, 'projects' | 'conversation' | 'ci' | 'say' | 'moved' | 'now' | 'unattended'>): Promise<Array<{ projectId: string; id: number }>> {
  const woken: Array<{ projectId: string; id: number }> = []
  const now = ports.now().getTime()
  for (const { projectId, env } of ports.projects()) {
    const latest = new Map<string, SpecRecord>(), looked = lookedAfter(env)
    for (const record of listSpecRecords(env.projectHome)) {
      if (record.state !== 'delivered' || !record.conversationId) continue
      if (!(now - Date.parse(record.delivery?.deliveredAt ?? '') < CONFLICT_WATCH_MS) || !workedHere(env, record) || !looked(record)) continue
      for (const url of deliveredPullRequests(record)) {
        const seen = latest.get(url)
        if (!seen || deliveredLater(record, seen)) latest.set(url, record)
      }
    }
    for (const record of new Set(latest.values())) {
      // It is woken when its mission is back, and once it ends what it is at: the person may have asked for just that.
      if (ports.unattended?.(record.conversationId!) || ports.conversation(record.conversationId!, record.savedAt ?? record.createdAt)?.turnLive) continue
      const checks = await ports.ci(projectId, record).catch(() => null)
      if (checks?.state !== 'conflict' || !workedHere(env, record)) continue
      const head = checks.head ?? record.delivery?.commits.at(-1) ?? ''
      const state = readRailState(env, record.id) ?? fresh()
      if (state.conflictFor === head) continue
      // Watched again: what the agent delivers next has its checks read like any delivery's.
      const watched: RailState = { ...state, conflictFor: head, finished: false, started: true, waiting: undefined }
      if (isRail(record)) {
        // With nobody there it is one more thing that its rail has to do, with its limits, its place in line and its engine: the next look at them tells it.
        writeRailState(env, record.id, { ...watched, wokenFor: undefined, waiting: 'ci' })
      } else {
        ports.say(record.conversationId!, RAIL_TEXTS.conflictLive(checks.detail ?? ''), `delivered:${projectId}:${record.id}:conflict:${head}`)
        writeRailState(env, record.id, { ...watched, wokenFor: head, log: kept([...state.log, { at: ports.now().toISOString(), code: 'woken-conflict', ...(checks.detail ? { detail: checks.detail.slice(0, 300) } : {}) }]) })
      }
      ports.moved(projectId, record)
      woken.push({ projectId, id: record.id })
    }
  }
  return woken
}

/** Shorter than this, that nothing ran is not worth a line. */
const WORTH_SAYING_MS = 10 * 60_000
/** The last thing the supervisor did for a Spec, and its whole log, with when nothing ran here while it was on its rail. */
/** The person goes on without what the checks of a delivery say: nobody waits for them any more. How they end is written later, as of any that ended with them running. */
export function finishWithoutChecks(env: BuildEnv, id: number, at: string): void {
  const state = readRailState(env, id)
  if (!state || state.finished || readSpecRecord(env.projectHome, id)?.state !== 'delivered') return
  const { waiting: _over, ...rest } = state
  writeRailState(env, id, { ...rest, finished: true, log: kept([...state.log, { at, code: 'finished', checks: 'pending' }]) })
}

export function railLog(env: BuildEnv, id: number, gaps: readonly Gap[] = []): { last?: RailLogLine; log: RailLogLine[] } {
  const state = readRailState(env, id), log = state?.log ?? [], first = log[0], last = log.at(-1)
  if (!first || !last) return { log }
  const isOver = state!.finished || last.code === 'stopped'
  const lost = gaps.filter(({ from, to }) => to > first.at && (!isOver || from < last.at) && Date.parse(to) - Date.parse(from) >= WORTH_SAYING_MS)
    .map(({ from, to, closed }): RailLogLine => ({ at: to, code: closed ? 'closed' : 'slept', detail: `${from}/${to}` }))
  return { last, log: lost.length ? [...log, ...lost].sort((a, b) => a.at.localeCompare(b.at)) : log }
}
