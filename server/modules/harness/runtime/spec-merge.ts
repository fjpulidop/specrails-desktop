/**
 * Merging what a Spec, or a chain, delivered: when the person asks, and only once GitHub says every
 * pull request of it can be merged (checks green, no conflict, nothing the repository still asks
 * for). Specrails merges them itself, one after another, exactly at the heads whose checks it read;
 * the Specs whose every pull request is then in are closed at once, instead of at the next look of
 * the supervisor. A Spec of a chain is merged with its chain: they share one pull request.
 *
 * What holds a merge back that its agent can put right (a conflict with the base, failing checks, a
 * branch the repository wants up to date) the person can ask it to: one turn in the Spec's own
 * conversation, the person's press being the yes to deliver again. Until the pull request moves on,
 * the view says the agent is at it.
 */
import { closeSpec, foreignPullRequest, SpecRecordError, type SpecRecord } from '../../specs/domain/spec-record'
import { refuseElsewhere, type Buildable } from '../../specs/domain/spec-ownership'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { PrMergeability, PrMergeOutcome, PrMergeState } from '../../delivery/runtime/pr-merge/pr-merge'
import type { BuildEnv } from './build-service'
import { chainOf, chainRecords, chainView, loadChain } from './chain-service'
import { RAIL_TEXTS } from '../domain/supervisor'
import { deliveredLater, deliveredPullRequests, fresh, LOG_LIMIT, readRailState, workedHere, writeRailState, type RailState } from './rail-supervisor'
import { SPECRAILS } from '../../specs/domain/spec-history'

export interface MergePorts {
  read(prUrl: string): Promise<PrMergeability>
  merge(prUrl: string, headSha: string): Promise<PrMergeOutcome>
  /** Whether a conversation has a turn running: an agent asked to put its pull request right is at it while it does. */
  busy?(conversationId: string): boolean
  /** Whether nobody can be asked in a conversation: another of the person's computers has it, or it was archived or deleted. */
  away?(conversationId: string): boolean
  now?(): Date
}

/** What holds a merge back that the Spec's agent can put right. */
export type ResolveReason = 'conflict' | 'checks-failing' | 'behind'
const RESOLVABLE: ReadonlySet<string> = new Set<ResolveReason>(['conflict', 'checks-failing', 'behind'])
/** Asked, it is shown at work this long even after its turn ended, unless the pull request moved on before. */
const RESOLVING_SHOWN_MS = 20 * 60 * 1000

/** Why there is nothing to merge here. */
export type MergeAbsence = 'not-delivered' | 'no-pull-request' | 'in-chain' | 'chain-not-done'

export interface MergeView {
  /** ready: every open pull request can be merged now. waiting: one cannot yet (`reason`). merged: all are in. none: nothing to merge here (`reason`). */
  state: 'ready' | 'waiting' | 'merged' | 'none'
  reason?: PrMergeState | MergeAbsence
  pullRequests: PrMergeability[]
  /** The chain a Spec of a chain is merged with. */
  chain?: string
  /** The Spec whose agent can put right what holds it back (`reason` conflict, checks-failing or behind). */
  resolver?: number
  /** That agent was asked and is at it: the pull request has not moved since. */
  resolving?: { reason: ResolveReason; spec: number }
}

/** What holds a merge back the most, first: the person reads one reason. */
const ORDER: PrMergeState[] = ['foreign', 'closed', 'conflict', 'checks-failing', 'checks-pending', 'needs-review', 'behind', 'blocked', 'checking', 'unknown']

export function combineMerge(pullRequests: PrMergeability[]): MergeView {
  const open = pullRequests.filter(pr => pr.state !== 'merged')
  if (!open.length) return { state: 'merged', pullRequests }
  const holding = ORDER.find(state => open.some(pr => pr.state === state))
  return holding ? { state: 'waiting', reason: holding, pullRequests } : { state: 'ready', pullRequests }
}

const none = (reason: MergeAbsence, extra: Partial<MergeView> = {}): MergeView => ({ state: 'none', reason, pullRequests: [], ...extra })
const readAll = (urls: string[], ports: MergePorts): Promise<PrMergeability[]> => Promise.all(urls.map(url => ports.read(url)))

/** Whether a Spec's delivery can be merged now, and if not, why. */
export async function specMergeView(env: BuildEnv, id: number, ports: MergePorts): Promise<MergeView> {
  const { record } = loadSpec(env, id)
  if (record.state !== 'delivered') return none(record.state === 'closed' ? 'no-pull-request' : 'not-delivered')
  const chain = chainOf(env, id)
  if (chain) return none('in-chain', { chain: chain.id })
  const urls = deliveredPullRequests(record)
  if (!urls.length) return none('no-pull-request')
  return withResolver(env, combineMerge(await readAll(urls, ports)), record, ports)
}

