/**
 * The supervisor's eyes and hands in the running app: what it reads from a
 * conversation and from a pull request, and how it speaks to an agent. Everything
 * arrives injected, so the supervisor itself knows nothing about the rest of the
 * server.
 */
import type { SpecRecord } from '../../specs/domain/spec-record'
import type { SpecChain } from '../../specs/domain/spec-chain'
import type { SpecProgress } from '../../specs/domain/spec-progress'
import type { SpecChange } from '../../specs/runtime/spec-records'
import type { CiState } from '../domain/supervisor'
import { ANSWERED_AFTER, engineWait, isCut, isDue, isUnheard, TOGETHER, type EngineTurn, type EngineWait } from '../domain/engine-wait'
import type { BuildEnv } from './build-service'
import { closeMergedSpecs, noteLateChecks, onRailLaunched, superviseRails, wakeConflictedDeliveries, type ConversationFacts, type RailPorts } from './rail-supervisor'
import { superviseChains, type ChainPorts } from './chain-build'

/** A mission as it is on this computer, or nothing when it is gone. */
interface MissionHere { elsewhere?: { name: string; coming?: true }; archivedAt?: string | null; deleted_at?: string | null }
/** Why nobody can be spoken to in a mission: another computer has it, or it was archived, put in the trash or deleted. Null when somebody can. */
export function unreachable(mission: MissionHere | null | undefined): 'elsewhere' | 'archived' | 'deleted' | null {
  return mission?.elsewhere ? 'elsewhere' : !mission || mission.deleted_at ? 'deleted' : mission.archivedAt ? 'archived' : null
}

interface ConversationTotals { turns: number; workedMs: number; spentUsd: number | null }
interface CiReading { state: 'unknown' | 'closed' | 'conflict' | 'red' | 'pending' | 'none' | 'green'; failing: string[]; headSha: string | null }
export interface RailPortDeps {
  projects: () => Array<{ projectId: string; path: string; env: BuildEnv }>
  /** A conversation as it is here, or null when it is gone. `elsewhere`: another computer has it (`coming`: it is on its way here). */
  mission: (conversationId: string) => (MissionHere & { provider: string }) | null
  /** How long nothing ran on this computer between two moments: it slept, or the app was closed. */
  lost?: (from: number, to: number) => number
  /** Finished turns of a conversation since a moment: how many, how long, how much. */
  totals: (conversationId: string, since: string) => ConversationTotals
  /** How the last finished turn of a conversation failed since a moment, when it did. */
  lastFailure?: (conversationId: string, since: string) => ConversationFacts['failure'] | null
  busy: (conversationId: string) => boolean
  /** Whether its engine has answered the turn that is running: it has said or done something. */
  answered?: (conversationId: string) => boolean
  /** When the turn that is running started. Without it, its time counts from when it was first seen running. */
  turnStartedAt?: (conversationId: string) => string | undefined
  /** The step of its plan a conversation is on, when it has one it has touched since a moment. */
  planStep?: (conversationId: string, since: string) => SpecProgress['step'] | null
  networkWaiting: (conversationId: string) => boolean
  /** The last turns of an engine, whoever asked for them, the last one first (server/engine-turns.ts). */
  engineTurns?: (providerId: string) => EngineTurn[]
  /** Those of one conversation. */
  turnsOf?: (conversationId: string) => EngineTurn[]
  /** When a provider that refused for its usage limit takes work again; null when it is not refusing. */
  quotaResumeAt: (providerId: string) => string | null
  startTurn: (conversationId: string, text: string, key: string) => void | Promise<'started' | 'skipped'>
  lastSaidAt?: (conversationId: string) => string | null
  askedByPerson?: (conversationId: string) => boolean
  abort: (...cut: Parameters<RailPorts['interrupt']>) => void
  /** Asks again for a delivery that could not go out, without a turn of its agent (`repeatDelivery`, project-router-tickets-build.ts). */
  deliverAgain?: (projectId: string, id: number) => void
  /** Whether a pull request is of a repository of the project. Nothing is asked about any other: what its record says may have been written on another computer. */
  isOurs: (projectId: string, prUrl: string) => Promise<boolean>
  readCi: (cwd: string, prUrl: string) => Promise<CiReading>
  /** Where a pull request stands: merged, closed without being merged, open, or not known. */
  readPullRequest: (cwd: string, prUrl: string) => Promise<'merged' | 'closed' | 'open' | 'unknown'>
  /** Whether each branch that a Spec left on this computer is in the one it goes into. */
  readBranches?: RailPorts['branches']
  capacity: () => number
  changed: (projectId: string, change: SpecChange) => void
  /** A rail stands somewhere else and its Spec did not change: tell whoever shows it. */
  moved: (projectId: string, record: SpecRecord) => void
  /** A chain the supervisor held (its pull request was closed): tell whoever shows it. */
  chainMoved?: (projectId: string, chain: SpecChain) => void
  /** Whether a delivery of this Spec is running. */
  delivering: (projectId: string, id: number) => boolean
  /** Why no rail of this project may work now (a spending limit of the project or the app is used up); null when none is. */
  limitSpent?: (projectId: string) => string | null
  /** What the list a Spec was launched by has against its going on. */
  holds?: (projectId: string, id: number) => 'hour' | 'limit' | 'plan' | null
  now?: () => Date
}

