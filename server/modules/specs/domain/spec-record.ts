/**
 * The Spec: what a conversation defines (while it is still an Intent), what an
 * agent then builds, and everything that is added to it on the way to a delivery.
 *
 * Pure domain. Every function returns a new record or throws a `SpecRecordError`
 * whose `code` a tool can hand back to an agent as the reason of a refusal.
 *
 * What never changes once a Spec is saved: its criteria, except through an
 * amendment that says who changed what and why. Identifiers (`C1`, `D1`, `A1`,
 * `R1`, `M1`) are never reused, even after a criterion is retired.
 */

export const SPEC_RECORD_SCHEMA_VERSION = 1

export const SPEC_LIMITS = { title: 200, text: 4000, criterion: 600, line: 600, reason: 1000, criteria: 40, list: 30, questions: 20, findings: 200, decisions: 500, shown: 300, options: 4, option: 200, prepared: 6, changes: 300, careful: 300, seeing: 300 } as const
export const MOST_CRITERIA = SPEC_LIMITS.criteria

export type SpecState = 'intent' | 'saved' | 'building' | 'stopped' | 'delivered' | 'closed' | 'discarded'
export type SpecMode = 'live' | 'alone'
export type SpecActor = 'agent' | 'person'

/** `checkable`: a test or an evidence can show it. `judgement`: only the person can say whether it is met. */
export type CriterionKind = 'checkable' | 'judgement'
/** The words of the person that an act of theirs came from, as they wrote them. All that message said stays in its conversation. */
export interface Said { text: string; at: string; messageId?: string }
/** A criterion worded before it is needed: what choosing something adds (no `id`) or rewords. */
export interface PreparedCriterion { id?: string; text: string; kind?: CriterionKind; shown?: string }
/** What a choice of the person wrote, so that it can be taken back. Without `before`, it added the criterion. */
export interface WrittenCriterion { id: string; text: string; before?: Omit<SpecCriterion, 'id' | 'retiredBy'> }
/**
 * What choosing something changes, worded before it is needed: the criteria it writes, the criteria and decisions that go
 * with it (`drop`, by their ids), and what the outcome and how it will be seen say then. `careful`: what choosing it may
 * collide with, said beside it.
 */
export interface ChoiceChanges { criteria?: PreparedCriterion[]; drop?: string[]; outcome?: string; seeing?: string; careful?: string }
/** What went with a choice, as it was, and its place in the list with nothing of any choice in it. */
interface Gone<T> { place: number; was: T }
/** A line that a choice made say something else. */
interface SaidOtherwise { was: string; is: string }
/** What a choice did to the Intent, so that all of it is put back when it is taken back. */
export interface ChoiceDid {
  wrote?: WrittenCriterion[]
  /** `marks`: the ones that were open on a criterion that went. */
  took?: { criteria?: Array<Gone<SpecCriterion>>; decisions?: Array<Gone<SpecDecision>>; marks?: string[]; outcome?: SaidOtherwise; seeing?: SaidOtherwise }
}
export interface SpecCriterion {
  id: string
  text: string
  kind: CriterionKind
  /** While the Spec is an Intent: the person has accepted this wording. Always true once saved. */
  accepted: boolean
  proposedBy: SpecActor
  /** Set by the amendment that retired it. A retired criterion keeps its id. */
  retiredBy?: string
  /** How it will be shown to be met. Whoever builds it may show it another way that shows it as well. */
  shown?: string
  /** What it said when the person wrote or accepted it, while an agent's rewording waits for them. */
  before?: string
}
export interface QuestionOption extends ChoiceChanges { text: string; recommended?: true }
export interface SpecQuestion extends ChoiceDid {
  question: string
  /** The text of the option chosen, or what the person wrote. */
  answer?: string
  /** "You decide": the agent will settle it and record the decision. */
  delegated?: boolean
  options?: QuestionOption[]
  /** What the answer changes. */
  changes?: string
  /** The person settled it, or agreed with the recommended option without touching it. */
  settledBy?: 'person' | 'recommended'
  said?: Said
}

/** What a fresh reader found insufficient in an Intent before it is saved. */
export interface ReaderMark {
  id: string
  about: 'criterion' | 'coverage' | 'question'
  criterionId?: string
  text: string
  suggestion?: string
  /** The answers it offers, when it is a question. */
  options?: string[]
  /** The suggestion is a criterion as it would stand. Without it, it may be advice about one (what readers gave before). */
  asWritten?: true
  state: 'open' | 'dismissed' | 'resolved'
  at: string
  dismissedAt?: string
  /** The criterion added or reworded to answer it, or the decision taken, when that is what resolved it. */
  answeredBy?: string
  /** Who can answer a question: the project itself, only the person, or whoever builds it. A question without it is of an earlier version, which asked them all to the person. */
  who?: MarkAnswerer
  /** How it was settled without a change. `where` the answer already was: a path, or the conversation. */
  settled?: { by: SpecActor | 'builder'; text: string; where?: string; at: string }
}
export type MarkAnswerer = 'project' | 'person' | 'builder'
/** Whether a mark asks what only the person can answer. */
export const isForThem = (mark: ReaderMark): boolean => mark.about === 'question' && (mark.who ?? 'person') === 'person'

/** Something Auto Check settled in the person's place, in the reading that led to it (0: before any). */
export interface AutoCheckChange { kind: 'accepted' | 'reworded' | 'added' | 'delegated'; pass: number; /** The criterion, when it is about one. */ criterionId?: string; text: string; before?: string }
/**
 * The person asked for the readings of an Intent to be settled without them, up to the save (`auto-check.ts`).
 * It stays written in the Spec: what was settled this way was never read by the person.
 */
export interface AutoCheck {
  state: 'running' | 'saved' | 'needs-you' | 'stopped' | 'failed'
  /** How many readings it has made, the one in progress included, and how many it may make. */
  pass: number
  maxPasses: number
  startedAt: string
  endedAt?: string
  /** marks: something it cannot settle. passes: the readings ran out. person, edited, interrupted: who or what stopped it. */
  reason?: 'marks' | 'passes' | 'person' | 'edited' | 'interrupted' | 'specrails'
  detail?: string
  changes: AutoCheckChange[]
}

export interface SpecDecision {
  id: string
  text: string
  reason: string
  at: string
  by: SpecActor
  criteria?: string[]
  /** A repair outside what the Spec asked for, done because it stood in the way of the delivery. */
  outsideSpec?: boolean
  /** Taken while the Intent was defined: the person agreed to it with the rest. */
  defining?: true
  /** Another reasonable way, and what it would change. */
  otherwise?: { text: string } & ChoiceChanges
  /** The person wanted something else: `text` says it, and this is what the agent had decided. */
  turned?: { text: string; reason: string; at: string; said?: Said } & ChoiceDid
  /** The person asked for it in these words. */
  said?: Said
  /** The earlier ones it takes the place of. */
  replaces?: string[]
  /** The decision, or the amendment, that took its place: it stays written, and nobody follows it any more. */
  replacedBy?: string
  /** It leaves empty something of the real world that others will see and only the person can give (an address, a price, a legal text): it is filled in before the work is published. */
  beforePublishing?: true
  /** The person says that it is filled in. */
  filledIn?: { at: string }
}
/** Whether what a decision says is what the person asked for: turned over by them, or asked for in their words. */
export const isAskedByThem = (decision: SpecDecision): boolean => decision.turned !== undefined || (decision.defining === true && decision.by === 'person')

/** What was seen in the project while defining: where to start, never what to do. */
export interface SpecFound {
  at: string
  /** `path`: inside its repository. */
  places: Array<{ repositoryId?: string; path: string; symbol?: string; why: string }>
  /** How it works today. */
  today?: string
  reuse?: string[]
  /** The project's own commands, as its files name them: nobody runs anything while it is defined. */
  commands?: string[]
  /** What was looked at and ruled out. */
  discarded?: string[]
  /** The commit each repository was at, so that whoever builds it knows what changed since. `uncommitted`: the places seen with changes that no commit has. */
  commits?: Array<{ repositoryId: string; sha: string; uncommitted?: string[] }>
  /** What a build starts from, where the person's folder is not on it: the commits of `ref` that the folder lacks, and the ones it has that a build will not. */
  base?: Array<{ repositoryId: string; ref: string; behind: number; ahead?: number }>
}

/**
 * The reading of an Intent by someone who was not there. `settling`: the agent that defines it has the marks.
 * `not-looked`: it was written without opening the project, so it was not read; `unlooked` when it was read all the
 * same because the person went on with it. `after`: reworded since the last look. `why`: it failed for something that
 * passes, and `detail` is what was said. `theirs`: what is being settled is what the person chose or wrote on the card.
 */
export interface IntentReading { state: 'reading' | 'settling' | 'done' | 'failed' | 'not-looked'; round: number; startedAt: string; endedAt?: string; detail?: string; why?: ReadingFailure; unlooked?: true; theirs?: true; after?: { criteria: string[] } }
/** What reads it had its usage limit used up, could not be reached, was failing or asked for a session. */
export type ReadingFailure = 'quota' | 'network' | 'provider' | 'signin'
export type AgreedNext = 'live' | 'alone' | 'save'
/** A yes given before it was read: it goes on by itself then. `again`: it could not be read, because of `why`, and it is tried again at this hour. `asks`: they gave it to a whole plan, and it goes on once they answer what this step of it asks. */
export interface KeptYes { then: AgreedNext; why?: ReadingFailure; again?: string; asks?: true }
/**
 * A yes that waited and holds no more: nothing was done. They are told until they give it again or change something of it.
 * `changed`: it says something else than when they gave it. `marks`: the reader would still change something. `asks`:
 * something of it is theirs to say first. `unread`: it could not be read. `refused`: it could not be done, for `reason`
 * (`code` and `details`: which refusal it was, for whoever words it).
 */
export interface LapsedYes { then: AgreedNext; at: string; why: 'changed' | 'marks' | 'asks' | 'unread' | 'refused'; reason?: string; code?: string; details?: string[] }
/**
 * What comes after an Intent, defined too when they ask for it: its agent writes those lines as the steps that follow it.
 * `offered`: they can ask. `writing`: they did, and it is not whole yet. `failed`: it was not written, for `why`: what the
 * agent needs was away, somebody `stopped` it, or its turn ended without it (`unfinished`). They can ask again.
 */
export interface RestOfPlan { state: 'offered' | 'writing' | 'failed'; why?: RestFailure }
export type RestFailure = ReadingFailure | 'stopped' | 'unfinished'
export type AgreedVia = 'app' | 'companion' | 'mcp' | 'words'

export type AmendmentChange = 'added' | 'changed' | 'retired'
export interface SpecAmendment {
  id: string
  change: AmendmentChange
  criterionId: string
  before?: string
  after?: string
  kind?: CriterionKind
  reason: string
  at: string
  by: SpecActor
  /** `pending`: an agent asked for it with the person present, and the person has not answered. */
  state: 'pending' | 'applied' | 'rejected'
  decidedAt?: string
  /** How a criterion it adds or changes will be shown. */
  shown?: string
  /** The person asked for it in these words. */
  said?: Said
  /** The decisions that do not hold with it: they are replaced when it applies. */
  replaces?: string[]
}

export interface ProofCommand { repositoryId: string; command: string; args: string[]; cwd?: string }
/** `test`: a command that must pass. `evidence`: a command whose output shows it, or a captured file. `note`: where the person should look. */
export type ProofKind = 'test' | 'evidence' | 'note'
interface SpecProof {
  criterionId: string
  kind: ProofKind
  command?: ProofCommand
  /** A file kept in the Spec's own folder, never in the repository. */
  artifact?: string
  note?: string
  registeredAt: string
  /** The content it last passed on. */
  passedOn?: string
  passedAt?: string
}

