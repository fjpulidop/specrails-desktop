/**
 * The Intent as the person agrees to it: what they are asked, what was decided for them
 * and how to turn it over, what was found in the project, how it was read, and the one
 * gesture that accepts and saves it.
 *
 * Pure domain, on top of `spec-record.ts`, which never imports it. What the person said
 * (`Said`), what the host saw (commits, pictures, the sketch) and whether they are there
 * are the caller's to know: nothing here is taken from what an agent claims about them.
 */
import {
  SPEC_LIMITS, acceptCriteria, activeCriteria, changeIntentItem, choicesOf, clean, cleanList, decisionWay, fields, isAskedByThem, isForThem, mapChoices, mechanicalProblems, nextId, openMarks, optionWay, proposeIntent,
  readCareful, readChanges, readShown, readerScope, refuse, rewordCriterion, saveSpec, seenAtTheEnd, takeBack, touch, withSketch, withoutChoices,
  type AgreedNext, type AgreedVia, type BuildableRepository, type ChoiceChanges, type ChoiceDid, type IntentInput, type IntentReading, type PreparedCriterion, type ReaderMark, type ReadingFailure, type Said, type SpecActor, type SpecDecision, type SpecFound, type SpecMode, type SpecQuestion, type SpecRecord, type WrittenCriterion,
} from './spec-record'

export const CARD_LIMITS = {
  /** Questions that may wait for the person in what an agent presents. */
  asked: 3,
  decisions: 12, otherwise: 600, places: 12, path: 400, symbol: 200, why: 300, today: 1500, leads: 8, seeing: SPEC_LIMITS.seeing, completes: 600, later: 8, laterLine: 300,
  answer: 600, pictures: 12, sketchNote: 300, sketchBytes: 65_536, careful: 3,
  /** A small change stays one while it has no more than this. */
  smallCriteria: 4, smallQuestions: 2,
} as const

type Hash = (text: string) => string

/** What an agent sends of an Intent, whole or in part. Only what it names changes. */
export interface DefineInput extends Omit<IntentInput, 'openQuestions'> {
  openQuestions?: Array<Omit<SpecQuestion, 'settledBy' | 'said' | keyof ChoiceDid> & { /** Reader's marks it answers. */ answers?: string[] }>
  /** The whole list as it should stand. An entry with the `id`, or the words, of one that exists is that one. `asked`: it is what the person asks for in the words that come with it. */
  decisions?: Array<{ id?: string; text: string; reason: string; asked?: boolean; otherwise?: string | ({ text: string } & ChoiceChanges); answers?: string[] }>
  found?: Omit<SpecFound, 'at' | 'commits'>
  seeing?: string
  completes?: string
  later?: string[]
  /** Reader's marks that what is known already answers, and where. */
  marks?: Array<{ id: string; answer: string; where: string }>
  /** A small change, or not after all. */
  small?: boolean
  careful?: string[]
  /** The lists name only what changes or is new, and the rest stays. Without it, a list is the whole list. */
  keep?: boolean
  /** What goes: the ids of criteria and decisions, the text of questions. The rest stays, as with `keep`. */
  drop?: string[]
}
/**
 * What only the host knows. `said`: the person's own message that asked for this change (nothing was in front of them to
 * change the first time), or null when whoever changes it is not the agent they wrote to. `front`: the last words followed
 * in it, and how they had it when they wrote them. `asks`: how many questions may wait for them in it, when a plan shares
 * them between its steps, and `askedBeside`: the questions of the others, of which one in the same words is the same one.
 */
export interface HostKnows { said?: Said | null; front?: { said: Said; record: SpecRecord }; commits?: SpecFound['commits']; base?: SpecFound['base']; pictures?: SpecRecord['pictures']; /** Null takes it out. */ sketch?: SpecRecord['sketch'] | null; asks?: number; askedBeside?: readonly SpecQuestion[] }

const DECISION_FORM = 'A decision is sent as { id?, text, reason, otherwise?: { text, criteria?, drop?, outcome?, seeing? }, answers?: [reader\'s mark ids it answers] }.'
const FOUND_FORM = 'What was found is sent as { places: [{ path, symbol?, why }], today?, reuse?, commands?, discarded? }.'
const DROP_FORM = 'What goes is named in drop: the ids of criteria and decisions, and the text of questions.'
const MARK_FORM = 'A mark that is already answered is sent as { id: "M1", answer, where: a path of the project, or "conversation" }.'

function requireIntent(record: SpecRecord): void { if (record.state !== 'intent') refuse('not-an-intent', 'This Spec is already saved: its criteria change only through an amendment.') }
/** Neither answered nor left to the agent. */
export const untouchedQuestions = (record: Pick<SpecRecord, 'openQuestions'>): SpecQuestion[] => record.openQuestions.filter(item => !item.answer && !item.delegated)
/** What waits in several Intents, as the steps of a plan: what more than one asks in the same words is one question. */
export const askedOnce = <T extends Pick<SpecRecord, 'openQuestions'>>(records: readonly T[], of: (record: T) => SpecQuestion[] = untouchedQuestions): SpecQuestion[] => records.flatMap(record => of(record)).filter((item, at, all) => all.findIndex(each => isSameQuestion(each.question, item.question)) === at)
const recommendedOf = (question: SpecQuestion): number => question.options?.findIndex(option => option.recommended) ?? -1
const list = (value: unknown, form: string): unknown[] => Array.isArray(value) ? value : value === undefined || value === null ? [] : typeof value === 'object' || typeof value === 'string' ? [value] : refuse('missing-field', form)

/**
 * Presents or corrects an Intent, with everything around its criteria. An agent's call never undoes what the person
 * did with their own hand (a criterion they wrote, a question they settled, a decision they turned over), unless it
 * carries the words in which they asked for it.
 */
export function defineIntent(record: SpecRecord, input: DefineInput, by: SpecActor, now: string, knows: HostKnows = {}): SpecRecord {
  requireIntent(record)
  const { openQuestions, decisions, found, seeing, completes, later, marks, small, careful, keep, drop, ...rest } = withTheRest(record, input)
  const asked = openQuestions === undefined ? undefined : list(openQuestions, 'The open questions must be a list.')
  const first = by === 'agent' && !record.wordedAt, said = first ? undefined : knows.said ?? undefined
  const theirs = by === 'agent' && !said, gone = namedIn(drop), isWhole = !keep
  let next = proposeIntent(record, {
    ...rest,
    ...(rest.criteria !== undefined && by === 'agent' ? { criteria: withoutTheirMarks(record, theirs ? withTheirCriteria(record, rest.criteria, isWhole) : rest.criteria) } : {}),
    ...(asked ? { openQuestions: (theirs ? withTheirQuestions(record, asked) : asked) as SpecQuestion[] } : {}),
  }, by, now)
  next = by === 'agent' ? withChoicesReworded(record, next) : next
  // Theirs: by their own hand, or in the words that come with the call.
  const isSaid = !first && (by === 'person' || said !== undefined)
  // On the card they have the outcome that agreeing leaves in front: written back as it was, it is still what they say.
  const typed = by === 'person' && input.outcome !== undefined && next.outcome !== asAgreed(record).outcome ? ['outcome'] : []
  if (isSaid) next = withTheirWordsFirst(record, next, asked, typed)
  if (asked && theirs) {
    next = { ...next, openQuestions: next.openQuestions.map(item => {
      const known = record.openQuestions.find(each => each.question === item.question)
      // What they settled stands as they left it, whatever was sent about it.
      if (known?.settledBy === 'person') return known
      // An answer is theirs to give: without their words, it is as it was.
      return first || item.answer === undefined || item.answer === known?.answer ? item : withoutAnswer(item, known)
    }) }
  }
  // What a choice changes is written with it, unless the call says that part itself.
  const writes: Writes = { criteria: input.criteria === undefined || !isWhole, outcome: input.outcome === undefined, seeing: seeing === undefined }
  if (asked && said) {
    for (const [position, item] of next.openQuestions.entries()) {
      const known = record.openQuestions.find(each => each.question === item.question)
      if ((item.answer ?? '') === (known?.answer ?? '') && Boolean(item.delegated) === Boolean(known?.delegated)) continue
      next = { ...next, openQuestions: next.openQuestions.map((each, index) => index === position && known ? { ...each, ...didOf(known) } : each) }
      next = settleQuestion(next, position, item.answer ? { answer: item.answer } : item.delegated ? { delegated: true } : { open: true }, 'person', said, writes)
    }
  }
  if (asked) next = answeredBeside(next, knows.askedBeside)
  for (const written of asked ?? []) {
    const item = fields(written)
    const question = item && next.openQuestions.find(each => each.question === (item.question ?? item.text))
    if (item && question) next = resolveMarks(next, item.answers, mark => ({ ...mark, settled: { by, text: question.question, at: now } }))
  }
  if (decisions !== undefined) next = decide(next, list(decisions, DECISION_FORM), by, now, writes, gone, said)
  if (found !== undefined) next = { ...next, found: { ...readFound(found, now), ...(knows.commits?.length ? { commits: knows.commits } : {}), ...(knows.base?.length ? { base: knows.base } : {}) } }
  if (seeing !== undefined) {
    const seen = withText(next, 'seeing', clean(seeing ?? '', CARD_LIMITS.seeing, 'How the person will see it')), worded = by === 'agent' ? withChoicesReworded(next, seen) : seen
    next = isSaid ? withTheirWordsFirst(next, worded, asked) : worded
  }
  if (completes !== undefined) next = withText(next, 'completes', clean(completes ?? '', CARD_LIMITS.completes, 'What it completes later'))
  if (small !== undefined && (!theirs || record.small?.by !== 'person')) next = { ...next, small: { on: small === true, by: theirs ? 'agent' : 'person' } }
  if (careful !== undefined) next = withLines(next, 'careful', cleanList(careful ?? undefined, 'What to be careful with', CARD_LIMITS.careful).map(readCareful))
  if (later !== undefined) next = withLines(next, 'later', cleanList(later ?? undefined, 'What comes later', CARD_LIMITS.later).map(line => clean(line, CARD_LIMITS.laterLine, 'What comes later')))
  if (knows.pictures?.length) next = { ...next, pictures: knows.pictures.slice(-CARD_LIMITS.pictures) }
  if (knows.sketch !== undefined) next = withSketch(next, knows.sketch)
  for (const entry of marks === undefined ? [] : list(marks, MARK_FORM)) {
    const item = fields(entry)
    if (!item || typeof item.id !== 'string') refuse('missing-field', MARK_FORM)
    // What only the person can answer is closed by something they see: a question, or a decision that says it is taken for them.
    if (by === 'agent' && record.marks.some(mark => mark.id === item.id && isForThem(mark))) continue
    next = settleMark(next, item.id, { answer: item.answer, where: item.where }, now)
  }
  next = withOwnNumbers(next)
  // What they had in front when they wrote is not settled for them: it is their words, or its agent, that say what becomes of it.
  if (asked && by === 'agent') next = settleBeyond(next, knows.asks ?? CARD_LIMITS.asked, [...knows.askedBeside ?? [], ...(said ? untouchedQuestions(knows.front?.record ?? record) : [])])
  if (first) return touch(next, now, { wordedAt: now })
  if (by !== 'agent' || wording(next) === wording(record)) return touch(next, now, {})
  const passed = changedInPassing(record, next, knows)
  return touch(next, now, passed === undefined ? inFrontAgain(now) : { passed })
}
/** They have not seen what it says now: a yes given before does not cover it, and what is changed in passing counts from here. */
const inFrontAgain = (now: string): Partial<SpecRecord> => ({ wordedAt: now, passed: undefined })

