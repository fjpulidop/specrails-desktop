// The Spec of a card as the server holds it (server/modules/specs/domain/spec-record.ts)
// and what the screen derives from it. Pure: no React, no network.

import type { RunState } from '../../../components/ui/run-state/run-state'

export type SpecState = 'intent' | 'saved' | 'building' | 'stopped' | 'delivered' | 'closed' | 'discarded'
export type SpecMode = 'live' | 'alone'
type SpecActor = 'agent' | 'person'
export type CriterionKind = 'checkable' | 'judgement'

/** What the person wrote that an act of theirs came from. */
export interface Said { text: string; at: string; messageId?: string }
/** A criterion worded before it is needed: what choosing something adds (no `id`) or rewords. */
export interface PreparedCriterion { id?: string; text: string; kind?: CriterionKind; shown?: string }
/** `shown`: how it will be shown to be met. `before`: what it said when the person wrote or accepted it, while an agent's rewording waits for them. */
export interface SpecCriterion { id: string; text: string; kind: CriterionKind; accepted: boolean; proposedBy: SpecActor; retiredBy?: string; shown?: string; before?: string }
/** What a choice changes: the criteria it writes, what goes with it (`drop`: criteria and decisions, by their ids), and what the outcome and how it will be seen say then. `careful`: what it may collide with, said beside it. */
export interface ChoiceChanges { criteria?: PreparedCriterion[]; drop?: string[]; outcome?: string; seeing?: string; careful?: string }
export interface QuestionOption extends ChoiceChanges { text: string; recommended?: true }
/** Without `before`, the choice added the criterion. */
interface WrittenCriterion { id: string; text: string; before?: Omit<SpecCriterion, 'id' | 'retiredBy'> }
interface Gone<T> { place: number; was: T }
interface SaidOtherwise { was: string; is: string }
/** What a choice changed, as it was: taken back, all of it is there again. */
export interface ChoiceDid { wrote?: WrittenCriterion[]; took?: { criteria?: Array<Gone<SpecCriterion>>; decisions?: Array<Gone<SpecDecision>>; marks?: string[]; outcome?: SaidOtherwise; seeing?: SaidOtherwise } }
/** `answer`: the text of the option chosen, or what the person wrote. `settledBy` `recommended`: taken by agreeing, without touching it. */
export interface SpecQuestion extends ChoiceDid { question: string; answer?: string; delegated?: boolean; options?: QuestionOption[]; changes?: string; settledBy?: 'person' | 'recommended'; said?: Said }
/** `settled`: how it was settled without a change, and where the answer already was. */
export interface ReaderMark { id: string; about: 'criterion' | 'coverage' | 'question'; criterionId?: string; text: string; suggestion?: string; options?: string[]; state: 'open' | 'dismissed' | 'resolved'; at: string; answeredBy?: string; who?: 'project' | 'person' | 'builder'; settled?: { by: SpecActor | 'builder'; text: string; where?: string; at: string } }
export interface AutoCheckChange { kind: 'accepted' | 'reworded' | 'added' | 'delegated'; pass: number; criterionId?: string; text: string; before?: string }
/** The readings of an Intent settled without the person, up to the save; `pass` counts the readings, the one in progress included. */
export interface AutoCheck { state: 'running' | 'saved' | 'needs-you' | 'stopped' | 'failed'; pass: number; maxPasses: number; startedAt: string; endedAt?: string; reason?: 'marks' | 'passes' | 'person' | 'edited' | 'interrupted' | 'specrails'; detail?: string; changes: AutoCheckChange[] }
/**
 * `defining`: taken while the Intent was defined. `turned`: what the agent had decided, when the person wanted something else (`text`). `said`: they asked for it, in these words.
 * `replacedBy`: another decision, or an amendment, took its place since. `beforePublishing`: something only the person can give was left
 * empty, until they say it is `filledIn` or another decision takes its place.
 */