export type FindingAbout = 'criterion' | 'constraint' | 'out-of-scope' | 'proof' | 'amendment' | 'defect'
/** What whoever uses the work would suffer: they pay or are paid wrong, something is done twice, what they had is lost, somebody sees what is not theirs, there is no way out, or they are told something of the real world that nobody gave. */
export const HARMS = ['money', 'twice', 'lost', 'shown', 'stuck', 'invented'] as const
export type Harm = typeof HARMS[number]
export interface ReviewFinding {
  id: string
  blocking: boolean
  about: FindingAbout
  /** The criterion, amendment or constraint it is tied to. */
  ref?: string
  text: string
  file?: string
  line?: number
  /** It blocks for this, whatever it is about. */
  harm?: Harm
  /** It takes a minute, and nothing about it is the person's to decide. */
  quick?: true
  /** Why whoever builds it left it as it is. */
  left?: string
  state: 'open' | 'closed'
  openedIn: number
  closedIn?: number
}
export interface ReviewRound { round: number; kind: 'full' | 'check'; at: string; candidateHash: string; approved: boolean; summary: string; reviewer?: string }

/** The rules of a rail. Every Spec starts with the project's; the person can change any of them for one Spec. */
export interface SpecRules {
  /** The machine: no sudo, no system configuration, no credentials. `allow` lists what the person permits for this Spec. */
  machine: { strict: boolean; allow: string[] }
  /** Never pass by deleting or disabling tests or lowering a threshold. */
  keepTheBar: boolean
  /** Working time and spend for the Spec; null is no limit. */
  budget: { minutes: number | null; spendUsd: number | null }
  /** What only a person has. `provided` says what was handed over in advance. */
  personOnly: { provided: string[] }
  /** The same failure again and again: a warning, then a stop. Null switches the rule off. */
  noProgress: { warnAt: number; stopAt: number } | null
  /** A failure of Specrails itself: how many retries before stopping. */
  specrailsFailure: { retries: number }
}
export type SpecRuleName = keyof SpecRules
export type SpecRuleOverrides = { [K in SpecRuleName]?: SpecRules[K] }
export const DEFAULT_SPEC_RULES: SpecRules = {
  machine: { strict: true, allow: [] },
  keepTheBar: true,
  budget: { minutes: 240, spendUsd: null },
  personOnly: { provided: [] },
  noProgress: { warnAt: 3, stopAt: 6 },
  specrailsFailure: { retries: 1 },
}
export const SPEC_RULE_NAMES: readonly SpecRuleName[] = ['machine', 'keepTheBar', 'budget', 'personOnly', 'noProgress', 'specrailsFailure']

interface SpecDelivery { branch?: string; prUrl?: string; prNumber?: number; deliveredAt: string; commits: string[]; candidateHash?: string; /** Delivered with review findings that still block: the reviews ran out. */ withOpenFindings?: boolean;
  /** Delivered with changes made after the last review, when no review was left to look at them. */ unreviewedChanges?: boolean;
  /** One per repository of the Spec. `local`: the repository has no remote, so the work stays committed on its branch. */ pullRequests?: Array<{ repositoryId: string; branch: string; prUrl?: string; local?: true }>;
  /** Seen to be in: its pull requests were merged, or its branches are part of the main one. */ merged?: true }
/**
 * `prClosed`: its pull request was closed without being merged; the work did not go in. `missionElsewhere`, `missionArchived`:
 * nobody can go on in the mission that builds it, because another of the person's computers has it or because it is archived.
 * `cardDeleted`: its card went to the trash while it was being built. `code`: nothing moved because its agent could not do
 * its turns, one after another: its provider asks for a session, its program does not start here, it said nothing, or it
 * `failed` with the words of `reason`.
 */
export interface SpecStop { rule: SpecRuleName | 'person' | 'prClosed' | 'missionElsewhere' | 'missionArchived' | 'cardDeleted'; reason: string; at: string; code?: 'signin' | 'notStarted' | 'silent' | 'failed' }

export interface SpecRecord {
  schemaVersion: typeof SPEC_RECORD_SCHEMA_VERSION
  /** The id of its card on the board. */
  id: number
  state: SpecState
  title: string
  problem: string
  outcome: string
  criteria: SpecCriterion[]
  constraints: string[]
  outOfScope: string[]
  repositoryIds?: string[]
  /** Only while it is an Intent. Saving needs every one answered or delegated. */
  openQuestions: SpecQuestion[]
  marks: ReaderMark[]
  /**
   * What the reader has already looked at: the body and each criterion, by content. `whole`: of all that can be chosen, the
   * ways with which the rest of it holds (`waysThatStand`): the ones it was read with, and the others it said so of.
   */
  readerSeen?: { body: string; criteria: Record<string, string>; fullAt: string; whole?: string[] }
  autoCheck?: AutoCheck
  reading?: IntentReading
  found?: SpecFound
  /** How the person will see the result. */
  seeing?: string
  /** The pictures that came with what was asked: they stay on the computer they were given to. */
  pictures?: Array<{ id: string; name: string }>
  /** A drawing of the result: the page itself is a file in the Spec's folder. */
  sketch?: { hash: string; at: string; note?: string }
  /** A step of a plan: what its last criteria wait for. */
  completes?: string
  /** What comes after it, a line each with what it waits for: agreeing to this one agrees to none of it. */
  later?: string[]
  /** A small change, to be read and built lightly: whether it is one, and who said so last. */
  small?: { on: boolean; by: SpecActor }
  /** What it may collide with: the law, money, safety, other people's data. Said once, before the person agrees. */
  careful?: string[]
  /** The last time someone other than the person changed what the Intent says: a yes in words has to come after it. */
  wordedAt?: string
  /** How many of its pieces the agent has changed on the last words of the person, who had it in front when they wrote them. */
  passed?: number
  /** The person's one gesture: it accepted and saved the Intent, and said what follows. */
  agreed?: { at: string; via: AgreedVia; then: AgreedNext; said?: Said }
  /** Agreed and saved, and its building could not start. `code` and `details`: which refusal it was, for whoever words it. */
  notStarted?: { mode: SpecMode; reason: string; at: string; code?: string; details?: string[] }
  decisions: SpecDecision[]
  amendments: SpecAmendment[]
  proofs: SpecProof[]
  findings: ReviewFinding[]
  reviews: ReviewRound[]
  rules: SpecRuleOverrides
  ruleChanges: Array<{ at: string; rule: SpecRuleName; value: unknown }>
  mode?: SpecMode
  conversationId?: string
  /** The missions it was defined in before the one that has it now, the first one first. */
  cameFrom?: string[]
  delivery?: SpecDelivery
  stop?: SpecStop
  counters: { C: number; D: number; A: number; R: number; M: number }
  createdAt: string
  updatedAt: string
  savedAt?: string
}

type SpecRecordErrorCode =
  | 'not-an-intent' | 'not-saved' | 'not-building' | 'invalid-state'
  | 'missing-field' | 'too-long' | 'too-many' | 'unknown-criterion' | 'unknown-amendment' | 'unknown-mark' | 'unknown-finding' | 'unknown-rule' | 'unknown-decision'
  | 'reason-required' | 'last-criterion' | 'proof-mismatch' | 'not-sufficient' | 'invalid-rule'
  | 'auto-checking' | 'not-mergeable' | 'merge-refused' | 'foreign-pull-request' | 'in-chain' | 'no-repository' | 'not-a-repository' | 'checkout-content'
  | 'unknown-version' | 'nothing-to-bring-back' | 'changed-since' | 'being-built' | 'person-only' | 'to-decide' | 'invalid-sketch'
  | 'cloud-offline' | 'cloud-not-ready' | 'cloud-slow-down' | 'built-elsewhere' | 'delivered-elsewhere' | 'renumbered' | 'earlier-work-elsewhere'
export class SpecRecordError extends Error {
  constructor(readonly code: SpecRecordErrorCode, message: string, readonly details?: string[]) { super(message); this.name = 'SpecRecordError' }
}
/** The address of a pull request came with the record, and it is not of a repository of the project here: nothing is done to it. */
export const foreignPullRequest = (prUrl: string): SpecRecordError => new SpecRecordError('foreign-pull-request', `The pull request ${prUrl} is not of a repository of this project: nothing is read, merged or closed there.`, [prUrl])
export function refuse(code: SpecRecordErrorCode, message: string, details?: string[]): never { throw new SpecRecordError(code, message, details) }

export function clean(value: unknown, limit: number, what: string): string {
  if (typeof value !== 'string') refuse('missing-field', `${what} must be text`)
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim()
  if (text.length > limit) refuse('too-long', `${what} is longer than ${limit} characters`)
  return text
}
export function cleanList(value: unknown, what: string, limit: number = SPEC_LIMITS.list): string[] {
  if (value === undefined) return []
  // One line alone is a list of one.
  const list = typeof value === 'string' ? [value] : value
  if (!Array.isArray(list)) refuse('missing-field', `${what} must be a list of lines`)
  const items = list.map(item => clean(item, SPEC_LIMITS.line, what)).filter(Boolean)
  if (items.length > limit) refuse('too-many', `${what} has more than ${limit} entries`)
  return [...new Set(items)]
}
export function touch(record: SpecRecord, now: string, patch: Partial<SpecRecord>): SpecRecord { return { ...record, ...patch, updatedAt: now } }
export function nextId(record: SpecRecord, letter: keyof SpecRecord['counters']): { id: string; counters: SpecRecord['counters'] } {
  const value = record.counters[letter] + 1
  return { id: letter + value, counters: { ...record.counters, [letter]: value } }
}

/** A new Intent: nothing is defined yet. */
export function newIntent(id: number, now: string, seed: { title?: string; conversationId?: string } = {}): SpecRecord {
  return { schemaVersion: SPEC_RECORD_SCHEMA_VERSION, id, state: 'intent', title: seed.title ? clean(seed.title, SPEC_LIMITS.title, 'The title') : '', problem: '', outcome: '', criteria: [], constraints: [], outOfScope: [],
    openQuestions: [], marks: [], decisions: [], amendments: [], proofs: [], findings: [], reviews: [], rules: {}, ruleChanges: [],
    ...(seed.conversationId ? { conversationId: seed.conversationId } : {}), counters: { C: 0, D: 0, A: 0, R: 0, M: 0 }, createdAt: now, updatedAt: now }
}

export function activeCriteria(record: Pick<SpecRecord, 'criteria'>): SpecCriterion[] { return record.criteria.filter(criterion => !criterion.retiredBy) }
/** The criteria that nothing shows to be met. `notAccepted`: those whose proof does not run on this computer, which are unproven here. */
export function unprovenCriteria(record: Pick<SpecRecord, 'criteria' | 'proofs'>, notAccepted: readonly string[] = []): string[] {
  return activeCriteria(record).map(criterion => criterion.id).filter(id => notAccepted.includes(id) || !record.proofs.some(proof => proof.criterionId === id))
}
function criterionOf(record: Pick<SpecRecord, 'criteria'>, id: string): SpecCriterion | undefined { return record.criteria.find(criterion => criterion.id === id) }

export interface IntentInput {
  title?: string
  problem?: string
  outcome?: string
  /** The whole list as it should stand. An entry with an `id` keeps that criterion; one without is new. */
  criteria?: Array<{ id?: string; text: string; kind?: CriterionKind; /** How it will be shown; null takes it out, absent leaves it as it is. */ shown?: string | null; /** Reader's marks this new or reworded criterion answers. */ answers?: string[] }>
  constraints?: string[]
  outOfScope?: string[]
  repositoryIds?: string[]
  /** The repositories the work changes, by name or id: resolved to `repositoryIds` against the project's (see `resolveRepositories`). */
  repositories?: unknown
  openQuestions?: SpecQuestion[]
}

