/**
 * A launched chain at work. Each of its Specs is started when the one before it has
 * finished, in the checkout and on the branch the chain shares, and from then on it is a
 * rail like any other: its own agent, its own rules, its own gate.
 *
 * What makes it a chain and not N separate rails:
 * - the next Spec is cut from where the previous one left the branch, so its own diff (what
 *   the review reads, what verification compares against) is only what it changed;
 * - the whole chain ends in one pull request, whose text has a part for each Spec;
 * - a Spec that stopped holds the ones behind it.
 */
import fs from 'fs'
import path from 'path'
import { isAppClosing } from '../../../process-admission'
import { adoptChain, chainStep, finishChain, holdAgain, holdForClosedPullRequest, holdForStart, mayTakeBackInChain, noteAsking, SpecChainError, type ChainEngine, type ChainStep, type SpecChain } from '../../specs/domain/spec-chain'
import { SpecRecordError, type SpecRecord } from '../../specs/domain/spec-record'
import { unanswered } from '../../specs/domain/intent-card'
import { OwnershipError } from '../../specs/domain/spec-ownership'
import { deliveryTitle } from '../../specs/domain/spec-delivery'
import { listSpecChains, readSpecChain, readSpecRecord, specRecordDir } from '../../specs/runtime/spec-record-store'
import { buildsHere, onBoard, saveChain, type SpecChange } from '../../specs/runtime/spec-records'
import { whyNotStarted } from './about-to-start'
import type { BuildEnv } from './build-service'
import { chainEngineOf, chainOf, chainRecords, everyStep } from './chain-service'
import type { SharedDelivery } from './deliver-service'
import { waitsForThem, yesOn } from './kept-agreements'
import { resetRailState } from './rail-supervisor'
import { readSpecWorkspace, type SpecWorkspace } from './spec-workspace'
import { cutCheckouts, cutEach, measureBaselineInBackground, mountAgain, startBuild, takingTurn, type BuildStartDeps } from './start-build'
import { SPECRAILS } from '../../specs/domain/spec-history'

type Checkout = SpecWorkspace['repositories'][number]

export interface ChainStartDeps extends BuildStartDeps {
  projectId: string
  /** The commit a checkout stands on. */
  head: (checkoutPath: string) => Promise<string>
  /**
   * Moves what nobody committed in a checkout to a branch of its own, named after `label`, and
   * leaves the checkout clean on its branch. Answers that branch, or nothing when there was nothing to move.
   */
  setAside: (checkout: Checkout, label: string) => Promise<string | undefined>
  /** A name for the branch the chain's Specs share, one that no branch has yet and that is not in `used`. */
  branchFor: (chain: SpecChain, used: ReadonlySet<string>) => Promise<string>
  /** A new conversation for the agent that builds this Spec. */
  openConversation: (record: SpecRecord, engine: ChainEngine | undefined) => string
}

/** The checkout the chain works in so far: the one of the last Spec of it that was started before `specId`, and that Spec. */
function sharedWorkspace(env: BuildEnv, chain: SpecChain, specId: number): { owner: number; workspace: SpecWorkspace } | undefined {
  const before = chain.specs.slice(0, Math.max(0, chain.specs.indexOf(specId)))
  for (const id of before.reverse()) {
    const workspace = readSpecWorkspace(env.projectHome, id), record = readSpecRecord(env.projectHome, id)
    // One that another computer took (`left`) is as it was then: it is gone on from only while what was delivered on top is not merged.
    if (workspace && (!workspace.left || record?.state === 'delivered')) return { owner: id, workspace }
    // Another computer delivered it, and it is merged by now (the turn is refused until then): a fresh checkout has it, the ones before do not. Of one that was given up nothing goes on.
    if (record?.delivery && record.state !== 'discarded') return undefined
  }
  return undefined
}

/**
 * The branches the chain delivered on already, on any computer. Another one's may not have been fetched here, or be gone
 * from the remote since it was merged: taking its name again would mix the next part with one that is over.
 */
function deliveredBranches(env: BuildEnv, chain: SpecChain): Set<string> {
  return new Set(everyStep(env, chain).flatMap(({ record: { delivery } }) => [delivery?.branch, ...(delivery?.pullRequests ?? []).map(item => item.branch)]).filter((branch): branch is string => !!branch))
}

/**
 * Starts a Spec of a chain, alone. The first one cuts the checkout; every later one goes on
 * in it, from the commit the branch stands on at that moment. Anything nobody committed
 * (a Spec that stopped and was discarded leaves its work there) is first moved to a branch
 * of its own: it is never lost, and never becomes part of the next Spec.
 */