export interface SpecDecision { id: string; text: string; reason: string; at: string; by: SpecActor; criteria?: string[]; outsideSpec?: boolean; replaces?: string[]; replacedBy?: string; beforePublishing?: true; filledIn?: { at: string }; defining?: true; otherwise?: { text: string } & ChoiceChanges; turned?: { text: string; reason: string; at: string; said?: Said } & ChoiceDid; said?: Said }
export interface SpecAmendment { id: string; change: 'added' | 'changed' | 'retired'; criterionId: string; before?: string; after?: string; kind?: CriterionKind; shown?: string; reason: string; at: string; decidedAt?: string; by: SpecActor; state: 'pending' | 'applied' | 'rejected'; replaces?: string[]; said?: Said }
/** What was seen in the project while defining: where to start, never what to do. `base`: how far the folder of the person is from where a build starts (`ref`), in commits, where they are not the same. */
export interface SpecFound { at: string; places: Array<{ repositoryId?: string; path: string; symbol?: string; why: string }>; today?: string; reuse?: string[]; commands?: string[]; discarded?: string[]; base?: Array<{ repositoryId: string; ref: string; behind: number; ahead?: number }> }
/** The reading by someone who was not there. `after`: the criteria reworded since the last look. `why`: it failed for something that passes, and `detail` is what was said. `theirs`: the agent is writing in what the person has just chosen. */
export interface IntentReading { state: 'reading' | 'settling' | 'done' | 'failed' | 'not-looked'; round: number; startedAt: string; endedAt?: string; detail?: string; why?: ReadingFailure; unlooked?: true; theirs?: true; after?: { criteria: string[] } }
type ReadingFailure = 'quota' | 'network' | 'provider' | 'signin'
export type AgreedNext = 'live' | 'alone' | 'save'
/** A yes given before it was read: it goes on by itself then. `again`: it could not be read, because of `why`, and it is tried again at this hour. `asks`: they gave it to the whole plan, and it goes on once they have answered what this step asks. */
export interface KeptYes { then: AgreedNext; why?: ReadingFailure; again?: string; asks?: true }
/**
 * A yes that waited and did not go ahead, wherever they gave it. `why`: something they had not seen is there now (`changed`),
 * reading it left a mark (`marks`), it asks them something (`asks`), it could not be read (`unread`), or it was refused, for
 * `reason`. It stands until they give it again or change something themselves.
 */
export interface LapsedYes { then: AgreedNext; at: string; why: 'changed' | 'marks' | 'asks' | 'unread' | 'refused'; reason?: string; code?: string; details?: string[] }
export type IntentStage = 'incomplete' | 'checking' | 'failed' | 'asks' | 'unread' | 'ready'
/** How the card of an Intent stands. `version`: which one the person has in front; the gesture sends it back as `seen`. */
export interface IntentView { stage: IntentStage; asks: number; small: boolean; looked: boolean; version: string }
/** A plan as one card. `first`: the Spec it starts with, for whoever builds it with them. */
export interface PlanView extends IntentView { first?: { id: number; stage: IntentStage; asks: number } }
/** How a plan stands for whoever is asked to build it: it starts with the first, so what a later one lacks, or asks, waits for its turn. */
export const planStage = ({ stage, first }: PlanView): IntentStage => first && (stage === 'asks' || stage === 'incomplete') ? first.stage : stage
interface SpecProof { criterionId: string; kind: 'test' | 'evidence' | 'note'; command?: { repositoryId: string; command: string; args: string[] }; artifact?: string; note?: string; registeredAt: string; passedOn?: string; passedAt?: string }
/** What whoever uses the work would suffer (server/modules/specs/domain/spec-record.ts). */
export const HARMS = ['money', 'twice', 'lost', 'shown', 'stuck', 'invented'] as const
/** `quick`: it takes a minute to put right. `left`: why whoever built it leaves it as it is. */
interface ReviewFinding { id: string; blocking: boolean; harm?: (typeof HARMS)[number]; quick?: true; left?: string; about: string; ref?: string; text: string; file?: string; line?: number; state: 'open' | 'closed'; openedIn: number; closedIn?: number }
export interface ReviewRound { round: number; kind: 'full' | 'check'; at: string; candidateHash: string; approved: boolean; summary: string; reviewer?: string }

export interface SpecRules {
  machine: { strict: boolean; allow: string[] }
  keepTheBar: boolean
  budget: { minutes: number | null; spendUsd: number | null }
  personOnly: { provided: string[] }
  noProgress: { warnAt: number; stopAt: number } | null
  specrailsFailure: { retries: number }
}
export type SpecRuleName = keyof SpecRules
export const SPEC_RULE_NAMES: readonly SpecRuleName[] = ['budget', 'machine', 'keepTheBar', 'personOnly', 'noProgress', 'specrailsFailure']

/** `prClosed`: its pull request was closed without being merged. `missionElsewhere`, `missionArchived`: nobody can go on in the mission that builds it. `cardDeleted`: it was in the trash, and came back. */
export interface SpecStop { rule: SpecRuleName | 'person' | 'prClosed' | 'missionElsewhere' | 'missionArchived' | 'cardDeleted'; reason: string; at: string; /** Nothing moved because its agent could not do its turns: why. `failed`: `reason` is what it said. */ code?: 'signin' | 'notStarted' | 'silent' | 'failed' }
interface SpecDelivery { branch?: string; prUrl?: string; deliveredAt: string; commits: string[]; withOpenFindings?: boolean; unreviewedChanges?: boolean; pullRequests?: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }> }