// Whoever writes an Intent (the agent of a mission, another agent over MCP, the screen)
// never has to fight the form: a criterion or an open question is read as a sentence or
// as an object that carries it, and a refusal for the form says how to send it.
const QUESTION_FORM = 'An open question is sent as a sentence, or as { question, options?: [{ text, recommended?: true, criteria?, drop?, outcome?, seeing? }], changes?, answer?, delegated? }.'
const CRITERION_FORM = 'A criterion is sent as a sentence, or as { id?, text, shown?, kind?: checkable | judgement, answers?: [reader\'s mark ids it answers] }.'
export const fields = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
function readQuestion(written: unknown): SpecQuestion {
  if (typeof written === 'string') return { question: clean(written, SPEC_LIMITS.line, 'An open question') }
  const item = fields(written)
  const asked = item ? item.question ?? item.text : undefined
  if (!item || typeof asked !== 'string') refuse('missing-field', QUESTION_FORM)
  const question = clean(asked, SPEC_LIMITS.line, 'An open question')
  const answer = item.answer === undefined || item.answer === null ? '' : clean(item.answer, SPEC_LIMITS.text, 'An answer')
  const options = readOptions(item.options), changes = item.changes === undefined || item.changes === null ? '' : clean(item.changes, SPEC_LIMITS.changes, 'What an answer changes')
  return { question, ...(answer ? { answer } : {}), ...(item.delegated === true && !answer ? { delegated: true } : {}), ...(options.length ? { options } : {}), ...(changes ? { changes } : {}) }
}
/** The options of a question. One alone leaves nothing to choose: the question is then as good as without them. */
function readOptions(written: unknown): QuestionOption[] {
  if (written === undefined || written === null) return []
  if (!Array.isArray(written)) refuse('missing-field', QUESTION_FORM)
  if (written.length > SPEC_LIMITS.options) refuse('too-many', `A question has at most ${SPEC_LIMITS.options} options`)
  const options: QuestionOption[] = []
  for (const entry of written) {
    const item = typeof entry === 'string' ? { text: entry } : fields(entry)
    if (!item) refuse('missing-field', QUESTION_FORM)
    const text = clean(item.text, SPEC_LIMITS.option, 'An option')
    if (!text || options.some(option => option.text === text)) continue
    const recommended = (item as { recommended?: unknown }).recommended === true && !options.some(option => option.recommended)
    options.push({ text, ...(recommended ? { recommended: true as const } : {}), ...readChanges(item) })
  }
  return options.length > 1 ? options : []
}
export const readCareful = (written: unknown): string => clean(written ?? '', SPEC_LIMITS.careful, 'What to be careful with')
/** What choosing something changes. Only what it says is there. */
export function readChanges(item: { criteria?: unknown; drop?: unknown; outcome?: unknown; seeing?: unknown; careful?: unknown }): ChoiceChanges {
  const criteria = readPrepared(item.criteria), drop = cleanList(item.drop ?? undefined, 'What goes with a choice'), careful = readCareful(item.careful)
  const outcome = clean(item.outcome ?? '', SPEC_LIMITS.text, 'The outcome'), seeing = clean(item.seeing ?? '', SPEC_LIMITS.seeing, 'How the person will see it')
  return { ...(criteria.length ? { criteria } : {}), ...(drop.length ? { drop } : {}), ...(outcome ? { outcome } : {}), ...(seeing ? { seeing } : {}), ...(careful ? { careful } : {}) }
}
/** The criteria that choosing something writes. Of one that is worded twice, the last wording. */
export function readPrepared(written: unknown): PreparedCriterion[] {
  if (written === undefined || written === null) return []
  const list = typeof written === 'string' ? [written] : written
  if (!Array.isArray(list)) refuse('missing-field', CRITERION_FORM)
  if (list.length > SPEC_LIMITS.prepared) refuse('too-many', `A choice writes at most ${SPEC_LIMITS.prepared} criteria`)
  return list.map(readCriterion).map(item => {
    const shown = readShown(item.shown)
    return { ...(item.id ? { id: item.id } : {}), text: clean(item.text, SPEC_LIMITS.criterion, 'A criterion'), ...(item.kind === 'judgement' ? { kind: 'judgement' as const } : {}), ...(shown ? { shown } : {}) }
  }).filter((item, at, all) => item.text && !all.slice(at + 1).some(later => item.id && later.id === item.id))
}
/** How a criterion will be shown, as it was sent: undefined when it was not, empty when it is taken out. */
export function readShown(written: unknown): string | undefined { return written === undefined ? undefined : written === null ? '' : clean(written, SPEC_LIMITS.shown, 'How a criterion is shown') }
/** A question sent again keeps what only Specrails writes in it while its answer is the same one, and its options unless others are sent. */
function askedAgain(known: SpecQuestion | undefined, sent: SpecQuestion): SpecQuestion {
  if (!known) return sent
  const { answer, delegated, settledBy, wrote, took, said, ...asked } = known
  const same = (sent.answer ?? '') === (answer ?? '') && Boolean(sent.delegated) === Boolean(delegated)
  return { ...asked, ...sent, ...(same ? { ...(settledBy ? { settledBy } : {}), ...(wrote ? { wrote } : {}), ...(took ? { took } : {}), ...(said ? { said } : {}) } : {}) }
}
function readCriterion(written: unknown): { id?: string; text: string; kind?: unknown; shown?: unknown; answers?: string[] } {
  if (typeof written === 'string') return { text: written }
  const item = fields(written)
  if (!item || typeof item.text !== 'string') refuse('missing-field', CRITERION_FORM)
  const answers = item.answers === undefined ? undefined : (Array.isArray(item.answers) ? item.answers : [item.answers]).filter((id): id is string => typeof id === 'string' && Boolean(id.trim())).map(id => id.trim())
  return { ...(typeof item.id === 'string' && item.id ? { id: item.id } : {}), text: item.text, kind: item.kind, ...(item.shown === undefined ? {} : { shown: item.shown }), ...(answers?.length ? { answers } : {}) }
}

/**
 * Settles the reader's marks a criterion answers. Only a criterion this change adds or rewords
 * answers one: its wording waits for the person, so a mark never goes without them seeing the
 * criterion it went into. An unchanged criterion that already covers a mark is the person's to
 * judge: they dismiss the mark.
 */
function answerMarks(marks: ReaderMark[], answers: readonly string[] | undefined, criterionId: string, written: boolean): ReaderMark[] {
  if (!answers?.length) return marks
  for (const id of answers) if (!marks.some(mark => mark.id === id)) refuse('unknown-mark', `There is no mark ${id}`)
  if (!written) refuse('invalid-state', `${criterionId} is not changed here, so it answers no mark: add or reword a criterion for ${answers.join(', ')}, or leave the mark to the person, who can dismiss it.`)
  return marks.map(mark => answers.includes(mark.id) && mark.state === 'open' ? { ...mark, state: 'resolved' as const, answeredBy: criterionId } : mark)
}

/**
 * A criterion with another wording or kind. An agent's costs it the person's acceptance, and `before` keeps what they
 * had: sent back as it was, it is accepted again. How it will be shown is not what they accept, so alone it costs nothing.
 */
export function rewordCriterion(existing: SpecCriterion, given: { text: string; kind?: CriterionKind; shown?: string }, by: SpecActor): SpecCriterion {
  const { shown: _shown, before: _before, ...bare } = existing
  const shown = given.shown ?? existing.shown, kind = given.kind ?? existing.kind, had = shown ? { shown } : {}
  if (existing.text === given.text && existing.kind === kind) return given.shown === undefined ? existing : { ...bare, ...had, ...(existing.before === undefined ? {} : { before: existing.before }) }
  if (by === 'person') return { ...bare, text: given.text, kind, accepted: true, proposedBy: by, ...had }
  const before = existing.before ?? (existing.accepted || existing.proposedBy === 'person' ? existing.text : undefined)
  if (before === given.text && existing.kind === kind) return { ...bare, text: given.text, kind, accepted: true, proposedBy: by, ...had }
  return { ...bare, text: given.text, kind, accepted: false, proposedBy: by, ...had, ...(before === undefined || before === given.text ? {} : { before }) }
}

/**
 * Presents or corrects an Intent. Only what `input` names changes. A criterion the
 * agent words is not accepted until the person accepts it; one whose text changes
 * loses its acceptance (unless the person wrote the change) and the reader's marks on it.
 */
export function proposeIntent(record: SpecRecord, input: IntentInput, by: SpecActor, now: string): SpecRecord {
  if (record.state !== 'intent') refuse('not-an-intent', 'This Spec is already saved: its criteria change only through an amendment.')
  let next: SpecRecord = { ...record }
  if (input.title !== undefined) next.title = clean(input.title, SPEC_LIMITS.title, 'The title')
  if (input.problem !== undefined) next.problem = clean(input.problem, SPEC_LIMITS.text, 'The problem')
  if (input.outcome !== undefined) next.outcome = clean(input.outcome, SPEC_LIMITS.text, 'The outcome')
  if (input.constraints !== undefined) next.constraints = cleanList(input.constraints, 'The constraints')
  if (input.outOfScope !== undefined) next.outOfScope = cleanList(input.outOfScope, 'What is out of scope')
  if (input.repositoryIds !== undefined) next.repositoryIds = cleanList(input.repositoryIds, 'The repositories')
  if (input.openQuestions !== undefined) {
    const asked: unknown = typeof input.openQuestions === 'string' ? [input.openQuestions] : input.openQuestions
    if (!Array.isArray(asked)) refuse('missing-field', `The open questions must be a list. ${QUESTION_FORM}`)
    if (asked.length > SPEC_LIMITS.questions) refuse('too-many', `There can be at most ${SPEC_LIMITS.questions} open questions`)
    next.openQuestions = asked.map(readQuestion).filter(item => item.question).map(item => askedAgain(record.openQuestions.find(known => known.question === item.question), item))
  }
  if (input.criteria !== undefined) {
    const list: unknown = typeof input.criteria === 'string' ? [input.criteria] : input.criteria
    if (!Array.isArray(list)) refuse('missing-field', `The criteria must be a list. ${CRITERION_FORM}`)
    if (list.length > SPEC_LIMITS.criteria) refuse('too-many', `A Spec can have at most ${SPEC_LIMITS.criteria} criteria`)
    const criteria: SpecCriterion[] = []
    let marks = next.marks
    const entries = list.map(readCriterion)
    // The criteria some entry already stands for: named by its id, or taken below by its wording.
    const taken = new Set(entries.flatMap(entry => entry.id ? [entry.id] : []))
    for (const entry of entries) {
      const text = clean(entry.text, SPEC_LIMITS.criterion, 'A criterion')
      if (!text) continue
      const kind: CriterionKind = entry.kind === 'judgement' ? 'judgement' : 'checkable'
      const shown = readShown(entry.shown)
      // An entry without an id that repeats a criterion word for word is that criterion:
      // sending the whole list again never costs it its id or the person's acceptance.
      const existing = entry.id ? next.criteria.find(criterion => criterion.id === entry.id) : next.criteria.find(criterion => criterion.text === text && !taken.has(criterion.id))
      if (entry.id && !existing) refuse('unknown-criterion', `There is no criterion ${entry.id}`)
      if (existing) {
        taken.add(existing.id)
        criteria.push(rewordCriterion(existing, { text, ...(entry.kind === undefined ? {} : { kind }), ...(shown === undefined ? {} : { shown }) }, by))
        if (existing.text !== text) marks = marks.map(mark => mark.criterionId === existing.id && mark.state === 'open' ? { ...mark, state: 'resolved' as const } : mark)
        marks = answerMarks(marks, entry.answers, existing.id, existing.text !== text || (shown !== undefined && shown !== (existing.shown ?? '')))
        continue
      }
      const issued = nextId(next, 'C')
      next = { ...next, counters: issued.counters }
      criteria.push({ id: issued.id, text, kind, accepted: by === 'person', proposedBy: by, ...(shown ? { shown } : {}) })
      marks = answerMarks(marks, entry.answers, issued.id, true)
    }
    // A criterion left out of the list is dropped while this is still an Intent; its id is not reused.
    const kept = new Set(criteria.map(criterion => criterion.id))
    next.criteria = criteria
    next.marks = marks.map(mark => mark.criterionId && !kept.has(mark.criterionId) && mark.state === 'open' ? { ...mark, state: 'resolved' as const } : mark)
  }
  return touch(next, now, {})
}