const CI: Record<CiReading['state'], CiState> = { unknown: 'pending', pending: 'pending', red: 'failing', conflict: 'conflict', green: 'passing', none: 'none', closed: 'none' }

export function createRailPorts(deps: RailPortDeps): RailPorts {
  const now = deps.now ?? (() => new Date())
  // A turn that is still running is not in the totals yet.
  const seenLive = new Map<string, number>()
  /** The turns that run and whose engine answers: of which engine, and since when they run. */
  const answered = new Map<string, { engine: string; since: number }>()
  /** It began after what failed, or goes on some time later. Of a service that fails after a while, words are not enough: it has to live longer. */
  function isOver({ since }: { since: number }, { last, isSlow }: EngineWait): boolean {
    const at = now().getTime(), failed = Date.parse(last)
    return (since > failed || at - failed >= TOGETHER) && (!isSlow || at - since > ANSWERED_AFTER)
  }
  /** Its last turns failed and it answers one now: the wait is over for everybody. */
  const isBack = (engine: string, wait: EngineWait): boolean => [...answered.values()].some(turn => turn.engine === engine && isOver(turn, wait))
  const readings = new Map<string, { value: Awaited<ReturnType<RailPorts['ci']>>; asking?: true }>()
  async function readChecks(projectId: string, record: SpecRecord): ReturnType<RailPorts['ci']> {
    const prUrl = record.delivery?.prUrl
    const project = deps.projects().find(item => item.projectId === projectId)
    if (!prUrl || !project) return { state: 'none' }
    // As when it cannot be read: nobody is woken by it, and the rail does not end as if its checks had passed.
    if (!await deps.isOurs(projectId, prUrl)) return { state: 'pending' }
    const reading = await deps.readCi(project.path, prUrl)
    return { state: CI[reading.state], ...(reading.headSha ? { head: reading.headSha } : {}), ...(reading.failing.length ? { detail: `Failing: ${reading.failing.join(', ')}` } : {}) }
  }
  /** When the running turn started: never before the moment that is asked about, which is when the Spec was saved. */
  function startOf(conversationId: string, since: string): number {
    const first = seenLive.get(conversationId) ?? now().getTime()
    seenLive.set(conversationId, first)
    return Math.max(Date.parse(deps.turnStartedAt?.(conversationId) ?? '') || first, Date.parse(since) || 0)
  }
  return {
    projects: () => deps.projects().map(project => ({ projectId: project.projectId, env: project.env })),
    conversation(conversationId, since): ConversationFacts | undefined {
      const mission = deps.mission(conversationId)
      // Nothing can be said from here in one that another computer has.
      if (!mission || mission.elsewhere) return undefined
      const totals = deps.totals(conversationId, since)
      const resumeAt = deps.quotaResumeAt(mission.provider)
      const ofEngine = deps.engineTurns?.(mission.provider) ?? [], turns = deps.turnsOf?.(conversationId) ?? [], failure = deps.lastFailure?.(conversationId, since)
      const turnLive = deps.busy(conversationId), step = deps.planStep?.(conversationId, since), start = turnLive ? startOf(conversationId, since) : undefined
      if (start === undefined) { seenLive.delete(conversationId); answered.delete(conversationId) }
      else if (deps.answered?.(conversationId)) answered.set(conversationId, { engine: mission.provider, since: start })
      const failing = engineWait(ofEngine), wait = failing && isBack(mission.provider, failing) ? null : failing, itsOwn = engineWait(turns, true)
      // Neither a session nor a line is of one Spec: once its engine has answered another, it waits no more for its own hour.
      const own = itsOwn && (itsOwn.why === 'signin' || itsOwn.why === 'network') && (ofEngine.some(({ ok, endedAt }) => ok && endedAt > itsOwn.last) || isBack(mission.provider, itsOwn)) ? null : itsOwn
      // A turn that its engine answers is work, whatever happened to the others; one that only tries again still waits.
      const live = answered.get(conversationId), isAnswered = !!live && [failing, itsOwn].every(item => !item || isOver(live, item))
      const held = isAnswered ? 'no' as const : resumeAt && Date.parse(resumeAt) > now().getTime() ? 'quota' as const : wait ? wait.why : own && !isDue(own.next, now().getTime()) ? own.why : deps.networkWaiting(conversationId) ? 'network' as const : 'no' as const
      return {
        turnLive, held, ...(wait ? { wait: { ...wait, engine: mission.provider } } : {}), ...(own ? { own: { ...own, engine: mission.provider } } : {}), ...(isCut(turns, ofEngine) ? { isLastCut: true } : {}), ...(isUnheard(turns) ? { isUnheard: true } : {}), workedMs: totals.workedMs + (start === undefined ? 0 : Math.max(0, now().getTime() - start - (deps.lost?.(start, now().getTime()) ?? 0))), spentUsd: totals.spentUsd, turnsEnded: totals.turns,
        endedMs: totals.workedMs, ...(start === undefined ? {} : { workingSince: new Date(start).toISOString() }), ...(step ? { step } : {}), ...(failure ? { failure } : {}),
      }
    },
    unattended(conversationId) {
      const mission = deps.mission(conversationId), why = unreachable(mission), elsewhere = mission?.elsewhere
      if (elsewhere) return elsewhere.coming ? null : { rule: 'missionElsewhere', reason: `Its mission goes on in ${elsewhere.name || 'another computer'}, so nobody builds it here.` }
      return why && { rule: 'missionArchived', reason: `Its mission was ${why}, so nobody goes on building it.` }
    },
    say: (conversationId, text, key) => deps.startTurn(conversationId, text, key),
    // A note for a turn that is running waits its turn behind it: the agent reads it next.
    note: (conversationId, text) => { void deps.startTurn(conversationId, text, `rail-note:${conversationId}:${text.length}:${text.slice(0, 24)}`) },
    async interrupt(...cut) { deps.abort(...cut) },
    ...(deps.deliverAgain ? { deliverAgain: deps.deliverAgain } : {}),
    /** What was read last of this same delivery: the answer of now is for the next look. */
    async ci(projectId, record) {
      if (!record.delivery?.prUrl) return { state: 'none' }
      const key = `${projectId}:${record.id}:${record.delivery.prUrl}:${record.delivery.commits.at(-1)}`, known = readings.get(key)
      if (!known?.asking) {
        const value = known?.value ?? { state: 'pending' as CiState }
        readings.set(key, { value, asking: true })
        void readChecks(projectId, record).catch(() => value).then(read => readings.set(key, { value: read }))
      }
      return readings.get(key)!.value
    },
    capacity: deps.capacity,
    ...(deps.lastSaidAt ? { lastSaidAt: deps.lastSaidAt } : {}),
    ...(deps.askedByPerson ? { askedByPerson: deps.askedByPerson } : {}),
    async pullRequest(projectId, prUrl) {
      const project = deps.projects().find(item => item.projectId === projectId)
      return project && await deps.isOurs(projectId, prUrl) ? deps.readPullRequest(project.path, prUrl) : 'unknown'
    },
    ...(deps.readBranches ? { branches: deps.readBranches } : {}),
    changed: deps.changed,
    moved: deps.moved,
    ...(deps.chainMoved ? { chainMoved: deps.chainMoved } : {}),
    delivering: deps.delivering,
    ...(deps.limitSpent ? { limitSpent: deps.limitSpent } : {}),
    ...(deps.holds ? { holds: deps.holds } : {}),
    ...(deps.lost ? { lost: deps.lost } : {}),
    now,
  }
}

