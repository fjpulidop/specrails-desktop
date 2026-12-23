/**
 * Delivering a Spec: the gate. Specrails goes through the steps in order and stops
 * at the first that fails, so nothing depends on the agent remembering an order:
 *
 *   1. every criterion has its proof;
 *   2. the content as it is passes verification, with nothing new failing;
 *   3. an independent review against the Spec approves it;
 *   4. the delivery itself: a clean commit, the push and a draft pull request whose
 *      description Specrails writes from the Spec.
 *
 * "Done" is this gate letting the work through, never the agent saying so.
 */
import { SpecRecordError, foreignPullRequest, markDelivered, nextReview, notAcceptedText, openFindings, pendingAmendments, stopBuilding, undoDelivery, unprovenCriteria, type ReviewFinding, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { deliveryTitle, renderDeliverySummary, type DeliveryFacts } from '../../specs/domain/spec-delivery'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { changeSpec, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { VerificationResult } from '../domain/verification'
import { proofsNotAccepted, verify, type BuildEnv, type RunOptions } from './build-service'
import { HarnessFailure } from './harness-failure'
import { baseMovedSinceReview, reviewSpec, type ReviewDeps } from './review-service'
import { checkoutsInUse, type SpecWorkspace } from './spec-workspace'
import type { ChangeAuthor } from '../../specs/domain/spec-history'

type Checkout = SpecWorkspace['repositories'][number]
export interface DeliverDeps {
  review: ReviewDeps
  /** Commits what the checkout holds, leaving out what Specrails itself put there. */
  commit: (checkout: Checkout, message: string) => Promise<{ committed: boolean; clean: boolean; error?: string; dirty: string[]; skippedLinks?: string[] }>
  head: (checkout: Checkout) => Promise<string | null>
  /** Whether the checkout's repository has anywhere to push to. One that has none delivers on its branch, committed, and says so. */
  hasRemote?: (checkout: Checkout) => Promise<boolean>
  /** First delivery of a checkout: push and open a draft pull request. */
  publish: (checkout: Checkout, title: string, body: string) => Promise<{ state: 'pr-created' | 'pushed' | 'local-only'; prUrl?: string; reason?: string }>
  /** Later deliveries: push the new commits to the same pull request. */
  push: (checkout: Checkout) => Promise<{ state: 'pushed' | 'local-only'; reason?: string }>
  /** Where a pull request stands on the host. Without it, or when it cannot be read, one that is known is taken as open. `foreign`: it is not of that repository. */
  pullRequest?: (checkout: Checkout, prUrl: string) => Promise<'merged' | 'closed' | 'open' | 'foreign' | 'unknown'>
  /** Best effort: bring the description of an open pull request up to date. */
  describe?: (checkout: Checkout, prUrl: string, body: string) => Promise<void>
  /** A Spec that shares its pull request with others (a chain): how that one is named, written and found. */
  shared?: (record: SpecRecord) => SharedDelivery | undefined
  /** What this delivery says of its Spec, for whoever writes a shared pull request again later. */
  keepSummary?: (summary: string) => void
}
/** One pull request for several Specs: each delivery adds its part to it. */
export interface SharedDelivery {
  /** The title of the shared pull request. */
  title: string
  /** Its whole text, given the part of the Spec being delivered. */
  body: (own: string) => string
  /** The pull requests the others already opened, by repository. */
  pullRequests: Array<{ repositoryId: string; prUrl: string }>
}

type DeliverStep = 'amendments' | 'proofs' | 'verification' | 'review' | 'confirmation' | 'delivery'
type DeliverOutcome =
  | { delivered: true; change: SpecChange; pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }>; summary: string; withOpenFindings: boolean; unreviewedChanges: boolean }
  | { delivered: false; step: DeliverStep; reason: string; refs?: string[]; verification?: VerificationResult; findings?: ReviewFinding[]; /** The reviews ran out and the person is present: it is theirs to decide. */ forPerson?: true }

const refused = (step: DeliverStep, reason: string, extra: Partial<Extract<DeliverOutcome, { delivered: false }>> = {}): DeliverOutcome => ({ delivered: false, step, reason, ...extra })

function factsOf(record: SpecRecord, verification: VerificationResult, flags: { withOpenFindings: boolean; unreviewedChanges: boolean }): DeliveryFacts {
  const line = (check: VerificationResult['checks'][number]): string => `\`${[check.command, ...check.args].join(' ').slice(0, 160)}\`${check.detail ? `: ${check.detail}` : ''}`
  return { preexisting: verification.checks.filter(check => check.class === 'preexisting').map(line), flaky: verification.checks.filter(check => check.class === 'flaky').map(line),
    installed: (verification.environment?.installs ?? []).filter(install => install.ok).map(install => `\`${[install.command, ...install.args].join(' ')}\``), ...flags,
    changedRules: record.ruleChanges.map(change => `${change.rule}: ${typeof change.value === 'string' ? change.value : JSON.stringify(change.value)}`) }
}

/**
 * Asks for the delivery. `byPerson` says the person asked for it themselves: with them
 * present, the agent's own request stops once everything passes and waits for their
 * word before anything is published; `personSaidYes` is the agent passing on that they gave it
 * when asked. `acceptOpenFindings` is the person's word that
 * the work goes out with findings that still block, when the reviews ran out. `acceptFindings` is that word of whoever
 * is not in front of this computer: only for the findings they were shown, however the Spec is built. One that is not
 * among them blocks, also when a review of now has just found it.
 */
export async function deliver(author: ChangeAuthor, env: BuildEnv, id: number, deps: DeliverDeps, options: RunOptions & { acceptOpenFindings?: boolean; acceptFindings?: readonly string[]; byPerson?: boolean; /** The agent passes on that the person, asked, said yes. */ personSaidYes?: boolean } = {}): Promise<DeliverOutcome> {
  refuseElsewhere(env.ownership, { spec: id })
  let { record } = loadSpec(env, id)
  if (record.state !== 'building' && record.state !== 'delivered' && record.state !== 'stopped') throw new SpecRecordError(record.state === 'intent' ? 'not-saved' : 'invalid-state', record.state === 'intent' ? 'This is still an Intent: it has to be saved as a Spec and built first.' : `The Spec is ${record.state}.`)
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace) throw new SpecRecordError('not-building', 'This Spec is not being built yet: it has no checkout.')
  const mode = record.mode ?? 'live'

  const pending = pendingAmendments(record).map(item => item.id)
  if (pending.length) return refused('amendments', `${pending.join(', ')} ${pending.length === 1 ? 'is' : 'are'} waiting for the person's answer.`, { refs: pending })

  const unproven = unprovenCriteria(record)
  if (unproven.length) return refused('proofs', `${unproven.join(', ')} ${unproven.length === 1 ? 'has' : 'have'} no proof yet. Say how each is shown to be met.`, { refs: unproven })
  const elsewhere = proofsNotAccepted(env, record)
  if (elsewhere.length) return refused('proofs', notAcceptedText(elsewhere), { refs: elsewhere })

  options.onProgress?.('Verifying the content as it is.')
  const verified = await verify(env, id, undefined, options)
  const verification = verified.result
  if (!verification.deliverable) return refused('verification', verification.status === 'failed' ? 'The verification does not pass: something fails because of the change.' : verification.status === 'environment' ? 'The verification could not run: something is missing on this machine.' : verification.reason ?? 'The verification did not complete.', { verification })
  record = loadSpec(env, id).record

  // The review, on exactly the content that was just verified.
  let withOpenFindings = false, unreviewedChanges = false
  const last = record.reviews[record.reviews.length - 1]
  const blocking = (): ReviewFinding[] => openFindings(loadSpec(env, id).record, true)
  /** The person lets out what blocks now. */
  const isLetOut = (): boolean => options.acceptFindings ? blocking().every(({ id: finding }) => options.acceptFindings!.includes(finding)) : options.acceptOpenFindings === true
  const isPersons = mode === 'live' || options.acceptFindings !== undefined
  // A review made before the branch took its base in read other work: this content was not reviewed.
  const moved = baseMovedSinceReview(env, id, record.reviews.length)
  if (last && last.candidateHash === verification.candidateHash && !moved) {
    if (blocking().length && !isLetOut()) return refused('review', 'The review of this same content left findings that block. Nothing changed since.', { findings: blocking() })
    withOpenFindings = blocking().length > 0
  } else if (nextReview(record) === 'exhausted' && !moved) {
    // One full review and two checks were made. What is still open is not argued further.
    if (blocking().length) {
      if (isPersons && !isLetOut()) return refused('review', 'The reviews are used up and findings that block are still open. It is the person\'s to decide whether this goes out as it is.', { findings: blocking(), forPerson: true })
      withOpenFindings = true
    } else unreviewedChanges = true
  } else {
    options.onProgress?.('An independent reviewer is reading the work against the Spec.')
    const reviewed = await reviewSpec(env, id, deps.review, options.signal ? { signal: options.signal } : {})
    if (!reviewed.round.approved) {
      const left = nextReview(reviewed.change.record)
      if (left !== 'exhausted' || (isPersons && !isLetOut())) return refused('review', left === 'exhausted' ? 'The reviews are used up and findings that block are still open. It is the person\'s to decide whether this goes out as it is.' : 'The reviewer left findings that block.', { findings: blocking(), ...(left === 'exhausted' ? { forPerson: true as const } : {}) })
      withOpenFindings = true
    }
  }
  record = loadSpec(env, id).record

  // With the person present, opening a pull request is theirs to say.
  if (mode === 'live' && !options.byPerson && !options.personSaidYes && !options.acceptOpenFindings) return refused('confirmation', 'Everything passes and nothing is published yet. The person is here: delivering waits for their word.', { forPerson: true })

  // From here on the work leaves this computer: only while the Spec is still its own.
  await env.ownership?.confirm({ spec: id })
  // The delivery itself. Specrails commits and pushes; the agent never does.
  options.onProgress?.('Committing and publishing.')
  const title = deliveryTitle(record)
  const summary = renderDeliverySummary(record, factsOf(record, verification, { withOpenFindings, unreviewedChanges }))
  // In a chain the pull request is the chain's: it keeps its name, and this Spec adds its part. The commit is always the Spec's own.
  const shared = deps.shared?.(record)
  const body = shared ? shared.body(summary) : summary
  const pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }> = []
  const commits: string[] = []
  for (const checkout of workspace.repositories) {
    options.signal?.throwIfAborted()
    const committed = await deps.commit(checkout, `${title}\n\nSpec ${record.id}`)
    if (committed.error || !committed.clean) throw new HarnessFailure(`The work in ${checkout.name} could not be committed: ${committed.error ?? `these paths stayed out: ${committed.dirty.slice(0, 5).join(', ')}`}`)
    const head = await deps.head(checkout)
    if (head) commits.push(head)
    // A repository with no remote has nowhere to publish: its delivery is the commit on its branch.
    if (deps.hasRemote && !(await deps.hasRemote(checkout))) { pullRequests.push({ repositoryId: checkout.id, branch: checkout.branch, local: true }); continue }
    const theirs = shared?.pullRequests.find(item => item.repositoryId === checkout.id)
    const known = record.delivery?.pullRequests?.find(item => item.repositoryId === checkout.id && item.branch === checkout.branch && item.prUrl) ?? (theirs ? { repositoryId: checkout.id, branch: checkout.branch, prUrl: theirs.prUrl } : undefined)
    // One that is already merged takes nothing more: what is pushed to its branch would never get in, and the Spec would look merged. It goes to a new one. So it does when the one the record names is not of this repository: nothing is written there.
    const standing = known?.prUrl ? await deps.pullRequest?.(checkout, known.prUrl).catch(() => 'unknown' as const) : undefined
    // Asked again for each push: the commit's hooks, or the repository before this one, may have taken long enough for another computer to take the Spec.
    await env.ownership?.confirm({ spec: id })
    options.signal?.throwIfAborted()
    if (known?.prUrl && standing !== 'merged' && standing !== 'closed' && standing !== 'foreign') {
      const pushed = await deps.push(checkout)
      if (pushed.state !== 'pushed') throw new HarnessFailure(`The new commits of ${checkout.name} could not be pushed: ${pushed.reason ?? 'unknown reason'}`)
      await deps.describe?.(checkout, known.prUrl, body).catch(() => undefined)
      pullRequests.push(known)
    } else {
      const published = await deps.publish(checkout, shared?.title ?? title, body)
      if (published.state === 'local-only') throw new HarnessFailure(`The branch of ${checkout.name} could not be pushed: ${published.reason ?? 'unknown reason'}`)
      pullRequests.push({ repositoryId: checkout.id, branch: checkout.branch, ...(published.prUrl ? { prUrl: published.prUrl } : {}) })
    }
  }
  const primary = pullRequests[0]!
  const delivery = { branch: primary.branch, ...(primary.prUrl ? { prUrl: primary.prUrl } : {}), candidateHash: verification.candidateHash, pullRequests, withOpenFindings, unreviewedChanges }
  const change = changeSpec(author, env, id, (current, at) => commits.length ? commits.reduce((next, commit) => markDelivered(next, { ...delivery, commit }, at), current) : markDelivered(current, delivery, at))
  deps.keepSummary?.(summary)
  env.ownership?.publish()
  return { delivered: true, change, pullRequests, summary, withOpenFindings, unreviewedChanges }
}