const ITEM_FORM = 'One part of an Intent is sent as { criterion: "C1", text?, kind?, answers? } or { criterion: "C1", remove: true } to change or drop a criterion, { text, kind?, answers? } to add one (answers: the reader\'s marks it answers), or { question: <its position, from 0>, answer } or { question, delegated: true } to settle an open question.'
/**
 * Changes one part of an Intent and leaves every other part exactly as it is written.
 * For a caller that holds only a rendering of the rest (a phone reads the texts with the
 * machine's paths taken out): sending the whole list back would write that rendering.
 */
export function changeIntentItem(record: SpecRecord, change: unknown, by: SpecActor, now: string): SpecRecord {
  if (record.state !== 'intent') refuse('not-an-intent', 'This Spec is already saved: its criteria change only through an amendment.')
  const item = fields(change)
  if (!item) refuse('missing-field', ITEM_FORM)
  if (item.question !== undefined) {
    const index = item.question
    if (typeof index !== 'number' || !Number.isInteger(index) || !record.openQuestions[index]) refuse('missing-field', `There is no open question at position ${String(index)}. ${ITEM_FORM}`)
    const openQuestions = record.openQuestions.map((question, position) => {
      if (position !== index) return question
      const { answer: _answer, delegated: _delegated, ...asked } = question
      return { ...asked, ...(typeof item.answer === 'string' && item.answer.trim() ? { answer: item.answer } : item.delegated === true ? { delegated: true } : {}) }
    })
    return proposeIntent(record, { openQuestions }, by, now)
  }
  const kept = activeCriteria(record).map(criterion => ({ id: criterion.id, text: criterion.text }))
  if (typeof item.criterion === 'string' && item.criterion) {
    const id = item.criterion
    if (!kept.some(criterion => criterion.id === id)) refuse('unknown-criterion', `There is no criterion ${id}`)
    if (item.remove === true) return proposeIntent(record, { criteria: kept.filter(criterion => criterion.id !== id) }, by, now)
    if (item.text === undefined && item.kind === undefined) refuse('missing-field', ITEM_FORM)
    const kind = item.kind === 'judgement' || item.kind === 'checkable' ? item.kind : undefined
    return proposeIntent(record, { criteria: kept.map(criterion => criterion.id !== id ? criterion : { id, text: typeof item.text === 'string' ? item.text : criterion.text, ...(kind ? { kind } : {}), ...(item.answers !== undefined ? { answers: item.answers as string[] } : {}) }) }, by, now)
  }
  if (typeof item.text === 'string' && item.text.trim()) {
    return proposeIntent(record, { criteria: [...kept, { text: item.text, ...(item.kind === 'judgement' ? { kind: 'judgement' as const } : {}), ...(item.answers !== undefined ? { answers: item.answers as string[] } : {}) }] }, by, now)
  }
  refuse('missing-field', ITEM_FORM)
}

/** The person accepts the wording of some criteria (all of them when `ids` is omitted). */
export function acceptCriteria(record: SpecRecord, ids: readonly string[] | undefined, now: string): SpecRecord {
  if (record.state !== 'intent') refuse('not-an-intent', 'Criteria are accepted while the Spec is still an Intent.')
  for (const id of ids ?? []) if (!criterionOf(record, id)) refuse('unknown-criterion', `There is no criterion ${id}`)
  return touch(record, now, { criteria: record.criteria.map(criterion => {
    if (ids !== undefined && !ids.includes(criterion.id)) return criterion
    const { before: _before, ...rest } = criterion
    return { ...rest, accepted: true }
  }) })
}

/** What code alone can tell is missing before an Intent can be saved. Empty: nothing. */
/** A repository of the project a Spec can be built in (a Git one), by its id and the name people and agents use. */
export interface BuildableRepository { id: string; name: string }

/** Whether a Spec has to say which repositories it is built in: the project has more than one it can build in. */
export const repositoriesToName = (repositories: readonly BuildableRepository[] | undefined): boolean => (repositories?.length ?? 0) > 1

/**
 * The repositories named (by id or by name, in any case) as the project's ids, in the order given. A name the project
 * does not have is refused with the ones it has: the agent and the person name them, Specrails never guesses.
 */
export function resolveRepositories(named: unknown, repositories: readonly BuildableRepository[]): string[] {
  const list = Array.isArray(named) ? named : typeof named === 'string' ? [named] : refuse('missing-field', 'The repositories are a list of names.')
  const ids = list.map(item => {
    const wanted = String(item).trim().toLowerCase()
    const found = repositories.find(repository => repository.id.toLowerCase() === wanted || repository.name.toLowerCase() === wanted)
    if (!found) refuse('not-a-repository', `This project has no repository "${String(item)}" to build in: ${repositories.map(repository => repository.name).join(', ') || 'none'}.`)
    return found.id
  })
  return [...new Set(ids)]
}

/** The person sets the repositories of a Spec that has not started: once it has, its checkouts are cut. */
export function setRepositories(record: SpecRecord, repositoryIds: string[], now: string): SpecRecord {
  if (record.state !== 'intent' && record.state !== 'saved') refuse('invalid-state', 'The repositories of a Spec are fixed once its work has started.')
  if (!repositoryIds.length) refuse('missing-field', 'A Spec is built in at least one repository.')
  return touch(record, now, { repositoryIds })
}

/** What code alone says is missing; `repositories`: the project's, when it has to be told which ones the Spec is built in. */
export function mechanicalProblems(record: SpecRecord, repositories?: readonly BuildableRepository[]): string[] {
  const problems: string[] = []
  if (!record.title) problems.push('It has no title.')
  if (!record.problem) problems.push('It does not say what problem it solves.')
  if (!record.outcome) problems.push('It does not say what will be true when it is done.')
  const criteria = activeCriteria(record)
  if (!criteria.length) problems.push('It has no acceptance criterion: at least one is needed.')
  const pending = criteria.filter(criterion => !criterion.accepted).map(criterion => criterion.id)
  if (pending.length) problems.push(`The person has not accepted ${pending.join(', ')}.`)
  const unanswered = record.openQuestions.filter(item => !item.answer && !item.delegated)
  if (unanswered.length) problems.push(`${unanswered.length} open question${unanswered.length === 1 ? ' is' : 's are'} neither answered nor delegated.`)
  // A project with several repositories: the Spec says which ones its work changes.
  if (repositories && repositoriesToName(repositories) && !record.repositoryIds?.length) {
    problems.push(`It does not say which repositories it changes: name them in repositories (${repositories.map(repository => repository.name).join(', ')}).`)
  }
  return problems
}

// ── What can be chosen in an Intent ────────────────────────────────────────────────────────

const didSomething = ({ wrote, took }: ChoiceDid): boolean => Boolean(wrote?.length || took)
/** Every choice that stands and changed something: the answer to a question, or a decision that was turned over. */
export const choicesOf = (record: SpecRecord): ChoiceDid[] => [...record.openQuestions, ...record.decisions.flatMap(item => item.turned ?? [])].filter(didSomething)
const forgetting = <T extends ChoiceDid>({ wrote: _wrote, took: _took, ...rest }: T): Omit<T, keyof ChoiceDid> => rest
/** Changes what the choices of the record keep of what they did. */
export function mapChoices(record: SpecRecord, change: (did: ChoiceDid) => ChoiceDid): SpecRecord {
  const changed = <T extends ChoiceDid>(choice: T): T => {
    if (!didSomething(choice)) return choice
    const { wrote, took = {} } = change({ wrote: choice.wrote, took: choice.took }), left = Object.entries(took).filter(([, what]) => Array.isArray(what) ? what.length : what)
    return { ...forgetting(choice), ...(wrote?.length ? { wrote } : {}), ...(left.length ? { took: Object.fromEntries(left) } : {}) } as T
  }
  return { ...record, openQuestions: record.openQuestions.map(changed), decisions: record.decisions.map(item => item.turned ? { ...item, turned: changed(item.turned) } : item) }
}
/** What comes back is in its place among the ones that are there, counting the ones that other choices keep out. */
function putBack<T extends { id: string }>(list: T[], back: ReadonlyArray<Gone<T>> = [], out: ReadonlyArray<Gone<T>>): T[] {
  const isIn = (items: readonly T[], { id }: T): boolean => items.some(item => item.id === id)
  const all = [...back, ...out].sort((one, other) => one.place - other.place).reduce((items, { place, was }) => isIn(items, was) ? items : [...items.slice(0, place), was, ...items.slice(place)], list)
  return all.filter(item => isIn(list, item) || back.some(({ was }) => was.id === item.id))
}
/**
 * Puts back what a choice did, except what somebody worded again since. A later choice that went over it goes on from what
 * was there before it.
 */
export function takeBack(record: SpecRecord, { wrote = [], took = {} }: ChoiceDid): SpecRecord {
  if (!didSomething({ wrote, took: Object.keys(took).length ? took : undefined })) return record
  const mine = (id: string, text: string | undefined): WrittenCriterion | undefined => wrote.find(item => item.id === id && item.text === text)
  const over = (later: SaidOtherwise | undefined, earlier: SaidOtherwise | undefined): SaidOtherwise | undefined => later && earlier && later !== earlier && later.was === earlier.is ? { ...later, was: earlier.was } : later
  const next = mapChoices(record, other => ({
    wrote: other.wrote?.map(item => {
      const below = wrote.includes(item) ? undefined : mine(item.id, item.before?.text), { before: _before, ...rest } = item
      return below ? { ...rest, ...(below.before ? { before: below.before } : {}) } : item
    }),
    took: other.took && {
      ...other.took, outcome: over(other.took.outcome, took.outcome), seeing: over(other.took.seeing, took.seeing),
      criteria: other.took.criteria?.flatMap(gone => { const below = mine(gone.was.id, gone.was.text); return !below ? [gone] : below.before ? [{ ...gone, was: { id: gone.was.id, ...below.before } }] : [] }),
    },
  }))
  const { seeing, ...rest } = next, seen = took.seeing && took.seeing.is === (seeing ?? '') ? took.seeing.was : seeing
  const others = choicesOf(record).flatMap(other => other.took && other.took !== took ? [other.took] : [])
  return {
    ...rest, ...(seen ? { seeing: seen } : {}), ...(took.outcome?.is === next.outcome ? { outcome: took.outcome!.was } : {}),
    criteria: putBack(next.criteria.flatMap(criterion => {
      const written = mine(criterion.id, criterion.text)
      return !written ? [criterion] : written.before ? [{ id: criterion.id, ...written.before }] : []
    }), took.criteria, others.flatMap(({ criteria = [] }) => criteria)),
    decisions: putBack(next.decisions, took.decisions, others.flatMap(({ decisions = [] }) => decisions)),
    marks: next.marks.map(mark => took.marks?.includes(mark.id) && mark.state === 'resolved' && !mark.answeredBy && !mark.settled ? { ...mark, state: 'open' as const } : mark),
  }
}
/** The Intent with nothing of what the choices did, and each of them where it is. */
export function withoutChoices(record: SpecRecord): SpecRecord {
  let next = record
  for (const [index, choice] of record.openQuestions.entries()) if (didSomething(choice)) {
    next = takeBack(next, next.openQuestions[index]!)
    next = { ...next, openQuestions: next.openQuestions.map((item, position) => position === index ? forgetting(item) : item) }
  }
  for (const { id, turned } of record.decisions) if (turned && didSomething(turned)) {
    next = takeBack(next, next.decisions.find(item => item.id === id)!.turned!)
    next = { ...next, decisions: next.decisions.map(item => item.id === id && item.turned ? { ...item, turned: forgetting(item.turned) } : item) }
  }
  return next
}

