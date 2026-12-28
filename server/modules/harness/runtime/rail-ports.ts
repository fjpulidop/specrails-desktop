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
  /** Finished turns of a conversation since a moment: how many, how long, how much. */
  totals: (conversationId: string, since: string) => ConversationTotals
  /** How the last finished turn of a conversation failed since a moment, when it did. */
  lastFailure?: (conversationId: string, since: string) => ConversationFacts['failure'] | null
  busy: (conversationId: string) => boolean
  /** When the turn that is running started. Without it, its time counts from when it was first seen running. */
  turnStartedAt?: (conversationId: string) => string | undefined
  /** The step of its plan a conversation is on, when it has one it has touched since a moment. */
  planStep?: (conversationId: string, since: string) => SpecProgress['step'] | null
  networkWaiting: (conversationId: string) => boolean
  /** When a provider that refused for its usage limit takes work again; null when it is not refusing. */
  quotaResumeAt: (providerId: string) => string | null
  startTurn: (conversationId: string, text: string, key: string) => void
  abort: (...cut: Parameters<RailPorts['interrupt']>) => void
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
  now?: () => Date
}

const CI: Record<CiReading['state'], CiState> = { unknown: 'pending', pending: 'pending', red: 'failing', conflict: 'conflict', green: 'passing', none: 'none', closed: 'none' }

export function createRailPorts(deps: RailPortDeps): RailPorts {
  const now = deps.now ?? (() => new Date())
  // A turn that is still running is not in the totals yet.
  const seenLive = new Map<string, number>()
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
      const held = resumeAt && Date.parse(resumeAt) > now().getTime() ? 'quota' as const : deps.networkWaiting(conversationId) ? 'network' as const : 'no' as const
      const turnLive = deps.busy(conversationId), step = deps.planStep?.(conversationId, since)
      if (!turnLive) seenLive.delete(conversationId)
      const start = turnLive ? startOf(conversationId, since) : undefined, failure = deps.lastFailure?.(conversationId, since)
      return {
        turnLive, held, workedMs: totals.workedMs + (start === undefined ? 0 : Math.max(0, now().getTime() - start)), spentUsd: totals.spentUsd, turnsEnded: totals.turns,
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
    note: (conversationId, text) => deps.startTurn(conversationId, text, `rail-note:${conversationId}:${text.length}:${text.slice(0, 24)}`),
    async interrupt(...cut) { deps.abort(...cut) },
    async ci(projectId, record) {
      const prUrl = record.delivery?.prUrl
      const project = deps.projects().find(item => item.projectId === projectId)
      if (!prUrl || !project) return { state: 'none' }
      // As when it cannot be read: nobody is woken by it, and the rail does not end as if its checks had passed.
      if (!await deps.isOurs(projectId, prUrl)) return { state: 'pending' }
      const reading = await deps.readCi(project.path, prUrl)
      return { state: CI[reading.state], ...(reading.headSha ? { head: reading.headSha } : {}), ...(reading.failing.length ? { detail: `Failing: ${reading.failing.join(', ')}` } : {}) }
    },
    capacity: deps.capacity,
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
export function startRailSupervisor(ports: RailPorts, intervalMs = 15_000, onError: (error: unknown) => void = error => console.error('[harness] supervisor pass failed:', error), checksEvery = 20, chains?: ChainPorts, mergedEvery = 2): RailSupervisor {
  let running = false, stopped = false, passes = 0, ticks = 0, isLookingAtMerges = false
  // A launch nobody has looked at yet: noted until a pass that begins after it.
  let launched = false
  const run = (work: () => Promise<unknown>): void => {
    running = true
    void work().catch(onError).finally(() => { running = false; if (launched) soon() })
  }
  const rails = (onlyWaiting = false): Promise<unknown> => { launched = false; return superviseRails(ports, onlyWaiting) }
  const soon = (): void => { setImmediate(() => { if (launched && !running && !stopped) run(() => rails(true)) }) }
  const wake = (): void => { launched = true; if (!running) soon() }
  const lookAtMerges = (): void => {
    if (isLookingAtMerges) return
    isLookingAtMerges = true
    void closeMergedSpecs(ports).catch(onError).finally(() => { isLookingAtMerges = false })
  }
  const timer = setInterval(() => {
    if (ticks++ % mergedEvery === 0) lookAtMerges()
    if (running) return
    const lookAtChecks = ++passes % checksEvery === 0
    run(async () => {
      // Chains first: the Spec a chain starts in this pass is a rail the same pass gives its first turn.
      if (chains) await superviseChains(chains).catch(onError)
      await rails()
      if (lookAtChecks) { await noteLateChecks(ports); await wakeConflictedDeliveries(ports) }
    })
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  const deaf = onRailLaunched(wake)
  return { stop: () => { stopped = true; clearInterval(timer); deaf() }, wake }
}
