/**
 * Merging what a Spec, or a chain, delivered: when the person asks, and only once GitHub says every
 * pull request of it can be merged (checks green, no conflict, nothing the repository still asks
 * for). Specrails merges them itself, one after another, exactly at the heads whose checks it read;
 * the Specs whose every pull request is then in are closed at once, instead of at the next look of
 * the supervisor. A Spec of a chain is merged with its chain: they share one pull request.
 *
 * In a repository with no remote there is no pull request: the work stayed committed on its branch, and it goes
 * into the branch it started from here, on this computer, once Git says that it can (`branch-merge`).
 *
 * What holds a merge back that its agent can put right (a conflict with the base, failing checks, a
 * branch the repository wants up to date) the person can ask it to: one turn in the Spec's own
 * conversation, the person's press being the yes to deliver again. Until the pull request moves on,
 * the view says the agent is at it.
 */
import { closeSpec, foreignPullRequest, SpecRecordError, toFillIn, type SpecRecord } from '../../specs/domain/spec-record'
import { refuseElsewhere, type Buildable } from '../../specs/domain/spec-ownership'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { BranchMergeability, BranchMergeOutcome, BranchMergeState, DeliveredBranch } from '../../delivery/runtime/branch-merge/branch-merge'
import type { PrMergeability, PrMergeOutcome, PrMergeState } from '../../delivery/runtime/pr-merge/pr-merge'
import type { BuildEnv } from './build-service'
import { chainOf, chainRecords, chainView, loadChain } from './chain-service'
import { RAIL_TEXTS } from '../domain/supervisor'
import { deliveredLater, deliveredPullRequests, fresh, LOG_LIMIT, readRailState, workedHere, writeRailState, type RailState } from './rail-supervisor'
import { checkoutsInUse } from './spec-workspace'
import { SPECRAILS } from '../../specs/domain/spec-history'
import { deliveryTitle } from '../../specs/domain/spec-delivery'
import { whyNotOpened } from '../../delivery/runtime/pr-publisher'
import { readDeliverySummary, sharedDelivery } from './chain-build'
import { keepNotOpened, noteOpened, sharedPullRequests, shareOpened, unopenedParts, type UnopenedPart } from './unopened-pull-requests'

/** What stayed on a branch of this computer. `base`: where it goes, when what it was built in says so. */
export type StayedBranch = Pick<DeliveredBranch, 'repositoryId' | 'branch' | 'commits'> & Partial<Pick<DeliveredBranch, 'base'>>
export interface MergePorts {
  read(prUrl: string): Promise<PrMergeability>
  merge(prUrl: string, headSha: string): Promise<PrMergeOutcome>
  /** The same for what stayed on a branch, in the repositories of the project that have no remote. */
  branches?: { read(stayed: StayedBranch): Promise<BranchMergeability>; merge(stayed: StayedBranch): Promise<BranchMergeOutcome> }
  /** Opens the pull request of what is on its remote already; one that is open, or was merged as it was delivered, is taken. */
  open?(part: StayedBranch & { title: string; body: string }): Promise<{ prUrl?: string; reason?: string }>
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
  /** ready: every open pull request, and every branch that stayed here, can be merged now. waiting: one cannot yet (`reason`). merged: all are in. none: nothing to merge here (`reason`). */
  state: 'ready' | 'waiting' | 'merged' | 'none'
  reason?: PrMergeState | BranchMergeState | MergeAbsence | 'not-opened'
  pullRequests: PrMergeability[]
  /** What is on its remote with no pull request, because it could not be opened: it holds the merge back (`not-opened`) until it is. */
  unopened?: UnopenedPart[]
  /** What stayed on a branch of this computer, because its repository has no remote. Absent: nothing did. */
  branches?: BranchMergeability[]
  /** The chain a Spec of a chain is merged with. */
  chain?: string
  /** The Spec whose agent can put right what holds it back (`reason` conflict, checks-failing or behind). */
  resolver?: number
  /** That agent was asked and is at it: the pull request has not moved since. */
  resolving?: { reason: ResolveReason; spec: number }
  /** What was left empty in what goes in, for the person to give before it is published. It does not hold the merge back. */
  toFillIn?: Array<{ spec: number; id: string; text: string }>
  /** The other computer of the person that has it: it can be looked at here, and is merged there or once this one goes on with it. */
  elsewhere?: string
}