/** What tells a way of a question or a decision from its other ways: no text of an Intent holds it. */
const OF = '\u001f'
export const optionWay = (question: string, way: string): string => question + OF + way
export const decisionWay = (id: string, turned?: string): string => turned === undefined ? id : id + OF + turned
/** What a yes would take in a question: the answer it has, or the recommended one while nobody has touched it. */
const standingIn = (item: SpecQuestion): string | undefined => item.answer ?? (item.delegated ? undefined : item.options?.find(option => option.recommended)?.text)
/** The way that stands in each question and decision. `isTheirs`: the person chose it or wrote it. */
function waysThatStand(record: SpecRecord): Array<{ way: string; isTheirs: boolean }> {
  return [
    ...record.openQuestions.flatMap(item => { const way = standingIn(item); return way === undefined ? [] : [{ way: optionWay(item.question, way), isTheirs: item.settledBy === 'person' }] }),
    ...record.decisions.filter(item => item.defining).map(item => ({ way: decisionWay(item.id, item.turned && item.text), isTheirs: isAskedByThem(item) })),
  ]
}
/** A way that was not taken, and what taking it would change. The reader says by its name whether the Intent would still hold. `redraws`: the outcome is another one with it. */
export interface OtherWay { name: string; way: string; text: string; changes: ChoiceChanges; redraws: boolean }
export function otherWays(record: SpecRecord): OtherWay[] {
  return [
    ...record.openQuestions.flatMap((item, at) => {
      const stands = item.options?.find(option => option.text === standingIn(item))
      return (item.options ?? []).flatMap((option, index) => option === stands ? [] : [{ name: `Q${at + 1}.${index + 1}`, way: optionWay(item.question, option.text), text: option.text, changes: option, redraws: option.outcome !== stands?.outcome }])
    }),
    ...record.decisions.filter(item => item.defining).flatMap(({ id, text, turned, otherwise }) => turned ? [{ name: id, way: decisionWay(id), text: turned.text, changes: {}, redraws: text === otherwise?.text && otherwise.outcome !== undefined }]
      : otherwise ? [{ name: id, way: decisionWay(id, otherwise.text), text: otherwise.text, changes: otherwise, redraws: otherwise.outcome !== undefined }] : []),
  ]
}
/**
 * The Intent with its sketch, or without one. It draws the outcome that stands, and no reader sees its page: whatever was
 * said of a way with another outcome, the sketch is not of that one.
 */
export function withSketch(record: SpecRecord, sketch: SpecRecord['sketch'] | null): SpecRecord {
  const { sketch: _before, ...rest } = record, seen = record.readerSeen
  if (!sketch) return rest
  const redrawn = otherWays(record).flatMap(({ way, redraws }) => redraws ? [way] : [])
  return { ...rest, sketch, ...(seen?.whole ? { readerSeen: { ...seen, whole: seen.whole.filter(way => !redrawn.includes(way)) } } : {}) }
}
/** The ways that stand and nobody has read with the rest of the Intent: what they change of it may not be written yet. */
export function unwrittenWays(record: SpecRecord): string[] {
  const whole = record.readerSeen?.whole
  return whole ? waysThatStand(record).flatMap(({ way }) => whole.includes(way) ? [] : [way]) : []
}

export interface ReaderFinding { about: ReaderMark['about']; criterionId?: string; text: string; suggestion?: string; who?: MarkAnswerer; /** What the person would choose between, when only they can say it. */ options?: string[] }
/**
 * What the reader has to look at now. The first pass is complete; afterwards only
 * the criteria whose wording changed, and the body when it changed: what was already
 * fine stays fine.
 */
export function readerScope(record: SpecRecord, hash: (text: string) => string): { full: boolean; body: boolean; criteria: string[] } {
  const seen = record.readerSeen
  if (!seen) return { full: true, body: true, criteria: activeCriteria(record).map(criterion => criterion.id) }
  const chosen = chosenCriteria(record)
  return { full: false, body: !isBodyRead(record, hash) || unwrittenWays(record).length > 0, criteria: activeCriteria(record).filter(criterion => !chosen.get(criterion.id)?.read && seen.criteria[criterion.id] !== hash(criterionText(criterion))).map(criterion => criterion.id) }
}
function isBodyRead(record: SpecRecord, hash: (text: string) => string): boolean {
  // Nothing new to read: a question that was read open and is left to the agent, or one the reader itself asked and nobody has answered.
  const asked = record.openQuestions, open = asked.map(({ delegated: _delegated, ...item }) => item)
  const itsOwn = (item: SpecQuestion): boolean => !item.answer && isAskedByReader(record, item)
  const asRead = [asked, open].flatMap(questions => [questions, questions.filter(item => !itsOwn(item))])
  return asRead.some(openQuestions => hash(bodyText({ ...record, openQuestions })) === record.readerSeen?.body)
}
/** Whether a question is as the reader asked it: nobody has given it other answers to choose from. */
const isAskedByReader = (record: SpecRecord, { question, options }: SpecQuestion): boolean => record.marks.some(mark => mark.about === 'question' && mark.text === question && (options ?? []).map(option => option.text).join('\n') === (mark.options ?? []).join('\n'))
const criterionText = (criterion: SpecCriterion): string => [criterion.kind, criterion.text, ...(criterion.shown ? [criterion.shown] : [])].join('\n')
/**
 * The criteria that say what a choice of the person wrote, `added` when it put them there. `read`: as the option or the
 * decision that carried them says it, which the reader read: choosing between things already read leaves nothing new to read.
 */
function chosenCriteria(record: SpecRecord): Map<string, { added: boolean; read: boolean }> {
  const choices = [
    ...record.openQuestions.map(item => ({ wrote: item.wrote ?? [], offered: (item.options ?? []).flatMap(option => option.criteria ?? []) })),
    ...record.decisions.map(item => ({ wrote: item.turned?.wrote ?? [], offered: item.otherwise?.criteria ?? [] })),
  ]
  return new Map(choices.flatMap(({ wrote, offered }) => wrote.filter(item => criterionOf(record, item.id)?.text === item.text)
    .map(item => [item.id, { added: !item.before, read: offered.some(each => each.text === item.text) }] as const)))
}
/**
 * Everything but the wording of the criteria. Which criteria exist is part of it: adding or
 * dropping one can leave the outcome uncovered, while rewording one only concerns that criterion.
 * What a choice did reads as what the choice says it does (`unwrittenWays` tells which of them are
 * still to be read with the rest), unless it was worded otherwise since.
 */
function bodyText(record: SpecRecord): string {
  const before = withoutChoices(record), decided = before.decisions.filter(decision => decision.defining)
  const offered = [...record.openQuestions.flatMap(item => item.options ?? []), ...record.decisions.flatMap(item => item.otherwise ?? [])]
  const line = (key: 'outcome' | 'seeing'): string => { const was = before[key] ?? '', is = record[key] ?? ''; return was === is || offered.some(changes => changes[key] === is) ? was : `${was}\n${is}` }
  const seeing = line('seeing')
  return [record.title, record.problem, line('outcome'), ...record.constraints, '--', ...record.outOfScope, '--', ...record.openQuestions.map(questionText),
    '--', activeCriteria(before).map(criterion => criterion.id).join(','),
    // Only when there are any: an Intent without them reads as it did before there could be.
    ...(decided.length ? ['--', ...decided.map(decisionText)] : []), ...(seeing ? ['--', seeing] : []), ...(record.completes ? ['--', record.completes] : [])].join('\n')
}
/** What a choice changes, as it reads. One that only writes criteria reads as it did before it could do more. */
function changesText({ criteria, drop, outcome, seeing }: ChoiceChanges): string {
  const prepared = (criteria ?? []).map(item => [item.id ?? '+', item.kind ?? '', item.text, item.shown ?? ''].join('|')).join(';')
  return [prepared, ...(drop ? [`-${drop.join(',')}`] : []), ...(outcome ? [`=${outcome}`] : []), ...(seeing ? [`~${seeing}`] : [])].join(';')
}
/** A question with options reads the same whichever of them is chosen, and when it is left to the agent. */
function questionText(item: SpecQuestion): string {
  if (!item.options) return item.question + '=' + (item.answer ?? (item.delegated ? 'delegated' : ''))
  const typed = item.answer !== undefined && !item.options.some(option => option.text === item.answer) ? item.answer : ''
  return `${item.question}?${item.options.map(option => `${option.text}[${changesText(option)}]`).join('/')}${item.changes ?? ''}=${typed}`
}
/** A decision reads the same when the person takes the other way it offered; not when they write another one. */
function decisionText(item: SpecDecision): string {
  const own = item.turned && item.text !== item.otherwise?.text ? item.text : ''
  return `${item.turned?.text ?? item.text}~${item.turned?.reason ?? item.reason}~${item.otherwise ? `${item.otherwise.text}[${changesText(item.otherwise)}]` : ''}=${own}`
}
type ReaderSeen = NonNullable<SpecRecord['readerSeen']>
/** The Intent as a reader has now seen it: with the ways that stand in it, and `named`, the others it said it holds with. */
function seenByReader(record: SpecRecord, hash: (text: string) => string, now: string, named: readonly string[] = []): ReaderSeen {
  const whole = [...waysThatStand(record).map(({ way }) => way), ...otherWays(record).flatMap(({ name, way, redraws }) => named.includes(name) && !(record.sketch && redraws) ? [way] : [])]
  return { body: hash(bodyText(record)), criteria: Object.fromEntries(activeCriteria(record).map(criterion => [criterion.id, hash(criterionText(criterion))])), fullAt: record.readerSeen?.fullAt ?? now, whole: [...new Set(whole)] }
}
/**
 * The Intent once nobody looks at it any more (`record`: before the questions of its reader were placed in `closed`). What
 * its agent changed after the last look counts as read. Not what the person chose or wrote and nobody has read with the
 * rest; and once more than the wording of a criterion has changed, nobody has said that the ways not taken still hold.
 */
export function seenAtTheEnd(record: SpecRecord, closed: SpecRecord, hash: (text: string) => string, now: string): ReaderSeen {
  const { whole = [] } = record.readerSeen ?? {}, standing = waysThatStand(closed)
  const held = isBodyRead(record, hash) ? whole : whole.filter(way => standing.some(each => each.way === way))
  return { ...seenByReader(closed, hash, now), whole: [...new Set([...held, ...standing.flatMap(({ way, isTheirs }) => isTheirs ? [] : [way])])] }
}
/**
 * Records what the reader said about the scope it was given, and that it has now seen it. `read`: the Intent as it was
 * read, when it may have changed meanwhile. What changed was not read: no mark lands on it, and it is still to be read.
 * `whole`: the names of the other ways (`otherWays`) with which, taken, all of it still holds.
 */