/** A word, or a couple of characters where words are not set apart. */
const A_WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,2}|[\p{L}\p{M}\p{N}]+/gu
/** How many pieces an agent may change on what the person wrote: one for each word, three at least. A bare yes asks for nothing; what a sentence asks for can be in every criterion. */
const roomIn = (text: string): number => Math.max(3, text.match(A_WORD)?.length ?? 0)
/**
 * How many pieces of an Intent have changed since the person wrote the words its agent is following. They can have asked
 * for a few things in passing ("yes, but with a semicolon and no header"); what settles a mark left on those goes with
 * them, and what is tidied after them counts with them. Nothing when a yes given with those words does not cover what it
 * says now: more has changed than they can have asked for, or it was not on their words.
 */
function changedInPassing(before: SpecRecord, after: SpecRecord, { said, front }: HostKnows): number | undefined {
  if (said === null || (!said && before.passed === undefined)) return undefined
  const from = front?.record ?? before, settled = after.marks.flatMap(mark => mark.answeredBy && !from.marks.some(each => each.id === mark.id) ? [mark.answeredBy] : [])
  const pieces = piecesChanged(from, after)?.filter(([piece]) => !settled.includes(piece))
  if (!pieces) return undefined
  // The same change in several of them was said once. When nobody knows any more how they had it, each call counts.
  const changed = new Set(pieces.map(([, how]) => how)).size + (front ? 0 : before.passed ?? 0)
  return changed > roomIn((said ?? front?.said)?.text ?? '') ? undefined : changed
}
/** A piece of an Intent, and how it changed. */
type PieceChanged = [piece: string, how: string]
/** The words that go and the ones that come. An amount is in every example, each with its own figures: they are all one word. */
function rewording(was: string, is: string): string {
  const words = (text: string): string[] => text.toLowerCase().replace(/\d+(?:[.,:]\d+)*/g, '#').match(/#|[\p{L}\p{M}]+/gu) ?? []
  const [before, after] = [words(was), words(is)]
  return JSON.stringify([before.filter(word => !after.includes(word)), after.filter(word => !before.includes(word))])
}
/**
 * The pieces in which two versions differ, leaving out what the person chooses. What it is called and how it will be seen
 * follow the rest. Nothing: it changes other repositories, or there is a question or a warning they have not seen.
 */
function piecesChanged(from: SpecRecord, after: SpecRecord): PieceChanged[] | undefined {
  // What their words took from a choice is nothing new to look at.
  const before = quietOn(from, saidOtherwise(from, after)), had = [from, before].flatMap(toSee)
  if (toSee(after).some(item => !had.includes(item))) return undefined
  const between = (was: ReadonlyMap<string, string>, is: ReadonlyMap<string, string>): PieceChanged[] => {
    const stays = [...is.keys()].filter(key => was.has(key) && was.get(key) !== is.get(key)), gone = [...was.keys()].filter(key => !is.has(key)), come = [...is.keys()].filter(key => !was.has(key))
    // Something that goes and something that comes in its place are one piece.
    const others = (come.length >= gone.length ? come : gone).map((key, at): PieceChanged => [key, come[at] && gone[at] ? rewording(was.get(gone[at])!, is.get(come[at])!) : key])
    return [...stays.map((key): PieceChanged => [key, rewording(was.get(key)!, is.get(key)!)]), ...others]
  }
  const chosen = new Set([before, after].flatMap(writtenByChoices).map(item => item.id))
  const criteria = (record: SpecRecord): Map<string, string> => new Map(activeCriteria(record).filter(item => !chosen.has(item.id)).map(item => [item.id, JSON.stringify([item.text, item.kind])]))
  const decisions = (record: SpecRecord): Map<string, string> => new Map(record.decisions.filter(item => item.defining).map(item => [item.id, JSON.stringify([item.text, item.reason, item.otherwise ?? null])]))
  const lines = (record: SpecRecord): Map<string, string> => new Map([...record.constraints.map(line => `+ ${line}`), ...record.outOfScope.map(line => `- ${line}`)].map(line => [line, line]))
  const whole = (record: SpecRecord): Map<string, string> => new Map([['problem', record.problem], ['outcome', record.outcome]])
  const [was, is] = [withoutChoices(before), withoutChoices(after)]
  return [whole, criteria, decisions, lines].flatMap(of => between(of(was), of(is)))
}
/**
 * What the person has to look at before a yes of theirs covers it, however little it is: the questions nobody has touched,
 * what to be careful with, the repositories it changes and what it leaves for later.
 */
export function toSee(record: SpecRecord): string[] {
  return [
    `in ${JSON.stringify([record.repositoryIds ?? [], record.completes ?? ''])}`,
    ...untouchedQuestions(record).map(item => JSON.stringify([item.question, item.options ?? [], item.changes ?? ''])), ...record.careful ?? [],
  ]
}
/** Only what they asked for in passing is left to be read. Their yes may have come with it. */
export const isInPassing = (record: Pick<SpecRecord, 'passed' | 'readerSeen'>): boolean => record.passed !== undefined && record.readerSeen !== undefined

const writtenByChoices = (record: SpecRecord): WrittenCriterion[] => choicesOf(record).flatMap(({ wrote = [] }) => wrote)
/** What a choice wrote is still its own when the agent words it better: taking the choice back takes it back too. */
function withChoicesReworded(before: SpecRecord, after: SpecRecord): SpecRecord {
  const line = (key: 'outcome' | 'seeing', did: NonNullable<ChoiceDid['took']>['outcome']): typeof did => did && did.is === (before[key] ?? '') && did.is !== (after[key] ?? '') ? { ...did, is: after[key] ?? '' } : did
  return mapChoices(after, ({ wrote, took }) => ({
    wrote: wrote?.map(item => {
      const text = after.criteria.find(criterion => criterion.id === item.id)?.text
      return text !== undefined && text !== item.text && before.criteria.some(criterion => criterion.id === item.id && criterion.text === item.text) ? { ...item, text } : item
    }),
    took: took && { ...took, outcome: line('outcome', took.outcome), seeing: line('seeing', took.seeing) },
  }))
}

/**
 * What the person says now of the outcome, of how they will see it or of a criterion is newer than what each choice had
 * prepared to say of it: no choice says it any more, whoever takes it. The ones that are `sent` with their words know them.
 * `typed`: what they have written themselves, whether or not it says something else now.
 */
function withTheirWordsFirst(before: SpecRecord, after: SpecRecord, sent: readonly unknown[] = [], typed: readonly string[] = []): SpecRecord {
  return quietOn(after, new Set([...saidOtherwise(before, after), ...typed]), ({ question }) => sent.some(entry => nameOf(entry) === question && fields(entry)?.options !== undefined))
}
/** The outcome, how it will be seen and the criteria that say something else in `after`. */
function saidOtherwise(before: SpecRecord, after: SpecRecord): Set<string> {
  const criteria = activeCriteria(after).filter(({ id, text }) => before.criteria.some(criterion => criterion.id === id && criterion.text !== text))
  return new Set([...(['outcome', 'seeing'] as const).filter(key => (before[key] ?? '') !== (after[key] ?? '')), ...criteria.map(({ id }) => id)])
}
/** The same with choices that say nothing of what was `said`, but for the ones of the questions that know it. */
function quietOn(record: SpecRecord, said: ReadonlySet<string>, knows: (question: SpecQuestion) => boolean = () => false): SpecRecord {
  if (!said.size) return record
  const quiet = <T extends ChoiceChanges>({ criteria, outcome, seeing, ...choice }: T): T => {
    const others = criteria?.filter(item => !item.id || !said.has(item.id))
    return { ...choice, ...(others?.length ? { criteria: others } : {}), ...(outcome && !said.has('outcome') ? { outcome } : {}), ...(seeing && !said.has('seeing') ? { seeing } : {}) } as T
  }
  return {
    ...record,
    openQuestions: record.openQuestions.map(item => item.options && !knows(item) ? { ...item, options: item.options.map(quiet) } : item),
    decisions: record.decisions.map(item => item.defining && item.otherwise ? { ...item, otherwise: quiet(item.otherwise) } : item),
  }
}

const namedIn = (drop: unknown): Set<string> => new Set(list(drop, DROP_FORM).map(item => String(item).trim()))
const nameOf = (entry: unknown): string => { const item = fields(entry); return String(item ? item.id ?? item.question ?? item.text ?? '' : entry).trim() }
/** The lists of a correction (`keep`, `drop`) made whole: what it does not name stays as it is written, in its place. */
function withTheRest(record: SpecRecord, input: DefineInput): DefineInput {
  const gone = namedIn(input.drop)
  const numbered = input.criteria === undefined ? input : { ...input, criteria: list(input.criteria, 'The criteria must be a list.').map(entry => newWhenUnknown(record, entry)) as DefineInput['criteria'] }
  if (!input.keep && !gone.size) return numbered
  const whole = (known: ReadonlyArray<{ names: string[]; as: Record<string, unknown> }>, sent: unknown, form: string): unknown[] | undefined => {
    if (sent === undefined && !known.some(item => item.names.some(name => gone.has(name)))) return undefined
    const given = [...list(sent, form)]
    const kept = known.filter(item => !item.names.some(name => gone.has(name))).map(item => {
      const at = given.findIndex(entry => item.names.includes(nameOf(entry)))
      if (at < 0) return item.as
      const [entry] = given.splice(at, 1)
      return { ...item.as, ...(fields(entry) ?? {}) }
    })
    return [...kept, ...given]
  }
  const lists = {
    criteria: whole(activeCriteria(record).map(item => ({ names: [item.id, item.text], as: { id: item.id, text: item.text } })), numbered.criteria, 'The criteria must be a list.'),
    // Criteria and decisions go by their number, so a question is called by its own too: Q2 is the second one.
    openQuestions: whole(record.openQuestions.map((item, index) => ({ names: [`Q${index + 1}`, item.question], as: { question: item.question, ...(item.answer ? { answer: item.answer } : {}), ...(item.delegated ? { delegated: true } : {}) } })), input.openQuestions, 'The open questions must be a list.'),
    decisions: whole(record.decisions.filter(item => item.defining).map(item => ({ names: [item.id, item.text], as: { id: item.id, text: item.text, reason: item.reason } })), input.decisions, DECISION_FORM),
  }
  return { ...numbered, keep: true, ...Object.fromEntries(Object.entries(lists).filter(([, sent]) => sent !== undefined)) }
}
/** A number nobody was given is not a criterion that is missing, it is a new one: whoever wrote it counted ahead. */
const neverIssued = (record: SpecRecord, id: unknown): boolean => { const number = typeof id === 'string' ? /^C(\d+)$/.exec(id.trim()) : null; return Boolean(number && Number(number[1]) > record.counters.C) }
function newWhenUnknown(record: SpecRecord, entry: unknown): unknown {
  const item = fields(entry)
  if (!item || !neverIssued(record, item.id)) return entry
  const { id: _id, ...rest } = item
  return rest
}
function withOwnNumbers(record: SpecRecord): SpecRecord {
  const numbered = new Map([...activeCriteria(record), ...record.decisions.filter(item => item.defining)].map(item => [item.text, item.id]))
  /** `of`: the decision whose other way it is, which says something else then, and does not go. */
  const own = <T extends ChoiceChanges>({ criteria, drop, ...choice }: T, of?: string): T => {
    const goes = drop?.map(name => numbered.get(name) ?? name).filter(name => name !== of)
    return { ...choice, ...(criteria ? { criteria: criteria.map(item => newWhenUnknown(record, item) as PreparedCriterion) } : {}), ...(goes?.length ? { drop: goes } : {}) } as T
  }
  return {
    ...record,
    openQuestions: record.openQuestions.map(question => question.options ? { ...question, options: question.options.map(option => own(option)) } : question),
    decisions: record.decisions.map(decision => decision.otherwise ? { ...decision, otherwise: own(decision.otherwise, decision.id) } : decision),
  }
}

/**
 * The criteria sent, with the ones that are the person's as they left them: what they wrote, whoever names it to take it
 * out, and what a choice of theirs wrote, when a whole list (`isWhole`) leaves it out or brings back what it said before.
 * Named by its agent to be corrected or to go, that is corrected or goes.
 */
function withTheirCriteria(record: SpecRecord, sent: NonNullable<IntentInput['criteria']>, isWhole: boolean): NonNullable<IntentInput['criteria']> {
  const known = activeCriteria(record), written = writtenByChoices(record)
  const chosen = known.filter(criterion => written.some(item => item.id === criterion.id && item.text === criterion.text))
  const given = (Array.isArray(sent) ? sent : [sent]).map(entry => {
    const item = fields(entry), text = item ? item.text : entry
    const mine = chosen.find(criterion => (typeof item?.id !== 'string' || (isWhole && item.id === criterion.id)) && written.some(each => each.id === criterion.id && each.before?.text === text))
    return mine ? { ...(item ?? {}), id: mine.id, text: mine.text } : entry
  }) as NonNullable<IntentInput['criteria']>
  const named = new Set(given.map(entry => typeof entry === 'string' ? entry : entry?.id ?? entry?.text))
  const missing = known.filter(criterion => (criterion.proposedBy === 'person' || (isWhole && chosen.includes(criterion))) && !named.has(criterion.id) && !named.has(criterion.text))
  return missing.length ? [...given, ...missing.map(criterion => ({ id: criterion.id, text: criterion.text }))] : given
}
/** What only the person can answer is not closed by the wording of a criterion: they would not know that it was answered for them. */
function withoutTheirMarks(record: SpecRecord, sent: NonNullable<IntentInput['criteria']>): NonNullable<IntentInput['criteria']> {
  const theirs = new Set(record.marks.filter(isForThem).map(mark => mark.id))
  return !theirs.size ? sent : (Array.isArray(sent) ? sent : [sent]).map(entry => {
    const answers = fields(entry)?.answers
    return answers === undefined || answers === null ? entry : { ...entry, answers: list(answers, MARK_FORM).map(String).filter(id => !theirs.has(id.trim())) }
  })
}
function withTheirQuestions(record: SpecRecord, sent: readonly unknown[]): unknown[] {
  const named = new Set(sent.map(entry => typeof entry === 'string' ? entry.trim() : String(fields(entry)?.question ?? fields(entry)?.text ?? '').trim()))
  return [...record.openQuestions.filter(item => item.settledBy === 'person' && !named.has(item.question)), ...sent]
}
const didOf = ({ wrote, took }: ChoiceDid): ChoiceDid => ({ ...(wrote ? { wrote } : {}), ...(took ? { took } : {}) })
/** The question as it is sent, and its answer as it was before. */
function withoutAnswer({ answer: _answer, delegated: _delegated, ...asked }: SpecQuestion, known: SpecQuestion | undefined): SpecQuestion {
  return { ...asked, ...(known?.answer === undefined ? {} : { answer: known.answer }), ...(known?.delegated ? { delegated: true } : {}), ...(known?.settledBy ? { settledBy: known.settledBy } : {}), ...(known ? didOf(known) : {}) }
}
function withText(record: SpecRecord, key: 'seeing' | 'completes', text: string): SpecRecord {
  const { [key]: _before, ...rest } = record
  return text ? { ...rest, [key]: text } : rest
}
function withLines(record: SpecRecord, key: 'careful' | 'later', lines: string[]): SpecRecord {
  const { [key]: _before, ...rest } = record
  return lines.length ? { ...rest, [key]: lines } : rest
}

/** Some of what comes after it is a step of its plan by now, and is told there. Whatever its state: nothing of what it is changes. */
export function laterTaken(record: SpecRecord, lines: readonly string[], now: string): SpecRecord {
  return touch(withLines(record, 'later', (record.later ?? []).filter(line => !lines.includes(line))), now, {})
}

function resolveMarks(record: SpecRecord, answers: unknown, resolve: (mark: ReaderMark) => ReaderMark): SpecRecord {
  if (answers === undefined || answers === null) return record
  const ids = (Array.isArray(answers) ? answers : [answers]).map(id => String(id).trim()).filter(Boolean)
  for (const id of ids) if (!record.marks.some(mark => mark.id === id)) refuse('unknown-mark', `There is no mark ${id}`)
  return { ...record, marks: record.marks.map(mark => ids.includes(mark.id) && mark.state === 'open' ? { ...resolve(mark), state: 'resolved' as const } : mark) }
}

/** Whether these words of the person say something newer of a decision of theirs than what it was left with. The same message may be worded better. */
function isNewer(said: Said | undefined, { turned, said: asked, at }: SpecDecision): boolean {
  const had = turned?.said ?? asked
  return said !== undefined && ((said.messageId !== undefined && said.messageId === had?.messageId) || Date.parse(said.at) > Date.parse(turned?.at ?? at))
}
/**
 * The decisions of defining, as the agent sends them. The ones the person turned over or asked for stay as they left
 * them, unless newer words of theirs (`said`) ask for something else (`asked`) or it is named among what goes (`gone`).
 * What the agent words again without saying that they asked for it is still the agent's, whatever words come with it.
 */
function decide(record: SpecRecord, sent: readonly unknown[], by: SpecActor, now: string, writes: Writes, gone: ReadonlySet<string>, said?: Said): SpecRecord {
  let next = record
  const known = record.decisions.filter(item => item.defining)
  const kept: SpecDecision[] = []
  for (const entry of sent) {
    const item = fields(entry)
    if (!item) refuse('missing-field', DECISION_FORM)
    const text = clean(item.text, SPEC_LIMITS.text, 'A decision'), id = typeof item.id === 'string' && item.id ? item.id : undefined
    const existing = known.find(each => id ? each.id === id : each.text === text || each.turned?.text === text)
    if (id && !existing) refuse('unknown-decision', `There is no decision ${id}`)
    if (!text) refuse('missing-field', DECISION_FORM)
    if (existing && kept.some(each => each.id === existing.id)) continue
    const isAsked = item.asked === true && said !== undefined
    if (existing && (isAskedByThem(existing) || (isAsked && existing.text !== text))) {
      if (isAsked && existing.text !== text && (!isAskedByThem(existing) || isNewer(said, existing))) next = turnDecision(next, existing.id, { instead: text }, now, said, writes)
      kept.push(next.decisions.find(each => each.id === existing.id) ?? existing)
      next = resolveMarks(next, item.answers, mark => ({ ...mark, answeredBy: existing.id }))
      continue
    }
    const reason = clean(item.reason ?? '', SPEC_LIMITS.reason, 'The reason') || (existing?.reason ?? '')
    if (!reason && !isAsked) refuse('reason-required', 'A decision needs its reason.')
    const otherwise = item.otherwise === undefined ? existing?.otherwise : readOtherwise(item.otherwise)
    let decision: SpecDecision
    if (existing) {
      const { otherwise: _otherwise, ...bare } = existing
      decision = { ...bare, text, reason, ...(otherwise ? { otherwise } : {}) }
    } else {
      const issued = nextId(next, 'D')
      next = { ...next, counters: issued.counters }
      decision = { id: issued.id, text, reason, at: now, by: isAsked ? 'person' : by, defining: true, ...(otherwise ? { otherwise } : {}), ...(isAsked ? { said } : {}) }
    }
    kept.push(decision)
    next = resolveMarks(next, item.answers, mark => ({ ...mark, answeredBy: decision.id }))
  }
  const goes = (item: SpecDecision): boolean => (gone.has(item.id) || gone.has(item.text)) && isNewer(said, item)
  const theirs = next.decisions.filter(item => item.defining && isAskedByThem(item) && !kept.some(each => each.id === item.id) && !goes(item))
  const defining = [...kept, ...theirs]
  if (defining.length > CARD_LIMITS.decisions) refuse('too-many', `An Intent carries at most ${CARD_LIMITS.decisions} decisions: keep the ones the person would want to know about.`)
  return { ...next, decisions: [...next.decisions.filter(item => !item.defining), ...defining] }
}
function readOtherwise(written: unknown): SpecDecision['otherwise'] {
  if (written === null || written === '') return undefined
  const item = typeof written === 'string' ? { text: written } : fields(written)
  if (!item) refuse('missing-field', DECISION_FORM)
  const text = clean(item.text, CARD_LIMITS.otherwise, 'The other way')
  return text ? { text, ...readChanges(item) } : undefined
}

/** A path inside its repository, with forward slashes. Another one names something of this machine, not of the project. */
function insidePath(written: unknown): string {
  const path = clean(written, CARD_LIMITS.path, 'A path').replace(/\\/g, '/').replace(/^(\.\/)+/, '')
  if (!path || /^[~/]|^[A-Za-z]:/.test(path) || path.split('/').includes('..')) refuse('missing-field', `A place is named by its path inside the repository, not "${path}". ${FOUND_FORM}`)
  return path
}
function readFound(written: unknown, now: string): SpecFound {
  const item = fields(written)
  if (!item) refuse('missing-field', FOUND_FORM)
  const places = list(item.places, FOUND_FORM).map(entry => {
    const place = typeof entry === 'string' ? { path: entry } as Record<string, unknown> : fields(entry)
    if (!place) refuse('missing-field', FOUND_FORM)
    const symbol = place.symbol === undefined || place.symbol === null ? '' : clean(place.symbol, CARD_LIMITS.symbol, 'A symbol')
    return { ...(typeof place.repositoryId === 'string' && place.repositoryId ? { repositoryId: place.repositoryId } : {}), path: insidePath(place.path), ...(symbol ? { symbol } : {}), why: clean(place.why ?? '', CARD_LIMITS.why, 'Why a place matters') }
  })
  if (places.length > CARD_LIMITS.places) refuse('too-many', `At most ${CARD_LIMITS.places} places: the ones whoever builds it has to open first.`)
  const lines = (key: 'reuse' | 'commands' | 'discarded', what: string): Partial<SpecFound> => { const items = cleanList(item[key] ?? undefined, what, CARD_LIMITS.leads); return items.length ? { [key]: items } : {} }
  const today = item.today === undefined || item.today === null ? '' : clean(item.today, CARD_LIMITS.today, 'How it works today')
  return { at: now, places, ...(today ? { today } : {}), ...lines('reuse', 'What can be reused'), ...lines('commands', 'The commands of the project'), ...lines('discarded', 'What was ruled out') }
}
/** Whether the project was opened before writing the Intent, as far as the Intent itself says. */
export const lookedAtProject = (record: Pick<SpecRecord, 'found'>): boolean => Boolean(record.found && (record.found.places.length || record.found.today))

/** A mark that what is known already answers. The agent says where, so that whoever reads it can check. */
export function settleMark(record: SpecRecord, id: string, given: { answer: unknown; where: unknown }, now: string): SpecRecord {
  requireIntent(record)
  const mark = record.marks.find(item => item.id === id)
  if (!mark) refuse('unknown-mark', `There is no mark ${id}`)
  const text = clean(given.answer ?? '', CARD_LIMITS.answer, 'The answer to a mark'), where = clean(given.where ?? '', CARD_LIMITS.path, 'Where the answer is')
  if (!text || !where) refuse('missing-field', MARK_FORM)
  return resolveMarks(record, [id], each => ({ ...each, settled: { by: 'agent', text, where, at: now } }))
}

/** What a choice may change by itself: of the rest, the call that settles it says how it is now. */
type Writes = Readonly<Record<'criteria' | 'outcome' | 'seeing', boolean>>
const ALL_OF_IT: Writes = { criteria: true, outcome: true, seeing: true }
/** The pieces of an Intent that a choice would change, and the ones it changed. */
const piecesOf = ({ criteria = [], drop = [], outcome, seeing }: ChoiceChanges): string[] => [...criteria.flatMap(item => item.id ?? []), ...drop, ...(outcome ? ['outcome'] : []), ...(seeing ? ['seeing'] : [])]
const piecesDone = ({ wrote = [], took = {} }: ChoiceDid): string[] => [...wrote.map(item => item.id), ...[...took.criteria ?? [], ...took.decisions ?? []].map(({ was }) => was.id), ...(took.outcome ? ['outcome'] : []), ...(took.seeing ? ['seeing'] : [])]
/**
 * Writes what a choice changes, and keeps how it was, so that it can be taken back. A criterion it words again and that is
 * not there any more is written as a new one when the person chose it (`theirs`), and left out when nobody did.
 * `asPrepared`: it found the Intent as whoever prepared it knew it. It did not when another choice has changed the same.
 */
function write(record: SpecRecord, changes: ChoiceChanges, theirs: boolean, writes: Writes): { record: SpecRecord; did: ChoiceDid; asPrepared: boolean } {
  let next = record
  const wrote: WrittenCriterion[] = [], took: NonNullable<ChoiceDid['took']> = {}, gone = writes.criteria ? changes.drop ?? [] : []
  const done = choicesOf(record).flatMap(piecesDone), isThere = (id: string): boolean => record.criteria.some(criterion => criterion.id === id && !criterion.retiredBy)
  const bare = withoutChoices(record), placeIn = (all: ReadonlyArray<{ id: string }>, id: string): number => { const at = all.findIndex(item => item.id === id); return at < 0 ? all.length : at }
  const criteria = record.criteria.flatMap(was => gone.includes(was.id) && !was.retiredBy ? [{ place: placeIn(bare.criteria, was.id), was }] : [])
  // One that the person turned over or asked for does not go behind their back.
  const [decisions, asked] = [false, true].map(ofThem => record.decisions.flatMap(was => was.defining && gone.includes(was.id) && isAskedByThem(was) === ofThem ? [{ place: placeIn(bare.decisions, was.id), was }] : []))
  const asPrepared = !asked!.length && !piecesOf(changes).some(piece => done.includes(piece)) && !changes.criteria?.some(item => item.id && !isThere(item.id))
  if (criteria.length || decisions!.length) {
    const without = <T extends { id: string }>(items: readonly T[], went: ReadonlyArray<{ was: T }>): T[] => items.filter(item => !went.some(({ was }) => was.id === item.id))
    const marks = openMarks(record).filter(mark => criteria.some(({ was }) => was.id === mark.criterionId)).map(mark => mark.id)
    next = { ...next, criteria: without(next.criteria, criteria), decisions: without(next.decisions, decisions!), marks: next.marks.map(mark => marks.includes(mark.id) ? { ...mark, state: 'resolved' as const } : mark) }
    Object.assign(took, { ...(criteria.length ? { criteria } : {}), ...(decisions!.length ? { decisions } : {}), ...(marks.length ? { marks } : {}) })
  }
  for (const key of ['outcome', 'seeing'] as const) {
    const is = changes[key], was = next[key] ?? ''
    if (!is || is === was || !writes[key]) continue
    next = { ...next, [key]: is }
    took[key] = { was, is }
  }
  for (const item of writes.criteria ? changes.criteria ?? [] : []) {
    const existing = item.id ? next.criteria.find(criterion => criterion.id === item.id && !criterion.retiredBy) : undefined
    if (item.id && !existing && !theirs) continue
    // The Intent already says it.
    if (activeCriteria(next).some(criterion => criterion.text === item.text)) continue
    if (existing) {
      const { id, retiredBy: _retiredBy, ...before } = existing
      next = { ...next, criteria: next.criteria.map(criterion => criterion.id === id ? rewordCriterion(criterion, item, 'agent') : criterion) }
      wrote.push({ id, text: item.text, before })
      continue
    }
    if (activeCriteria(next).length >= SPEC_LIMITS.criteria) refuse('too-many', `A Spec can have at most ${SPEC_LIMITS.criteria} criteria`)
    const issued = nextId(next, 'C')
    next = { ...next, counters: issued.counters, criteria: [...next.criteria, { id: issued.id, text: item.text, kind: item.kind ?? 'checkable', accepted: false, proposedBy: 'agent', ...(item.shown ? { shown: item.shown } : {}) }] }
    wrote.push({ id: issued.id, text: item.text })
  }
  return { record: next, did: { ...(wrote.length ? { wrote } : {}), ...(Object.keys(took).length ? { took } : {}) }, asPrepared }
}
/** Something was not as this way was prepared for: whatever its reader said of it, it has to be read again once it stands. */
const toReadAgain = (record: SpecRecord, way: string): SpecRecord => record.readerSeen?.whole?.includes(way) ? { ...record, readerSeen: { ...record.readerSeen, whole: record.readerSeen.whole.filter(each => each !== way) } } : record
/**
 * The choices about a criterion that is not there any more, in words for the agent: an answer that wrote nothing, which
 * nobody would prove, an option or another way that would write nothing, and what one takes out that nobody ever wrote.
 */
export function strandedChoices(record: SpecRecord): string[] {
  const isThere = (id: string): boolean => activeCriteria(record).some(criterion => criterion.id === id)
  const gone = ({ criteria = [] }: ChoiceChanges): string[] => criteria.flatMap(item => item.id && !isThere(item.id) ? [item.id] : [])
  const isIssued = (name: string): boolean => { const id = /^([CD])(\d+)$/.exec(name); return Boolean(id && Number(id[2]) <= record.counters[id[1] as 'C' | 'D']) }
  const unknown = (what: string, { drop = [] }: ChoiceChanges): string[] => { const names = drop.filter(name => !isIssued(name)); return names.length ? [`${what} takes out ${names.join(', ')}, which was never there: name what goes by its id.`] : [] }
  const lines = record.openQuestions.flatMap(question => (question.options ?? []).flatMap(option => {
    const ids = gone(option), isOpen = question.answer === undefined && !question.delegated, named = `The option "${option.text}" of "${question.question}"`
    if (isOpen) return [...(ids.length ? [`${named} rewords ${ids.join(', ')}, which is gone: send its criteria again.`] : []), ...unknown(named, option)]
    if (!ids.length || question.answer !== option.text) return []
    return question.wrote?.length ? [] : [`The answer "${option.text}" to "${question.question}" was about ${ids.join(', ')}, which is gone: write it as a criterion.`]
  }))
  return [...lines, ...record.decisions.flatMap(item => {
    if (!item.defining || item.turned || !item.otherwise) return []
    const ids = gone(item.otherwise), named = `The other way of ${item.id}`
    return [...(ids.length ? [`${named} rewords ${ids.join(', ')}, which is gone: send its criteria again.`] : []), ...unknown(named, item.otherwise)]
  })]
}

/** What is said, whatever its case, its spaces and how it ends. */
const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?。？]+$/, '').trim()
/** Two steps of a plan that ask the same in the same words ask it once: one answer holds in both. */
export const isSameQuestion = (one: string, other: string): boolean => plain(one) === plain(other)