export async function startChainMember(env: BuildEnv, chain: SpecChain, listed: SpecRecord, deps: ChainStartDeps): Promise<{ change: SpecChange; setAside: string[] }> {
  const setAside: string[] = []
  // Who builds it: the agent the person chose for the chain, else the mission's that planned it, else the project's.
  const started = await startBuild(SPECRAILS, env, listed.id, 'alone', deps, record => deps.openConversation(record, chainEngineOf(env, chain)), {
    cut: async record => {
      // Already delivered, from another computer: it goes on from its own branch, not from where the ones before it left theirs.
      const found = record.delivery ? undefined : sharedWorkspace(env, chain, record.id)
      if (!found) return cutCheckouts(record, deps, await deps.branchFor(chain, deliveredBranches(env, chain)))
      // Taken off the disk once every Spec of an earlier run of the chain was over: mounted again where it was.
      const shared = await mountAgain(env, found.owner, found.workspace, deps)
      const repositories: Checkout[] = []
      for (const repository of shared.repositories) {
        const moved = await deps.setAside(repository, `before-${record.id}`)
        if (moved) setAside.push(moved)
        repositories.push({ ...repository, baseSha: await deps.head(repository.path) })
      }
      // A repository this Spec names and the chain has not touched yet joins the shared checkout, on the chain's branch.
      const all = deps.repositories()
      const joining = (record.repositoryIds ?? []).filter(id => !repositories.some(repository => repository.id === id)).flatMap(id => all.find(repository => repository.id === id) ?? [])
      const joined = await cutEach(joining, target => deps.prepare({ ...target, branch: repositories[0].branch }), deps)
      return { repositories: [...repositories, ...joined.repositories], undo: joined.undo }
    },
  })
  resetRailState(env, listed.id)
  // What the checks say before this Spec changes anything: the ground it starts from.
  void measureBaselineInBackground(deps.projectId, env, listed.id)
  return { change: started.change, setAside }
}

export interface ChainPorts {
  projects(): Array<{ projectId: string; env: BuildEnv }>
  /** Whether the next one of this chain may begin: the list it was launched by may have something against it. */
  mayStart?(projectId: string, chainId: string): boolean
  /** Starts the build of this Spec of the chain. */
  start(projectId: string, env: BuildEnv, chain: SpecChain, record: SpecRecord): Promise<SpecChange>
  /** A Spec changed because the chain started it. */
  changed(projectId: string, change: SpecChange): void
  /** The chain itself changed: it finished, or Specrails held it. */
  moved(projectId: string, chain: SpecChain): void
  now(): Date
}

/** The Spec of each chain whose start failed for something that may pass, and when it is tried again. Forgotten with the app, which only means one round more. */
const tries = new Map<string, { of: string; failed: number; next: number }>()
const START_AGAIN_AFTER = [1, 5, 15].map(minutes => minutes * 60_000)

/**
 * One pass over every launched chain: starts the Spec whose turn it is, or finishes the
 * chain when none is left. A Spec that cannot be started holds the chain, with the reason:
 * launching it again tries once more. What failed for something that may pass is tried three times
 * more first. A chain another computer builds is that one's to move.
 */
export async function superviseChains(ports: ChainPorts): Promise<Array<{ projectId: string; chainId: string; step: ChainStep }>> {
  const done: Array<{ projectId: string; chainId: string; step: ChainStep }> = []
  for (const { projectId, env } of ports.projects()) {
    const here = onBoard(env)
    for (const found of listSpecChains(env.projectHome)) {
      if (!buildsHere(env, { chain: found.id })) continue
      // A chain not launched whose first Spec the person started by itself runs from here on: its plan is under way.
      const adopted = found.state === 'draft' ? adoptChain(found, chainRecords(env, found, here).map(entry => entry.member), ports.now().toISOString()) : null
      if (adopted) ports.moved(projectId, saveChain(env, adopted))
      let listed = adopted ?? found
      // A chain that says it is done while a Spec of it was stopped by its closed pull request, or came back to be built, waits for the person instead.
      const left = listed.state === 'done' ? chainRecords(env, listed, here).map(entry => entry.member) : [], isClosed = left.some(member => member.prClosed)
      if (isClosed || left.some(member => member.state === 'saved' || member.state === 'intent')) {
        listed = saveChain(env, (isClosed ? holdForClosedPullRequest : holdAgain)(listed, ports.now().toISOString()))
        ports.moved(projectId, listed)
      }
      if (listed.state !== 'running') continue
      const entries = chainRecords(env, listed)
      const step = chainStep(listed, entries.map(entry => entry.member))
      const at = ports.now().toISOString()
      // Written against what is on disk now: the person may have changed the chain while this pass ran.
      const write = (change: (current: SpecChain) => SpecChain): void => {
        const current = readSpecChain(env.projectHome, listed.id)
        if (!current || current.state !== 'running' || !buildsHere(env, { chain: current.id })) return
        ports.moved(projectId, saveChain(env, change(current)))
      }
      // The person is starting it by itself, or launched the chain twice: the next pass finds it being built.
      if (step.kind === 'start' && (takingTurn(env, { spec: step.id }) || ports.mayStart?.(projectId, listed.id) === false)) continue
      if (step.kind === 'start') {
        // Held and launched again by the person since, it is another start: it waits for nothing.
        const key = `${env.projectHome}:${listed.id}`, of = `${step.id} ${listed.updatedAt}`, last = tries.get(key), tried = last?.of === of ? last : undefined
        if (tried && ports.now().getTime() < tried.next) continue
        const record = entries.find(entry => entry.record.id === step.id)!.record
        try { ports.changed(projectId, await ports.start(projectId, env, listed, record)); tries.delete(key) }
        // Without a connection, or while the cloud asks to be left alone, its turn cannot be asked for: nothing for the person to settle, the next pass tries again. So it is when closing cut it.
        catch (error) {
          const failed = (tried?.failed ?? 0) + 1, wait = START_AGAIN_AFTER[failed - 1]
          if (isAppClosing() || (error instanceof OwnershipError && error.code.startsWith('cloud-'))) { /* tried in the next pass */ }
          else if (!(error instanceof SpecRecordError || error instanceof SpecChainError) && wait) tries.set(key, { of, failed, next: ports.now().getTime() + wait })
          else { tries.delete(key); write(current => holdForStart(current, at, { spec: record.id, ...whyNotStarted(error) })) }
        }
      } else if (step.kind === 'done') {
        write(current => finishChain(current, at))
      } else if (step.kind === 'wait') {
        // Nobody may be there when its turn comes to an Intent that they have to move on: since when is noted, for whoever tells them.
        const asks = step.why === 'intent' && waitsForThem(yesOn(env, { spec: step.id }).kept, unanswered(entries.find(entry => entry.record.id === step.id)!.record).length > 0) ? step.id : null
        if ((listed.asking?.spec ?? null) !== asks) write(current => noteAsking(current, asks, at))
      }
      done.push({ projectId, chainId: listed.id, step })
    }
  }
  return done
}