export function applyReaderPass(record: SpecRecord, findings: readonly ReaderFinding[], hash: (text: string) => string, now: string, read: SpecRecord = record, whole: readonly string[] = []): SpecRecord {
  if (record.state !== 'intent') refuse('not-an-intent', 'Only an Intent is read before it is saved.')
  let next = record
  const marks = [...record.marks]
  for (const finding of findings.slice(0, 40)) {
    const about = finding.criterionId ? criterionOf(record, finding.criterionId) : undefined
    if (finding.criterionId && (!about || about.text !== criterionOf(read, finding.criterionId)?.text)) continue
    const text = clean(finding.text, SPEC_LIMITS.line, 'A mark')
    if (!text) continue
    const issued = nextId(next, 'M')
    next = { ...next, counters: issued.counters }
    const suggestion = finding.suggestion ? clean(finding.suggestion, SPEC_LIMITS.criterion, 'A suggestion') : ''
    const options = finding.about === 'question' ? readOptions(finding.options?.slice(0, SPEC_LIMITS.options)).map(option => option.text) : []
    marks.push({ id: issued.id, about: finding.about, ...(finding.criterionId ? { criterionId: finding.criterionId } : {}), text, ...(suggestion ? { suggestion, asWritten: true as const } : {}), state: 'open', at: now, ...(finding.about === 'question' ? { who: finding.who ?? 'builder' } : {}), ...(options.length ? { options } : {}) })
  }
  return touch(next, now, { marks, readerSeen: seenByReader(read, hash, now, whole) })
}
/**
 * The person answers a question the reader asked, or leaves it to the agent (`delegated`). It becomes one of
 * the Intent's open questions, settled, so whoever builds it reads the answer; the mark is resolved by it.
 */
export function answerMark(record: SpecRecord, markId: string, given: { answer?: unknown; delegated?: unknown }, now: string): SpecRecord {
  if (record.state !== 'intent') refuse('not-an-intent', 'Only an Intent is answered: this Spec is already saved.')
  const mark = record.marks.find(item => item.id === markId)
  if (!mark) refuse('unknown-mark', `There is no mark ${markId}`)
  if (mark.about !== 'question') refuse('invalid-state', `Mark ${markId} is not a question: a mark about the criteria is settled by changing them, or set aside.`)
  if (mark.state !== 'open') refuse('invalid-state', `Mark ${markId} is already settled.`)
  const delegated = given.delegated === true
  const answer = delegated ? '' : clean(given.answer, SPEC_LIMITS.text, 'The answer')
  if (!delegated && !answer) refuse('missing-field', 'An answer, or delegated: true to leave it to the agent.')
  if (record.openQuestions.length >= SPEC_LIMITS.questions) refuse('too-long', `An Intent holds at most ${SPEC_LIMITS.questions} open questions.`)
  return touch(record, now, {
    openQuestions: [...record.openQuestions, { question: mark.text, ...(delegated ? { delegated: true } : { answer }) }],
    marks: record.marks.map(item => item.id === markId ? { ...item, state: 'resolved' as const } : item),
  })
}

/** "It is fine as it is": the person dismisses a mark. It stays written in the Spec. */
export function dismissMark(record: SpecRecord, markId: string, now: string): SpecRecord {
  if (!record.marks.some(mark => mark.id === markId)) refuse('unknown-mark', `There is no mark ${markId}`)
  return touch(record, now, { marks: record.marks.map(mark => mark.id === markId && mark.state === 'open' ? { ...mark, state: 'dismissed' as const, dismissedAt: now } : mark) })
}
export function openMarks(record: Pick<SpecRecord, 'marks'>): ReaderMark[] { return record.marks.filter(mark => mark.state === 'open') }

/** The person saves the Intent: from here on it is a Spec. */
export function saveSpec(record: SpecRecord, now: string, repositories?: readonly BuildableRepository[]): SpecRecord {
  if (record.state !== 'intent') refuse('not-an-intent', 'This Spec is already saved.')
  const problems = mechanicalProblems(record, repositories)
  if (problems.length) refuse('not-sufficient', 'The Intent cannot be saved yet.', problems)
  const marks = openMarks(record)
  if (marks.length) refuse('not-sufficient', 'The reader left marks that are neither resolved nor dismissed.', marks.map(mark => `${mark.id}: ${mark.text}`))
  if (!record.readerSeen) refuse('not-sufficient', 'The Intent has not been read by a fresh reader yet.')
  return touch(record, now, { state: 'saved', savedAt: now })
}

function requireSaved(record: SpecRecord): void {
  if (record.state === 'intent') refuse('not-saved', 'This is still an Intent: it has to be saved as a Spec first.')
  if (record.state === 'closed' || record.state === 'discarded') refuse('invalid-state', `The Spec is ${record.state}.`)
}

/** The decisions that hold: one that was replaced stays written, for whoever asks what became of it. */
export const decisionsInForce = <T extends Pick<SpecDecision, 'replacedBy'>>(record: { decisions: readonly T[] }): T[] => record.decisions.filter(item => !item.replacedBy)
/** What was left empty because only the person can give it, and is still to be filled in before anybody sees it. */
export const toFillIn = <T extends Pick<SpecDecision, 'replacedBy' | 'beforePublishing' | 'filledIn'>>(record: { decisions: readonly T[] }): T[] => decisionsInForce(record).filter(item => item.beforePublishing && !item.filledIn)
/** The person says that one of them is filled in, or that it is not after all. */
export function fillIn(record: SpecRecord, id: string, isFilled: boolean, now: string): SpecRecord {
  if (!decisionsInForce(record).some(item => item.id === id && item.beforePublishing)) refuse('unknown-decision', `Nothing was left to fill in under ${id}.`)
  return touch(record, now, { decisions: record.decisions.map(({ filledIn: was, ...item }) => item.id !== id ? { ...item, ...(was ? { filledIn: was } : {}) } : { ...item, ...(isFilled ? { filledIn: was ?? { at: now } } : {}) }) })
}

/**
 * The earlier decisions that something new takes the place of. `theirs`: the person says so, or will before it applies. Without
 * them, what they settled themselves is not touched, nor what they agreed to while they are present to be asked.
 */
function replacing(record: SpecRecord, ids: readonly string[] | undefined, theirs: boolean): string[] {
  return [...new Set(ids ?? [])].map(id => {
    const earlier = record.decisions.find(item => item.id === id)
    if (!earlier) refuse('unknown-decision', `There is no decision ${id}.`)
    if (earlier.replacedBy) refuse('invalid-state', `${id} was already replaced by ${earlier.replacedBy}: name the one that holds.`)
    if (!theirs && (earlier.by === 'person' || earlier.turned)) refuse('person-only', `${id} is the person's own: it changes only with what they write. Keep to it.`)
    if (!theirs && earlier.defining && (record.mode ?? 'live') === 'live') refuse('person-only', `The person agreed to ${id}, and is here: ask them, and send it with what they answer in words.`)
    return id
  })
}
const replaced = (decisions: readonly SpecDecision[], ids: readonly string[], by: string): SpecDecision[] => decisions.map(item => ids.includes(item.id) && !item.replacedBy ? { ...item, replacedBy: by } : item)
/** A decision that is already written takes the place of these too. */
export function replaceDecisions(record: SpecRecord, by: string, ids: readonly string[], theirs: boolean, now: string): SpecRecord {
  const more = replacing(record, ids.filter(id => record.decisions.find(item => item.id === id)?.replacedBy !== by), theirs)
  if (!more.length) return record
  return touch(record, now, { decisions: replaced(record.decisions, more, by).map(item => item.id === by ? { ...item, replaces: [...item.replaces ?? [], ...more] } : item) })
}

export interface DecisionGiven { text: string; reason: string; by: SpecActor; criteria?: string[]; outsideSpec?: boolean; replaces?: string[]; beforePublishing?: boolean; said?: Said }
export function recordDecision(record: SpecRecord, input: DecisionGiven, now: string): { record: SpecRecord; decision: SpecDecision } {
  requireSaved(record)
  const text = clean(input.text, SPEC_LIMITS.text, 'The decision'), reason = clean(input.reason, SPEC_LIMITS.reason, 'The reason')
  if (!text) refuse('missing-field', 'A decision needs to say what was decided.')
  if (!reason) refuse('reason-required', 'A decision needs its reason.')
  if (record.decisions.length >= SPEC_LIMITS.decisions) refuse('too-many', 'This Spec has too many decisions.')
  for (const id of input.criteria ?? []) if (!criterionOf(record, id)) refuse('unknown-criterion', `There is no criterion ${id}`)
  const issued = nextId(record, 'D'), replaces = replacing(record, input.replaces, input.by === 'person')
  const decision: SpecDecision = { id: issued.id, text, reason, at: now, by: input.by, ...(input.criteria?.length ? { criteria: [...new Set(input.criteria)] } : {}), ...(input.outsideSpec ? { outsideSpec: true } : {}),
    ...(replaces.length ? { replaces } : {}), ...(input.said ? { said: input.said } : {}), ...(input.beforePublishing ? { beforePublishing: true } : {}) }
  return { decision, record: touch(record, now, { counters: issued.counters, decisions: [...replaced(record.decisions, replaces, decision.id), decision] }) }
}

function applyAmendment(before: SpecRecord, amendment: SpecAmendment): SpecRecord {
  const shown = amendment.shown ? { shown: amendment.shown } : {}, record = amendment.replaces ? { ...before, decisions: replaced(before.decisions, amendment.replaces, amendment.id) } : before
  if (amendment.change === 'added') return { ...record, criteria: [...record.criteria, { id: amendment.criterionId, text: amendment.after!, kind: amendment.kind ?? 'checkable', accepted: true, proposedBy: amendment.by, ...shown }] }
  if (amendment.change === 'changed') return { ...record, criteria: record.criteria.map(criterion => criterion.id === amendment.criterionId ? { ...criterion, text: amendment.after!, ...(amendment.kind ? { kind: amendment.kind } : {}), ...shown } : criterion),
    // A proof showed the old wording: it has to be shown again.
    proofs: record.proofs.map(proof => proof.criterionId === amendment.criterionId ? { ...proof, passedOn: undefined, passedAt: undefined } : proof) }
  return { ...record, criteria: record.criteria.map(criterion => criterion.id === amendment.criterionId ? { ...criterion, retiredBy: amendment.id } : criterion), proofs: record.proofs.filter(proof => proof.criterionId !== amendment.criterionId) }
}

/**
 * Adds, changes or retires a criterion of a saved Spec. An agent working with the
 * person present only asks (`pending`); alone, or when the person does it, it applies at once.
 */
export function amend(record: SpecRecord, input: { change: AmendmentChange; criterionId?: string; text?: string; kind?: CriterionKind; shown?: string; reason: string; by: SpecActor; said?: Said; replaces?: string[] }, mode: SpecMode, now: string): { record: SpecRecord; amendment: SpecAmendment } {
  requireSaved(record)
  const reason = clean(input.reason, SPEC_LIMITS.reason, 'The reason')
  if (!reason) refuse('reason-required', 'An amendment needs its reason.')
  let next = record
  let criterionId = input.criterionId ?? ''
  const current = criterionId ? criterionOf(record, criterionId) : undefined
  const text = input.text === undefined ? '' : clean(input.text, SPEC_LIMITS.criterion, 'The criterion')
  const shown = input.change === 'retired' ? undefined : readShown(input.shown)
  if (input.change === 'added') {
    if (!text) refuse('missing-field', 'A new criterion needs its text.')
    if (activeCriteria(record).length >= SPEC_LIMITS.criteria) refuse('too-many', `A Spec can have at most ${SPEC_LIMITS.criteria} criteria`)
    const issued = nextId(next, 'C')
    next = { ...next, counters: issued.counters }
    criterionId = issued.id
  } else {
    if (!current || current.retiredBy) refuse('unknown-criterion', `There is no criterion ${criterionId || '(none named)'} to ${input.change === 'changed' ? 'change' : 'retire'}.`)
    if (input.change === 'changed' && !text) refuse('missing-field', 'A changed criterion needs its new text.')
    const pendingRetirements = record.amendments.filter(item => item.state === 'pending' && item.change === 'retired').length
    if (input.change === 'retired' && activeCriteria(record).length - pendingRetirements <= 1) refuse('last-criterion', 'A Spec keeps at least one criterion: this is the last one.')
  }
  const issued = nextId(next, 'A')
  const applies = input.by === 'person' || mode === 'alone', replaces = replacing(record, input.replaces, input.by === 'person' || !applies)
  const amendment: SpecAmendment = { id: issued.id, change: input.change, criterionId, ...(current ? { before: current.text } : {}), ...(input.change !== 'retired' ? { after: text } : {}),
    ...(input.kind ? { kind: input.kind } : {}), ...(shown ? { shown } : {}), reason, at: now, by: input.by, state: applies ? 'applied' : 'pending', ...(applies ? { decidedAt: now } : {}), ...(input.said ? { said: input.said } : {}), ...(replaces.length ? { replaces } : {}) }
  next = { ...next, counters: issued.counters, amendments: [...next.amendments, amendment] }
  return { amendment, record: touch(applies ? applyAmendment(next, amendment) : next, now, {}) }
}