export type QuestionAnswer = { option: number } | { answer: string } | { delegated: true } | { open: true }
/** The person settles a question, or takes back what they had said. An option writes what it changes. */
export function answerQuestion(record: SpecRecord, position: number, given: QuestionAnswer, now: string, said?: Said): SpecRecord {
  return touch(settleQuestion(record, position, given, 'person', said), now, {})
}
function settleQuestion(record: SpecRecord, position: number, given: QuestionAnswer, by: 'person' | 'recommended', said?: Said, writes = ALL_OF_IT): SpecRecord {
  requireIntent(record)
  const current = record.openQuestions[position]
  if (!current) refuse('missing-field', `There is no open question at position ${String(position)}.`)
  const { answer: _answer, delegated: _delegated, settledBy: _settledBy, wrote: _wrote, took: _took, said: _said, ...asked } = current
  const with_ = (in_: SpecRecord, item: SpecQuestion): SpecRecord => ({ ...in_, openQuestions: in_.openQuestions.map((each, index) => index === position ? item : each) })
  let next = with_(takeBack(record, didOf(current)), asked), settled: SpecQuestion = asked
  const mine = { settledBy: by, ...(said ? { said } : {}) }
  if ('option' in given) {
    const option = asked.options?.[given.option]
    if (!option) refuse('missing-field', `The question has no option at position ${String(given.option)}.`)
    const written = write(next, option, by === 'person', writes)
    next = written.asPrepared ? written.record : toReadAgain(written.record, optionWay(asked.question, option.text))
    settled = { ...asked, answer: option.text, ...mine, ...written.did }
  } else if ('answer' in given) {
    const answer = clean(given.answer, SPEC_LIMITS.text, 'An answer')
    if (!answer) refuse('missing-field', 'An answer, an option, delegated: true to leave it to the agent, or open: true to take it back.')
    // Written out, an option is that option.
    const option = asked.options?.findIndex(item => plain(item.text) === plain(answer)) ?? -1
    if (option >= 0) return settleQuestion(record, position, { option }, by, said, writes)
    settled = { ...asked, answer, ...mine }
  } else if ('delegated' in given) settled = { ...asked, delegated: true, ...mine }
  return with_(next, settled)
}
/** The answer the person gave to a question, as they would give it to one in the same words. */
const answerOf = ({ answer, delegated }: SpecQuestion): QuestionAnswer => answer !== undefined ? { answer } : delegated ? { delegated: true } : { open: true }
/** What they already answered in another step of the plan holds in this one too. */
function answeredBeside(record: SpecRecord, beside: readonly SpecQuestion[] = []): SpecRecord {
  return record.openQuestions.reduce((next, item, position) => {
    const there = item.settledBy === 'person' ? undefined : beside.find(each => each.settledBy === 'person' && isSameQuestion(each.question, item.question))
    return there ? settleQuestion(next, position, answerOf(there), 'person', there.said) : next
  }, record)
}
/**
 * An answer of the person to a question that this Intent asks too, in the same words, given to it here: with what it
 * changes in this one. The record itself when it is not asked here, or was already answered so.
 */