/** What holds a merge back the most, first: the person reads one reason. */
const ORDER: Array<PrMergeState | BranchMergeState> = ['foreign', 'closed', 'gone', 'conflict', 'undelivered', 'uncommitted', 'busy', 'checks-failing', 'checks-pending', 'needs-review', 'behind', 'blocked', 'checking', 'unknown']
const eachOf = ({ pullRequests, branches = [] }: Pick<MergeView, 'pullRequests' | 'branches'>): Array<PrMergeability | BranchMergeability> => [...pullRequests, ...branches]

export function combineMerge(pullRequests: PrMergeability[], branches: BranchMergeability[] = []): MergeView {
  const what = { pullRequests, ...(branches.length ? { branches } : {}) }, open = eachOf(what).filter(item => item.state !== 'merged')
  if (!open.length) return { state: 'merged', ...what }
  const holding = ORDER.find(state => open.some(item => item.state === state))
  return holding ? { state: 'waiting', reason: holding, ...what } : { state: 'ready', ...what }
}

const none = (reason: MergeAbsence, extra: Partial<MergeView> = {}): MergeView => ({ state: 'none', reason, pullRequests: [], ...extra })
/** What some Specs delivered, or nothing when there is nothing to merge in it. */
async function readDelivered(env: BuildEnv, records: SpecRecord[], ports: MergePorts): Promise<MergeView | undefined> {
  const urls = [...new Set(records.flatMap(record => [...deliveredPullRequests(record), ...sharedPullRequests(env, record)]))]
  const unopened = [...new Map(records.flatMap(record => unopenedParts(env, record)).map(part => [nameOf(part), part])).values()]
  // Several Specs of a chain leave it on one branch: the last one knows how far it goes. One that another computer built is on a branch of that one.
  const stayed = ports.branches ? [...new Map(records.filter(record => workedHere(env, record)).flatMap(record => stayedBranches(env, record)).map(item => [nameOf(item), item])).values()] : []
  if (!urls.length && !stayed.length && !unopened.length) return undefined
  const left = records.flatMap(record => toFillIn(record).map(({ id, text }) => ({ spec: record.id, id, text })))
  const view = combineMerge(await Promise.all(urls.map(url => ports.read(url))), await Promise.all(stayed.map(item => ports.branches!.read(item))))
  const held: Partial<MergeView> = unopened.length ? { unopened, ...(view.reason === 'foreign' || view.reason === 'closed' ? {} : { state: 'waiting', reason: 'not-opened' }) } : {}
  return { ...view, ...held, ...(left.length ? { toFillIn: left } : {}) }
}

/** Whether a Spec's delivery can be merged now, and if not, why. */
export async function specMergeView(env: BuildEnv, id: number, ports: MergePorts): Promise<MergeView> {
  const { record } = loadSpec(env, id)
  if (record.state !== 'delivered') return none(record.state === 'closed' ? 'no-pull-request' : 'not-delivered')
  const chain = chainOf(env, id)
  if (chain) return none('in-chain', { chain: chain.id })
  const view = await readDelivered(env, [record], ports)
  return whereItIs(env, { spec: id }, view ? withResolver(env, view, record, ports) : none('no-pull-request'))
}

/** What a chain whose every Spec finished delivered, and whether it can be merged now. */
export async function chainMergeView(env: BuildEnv, chainId: string, ports: MergePorts): Promise<MergeView> {
  const chain = loadChain(env, chainId)
  if (chainView(env, chain).standing !== 'done') return none('chain-not-done', { chain: chain.id })
  const delivered = chainRecords(env, chain).map(entry => entry.record).filter(record => record.state === 'delivered').sort((a, b) => deliveredLater(a, b) ? 1 : -1)
  const view = await readDelivered(env, delivered, ports)
  // The one that delivered last: its agent knows the shared branch as it stands.
  return whereItIs(env, { chain: chainId }, view ? withResolver(env, { ...view, chain: chain.id }, delivered.at(-1), ports) : none('no-pull-request', { chain: chain.id }))
}