/** The person answers an amendment an agent asked for. */
export function decideAmendment(record: SpecRecord, amendmentId: string, accept: boolean, now: string): SpecRecord {
  const amendment = record.amendments.find(item => item.id === amendmentId)
  if (!amendment) refuse('unknown-amendment', `There is no amendment ${amendmentId}`)
  if (amendment.state !== 'pending') return record
  const decided: SpecAmendment = { ...amendment, state: accept ? 'applied' : 'rejected', decidedAt: now }
  const next = { ...record, amendments: record.amendments.map(item => item.id === amendmentId ? decided : item) }
  return touch(accept ? applyAmendment(next, decided) : next, now, {})
}
export function pendingAmendments(record: Pick<SpecRecord, 'amendments'>): SpecAmendment[] { return record.amendments.filter(item => item.state === 'pending') }

/** Says how a criterion is shown to be met. Replaces an earlier proof of the same criterion. */
export function registerProof(record: SpecRecord, input: { criterionId: string; kind: ProofKind; command?: ProofCommand; artifact?: string; note?: string }, now: string): SpecRecord {
  requireSaved(record)
  const criterion = criterionOf(record, input.criterionId)
  if (!criterion || criterion.retiredBy) refuse('unknown-criterion', `There is no criterion ${input.criterionId}`)
  const note = input.note === undefined ? '' : clean(input.note, SPEC_LIMITS.text, 'The note')
  if (input.kind === 'note') {
    if (criterion.kind !== 'judgement') refuse('proof-mismatch', `${criterion.id} can be checked: it needs a test or an evidence, not a note for the person.`)
    if (!note) refuse('missing-field', 'A note says where to look and what should be seen.')
  } else {
    if (criterion.kind === 'judgement' && input.kind === 'test') refuse('proof-mismatch', `${criterion.id} is for the person to judge: give a note (and an evidence if it helps), not a test.`)
    if (input.kind === 'test' && !input.command) refuse('missing-field', 'A test proof needs the command that runs it.')
    if (input.kind === 'evidence' && !input.command && !input.artifact) refuse('missing-field', 'An evidence needs the command whose output shows it, or a captured file.')
  }
  const command = input.command ? { repositoryId: clean(input.command.repositoryId, 128, 'The repository'), command: clean(input.command.command, 4096, 'The command'), args: (input.command.args ?? []).map(arg => String(arg)), ...(input.command.cwd ? { cwd: clean(input.command.cwd, 4096, 'The directory') } : {}) } : undefined
  if (command && (!command.repositoryId || !command.command)) refuse('missing-field', 'A proof command needs its repository and its executable.')
  const proof: SpecProof = { criterionId: criterion.id, kind: input.kind, ...(command ? { command } : {}), ...(input.artifact ? { artifact: clean(input.artifact, 1024, 'The file') } : {}), ...(note ? { note } : {}), registeredAt: now }
  return touch(record, now, { proofs: [...record.proofs.filter(item => item.criterionId !== criterion.id), proof] })
}
/** Records the content on which the proofs of these criteria passed. */
export function markProofsPassed(record: SpecRecord, criterionIds: readonly string[], candidateHash: string, now: string): SpecRecord {
  return touch(record, now, { proofs: record.proofs.map(proof => criterionIds.includes(proof.criterionId) ? { ...proof, passedOn: candidateHash, passedAt: now } : proof) })
}

const REVIEW_CHECK_ROUNDS = 2
/**
 * What review comes next: one full review, then at most two that only check. A delivery opens one more
 * check: what is put right after it (a finding left open, a failing check) is looked at once more, so a
 * finding that was fixed is closed instead of going out again as open.
 */
export function nextReview(record: Pick<SpecRecord, 'reviews'> & { delivery?: Pick<SpecDelivery, 'deliveredAt'> }): 'full' | 'check' | 'exhausted' {
  const lastFull = record.reviews.map(round => round.kind).lastIndexOf('full')
  if (lastFull === -1) return 'full'
  if (record.reviews.length - 1 - lastFull < REVIEW_CHECK_ROUNDS) return 'check'
  const lastAt = record.reviews[record.reviews.length - 1]!.at
  // A delivery comes after its own review, at the same instant at the earliest.
  return record.delivery?.deliveredAt && record.delivery.deliveredAt >= lastAt ? 'check' : 'exhausted'
}

/** A delivered Spec whose content now is not what went out: there is work to deliver again. */
export function undeliveredChanges(record: Pick<SpecRecord, 'state' | 'delivery'>, candidateHash: string | undefined): boolean {
  return record.state === 'delivered' && !!candidateHash && !!record.delivery?.candidateHash && candidateHash !== record.delivery.candidateHash
}
export function openFindings(record: Pick<SpecRecord, 'findings'>, blockingOnly = false): ReviewFinding[] { return record.findings.filter(finding => finding.state === 'open' && (!blockingOnly || finding.blocking)) }
/** Whoever builds it leaves these as they are, each with why. What blocks is not theirs to leave. */
export function leaveFindings(record: SpecRecord, left: ReadonlyArray<{ id: string; reason: string }>, now: string): SpecRecord {
  const why = new Map(left.map(({ id, reason }) => {
    const finding = record.findings.find(item => item.id === id), said = clean(reason, SPEC_LIMITS.reason, 'The reason')
    if (!finding) refuse('unknown-finding', `There is no finding ${id}`)
    if (finding.state === 'open' && finding.blocking) refuse('invalid-state', `${id} blocks: it is put right, not left.`)
    if (!said) refuse('reason-required', `Leaving ${id} as it is needs its reason.`)
    return [id, said]
  }))
  return why.size ? touch(record, now, { findings: record.findings.map(item => item.state === 'open' && why.has(item.id) ? { ...item, left: why.get(item.id)! } : item) }) : record
}

export interface ReviewInput {
  kind: 'full' | 'check'
  candidateHash: string
  summary: string
  reviewer?: string
  findings: Array<{ blocking: boolean; about: FindingAbout; ref?: string; text: string; file?: string; line?: number; harm?: Harm; quick?: boolean }>
  /** Earlier findings this round found resolved. */
  closed?: string[]
}
/** Stores a review round. Findings stay in the Spec, so a later session takes them up instead of starting again. */
export function applyReview(record: SpecRecord, input: ReviewInput, now: string): { record: SpecRecord; round: ReviewRound } {
  requireSaved(record)
  const number = record.reviews.length + 1
  let next = record
  for (const id of input.closed ?? []) if (!record.findings.some(finding => finding.id === id)) refuse('unknown-finding', `There is no finding ${id}`)
  let findings = record.findings.map(finding => input.closed?.includes(finding.id) && finding.state === 'open' ? { ...finding, state: 'closed' as const, closedIn: number } : finding)
  for (const entry of input.findings) {
    if (findings.length >= SPEC_LIMITS.findings) break
    const text = clean(entry.text, SPEC_LIMITS.text, 'A finding')
    if (!text) continue
    const issued = nextId(next, 'R')
    next = { ...next, counters: issued.counters }
    findings = [...findings, { id: issued.id, blocking: entry.blocking === true || !!entry.harm, about: entry.about, ...(entry.ref ? { ref: clean(entry.ref, 64, 'The reference') } : {}), text,
      ...(entry.file ? { file: clean(entry.file, 1024, 'The file') } : {}), ...(Number.isInteger(entry.line) && entry.line! > 0 ? { line: entry.line } : {}), ...(entry.harm ? { harm: entry.harm } : {}), ...(entry.quick ? { quick: true } : {}), state: 'open', openedIn: number }]
  }
  const round: ReviewRound = { round: number, kind: input.kind, at: now, candidateHash: input.candidateHash, approved: !findings.some(finding => finding.state === 'open' && finding.blocking),
    summary: clean(input.summary, SPEC_LIMITS.text, 'The summary'), ...(input.reviewer ? { reviewer: clean(input.reviewer, 200, 'The reviewer') } : {}) }
  return { round, record: touch(next, now, { findings, reviews: [...record.reviews, round] }) }
}

/** The rules in force for this Spec: the project's, with what the person changed for it. */
export function effectiveRules(defaults: SpecRules, overrides: SpecRuleOverrides): SpecRules {
  return { ...defaults, ...Object.fromEntries(SPEC_RULE_NAMES.filter(name => overrides[name] !== undefined).map(name => [name, overrides[name]])) } as SpecRules
}
function validRule(rule: SpecRuleName, value: unknown): boolean {
  const object = (candidate: unknown): candidate is Record<string, unknown> => !!candidate && typeof candidate === 'object' && !Array.isArray(candidate)
  const texts = (candidate: unknown): boolean => Array.isArray(candidate) && candidate.length <= SPEC_LIMITS.list && candidate.every(item => typeof item === 'string' && item.length <= SPEC_LIMITS.line)
  const limit = (candidate: unknown): boolean => candidate === null || (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0)
  if (rule === 'keepTheBar') return typeof value === 'boolean'
  if (rule === 'machine') return object(value) && typeof value.strict === 'boolean' && texts(value.allow)
  if (rule === 'budget') return object(value) && limit(value.minutes) && limit(value.spendUsd)
  if (rule === 'personOnly') return object(value) && texts(value.provided)
  if (rule === 'noProgress') return value === null || (object(value) && Number.isInteger(value.warnAt) && Number.isInteger(value.stopAt) && (value.warnAt as number) >= 1 && (value.stopAt as number) > (value.warnAt as number))
  return object(value) && Number.isInteger(value.retries) && (value.retries as number) >= 0 && (value.retries as number) <= 10
}
/** A rule value as the person wrote it, or a refusal. */
export function validateRule(rule: string, value: unknown): asserts rule is SpecRuleName {
  if (!SPEC_RULE_NAMES.includes(rule as SpecRuleName)) refuse('unknown-rule', `There is no rule "${rule}"`)
  if (!validRule(rule as SpecRuleName, value)) refuse('invalid-rule', `That is not a valid value for the rule "${rule}"`)
}
/**
 * The person changes a rule for this Spec (`undefined` goes back to the project's).
 * There is deliberately no way for an agent to reach this: callers expose it to the person only.
 */
export function setRule(record: SpecRecord, rule: string, value: unknown, now: string): SpecRecord {
  if (value !== undefined) validateRule(rule, value)
  else if (!SPEC_RULE_NAMES.includes(rule as SpecRuleName)) refuse('unknown-rule', `There is no rule "${rule}"`)
  const name = rule as SpecRuleName
  const rules: SpecRuleOverrides = { ...record.rules }
  if (value === undefined) delete rules[name]
  else (rules as Record<string, unknown>)[name] = value
  return touch(record, now, { rules, ruleChanges: [...record.ruleChanges, { at: now, rule: name, value: value === undefined ? 'project default' : value }].slice(-100) })
}