export function answerAsBeside(record: SpecRecord, given: SpecQuestion, now: string): SpecRecord {
  const position = record.state === 'intent' ? record.openQuestions.findIndex(item => isSameQuestion(item.question, given.question)) : -1, here = record.openQuestions[position]
  if (!here || ((here.answer ?? '') === (given.answer ?? '') && Boolean(here.delegated) === Boolean(given.delegated) && here.settledBy === given.settledBy)) return record
  return answerQuestion(record, position, answerOf(given), now, given.said)
}

/**
 * An agent asks more than may wait for the person at once. The first ones are what changes the work most: of the others
 * the recommended answer is taken, in sight and theirs to change, and one without it is left to whoever builds it. One
 * that waits already (`beside`: in another step of the plan, or here since before they wrote) goes on waiting, and is not
 * counted again.
 */
function settleBeyond(record: SpecRecord, most: number, beside: readonly SpecQuestion[] = []): SpecRecord {
  const waits = askedOnce([{ openQuestions: [...beside] }]), own = untouchedQuestions(record).filter(item => !waits.some(each => isSameQuestion(each.question, item.question)))
  return own.slice(Math.max(0, most)).reduce((next, { question }) => {
    const position = next.openQuestions.findIndex(item => item.question === question), option = recommendedOf(next.openQuestions[position]!)
    if (option >= 0) return settleQuestion(next, position, { option }, 'recommended')
    return { ...next, openQuestions: next.openQuestions.map((item, index) => index === position ? { ...item, delegated: true } : item) }
  }, record)
}