/** The pull requests of a chain whose every Spec finished, and whether they can be merged now. */
export async function chainMergeView(env: BuildEnv, chainId: string, ports: MergePorts): Promise<MergeView> {
  const chain = loadChain(env, chainId)
  if (chainView(env, chain).standing !== 'done') return none('chain-not-done', { chain: chain.id })
  const urls = chainUrls(env, chainId)
  if (!urls.length) return none('no-pull-request', { chain: chain.id })
  return withResolver(env, { ...combineMerge(await readAll(urls, ports)), chain: chain.id }, lastDelivered(env, chainId), ports)
}

/** The Spec of a chain that delivered last: its agent knows the shared branch as it stands. */
function lastDelivered(env: BuildEnv, chainId: string): SpecRecord | undefined {
  return chainRecords(env, loadChain(env, chainId)).map(entry => entry.record).filter(record => record.state === 'delivered')
    .reduce<SpecRecord | undefined>((latest, record) => !latest || deliveredLater(record, latest) ? record : latest, undefined)
}

/** The pull request the reason is about. */
const heldBy = (view: MergeView): PrMergeability | undefined => view.pullRequests.find(pr => pr.state === view.reason) ?? view.pullRequests.find(pr => pr.state !== 'merged')

const refuseForeign = (view: MergeView): void => { if (view.reason === 'foreign') throw foreignPullRequest(heldBy(view)!.url) }

/** Who can put right what holds the merge back, and whether it was asked and is at it. */
function withResolver(env: BuildEnv, view: MergeView, who: SpecRecord | undefined, ports: MergePorts): MergeView {
  if (view.state !== 'waiting' || !view.reason || !RESOLVABLE.has(view.reason) || !who?.conversationId || !workedHere(env, who) || ports.away?.(who.conversationId)) return view
  const asked = readRailState(env, who.id)?.resolving
  return { ...view, resolver: who.id, ...(isAtIt(asked, heldBy(view), who, ports) ? { resolving: { reason: asked!.reason, spec: who.id } } : {}) }
}
const isAtIt = (asked: RailState['resolving'], pr: PrMergeability | undefined, { conversationId }: SpecRecord, ports: MergePorts): boolean =>
  !!asked && !!pr?.headSha && asked.head === pr.headSha && (ports.busy?.(conversationId!) === true || (ports.now?.() ?? new Date()).getTime() - Date.parse(asked.at) < RESOLVING_SHOWN_MS)

const chainUrls = (env: BuildEnv, chainId: string): string[] =>
  [...new Set(chainRecords(env, loadChain(env, chainId)).filter(entry => entry.record.state === 'delivered').flatMap(entry => deliveredPullRequests(entry.record)))]

export interface MergeResult {
  view: MergeView
  /** Pull requests merged by this call. */
  merged: string[]
  /** Taken by GitHub but not merged yet (a merge queue): the supervisor closes their Specs once they are in. */
  queued: string[]
  /** The Specs closed because everything they delivered is in now. */
  changes: SpecChange[]
  /** The pull request GitHub did not merge, when one was refused: the ones before it stay merged. */
  refused?: { url: string; reason: PrMergeState | 'moved' | 'failed'; detail?: string }
}

/** Merge a Spec's pull requests, when they can all be merged now. */
export async function mergeSpec(env: BuildEnv, id: number, ports: MergePorts): Promise<MergeResult> {
  return mergeView(env, { spec: id }, await specMergeView(env, id, ports), ports)
}

/** Merge the pull requests of a chain whose every Spec finished. */
export async function mergeChain(env: BuildEnv, chainId: string, ports: MergePorts): Promise<MergeResult> {
  return mergeView(env, { chain: chainId }, await chainMergeView(env, chainId, ports), ports)
}

async function mergeView(env: BuildEnv, item: Buildable, view: MergeView, ports: MergePorts): Promise<MergeResult> {
  if (view.state === 'none') {
    const why = view.reason === 'in-chain' ? `it is part of chain ${view.chain}, and is merged with it` : String(view.reason)
    throw new SpecRecordError('not-mergeable', `Nothing to merge here: ${why}.`, [String(view.reason)])
  }
  refuseForeign(view)
  if (view.state === 'waiting') throw new SpecRecordError('not-mergeable', `It cannot be merged yet: ${view.reason}.`, [String(view.reason)])
  const merged: string[] = [], queued: string[] = []
  let refused: MergeResult['refused']
  for (const pr of view.pullRequests) {
    if (pr.state === 'merged') continue
    // Asked right before each one: another computer may take it while the ones before it are merged.
    try { await env.ownership?.confirm(item) } catch (error) {
      if (!merged.length && !queued.length) throw error
      refused = { url: pr.url, reason: 'failed', detail: error instanceof Error ? error.message : String(error) }
      break
    }
    const outcome: PrMergeOutcome = await ports.merge(pr.url, pr.headSha ?? '').catch((error: Error) => ({ merged: false as const, reason: 'failed' as const, detail: error.message }))
    if (outcome.merged) { merged.push(pr.url); continue }
    if (outcome.queued) { queued.push(pr.url); continue }
    // One after another: the next ones wait for the person, who now knows which one GitHub refused.
    refused = { url: pr.url, reason: outcome.reason, ...(outcome.detail ? { detail: outcome.detail } : {}) }
    break
  }
  // What went in stays in, even when a later one was refused: the Specs it completes are closed all the same.
  const changes = closeMergedBy(env, new Set([...view.pullRequests.filter(pr => pr.state === 'merged').map(pr => pr.url), ...merged]))
  const state: MergeView['state'] = refused || queued.length ? 'waiting' : 'merged'
  const reason: MergeView['reason'] = refused ? (refused.reason === 'moved' || refused.reason === 'failed' ? 'blocked' : refused.reason) : queued.length ? 'checking' : undefined
  const { reason: _before, ...rest } = view
  return { view: { ...rest, state, ...(reason ? { reason } : {}) }, merged, queued, changes, ...(refused ? { refused } : {}) }
}

