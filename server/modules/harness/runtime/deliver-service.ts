/**
 * Delivering a Spec: the gate. Specrails goes through the steps in order and stops
 * at the first that fails, so nothing depends on the agent remembering an order:
 *
 *   1. every criterion has its proof;
 *   2. the content as it is passes verification, with nothing new failing;
 *   3. an independent review against the Spec approves it. When nobody is there to say so,
 *      it also stops once at the remarks that take a minute, for its builder to put them right;
 *   4. with the person present, their word;
 *   5. the delivery itself: a clean commit, the push and a draft pull request whose
 *      description Specrails writes from the Spec.
 *
 * Whoever asks for it can bring the proofs that are still to be registered: they run
 * once, in the verification itself, and the review is read beside it when nothing says
 * that it would not count. What each step asks for is the same as one by one.
 *
 * "Done" is this gate letting the work through, never the agent saying so.
 */
import { SpecRecordError, activeCriteria, foreignPullRequest, markDelivered, nextReview, notAcceptedText, openFindings, pendingAmendments, stopBuilding, toFillIn, undoDelivery, unprovenCriteria, type ReviewFinding, type SpecDecision, type SpecRecord, type SpecStop } from '../../specs/domain/spec-record'
import { deliveryTitle, renderDeliverySummary, type DeliveryFacts } from '../../specs/domain/spec-delivery'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { changeSpec, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { NotDelivered } from '../domain/delivery-answer'
import { standingOf, type VerificationResult } from '../domain/verification'
import { coreWorkspace, keepGiven, proofsNotAccepted, prove, verifiedCommands, verify, withProofs, type BuildEnv, type ProofInput, type ProofRefusal, type RunOptions } from './build-service'
import { GIT, passingDeliveryFailure } from '../../../delivery-failure'
import { HarnessFailure } from './harness-failure'
import { asItWasAt, isSameContent, leaveApart, seeContent, type BuilderActs, type ContentSeen } from './left-apart'
import { readRailState } from './rail-supervisor'
import { whyNotOpened } from '../../delivery/runtime/pr-publisher'
import { keepNotOpened, type NotOpened } from './unopened-pull-requests'
import { baseMovedSinceReview, criteriaSinceReview, hasReadLast, isUntold, leftByReadAhead, readAheadTold, reviewBeside, reviewSpec, type ReviewDeps } from './review-service'
import { checkoutsInUse, readStoredVerification, storeVerification, type SpecWorkspace } from './spec-workspace'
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
  publish: (checkout: Checkout, title: string, body: string) => Promise<{ state: 'pr-created' | 'pushed' | 'local-only'; prUrl?: string; reason?: string; /** The remote is there: it is the repository that does not let it through. */ isRefused?: true }>
  /** Later deliveries: push the new commits to the same pull request. */
  push: (checkout: Checkout) => Promise<{ state: 'pushed' | 'local-only'; reason?: string; isRefused?: true }>
  /** Where a pull request stands on the host. Without it, or when it cannot be read, one that is known is taken as open. `foreign`: it is not of that repository. */
  pullRequest?: (checkout: Checkout, prUrl: string) => Promise<'merged' | 'closed' | 'open' | 'foreign' | 'unknown'>
  /** Best effort: bring the description of an open pull request up to date. */
  describe?: (checkout: Checkout, prUrl: string, body: string) => Promise<void>
  /** A Spec that shares its pull request with others (a chain): how that one is named, written and found. */
  shared?: (record: SpecRecord) => SharedDelivery | undefined
  /** What this delivery says of its Spec, for whoever writes a shared pull request again later. */
  keepSummary?: (summary: string) => void
  /**
   * Whether those words are a yes that the person wrote in the mission that builds the Spec, after they were asked at that moment. `no`: why they are not.
   * `told`: when its agent had last told them something, before they wrote it. Without it, the agent is believed when it says that they said yes.
   */
  theirYes?: (words: string, askedAt: string) => { no?: string; told?: string }
  /** Whether the person wrote anything in that mission since then. */
  wroteSince?: (at: string) => boolean
  /** What is known of what its agent did: without it, whatever is written in the checkouts is the work. */
  agent?: BuilderActs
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
export type DeliverOutcome = { /** Written in the checkouts by nobody who builds it, and left out of the work (see left-apart). */ apart?: string[]; /** What stays empty until the person fills it in. */ toFillIn?: SpecDecision[] } & (
  | { delivered: true; change: SpecChange; pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }>; /** Pushed, and why no pull request was opened. */ notOpened?: Array<NotOpened & { branch: string }>; summary: string; withOpenFindings: boolean; unreviewedChanges: boolean; /** What the review left open that does not block. */ remarks: ReviewFinding[] }
  | { delivered: false; step: DeliverStep; reason: string; why?: NotDelivered; refs?: string[]; /** The proofs it was given that were not registered. */ refusals?: ProofRefusal[]; verification?: VerificationResult; findings?: ReviewFinding[]; /** What the reviewer said when something it had already asked for is still open: the finding stays as it was written. */ stillOpen?: string; /** What the review left open that does not block. */ remarks?: ReviewFinding[]; /** The person is present and it is theirs to decide. */ forPerson?: true })