export type DecisionTurn = { turn: true } | { instead: string } | { back: true }
/**
 * The person turns a decision over: the other way it offered, or one they write. From then on it is theirs and
 * `text` says what they want, which is what whoever builds it reads. `back` leaves it as the agent had it.
 */
export function turnDecision(record: SpecRecord, id: string, given: DecisionTurn, now: string, said?: Said, writes = ALL_OF_IT): SpecRecord {
  requireIntent(record)
  const current = record.decisions.find(item => item.id === id && item.defining)
  if (!current) refuse('unknown-decision', `There is no decision ${id} to change.`)
  const { turned, ...bare } = current
  const own = turned ? { text: turned.text, reason: turned.reason } : { text: current.text, reason: current.reason }
  const with_ = (in_: SpecRecord, item: SpecDecision): SpecRecord => ({ ...in_, decisions: in_.decisions.map(each => each.id === id ? item : each) })
  // One that they had asked for before anybody decided it goes back to being theirs.
  const before: SpecDecision = { ...bare, ...own, by: current.said ? 'person' : 'agent' }
  let next = with_(turned ? takeBack(record, didOf(turned)) : record, before)
  if (!('back' in given)) {
    const text = 'turn' in given ? current.otherwise?.text ?? '' : clean(given.instead, SPEC_LIMITS.text, 'What you want instead')
    if (!text) refuse('missing-field', 'turn' in given ? `${id} offers no other way: say what you want instead.` : 'Say what you want instead.')
    const written = write(next, text === current.otherwise?.text ? current.otherwise : {}, true, writes)
    next = with_(written.asPrepared ? written.record : toReadAgain(written.record, decisionWay(id, text)), { ...bare, text, reason: '', by: 'person', turned: { ...own, at: now, ...written.did, ...(said ? { said } : {}) } })
  }
  return touch(next, now, {})
}

