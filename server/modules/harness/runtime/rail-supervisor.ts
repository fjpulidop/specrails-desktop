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
import { closeSpec, pullRequestClosed, stopBuilding, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { buildsHere, changeSpec, onBoard, saveChain, specRules, type SpecChange } from '../../specs/runtime/spec-records'
import { listSpecChains, listSpecRecords, readSpecRecord, specRecordDir } from '../../specs/runtime/spec-record-store'
import { chainOfSpec, holdForClosedPullRequest, type SpecChain } from '../../specs/domain/spec-chain'
import type { SpecProgress } from '../../specs/domain/spec-progress'
import { RAIL_TEXTS, superviseRail, type CiState, type RailAction, type RailFacts } from '../domain/supervisor'
import { coreWorkspace, type BuildEnv } from './build-service'
import { checkoutsInUse, readSpecWorkspace, readStoredVerification } from './spec-workspace'
import { SPECRAILS } from '../../specs/domain/spec-history'
import { shareOpened, unopenedParts } from './unopened-pull-requests'

type RailLogCode = 'started' | 'continued' | 'warned-budget' | 'warned-no-progress' | 'woken-ci' | 'woken-conflict' | 'stopped' | 'finished' | 'ended-budget' | 'ended-failure' | 'ended-mission' | 'waiting-quota' | 'waiting-network' | 'waiting-limit' | 'waiting-ci' | 'waiting-queue'
/** `checks`: what those of its pull request said when it ended without them passing. Still running, how they end is written later (`noteLateChecks`). */
export interface RailLogLine { at: string; code: RailLogCode; detail?: string; checks?: CiState }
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
  /** Why it is waiting, so the same wait is written once. */
  waiting?: string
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
  held: 'no' | 'quota' | 'network'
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
  /** A new turn for an agent that is idle. The same key is delivered once. */
  say(conversationId: string, text: string, key: string): void
  /** A note into the turn that is running. */
  note(conversationId: string, text: string): void
  /** Cuts the turn that is running. `by`: the rule that ran out, or another computer, which goes on with it. */
  interrupt(conversationId: string, by: 'budget' | 'specrailsFailure' | 'computer'): Promise<void>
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
  now(): Date
}

export const LOG_LIMIT = 200
const stateFile = (env: Pick<BuildEnv, 'projectHome'>, id: number): string => path.join(specRecordDir(env.projectHome, id), 'supervisor.json')
export const fresh = (log: RailLogLine[] = []): RailState => ({ started: false, turnsSeen: 0, idleTurns: 0, told: {}, harnessFailures: 0, log })

