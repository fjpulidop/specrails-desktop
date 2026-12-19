/**
 * Merging what a Spec, or a chain, delivered: when the person asks, and only once GitHub says every
 * pull request of it can be merged (checks green, no conflict, nothing the repository still asks
 * for). Specrails merges them itself, one after another, exactly at the heads whose checks it read;
 * the Specs whose every pull request is then in are closed at once, instead of at the next look of
 * the supervisor. A Spec of a chain is merged with its chain: they share one pull request.
 */
import { closeSpec, SpecRecordError, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { PrMergeability, PrMergeOutcome, PrMergeState } from '../../delivery/runtime/pr-merge/pr-merge'
import type { BuildEnv } from './build-service'
import { chainOf, chainRecords, chainView, loadChain } from './chain-service'
import { deliveredPullRequests } from './rail-supervisor'

export interface MergePorts {
  read(prUrl: string): Promise<PrMergeability>
  merge(prUrl: string, headSha: string): Promise<PrMergeOutcome>
}

/** Why there is nothing to merge here. */
export type MergeAbsence = 'not-delivered' | 'no-pull-request' | 'in-chain' | 'chain-not-done'

export interface MergeView {
  /** ready: every open pull request can be merged now. waiting: one cannot yet (`reason`). merged: all are in. none: nothing to merge here (`reason`). */
  state: 'ready' | 'waiting' | 'merged' | 'none'
  reason?: PrMergeState | MergeAbsence
  pullRequests: PrMergeability[]
  /** The chain a Spec of a chain is merged with. */
  chain?: string
}

/** What holds a merge back the most, first: the person reads one reason. */
const ORDER: PrMergeState[] = ['closed', 'conflict', 'checks-failing', 'checks-pending', 'needs-review', 'behind', 'blocked', 'checking', 'unknown']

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
  return combineMerge(await readAll(urls, ports))
}

/** The pull requests of a chain whose every Spec finished, and whether they can be merged now. */
export async function chainMergeView(env: BuildEnv, chainId: string, ports: MergePorts): Promise<MergeView> {
  const chain = loadChain(env, chainId)
  if (chainView(env, chain).standing !== 'done') return none('chain-not-done', { chain: chain.id })
  const urls = chainUrls(env, chainId)
  if (!urls.length) return none('no-pull-request', { chain: chain.id })
  return { ...combineMerge(await readAll(urls, ports)), chain: chain.id }
}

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
  return mergeView(env, await specMergeView(env, id, ports), ports)
}

/** Merge the pull requests of a chain whose every Spec finished. */
export async function mergeChain(env: BuildEnv, chainId: string, ports: MergePorts): Promise<MergeResult> {
  return mergeView(env, await chainMergeView(env, chainId, ports), ports)
}

async function mergeView(env: BuildEnv, view: MergeView, ports: MergePorts): Promise<MergeResult> {
  if (view.state === 'none') {
    const why = view.reason === 'in-chain' ? `it is part of chain ${view.chain}, and is merged with it` : String(view.reason)
    throw new SpecRecordError('not-mergeable', `Nothing to merge here: ${why}.`, [String(view.reason)])
  }
  if (view.state === 'waiting') throw new SpecRecordError('not-mergeable', `It cannot be merged yet: ${view.reason}.`, [String(view.reason)])
  const merged: string[] = [], queued: string[] = []
  let refused: MergeResult['refused']
  for (const pr of view.pullRequests) {
    if (pr.state === 'merged') continue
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

/** Close every delivered Spec of the project whose pull requests are all in `inUrls`. */
export function closeMergedBy(env: BuildEnv, inUrls: ReadonlySet<string>): SpecChange[] {
  if (!inUrls.size) return []
  const changes: SpecChange[] = []
  for (const record of listSpecRecords(env.projectHome) as SpecRecord[]) {
    if (record.state !== 'delivered') continue
    const urls = deliveredPullRequests(record)
    if (!urls.length || !urls.every(url => inUrls.has(url))) continue
    const change = changeSpec(env, record.id, (current, at) => current.state === 'delivered' ? closeSpec(current, at) : current)
    if (change.record.state === 'closed') changes.push(change)
  }
  return changes
}
