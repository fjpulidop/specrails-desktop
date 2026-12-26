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
  SPEC_LIMITS, acceptCriteria, activeCriteria, changeIntentItem, clean, cleanList, fields, mechanicalProblems, nextId, openMarks, proposeIntent,
  readCareful, readPrepared, readShown, readerScope, refuse, rewordCriterion, saveSpec, seenByReader, touch,
  type AgreedNext, type AgreedVia, type BuildableRepository, type IntentInput, type IntentReading, type PreparedCriterion, type ReaderMark, type ReadingFailure, type Said, type SpecActor, type SpecDecision, type SpecFound, type SpecMode, type SpecQuestion, type SpecRecord, type WrittenCriterion,
} from './spec-record'

export const CARD_LIMITS = {
  /** Questions that may wait for the person in what an agent presents. */
  asked: 3,
  decisions: 12, otherwise: 600, places: 12, path: 400, symbol: 200, why: 300, today: 1500, leads: 8, seeing: 300, completes: 600,
  answer: 600, pictures: 12, sketchNote: 300, sketchBytes: 65_536, careful: 3,
  /** A small change stays one while it has no more than this. */
  smallCriteria: 4, smallQuestions: 2,
} as const

type Hash = (text: string) => string

/** What an agent sends of an Intent, whole or in part. Only what it names changes. */
export interface DefineInput extends Omit<IntentInput, 'openQuestions'> {
  openQuestions?: Array<Omit<SpecQuestion, 'settledBy' | 'wrote' | 'said'> & { /** Reader's marks it answers. */ answers?: string[] }>
  /** The whole list as it should stand. An entry with the `id`, or the words, of one that exists is that one. */
  decisions?: Array<{ id?: string; text: string; reason: string; otherwise?: string | { text: string; criteria?: PreparedCriterion[]; careful?: string }; answers?: string[] }>
  found?: Omit<SpecFound, 'at' | 'commits'>
  seeing?: string
  completes?: string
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
 * them between its steps.
 */
export interface HostKnows { said?: Said | null; front?: { said: Said; record: SpecRecord }; commits?: SpecFound['commits']; pictures?: SpecRecord['pictures']; /** Null takes it out. */ sketch?: SpecRecord['sketch'] | null; asks?: number }

const DECISION_FORM = 'A decision is sent as { id?, text, reason, otherwise?: { text, criteria? }, answers?: [reader\'s mark ids it answers] }.'
const FOUND_FORM = 'What was found is sent as { places: [{ path, symbol?, why }], today?, reuse?, commands?, discarded? }.'
const DROP_FORM = 'What goes is named in drop: the ids of criteria and decisions, and the text of questions.'
const MARK_FORM = 'A mark that is already answered is sent as { id: "M1", answer, where: a path of the project, or "conversation" }.'

function requireIntent(record: SpecRecord): void { if (record.state !== 'intent') refuse('not-an-intent', 'This Spec is already saved: its criteria change only through an amendment.') }
/** Neither answered nor left to the agent. */
export const untouchedQuestions = (record: Pick<SpecRecord, 'openQuestions'>): SpecQuestion[] => record.openQuestions.filter(item => !item.answer && !item.delegated)
const recommendedOf = (question: SpecQuestion): number => question.options?.findIndex(option => option.recommended) ?? -1
const list = (value: unknown, form: string): unknown[] => Array.isArray(value) ? value : value === undefined || value === null ? [] : typeof value === 'object' || typeof value === 'string' ? [value] : refuse('missing-field', form)

/**
 * Presents or corrects an Intent, with everything around its criteria. An agent's call never undoes what the person
 * did with their own hand (a criterion they wrote, a question they settled, a decision they turned over), unless it
 * carries the words in which they asked for it.
 */
export function defineIntent(record: SpecRecord, input: DefineInput, by: SpecActor, now: string, knows: HostKnows = {}): SpecRecord {
  requireIntent(record)
  const { openQuestions, decisions, found, seeing, completes, marks, small, careful, keep, drop, ...rest } = withTheRest(record, input)
  const asked = openQuestions === undefined ? undefined : list(openQuestions, 'The open questions must be a list.')
  const first = by === 'agent' && !record.wordedAt, said = first ? undefined : knows.said ?? undefined
  const theirs = by === 'agent' && !said
  let next = proposeIntent(record, {
    ...rest,
    ...(rest.criteria !== undefined && theirs ? { criteria: withTheirCriteria(record, rest.criteria) } : {}),
    ...(asked ? { openQuestions: (theirs ? withTheirQuestions(record, asked) : asked) as SpecQuestion[] } : {}),
  }, by, now)
  if (by === 'agent') next = withChoicesReworded(record, next)
  if (asked && theirs) {
    // What they settled stands as they left it, whatever was sent about it.
    next = { ...next, openQuestions: next.openQuestions.map(item => record.openQuestions.find(known => known.question === item.question && known.settledBy === 'person') ?? item) }
  }
  // What a choice writes is written with it, unless the call brings the whole list of criteria as it should stand.
  const writes = input.criteria === undefined || Boolean(keep)
  if (asked && said) {
    for (const [position, item] of next.openQuestions.entries()) {
      const known = record.openQuestions.find(each => each.question === item.question)
      if ((item.answer ?? '') === (known?.answer ?? '') && Boolean(item.delegated) === Boolean(known?.delegated)) continue
      next = { ...next, openQuestions: next.openQuestions.map((each, index) => index === position && known?.wrote ? { ...each, wrote: known.wrote } : each) }
      next = settleQuestion(next, position, item.answer ? { answer: item.answer } : item.delegated ? { delegated: true } : { open: true }, 'person', said, writes)
    }
  }
  for (const written of asked ?? []) {
    const item = fields(written)
    const question = item && next.openQuestions.find(each => each.question === (item.question ?? item.text))
    if (item && question) next = resolveMarks(next, item.answers, mark => ({ ...mark, settled: { by, text: question.question, at: now } }))
  }
  if (decisions !== undefined) next = decide(next, list(decisions, DECISION_FORM), by, now, writes, said)
  if (found !== undefined) next = { ...next, found: { ...readFound(found, now), ...(knows.commits?.length ? { commits: knows.commits } : {}) } }
  if (seeing !== undefined) next = withText(next, 'seeing', clean(seeing ?? '', CARD_LIMITS.seeing, 'How the person will see it'))
  if (completes !== undefined) next = withText(next, 'completes', clean(completes ?? '', CARD_LIMITS.completes, 'What it completes later'))
  if (small !== undefined && (!theirs || record.small?.by !== 'person')) next = { ...next, small: { on: small === true, by: theirs ? 'agent' : 'person' } }
  if (careful !== undefined) {
    const { careful: _careful, ...others } = next, lines = cleanList(careful ?? undefined, 'What to be careful with', CARD_LIMITS.careful).map(readCareful)
    next = lines.length ? { ...others, careful: lines } : others
  }
  if (knows.pictures?.length) next = { ...next, pictures: knows.pictures.slice(-CARD_LIMITS.pictures) }
  if (knows.sketch !== undefined) { const { sketch: _sketch, ...others } = next; next = knows.sketch ? { ...others, sketch: knows.sketch } : others }
  for (const entry of marks === undefined ? [] : list(marks, MARK_FORM)) {
    const item = fields(entry)
    if (!item || typeof item.id !== 'string') refuse('missing-field', MARK_FORM)
    next = settleMark(next, item.id, { answer: item.answer, where: item.where }, now)
  }
  next = withOwnNumbers(next)
  if (asked && theirs) next = settleBeyond(next, knows.asks ?? CARD_LIMITS.asked)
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
function piecesChanged(before: SpecRecord, after: SpecRecord): PieceChanged[] | undefined {
  const apart = (record: SpecRecord): string => JSON.stringify([record.repositoryIds ?? [], record.completes ?? ''])
  const toSee = (record: SpecRecord): string[] => [...untouchedQuestions(record).map(item => JSON.stringify([item.question, item.options ?? [], item.changes ?? ''])), ...record.careful ?? []]
  if (apart(before) !== apart(after) || toSee(after).some(item => !toSee(before).includes(item))) return undefined
  const between = (was: ReadonlyMap<string, string>, is: ReadonlyMap<string, string>): PieceChanged[] => {
    const stays = [...is.keys()].filter(key => was.has(key) && was.get(key) !== is.get(key)), gone = [...was.keys()].filter(key => !is.has(key)), come = [...is.keys()].filter(key => !was.has(key))
    // Something that goes and something that comes in its place are one piece.
    const others = (come.length >= gone.length ? come : gone).map((key, at): PieceChanged => [key, come[at] && gone[at] ? rewording(was.get(gone[at])!, is.get(come[at])!) : key])
    return [...stays.map((key): PieceChanged => [key, rewording(was.get(key)!, is.get(key)!)]), ...others]
  }
  const chosen = new Set([before, after].flatMap(record => choicesOf(record).flatMap(choice => choice.wrote.map(item => item.id))))
  const criteria = (record: SpecRecord): Map<string, string> => new Map(activeCriteria(record).filter(item => !chosen.has(item.id)).map(item => [item.id, JSON.stringify([item.text, item.kind])]))
  const decisions = (record: SpecRecord): Map<string, string> => new Map(record.decisions.filter(item => item.defining).map(item => [item.id, JSON.stringify([item.text, item.reason, item.otherwise ?? null])]))
  const lines = (record: SpecRecord): Map<string, string> => new Map([...record.constraints.map(line => `+ ${line}`), ...record.outOfScope.map(line => `- ${line}`)].map(line => [line, line]))
  const whole = (record: SpecRecord): Map<string, string> => new Map([['problem', record.problem], ['outcome', record.outcome]])
  return [whole, criteria, decisions, lines].flatMap(of => between(of(before), of(after)))
}
/** Only what they asked for in passing is left to be read. Their yes may have come with it. */
export const isInPassing = (record: Pick<SpecRecord, 'passed' | 'readerSeen'>): boolean => record.passed !== undefined && record.readerSeen !== undefined

/** Every choice that stands and wrote something: the answer to a question, or a decision the person turned over. */
function choicesOf(record: SpecRecord): Array<{ wrote: WrittenCriterion[] }> {
  return [...record.openQuestions.map(item => item.wrote), ...record.decisions.map(item => item.turned?.wrote)].flatMap(wrote => wrote?.length ? [{ wrote }] : [])
}
/** Changes what the choices of the record keep of what they wrote. */
function mapWritten(record: SpecRecord, change: (item: WrittenCriterion) => WrittenCriterion): SpecRecord {
  return {
    ...record,
    openQuestions: record.openQuestions.map(item => item.wrote ? { ...item, wrote: item.wrote.map(change) } : item),
    decisions: record.decisions.map(item => item.turned?.wrote ? { ...item, turned: { ...item.turned, wrote: item.turned.wrote.map(change) } } : item),
  }
}
/** What a choice wrote is still its own when the agent words it better: taking the choice back takes it back too. */
function withChoicesReworded(before: SpecRecord, after: SpecRecord): SpecRecord {
  return mapWritten(after, item => {
    const text = after.criteria.find(criterion => criterion.id === item.id)?.text
    return text !== undefined && text !== item.text && before.criteria.some(criterion => criterion.id === item.id && criterion.text === item.text) ? { ...item, text } : item
  })
}

const nameOf = (entry: unknown): string => { const item = fields(entry); return String(item ? item.id ?? item.question ?? item.text ?? '' : entry).trim() }
/** The lists of a correction (`keep`, `drop`) made whole: what it does not name stays as it is written, in its place. */
function withTheRest(record: SpecRecord, input: DefineInput): DefineInput {
  const gone = new Set(list(input.drop, DROP_FORM).map(item => String(item).trim()))
  const numbered = input.criteria === undefined ? input : { ...input, criteria: list(input.criteria, 'The criteria must be a list.').map(entry => newWhenUnknown(record, entry)) as DefineInput['criteria'] }
  if (!input.keep && !gone.size) return numbered
  const whole = (known: ReadonlyArray<{ names: string[]; as: Record<string, unknown> }>, sent: unknown, form: string): unknown[] | undefined => {
    if (sent === undefined && !known.some(item => item.names.some(name => gone.has(name)))) return undefined
    const given = list(sent, form)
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
    openQuestions: whole(record.openQuestions.map(item => ({ names: [item.question], as: { question: item.question, ...(item.answer ? { answer: item.answer } : {}), ...(item.delegated ? { delegated: true } : {}) } })), input.openQuestions, 'The open questions must be a list.'),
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
  const own = <T extends { criteria?: PreparedCriterion[] }>(choice: T): T => choice.criteria?.some(item => neverIssued(record, item.id)) ? { ...choice, criteria: choice.criteria.map(item => newWhenUnknown(record, item) as PreparedCriterion) } : choice
  return {
    ...record,
    openQuestions: record.openQuestions.map(question => question.options ? { ...question, options: question.options.map(own) } : question),
    decisions: record.decisions.map(decision => decision.otherwise ? { ...decision, otherwise: own(decision.otherwise) } : decision),
  }
}

/**
 * The criteria sent, with the ones that are the person's as they left them: what they wrote, and what a choice of theirs
 * wrote, when the list leaves it out or brings back what it said before.
 */
function withTheirCriteria(record: SpecRecord, sent: NonNullable<IntentInput['criteria']>): NonNullable<IntentInput['criteria']> {
  const known = activeCriteria(record), written = choicesOf(record).flatMap(choice => choice.wrote)
  const chosen = known.filter(criterion => written.some(item => item.id === criterion.id && item.text === criterion.text))
  const given = (Array.isArray(sent) ? sent : [sent]).map(entry => {
    const item = fields(entry), text = item ? item.text : entry
    const mine = chosen.find(criterion => (typeof item?.id !== 'string' || item.id === criterion.id) && written.some(each => each.id === criterion.id && each.before?.text === text))
    return mine ? { ...(item ?? {}), id: mine.id, text: mine.text } : entry
  }) as NonNullable<IntentInput['criteria']>
  const named = new Set(given.map(entry => typeof entry === 'string' ? entry : entry?.id ?? entry?.text))
  const missing = known.filter(criterion => (criterion.proposedBy === 'person' || chosen.includes(criterion)) && !named.has(criterion.id) && !named.has(criterion.text))
  return missing.length ? [...given, ...missing.map(criterion => ({ id: criterion.id, text: criterion.text }))] : given
}
function withTheirQuestions(record: SpecRecord, sent: readonly unknown[]): unknown[] {
  const named = new Set(sent.map(entry => typeof entry === 'string' ? entry.trim() : String(fields(entry)?.question ?? fields(entry)?.text ?? '').trim()))
  return [...record.openQuestions.filter(item => item.settledBy === 'person' && !named.has(item.question)), ...sent]
}
function withText(record: SpecRecord, key: 'seeing' | 'completes', text: string): SpecRecord {
  const { [key]: _before, ...rest } = record
  return text ? { ...rest, [key]: text } : rest
}

function resolveMarks(record: SpecRecord, answers: unknown, resolve: (mark: ReaderMark) => ReaderMark): SpecRecord {
  if (answers === undefined || answers === null) return record
  const ids = (Array.isArray(answers) ? answers : [answers]).map(id => String(id).trim()).filter(Boolean)
  for (const id of ids) if (!record.marks.some(mark => mark.id === id)) refuse('unknown-mark', `There is no mark ${id}`)
  return { ...record, marks: record.marks.map(mark => ids.includes(mark.id) && mark.state === 'open' ? { ...resolve(mark), state: 'resolved' as const } : mark) }
}

/** The decisions of defining, as the agent sends them. What the person turned over stays as they left it. */
function decide(record: SpecRecord, sent: readonly unknown[], by: SpecActor, now: string, writes: boolean, said?: Said): SpecRecord {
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
    // They asked for something else in their own words.
    if (existing && said && !existing.turned && existing.text !== text) {
      next = turnDecision(next, existing.id, { instead: text }, now, said, writes)
      kept.push(next.decisions.find(each => each.id === existing.id)!)
      continue
    }
    if (existing?.turned) { kept.push(existing); continue }
    const reason = clean(item.reason ?? existing?.reason ?? '', SPEC_LIMITS.reason, 'The reason')
    if (!reason) refuse('reason-required', 'A decision needs its reason.')
    const otherwise = item.otherwise === undefined ? existing?.otherwise : readOtherwise(item.otherwise)
    let decision: SpecDecision
    if (existing) {
      const { otherwise: _otherwise, ...bare } = existing
      decision = { ...bare, text, reason, ...(otherwise ? { otherwise } : {}) }
    } else {
      const issued = nextId(next, 'D')
      next = { ...next, counters: issued.counters }
      decision = { id: issued.id, text, reason, at: now, by, defining: true, ...(otherwise ? { otherwise } : {}) }
    }
    kept.push(decision)
    next = resolveMarks(next, item.answers, mark => ({ ...mark, answeredBy: decision.id }))
  }
  const turned = known.filter(item => item.turned && !kept.some(each => each.id === item.id))
  const defining = [...kept, ...turned]
  if (defining.length > CARD_LIMITS.decisions) refuse('too-many', `An Intent carries at most ${CARD_LIMITS.decisions} decisions: keep the ones the person would want to know about.`)
  return { ...next, decisions: [...next.decisions.filter(item => !item.defining), ...defining] }
}
function readOtherwise(written: unknown): SpecDecision['otherwise'] {
  if (written === null || written === '') return undefined
  const item = typeof written === 'string' ? { text: written } : fields(written)
  if (!item) refuse('missing-field', DECISION_FORM)
  const text = clean(item.text, CARD_LIMITS.otherwise, 'The other way'), criteria = readPrepared((item as { criteria?: unknown }).criteria), careful = readCareful((item as { careful?: unknown }).careful)
  return text ? { text, ...(criteria.length ? { criteria } : {}), ...(careful ? { careful } : {}) } : undefined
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
  return { at: now, places, ...(today ? { today } : {}), ...lines('reuse', 'What can be reused'), ...lines('commands', 'The commands seen to work'), ...lines('discarded', 'What was ruled out') }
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

/**
 * Writes the criteria a choice carries, and what they said before, so that it can be taken back. One about a criterion
 * that is not there any more is written as a new one when the person chose it (`theirs`), and left out when nobody did.
 */
function write(record: SpecRecord, prepared: readonly PreparedCriterion[] | undefined, theirs: boolean): { record: SpecRecord; wrote: WrittenCriterion[] } {
  let next = record
  const wrote: WrittenCriterion[] = []
  for (const item of prepared ?? []) {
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
  return { record: next, wrote }
}
/** Takes back what a choice wrote, except what was reworded by hand since. A later choice that wrote over it goes on from what was there before. */
function takeBack(record: SpecRecord, wrote: readonly WrittenCriterion[] | undefined): SpecRecord {
  if (!wrote?.length) return record
  const over = (item: WrittenCriterion): WrittenCriterion | undefined => wrote.find(mine => mine !== item && mine.id === item.id && mine.text === item.before?.text)
  const next = mapWritten(record, item => {
    const mine = over(item)
    if (!mine) return item
    const { before: _before, ...rest } = item
    return mine.before ? { ...rest, before: mine.before } : rest
  })
  return { ...next, criteria: next.criteria.flatMap(criterion => {
    const written = wrote.find(item => item.id === criterion.id && item.text === criterion.text)
    if (!written) return [criterion]
    return written.before ? [{ id: criterion.id, ...written.before }] : []
  }) }
}
/**
 * The choices about a criterion that is not there any more, in words for the agent: an answer that wrote nothing, which
 * nobody would prove, and an option or another way that would write nothing.
 */
export function strandedChoices(record: SpecRecord): string[] {
  const gone = (prepared: readonly PreparedCriterion[] | undefined): string[] => (prepared ?? []).flatMap(item => item.id && !activeCriteria(record).some(criterion => criterion.id === item.id) ? [item.id] : [])
  const lines = record.openQuestions.flatMap(question => (question.options ?? []).flatMap(option => {
    const ids = gone(option.criteria)
    if (!ids.length || question.delegated || (question.answer !== undefined && question.answer !== option.text)) return []
    if (question.answer === undefined) return [`The option "${option.text}" of "${question.question}" rewords ${ids.join(', ')}, which is gone: send its criteria again.`]
    return question.wrote?.length ? [] : [`The answer "${option.text}" to "${question.question}" was about ${ids.join(', ')}, which is gone: write it as a criterion.`]
  }))
  return [...lines, ...record.decisions.flatMap(item => {
    const ids = item.defining && !item.turned ? gone(item.otherwise?.criteria) : []
    return ids.length ? [`The other way of ${item.id} rewords ${ids.join(', ')}, which is gone: send its criteria again.`] : []
  })]
}

/** What is said, whatever its case, its spaces and how it ends. */
const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!。]+$/, '').trim()

export type QuestionAnswer = { option: number } | { answer: string } | { delegated: true } | { open: true }
/** The person settles a question, or takes back what they had said. An option writes the criteria it carries. */
export function answerQuestion(record: SpecRecord, position: number, given: QuestionAnswer, now: string, said?: Said): SpecRecord {
  return touch(settleQuestion(record, position, given, 'person', said), now, {})
}
function settleQuestion(record: SpecRecord, position: number, given: QuestionAnswer, by: 'person' | 'recommended', said?: Said, writes = true): SpecRecord {
  requireIntent(record)
  const current = record.openQuestions[position]
  if (!current) refuse('missing-field', `There is no open question at position ${String(position)}.`)
  const { answer: _answer, delegated: _delegated, settledBy: _settledBy, wrote: before, said: _said, ...asked } = current
  let next = takeBack(record, before), settled: SpecQuestion = asked
  const mine = { settledBy: by, ...(said ? { said } : {}) }
  if ('option' in given) {
    const option = asked.options?.[given.option]
    if (!option) refuse('missing-field', `The question has no option at position ${String(given.option)}.`)
    const written = write(next, writes ? option.criteria : [], by === 'person')
    next = written.record
    settled = { ...asked, answer: option.text, ...mine, ...(written.wrote.length ? { wrote: written.wrote } : {}) }
  } else if ('answer' in given) {
    const answer = clean(given.answer, SPEC_LIMITS.text, 'An answer')
    if (!answer) refuse('missing-field', 'An answer, an option, delegated: true to leave it to the agent, or open: true to take it back.')
    // Written out, an option is that option.
    const option = asked.options?.findIndex(item => plain(item.text) === plain(answer)) ?? -1
    if (option >= 0) return settleQuestion(record, position, { option }, by, said, writes)
    settled = { ...asked, answer, ...mine }
  } else if ('delegated' in given) settled = { ...asked, delegated: true, ...mine }
  return { ...next, openQuestions: next.openQuestions.map((item, index) => index === position ? settled : item) }
}

/**
 * An agent asks more than may wait for the person at once. The first ones are what changes the work most: of the others
 * the recommended answer is taken, in sight and theirs to change, and one without it is left to whoever builds it.
 */
function settleBeyond(record: SpecRecord, most: number): SpecRecord {
  return untouchedQuestions(record).slice(Math.max(0, most)).reduce((next, { question }) => {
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
export function turnDecision(record: SpecRecord, id: string, given: DecisionTurn, now: string, said?: Said, writes = true): SpecRecord {
  requireIntent(record)
  const current = record.decisions.find(item => item.id === id && item.defining)
  if (!current) refuse('unknown-decision', `There is no decision ${id} to change.`)
  const { turned, ...bare } = current
  const own = turned ? { text: turned.text, reason: turned.reason } : { text: current.text, reason: current.reason }
  let next = takeBack(record, turned?.wrote)
  let decision: SpecDecision = { ...bare, ...own, by: 'agent' }
  if (!('back' in given)) {
    const text = 'turn' in given ? current.otherwise?.text ?? '' : clean(given.instead, SPEC_LIMITS.text, 'What you want instead')
    if (!text) refuse('missing-field', 'turn' in given ? `${id} offers no other way: say what you want instead.` : 'Say what you want instead.')
    const written = write(next, writes && text === current.otherwise?.text ? current.otherwise.criteria : undefined, true)
    next = written.record
    decision = { ...bare, text, reason: '', by: 'person', turned: { ...own, at: now, ...(written.wrote.length ? { wrote: written.wrote } : {}), ...(said ? { said } : {}) } }
  }
  return touch({ ...next, decisions: next.decisions.map(item => item.id === id ? decision : item) }, now, {})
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
    return item.text === undefined && item.kind === undefined ? next : changeIntentItem(next, change, 'person', now)
  }
  return changeIntentItem(record, change, 'person', now)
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
  return touch(next, now, { ...closed, ...(record.readerSeen ? { readerSeen: seenByReader(next, hash, now) } : {}), ...(asks ? inFrontAgain(now) : {}) })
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
/** What a mark asks becomes a question of the Intent, while there is room for one more. */
function place(record: SpecRecord, mark: ReaderMark, as: { delegated?: true }, settled?: ReaderMark['settled']): SpecRecord {
  if (record.openQuestions.length >= SPEC_LIMITS.questions) return record
  return {
    ...record, openQuestions: [...record.openQuestions, { question: mark.text, ...as }],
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

/** Everything the Intent says to the person, in one text: two that say the same give the same. */
function wording(record: SpecRecord): string {
  return JSON.stringify([record.title, record.problem, record.outcome, activeCriteria(record).map(item => [item.id, item.text, item.kind, item.shown ?? '']), record.constraints, record.outOfScope, record.repositoryIds ?? [],
    record.openQuestions.map(item => [item.question, item.options ?? [], item.changes ?? '', item.answer ?? '', item.delegated ?? false]), record.decisions.filter(item => item.defining).map(item => [item.id, item.text, item.reason, item.otherwise ?? null]),
    record.seeing ?? '', record.completes ?? '', record.sketch?.hash ?? '', record.careful ?? [], isSmall(record)])
}
/**
 * A small change, while it stays within what one is: it is read once and built lightly. It is measured by what was
 * presented: neither what a choice adds nor a question the reader left makes it another size.
 */
export function isSmall(record: SpecRecord): boolean {
  const chosen = new Set(choicesOf(record).flatMap(choice => choice.wrote.filter(item => !item.before).map(item => item.id)))
  const criteria = activeCriteria(record).filter(item => !chosen.has(item.id)), questions = record.openQuestions.filter(item => !record.marks.some(mark => mark.about === 'question' && mark.text === item.question))
  return record.small?.on === true && criteria.length <= CARD_LIMITS.smallCriteria && questions.length <= CARD_LIMITS.smallQuestions && (record.repositoryIds?.length ?? 0) <= 1 && !record.completes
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
/** What code can tell is missing of an Intent, leaving out what agreeing itself does. */
export const lacking = (record: SpecRecord, repositories?: readonly BuildableRepository[]): string[] => mechanicalProblems({ ...record, openQuestions: [], criteria: record.criteria.map(item => ({ ...item, accepted: true })) }, repositories)
/** The questions that hold a yes back: nobody recommends an answer, and the person has not given one. */
export const unanswered = (record: SpecRecord): SpecQuestion[] => untouchedQuestions(record).filter(item => recommendedOf(item) < 0)
/** How an Intent stands, for every screen. `repositories`: the project's, when they have to be named. */
export function intentView(record: SpecRecord, hash: Hash, repositories?: readonly BuildableRepository[]): IntentView {
  const untouched = untouchedQuestions(record), scope = readerScope(record, hash), lacks = lacking(record, repositories)
  const reading = record.reading?.state, checking = reading === 'reading' || reading === 'settling' || record.autoCheck?.state === 'running'
  const stage: IntentStage = lacks.length ? 'incomplete' : checking ? 'checking' : reading === 'failed' ? 'failed'
    : unanswered(record).length ? 'asks' : scope.full || scope.body || scope.criteria.length ? 'unread' : 'ready'
  return { stage, asks: untouched.length, small: isSmall(record), looked: reading !== 'not-looked' && !record.reading?.unlooked, version: cardVersion(record, hash), words: wordsOf(record, hash) }
}
/** A plan as one card: the stage of the step that is furthest behind, and one version for all of them. */
export function planView(steps: readonly IntentView[], hash: Hash): IntentView {
  const stage = INTENT_STAGES.find(each => steps.some(step => step.stage === each)) ?? 'ready'
  return { stage, asks: steps.reduce((sum, step) => sum + step.asks, 0), small: false, looked: steps.every(step => step.looked), version: hash(steps.map(step => step.version).join(',')).slice(0, 16), words: hash(steps.map(step => step.words).join(',')).slice(0, 16) }
}