/** Why a building could not start. `code` and `details`: which refusal it was, for the ones the app words itself. */
export interface NotStartedWhy { reason: string; code?: string; details?: string[] }
export interface SpecRecord {
  id: number
  state: SpecState
  title: string
  problem: string
  outcome: string
  criteria: SpecCriterion[]
  constraints: string[]
  outOfScope: string[]
  repositoryIds?: string[]
  openQuestions: SpecQuestion[]
  marks: ReaderMark[]
  readerSeen?: unknown
  autoCheck?: AutoCheck
  reading?: IntentReading
  found?: SpecFound
  /** How the person will see the result. */
  seeing?: string
  pictures?: Array<{ id: string; name: string }>
  sketch?: { hash: string; at: string; note?: string }
  /** A step of a plan: what its last criteria wait for. */
  completes?: string
  /** What comes after it, a line each: nothing of it is agreed to with this one. */
  later?: string[]
  /** Whether it goes the light way of a small change, and who said so last. `IntentView.small` says if it does. */
  small?: { on: boolean; by: SpecActor }
  /** What it may collide with: the law, money, safety, other people's data. */
  careful?: string[]
  agreed?: { at: string; via: 'app' | 'companion' | 'mcp' | 'words'; then: AgreedNext; said?: Said }
  /** Agreed and saved, and its building could not start. */
  notStarted?: { mode: SpecMode; at: string } & NotStartedWhy
  decisions: SpecDecision[]
  amendments: SpecAmendment[]
  proofs: SpecProof[]
  findings: ReviewFinding[]
  reviews: ReviewRound[]
  rules: Partial<SpecRules>
  mode?: SpecMode
  conversationId?: string
  /** The missions it was in before the one it goes on in. */
  cameFrom?: string[]
  delivery?: SpecDelivery
  stop?: SpecStop
  createdAt: string
  updatedAt: string
  savedAt?: string
}

/**
 * What comes after an Intent, defined too when the person asks for it: its agent writes those lines as the steps that follow
 * it. `writing`: also of one that is saved, or being built. `failed`: it was not written, for `why`; they can ask again.
 */
export interface RestOfPlan { state: 'offered' | 'writing' | 'failed'; why?: ReadingFailure | 'stopped' | 'unfinished' }
export interface SpecSummary {
  id: number
  state: SpecState
  mode?: SpecMode
  conversationId?: string
  title: string
  criteria: { total: number; accepted: number; proven: number; judgement: number }
  decisions: number
  /** How much only the person can give is still empty. */
  toFillIn?: number
  amendments: { applied: number; pending: number }
  marks: number
  findings: { open: number; blocking: number }
  stop?: SpecStop
  /** Saved, and its building is being started this way. */
  starting?: SpecMode
  delivery?: { prUrl?: string; withOpenFindings?: boolean }
  /** When they last decided what its agent may have asked them: what it had asked before is answered. */
  decidedAt?: string
  missing?: string[]
  /** Only while it is an Intent. */
  intent?: IntentView
  /** What comes after an Intent, defined too. Absent: nothing comes after it, or nobody can be asked for it here. */
  rest?: RestOfPlan
}
/** The Spec of a conversation. `plan`: it went to another conversation, and the whole plan it is a step of with it. `beside`: the other Intents that the conversation is defining. */
export interface ConversationSpec { id: number; state: SpecState; summary: SpecSummary; plan?: { id: string; name: string; conversationId: string }; beside?: SpecSummary[] }
/** The mission a Spec goes on in, when it is not this one: it was defined here, and another one took it up or builds it. */
export const goesOnIn = ({ conversationId }: Pick<SpecSummary, 'conversationId'>, here: string | null): string | undefined => conversationId && conversationId !== here ? conversationId : undefined

type DeliveryGapKind = 'proof' | 'amendment' | 'verification' | 'review' | 'findings'
/** `notAccepted`: there is a proof, and its command came from another computer and is not accepted on this one. `notKnown`: only the computer that has its work knows whether this is left. */
export interface DeliveryGap { kind: DeliveryGapKind; text: string; refs?: string[]; notAccepted?: true; notKnown?: true }
/** What is launched, as its commands are asked for. */
export type CommandTarget = { spec: number } | { chain: string }
/** A command that building it here would run, written on another computer or a phone and not accepted on this one. `line`: all of it, as it is shown. */
export interface CommandElsewhere { hash: string; kind: 'verification' | 'setup' | 'proof'; spec?: number; criterionId?: string; line: string; from?: { computer: string } | { phone: true } }
export type CheckClass = 'passed' | 'new' | 'preexisting' | 'flaky' | 'environment' | 'not-run'
export interface VerificationCheck { criterion?: string; kind: 'check' | 'proposed' | 'proof'; command: string; repository: string; class: CheckClass; detail?: string; output?: string }
interface LastVerification { status: string; deliverable: boolean; at: string; candidateHash: string; checks: VerificationCheck[]; missing?: string; installed?: string[] }