const PART_FORM = 'One part of an Intent is sent as { question: <its position, from 0>, option: <position> | answer | delegated: true | open: true }, { decision: "D1", turn: true | instead | back: true }, { criterion: "C1", shown }, { criterion: "C1", text?, kind? }, { criterion: "C1", remove: true }, { text } to add a criterion or { small: true | false }.'
/** The person changes one part of the Intent and leaves every other as it is written. `asked`: the question as they see it; `chosen`: the words of the option they press. */
export function changeIntentPart(record: SpecRecord, change: unknown, now: string, said?: Said): SpecRecord {
  requireIntent(record)
  const item = fields(change)
  if (!item) refuse('missing-field', PART_FORM)
  if (item.question !== undefined) {
    const position = item.question
    if (typeof position !== 'number' || !Number.isInteger(position) || !record.openQuestions[position]) refuse('missing-field', `There is no open question at position ${String(position)}. ${PART_FORM}`)
    const { question, options } = record.openQuestions[position]
    if ((item.asked !== undefined && item.asked !== question) || (item.chosen !== undefined && item.chosen !== options?.[Number(item.option)]?.text)) refuse('changed-since', 'The questions changed since you saw them.')
    const given: QuestionAnswer = typeof item.option === 'number' ? { option: item.option } : typeof item.answer === 'string' && item.answer.trim() ? { answer: item.answer } : item.delegated === true ? { delegated: true } : { open: true }
    return answerQuestion(record, position, given, now, said)
  }
  if (typeof item.decision === 'string') {
    const given: DecisionTurn = item.back === true ? { back: true } : typeof item.instead === 'string' ? { instead: item.instead } : item.turn === true ? { turn: true } : refuse('missing-field', PART_FORM)
    return turnDecision(record, item.decision, given, now, said)
  }
  if (typeof item.small === 'boolean') return touch(record, now, { small: { on: item.small, by: 'person' } })
  if (typeof item.criterion === 'string' && item.shown !== undefined && item.remove !== true) {
    const existing = activeCriteria(record).find(criterion => criterion.id === item.criterion)
    if (!existing) refuse('unknown-criterion', `There is no criterion ${item.criterion}`)
    const shown = rewordCriterion(existing, { text: existing.text, shown: readShown(item.shown) }, 'person')
    const next = touch(record, now, { criteria: record.criteria.map(criterion => criterion.id === existing.id ? shown : criterion) })
    return item.text === undefined && item.kind === undefined ? next : withTheirWordsFirst(record, changeIntentItem(next, change, 'person', now))
  }
  return withTheirWordsFirst(record, changeIntentItem(record, change, 'person', now))
}

/**
 * It goes on in another mission, where its agent took it up because they asked for it there. They have not had it in
 * front of them there: what they had said before does not agree to it. The one it leaves (`from`) says where it went.
 */
export function goesOnIn(record: SpecRecord, conversationId: string, from: string, now: string): SpecRecord {
  requireIntent(record)
  const cameFrom = [...new Set([...(record.cameFrom ?? []), from])].filter(id => id !== conversationId)
  return touch(record, now, { ...(record.conversationId ? { conversationId } : {}), cameFrom: cameFrom.length ? cameFrom : undefined, ...(record.wordedAt ? inFrontAgain(now) : {}) })
}

/** The Intent goes in front of the reader. `round`: 1, or 2 for what changed after its first marks, or in passing. */
export function beginReading(record: SpecRecord, round: number, now: string): SpecRecord {
  requireIntent(record)
  const unlooked = !lookedAtProject(record) && (record.reading?.state === 'not-looked' || record.reading?.unlooked)
  return touch(record, now, { reading: { state: 'reading', round, startedAt: record.reading?.state === 'settling' && round > 1 ? record.reading.startedAt : now, ...(unlooked ? { unlooked: true } : {}) } })
}
/**
 * The reading stands still: the agent has its marks, it failed, it was not made because nobody opened the project, or
 * nobody is at it any more (`done`) and what they had not read is still to be read.
 */