/** A rail ends without a delivery, saying which rule stopped it and why. The work stays in its checkout. */
export function stop(author: ChangeAuthor, env: BuildEnv, id: number, input: { rule: SpecStop['rule']; reason: string }): SpecChange {
  return changeSpec(author, env, id, (record, at) => stopBuilding(record, input, at))
}

/** The pull requests a delivery opened, to be closed. `isOurs`: whether one is of a repository of the project; no other is touched. */
export interface OpenedPullRequests { isOurs(prUrl: string): Promise<boolean>; close(prUrl: string): Promise<void> }
/**
 * The person takes a delivery back: its pull requests are closed, and the Spec waits, stopped.
 * `chain` is what the Spec's chain says, when it is in one: a delivery others were built on
 * stays, and a pull request that still holds another Spec's delivery is not closed.
 */
export async function takeBackDelivery(author: ChangeAuthor, env: BuildEnv, id: number, reason: string, { isOurs, close }: OpenedPullRequests, chain: { allowed: boolean; keepPullRequests: ReadonlySet<string> } = { allowed: true, keepPullRequests: new Set() }): Promise<SpecChange> {
  const { record } = loadSpec(env, id)
  if (record.state !== 'delivered' || !record.delivery) throw new SpecRecordError('invalid-state', 'This Spec has no delivery to take back.')
  if (!chain.allowed) throw new SpecRecordError('invalid-state', 'Later Specs of its chain were built on top of this delivery: only the last one delivered can be taken back.')
  await env.ownership?.confirm({ spec: id })
  const urls = (record.delivery.pullRequests ?? [{ prUrl: record.delivery.prUrl }]).flatMap(({ prUrl }) => prUrl && !chain.keepPullRequests.has(prUrl) ? [prUrl] : [])
  // All of them before closing any: nothing is left half done.
  for (const prUrl of urls) if (!await isOurs(prUrl)) throw foreignPullRequest(prUrl)
  for (const [index, prUrl] of urls.entries()) {
    if (index) await env.ownership?.confirm({ spec: id })
    await close(prUrl).catch(error => { throw new HarnessFailure(`The pull request ${prUrl} could not be closed: ${error instanceof Error ? error.message : String(error)}`, error) })
  }
  return changeSpec(author, env, id, (current, at) => undoDelivery(current, reason, at))
}