export type RailStanding = 'stopped' | 'working' | 'delivering' | 'paused-quota' | 'paused-network' | 'paused-provider' | 'paused-signin' | 'paused-engine' | 'paused-limit' | 'queued' | 'watching-ci' | 'delivered'
type RailLogCode = 'started' | 'continued' | 'warned-budget' | 'warned-no-progress' | 'woken-ci' | 'woken-conflict' | 'stopped' | 'finished' | 'ended-budget' | 'ended-failure' | 'ended-mission' | 'waiting-quota' | 'waiting-network' | 'waiting-provider' | 'waiting-signin' | 'waiting-engine' | 'waiting-delivery' | 'waiting-limit' | 'waiting-ci' | 'waiting-queue' | 'resumed' | 'rejoined' | 'slept' | 'closed'
/** `detail`: for `waiting-limit`, the limit's own text ("Today's spend of $20.00 has reached…"); for the other waits, what was said; for `slept` and `closed`, `<from>/<to>`. */
export interface RailLogLine {
  at: string
  code: RailLogCode
  detail?: string
  /** What the checks of its pull request said as the rail ended, unless they passed. `none`: there were none to wait for. */
  checks?: 'none' | 'pending' | 'passing' | 'failing' | 'conflict'
}
/** Since when it waits for something that passes, when it is tried again (nothing while the person has to sign in), and what was said. */
export interface SpecWait { since: string; next?: string; said?: string }
/** The step of its plan the agent of a Spec is on. */
export interface PlanStep { number: number; of: number; text: string }
/** What the agent of a Spec has worked and spent, up to the moment it was read, on the computer that has it: what its limits count. */
interface SpecWork {
  workedMs: number
  spentUsd: number | null
  /** Its agent works, since then. */
  workingSince?: string
  step?: PlanStep
  /** With what the person's other computers did in it. Absent: only one has worked on it. */
  total?: { workedMs: number; spentUsd: number | null; turns: number }
}
interface SpecUsage extends SpecWork { turns: number; turnLive: boolean; held: 'no' | 'quota' | 'network' | 'provider' | 'signin' | 'engine' }

/** A repository with no commit at all. `hasFiles`: a first one made from here leaves out what is in its folder. */
export interface BareRepository { id: string; name: string; hasFiles: boolean }

/** Everything the panel shows of one Spec (GET …/tickets/:id/build/state). */
export interface SpecStanding {
  record: SpecRecord
  summary: SpecSummary
  rules: SpecRules
  workspace?: { repositories: Array<{ id: string; name: string; path: string; branch: string; baseBranch?: string }> }
  candidateHash?: string
  verification?: { candidateHash: string; deliverable: boolean; status: string; at: string }
  gaps: DeliveryGap[]
  /** What this computer cannot say of it, by its name here, because its work is on another one. */
  notKnown?: ReadonlyArray<'lastVerification' | 'candidateHash' | 'undelivered'>
  supervisor: { last?: RailLogLine; log: RailLogLine[] }
  usage?: SpecUsage
  lastVerification?: LastVerification
  standing?: RailStanding
  /** What it is by now, as the news of its change said: all the rest is from before, until it is read again. */
  now?: SpecState
  wait?: SpecWait
  /** With the person, and it goes back to its rail when nobody has written for a while. */
  goesBack?: true
  delivering: boolean
  /** An Intent: something in it has not been read by Auto Check (all of it, or what changed since). */
  unread?: boolean
  /** It was agreed to and nothing is built yet: it can go back to an Intent. */
  undoable?: true
  /** They said yes on their phone or in words while it was being read: it goes on by itself as soon as it is. */
  kept?: KeptYes | null
  lapsed?: LapsedYes | null
  /** The Intent as they had it in front when they gave the yes that did not go ahead. */
  had?: SpecRecord
  /** Delivered, and the content now is not what went out: there is work to deliver again. */
  undelivered?: boolean
  /** While it waits for their word: where what was built can be seen, from this computer and from its network. */
  seeAt?: { local: string[]; network: string[] }
  /** Not built yet, and nobody has committed anything in these repositories: a build branches from a commit. */
  noCommits?: BareRepository[]
}

export interface RailRow extends SpecWork {
  id: number
  title: string
  standing: RailStanding
  wait?: SpecWait
  conversationId?: string
  stop?: SpecStop
  limit: { minutes: number | null; spendUsd: number | null }
  criteria: { total: number; proven: number }
  last?: RailLogLine
  prUrl?: string
  updatedAt: string
}