/** `wake`: the rails that have not started are looked at now, instead of at the next pass. */
export interface RailSupervisor { stop(): void; wake(): void }

/**
 * Runs a pass every `intervalMs`, never two at once, and gives a rail that was just launched its
 * first turn as soon as whoever launched it is done. Every `checksEvery` passes it also looks
 * at the checks and the conflicts of what was delivered.
 *
 * Whether it was merged is looked at from the first pass and every `mergedEvery`, beside the rails:
 * GitHub takes about a second for each pull request, and no rail waits for that.
 */
export function startRailSupervisor(ports: RailPorts, intervalMs = 15_000, onError: (error: unknown) => void = error => console.error('[harness] supervisor pass failed:', error), checksEvery = 20, chains?: ChainPorts, isSettled: () => boolean = () => true, schedule?: { tick(): Promise<void> }, mergedEvery = 2): RailSupervisor {
  let running = false, stopped = false, passes = 0, ticks = 0
  /** What is done beside the look at the rails, one at a time: however long it takes, no rail waits for it. */
  const beside = (work: () => Promise<unknown>): (() => void) => {
    let isUnderWay = false
    return () => { if (!isUnderWay) { isUnderWay = true; void work().catch(onError).finally(() => { isUnderWay = false }) } }
  }
  const lookAtChains = beside(async () => { if (chains) await superviseChains(chains) }), lookAtMerges = beside(() => closeMergedSpecs(ports)), lookAtChecks = beside(async () => { await noteLateChecks(ports); await wakeConflictedDeliveries(ports) })
  // A launch nobody has looked at yet: noted until a pass that begins after it.
  let launched = false
  const run = (work: () => Promise<unknown>): void => {
    running = true
    void work().catch(onError).finally(() => { running = false; if (launched) soon() })
  }
  const rails = (onlyWaiting = false): Promise<unknown> => { launched = false; return superviseRails(ports, onlyWaiting) }
  const soon = (): void => { setImmediate(() => { if (launched && !running && !stopped) run(() => rails(true)) }) }
  const wake = (): void => { launched = true; if (!running) soon() }
  const timer = setInterval(() => {
    // A closed computer wakes for some seconds: what began then would sleep again half done. What a person launches does not wait.
    const isAwake = isSettled()
    if (isAwake && ticks++ % mergedEvery === 0) lookAtMerges()
    if (running) return
    void schedule?.tick().catch(onError)
    if (!isAwake) return
    // The Spec that a chain starts is launched like any other: it is looked at at once.
    lookAtChains()
    run(() => rails())
    if (++passes % checksEvery === 0) lookAtChecks()
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  const deaf = onRailLaunched(wake)
  return { stop: () => { stopped = true; clearInterval(timer); deaf() }, wake }
}
