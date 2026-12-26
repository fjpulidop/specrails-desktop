/**
 * What an agent sends of an Intent, made to fit. Writing one whole takes it long, so a piece that is wrong costs that
 * piece and never the rest: a path is taken the way the project has it, what is only too long is cut, what cannot be
 * kept is left out, and the agent is told which part to send again. Only what cannot be understood at all is refused,
 * by the domain.
 *
 * Pure: whether a path is in the project is the host's to know (`Place`).
 */
import { CARD_LIMITS, untouchedQuestions, type DefineInput } from '../../specs/domain/intent-card'
import { SPEC_LIMITS, activeCriteria, fields, isAskedByThem, openMarks, refuse, type SpecFound, type SpecRecord } from '../../specs/domain/spec-record'
import type { IntentFacts } from './intent-news'

/** Where a path is in the project, however it was written (whole, or with a line at the end). Undefined: it is not there. */
export type Place = (written: string, repositoryId?: string) => { repositoryId?: string; path: string } | undefined
export interface FittedIntent {
  input: DefineInput
  /** What was not kept, in words for the agent. */
  left: string[]
  /** One of them is a part of the Intent itself: it is not read until it comes. */
  waits: boolean
}

type Item = Record<string, unknown>
const AGAIN = 'Send it again with keep: true.'
const quoted = (text: string): string => `"${text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text}"`
const cut = (text: string, limit: number): string => text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text
/** A list, also when it comes as its own JSON or as one thing alone. */
function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && /^\s*[[{]/.test(value)) { try { return listOf(JSON.parse(value)) } catch { /* it is text */ } }
  return value === undefined || value === null || value === '' ? [] : [value]
}
/** A text, also when it comes in pieces or inside an object. */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  return Array.isArray(value) ? value.map(textOf).filter(Boolean).join(' ') : textIn(fields(value))
}
const textIn = (item: Item | null): string => typeof item?.text === 'string' ? item.text.trim() : ''
/** A value given to a variable in front of a command may be a key. */
const withoutValues = (command: string): string => command.replace(/(^|\s)([A-Za-z_]\w*)=("[^"]*"|'[^']*'|\S+)/g, '$1$2=…')
/** Named the way a file of a project is, and not a word or an identifier. */
const looksLikePath = (where: string): boolean => /^[^\s]+$/.test(where) && (where.includes('/') || /\.[A-Za-z]\w{0,7}(:\d+.*)?$/.test(where))
const onlyOnce = <T>(items: readonly T[], name: (item: T) => unknown): T[] => items.filter((item, index) => items.findIndex(each => name(each) === name(item)) === index)
/**
 * The card an agent names: 12, "12", "#12" or "spec:shop/12". What cannot be read as one is refused: left out in silence,
 * the rest of the call would be written on another card, or on a new one.
 */
export function cardNamed(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const id = typeof value === 'string' ? Number(/^(?:spec:[^/]+\/)?#?(\d+)$/.exec(value.trim())?.[1]) : value
  return Number.isSafeInteger(id) && Number(id) > 0 ? Number(id) : refuse('missing-field', `spec is the number of a card, as in spec: 12, and ${JSON.stringify(value)} is none.`)
}
/** The first ones of a list, and the recommended one among them. */
function mostOptions(options: readonly unknown[]): unknown[] {
  const first = options.slice(0, SPEC_LIMITS.options), recommended = options.find(option => fields(option)?.recommended === true)
  return recommended === undefined || first.includes(recommended) ? first : [...first.slice(0, -1), recommended]
}

/** `areTheirWords`: it comes with what the person has written since they have it in front. */
export function fitIntent(record: SpecRecord | undefined, given: DefineInput, place: Place, areTheirWords = false): FittedIntent {
  const left: string[] = []
  let waits = false
  const leave = (line: string): undefined => { left.push(line); return undefined }
  const needed = (line: string): undefined => { waits = true; return leave(line) }
  const input: Item = { ...given }
  const known = record ? activeCriteria(record) : []
  const settled: Item[] = []

  const short = (item: Item, key: string, limit: number): Item => item[key] === undefined || item[key] === null ? item : { ...item, [key]: cut(textOf(item[key]), limit) }
  const marksOf = (item: Item): Item => {
    if (item.answers === undefined || item.answers === null) return item
    const ids = listOf(item.answers).map(id => String(id).trim()).filter(Boolean), there = ids.filter(id => record?.marks.some(mark => mark.id === id))
    for (const id of ids) if (!there.includes(id)) leave(`There is no mark ${id}.`)
    return { ...item, answers: there }
  }
  const criterion = (entry: unknown): Item | undefined => {
    const item = typeof entry === 'string' ? { text: entry } : fields(entry), text = textOf(item?.text ?? item?.criterion)
    if (!item || !text) return entry === '' ? undefined : needed(`A criterion came without its text. ${AGAIN}`)
    if (text.length > SPEC_LIMITS.criterion) return needed(`The criterion ${quoted(text)} has ${text.length} characters, and ${SPEC_LIMITS.criterion} is the most: say it shorter, or as two. ${AGAIN}`)
    const { criterion: _criterion, ...rest } = item
    return short(marksOf({ ...rest, text, ...(typeof item.id === 'number' ? { id: `C${item.id}` } : {}), ...(typeof item.kind === 'string' ? { kind: /^judg/i.test(item.kind.trim()) ? 'judgement' : 'checkable' } : {}) }), 'shown', SPEC_LIMITS.shown)
  }
  /** What choosing something would change. */
  const prepared = (item: Item): Item => {
    const criteria = listOf(item.criteria).map(criterion).filter(each => each !== undefined).slice(0, SPEC_LIMITS.prepared), drop = onlyOnce(listOf(item.drop).map(textOf).filter(Boolean), name => name).slice(0, SPEC_LIMITS.list)
    const { criteria: _criteria, drop: _drop, ...rest } = item
    const written = { ...rest, ...(criteria.length ? { criteria } : {}), ...(drop.length ? { drop } : {}) }
    return Object.entries({ careful: SPEC_LIMITS.careful, outcome: SPEC_LIMITS.text, seeing: SPEC_LIMITS.seeing }).reduce((all, [key, limit]) => short(all, key, limit), written)
  }
  /** Each one once, and no more than the list holds. */
  const most = <T>(items: readonly T[], name: (item: T) => unknown, limit: number, what: string): T[] => {
    const once = onlyOnce(items, name)
    if (once.length > limit) needed(`${limit} is the most ${what} of one Intent, and ${once.length - limit} were left out. Work this big is several Intents: this one is the first of them, and \`later\` says the rest.`)
    return once.slice(0, limit)
  }
  const lines = (key: 'constraints' | 'outOfScope', what: string): void => {
    if (input[key] === undefined) return
    input[key] = most(listOf(input[key]).flatMap(entry => {
      const text = textOf(entry)
      if (text.length > SPEC_LIMITS.line) { needed(`${quoted(text)} is longer than ${SPEC_LIMITS.line} characters. ${AGAIN}`); return [] }
      return text ? [text] : []
    }), item => item, SPEC_LIMITS.list, what)
  }

  if (input.title !== undefined && input.title !== null) input.title = cut(textOf(input.title), SPEC_LIMITS.title)
  for (const key of ['problem', 'outcome'] as const) {
    if (input[key] === undefined || input[key] === null) continue
    const text = textOf(input[key])
    if (text.length > SPEC_LIMITS.text) needed(`The ${key} has ${text.length} characters, and ${SPEC_LIMITS.text} is the most: it was cut. ${AGAIN}`)
    input[key] = cut(text, SPEC_LIMITS.text)
  }
  lines('constraints', 'constraints')
  lines('outOfScope', 'lines out of scope')
  if (input.criteria !== undefined) {
    const read = listOf(input.criteria).flatMap(entry => {
      const item = criterion(entry)
      if (!item) return []
      // A criterion that is not changed answers a mark by what it already says.
      const same = known.find(each => (item.id === undefined || item.id === each.id) && each.text === item.text && (item.shown === undefined || item.shown === (each.shown ?? '')))
      if (!same || !Array.isArray(item.answers)) return [item]
      const { answers, ...rest } = item
      settled.push(...(answers as string[]).map(id => ({ id, answer: same.text, where: same.id })))
      return [rest]
    })
    input.criteria = most(read, item => item.text, SPEC_LIMITS.criteria, 'criteria')
  }
  if (input.openQuestions !== undefined) {
    const read = listOf(input.openQuestions).flatMap(entry => {
      const item = typeof entry === 'string' ? { question: entry } : fields(entry), question = textOf(item?.question ?? item?.text)
      if (!item || !question) return []
      if (question.length > SPEC_LIMITS.line) { leave(`The question ${quoted(question)} is longer than ${SPEC_LIMITS.line} characters. ${AGAIN}`); return [] }
      const offered = onlyOnce(listOf(item.options), textOf), taken = mostOptions(offered)
      if (offered.length > taken.length) leave(`${SPEC_LIMITS.options} options is the most for a question: ${offered.filter(option => !taken.includes(option)).map(option => quoted(textOf(option))).join(', ')} left out of ${quoted(question)}.`)
      const options = taken.flatMap(option => { const each = typeof option === 'string' ? { text: option } : fields(option); return each && textOf(each.text) ? [short(prepared(each), 'text', SPEC_LIMITS.option)] : [] })
      const { options: _options, text: _text, ...rest } = item
      // It has been in front of them with none marked: what was not known then is theirs to say.
      const waiting = record?.openQuestions.find(each => each.question === question && !each.answer && !each.delegated && each.options?.length && !each.options.some(option => option.recommended))
      const marked = options.find(option => option.recommended === true && waiting?.options!.some(each => each.text === option.text))
      if (marked) leave(`No answer is marked in ${quoted(question)}: it waits for theirs. If they gave it, send it as its answer, with words: all they wrote, copied.`)
      const offers = marked ? options.map(({ recommended: _recommended, ...option }) => option) : options
      return [short(marksOf({ ...rest, question, ...(offers.length ? { options: offers } : {}) }), 'changes', SPEC_LIMITS.changes)]
    })
    input.openQuestions = onlyOnce(read, item => item.question)
  }
  if (input.decisions !== undefined) {
    const taken = onlyOnce(listOf(input.decisions), textOf).flatMap(entry => {
      const item = fields(entry), text = textOf(entry)
      const existing = item && record?.decisions.find(each => each.defining && (each.id === item.id || each.text === text))
      if (!text) return []
      const { id: _id, otherwise, asked: itsWord, ...rest } = item ?? {}, other = textOf(otherwise), asked = itsWord === true || itsWord === 'true'
      // Only what they asked for in words can do without one.
      if (!textOf(item?.reason) && !existing && !(asked && areTheirWords)) { leave(`The decision ${quoted(text)} needs its reason. ${AGAIN}`); return [] }
      const another = otherwise === null || otherwise === '' ? { otherwise: null } : other ? { otherwise: short(prepared({ ...(fields(otherwise) ?? {}), text: other }), 'text', CARD_LIMITS.otherwise) } : {}
      return [short(marksOf({ ...rest, text, ...(existing ? { id: existing.id } : {}), ...(asked ? { asked } : {}), ...another }), 'reason', SPEC_LIMITS.reason)]
    })
    if (taken.length > CARD_LIMITS.decisions) leave(`${CARD_LIMITS.decisions} decisions is the most: the first ones were kept.`)
    input.decisions = taken.slice(0, CARD_LIMITS.decisions)
  }
  if (input.small === 'true') input.small = true
  if (input.found !== undefined) {
    const found = fitFound(input.found, place, leave)
    if (found) input.found = found
    else delete input.found
  }
  for (const key of ['seeing', 'completes'] as const) if (input[key] !== undefined && input[key] !== null) input[key] = cut(textOf(input[key]), CARD_LIMITS[key])
  for (const [key, most, long] of [['careful', CARD_LIMITS.careful, SPEC_LIMITS.careful], ['later', CARD_LIMITS.later, CARD_LIMITS.laterLine]] as const) {
    if (input[key] !== undefined && input[key] !== null) input[key] = listOf(input[key]).map(textOf).filter(Boolean).slice(0, most).map(line => cut(line, long))
  }
  if (input.marks !== undefined || settled.length) {
    input.marks = [...settled, ...listOf(input.marks).flatMap(entry => {
      const item = fields(entry), id = textOf(item?.id)
      if (!item || !record?.marks.some(mark => mark.id === id)) { leave(id ? `There is no mark ${id}.` : 'A mark is settled with its id: marks: [{ id: "M1", answer, where }].'); return [] }
      const answer = textOf(item.answer), where = textOf(item.where)
      if (!answer || !where) { leave(`${id} needs its answer and where it is: a path of the project, or "conversation".`); return [] }
      const path = looksLikePath(where) ? place(where) : { path: where }
      if (!path) { leave(`${id} is still open: ${where} is not in the project.`); return [] }
      return [{ id, answer: cut(answer, CARD_LIMITS.answer), where: cut(path.path, CARD_LIMITS.path) }]
    })]
  }
  // Criteria and decisions go by their number, so a question is called by its own too: Q2 is the second one.
  if (input.drop !== undefined && input.drop !== null) input.drop = listOf(input.drop).map(name => record?.openQuestions[Number(/^Q(\d+)$/.exec(textOf(name))?.[1]) - 1]?.question ?? name)
  return { input: input as DefineInput, left, waits }
}

/** The questions it asked for them to settle that are settled without them, because no more may wait at once: for its agent to know. `shared`: with the other steps of a plan. */
export function settledBeyond({ openQuestions: sent }: DefineInput, stored: SpecRecord, shared: boolean): string[] {
  const asked = (Array.isArray(sent) ? sent : []).flatMap(entry => { const item = fields(entry); return item && !item.answer && !item.delegated ? [item.question] : [] })
  const beyond = stored.openQuestions.filter(item => asked.includes(item.question) && item.settledBy !== 'person' && (item.answer || item.delegated))
  const taken = beyond.filter(item => item.answer).map(item => quoted(item.question)), left = beyond.filter(item => !item.answer).map(item => quoted(item.question))
  if (!beyond.length) return []
  return [[`${CARD_LIMITS.asked} questions is the most that wait for them${shared ? ' in the whole plan' : ''}.`, ...(taken.length ? [`Of ${taken.join(', ')} the recommended answer was taken, and they can change it.`] : []), ...(left.length ? [`${left.join(', ')}: left to whoever builds it.`] : [])].join(' ')]
}

/**
 * The questions they had in front when they wrote what this call follows, that still wait and that it says nothing of:
 * what they wrote may have answered one, or left it without sense. For its agent to look at, since the button waits for
 * them. Not when what the Intent says is left as it was. `front`: the Intent as they had it when they wrote.
 */
export function notLookedAt(front: SpecRecord | undefined, { outcome, criteria, openQuestions: sent }: DefineInput, stored: SpecRecord): string[] {
  if (!front || (outcome === undefined && criteria === undefined && sent === undefined)) return []
  const named = listOf(sent).map(entry => { const item = fields(entry); return textOf(item ? item.question ?? item : entry) })
  const waited = untouchedQuestions(front).map(({ question }) => question)
  const still = untouchedQuestions(stored).flatMap(({ question }) => waited.includes(question) && !named.includes(question) ? [`"${question}"`] : [])
  if (!still.length) return []
  return [`Still waiting for them from before, and not in this call: ${still.join(', ')}. If what they wrote answers one, send that answer, with their words. If it makes no sense any more, name it in drop.`]
}

/**
 * What it sent of what is the person's, and is not written: what stands instead and what would change it, for its agent to
 * know. `knew`: what it had been told of the Intent. What they changed since is said with the news.
 */
export function notTaken(before: SpecRecord | undefined, sent: DefineInput, stored: SpecRecord, knew?: IntentFacts): string[] {
  if (!before) return []
  const dropped = onlyOnce(listOf(sent.drop).map(textOf).filter(Boolean), name => name), isWhole = !sent.keep && !dropped.length
  const known = (kind: 'criteria' | 'decisions', id: string, text: string): boolean => !knew || knew[kind].some(item => item.id === id && item.text === text)
  const criteria = activeCriteria(stored), decisions = stored.decisions.filter(item => item.defining), lines: string[] = []
  const sentItems = (list: unknown): Item[] => listOf(list).flatMap((entry): Item[] => { const item = fields(entry); return item ? [item] : typeof entry === 'string' ? [{ text: entry }] : [] })
  const isNamed = ({ id, text }: { id: string; text: string }, items: readonly Item[]): boolean => items.some(item => item.id === id || (item.id === undefined && item.text === text))
  /** Still there though its name was among what goes, or though a whole list came without it. What it sends again stays because of it. */
  const stayed = <T extends { id: string; text: string }>(kind: 'criteria' | 'decisions', items: readonly T[], list: unknown): T[] => items.filter(item => !isNamed(item, sentItems(list)) && (dropped.includes(item.id) || dropped.includes(item.text)
    || (isWhole && list !== undefined && known(kind, item.id, item.text) && before[kind].some(({ id }) => id === item.id))))
  for (const { id, proposedBy } of stayed('criteria', criteria, sent.criteria)) lines.push(proposedBy === 'person' ? `${id} stays: the user wrote it. Only their words take it out.` : `${id} stays: the user chose it. If it goes, name it in drop.`)
  for (const item of sentItems(sent.criteria)) {
    const mine = criteria.find(({ id }) => id === item.id)
    if (mine && mine.text !== item.text && known('criteria', mine.id, mine.text)) lines.push(`${mine.id} stays as the user chose it: ${quoted(mine.text)}. To change it, send only that one, with keep: true.`)
  }
  for (const { id } of stayed('decisions', decisions, sent.decisions)) lines.push(`${id} stays: it is what the user asked for. Only newer words of theirs change it, with asked: true, or take it out.`)
  const names = [before, stored].flatMap(record => [...record.criteria, ...record.decisions].flatMap(({ id, text }) => [id, text]).concat(record.openQuestions.map(({ question }) => question)))
  for (const name of dropped) {
    if (stored.openQuestions.some(({ question }) => question === name)) lines.push(`${quoted(name)} stays: the user answered it.`)
    else if (!names.includes(name) && !knew?.criteria.some(({ id }) => id === name)) lines.push(`Nothing in it is called ${quoted(name)}: there was nothing to take out.`)
  }
  for (const { question, answer } of sentItems(sent.openQuestions)) {
    const there = stored.openQuestions.find(item => item.question === question)
    if (answer !== undefined && there && there.settledBy !== 'person' && there.answer !== answer) lines.push(`The answer to ${quoted(there.question)} was not written: it is the user's to give. If they gave it, send it with words: all they wrote, copied.`)
  }
  for (const { id, text, asked } of sentItems(sent.decisions)) {
    const mine = decisions.find(item => id === undefined ? item.text === text : item.id === id)
    if (!mine) continue
    if (mine.text !== text && known('decisions', mine.id, mine.text)) lines.push(`${mine.id} stays as the user wants it: ${quoted(mine.text)}. Only newer words of theirs change it, with asked: true.`)
    else if (asked === true && !isAskedByThem(mine)) lines.push(`${mine.id} is written as yours: asked: true goes with words: all they wrote, copied.`)
  }
  const settled = [...sentItems(sent.marks).map(({ id }) => id), ...sentItems(sent.criteria).flatMap(({ answers }) => listOf(answers))]
  const open = openMarks(stored).filter(({ id }) => settled.includes(id)).map(({ id }) => id)
  if (open.length) lines.push(`${open.join(', ')} ${open.length > 1 ? 'are' : 'is'} still open: only the user can answer ${open.length > 1 ? 'them' : 'it'}. Ask it, or take a decision for them and say it as one, with answers: ${JSON.stringify(open)}.`)
  return onlyOnce(lines, line => line)
}

/** The places an agent says it looked at, as the project has them: whoever has to look at them does it before they are stored. */
export const placesIn = (found: unknown, place: Place): SpecFound['places'] => (found === undefined ? undefined : fitFound(found, place, () => undefined)?.places as SpecFound['places'] | undefined) ?? []
/** What was found, with only what is really there. When nothing it names is, the rest of it is not believed either. */
function fitFound(written: unknown, place: Place, leave: (line: string) => undefined): Item | undefined {
  const item = fields(written)
  if (!item) return leave('found was not kept: it is { places: [{ path, symbol?, why }], today?, reuse?, commands?, discarded? }.')
  const named = listOf(item.places).flatMap(entry => { const each = typeof entry === 'string' ? { path: entry } : fields(entry); return each && textOf(each.path) ? [each] : [] })
  const places = named.flatMap(each => {
    const written = textOf(each.path), there = place(written, typeof each.repositoryId === 'string' ? each.repositoryId : undefined)
    if (!there) { leave(`${written} is not in the project: look again.`); return [] }
    const symbol = textOf(each.symbol)
    return [{ ...(there.repositoryId ? { repositoryId: there.repositoryId } : {}), path: there.path, ...(symbol ? { symbol: cut(symbol, CARD_LIMITS.symbol) } : {}), why: cut(textOf(each.why), CARD_LIMITS.why) }]
  })
  if (named.length && !places.length) return undefined
  if (places.length > CARD_LIMITS.places) leave(`${CARD_LIMITS.places} places is the most: the first ones were kept.`)
  const leads = (key: string, change = (line: string) => line): Item => { const lines = listOf(item[key]).map(textOf).filter(Boolean).slice(0, CARD_LIMITS.leads).map(line => cut(change(line), SPEC_LIMITS.line)); return lines.length ? { [key]: lines } : {} }
  const today = textOf(item.today)
  return { places: places.slice(0, CARD_LIMITS.places), ...(today ? { today: cut(today, CARD_LIMITS.today) } : {}), ...leads('reuse'), ...leads('commands', withoutValues), ...leads('discarded') }
}