/** What is over on the rails: a chain, or one Spec that was built alone. */
export interface ArchivedRail {
  kind: 'chain' | 'spec'
  /** `K1`, or the number of the Spec. */
  id: string
  name: string
  outcome: 'completed' | 'cancelled'
  at: string
  done: number
  total: number
  prUrl?: string
  /** Known to be merged. Absent: nobody noted it. */
  merged?: true
  members: Array<{ id: number; title: string; state: SpecState; conversationId?: string }>
}

export const activeCriteria = (record: Pick<SpecRecord, 'criteria'>): SpecCriterion[] => record.criteria.filter((criterion) => !criterion.retiredBy)
/** What the agent did to a criterion, building alone, after the person agreed to the rest: nobody has said yes to it. */
export function sinceAgreed(record: Pick<SpecRecord, 'amendments'>, criterionId: string): 'added' | 'changed' | null {
  const applied = record.amendments.filter((item) => item.criterionId === criterionId && item.state === 'applied')
  // With the person there it waits for them; alone it is decided the moment it is asked for.
  const alone = (item: SpecAmendment | undefined): boolean => item?.by === 'agent' && item.decidedAt === item.at
  if (!alone(applied[applied.length - 1])) return null
  return applied.some((item) => item.change === 'added' && alone(item)) ? 'added' : 'changed'
}
export const openMarks = (record: Pick<SpecRecord, 'marks'>): ReaderMark[] => record.marks.filter((mark) => mark.state === 'open')
/** The questions nobody has answered or left to the agent. */
export const untouchedQuestions = (record: Pick<SpecRecord, 'openQuestions'>): SpecQuestion[] => record.openQuestions.filter((item) => !item.answer && !item.delegated)
/** The option shown as chosen, by its position: the person's, or the recommended one until they touch the question. */
export function chosenOption(question: SpecQuestion): number | null {
  const position = question.options?.findIndex((option) => question.answer === undefined ? !question.delegated && option.recommended : option.text === question.answer) ?? -1
  return position < 0 ? null : position
}
/** What has to be said before agreeing: of the whole Intent, or of what was chosen or would be taken by agreeing. */
export function carefulOf(record: Pick<SpecRecord, 'openQuestions' | 'decisions' | 'careful'>): string[] {
  const chosen = record.openQuestions.map((item) => { const position = chosenOption(item); return position === null ? undefined : item.options?.[position] })
  const turned = record.decisions.filter((item) => item.turned && item.otherwise?.text === item.text).map((item) => item.otherwise)
  return [...new Set([...(record.careful ?? []), ...[...chosen, ...turned].flatMap((item) => (item?.careful ? [item.careful] : []))])]
}
/** What the agent decided while defining, as the person can turn it over. */
export const definingDecisions = (record: Pick<SpecRecord, 'decisions'>): SpecDecision[] => record.decisions.filter((item) => item.defining)
/** The person asked for it, or turned it over: it is not one that the agent took for them. */
export const isAskedByThem = (decision: Pick<SpecDecision, 'by' | 'turned'>): boolean => decision.turned !== undefined || decision.by === 'person'
/** What was left empty for the person to give, and still is. */
export const toFillIn = (record: Pick<SpecRecord, 'decisions'>): SpecDecision[] => record.decisions.filter((item) => item.beforePublishing && !item.filledIn && !item.replacedBy)
const pendingAmendments = (record: Pick<SpecRecord, 'amendments'>): SpecAmendment[] => record.amendments.filter((item) => item.state === 'pending')

/** What an Intent does not say yet, as codes the screen words itself. */
export type IntentGap = 'title' | 'problem' | 'outcome' | 'criteria' | 'repositories'
/** `buildable`: how many repositories of the project a Spec can be built in; with several, the Intent names the ones it changes. */
export function intentGaps(record: Pick<SpecRecord, 'title' | 'problem' | 'outcome' | 'criteria' | 'repositoryIds'>, buildable = 0): IntentGap[] {
  const gaps: IntentGap[] = []
  if (!record.title.trim()) gaps.push('title')
  if (!record.problem.trim()) gaps.push('problem')
  if (!record.outcome.trim()) gaps.push('outcome')
  if (!activeCriteria(record).length) gaps.push('criteria')
  if (buildable > 1 && !record.repositoryIds?.length) gaps.push('repositories')
  return gaps
}