/** Building starts, or goes on, with the person present (`live`) or without (`alone`). */
export function startBuilding(record: SpecRecord, mode: SpecMode, now: string, conversationId?: string): SpecRecord {
  if (record.state === 'intent') refuse('not-saved', 'An Intent has to be saved as a Spec before it is built.')
  if (record.state === 'closed' || record.state === 'discarded') refuse('invalid-state', `The Spec is ${record.state}.`)
  const { stop: _stop, notStarted: _notStarted, ...rest } = record
  return touch(rest, now, { state: record.state === 'delivered' ? 'delivered' : 'building', mode, ...(conversationId ? { conversationId } : {}) })
}
/** A rail ends without a delivery: which rule stopped it, and why. The work stays where it is. */
export function stopBuilding(record: SpecRecord, stop: Omit<SpecStop, 'at'>, now: string): SpecRecord {
  if (record.state !== 'building' && record.state !== 'delivered') refuse('not-building', 'Nothing is being built for this Spec.')
  const reason = clean(stop.reason, SPEC_LIMITS.reason, 'The reason')
  if (!reason) refuse('reason-required', 'A stop needs its reason.')
  return touch(record, now, { state: record.state === 'delivered' ? 'delivered' : 'stopped', stop: { rule: stop.rule, reason, at: now, ...(stop.code ? { code: stop.code } : {}) } })
}
export function markDelivered(record: SpecRecord, delivery: Omit<SpecDelivery, 'deliveredAt' | 'commits'> & { commit?: string }, now: string): SpecRecord {
  requireSaved(record)
  const { commit, ...rest } = delivery
  const commits = [...(record.delivery?.commits ?? []), ...(commit ? [commit] : [])].slice(-200)
  const { stop: _stop, ...base } = record
  return touch(base, now, { state: 'delivered', delivery: { ...record.delivery, ...rest, deliveredAt: now, commits } })
}
/** The pull request of one repository of a delivery, opened after it. What was delivered, and when, stays as it was. */
export function pullRequestOpened(record: SpecRecord, { repositoryId, branch, prUrl }: { repositoryId: string; branch: string; prUrl: string }, now: string): SpecRecord {
  const { delivery } = record
  if (record.state !== 'delivered' || !delivery) return record
  const isIt = (item: { repositoryId: string; branch: string; prUrl?: string; local?: true }): boolean => item.repositoryId === repositoryId && item.branch === branch && !item.prUrl && !item.local
  if (!delivery.pullRequests?.some(isIt)) return record
  const pullRequests = delivery.pullRequests.map(item => isIt(item) ? { ...item, prUrl } : item), primary = pullRequests[0]?.prUrl
  return touch(record, now, { delivery: { ...delivery, ...(primary ? { prUrl: primary } : {}), pullRequests } })
}
/**
 * The person takes a delivery back (its pull request is closed). The work stays where
 * it is and the Spec waits, stopped, to be taken up again.
 */
export function undoDelivery(record: SpecRecord, reason: string, now: string): SpecRecord {
  if (record.state !== 'delivered' || !record.delivery) refuse('invalid-state', 'This Spec has no delivery to take back.')
  const { delivery: _delivery, ...rest } = record
  return touch(rest, now, { state: 'stopped', stop: { rule: 'person', reason: clean(reason, SPEC_LIMITS.reason, 'The reason') || 'The person took the delivery back.', at: now } })
}
/**
 * Its pull request was closed without being merged: the delivery did not go in. The Spec stops, as if the person had
 * taken it back, so it can be launched again (a new pull request) or discarded instead of waiting forever.
 */
export function pullRequestClosed(record: SpecRecord, now: string): SpecRecord {
  if (record.state !== 'delivered' || !record.delivery) refuse('invalid-state', 'This Spec has no delivery.')
  const { delivery: _delivery, ...rest } = record
  return touch(rest, now, { state: 'stopped', stop: { rule: 'prClosed', reason: 'Its pull request was closed without being merged.', at: now } })
}
/** `merged`: it closes because what it delivered was seen to be merged, and not because somebody closed it. */
export function closeSpec(record: SpecRecord, now: string, merged = false): SpecRecord {
  if (record.state !== 'delivered') refuse('invalid-state', 'Only a delivered Spec can be closed.')
  return touch(record, now, { state: 'closed', ...(merged && record.delivery ? { delivery: { ...record.delivery, merged: true as const } } : {}) })
}
export function discardSpec(record: SpecRecord, now: string): SpecRecord {
  if (record.state === 'closed') refuse('invalid-state', 'A closed Spec cannot be discarded.')
  return touch(record, now, { state: 'discarded' })
}
/** When the person last decided what its agent may have asked them, whichever way they did: that they agree to it, that it is delivered or that it is over. */
export function decidedAt({ agreed, delivery, state, updatedAt }: Pick<SpecRecord, 'agreed' | 'delivery' | 'state' | 'updatedAt'>): string | undefined {
  return [agreed?.at, delivery?.deliveredAt, state === 'closed' || state === 'discarded' ? updatedAt : undefined].filter(at => at !== undefined).sort().pop()
}
/** A discarded Spec is taken up again: saved if it had been, an Intent otherwise. Building it again goes on where its work was, once they ask for it: the yes it had was to a building that they gave up. */
export function restoreSpec(record: SpecRecord, now: string): SpecRecord {
  if (record.state !== 'discarded') refuse('invalid-state', 'Only a discarded Spec can be restored.')
  const { stop: _stop, agreed: _agreed, notStarted: _notStarted, ...rest } = record
  return touch(rest, now, { state: record.savedAt ? 'saved' : 'intent' })
}

export type BoardStatus = 'draft' | 'todo' | 'in_progress' | 'on_review' | 'done' | 'cancelled'
/**
 * A card is moved on the board by hand. A Spec's column follows what happens to it, so
 * only three moves mean something: to cancelled (discard it), to done once it is
 * delivered (close it), and out of cancelled (restore it: back in the column of its work
 * it is stopped again, as it was when it was discarded, for that is what undoing the move
 * asks for). Returns the Spec after the move, the same record when the card is already
 * where its Spec says, or refuses.
 */
export function followCardMove(record: SpecRecord, status: BoardStatus, now: string): SpecRecord {
  if (status === boardStatus(record.state)) return record
  if (status === 'cancelled') return discardSpec(record, now)
  if (record.state === 'discarded') return status === 'in_progress' && record.stop ? touch(record, now, { state: 'stopped' }) : restoreSpec(record, now)
  if (status === 'done') {
    if (record.state !== 'delivered') refuse('invalid-state', 'A Spec is closed once it has been delivered.')
    return closeSpec(record, now)
  }
  refuse('invalid-state', `This card follows its Spec, which is ${record.state}: it is not moved to another column by hand.`)
}

interface VerificationStanding { candidateHash: string; deliverable: boolean; status: string; /** The round of review that read this same content under another name. */ read?: number }
export interface DeliveryGap { kind: 'proof' | 'amendment' | 'verification' | 'review' | 'findings'; text: string; refs?: string[]; /** There is a proof, and its command came from another computer and is not accepted on this one. */ notAccepted?: true; /** Whether this is left is only known on the computer that has its work. */ notKnown?: true }
/** Why these criteria count as unproven here, whatever another computer saw. */
export const notAcceptedText = (criteria: readonly string[]): string => `What proves ${criteria.join(', ')} is a command that was written on another computer and is not accepted on this one, so it does not run here. Register a proof of your own, or let the person accept that command when they launch the Spec here.`
/**
 * What stands between this Spec and a delivery, in the order the gate checks it.
 * `candidateHash` is the content as it is now; `verification` the last result known; `notAccepted` the criteria whose proof this computer does not run.
 */
export function deliveryGaps(record: SpecRecord, candidateHash: string | undefined, verification: VerificationStanding | undefined, notAccepted: readonly string[] = []): DeliveryGap[] {
  const gaps: DeliveryGap[] = []
  const unproven = unprovenCriteria(record)
  if (unproven.length) gaps.push({ kind: 'proof', refs: unproven, text: `${unproven.join(', ')} ${unproven.length === 1 ? 'has' : 'have'} no proof yet.` })
  if (notAccepted.length) gaps.push({ kind: 'proof', refs: [...notAccepted], text: notAcceptedText(notAccepted), notAccepted: true })
  const pending = pendingAmendments(record).map(item => item.id)
  if (pending.length) gaps.push({ kind: 'amendment', refs: pending, text: `${pending.join(', ')} ${pending.length === 1 ? 'is' : 'are'} waiting for the person's answer.` })
  if (!verification || !candidateHash || verification.candidateHash !== candidateHash) gaps.push({ kind: 'verification', text: 'The current content has not been verified.' })
  else if (!verification.deliverable) gaps.push({ kind: 'verification', text: `The last verification of this content did not pass (${verification.status}).` })
  const blocking = openFindings(record, true).map(finding => finding.id)
  const last = record.reviews[record.reviews.length - 1]
  if (blocking.length) gaps.push({ kind: 'findings', refs: blocking, text: `${blocking.join(', ')} ${blocking.length === 1 ? 'is a review finding that blocks' : 'are review findings that block'}.` })
  else if (!last || !candidateHash || (last.candidateHash !== candidateHash && !(verification?.candidateHash === candidateHash && verification.read === last.round))) gaps.push({ kind: 'review', text: last ? 'The content changed since the last review.' : 'It has not been reviewed yet.' })
  return gaps
}
/** The same for one whose work is on another computer: what its record tells, and that only that one knows the rest. */
export function gapsFromAfar(record: SpecRecord): DeliveryGap[] {
  return [
    ...deliveryGaps(record, undefined, undefined).filter(({ kind }) => kind !== 'verification' && (kind !== 'review' || !record.reviews.length)),
    { kind: 'verification', notKnown: true, text: 'Only the computer that builds it knows whether its content is verified and reviewed.' },
  ]
}
/** What nobody else can say of it, by the names that it has in the answer of how a Spec stands. */
export const NOT_KNOWN_FROM_AFAR = ['lastVerification', 'candidateHash', 'undelivered'] as const

/** The board status that shows a Spec's state. */
export function boardStatus(state: SpecState): BoardStatus {
  return state === 'intent' ? 'draft' : state === 'saved' ? 'todo' : state === 'building' || state === 'stopped' ? 'in_progress' : state === 'delivered' ? 'on_review' : state === 'closed' ? 'done' : 'cancelled'
}

/** An Intent out of a card that existed before Specs had criteria: its success signals become wording for the person to accept. */
export function intentFromLegacy(id: number, now: string, legacy: { title: string; description?: string; intent?: { problem?: string; outcome?: string; successSignals?: string[]; constraints?: string[]; openQuestions?: SpecQuestion[] }; nonGoals?: string[]; repositoryIds?: string[] }): SpecRecord {
  const short = (value: string | undefined, limit: number): string => (value ?? '').trim().slice(0, limit)
  const list = (value: readonly string[] | undefined, limit: number): string[] => (value ?? []).map(item => short(item, limit)).filter(Boolean).slice(0, SPEC_LIMITS.list)
  const base = newIntent(id, now, { title: short(legacy.title, SPEC_LIMITS.title) })
  return proposeIntent(base, {
    problem: short(legacy.intent?.problem ?? legacy.description, SPEC_LIMITS.text), outcome: short(legacy.intent?.outcome, SPEC_LIMITS.text),
    criteria: list(legacy.intent?.successSignals, SPEC_LIMITS.criterion).map(text => ({ text })), constraints: list(legacy.intent?.constraints, SPEC_LIMITS.line), outOfScope: list(legacy.nonGoals, SPEC_LIMITS.line),
    ...(legacy.repositoryIds?.length ? { repositoryIds: legacy.repositoryIds } : {}),
    openQuestions: (legacy.intent?.openQuestions ?? []).slice(0, SPEC_LIMITS.questions).map(item => ({ question: short(item.question, SPEC_LIMITS.line), ...(item.answer ? { answer: short(item.answer, SPEC_LIMITS.text) } : {}) })),
  }, 'agent', now)
}