// ── One pull request for the whole chain ───────────────────────────────────────────────────

const DELIVERY_FILE = 'delivery.md'
/** What a delivery said of its Spec, kept so the chain's pull request can be written again whole. */
export function storeDeliverySummary(env: BuildEnv, id: number, summary: string): void {
  try { fs.writeFileSync(path.join(specRecordDir(env.projectHome, id), DELIVERY_FILE), summary, { mode: 0o600 }) } catch { /* the pull request then carries only the latest part */ }
}
export function readDeliverySummary(env: BuildEnv, id: number): string | undefined {
  try { return fs.readFileSync(path.join(specRecordDir(env.projectHome, id), DELIVERY_FILE), 'utf8') } catch { return undefined }
}

/**
 * How a Spec of a chain is delivered: to the chain's pull request, if it has one, under the
 * chain's name. Nothing for a Spec that is in no chain.
 */
export function sharedDelivery(env: BuildEnv, record: SpecRecord): SharedDelivery | undefined {
  const chain = chainOf(env, record.id)
  if (!chain) return undefined
  // Begun on another computer, a chain goes on here on another branch once that part is merged: what it delivers from then on is another
  // pull request. So it is on the same branch, once the part before is over: its pull request takes nothing more.
  const branch = readSpecWorkspace(env.projectHome, record.id)?.repositories[0]?.branch
  const others = everyStep(env, chain).map(entry => entry.record).filter(member => member.id !== record.id && member.delivery && member.state !== 'closed' && member.state !== 'discarded' && (!branch || member.delivery.branch === branch))
  const pullRequests = new Map<string, string>()
  for (const member of others) for (const entry of member.delivery?.pullRequests ?? []) if (entry.prUrl) pullRequests.set(entry.repositoryId, entry.prUrl)
  const part = (member: SpecRecord, text: string): string => `## #${member.id} ${deliveryTitle(member)}\n\n${text.trim()}`
  return {
    title: chain.name.slice(0, 72),
    body: own => {
      const order = new Map(chain.specs.map((id, index) => [id, index]))
      const parts = [...others.flatMap(member => { const text = readDeliverySummary(env, member.id); return text ? [{ member, text }] : [] }), { member: record, text: own }]
        .sort((a, b) => (order.get(a.member.id) ?? 0) - (order.get(b.member.id) ?? 0))
      return parts.map(({ member, text }) => part(member, text)).join('\n\n---\n\n') + '\n'
    },
    pullRequests: [...pullRequests].map(([repositoryId, prUrl]) => ({ repositoryId, prUrl })),
  }
}

/**
 * Undoing the delivery of a Spec inside a chain: allowed only while nothing was built on
 * top of it, and its pull request is closed only when no other Spec of the chain is in it.
 */
export function takeBackInChain(env: BuildEnv, id: number): { allowed: boolean; keepPullRequests: Set<string> } {
  const chain = chainOf(env, id)
  if (!chain) return { allowed: true, keepPullRequests: new Set() }
  const entries = everyStep(env, chain)
  const keep = new Set<string>()
  for (const { record } of entries) {
    if (record.id === id || record.state === 'discarded') continue
    for (const entry of record.delivery?.pullRequests ?? []) if (entry.prUrl) keep.add(entry.prUrl)
    if (record.delivery?.prUrl) keep.add(record.delivery.prUrl)
  }
  return { allowed: mayTakeBackInChain(entries.map(entry => entry.member), id), keepPullRequests: keep }
}