/** How a criterion stands: nothing shows it yet, something does, it passed on the content as it is now, or it is the person's to judge. */
export type CriterionStanding = 'unproven' | 'proven' | 'verified' | 'judgement' | 'retired'
/** `notAccepted`: the criteria whose proof does not run on this computer. */
export function criterionStanding(record: Pick<SpecRecord, 'proofs'>, criterion: SpecCriterion, candidateHash?: string, notAccepted: readonly string[] = []): CriterionStanding {
  if (criterion.retiredBy) return 'retired'
  if (criterion.kind === 'judgement') return 'judgement'
  const proof = record.proofs.find((item) => item.criterionId === criterion.id)
  if (!proof || notAccepted.includes(criterion.id)) return 'unproven'
  return candidateHash && proof.passedOn === candidateHash ? 'verified' : 'proven'
}
export const proofOf = (record: Pick<SpecRecord, 'proofs'>, criterionId: string): SpecProof | undefined => record.proofs.find((item) => item.criterionId === criterionId)
export const proofCommandLine = (proof: SpecProof): string => proof.command ? [proof.command.command, ...proof.command.args].join(' ') : ''

/** Whether the last verification describes the content as it is now. */
export function verificationIsCurrent(standing: Pick<SpecStanding, 'candidateHash' | 'lastVerification'>): boolean {
  return !!standing.lastVerification && !!standing.candidateHash && standing.lastVerification.candidateHash === standing.candidateHash
}

/** A Spec's state in the app's status vocabulary. A rail speaks through its own standing. */
export function specRunState(state: SpecState, standing?: RailStanding): RunState {
  if (standing) return railRunState(standing)
  switch (state) {
    case 'intent': case 'saved': return 'queued'
    case 'building': return 'working'
    case 'stopped': return 'blocked'
    case 'delivered': return 'review'
    case 'closed': return 'done'
    case 'discarded': return 'stopped'
  }
}
export function railRunState(standing: RailStanding): RunState {
  switch (standing) {
    case 'stopped': return 'blocked'
    case 'working': case 'delivering': case 'watching-ci': return 'working'
    case 'paused-quota': case 'paused-network': case 'paused-provider': case 'paused-signin': case 'paused-engine': case 'paused-limit': return 'paused'
    case 'queued': return 'queued'
    case 'delivered': return 'review'
  }
}

// ── Chains: several saved Specs in order, launched at once and built one after another ──

/**
 * Where a chain stands. `plan`: not launched and something is still an Intent. `ready`: not
 * launched, every Spec saved. `working`: a Spec is being built or about to be. `asks`: it is
 * the turn of an Intent that they have not agreed to. `checks`: the last delivery waits for its
 * checks. `stopped`: a Spec stopped and waits for the person.
 */
type ChainStanding = 'plan' | 'ready' | 'working' | 'asks' | 'checks' | 'stopped' | 'held' | 'done'
export interface ChainMember {
  id: number
  title: string
  state: SpecState
  mode?: SpecMode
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
  /** How its rail stands, while it is on one: a delivered Spec still watching its checks is not done. */
  standing?: RailStanding
  /** How its last Auto Check went, until it is built. */
  autoCheck?: Pick<AutoCheck, 'state' | 'pass' | 'maxPasses' | 'reason'> & { settled: Partial<Record<AutoCheckChange['kind'], number>> }
}
/** Auto Check of a whole plan: the one that runs, or how the last one ended since Specrails opened. */
interface PlanAutoCheck {
  state: 'running' | 'done' | 'stopped' | 'failed'
  startedAt: string
  total: number
  done: number
  current?: number
  /** What it left as an Intent, for the person. */
  left: number[]
}
export interface SpecChain {
  id: string
  name: string
  state: 'draft' | 'running' | 'held' | 'done'
  standing: ChainStanding
  /** Specs that count: every one but the discarded. */
  total: number
  done: number
  /** The Spec being built, waited for or next to start. */
  current?: number
  /** The conversation whose plan it is. */
  conversationId?: string
  engine?: { provider: string; model?: string; effort?: string }
  /** Who builds its Specs: the agent the person chose, else the one of the mission that planned it, else the project's. */
  builtBy?: { provider: string; model?: string; effort?: string }
  /** Why Specrails itself held it. */
  heldReason?: string
  /** Held because one of its Specs could not be started: which one, and what refused it. */
  heldStart?: { spec: number } & NotStartedWhy
  createdAt: string
  updatedAt: string
  launchedAt?: string
  doneAt?: string
  branch?: string
  prUrl?: string
  autoCheck?: PlanAutoCheck
  /** A plan that still has an Intent: how all of them stand together. Its `version` is what agreeing to the plan sends back. */
  intent?: PlanView
  /** A yes to the whole plan that waits for it to be read, like the one of a Spec, or that did not go ahead. */
  kept?: KeptYes | null
  lapsed?: LapsedYes | null
  /** Not launched yet, and its building is being started this way. */
  starting?: SpecMode
  members: ChainMember[]
}
export function chainRunState(standing: ChainStanding): RunState {
  switch (standing) {
    case 'plan': case 'ready': return 'queued'
    case 'working': case 'checks': return 'working'
    case 'asks': return 'needs-input'
    case 'stopped': return 'blocked'
    case 'held': return 'paused'
    case 'done': return 'done'
  }
}
/** Every Spec of it was closed or discarded: it is among the archived rails. One delivered and not merged is still active. */
export const chainOver = (chain: Pick<SpecChain, 'members'>): boolean => chain.members.length > 0 && chain.members.every(({ state }) => state === 'closed' || state === 'discarded')
/** Something on the chain waits for the person: it is the turn of one they have not agreed to, a Spec stopped, or Specrails held it and says why. */
/** What the Spec that a chain is at waits for: nothing of the chain goes on meanwhile. */
export function chainPause({ standing, members, current }: Pick<SpecChain, 'standing' | 'members' | 'current'>): RailStanding | undefined {
  const rail = standing === 'working' || standing === 'checks' ? members.find(({ id }) => id === current)?.standing : undefined
  return rail && railRunState(rail) === 'paused' ? rail : undefined
}
/** Something on the chain waits for the person: a Spec stopped, or Specrails held it and says why. */
export function chainNeedsPerson(chain: Pick<SpecChain, 'standing' | 'heldReason'>): boolean {
  return chain.standing === 'asks' || chain.standing === 'stopped' || (chain.standing === 'held' && !!chain.heldReason)
}
/** The chain a Spec is in, with its place in it (from 1). */
export function chainOfSpec(chains: readonly SpecChain[], specId: number): { chain: SpecChain; position: number; member: ChainMember } | undefined {
  for (const chain of chains) {
    const index = chain.members.findIndex((member) => member.id === specId)
    if (index !== -1) return { chain, position: index + 1, member: chain.members[index]! }
  }
  return undefined
}