const LEFT_QUICK = 'The reviewer approves the work, and left what takes a minute to put right.'
const CHANGED_MEANWHILE = 'The work changed while it was being checked, so what would go out is not what was checked: nothing may write in the checkout meanwhile.'
const refused = (step: DeliverStep, reason: string, extra: Partial<Extract<DeliverOutcome, { delivered: false }>> = {}): DeliverOutcome => ({ delivered: false, step, reason, ...extra })

/** Git or gh did not do its part. With what passes, the same delivery is asked for again later. */
const notByGit = (what: string, said = 'unknown reason', why = passingDeliveryFailure(said)): HarnessFailure => new HarnessFailure(`${what}: ${said}`, undefined, why ? { of: GIT, why, said } : undefined)
/** Its own hook, or its server, does not take what was built: that is for its agent to put right. */
const notTaken = (name: string, said = 'unknown reason'): DeliverOutcome => refused('delivery', `The work in ${name} is committed, and its repository does not let it be pushed: ${said}`)

const names = (ids: readonly string[], one: string, many: string): string => `${ids.join(', ')} ${ids.length === 1 ? one : many}`
const remarksOf = (record: SpecRecord): ReviewFinding[] => openFindings(record).filter(finding => !finding.blocking)

function factsOf(record: SpecRecord, verification: VerificationResult, flags: { withOpenFindings: boolean; unreviewedChanges: boolean }): DeliveryFacts {
  const line = (check: VerificationResult['checks'][number]): string => `\`${[check.command, ...check.args].join(' ').slice(0, 160)}\`${check.detail ? `: ${check.detail}` : ''}`
  return { preexisting: verification.checks.filter(check => check.class === 'preexisting').map(line), flaky: verification.checks.filter(check => check.class === 'flaky').map(line),
    installed: (verification.environment?.installs ?? []).filter(install => install.ok).map(install => `\`${[install.command, ...install.args].join(' ')}\``), ...flags,
    changedRules: record.ruleChanges.map(change => `${change.rule}: ${typeof change.value === 'string' ? change.value : JSON.stringify(change.value)}`) }
}

export interface DeliverOptions extends RunOptions {
  /** How criteria are shown to be met, for the ones still to be registered or to be shown another way: they run once, with everything else. */
  proofs?: readonly ProofInput[]
  acceptOpenFindings?: boolean
  acceptFindings?: readonly string[]
  byPerson?: boolean
  /** The agent passes on that the person, asked, said yes. */
  personSaidYes?: boolean
  /** What they wrote, copied. */
  words?: string
  /** A review that is being read already: it is waited for, and no other one starts beside it. */
  reading?: Promise<unknown>
}
/**
 * Asks for the delivery. `byPerson` says the person asked for it themselves: with them
 * present, the agent's own request stops once everything passes and waits for their
 * word before anything is published; `personSaidYes` is the agent passing on that they gave it
 * when asked, which counts with the words they wrote then, for the content they had in front: the one they were asked about,
 * or what became of it since and was told to them before they wrote.
 * `acceptOpenFindings` is the person's word that
 * the work goes out with findings that still block, when the reviews ran out. `acceptFindings` is that word of whoever
 * is not in front of this computer: only for the findings they were shown, however the Spec is built. One that is not
 * among them blocks, also when a review of now has just found it.
 */