/** What another computer delivered is merged there, whether it is a pull request or stayed on a branch of that one. */
function whereItIs(env: BuildEnv, item: Buildable, view: MergeView): MergeView {
  const elsewhere = env.ownership?.elsewhere(item)
  return elsewhere ? { ...view, elsewhere } : view
}

/** What the reason is about: a pull request, or a branch that stayed here. */
const heldBy = (view: MergeView): PrMergeability | BranchMergeability | undefined => eachOf(view).find(item => item.state === view.reason) ?? eachOf(view).find(item => item.state !== 'merged')

const refuseForeign = (view: MergeView): void => { const pr = view.reason === 'foreign' && view.pullRequests.find(({ state }) => state === 'foreign'); if (pr) throw foreignPullRequest(pr.url) }

/** Who can put right what holds the merge back, and whether it was asked and is at it. */
function withResolver(env: BuildEnv, view: MergeView, who: SpecRecord | undefined, ports: MergePorts): MergeView {
  if (view.state !== 'waiting' || !view.reason || !RESOLVABLE.has(view.reason) || !who?.conversationId || !workedHere(env, who) || ports.away?.(who.conversationId)) return view
  const asked = readRailState(env, who.id)?.resolving
  return { ...view, resolver: who.id, ...(isAtIt(asked, heldBy(view), who, ports) ? { resolving: { reason: asked!.reason, spec: who.id } } : {}) }
}
const isAtIt = (asked: RailState['resolving'], held: Pick<PrMergeability, 'headSha'> | undefined, { conversationId }: SpecRecord, ports: MergePorts): boolean =>
  !!asked && !!held?.headSha && asked.head === held.headSha && (ports.busy?.(conversationId!) === true || (ports.now?.() ?? new Date()).getTime() - Date.parse(asked.at) < RESOLVING_SHOWN_MS)

export interface MergeResult {
  view: MergeView
  /** What went in by this call: pull requests, by their address, and branches, by their name. */
  merged: string[]
  /** Taken by GitHub but not merged yet (a merge queue): the supervisor closes their Specs once they are in. */
  queued: string[]
  /** The Specs closed because everything they delivered is in now. */
  changes: SpecChange[]
  /** The pull request GitHub did not merge, or the branch Git did not, when one was refused: the ones before it stay merged. */
  refused?: { url: string; reason: PrMergeState | BranchMergeState | 'moved' | 'failed'; detail?: string }
}

/** Merge what a Spec delivered, when all of it can be merged now. */
export async function mergeSpec(env: BuildEnv, id: number, ports: MergePorts): Promise<MergeResult> {
  return mergeView(env, { spec: id }, await specMergeView(env, id, ports), ports)
}

/** Merge what a chain whose every Spec finished delivered. */
export async function mergeChain(env: BuildEnv, chainId: string, ports: MergePorts): Promise<MergeResult> {
  return mergeView(env, { chain: chainId }, await chainMergeView(env, chainId, ports), ports)
}