/** What waits for the person on a Spec. The order is the order it is shown in. */
export type PersonTask =
  | { kind: 'amendment'; amendment: SpecAmendment }
  | { kind: 'deliver' }
  | { kind: 'redeliver' }
  | { kind: 'stopped'; stop: SpecStop }
  | { kind: 'findings'; ids: string[] }
  | { kind: 'fill-in'; decision: SpecDecision }
export function personTasks(standing: Pick<SpecStanding, 'record' | 'gaps' | 'undelivered'>): PersonTask[] {
  const { record, gaps } = standing
  const tasks: PersonTask[] = pendingAmendments(record).map((amendment) => ({ kind: 'amendment', amendment }))
  if (record.state === 'stopped' && record.stop) tasks.push({ kind: 'stopped', stop: record.stop })
  if (record.state === 'building' && (record.mode ?? 'live') === 'live') {
    // With the person present the gate checks everything and then waits for their word.
    if (gaps.length === 0) tasks.push({ kind: 'deliver' })
    // The reviews ran out and findings still block: only the person can say it goes out as it is.
    else if (reviewsExhausted(record) && gaps.every((gap) => gap.kind === 'findings')) tasks.push({ kind: 'findings', ids: gaps.flatMap((gap) => gap.refs ?? []) })
  }
  // Delivered, and what was put right since has not gone out: delivering again verifies, reviews what is new and adds it
  // to the same pull request. With the reviews run out and only findings left, it is the person's to say it goes as it is.
  if (record.state === 'delivered' && standing.undelivered && (record.mode ?? 'live') === 'live') {
    if (gaps.length && reviewsExhausted(record) && gaps.every((gap) => gap.kind === 'findings')) tasks.push({ kind: 'findings', ids: gaps.flatMap((gap) => gap.refs ?? []) })
    else if (!gaps.some((gap) => gap.kind === 'proof' || gap.kind === 'amendment')) tasks.push({ kind: 'redeliver' })
  }
  // It holds nothing back, so while it is being built it waits for the last question. From then on it is there: it has to be filled in before anybody else sees the work.
  if (tasks.some(({ kind }) => kind !== 'amendment') || record.state === 'delivered') tasks.push(...toFillIn(record).map((decision) => ({ kind: 'fill-in' as const, decision })))
  return tasks
}
/**
 * Of these, what is asked here once the computer that was building it is not in the account any more.
 * What a delivery would take out, and what its reviews read, is only on that one.
 */