export function readRailState(env: Pick<BuildEnv, 'projectHome'>, id: number): RailState | undefined {
  try { return JSON.parse(fs.readFileSync(stateFile(env, id), 'utf8')) as RailState } catch { return undefined }
}
/** Nothing of a Spec another computer has is written: what is remembered of its rail is that one's. */
export function writeRailState(env: BuildEnv, id: number, state: RailState): void {
  if (env.ownership?.elsewhere({ spec: id })) return
  const file = stateFile(env, id), temp = `${file}.${randomUUID()}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try { fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file) }
  finally { fs.rmSync(temp, { force: true }) }
}
const launches = new Set<() => void>()
/** Tells `listener` each time a Spec is launched. Returns how to stop telling it. */
export function onRailLaunched(listener: () => void): () => void { launches.add(listener); return () => { launches.delete(listener) } }
/**
 * A Spec is launched on a rail, or relaunched after a stop: what the supervisor
 * remembered of the earlier run no longer applies. Its log is kept. Whoever runs the
 * supervisor is told, so that a rail with a place starts at once.
 */
export function resetRailState(env: BuildEnv, id: number): void {
  const previous = readRailState(env, id)
  if (previous) writeRailState(env, id, { ...fresh(previous.log), ...(previous.cut ? { cut: previous.cut } : {}) })
  for (const launched of launches) launched()
}
/** Its launch was taken back: nothing is remembered of it. */
export function forgetRailState(env: BuildEnv, id: number): void { fs.rmSync(stateFile(env, id), { force: true }) }
/** A failure of Specrails itself while this Spec was being worked on, and closing is not one; any success clears the count. */
export function noteHarnessOutcome(env: BuildEnv, id: number, failed: boolean): void {
  const state = readRailState(env, id)
  if (!state || (failed ? isAppClosing() : state.harnessFailures === 0)) return
  writeRailState(env, id, { ...state, harnessFailures: failed ? state.harnessFailures + 1 : 0 })
}

/** This run of the app: a turn that another one began and that is not among the ended ones was cut. */
const THIS_RUN = randomUUID()
/** What became of what its agent was told last. When its turn was cut it is told again, which takes a mark of its own: the same message is never given twice. */
function withLastTurn(state: RailState, { turnLive, turnsEnded }: ConversationFacts, at: string): RailState {
  const { said, cut, wokenFor, ...rest } = state
  if (!said || said.turns !== turnsEnded) return state
  if (said.run === THIS_RUN) return turnLive ? { ...state, said: { ...said, seen: at } } : state
  const isDelivery = said.about === 'ci' || said.about === 'conflict'
  return { ...rest, ...(wokenFor && !isDelivery ? { wokenFor } : {}), cut: { turns: (cut?.turns ?? 0) + 1, workedMs: (cut?.workedMs ?? 0) + Date.parse(said.seen ?? said.at) - Date.parse(said.at) } }
}

/** The Specs that are looked after, and shown in Rails. Not one whose card is in the trash, unless a chain still counts on it. */
export function lookedAfter(env: Pick<BuildEnv, 'projectHome' | 'ticketStorePath'>): (record: Pick<SpecRecord, 'id'>) => boolean {
  const here = onBoard(env)
  let chains: SpecChain[] | undefined
  return record => here(record) || !!chainOfSpec(chains ??= listSpecChains(env.projectHome), record.id)
}
const isRail = (record: SpecRecord): boolean => record.mode === 'alone' && (record.state === 'building' || record.state === 'delivered') && !!record.conversationId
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
  return !state || (!state.finished && (state.started || !state.waiting))
}
/** How long the checks of a live delivery are watched: long enough for any CI, short enough that an old delivery never wakes an agent. */
const LIVE_CI_WATCH_MS = 24 * 60 * 60 * 1000
/** A Spec delivered with the person present whose pull request may still fail its checks. */
const isLiveDelivery = (record: SpecRecord, now: number): boolean => (record.mode ?? 'live') === 'live' && record.state === 'delivered' && !!record.conversationId
  && deliveredPullRequests(record).length > 0 && now - Date.parse(record.delivery?.deliveredAt ?? '') < LIVE_CI_WATCH_MS

/** One pass over every rail, or only over those that have not started. Returns what it did, for whoever wants to show or test it. */
export async function superviseRails(ports: RailPorts, onlyWaiting = false): Promise<Array<{ projectId: string; id: number; action: RailAction }>> {
  const done: Array<{ projectId: string; id: number; action: RailAction }> = []
  const now = ports.now().getTime()
  // One that finished is left alone, before anything else of it is read.
  const states = new Map(ports.projects().flatMap(project => {
    const looked = lookedAfter(project.env)
    return listSpecRecords(project.env.projectHome).filter(record => isRail(record) || isLiveDelivery(record, now))
      .map(record => [{ ...project, record }, readRailState(project.env, record.id) ?? fresh()] as const)
      .filter(([{ env, record }, state]) => !state.finished && workedHere(env, record) && looked(record))
  }))
  const rails = [...states.keys()]
  // The places there are go to the rails that already started; the rest wait in the order they were saved.
  // Only a rail takes one of the places: a live delivery whose checks are watched works no more, even one that began on a rail.
  let working = rails.filter(rail => isRail(rail.record)).map(rail => states.get(rail)!).filter(state => state.started).length
  for (const rail of rails.sort((a, b) => (a.record.savedAt ?? '').localeCompare(b.record.savedAt ?? ''))) {
    const { env, projectId, record } = rail
    let state = states.get(rail)!
    if (onlyWaiting && (state.started || !isRail(record))) continue
    const unattended = ports.unattended?.(record.conversationId!) ?? undefined
    // With the person there is nothing to stop: its checks are watched again when its mission is back.
    if (unattended && !isRail(record)) continue
    const conversation: ConversationFacts | undefined = ports.conversation(record.conversationId!, record.savedAt ?? record.createdAt)
      ?? (unattended && { turnLive: false, held: 'no', workedMs: 0, spentUsd: null, turnsEnded: state.turnsSeen })
    if (!conversation) continue
    // A turn ended since the last pass: did the content move?
    if (!conversation.turnLive && conversation.turnsEnded > state.turnsSeen) {
      const workspace = readSpecWorkspace(env.projectHome, record.id)
      // Named as a verification names it: it is compared with what one said of it.
      const content = workspace ? await env.verification.identify(coreWorkspace(env, record.id, workspace)).catch(() => undefined) : undefined
      const isIdle = content !== undefined && content === state.lastContent
      // Of its first turn nobody knows what was there before it.
      const failing = conversation.failure && (isIdle || state.lastContent === undefined) ? { times: (state.failing?.times ?? 0) + 1, at: ports.now().toISOString(), ...conversation.failure } : undefined
      state = { ...state, turnsSeen: conversation.turnsEnded, idleTurns: isIdle ? state.idleTurns + 1 : 0, failing, ...(content !== undefined ? { lastContent: content } : {}) }
    }
    state = withLastTurn(state, conversation, ports.now().toISOString())
    const standing = readStoredVerification(env.projectHome, record.id).standing
    /** What the checks of its pull request say now, and of which commit. */
    const readChecks = async (): Promise<{ ci?: RailFacts['ci']; head?: string }> => {
      const checks = await ports.ci(projectId, record).catch(() => ({ state: 'pending' as CiState }))
      const head = (checks as { head?: string }).head ?? record.delivery?.commits.at(-1)
      return { ci: { state: checks.state, wokenForThis: head !== undefined && state.wokenFor === head, ...('detail' in checks && checks.detail ? { detail: checks.detail } : {}) }, head }
    }
    let { ci, head }: Awaited<ReturnType<typeof readChecks>> = record.state === 'delivered' && !conversation.turnLive ? await readChecks() : {}
    // Another computer took it while the ones before it, or this one, were being looked at: nothing more is said or written here.
    if (!buildsHere(env, { spec: record.id })) continue
    // Only a rail takes one of the places: a live delivery is watched beside them.
    const queued = record.mode === 'alone' && !state.started && working >= ports.capacity()
    // A spent limit of the project or the app holds the rail like a provider's usage limit: the turn that
    // runs ends, nothing new is said, and it goes on by itself once the limit resets or is raised.
    const limit = conversation.held === 'no' ? ports.limitSpent?.(projectId) ?? null : null
    const held: RailFacts['held'] = limit ? 'limit' : conversation.held
    const { failing } = state
    // What it was to begin with never reached an agent that failed before it did anything: it is said again.
    const isStarted = state.started && !(failing && state.said?.about === 'start')
    const decide = (turnLive: boolean): RailAction => superviseRail({ state: record.state, mode: record.mode, rules: specRules(env, record).rules, turnLive, started: isStarted, queued, held, ...(failing ? { failing: { ...failing, agoMs: now - Date.parse(failing.at) } } : {}), workedMs: conversation.workedMs + (state.cut?.workedMs ?? 0), spentUsd: conversation.spentUsd,
      idleTurns: state.idleTurns, sameFailure: standing && standing.candidateHash === state.lastContent && !standing.deliverable ? standing.repeats : 0, harnessFailures: state.harnessFailures, told: state.told, ...(unattended ? { unattended } : {}), ...(ci ? { ci } : {}) })
    let action = decide(conversation.turnLive)
    const at = ports.now().toISOString()
    const log = (code: RailLogCode, detail?: string, checks?: CiState): RailLogLine[] => [...state.log, { at, code, ...(detail ? { detail } : {}), ...(checks ? { checks } : {}) }].slice(-LOG_LIMIT)
    const conversationId = record.conversationId!
    // A delivery in flight is Specrails' own work (verification, review, commit), not the agent's, and it may be
    // about to succeed: nothing is stopped or cut under it. The next pass decides, on what the delivery left.
    if ((action.kind === 'stop' || (action.kind === 'finish' && action.interrupt)) && ports.delivering(projectId, record.id)) {
      states.set(rail, state)
      writeRailState(env, record.id, state)
      done.push({ projectId, id: record.id, action: { kind: 'none' } })
      continue
    }
    if (action.kind === 'tell') {
      if (conversation.turnLive) ports.note(conversationId, action.text)
      else {
        ports.say(conversationId, action.text, `rail:${projectId}:${record.id}:${action.about}:${state.turnsSeen}:${head ?? ''}:${record.savedAt ?? ''}${state.cut ? `:${state.cut.turns}` : ''}`)
        state = { ...state, said: { about: action.about, turns: state.turnsSeen, run: THIS_RUN, at } }
      }
      if (action.about === 'start' && !state.started) { working++; state = { ...state, started: true, waiting: undefined, log: log('started') } }
      else if (action.about === 'start' || action.about === 'continue') state = { ...state, waiting: undefined, log: log('continued') }
      else if (action.about === 'budget') state = { ...state, told: { ...state.told, budget: true }, log: log('warned-budget') }
      else if (action.about === 'noProgress') state = { ...state, told: { ...state.told, noProgress: true }, waiting: undefined, log: log('warned-no-progress') }
      else state = { ...state, ...(head ? { wokenFor: head } : {}), waiting: undefined, log: log(action.about === 'ci' ? 'woken-ci' : 'woken-conflict', ci?.detail?.slice(0, 300)) }
    } else if (action.kind === 'wait') {
      if (state.waiting !== action.why) state = { ...state, waiting: action.why, log: log(`waiting-${action.why}`, action.why === 'limit' ? limit ?? undefined : undefined) }
    } else if (action.kind === 'stop') {
      const { rule, reason, code } = action
      if (action.interrupt) await ports.interrupt(conversationId, action.rule).catch(() => undefined)
      if (!buildsHere(env, { spec: record.id })) continue
      // Only work that is still being built is stopped: a Spec that reached its delivery meanwhile keeps it.
      const change = changeSpec(SPECRAILS, env, record.id, (current, when) => current.state === 'building' ? stopBuilding(current, { rule, reason, code }, when) : current)
      if (change.record.state === 'stopped') {
        ports.changed(projectId, change)
        state = { ...state, waiting: undefined, log: log('stopped', `${rule}: ${reason}`) }
        // A clean stop: one last short turn to leave written where the work is. Said once per stop, if there is somebody to say it to.
        if (!unattended && !code) ports.say(conversationId, `The work on this Spec has been stopped: ${reason} In one short turn, record with decide where you are leaving it: what is done and what would come next. Change nothing else.`, `rail:${projectId}:${record.id}:stopped:${state.turnsSeen}`)
      }
    } else if (action.kind === 'finish') {
      if (action.interrupt) {
        await ports.interrupt(conversationId, action.why).catch(() => undefined)
        // Its checks are not read while a turn runs, and how it ended depends on them.
        ;({ ci, head } = await readChecks())
        if (!buildsHere(env, { spec: record.id })) continue
        const again = decide(false)
        if (again.kind === 'finish') action = again
      }
      state = { ...state, finished: true, waiting: undefined, log: log(action.why === 'passing' ? 'finished' : action.why === 'budget' ? 'ended-budget' : action.why === 'mission' ? 'ended-mission' : 'ended-failure', undefined, action.why === 'passing' && ci?.state !== 'none' ? undefined : ci?.state) }
    }
    // The place it leaves is for the next one in line, in this same pass.
    if (record.mode === 'alone' && state.started && (state.finished || state.log.at(-1)?.code === 'stopped')) working--
    const said = state.log.at(-1)
    states.set(rail, state)
    writeRailState(env, record.id, state)
    // A stop already went out with the Spec it changed; anything else the supervisor noted is only known here.
    if (said && said.at === at && said.code !== 'stopped') ports.moved(projectId, record)
    done.push({ projectId, id: record.id, action })
  }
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
/**
 * A delivered pull request that no longer merges cleanly (another one went in first) wakes the agent that
 * delivered it, once per head: on a rail it brings its branch up to date and delivers again; with the person
 * present it tells them first. The CI of what it then delivers is watched again. Specs that share a pull
 * request (a chain) wake only the one that delivered last. Looked at far less often than the rails.
 */
/** Whether `record` was delivered after `other`; within the same millisecond the later Spec (a chain's next one) is. */
export function deliveredLater(record: SpecRecord, other: SpecRecord): boolean {
  const at = record.delivery?.deliveredAt ?? '', otherAt = other.delivery?.deliveredAt ?? ''
  return at === otherAt ? record.id > other.id : at > otherAt
}

export async function wakeConflictedDeliveries(ports: Pick<RailPorts, 'projects' | 'ci' | 'say' | 'moved' | 'now' | 'unattended'>): Promise<Array<{ projectId: string; id: number }>> {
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
      // It is woken when its mission is back.
      if (ports.unattended?.(record.conversationId!)) continue
      const checks = await ports.ci(projectId, record).catch(() => null)
      if (checks?.state !== 'conflict' || !workedHere(env, record)) continue
      const head = checks.head ?? record.delivery?.commits.at(-1) ?? ''
      const state = readRailState(env, record.id) ?? fresh()
      if (state.conflictFor === head) continue
      const live = (record.mode ?? 'live') === 'live'
      ports.say(record.conversationId!, live ? RAIL_TEXTS.conflictLive(checks.detail ?? '') : RAIL_TEXTS.conflict(checks.detail ?? ''), `delivered:${projectId}:${record.id}:conflict:${head}`)
      const at = ports.now().toISOString()
      // Watched again: what the agent delivers next has its checks read like any delivery's.
      writeRailState(env, record.id, { ...state, conflictFor: head, wokenFor: head, finished: false, started: true, waiting: undefined,
        log: [...state.log, { at, code: 'woken-conflict' as const, ...(checks.detail ? { detail: checks.detail.slice(0, 300) } : {}) }].slice(-LOG_LIMIT) })
      ports.moved(projectId, record)
      woken.push({ projectId, id: record.id })
    }
  }
  return woken
}

/** The last thing the supervisor did for a Spec, and its whole log. */
export function railLog(env: BuildEnv, id: number): { last?: RailLogLine; log: RailLogLine[] } {
  const log = readRailState(env, id)?.log ?? []
  return { ...(log.length ? { last: log[log.length - 1] } : {}), log }
}