async function mergeView(env: BuildEnv, item: Buildable, view: MergeView, ports: MergePorts): Promise<MergeResult> {
  if (view.elsewhere) refuseElsewhere(env.ownership, item)
  if (view.state === 'none') {
    const why = view.reason === 'in-chain' ? `it is part of chain ${view.chain}, and is merged with it` : String(view.reason)
    throw new SpecRecordError('not-mergeable', `Nothing to merge here: ${why}.`, [String(view.reason)])
  }
  refuseForeign(view)
  if (view.state === 'waiting') throw new SpecRecordError('not-mergeable', `It cannot be merged yet: ${view.reason}.`, [String(view.reason)])
  const merged: string[] = [], queued: string[] = [], isIn = new Set<string>()
  let refused: MergeResult['refused']
  const parts: Array<{ part: string; called: string; state: string; merge: () => Promise<PrMergeOutcome | BranchMergeOutcome> }> = [
    ...view.pullRequests.map(({ url, state, headSha }) => ({ part: url, called: url, state, merge: () => ports.merge(url, headSha ?? '') })),
    ...(view.branches ?? []).map(({ headSha, state, repositoryId, branch, base }) => ({ part: nameOf({ repositoryId, branch }), called: branch, state, merge: () => ports.branches!.merge({ repositoryId, branch, base, commits: headSha ? [headSha] : [] }) })),
  ]
  for (const { part, called, state, merge } of parts) {
    if (state === 'merged') { isIn.add(part); continue }
    // Asked right before each one: another computer may take it while the ones before it are merged.
    try { await env.ownership?.confirm(item) } catch (error) {
      if (!merged.length && !queued.length) throw error
      refused = { url: called, reason: 'failed', detail: error instanceof Error ? error.message : String(error) }
      break
    }
    const outcome = await merge().catch((error: Error) => ({ merged: false as const, queued: undefined, reason: 'failed' as const, detail: error.message }))
    if (outcome.merged) { merged.push(called); isIn.add(part); continue }
    if ('queued' in outcome && outcome.queued) { queued.push(called); continue }
    // One after another: the next ones wait for the person, who now knows which one was refused.
    refused = { url: called, reason: outcome.reason, ...(outcome.detail ? { detail: outcome.detail } : {}) }
    break
  }
  // What went in stays in, even when a later one was refused: the Specs it completes are closed all the same.
  const changes = closeMergedBy(env, isIn)
  const state: MergeView['state'] = refused || queued.length ? 'waiting' : 'merged'
  const reason: MergeView['reason'] = refused ? (refused.reason === 'moved' || refused.reason === 'failed' ? 'blocked' : refused.reason) : queued.length ? 'checking' : undefined
  const { reason: _before, ...rest } = view
  return { view: { ...rest, state, ...(reason ? { reason } : {}) }, merged, queued, changes, ...(refused ? { refused } : {}) }
}

/** The person has the pull request of a delivery opened, when it could not be: that step only. It answers the merge as it stands then. */
export async function openSpecPullRequest(env: BuildEnv, id: number, ports: MergePorts): Promise<OpenResult> {
  const view = () => specMergeView(env, id, ports)
  return openUnopened(env, { spec: id }, [loadSpec(env, id).record], view, ports)
}
/** The same for a chain: one for all its Specs. */
export async function openChainPullRequest(env: BuildEnv, chainId: string, ports: MergePorts): Promise<OpenResult> {
  const view = () => chainMergeView(env, chainId, ports)
  return openUnopened(env, { chain: chainId }, chainRecords(env, loadChain(env, chainId)).map(entry => entry.record).filter(record => record.state === 'delivered'), view, ports)
}
export interface OpenResult { view: MergeView; /** The Specs that say now which pull request theirs is. */ changes: SpecChange[] }