export function noteReading(record: SpecRecord, state: 'settling' | 'failed' | 'not-looked' | 'done', now: string, detail?: string, why?: ReadingFailure): SpecRecord {
  requireIntent(record)
  const { round, startedAt, unlooked } = readingOf(record, now)
  return touch(record, now, { reading: { state, round, startedAt, ...(state === 'settling' ? {} : { endedAt: now }), ...(unlooked ? { unlooked } : {}), ...(why ? { why } : {}), ...(detail ? { detail: clean(detail.slice(0, SPEC_LIMITS.reason), SPEC_LIMITS.reason, 'Why it was not read') } : {}) } })
}
/** The agent has to write in what the person decided: it is not whole in the Intent yet. */
export function noteTheirs(record: SpecRecord, now: string): SpecRecord {
  const next = noteReading(record, 'settling', now)
  return { ...next, reading: { ...next.reading!, theirs: true } }
}
const readingOf = (record: SpecRecord, now: string): Pick<IntentReading, 'round' | 'startedAt' | 'unlooked'> => record.reading ?? { round: 1, startedAt: now }
/**
 * The reading is over and nobody is settling its marks any more. What only the person can answer becomes a question of
 * the Intent; what the project or whoever builds it can, is left to them; the rest stays marked for whoever wants to look.
 * What was reworded since the last look counts as read, and `after` says which. `most`: how many questions may wait for
 * the person in it, when a plan shares them between its steps.
 */
export function closeReading(record: SpecRecord, hash: Hash, now: string, most: number = CARD_LIMITS.asked): SpecRecord {
  requireIntent(record)
  const after = record.readerSeen ? readerScope(record, hash).criteria : []
  const { round, startedAt, unlooked } = readingOf(record, now)
  const closed = { reading: { state: 'done' as const, round, startedAt, endedAt: now, ...(unlooked ? { unlooked } : {}), ...(after.length ? { after: { criteria: after } } : {}) } }
  const next = placeQuestions(record, now, most)
  // A question for the person is something they have not seen: a yes given before it does not cover it.
  const asks = untouchedQuestions(next).length > untouchedQuestions(record).length
  return touch(next, now, { ...closed, ...(record.readerSeen ? { readerSeen: seenAtTheEnd(record, next, hash, now) } : {}), ...(asks ? inFrontAgain(now) : {}) })
}
/**
 * The questions the reader left without an answer, each to whoever can answer it: whoever builds it, unless only the
 * person can. Never more of those in front of them than a card may ask.
 */
function placeQuestions(record: SpecRecord, now: string, most: number = CARD_LIMITS.asked): SpecRecord {
  const waiting = openMarks(record).filter(mark => mark.about === 'question')
  const theirs = waiting.filter(mark => mark.who === 'person').slice(0, Math.max(0, most - untouchedQuestions(record).length))
  return waiting.reduce((next, mark) => theirs.includes(mark) ? place(next, mark, {}) : leaveToBuilder(next, mark.id, now), record)
}
/** What a mark asks becomes a question of the Intent, with the answers it offers, while there is room for one more. */
function place(record: SpecRecord, mark: ReaderMark, as: { delegated?: true }, settled?: ReaderMark['settled']): SpecRecord {
  if (record.openQuestions.length >= SPEC_LIMITS.questions) return record
  return {
    ...record, openQuestions: [...record.openQuestions, { question: mark.text, ...(mark.options ? { options: mark.options.map(text => ({ text })) } : {}), ...as }],
    marks: record.marks.map(each => each.id === mark.id ? { ...each, state: 'resolved' as const, ...(settled ? { settled } : {}) } : each),
  }
}
/** What a mark says is left to whoever builds it, in sight, as a question that is theirs to settle. */
export function leaveToBuilder(record: SpecRecord, markId: string, now: string): SpecRecord {
  const mark = openMarks(record).find(each => each.id === markId)
  return mark ? place(record, mark, { delegated: true }, { by: 'builder', text: '', at: now }) : record
}
// An earlier version of the app may change the same Intent, here or on another computer. It writes its questions again with
// nothing but what is asked and how it was settled, and leaves alone whatever else it does not know of the record.

const isBare = ({ question: _question, answer: _answer, delegated: _delegated, ...more }: SpecQuestion): boolean => Object.keys(more).length === 0
/** The questions of an Intent that say more than that. They are kept beside it too, where that version loses nothing. */
export const questionsToKeep = (record: SpecRecord): SpecQuestion[] => record.state === 'intent' ? record.openQuestions.filter(item => !isBare(item)) : []
/** What was kept of each question that was written again. */
function keptOf(questions: readonly SpecQuestion[], kept: readonly SpecQuestion[]): Array<SpecQuestion | undefined> {
  const left = [...kept]
  return questions.map(item => { const at = left.findIndex(each => each.question === item.question), [had] = at < 0 ? [] : left.splice(at, 1); return isBare(item) ? had : undefined })
}
const isAsSettled = (a: SpecQuestion, b: SpecQuestion): boolean => (a.answer ?? '') === (b.answer ?? '') && Boolean(a.delegated) === Boolean(b.delegated)
/** The questions with what was kept of each, but for the ones that were settled in another way. */
export function questionsAsKept(questions: readonly SpecQuestion[], kept: readonly SpecQuestion[]): SpecQuestion[] {
  const known = keptOf(questions, kept)
  return questions.map((item, position) => { const had = known[position]; return had && isAsSettled(item, had) ? had : item })
}
/** The Intent with what was kept of its questions. What was settled in that version is as if it had been here: an option written out is that option, with the criteria it writes. */
export function withKeptQuestions(record: SpecRecord, kept: readonly SpecQuestion[]): SpecRecord {
  if (record.state !== 'intent' || !kept.length) return record
  const known = keptOf(record.openQuestions, kept)
  return record.openQuestions.reduce((next, item, position) => {
    const had = known[position]
    if (!had || isAsSettled(item, had)) return next
    try { return settleQuestion(next, position, item.answer ? { answer: item.answer } : item.delegated ? { delegated: true } : { open: true }, 'person') }
    // There is no room for what that answer writes: it stays as it came.
    catch { return { ...next, openQuestions: next.openQuestions.map((each, index) => index === position ? item : each) } }
  }, { ...record, openQuestions: record.openQuestions.map((item, position) => known[position] ?? item) })
}
/**
 * What an earlier version had the reader ask the person is still in front of them: it waited for their answer, and the Intent
 * was not saved without it.
 */
export function withReaderQuestions(record: SpecRecord): SpecRecord {
  return record.state !== 'intent' ? record : openMarks(record).filter(mark => mark.about === 'question' && !mark.who).reduce((next, mark) => place(next, mark, {}), record)
}

/**
 * The Intent as agreeing to it would leave it: with the recommended answer of every question nobody touched, and the
 * criteria it writes. It is what the person has to have in front to know what they agree to.
 */
export function asAgreed(record: SpecRecord): SpecRecord {
  return record.openQuestions.reduce((next, question, position) => {
    const option = question.answer || question.delegated ? -1 : recommendedOf(question)
    return option < 0 ? next : settleQuestion(next, position, { option }, 'recommended')
  }, record)
}
/**
 * The person's one gesture: the recommended answers they did not touch are taken, every criterion is accepted, what the
 * reader would still change is set aside, and the Intent is saved. What nobody recommended has to be answered first.
 */
export function agree(record: SpecRecord, given: { then: AgreedNext; via: AgreedVia; said?: Said }, now: string, repositories?: readonly BuildableRepository[]): SpecRecord {
  requireIntent(record)
  let next = acceptCriteria(asAgreed(placeQuestions(record, now)), undefined, now)
  next = { ...next, marks: next.marks.map(mark => mark.state === 'open' ? { ...mark, state: 'dismissed' as const, dismissedAt: now, settled: { by: 'person' as const, text: '', at: now } } : mark) }
  const { notStarted: _notStarted, ...saved } = saveSpec(next, now, repositories)
  return { ...saved, agreed: { at: now, via: given.via, then: given.then, ...(given.said ? { said: given.said } : {}) } }
}

/**
 * What a yes takes with it that they may not have looked at one by one: the recommended answers nobody touched, what to
 * be careful with, and what the reader would still change.
 */
export function goesWithYes(record: SpecRecord): { took: Array<{ question: string; answer: string }>; careful: string[]; setAside: string[] } {
  const settled = asAgreed(record).openQuestions
  return {
    took: record.openQuestions.flatMap((item, position) => item.answer || item.delegated || !settled[position].answer ? [] : [{ question: item.question, answer: settled[position].answer! }]),
    careful: carefulOf(record), setAside: openMarks(record).filter(mark => mark.about !== 'question').map(mark => mark.text),
  }
}
/** They have it started again: what kept it from starting before says nothing now. */
export const triedAgain = ({ notStarted: _notStarted, ...record }: SpecRecord): SpecRecord => record
export type NotStartedWhy = Pick<NonNullable<SpecRecord['notStarted']>, 'reason' | 'code' | 'details'>
/** It is saved, and its building could not start. */
export function noteNotStarted(record: SpecRecord, mode: SpecMode, { reason, code, details }: NotStartedWhy, now: string): SpecRecord {
  if (record.state !== 'saved') return record
  return touch(record, now, { notStarted: { mode, reason: clean(reason, 100_000, 'The reason').slice(0, SPEC_LIMITS.reason), at: now, ...(code ? { code } : {}), ...(details?.length ? { details: details.slice(0, 20).map(detail => detail.slice(0, SPEC_LIMITS.reason)) } : {}) } })
}

