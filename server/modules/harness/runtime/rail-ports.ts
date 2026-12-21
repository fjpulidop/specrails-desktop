/**
 * The supervisor's eyes and hands in the running app: what it reads from a
 * conversation and from a pull request, and how it speaks to an agent. Everything
 * arrives injected, so the supervisor itself knows nothing about the rest of the
 * server.
 */
import type { SpecRecord } from '../../specs/domain/spec-record'
import type { SpecChain } from '../../specs/domain/spec-chain'
import type { SpecChange } from '../../specs/runtime/spec-records'
import type { CiState } from '../domain/supervisor'
import type { BuildEnv } from './build-service'
import { closeMergedSpecs, superviseRails, wakeConflictedDeliveries, type ConversationFacts, type RailPorts } from './rail-supervisor'
import { superviseChains, type ChainPorts } from './chain-build'

interface ConversationTotals { turns: number; workedMs: number; spentUsd: number | null }
interface CiReading { state: 'unknown' | 'closed' | 'conflict' | 'red' | 'pending' | 'none' | 'green'; failing: string[]; headSha: string | null }
export interface RailPortDeps {
  projects: () => Array<{ projectId: string; path: string; env: BuildEnv }>
  /** The provider of a conversation, or null when the conversation is gone. */
  conversationProvider: (conversationId: string) => string | null
  /** Finished turns of a conversation since a moment: how many, how long, how much. */
  totals: (conversationId: string, since: string) => ConversationTotals
  busy: (conversationId: string) => boolean
  networkWaiting: (conversationId: string) => boolean
  /** When a provider that refused for its usage limit takes work again; null when it is not refusing. */
  quotaResumeAt: (providerId: string) => string | null
  startTurn: (conversationId: string, text: string, key: string) => void
  abort: (conversationId: string) => void
  readCi: (cwd: string, prUrl: string) => Promise<CiReading>
  /** Where a pull request stands: merged, closed without being merged, open, or not known. */
  readPullRequest: (cwd: string, prUrl: string) => Promise<'merged' | 'closed' | 'open' | 'unknown'>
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
  // A turn that is still running is not in the totals yet: its time counts from when it was first seen running.
  const liveSince = new Map<string, number>()
  return {
    projects: () => deps.projects().map(project => ({ projectId: project.projectId, env: project.env })),
    conversation(conversationId, since): ConversationFacts | undefined {
      const provider = deps.conversationProvider(conversationId)
      if (!provider) return undefined
      const totals = deps.totals(conversationId, since)
      const resumeAt = deps.quotaResumeAt(provider)
      const held = resumeAt && Date.parse(resumeAt) > now().getTime() ? 'quota' as const : deps.networkWaiting(conversationId) ? 'network' as const : 'no' as const
      const turnLive = deps.busy(conversationId)
      if (turnLive && !liveSince.has(conversationId)) liveSince.set(conversationId, now().getTime())
      if (!turnLive) liveSince.delete(conversationId)
      const running = turnLive ? now().getTime() - liveSince.get(conversationId)! : 0
      return { turnLive, held, workedMs: totals.workedMs + running, spentUsd: totals.spentUsd, turnsEnded: totals.turns }
    },
    say: (conversationId, text, key) => deps.startTurn(conversationId, text, key),
    // A note for a turn that is running waits its turn behind it: the agent reads it next.
    note: (conversationId, text) => deps.startTurn(conversationId, text, `rail-note:${conversationId}:${text.length}:${text.slice(0, 24)}`),
    async interrupt(conversationId) { deps.abort(conversationId) },
    async ci(projectId, record) {
      const prUrl = record.delivery?.prUrl
      const project = deps.projects().find(item => item.projectId === projectId)
      if (!prUrl || !project) return { state: 'none' }
      const reading = await deps.readCi(project.path, prUrl)
      return { state: CI[reading.state], ...(reading.headSha ? { head: reading.headSha } : {}), ...(reading.failing.length ? { detail: `Failing: ${reading.failing.join(', ')}` } : {}) }
    },
    capacity: deps.capacity,
    async pullRequest(projectId, prUrl) {
      const project = deps.projects().find(item => item.projectId === projectId)
      return project ? deps.readPullRequest(project.path, prUrl) : 'unknown'
    },
    changed: deps.changed,
    moved: deps.moved,
    ...(deps.chainMoved ? { chainMoved: deps.chainMoved } : {}),
    delivering: deps.delivering,
    ...(deps.limitSpent ? { limitSpent: deps.limitSpent } : {}),
    now,
  }
}

/**
 * Runs a pass every `intervalMs`, never two at once. Every `mergedEvery` passes it also looks
 * whether the pull requests of delivered Specs were merged. Returns how to stop it.
 */
export function startRailSupervisor(ports: RailPorts, intervalMs = 15_000, onError: (error: unknown) => void = error => console.error('[harness] supervisor pass failed:', error), mergedEvery = 20, chains?: ChainPorts): () => void {
  let running = false, passes = 0
  const timer = setInterval(() => {
    if (running) return
    running = true
    const lookAtMerges = ++passes % mergedEvery === 0
    // Chains first: the Spec a chain starts in this pass is a rail the same pass gives its first turn.
    const startNext = chains ? superviseChains(chains).catch(onError) : Promise.resolve()
    startNext.then(() => superviseRails(ports)).then(async () => { if (lookAtMerges) { await closeMergedSpecs(ports); await wakeConflictedDeliveries(ports) } }).catch(onError).finally(() => { running = false })
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return () => clearInterval(timer)
}