async function openUnopened(env: BuildEnv, item: Buildable, records: SpecRecord[], read: () => Promise<MergeView>, ports: MergePorts): Promise<OpenResult> {
  refuseElsewhere(env.ownership, item)
  const before = await read(), changes: SpecChange[] = []
  if (!before.unopened?.length || !ports.open) return { view: before, changes }
  for (const part of before.unopened) {
    const { repositoryId, branch } = part
    const those = records.filter(record => unopenedParts(env, record).some(other => nameOf(other) === nameOf(part))).sort((a, b) => deliveredLater(a, b) ? 1 : -1), last = those.at(-1)!
    const own = readDeliverySummary(env, last.id) ?? last.outcome, shared = sharedDelivery(env, last)
    const base = checkoutsInUse(env.projectHome, last.id)?.repositories.find(checkout => checkout.id === repositoryId)?.baseBranch
    await env.ownership?.confirm(item)
    const { prUrl, reason } = await ports.open({ repositoryId, branch, commits: those.flatMap(record => record.delivery?.commits ?? []), ...(base ? { base } : {}), title: shared?.title ?? deliveryTitle(last), body: shared?.body(own) ?? own })
      .catch((error: Error) => ({ prUrl: undefined, reason: error.message }))
    if (prUrl) changes.push(...noteOpened(env, those.map(({ id }) => id), { repositoryId, branch }, prUrl))
    else for (const { id } of those) keepNotOpened(env, id, { repositoryId, branch }, whyNotOpened(reason))
  }
  return { view: await read(), changes }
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
  const reason = view.reason as ResolveReason, held = heldBy(view)!
  const head = held.headSha ?? '', base = held.base ?? 'main'
  const text = 'branch' in held ? RAIL_TEXTS.resolveHere(held.branch, base) : reason === 'conflict' ? RAIL_TEXTS.resolveConflict(held.url, base) : reason === 'behind' ? RAIL_TEXTS.bringUpToDate(held.url, base) : RAIL_TEXTS.fixChecks(held.url, held.failing.join(', '))
  const at = (ports.now?.() ?? new Date()).toISOString()
  const state = readRailState(env, record.id) ?? fresh(), resolving = { reason, spec: record.id }
  // Pressed twice at once, it is asked once. Asked for this same head some time ago, it did not work out: it is asked anew.
  if (isAtIt(state.resolving, held, record, ports)) return { ...view, resolving }
  ports.say(record.conversationId!, text, `${ASKED_TO_RESOLVE}${projectId}:${record.id}:${reason}:${head}:${at}`)
  // Watched again: what the agent delivers next has its checks read like any delivery's, and the automatic wake does not ask twice.
  writeRailState(env, record.id, {
    ...state, resolving: { reason, head, at }, ...(reason === 'conflict' ? { conflictFor: head } : {}), wokenFor: head, finished: false, started: true, waiting: undefined,
    log: [...state.log, { at, code: reason === 'checks-failing' ? 'woken-ci' as const : 'woken-conflict' as const, detail: `Asked by the person (${reason}).` }].slice(-LOG_LIMIT),
  })
  return { ...view, resolving }
}

/** What a Spec delivered on a branch of this computer, in the repositories that have no remote. */
export function stayedBranches(env: Pick<BuildEnv, 'projectHome'>, { id, delivery }: Pick<SpecRecord, 'id' | 'delivery'>): StayedBranch[] {
  const cut = checkoutsInUse(env.projectHome, id)?.repositories ?? []
  return (delivery?.pullRequests ?? []).flatMap(({ repositoryId, branch, local }) => {
    const base = cut.find(checkout => checkout.id === repositoryId)?.baseBranch
    return local ? [{ repositoryId, branch, commits: delivery!.commits, ...(base ? { base } : {}) }] : []
  })
}
const nameOf = ({ repositoryId, branch }: Pick<StayedBranch, 'repositoryId' | 'branch'>): string => `${repositoryId}:${branch}`

/** Close every delivered Spec of the project whose pull requests, by their address, and branches, by `nameOf`, are all in `isIn`. */
export function closeMergedBy(env: BuildEnv, isIn: ReadonlySet<string>): SpecChange[] {
  if (!isIn.size) return []
  shareOpened(env)
  const changes: SpecChange[] = []
  for (const record of listSpecRecords(env.projectHome) as SpecRecord[]) {
    if (record.state !== 'delivered' || env.ownership?.elsewhere({ spec: record.id }) || unopenedParts(env, record).length) continue
    const parts = [...deliveredPullRequests(record), ...stayedBranches(env, record).map(nameOf)]
    if (!parts.length || !parts.every(part => isIn.has(part))) continue
    const change = changeSpec(SPECRAILS, env, record.id, (current, at) => current.state === 'delivered' ? closeSpec(current, at, true) : current)
    if (change.record.state === 'closed') changes.push(change)
  }
  return changes
}
