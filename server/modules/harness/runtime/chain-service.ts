/**
 * Chains as the person sees and changes them: what a chain looks like to whoever shows
 * it, and putting one together, launching it, holding it and dissolving it.
 *
 * Building the Specs of a chain one after another is `chain-build.ts`.
 */
import { SpecChainError, adoptChain, atWork, cancelChain, chainListOrder, personStartRefusal, chainOfSpec, chainPlace, chainProgress, changeChain, holdChain, launchChain, memberFinished, newChain, type ChainInput, type ChainMember, type ChainProgress, type SpecChain } from '../../specs/domain/spec-chain'
import { SpecRecordError, discardSpec, repositoriesToName, setRule, type AutoCheck, type AutoCheckChange, type KeptYes, type LapsedYes, type SpecMode, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { askedOnce, planView, triedAgain, unanswered, type PlanView } from '../../specs/domain/intent-card'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { deleteSpecChain, listSpecChains, nextSpecChainId, readSpecChain } from '../../specs/runtime/spec-record-store'
import { SpecNotFoundError, changeSpec, loadSpec, onBoard, saveChain, specHash, type SpecChange } from '../../specs/runtime/spec-records'
import { startingAs } from './about-to-start'
import { shownIntent } from './intent-shown'
import { yesOn } from './kept-agreements'
import type { BuildEnv } from './build-service'
import { getHarnessConversationFacts } from './harness-hosts'
import { planAutoCheckOf, type PlanAutoCheck } from './plan-auto-check-runs'
import { deliveredPullRequests, readRailState } from './rail-supervisor'
import { criteriaProven, onRail, railNow, specUsage, type RailStanding, type SpecWait } from './rail-view'
import { checkoutsInUse, readSpecWorkspace } from './spec-workspace'
import type { ChangeAuthor } from '../../specs/domain/spec-history'

const now = (env: BuildEnv): string => env.now?.() ?? new Date().toISOString()

/** The Spec of a card, or nothing when the card is gone. */
function recordOf(env: BuildEnv, id: number): SpecRecord | undefined {
  try { return loadSpec(env, id).record } catch (error) { if (error instanceof SpecNotFoundError) return undefined; throw error }
}
/** Whether another computer than the one that builds the chain worked on a Spec of it, so that it is not in the checkout that they share. */
function isApart({ ownership, projectHome }: BuildEnv, chain: Pick<SpecChain, 'id'>, { id, state }: SpecRecord): boolean {
  if (!ownership || state === 'intent' || state === 'saved') return false
  const itsComputer = ownership.elsewhere({ spec: id }), theChains = ownership.elsewhere({ chain: chain.id })
  if (itsComputer && theChains) return itsComputer !== theChains
  // What was done on this computer has left its checkouts here.
  return !!checkoutsInUse(projectHome, id) === !!theChains
}
function memberOf(env: BuildEnv, record: SpecRecord, here: OnBoard): ChainMember {
  return { id: record.id, title: record.title, state: record.state, ...(here(record) ? {} : { gone: true }), ...(record.mode ? { mode: record.mode } : {}), ...(readRailState(env, record.id)?.finished ? { railFinished: true } : {}), ...(deliveredPullRequests(record).length ? { published: true } : {}),
    ...(record.state === 'stopped' && record.stop?.rule === 'prClosed' ? { prClosed: true } : {}) }
}

interface ChainEntry { record: SpecRecord; member: ChainMember }
type OnBoard = ReturnType<typeof onBoard>
/** Every Spec of a chain, in its order: also one whose card is in the trash, for what it did is on the branch they share. */
export function everyStep(env: BuildEnv, chain: Pick<SpecChain, 'id' | 'specs'>, here: OnBoard = onBoard(env)): ChainEntry[] {
  return chain.specs.flatMap(id => { const record = recordOf(env, id); return record ? [{ record, member: { ...memberOf(env, record, here), ...(isApart(env, chain, record) ? { apart: true } : {}) } }] : [] })
}
/** Those whose card is on the board: what a chain has to show, to agree to and to build. One that comes back from the trash is in its place again. */
export function chainRecords(env: BuildEnv, chain: Pick<SpecChain, 'id' | 'specs'>, here?: OnBoard): ChainEntry[] { return everyStep(env, chain, here).filter(({ member }) => !member.gone) }

/** Nothing is left of a chain whose every card was deleted, until one comes back, nor of one that was cancelled: that one is among what is over (`archivedRails`). */
export const hasSteps = (env: BuildEnv, chain: Pick<SpecChain, 'id' | 'specs' | 'cancelled'>, here?: OnBoard): boolean => !chain.cancelled && (!chain.specs.length || chainRecords(env, chain, here).length > 0)

export function loadChain(env: BuildEnv, id: string): SpecChain {
  const chain = readSpecChain(env.projectHome, id)
  if (!chain || chain.cancelled) throw new SpecChainError('unknown-chain', `There is no chain ${id}`)
  return chain
}

interface ChainMemberView {
  id: number
  title: string
  state: SpecRecord['state']
  mode?: SpecRecord['mode']
  /** The conversation that builds it, once it has one. */
  conversationId?: string
  criteria: { total: number; proven: number }
  stop?: SpecStop
  /** Nothing is left to do on it before the next one starts. */
  finished: boolean
  /** The chain was launched and this Spec waits for that one. */
  waitsFor?: number
  /** The chain was launched and this one is still an Intent: how many things it asks that only they can answer, and no step before it asks. They may before its turn. */
  asks?: number
  /**
   * How its rail stands, while it is on one: says more than its state. A delivered Spec whose pull
   * request's checks are still watched is not done, and the chain does not go on until it is.
   */
  standing?: RailStanding
  /** While its rail waits for something that passes. */
  wait?: SpecWait
  /** How its last Auto Check went, until it is built: the readings it made and how many things it settled of each kind. */
  autoCheck?: { state: AutoCheck['state']; pass: number; maxPasses: number; reason?: AutoCheck['reason']; settled: Partial<Record<AutoCheckChange['kind'], number>> }
}
/** A chain as it is shown: itself, how far it is, and each of its Specs. */
export interface ChainView extends ChainProgress {
  id: string
  name: string
  state: SpecChain['state']
  conversationId?: string
  engine?: SpecChain['engine']
  heldReason?: string
  heldStart?: SpecChain['heldStart']
  createdAt: string
  updatedAt: string
  launchedAt?: string
  doneAt?: string
  /** The branch its Specs share, once the first one started. */
  branch?: string
  /** Its pull request, once the first one was delivered to a remote. */
  prUrl?: string
  /** Who builds its Specs: the agent the person chose, else the one of the mission that planned it, else the project's. */
  builtBy?: SpecChain['engine']
  /** The Auto Check of the whole plan: the one that runs, or how the last one ended since Specrails opened. */
  autoCheck?: PlanAutoCheck
  /** Not launched, with Intents in it: how they stand together, and which ones the person has in front. */
  intent?: PlanView
  /** The person agreed to it while it was being read: what follows as soon as that ends. */
  kept: KeptYes | null
  /** What became of a yes that waited and holds no more, until they give it again or change something of it. */
  lapsed: LapsedYes | null
  /** Not launched yet, and its building is being started this way. */
  starting?: SpecMode
  members: ChainMemberView[]
}

/** The Intents among the steps of a plan as one card: the person agrees to all of them at once. Nothing when none is left. */
export function planIntent(env: BuildEnv, entries: ReadonlyArray<Pick<ChainEntry, 'record' | 'member'>>): PlanView | undefined {
  const intents = entries.filter(({ record }) => record.state === 'intent').map(({ record }) => shownIntent(env, record)), next = atWork(entries.map(({ member }) => member)), repositories = env.repositories?.()
  const starts = intents.find(({ id }) => id === next?.id) ?? entries.find(({ record }) => record.id === next?.id)?.record
  return intents.length ? planView(intents, specHash, { ...(starts ? { starts } : {}), ...(repositories ? { repositories } : {}) }) : undefined
}

function memberAutoCheck(env: BuildEnv, record: SpecRecord): Pick<ChainMemberView, 'autoCheck'> {
  const run = record.state === 'intent' || record.state === 'saved' ? shownIntent(env, record).autoCheck : undefined
  if (!run) return {}
  const settled: Partial<Record<AutoCheckChange['kind'], number>> = {}
  for (const { kind } of run.changes) settled[kind] = (settled[kind] ?? 0) + 1
  return { autoCheck: { state: run.state, pass: run.pass, maxPasses: run.maxPasses, ...(run.reason ? { reason: run.reason } : {}), settled } }
}

export function chainView(env: BuildEnv, chain: SpecChain, here?: OnBoard): ChainView {
  const every = everyStep(env, chain, here), entries = every.filter(({ member }) => !member.gone)
  const members = entries.map(entry => entry.member)
  const branch = every.map(entry => readSpecWorkspace(env.projectHome, entry.record.id)?.repositories[0]?.branch).find(Boolean)
  const prUrl = every.map(entry => entry.record.delivery?.prUrl).filter(Boolean).at(-1)
  const builtBy = chainEngineOf(env, chain)
  const autoCheck = planAutoCheckOf(env, chain.id)
  const waiting = chain.state === 'draft' ? [] : entries.flatMap(({ record }) => record.state === 'intent' ? [record] : []), askedUpTo = (step: number): number => askedOnce(waiting.slice(0, step), unanswered).length
  const intent = chain.state === 'draft' ? planIntent(env, entries) : undefined, starting = chain.state === 'draft' ? startingAs(env, { chain: chain.id }) : undefined
  return {
    id: chain.id, name: chain.name, state: chain.state, ...chainProgress(chain, members),
    ...(chain.conversationId ? { conversationId: chain.conversationId } : {}), ...(chain.engine ? { engine: chain.engine } : {}), ...(chain.heldReason ? { heldReason: chain.heldReason } : {}), ...(chain.heldStart ? { heldStart: chain.heldStart } : {}),
    createdAt: chain.createdAt, updatedAt: chain.updatedAt, ...(chain.launchedAt ? { launchedAt: chain.launchedAt } : {}), ...(chain.doneAt ? { doneAt: chain.doneAt } : {}),
    ...(branch ? { branch } : {}), ...(prUrl ? { prUrl } : {}), ...(builtBy ? { builtBy } : {}), ...(autoCheck ? { autoCheck } : {}), ...(intent ? { intent } : {}), ...yesOn(env, { chain: chain.id }), ...(starting ? { starting } : {}),
    members: entries.map(({ record, member }) => {
      const place = chainPlace(chain, members, record.id), told = env.ownership?.told?.(record.id), rail = onRail(record) ? readRailState(env, record.id) : undefined
      const waits = waiting.indexOf(record), asks = waits < 0 ? 0 : askedUpTo(waits + 1) - askedUpTo(waits)
      // What is over says so without asking its mission.
      const usage = onRail(record) && record.state !== 'stopped' && !rail?.finished ? specUsage(record, getHarnessConversationFacts(), told) : undefined
      return {
        id: record.id, title: record.title, state: record.state, ...(record.mode ? { mode: record.mode } : {}), ...(record.conversationId ? { conversationId: record.conversationId } : {}),
        criteria: criteriaProven(env, record, told),
        // Why it is stopped, while it is: a Spec that went on or was discarded keeps its last stop on file, and that is not where it stands.
        ...(record.state === 'stopped' && record.stop ? { stop: record.stop } : {}), finished: memberFinished(member), ...(place?.waitsFor ? { waitsFor: place.waitsFor } : {}), ...(asks ? { asks } : {}),
        // As Rails says it, but for a delivery in course, which is not known here.
        ...(onRail(record) ? railNow(record, rail, usage, told, false) : {}), ...memberAutoCheck(env, record),
      }
    }),
  }
}
/** Who builds the Specs of a chain: the agent the person chose for it, else the mission's that planned it, else the project's. */
export function chainEngineOf(env: BuildEnv, chain: Pick<SpecChain, 'engine' | 'conversationId'>): SpecChain['engine'] {
  return chain.engine ?? env.chainEngine?.(chain.conversationId)
}

/** What every window is told of a chain that changed, or whose cards did. */
export const chainNews = (env: BuildEnv, chain: SpecChain): ChainView | null => hasSteps(env, chain) ? chainView(env, chain) : null

/** The chains of a project, in the order every client lists them (see `chainListOrder`). */
export function chainViews(env: BuildEnv): ChainView[] {
  const here = onBoard(env)
  return listSpecChains(env.projectHome).filter(chain => hasSteps(env, chain, here)).map(chain => chainView(env, chain, here)).sort(chainListOrder)
}

/** The chain a Spec is in, if any. */
export function chainOf(env: BuildEnv, specId: number): SpecChain | undefined { return chainOfSpec(listSpecChains(env.projectHome), specId) }

/** The plan a conversation holds: its newest chain that is not finished, else its newest one. */
export function chainOfConversation(env: BuildEnv, conversationId: string): SpecChain | undefined {
  const own = listSpecChains(env.projectHome).filter(chain => chain.conversationId === conversationId && hasSteps(env, chain)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return own.find(chain => chain.state !== 'done') ?? own[0]
}

function world(env: BuildEnv): { find: (id: number) => ChainMember | undefined; taken: (id: number) => string | undefined } {
  const chains = listSpecChains(env.projectHome), here = onBoard(env)
  return {
    find: id => { const record = recordOf(env, id); return record ? memberOf(env, record, here) : undefined },
    taken: id => chainOfSpec(chains, id)?.id,
  }
}

/** A chain about to be changed: refused while another computer builds it. */
function chainToChange(env: BuildEnv, id: string): SpecChain {
  refuseElsewhere(env.ownership, { chain: id })
  return loadChain(env, id)
}
/** Forgets a chain, and has the person's other computers told. */
function forgetChain(env: BuildEnv, id: string): void {
  deleteSpecChain(env.projectHome, id)
  env.ownership?.publish()
}

export function createChain(env: BuildEnv, input: ChainInput): SpecChain {
  const { find, taken } = world(env)
  const chain = newChain(nextSpecChainId(env.projectHome), input, find, taken, now(env))
  for (const spec of chain.specs) refuseElsewhere(env.ownership, { spec })
  // The one that a plan begins with may be under way already: then so is the plan.
  return saveChain(env, adoptChain(chain, chainRecords(env, chain).map(entry => entry.member), now(env)) ?? chain)
}

export function updateChain(env: BuildEnv, id: string, input: ChainInput): SpecChain {
  const { find, taken } = world(env), before = chainToChange(env, id)
  const chain = changeChain(before, input, find, taken, now(env))
  for (const spec of chain.specs) if (!before.specs.includes(spec)) refuseElsewhere(env.ownership, { spec })
  return saveChain(env, chain)
}

/**
 * The person launches a chain. `rules` are theirs: each one is set on every Spec of the chain
 * that has not been started, so the whole chain runs under the same ones. Nothing is written
 * unless every rule is valid and the chain can be launched.
 */
export function launchChainByPerson(author: ChangeAuthor, env: BuildEnv, id: string, options: { rules?: Record<string, unknown>; engine?: unknown } = {}): { chain: SpecChain; changes: SpecChange[] } {
  const at = now(env)
  let chain = chainToChange(env, id)
  if (options.engine !== undefined) { const { find, taken } = world(env); chain = changeChain(chain, { engine: options.engine }, find, taken, at) }
  const entries = chainRecords(env, chain)
  const launched = launchChain(chain, entries.map(entry => entry.member), at)
  // In a project with several repositories each Spec still to build says which ones it changes: refused now, not halfway.
  const repositories = env.repositories?.()
  const unnamed = repositoriesToName(repositories) ? entries.filter(entry => entry.record.state === 'saved' && !entry.record.repositoryIds?.length).map(entry => entry.record.id) : []
  if (unnamed.length) {
    throw new SpecRecordError('no-repository', `${unnamed.length === 1 ? `Spec #${unnamed[0]} does` : `Specs ${unnamed.map(specId => `#${specId}`).join(', ')} do`} not say which repositories ${unnamed.length === 1 ? 'it is' : 'they are'} built in: ${repositories!.map(repository => repository.name).join(', ')}.`, unnamed.map(String))
  }
  const rules = Object.entries(options.rules ?? {})
  const waiting = entries.filter(entry => entry.record.state === 'saved')
  // Tried on every Spec before any is written: a rule that one of them refuses changes none.
  for (const { record } of waiting) rules.reduce((current, [rule, value]) => setRule(current, rule, value ?? undefined, at), record)
  // Only what moves is written: a rule a Spec already has as asked, or a default it never left, is not a change.
  const moves = (record: SpecRecord): Array<[string, unknown]> => rules.filter(([rule, value]) => {
    const held = (record.rules as Record<string, unknown>)[rule]
    return value === null || value === undefined ? held !== undefined : JSON.stringify(held) !== JSON.stringify(value)
  })
  const changes = waiting.filter(({ record }) => moves(record).length > 0 || record.notStarted)
    .map(({ record }) => changeSpec(author, env, record.id, (current, when) => moves(current).reduce((next, [rule, value]) => setRule(next, rule, value ?? undefined, when), triedAgain(current))))
  return { chain: saveChain(env, launched), changes }
}

/** Why the person may not start this saved Spec by itself, when it is part of a chain that keeps another order; null when it may. */
export function chainStartRefusal(env: BuildEnv, specId: number): string | null {
  const chain = chainOf(env, specId)
  return chain ? personStartRefusal(chain, chainRecords(env, chain).map(entry => entry.member), specId) : null
}

/** The chain of a Spec that was just started runs, when the Spec was its first to be build: its plan is under way. The chain, if it moved. */
export function adoptChainOf(env: BuildEnv, specId: number): SpecChain | undefined {
  const chain = chainOf(env, specId)
  const adopted = chain ? adoptChain(chain, chainRecords(env, chain).map(entry => entry.member), now(env)) : null
  return adopted ? saveChain(env, adopted) : undefined
}

export function holdChainByPerson(env: BuildEnv, id: string): SpecChain {
  return saveChain(env, holdChain(chainToChange(env, id), now(env)))
}

/**
 * The person gives the chain up: every Spec of it not closed is discarded (their work stays on its branch) and the
 * chain lets go of them all, so nothing of it is left on the rails but its row among what is over. The one that is being built stops first (`stop`), as when it is given up by itself.
 */
export function discardChain(author: ChangeAuthor, env: BuildEnv, id: string, stop: (spec: number) => void): { chain: SpecChain; changes: SpecChange[] } {
  const chain = chainToChange(env, id)
  const given = chainRecords(env, chain).filter(({ record: { state } }) => state !== 'closed' && state !== 'discarded')
  // All of them or none: one that another computer has is seen before the first is written.
  for (const { record } of given) refuseElsewhere(env.ownership, { spec: record.id })
  for (const { record } of given) if (record.state === 'building') stop(record.id)
  const changes = given
    .map(entry => changeSpec(author, env, entry.record.id, (current, at) => discardSpec(current, at)))
  if (chain.specs.length) saveChain(env, cancelChain(chain, now(env)))
  else forgetChain(env, id)
  return { chain, changes }
}

/** Forgets the chain. Its Specs stay as they are, each on its own from here on. */
export function dissolveChain(env: BuildEnv, id: string): SpecChain {
  const chain = chainToChange(env, id)
  if (chain.state === 'running') throw new SpecChainError('invalid-state', 'This chain is running: hold it before dissolving it')
  forgetChain(env, id)
  return chain
}