export function abandonedTasks(standing: Parameters<typeof personTasks>[0]): PersonTask[] {
  return personTasks(standing).filter(({ kind }) => kind === 'amendment' || kind === 'stopped')
}
/** One full review and at most two that only check: after that no review is left, until a delivery opens one more check. */
export function reviewsExhausted(record: Pick<SpecRecord, 'reviews' | 'delivery'>): boolean {
  const lastFull = record.reviews.map((round) => round.kind).lastIndexOf('full')
  if (lastFull === -1 || record.reviews.length - 1 - lastFull < 2) return false
  const lastAt = record.reviews[record.reviews.length - 1]!.at
  return !(record.delivery?.deliveredAt && record.delivery.deliveredAt >= lastAt)
}
/** What a summary alone says waits for the person (the mission list's attention dot). */
export function summaryNeedsPerson(summary: Pick<SpecSummary, 'state' | 'amendments' | 'toFillIn'>): boolean {
  return summary.state === 'stopped' || summary.amendments.pending > 0 || (summary.state === 'delivered' && !!summary.toFillIn)
}
/** The same once the computer that was building it is not in the account any more: one that is half built waits too, as nobody goes on with it. */
export function abandonedNeedsPerson(summary: Pick<SpecSummary, 'state' | 'amendments' | 'toFillIn'>): boolean {
  return summary.state === 'building' || summaryNeedsPerson(summary)
}

/** How much of each limit is used, 0 to 1; null where there is no limit or the figure is unknown. */
export function limitUsed(usage: Pick<SpecUsage, 'workedMs' | 'spentUsd'> | undefined, limit: SpecRules['budget']): { time: number | null; spend: number | null } {
  return {
    time: usage && limit.minutes !== null ? Math.min(1, usage.workedMs / (limit.minutes * 60_000)) : null,
    spend: usage && limit.spendUsd !== null && usage.spentUsd !== null ? Math.min(1, usage.spentUsd / limit.spendUsd) : null,
  }
}

/** The pull requests of a delivery, and the branches it stayed on in the repositories with no remote. */
export function deliveryLinks(delivery: SpecDelivery | undefined): { pullRequests: string[]; localBranches: string[]; isUnopened: boolean } {
  if (!delivery) return { pullRequests: [], localBranches: [], isUnopened: false }
  const pullRequests = [...new Set([delivery.prUrl, ...(delivery.pullRequests ?? []).map((item) => item.prUrl)].filter((url): url is string => !!url))]
  return { pullRequests, localBranches: [...new Set((delivery.pullRequests ?? []).filter((item) => item.local).map((item) => item.branch))],
    // Pushed, and its pull request could not be opened.
    isUnopened: (delivery.pullRequests ?? []).some((item) => !item.prUrl && !item.local) }
}

/** Whether a pull request Specrails opened can be merged now, as GitHub says. */
export type PrMergeState = 'ready' | 'checks-pending' | 'checks-failing' | 'conflict' | 'needs-review' | 'behind' | 'blocked' | 'checking' | 'merged' | 'closed' | 'foreign' | 'unknown'
/** The same of a branch that stayed on this computer, because its repository has no remote, as Git says. */
export type BranchMergeState = 'ready' | 'conflict' | 'undelivered' | 'uncommitted' | 'busy' | 'merged' | 'gone' | 'unknown'
/** Why a delivery cannot be merged yet, or why there is nothing to merge here. */
export type MergeReason = PrMergeState | BranchMergeState | 'not-delivered' | 'no-pull-request' | 'in-chain' | 'chain-not-done' | 'not-opened'
/** What a Spec, or a chain, delivered, and whether the person can merge it now. */
export interface MergeView {
  /** ready: every open pull request, and every branch that stayed here, can be merged now. waiting: one cannot yet. merged: all are in. none: nothing to merge here. */
  state: 'ready' | 'waiting' | 'merged' | 'none'
  reason?: MergeReason
  pullRequests: Array<{ url: string; number: number | null; state: PrMergeState; draft: boolean; headSha: string | null; base: string | null; failing?: string[] }>
  /** `files`: what holds it back, when it is some files. `command`: what the person can type instead. */
  branches?: Array<{ repositoryId: string; repository: string; branch: string; base: string; state: BranchMergeState; headSha: string | null; files: string[]; command?: string }>
  /** Pushed, with no pull request because it could not be opened (`reason` not-opened): why, when it is known. */
  unopened?: Array<{ repositoryId: string; branch: string; why?: 'no-tool' | 'signed-out' | 'refused'; detail?: string }>
  chain?: string
  /** The Spec whose agent can put right what holds it back (`reason` conflict, checks-failing or behind). */
  resolver?: number
  /** That agent was asked and is at it: the pull request has not moved since. */
  resolving?: { reason: ResolveReason; spec: number }
  /** What was left empty in what goes in, for the person to give before it is published. It holds nothing back. */
  toFillIn?: Array<{ spec: number; id: string; text: string }>
  /** The other computer that has it: it is merged there, or here once this one goes on with it. */
  elsewhere?: string
}
/** What holds a merge back that the Spec's agent can put right. */
export type ResolveReason = 'conflict' | 'checks-failing' | 'behind'
export const RESOLVE_REASONS: readonly string[] = ['conflict', 'checks-failing', 'behind']
export interface MergeAnswer { merged: string[]; queued: string[]; closed: number[]; merge: MergeView }