/** What the key of the turn that this begins starts with: Specrails words it, and it is the person who asks (server/asked-by-person.ts). */
export const ASKED_TO_RESOLVE = 'resolve:'
export interface ResolvePorts extends MergePorts {
  /** A turn in the agent's conversation (queued behind one that runs); the same key is delivered once. */
  say(conversationId: string, text: string, key: string): void
}

/** The person asks the Spec's agent to put right what holds the merge back. */
export async function resolveSpec(env: BuildEnv, projectId: string, id: number, ports: ResolvePorts): Promise<MergeView> {
  return resolveView(env, projectId, { spec: id }, await specMergeView(env, id, ports), ports)
}

/** The same for a chain: the agent of its Spec that delivered last puts the shared pull request right. */
export async function resolveChain(env: BuildEnv, projectId: string, chainId: string, ports: ResolvePorts): Promise<MergeView> {
  return resolveView(env, projectId, { chain: chainId }, await chainMergeView(env, chainId, ports), ports)
}

async function resolveView(env: BuildEnv, projectId: string, item: Buildable, view: MergeView, ports: ResolvePorts): Promise<MergeView> {
  refuseElsewhere(env.ownership, item)
  refuseForeign(view)
  if (view.resolver === undefined || !view.reason || !RESOLVABLE.has(view.reason)) {
    throw new SpecRecordError('not-mergeable', `Nothing its agent can put right here: ${view.state}${view.reason ? ` (${view.reason})` : ''}.`, [String(view.reason ?? view.state)])
  }
  if (view.resolving) return view
  await env.ownership?.confirm(item)
  const { record } = loadSpec(env, view.resolver)
  const reason = view.reason as ResolveReason, pr = heldBy(view)!
  const head = pr.headSha ?? '', base = pr.base ?? 'main'
  const text = reason === 'conflict' ? RAIL_TEXTS.resolveConflict(pr.url, base) : reason === 'behind' ? RAIL_TEXTS.bringUpToDate(pr.url, base) : RAIL_TEXTS.fixChecks(pr.url, pr.failing.join(', '))
  const at = (ports.now?.() ?? new Date()).toISOString()
  const state = readRailState(env, record.id) ?? fresh(), resolving = { reason, spec: record.id }
  // Pressed twice at once, it is asked once. Asked for this same head some time ago, it did not work out: it is asked anew.
  if (isAtIt(state.resolving, pr, record, ports)) return { ...view, resolving }
  ports.say(record.conversationId!, text, `${ASKED_TO_RESOLVE}${projectId}:${record.id}:${reason}:${head}:${at}`)
  // Watched again: what the agent delivers next has its checks read like any delivery's, and the automatic wake does not ask twice.
  writeRailState(env, record.id, {
    ...state, resolving: { reason, head, at }, ...(reason === 'conflict' ? { conflictFor: head } : {}), wokenFor: head, finished: false, started: true, waiting: undefined,
    log: [...state.log, { at, code: reason === 'checks-failing' ? 'woken-ci' as const : 'woken-conflict' as const, detail: `Asked by the person (${reason}).` }].slice(-LOG_LIMIT),
  })
  return { ...view, resolving }
}

/** Close every delivered Spec of the project whose pull requests are all in `inUrls`. */
export function closeMergedBy(env: BuildEnv, inUrls: ReadonlySet<string>): SpecChange[] {
  if (!inUrls.size) return []
  const changes: SpecChange[] = []
  for (const record of listSpecRecords(env.projectHome) as SpecRecord[]) {
    if (record.state !== 'delivered' || env.ownership?.elsewhere({ spec: record.id })) continue
    const urls = deliveredPullRequests(record)
    if (!urls.length || !urls.every(url => inUrls.has(url))) continue
    const change = changeSpec(SPECRAILS, env, record.id, (current, at) => current.state === 'delivered' ? closeSpec(current, at) : current)
    if (change.record.state === 'closed') changes.push(change)
  }
  return changes
}
