/**
 * Building starts: the Spec gets one checkout per repository, cut from the project's
 * integration branch, and from then on it is built there, with the person (`live`) or
 * without (`alone`). Starting again on a Spec that already has its checkouts only
 * changes who is present: the work continues where it was. In a project the person's
 * computers share, this one takes the turn first, before it touches anything.
 */
import { refuseElsewhere, type Buildable } from '../../specs/domain/spec-ownership'
import { SpecRecordError, startBuilding, type SpecMode, type SpecRecord } from '../../specs/domain/spec-record'
import { buildOfConversation, buildsHere, changeSpec, loadSpec, refuseRenumbered, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { measureBaseline, type BuildEnv } from './build-service'
import { briefAgain, passBuildSession, type LeftBuildSession } from './build-turns'
import { endOfJob, specJobs, startOrJoin } from './running-jobs'
import { writeSpecWorkspace, type SpecWorkspace } from './spec-workspace'
import { workspaceToGoOn } from './taken-back'
import { isUntouched } from '../../specs/domain/intent-card'
import { PERSON, type ChangeAuthor } from '../../specs/domain/spec-history'
import { readRailState, writeRailState } from './rail-supervisor'

type Checkout = SpecWorkspace['repositories'][number]
interface PreparedCheckout { worktreePath: string; branch: string; baseSha: string | null; initialSha: string | null; integrationBranch?: string; /** Paths the preparation itself wrote into the checkout. */ excludes?: string[]; /** What was made for it, and goes with it when the start does not go through. Nothing: it was there before. */ made?: 'checkout' | 'checkout-and-branch' }
type MadeCheckout = PreparedCheckout & { repositoryId: string; primary: boolean }
export interface BuildStartDeps {
  /** The project's repositories that can hold work. */
  repositories: () => Array<{ id: string; name: string; isPrimary: boolean }>
  /** Cuts a fresh checkout. `branch` makes the repositories of one Spec share a branch name. */
  prepare: (input: { repositoryId: string; primary: boolean; branch?: string }) => Promise<PreparedCheckout>
  /** Undoes a checkout this start made, when it does not go through. */
  release?: (checkout: MadeCheckout) => Promise<void>
  /** Mounts a checkout again on the branch it had, after it was taken off the disk. */
  remount?: (input: { repositoryId: string; primary: boolean; branch: string }) => Promise<PreparedCheckout>
  /** Whether a checkout is still on the disk: anybody may delete a folder. Without it, it is. */
  isThere?: (folder: string) => boolean
  /**
   * Brings the branch another computer delivered to, into `checkout` when there is one, and answers the
   * commit its work starts from. Nothing when neither the remote nor this computer has what was delivered.
   */
  bringDelivered?: (input: { repositoryId: string; primary: boolean; branch: string; commits: string[]; checkout?: Checkout }) => Promise<{ baseSha: string } | undefined>
  /** Brings the files with keys that the project copies into the checkouts it kept, as they are now where the person works. */
  copyEnvFiles?: (workspace: SpecWorkspace) => Promise<void>
  /** Another conversation builds the Spec now: closes the session it was built in, with what still ran there. */
  leave?: (session: LeftBuildSession) => Promise<void>
}

/** The turns being taken now. Two for the same Spec, or the same chain, come one after the other: the second finds what the first one did. */
const turns = new Map<string, Promise<unknown>>()
const turnOf = (env: Pick<SpecRecordsEnv, 'projectHome'>, item: Buildable): string => `${env.projectHome}:${'spec' in item ? item.spec : item.chain}`
/** Something is starting it right now: whoever starts things by itself leaves it for its next look, without waiting. */
export function takingTurn(env: Pick<SpecRecordsEnv, 'projectHome'>, item: Buildable): boolean { return turns.has(turnOf(env, item)) }

/** Runs `work` once nothing else is starting `item` on this computer. Never called again from inside. */
export async function inTurn<T>(env: Pick<SpecRecordsEnv, 'projectHome'>, item: Buildable, work: () => Promise<T>): Promise<T> {
  const key = turnOf(env, item), before = turns.get(key)
  const taking = (async () => { await before?.catch(() => undefined); return work() })()
  turns.set(key, taking)
  try { return await taking } finally { if (turns.get(key) === taking) turns.delete(key) }
}

/**
 * Runs `work` once it is this computer's turn on `item`. When it fails the turn is given back, so no
 * other computer waits for a build that never started; `giveBack` does the same for a work that ends with
 * nothing under way. `kept`: this computer had the turn already; without it, another one may have built the
 * Spec since this one last did. Never called again from inside.
 */
export function withTurn<T>(env: SpecRecordsEnv, item: Buildable, work: (turn: { kept: boolean; giveBack: () => void }) => T | Promise<T>): Promise<T> {
  const stillIt = refuseRenumbered(env, item)
  return inTurn(env, item, async () => {
    const kept = buildsHere(env, item), turn = await env.ownership?.claim(item), giveBack = (): void => turn?.abandon()
    try {
      stillIt()
      return await work({ kept, giveBack })
    } catch (error) { giveBack(); throw error }
  })
}

/** The branch a delivery is on in a repository. */
function deliveredBranch({ delivery }: SpecRecord, repositoryId: string, primary: boolean): string | undefined {
  return delivery?.pullRequests?.length ? delivery.pullRequests.find(item => item.repositoryId === repositoryId)?.branch : primary ? delivery?.branch : undefined
}
const deliveredElsewhere = (branch: string, repository: string): SpecRecordError => new SpecRecordError('invalid-state', `What this Spec delivered is on the branch ${branch}, which only the computer that built it has: the remote of ${repository} does not. Take the delivery back to build it here from the start.`)

async function undo(made: MadeCheckout[], deps: Pick<BuildStartDeps, 'release'>): Promise<void> {
  for (const checkout of [...made].reverse()) await deps.release?.(checkout).catch(() => undefined)
}

/** A checkout this computer left when another one took the Spec, brought to what was delivered since. */
async function catchUp(record: SpecRecord, checkout: Checkout, primary: boolean, deps: Pick<BuildStartDeps, 'bringDelivered'>): Promise<Checkout> {
  const branch = deliveredBranch(record, checkout.id, primary)
  if (!branch) return checkout
  const brought = await deps.bringDelivered?.({ repositoryId: checkout.id, primary, branch, commits: record.delivery!.commits, checkout })
  if (!brought && record.state === 'delivered') throw deliveredElsewhere(branch, checkout.name)
  return !brought || branch === checkout.branch ? checkout : { ...checkout, branch, baseSha: brought.baseSha }
}

/** Its checkouts were not taken off the disk by Specrails, and one of them is not there. */
const isMissing = ({ released, repositories }: SpecWorkspace, { isThere }: Pick<BuildStartDeps, 'isThere'>): boolean => !released && !!isThere && repositories.some(checkout => !isThere(checkout.path))

/**
 * A Spec whose checkouts were taken off the disk once it was over (see checkout-release), or by anybody
 * who deleted the folder, is built again where its work was: each checkout is mounted on the branch it had.
 * What it started from stays what it started from, so its diff, its review and its comparisons still
 * read only what the Spec changed. One that another computer built meanwhile goes on from what
 * that one delivered. Answers the workspace as it is now, written back.
 */
export async function mountAgain(env: BuildEnv, id: number, workspace: SpecWorkspace, deps: Pick<BuildStartDeps, 'repositories' | 'remount' | 'release' | 'bringDelivered' | 'isThere' | 'copyEnvFiles'>): Promise<SpecWorkspace> {
  const missing = isMissing(workspace, deps), isOff = (checkout: Checkout): boolean => !!workspace.released || (missing && !deps.isThere!(checkout.path))
  if (!workspace.released && !workspace.left && !missing) { await deps.copyEnvFiles?.(workspace); return workspace }
  if ((workspace.released || missing) && !deps.remount) throw new SpecRecordError('invalid-state', 'The checkout of this Spec was taken off the disk, and it cannot be mounted again here.')
  const { record } = loadSpec(env, id)
  const primaryOf = new Map(deps.repositories().map(repository => [repository.id, repository.isPrimary]))
  const mounted: MadeCheckout[] = []
  const repositories: Checkout[] = []
  try {
    for (const repository of workspace.repositories) {
      const primary = primaryOf.get(repository.id)
      if (primary === undefined) throw new SpecRecordError('invalid-state', `The Spec was built in a repository this project no longer has: ${repository.name}.`)
      let checkout = repository
      if (isOff(repository)) {
        const prepared = await deps.remount!({ repositoryId: repository.id, primary, branch: repository.branch })
        mounted.push({ ...prepared, repositoryId: repository.id, primary })
        checkout = { ...repository, path: prepared.worktreePath, ...(prepared.excludes?.length ? { excludes: prepared.excludes } : {}) }
      }
      repositories.push(workspace.left ? await catchUp(record, checkout, primary, deps) : checkout)
    }
    // Taken by another computer while they were mounted: they stay as that marked them.
    refuseElsewhere(env.ownership, { spec: id })
  } catch (error) {
    await undo(mounted, deps)
    throw error
  }
  const { released: _released, left, ...rest } = workspace
  const again: SpecWorkspace = { ...rest, repositories }
  writeSpecWorkspace(env.projectHome, id, again)
  if (left) briefAgain(env, id)
  return again
}

/** The Spec as it is now, if it is one that can be built. */
export function buildableSpec(env: SpecRecordsEnv, id: number): SpecRecord {
  const { record } = loadSpec(env, id)
  if (record.state === 'intent') throw new SpecRecordError('not-saved', 'An Intent has to be saved as a Spec before it is built.')
  if (record.state === 'closed' || record.state === 'discarded') throw new SpecRecordError('invalid-state', `The Spec is ${record.state}.`)
  return record
}

/** The checkouts a start made or found, and how to take back the ones it made. */
export interface CutCheckouts { repositories: Checkout[]; undo(): Promise<void> }

/** Makes one checkout of each of `wanted`, all on one branch, and none when one of them cannot be made. */
export async function cutEach<Repository extends { id: string; name: string; isPrimary: boolean }>(wanted: Repository[], cut: (target: { repositoryId: string; primary: boolean }, repository: Repository, branch: string | undefined) => Promise<PreparedCheckout>, deps: Pick<BuildStartDeps, 'release'>): Promise<CutCheckouts> {
  const made: MadeCheckout[] = [], repositories: Checkout[] = []
  try {
    for (const repository of wanted) {
      const target = { repositoryId: repository.id, primary: repository.isPrimary }
      const prepared = await cut(target, repository, repositories[0]?.branch)
      made.push({ ...prepared, ...target })
      const baseSha = prepared.baseSha ?? prepared.initialSha
      if (!baseSha) throw new Error(`The commit ${repository.name} starts from could not be read.`)
      repositories.push({ id: repository.id, name: repository.name, path: prepared.worktreePath, baseSha, branch: prepared.branch, ...(prepared.integrationBranch ? { baseBranch: prepared.integrationBranch } : {}), ...(prepared.excludes?.length ? { excludes: prepared.excludes } : {}) })
    }
  } catch (error) {
    await undo(made, deps)
    throw error
  }
  return { repositories, undo: () => undo(made, deps) }
}

/** Which of a project's repositories a Spec is built in: those it names; else the only one there is; else the primary one. */
export function repositoriesToBuildIn<R extends { id: string; isPrimary: boolean }>({ repositoryIds }: Pick<SpecRecord, 'repositoryIds'>, all: readonly R[]): R[] {
  if (repositoryIds?.length) return repositoryIds.flatMap(id => all.filter(repository => repository.id === id))
  return all.length === 1 ? [...all] : all.filter(({ isPrimary }) => isPrimary)
}
/** Cuts the checkouts of a Spec that has none on this computer. `named`: their branch, when it is not the Spec's own. */
export async function cutCheckouts(record: SpecRecord, deps: BuildStartDeps, named?: string): Promise<CutCheckouts> {
  const all = deps.repositories(), gone = record.repositoryIds?.find(id => !all.some(repository => repository.id === id))
  if (gone !== undefined) throw new SpecRecordError('invalid-state', `The Spec names a repository this project does not have: ${gone}.`)
  const wanted = repositoriesToBuildIn(record, all)
  if (!wanted.length) {
    throw new SpecRecordError('no-repository', all.length
      ? `Spec #${record.id} does not say which repositories it is built in: ${all.map(repository => repository.name).join(', ')}.`
      : 'This project has no Git repository to build in.', all.length ? [String(record.id)] : [])
  }
  return cutEach(wanted, async (target, repository, shared) => {
    // Delivered with no checkout here: another computer built it, and its pull request goes on from the branch it has.
    const delivered = deliveredBranch(record, repository.id, repository.isPrimary)
    const brought = delivered ? await deps.bringDelivered?.({ ...target, branch: delivered, commits: record.delivery!.commits }) : undefined
    if (delivered && !brought && record.state === 'delivered') throw deliveredElsewhere(delivered, repository.name)
    const branch = shared ?? named
    return brought && deps.remount ? { ...await deps.remount({ ...target, branch: delivered! }), ...brought } : deps.prepare({ ...target, ...(branch ? { branch } : {}) })
  }, deps)
}

export interface BuildStartOptions {
  /** Refuses a Spec that could be built, but not now. Asked before anything is done and again with everything ready. */
  refuse?: (record: SpecRecord) => void
  /** The checkouts it gets when it has none here, instead of new ones of its own. */
  cut?: (record: SpecRecord) => Promise<CutCheckouts>
}
/**
 * `conversation`: who builds it, when it is not who did. As a function it is asked last, once there is a
 * checkout to build in, so a start that does not go through opens none. When it changes, the new one builds in a
 * session of its own and the one before is closed. `from`: the Spec as it was just before.
 */
export async function startBuild(author: ChangeAuthor, env: BuildEnv, id: number, mode: SpecMode, deps: BuildStartDeps, conversation?: string | ((record: SpecRecord) => string | undefined), options: BuildStartOptions = {}): Promise<{ from: SpecRecord; change: SpecChange; workspace: SpecWorkspace; created: boolean }> {
  const startable = (): SpecRecord => { const record = buildableSpec(env, id); options.refuse?.(record); return record }, askedAt = env.now?.() ?? new Date().toISOString()
  // What needs no other computer is refused before the turn is asked for.
  startable()
  return withTurn(env, { spec: id }, async ({ kept }) => {
    // Read again: what came with the turn may have changed it.
    const record = startable()
    const existing = workspaceToGoOn(env.projectHome, record)
    // Neither the folder nor its branch are there, and nothing had been done: it starts as if it never had.
    const mounted = existing && await mountAgain(env, id, kept ? existing : { ...existing, left: true }, deps).catch(error => { if (!isMissing(existing, deps) || !isUntouched(record)) throw error; return undefined })
    const cut = mounted ? undefined : await (options.cut?.(record) ?? cutCheckouts(record, deps))
    // Nothing is waited for from here on: either the Spec is built in these checkouts, or nothing says it is.
    let from: SpecRecord, conversationId: string | undefined
    try {
      refuseElsewhere(env.ownership, { spec: id })
      from = startable()
      conversationId = typeof conversation === 'function' ? conversation(from) : conversation
    } catch (error) { await cut?.undo(); throw error }
    const workspace = mounted ?? { createdAt: askedAt, repositories: cut!.repositories }
    if (cut) writeSpecWorkspace(env.projectHome, id, workspace)
    const change = changeSpec(author, env, id, (current, at) => startBuilding(current, mode, at, conversationId))
    const left = passBuildSession(env, id, change.record.conversationId, from.conversationId, !!cut)
    // It is built whatever becomes of the session that was left.
    if (left) await deps.leave?.(left).catch(error => console.warn(`[harness] the session spec ${id} was built in before was not closed:`, error instanceof Error ? error.message : error))
    return { from, change, workspace, created: !!cut }
  })
}

/**
 * Measures the baseline of a fresh checkout without making anybody wait for it: one more work of the Spec, which
 * is cut with the others when its build is. A failure costs only the comparison.
 */
export async function measureBaselineInBackground(projectId: string, env: BuildEnv, id: number, onError: (error: unknown) => void = () => {}): Promise<void> {
  const key = `${specJobs(projectId, id)}baseline`
  void startOrJoin(key, ({ progress, signal }) => measureBaseline(env, id, { onProgress: progress, signal }), 0).catch(() => undefined)
  try { await endOfJob(key) } catch (error) { onError(error) }
}

/**
 * The person writes in a conversation whose Spec is being built alone: from now on they are
 * present, and the supervisor stops pushing. Starting it alone again hands it back.
 */
export function personJoined(env: SpecRecordsEnv, conversationId: string): SpecChange | undefined {
  const record = buildOfConversation(env, conversationId), left = record && readRailState(env, record.id)
  // Already with the person: they have just written again.
  if (record?.mode === 'live' && left?.leftAt) writeRailState(env, record.id, { ...left, leftAt: new Date().toISOString() })
  if (!record || env.ownership?.elsewhere({ spec: record.id }) || record.mode !== 'alone' || (record.state !== 'building' && record.state !== 'delivered')) return undefined
  const joined = changeSpec(PERSON, env, record.id, (current, at) => startBuilding(current, 'live', at)), state = readRailState(env, record.id)
  // What it asked for all of them, another one asks now.
  if (state) writeRailState(env, record.id, { ...state, asks: undefined, ...(record.state === 'building' ? { leftAt: new Date().toISOString() } : {}) })
  return joined
}