/** Whether nothing is written of its building yet: what the person agreed to can still be taken back. Its checkout may say more. */
export const isUntouched = (record: SpecRecord): boolean => (record.state === 'saved' || record.state === 'building')
  && !(record.proofs.length || record.amendments.length || record.reviews.length || record.delivery || record.decisions.some(item => !item.defining))
/** Why it can no longer be taken back. */
export const ALREADY_WORKED = 'Something was already done for this Spec: stop it, amend it or discard it.'
/**
 * What agreeing did, undone while nothing was built: an Intent again, with the recommended answers open as they were and
 * the marks it set aside open too. Whatever they said before does not agree to it again: they have just taken it back.
 */
export function reopenIntent(record: SpecRecord, now: string): SpecRecord {
  if (record.state !== 'saved' && record.state !== 'building') refuse('invalid-state', 'Only a Spec that was just agreed to is taken back to an Intent.')
  if (!isUntouched(record)) refuse('being-built', ALREADY_WORKED)
  const { savedAt: _savedAt, mode: _mode, stop: _stop, agreed, notStarted: _notStarted, ...rest } = record
  let next: SpecRecord = { ...rest, state: 'intent', marks: rest.marks.map(mark => {
    if (mark.state !== 'dismissed' || !agreed || mark.dismissedAt !== agreed.at) return mark
    const { dismissedAt: _dismissedAt, settled: _settled, ...open } = mark
    return { ...open, state: 'open' as const }
  }) }
  next.openQuestions.forEach((question, position) => { if (question.settledBy === 'recommended') next = settleQuestion(next, position, { open: true }, 'recommended') })
  return touch(settleBeyond(next, CARD_LIMITS.asked), now, inFrontAgain(now))
}

/**
 * Their last gesture on it, undone while nothing was built. The one that agreed to it leaves an Intent again; a start they
 * asked for afterwards, by itself, leaves the Spec as it was saved.
 */
export function undoGesture(record: SpecRecord, now: string): SpecRecord {
  if (record.state === 'saved' && !record.agreed) refuse('invalid-state', 'It was saved with nothing agreed that can be taken back.')
  if (record.state !== 'building' || record.agreed?.then === 'live' || record.agreed?.then === 'alone') return reopenIntent(record, now)
  if (!isUntouched(record)) refuse('being-built', ALREADY_WORKED)
  const { mode: _mode, stop: _stop, ...rest } = record
  return touch({ ...rest, state: 'saved' }, now, {})
}

/**
 * Everything that agreeing to an Intent agrees to, in one text: two that say the same give the same. What comes after it is
 * not in it: a yes takes none of it, and still holds once those lines are steps of its plan.
 */
function wording(record: SpecRecord): string {
  return JSON.stringify([record.title, record.problem, record.outcome, activeCriteria(record).map(item => [item.id, item.text, item.kind, item.shown ?? '']), record.constraints, record.outOfScope, record.repositoryIds ?? [],
    record.openQuestions.map(item => [item.question, item.options ?? [], item.changes ?? '', item.answer ?? '', item.delegated ?? false]), record.decisions.filter(item => item.defining).map(item => [item.id, item.text, item.reason, item.otherwise ?? null]),
    record.seeing ?? '', record.completes ?? '', record.sketch?.hash ?? '', record.careful ?? [], isSmall(record)])
}
/**
 * A small change, while it stays within what one is: it is read once and built lightly. It is measured by what was
 * presented: neither what a choice changes nor a question that came from the reader makes it another size.
 */
export function isSmall(record: SpecRecord): boolean {
  const isFromReader = ({ question }: SpecQuestion): boolean => record.marks.some(mark => mark.about === 'question' && (mark.text === question || mark.settled?.text === question))
  return record.small?.on === true && activeCriteria(withoutChoices(record)).length <= CARD_LIMITS.smallCriteria && record.openQuestions.filter(item => !isFromReader(item)).length <= CARD_LIMITS.smallQuestions
    && (record.repositoryIds?.length ?? 0) <= 1 && !record.completes
}
/** How many looks the reader may take at it: one more at what the first one made change, unless it is small and nothing in it is delicate. */
export const looksFor = (record: SpecRecord): number => isSmall(record) && !carefulOf(record).length ? 1 : 2
/** What it may collide with as it stands: said of the whole, or of what was chosen or would be taken by agreeing. */
export function carefulOf(record: SpecRecord): string[] {
  const chosen = record.openQuestions.map(item => item.delegated ? undefined : item.options?.find(option => item.answer ? option.text === item.answer : option.recommended))
  const turned = record.decisions.filter(item => item.turned && item.otherwise?.text === item.text).map(item => item.otherwise)
  return [...new Set([...(record.careful ?? []), ...[...chosen, ...turned].flatMap(item => item?.careful ? [item.careful] : [])])]
}
/**
 * Which Intent the person has in front: what it says and what the reader left marked, since agreeing sets that aside.
 * Their gesture sends it back, so that it never agrees to one they have not seen.
 */
export function cardVersion(record: SpecRecord, hash: Hash): string { return hash(JSON.stringify([wording(record), openMarks(record).map(mark => [mark.id, mark.text])])).slice(0, 16) }
/**
 * What the person can read of it, and nothing that comes and goes while it is read: neither marks nor a question that was
 * left to whoever builds it. A gesture that waited for the reading goes on when this is what they had in front.
 */
function wordsOf(record: SpecRecord, hash: Hash): string {
  return hash(wording({ ...record, openQuestions: record.openQuestions.filter(item => !item.delegated || item.settledBy === 'person') })).slice(0, 16)
}

export const INTENT_STAGES = ['incomplete', 'checking', 'failed', 'asks', 'unread', 'ready'] as const
export type IntentStage = typeof INTENT_STAGES[number]
export interface IntentView {
  /** The first that applies, in the order of `INTENT_STAGES`. `asks`: a question without a recommended answer waits. */
  stage: IntentStage
  /** Questions nobody has touched, with a recommended answer or without. */
  asks: number
  /** The light way of a small change (`isSmall`). */
  small: boolean
  /** False: it was written without opening the project. */
  looked: boolean
  version: string
  /** What `version` says of its words alone (`wordsOf`). */
  words: string
}
/** A plan as one card. `first`: the step it starts with, for whoever builds it with them: what the others ask can wait for their turn. */
export interface PlanView extends IntentView { first?: { id: number; stage: IntentStage; asks: number } }
/** What code can tell is missing of an Intent, leaving out what agreeing itself does. */
export const lacking = (record: SpecRecord, repositories?: readonly BuildableRepository[]): string[] => mechanicalProblems({ ...record, openQuestions: [], criteria: record.criteria.map(item => ({ ...item, accepted: true })) }, repositories)
/** The questions that hold a yes back: nobody recommends an answer, and the person has not given one. */
export const unanswered = (record: SpecRecord): SpecQuestion[] => untouchedQuestions(record).filter(item => recommendedOf(item) < 0)
/** It says that somebody is reading it, or settling what was marked in it. */
export const saysAtIt = ({ reading, autoCheck }: Pick<SpecRecord, 'reading' | 'autoCheck'>): boolean => reading?.state === 'reading' || reading?.state === 'settling' || autoCheck?.state === 'running'
/** How an Intent stands, for every screen. `repositories`: the project's, when they have to be named. */
export function intentView(record: SpecRecord, hash: Hash, repositories?: readonly BuildableRepository[]): IntentView {
  const untouched = untouchedQuestions(record), scope = readerScope(record, hash), lacks = lacking(record, repositories)
  const reading = record.reading?.state, checking = saysAtIt(record)
  const stage: IntentStage = lacks.length ? 'incomplete' : checking ? 'checking' : reading === 'failed' ? 'failed'
    : unanswered(record).length ? 'asks' : scope.full || scope.body || scope.criteria.length ? 'unread' : 'ready'
  return { stage, asks: untouched.length, small: isSmall(record), looked: reading !== 'not-looked' && !record.reading?.unlooked, version: cardVersion(record, hash), words: wordsOf(record, hash) }
}
/** The Intents of a plan as one card: the stage of the step that is furthest behind, what all of them ask, and one version for them. `starts`: the step it starts with, which may be saved already. */
export function planView(records: readonly SpecRecord[], hash: Hash, { starts = records[0], repositories }: { starts?: SpecRecord; repositories?: readonly BuildableRepository[] } = {}): PlanView {
  const steps = records.map(record => intentView(record, hash, repositories)), stage = INTENT_STAGES.find(each => steps.some(step => step.stage === each)) ?? 'ready', own = steps[records.findIndex(({ id }) => id === starts?.id)]
  return { stage, asks: askedOnce(records).length, ...(starts ? { first: { id: starts.id, stage: own?.stage ?? 'ready', asks: own?.asks ?? 0 } } : {}), small: false, looked: steps.every(step => step.looked), version: hash(steps.map(step => step.version).join(',')).slice(0, 16), words: hash(steps.map(step => step.words).join(',')).slice(0, 16) }
}