export async function deliver(author: ChangeAuthor, env: BuildEnv, id: number, deps: DeliverDeps, options: DeliverOptions = {}): Promise<DeliverOutcome> {
  const apart = new Set<string>(), outcome = await goThrough(author, env, id, deps, options, apart)
  return apart.size ? { ...outcome, apart: [...apart].sort() } : outcome
}
async function goThrough(author: ChangeAuthor, env: BuildEnv, id: number, deps: DeliverDeps, options: DeliverOptions, apart: Set<string>): Promise<DeliverOutcome> {
  refuseElsewhere(env.ownership, { spec: id })
  let { record } = loadSpec(env, id)
  if (record.state !== 'building' && record.state !== 'delivered' && record.state !== 'stopped') throw new SpecRecordError(record.state === 'intent' ? 'not-saved' : 'invalid-state', record.state === 'intent' ? 'This is still an Intent: it has to be saved as a Spec and built first.' : `The Spec is ${record.state}.`)
  const checkouts = checkoutsInUse(env.projectHome, id)
  if (!checkouts) throw new SpecRecordError('not-building', 'This Spec is not being built yet: it has no checkout.')
  let workspace = checkouts
  const mode = record.mode ?? 'live', { asked } = readStoredVerification(env.projectHome, id), resolving = readRailState(env, id)?.resolving
  // They pressed for its pull request to be put right, and that press is their yes: to one delivery, and while they say nothing else.
  const isPressed = !!resolving && !!record.delivery && resolving.at > record.delivery.deliveredAt && !deps.wroteSince?.(resolving.at)
  const yes = !options.personSaidYes || isPressed || !asked || !deps.theirYes ? undefined
    : options.words ? deps.theirYes(options.words, asked.at) : { no: 'Their yes comes with what they wrote: copy it in words, exactly as they wrote it.' }
  if (yes?.no) return refused('confirmation', yes.no, { forPerson: true, why: 'not-a-yes' })

  const leaveOut = (seen?: ContentSeen): void => {
    if (!deps.agent) return
    for (const file of leaveApart(env.projectHome, id, deps.agent, seen)) apart.add(file)
    workspace = checkoutsInUse(env.projectHome, id) ?? workspace
  }
  // Trying what they were asked about writes in the checkout too.
  leaveOut(asked?.trees && { at: asked.at, trees: asked.trees })
  /** What they had in front when they said yes, when its agent went on with it since they were asked and had told them by then. */
  const inFront = yes?.told && asked?.trees ? asItWasAt(workspace, { at: asked.at, trees: asked.trees }, yes.told) : undefined

  const proofs = keepGiven(env, id, record, options.proofs ?? []), pending = pendingAmendments(record).map(item => item.id)
  if (pending.length) return refused('amendments', `${names(pending, 'is', 'are')} waiting for the person's answer.`, { why: 'amendments', refs: pending })

  const { candidate, own, refused: unfit } = withProofs(record, proofs)
  if (unfit.length || unprovenCriteria(candidate).length) {
    // Only what is missing is asked for: the proofs that came run now, and the ones that pass stay.
    const proven = proofs.length ? await prove(env, id, proofs, options) : undefined
    const refusals = proven?.refused ?? [], refs = [...new Set([...unprovenCriteria(proven?.change?.record ?? record), ...refusals.map(item => item.criterionId)])]
    return refused('proofs', `${names(refs, 'has', 'have')} no proof yet. Say how each is shown to be met.`, { why: 'no-proof', refs, ...(refusals.length ? { refusals } : {}) })
  }
  const elsewhere = proofsNotAccepted(env, candidate).filter(criterion => !own.includes(criterion))
  if (elsewhere.length) return refused('proofs', notAcceptedText(elsewhere), { why: 'not-accepted', refs: elsewhere })

  /** What the Spec asks for now and did not when this began: nothing shows it, and nobody reviewed it. */
  const askedSince = (): DeliverOutcome | undefined => {
    const before = new Map(activeCriteria(candidate).map(criterion => [criterion.id, criterion.text])), refs = activeCriteria(loadSpec(env, id).record).filter(criterion => before.get(criterion.id) !== criterion.text).map(criterion => criterion.id)
    return refs.length ? refused('proofs', `${names(refs, 'was', 'were')} added or changed while this was being checked: build what ${refs.length === 1 ? 'it asks' : 'they ask'} for now, and show it.`, { why: 'asked-since', refs }) : undefined
  }

  const blocking = (): ReviewFinding[] => openFindings(loadSpec(env, id).record, true)
  /** Something blocks. What the review left beside it goes too: whoever puts the first right has the second at hand. */
  const blocked = (reason: string, forPerson = false): DeliverOutcome => {
    const { record: now } = loadSpec(env, id), findings = blocking(), read = now.reviews.at(-1)
    return refused('review', reason, { why: forPerson ? 'no-reviews-left' : 'findings', findings, ...(read && findings.some(finding => finding.openedIn < read.round) ? { stillOpen: read.summary } : {}), remarks: remarksOf(now), ...(forPerson ? { forPerson: true as const } : {}) })
  }
  /** What somebody who read the work while it was being tried left to put right. It is said once, and before anybody looks at the work again. */
  const readAhead = (): ReviewFinding[] => options.byPerson ? [] : leftByReadAhead(env, id, loadSpec(env, id).record)
  const toldAhead = (): DeliverOutcome | undefined => {
    const left = readAhead()
    if (!left.length) return undefined
    readAheadTold(env, id, loadSpec(env, id).record)
    return blocking().length ? blocked('The reviewer, who read the work while it was being tried, left findings that block.') : refused('review', LEFT_QUICK, { why: 'remarks', remarks: left })
  }
  // They have ended: what is here is about to change, so nothing runs on it.
  const ahead = options.reading ? undefined : toldAhead()
  if (ahead) return ahead
  // The review reads the content while the machine runs everything on it, unless something says that it would not count.
  const beside = options.reading ? undefined : ((): ReturnType<typeof reviewBeside> => { try { return reviewBeside(env, id, deps.review, candidate, verifiedCommands(env, candidate, own), options.signal) } catch { return undefined /* the review that follows the verification says why */ } })()
  options.onProgress?.(beside ? 'Verifying the content as it is, while an independent reviewer reads it.' : 'Verifying the content as it is.')
  const content = (): Promise<string> => env.verification.identify(coreWorkspace(env, id, workspace), options)
  let verification: VerificationResult, checked: ContentSeen | undefined, withOpenFindings = false, unreviewedChanges = false, isReviewed = true
  /** The name of what is in the checkouts now while it is still what was checked, without what is nobody's work. */
  const asChecked = async (): Promise<string | undefined> => {
    const now = await content()
    if (now === verification.candidateHash || !checked) return now === verification.candidateHash ? now : undefined
    leaveOut(checked)
    return isSameContent(checked.trees, seeContent(workspace)?.trees) ? content() : undefined
  }
  try {
    const run = await verify(env, id, undefined, { ...options, proofs })
    verification = run.result
    record = loadSpec(env, id).record
    if (!verification.deliverable) {
      const refs = unprovenCriteria(record), left = readAhead(), blocks = left.filter(finding => finding.blocking)
      if (left.length) readAheadTold(env, id, record)
      return refused('verification', verification.status === 'failed' ? 'The verification does not pass: something fails because of the change.' : verification.status === 'environment' ? 'The verification could not run: something is missing on this machine.' : verification.reason ?? 'The verification did not complete.', { why: verification.status === 'failed' ? 'checks-fail' : verification.status === 'environment' ? 'cannot-run' : 'not-finished', verification, ...(refs.length ? { refs } : {}), ...(blocks.length ? { findings: blocks } : {}), ...(left.length > blocks.length ? { remarks: left.filter(finding => !finding.blocking) } : {}) })
    }
    const more = askedSince()
    if (more) return more
    // A run that lets the work through may still show nothing of a criterion.
    const active = activeCriteria(record).map(criterion => criterion.id), refusals = run.refused.filter(item => active.includes(item.criterionId)), unshown = [...new Set([...unprovenCriteria(record), ...refusals.map(item => item.criterionId)])]
    if (unshown.length) return refused('proofs', `${names(unshown, 'is', 'are')} not shown to be met by what ran.`, { why: 'not-shown', refs: unshown, refusals })
    if (options.reading) {
      options.onProgress?.('An independent reviewer is reading the work against the Spec.')
      // One that could not be read is made again, by the review that comes next.
      await options.reading.catch(() => undefined)
      record = loadSpec(env, id).record
    }
    const seen = seeContent(workspace)
    if (await content() === verification.candidateHash) checked = seen

    // The review, on exactly the content that was just verified.
    const last = record.reviews[record.reviews.length - 1]
    const USED_UP = 'The reviews are used up and findings that block are still open. It is the person\'s to decide whether this goes out as it is.'
    /** The person lets out what blocks now. */
    const isLetOut = (): boolean => options.acceptFindings ? blocking().every(({ id: finding }) => options.acceptFindings!.includes(finding)) : options.acceptOpenFindings === true
    const isPersons = mode === 'live' || options.acceptFindings !== undefined
    const read = toldAhead()
    if (read) return read
    // What else that reading left was about what changed since: the check that comes says what of it is still so, to whoever has not heard of it.
    const isNews = isUntold(env, id, record)
    // A review made before the branch took its base in read other work: this content was not reviewed.
    const moved = baseMovedSinceReview(env, id, record.reviews.length)
    if (last && (last.candidateHash === verification.candidateHash || (checked && hasReadLast(env, id, record, checked.trees))) && !moved && !criteriaSinceReview(env, id, record).length) {
      if (blocking().length && !isLetOut()) return blocked('The review of this same content left findings that block. Nothing changed since.')
      withOpenFindings = blocking().length > 0
    } else if (nextReview(record) === 'exhausted' && !moved) {
      // One full review and two checks were made. What is still open is not argued further.
      if (blocking().length) {
        if (isPersons && !isLetOut()) return blocked(USED_UP, true)
        withOpenFindings = true
      } else unreviewedChanges = true
      isReviewed = false
    } else {
      options.onProgress?.('An independent reviewer is reading the work against the Spec.')
      const read = await beside?.settle(verification, () => leaveOut(checked))
      if (!read && !await asChecked()) return refused('verification', CHANGED_MEANWHILE, { why: 'changed-meanwhile' })
      const reviewed = read ?? await reviewSpec(env, id, deps.review, options.signal ? { signal: options.signal } : {})
      if (!reviewed.round.approved) {
        const left = nextReview(reviewed.change.record)
        if (left !== 'exhausted' || (isPersons && !isLetOut())) return left === 'exhausted' ? blocked(USED_UP, true) : blocked('The reviewer left findings that block.')
        withOpenFindings = true
      } else if (mode === 'alone' && !options.byPerson && (reviewed.round.kind === 'full' || isNews)) {
        // With the person there it stops before publishing anyway. Alone it stops here, once: the same content asked for again goes out.
        const quick = remarksOf(reviewed.change.record).filter(finding => finding.quick)
        if (quick.length) return refused('review', LEFT_QUICK, { why: 'remarks', remarks: quick })
      }
    }
  } finally { beside?.drop() }
  const more = askedSince()
  if (more) return more
  record = loadSpec(env, id).record

  // With the person present, opening a pull request is theirs to say, and their yes is about the content they had in front, with what they had been told of it.
  const isSame = !!asked && (asked.candidateHash === verification.candidateHash || isSameContent(asked.trees, checked?.trees)), isAsSeen = isSame || isSameContent(inFront?.trees, checked?.trees)
  const told = [...remarksOf(record), ...toFillIn(record)].map(({ id: one }) => one), leftUntold = !isSame && told.some(one => !asked?.told?.includes(one))
  const isTheirs = mode !== 'live' || options.byPerson || isPressed || (options.personSaidYes && isAsSeen && !leftUntold) || options.acceptOpenFindings
  // From here on the work leaves this computer: only while the Spec is still its own.
  if (isTheirs) await env.ownership?.confirm({ spec: id })
  const candidateHash = await asChecked()
  if (!candidateHash) return refused('verification', CHANGED_MEANWHILE, { why: 'changed-meanwhile' })
  // One same content takes another name when something is left apart from it.
  const read = isReviewed ? record.reviews.at(-1) : undefined, round = read && read.candidateHash !== candidateHash ? { read: read.round } : undefined
  if (round || candidateHash !== verification.candidateHash) storeVerification(env.projectHome, id, { standing: { ...standingOf(verification), candidateHash, ...round } })
  if (!isTheirs) {
    storeVerification(env.projectHome, id, { asked: isSame ? { ...asked, told } : { candidateHash, at: new Date().toISOString(), ...(checked ? { trees: checked.trees } : {}), told } })
    return refused('confirmation', options.personSaidYes && asked ? isAsSeen ? 'Everything passes, and the review of what changed left something that they have not been told: tell them, and ask again. Nothing is published yet.'
      : 'Everything passes, but the work is not the one they were asked about: tell them what changed since, and ask again. Nothing is published yet.' : 'Everything passes and nothing is published yet. The person is here: delivering waits for their word.', { forPerson: true, remarks: remarksOf(record), toFillIn: toFillIn(record) })
  }

  // The delivery itself. Specrails commits and pushes; the agent never does.
  options.onProgress?.('Committing and publishing.')
  const title = deliveryTitle(record)
  const summary = renderDeliverySummary(record, factsOf(record, verification, { withOpenFindings, unreviewedChanges }))
  // In a chain the pull request is the chain's: it keeps its name, and this Spec adds its part. The commit is always the Spec's own.
  const shared = deps.shared?.(record)
  const body = shared ? shared.body(summary) : summary
  const pullRequests: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }> = []
  const commits: string[] = [], notOpened: Array<NotOpened & { branch: string }> = []
  for (const checkout of workspace.repositories) {
    options.signal?.throwIfAborted()
    const committed = await deps.commit(checkout, `${title}\n\nSpec ${record.id}`)
    if (committed.error || !committed.clean) {
      const said = committed.error ?? `these paths stayed out: ${committed.dirty.slice(0, 5).join(', ')}`
      // Of all that passes, a commit only needs somebody to sign it.
      throw notByGit(`The work in ${checkout.name} could not be committed`, said, passingDeliveryFailure(said) === 'signin' ? 'signin' : null)
    }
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
      if (pushed.isRefused) return notTaken(checkout.name, pushed.reason)
      if (pushed.state !== 'pushed') throw notByGit(`The new commits of ${checkout.name} could not be pushed`, pushed.reason)
      await deps.describe?.(checkout, known.prUrl, body).catch(() => undefined)
      pullRequests.push(known)
    } else {
      const published = await deps.publish(checkout, shared?.title ?? title, body)
      if (published.isRefused) return notTaken(checkout.name, published.reason)
      if (published.state === 'local-only') throw notByGit(`The branch of ${checkout.name} could not be pushed`, published.reason)
      // Its branch is there and the pull request could not be asked for, for something that passes by itself: a delivery without it is half a delivery. A session is the person's to open, and they ask for the pull request then.
      const passing = published.prUrl || !published.reason ? null : passingDeliveryFailure(published.reason)
      if (passing && passing !== 'signin') throw notByGit(`The pull request of ${checkout.name} could not be opened`, published.reason)
      pullRequests.push({ repositoryId: checkout.id, branch: checkout.branch, ...(published.prUrl ? { prUrl: published.prUrl } : {}) })
      if (!published.prUrl) {
        const reason = whyNotOpened(published.reason)
        notOpened.push({ branch: checkout.branch, ...reason })
        keepNotOpened(env, id, { repositoryId: checkout.id, branch: checkout.branch }, reason)
      }
    }
  }
  const primary = pullRequests[0]!
  const delivery = { branch: primary.branch, ...(primary.prUrl ? { prUrl: primary.prUrl } : {}), candidateHash, pullRequests, withOpenFindings, unreviewedChanges }
  const change = changeSpec(author, env, id, (current, at) => commits.length ? commits.reduce((next, commit) => markDelivered(next, { ...delivery, commit }, at), current) : markDelivered(current, delivery, at))
  deps.keepSummary?.(summary)
  env.ownership?.publish()
  return { delivered: true, change, pullRequests, ...(notOpened.length ? { notOpened } : {}), summary, withOpenFindings, unreviewedChanges, remarks: remarksOf(change.record), toFillIn: toFillIn(change.record) }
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
