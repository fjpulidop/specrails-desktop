/**
 * What happened on the card of an Intent since the agent that defines it was last told: in words for the agent, and as
 * what a call of the agent may not undo, because it was written without knowing it.
 *
 * Pure: `told` is what the agent knows of the Intent, as it was kept the last time it was told something.
 */
import { isSmall, untouchedQuestions, type DefineInput } from '../../specs/domain/intent-card'
import { activeCriteria, fields, type SpecRecord } from '../../specs/domain/spec-record'

export interface IntentFacts {
  /** An Intent, or a Spec they agreed to since. */
  state: SpecRecord['state']
  title: string; problem: string; outcome: string
  criteria: Array<{ id: string; text: string; shown?: string; judgement?: true }>
  constraints: string[]; outOfScope: string[]; repositoryIds: string[]
  /** `said`: the answer. `left`: to whoever builds it. */
  questions: Array<{ question: string; said?: string; left?: true }>
  decisions: Array<{ id: string; text: string; turned?: true }>
  small: boolean
}
export function factsOf(record: SpecRecord): IntentFacts {
  return {
    state: record.state, title: record.title, problem: record.problem, outcome: record.outcome,
    criteria: activeCriteria(record).map(item => ({ id: item.id, text: item.text, ...(item.shown ? { shown: item.shown } : {}), ...(item.kind === 'judgement' ? { judgement: true as const } : {}) })),
    constraints: record.constraints, outOfScope: record.outOfScope, repositoryIds: record.repositoryIds ?? [],
    questions: record.openQuestions.map(item => ({ question: item.question, ...(item.answer ? { said: item.answer } : {}), ...(item.delegated ? { left: true as const } : {}) })),
    decisions: record.decisions.filter(item => item.defining).map(item => ({ id: item.id, text: item.text, ...(item.turned ? { turned: true as const } : {}) })),
    small: isSmall(record),
  }
}

/** The most the news may take of a turn. */
export const NEWS_LIMIT = 800
const TEXTS = { title: 'the title', problem: 'the problem', outcome: 'the outcome' } as const
const LISTS = { constraints: 'the constraints', outOfScope: 'what is out of scope' } as const

/** The news, each in a sentence, the ones that change most first. `size`: how much of a text each may quote. */
function sentences(told: IntentFacts, record: SpecRecord, size: number): string[] {
  const now = factsOf(record)
  const quote = (text: string): string => `"${text.length > size ? `${text.slice(0, size - 1).trimEnd()}…` : text}"`
  const wroteBy = (wrote: ReadonlyArray<{ id: string }> | undefined): string => wrote?.length ? ` It wrote ${wrote.map(item => item.id).join(', ')}.` : ''
  const chosen = new Map([...record.openQuestions.flatMap(item => item.wrote ?? []), ...record.decisions.flatMap(item => item.turned?.wrote ?? [])].map(item => [item.id, item.text]))
  const waiting = untouchedQuestions(record).map(item => item.question)
  return [
    ...(told.state === 'intent' ? [] : ['They took back their yes: it is an Intent again, and nothing of it is being built. Change nothing in the project and wait for what they say.']),
    ...now.questions.flatMap((item, index) => {
      const before = told.questions.find(each => each.question === item.question), full = record.openQuestions[index]
      if (!before) return waiting.includes(item.question) ? [`They are now asked too, from the reading: ${quote(item.question)}.`] : []
      if (item.said === before.said && item.left === before.left) return []
      if (item.said) return [`${full.options?.some(option => option.text === item.said) ? 'They chose' : 'They answered'} ${quote(item.said)} to ${quote(item.question)}.${wroteBy(full.wrote)}`]
      return [item.left ? `They leave ${quote(item.question)} to you.` : `They took back their answer to ${quote(item.question)}.`]
    }),
    ...now.decisions.flatMap(item => {
      const before = told.decisions.find(each => each.id === item.id)
      if (!before || (before.text === item.text && before.turned === item.turned)) return []
      return [item.turned ? `They turned ${item.id}: ${quote(item.text)}.${wroteBy(record.decisions.find(each => each.id === item.id)?.turned?.wrote)}` : `They left ${item.id} as you had it.`]
    }),
    ...now.criteria.flatMap(item => {
      const before = told.criteria.find(each => each.id === item.id)
      // What a choice of theirs wrote is said with it, unless they went on and worded it themselves.
      const text = before?.text === item.text || chosen.get(item.id) === item.text ? [] : [`They ${before || chosen.has(item.id) ? 'rewrote' : 'added'} ${item.id}: ${quote(item.text)}.`]
      const shown = before && before.shown !== item.shown && !chosen.has(item.id) ? [item.shown ? `${item.id} is shown as they say: ${quote(item.shown)}.` : `They took out how ${item.id} is shown.`] : []
      const judge = before && before.judgement !== item.judgement ? [item.judgement ? `${item.id} is theirs to judge.` : `${item.id} is not theirs to judge: it has to be proved.`] : []
      return [...text, ...shown, ...judge]
    }),
    ...told.criteria.filter(item => !now.criteria.some(each => each.id === item.id)).map(item => `They took out ${item.id}.`),
    ...(Object.keys(TEXTS) as Array<keyof typeof TEXTS>).filter(key => told[key] !== now[key]).map(key => `They changed ${TEXTS[key]}: ${quote(now[key])}.`),
    ...(Object.keys(LISTS) as Array<keyof typeof LISTS>).flatMap(key => [
      ...now[key].filter(line => !told[key].includes(line)).map(line => `They added to ${LISTS[key]}: ${quote(line)}.`),
      ...told[key].filter(line => !now[key].includes(line)).map(line => `They took out of ${LISTS[key]}: ${quote(line)}.`),
    ]),
    ...(told.small === now.small || record.small?.by !== 'person' ? [] : [now.small ? 'They want it as a small change.' : 'They want it in full, not as a small change.']),
    ...(told.repositoryIds.join() === now.repositoryIds.join() ? [] : ['They changed its repositories.']),
  ]
}
const listed = (names: readonly string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
/** The Specs they agreed to here, and that are built in conversations of their own: nothing else tells their agent. */
export function builtApart(ids: readonly number[]): string {
  const one = ids.length === 1
  return ids.length ? `They agreed to ${one ? 'Spec' : 'Specs'} ${listed(ids.map(String))}, and ${one ? 'it is built on its own, in another conversation' : 'they are built on their own, in other conversations'}. What they ask about ${one ? 'it' : 'them'} from now on is an amendment of that Spec, not a new Intent.` : ''
}
/** The news in a few lines. Empty: nothing happened. What does not fit is counted, never dropped in silence. */
export function newsOf(told: IntentFacts, record: SpecRecord, limit: number = NEWS_LIMIT): string {
  if (record.state !== 'intent') return told.state === 'intent' && record.state === 'saved' ? 'They agreed to it as it was and saved it: from now on it changes only by an amendment.' : ''
  for (const size of [300, 120, 60]) {
    const said = sentences(told, record, size)
    if (!said.length || said.join(' ').length <= limit) return said.join(' ')
    if (size > 60) continue
    const kept: string[] = []
    for (const sentence of said) { if (kept.join(' ').length + sentence.length > limit - 60) break; kept.push(sentence) }
    return `${kept.join(' ')}${kept.length ? ' ' : ''}And ${said.length - kept.length} more: read it before you change it.`
  }
  return ''
}

type Sent = Record<string, unknown>
/**
 * A call that was written before the agent knew what they changed on the card. What it says of the parts they touched is
 * left as they have it, and the rest goes on.
 */
export function withTheirHand(told: IntentFacts, record: SpecRecord, input: DefineInput): DefineInput {
  const now = factsOf(record), next: Sent = { ...input }
  for (const key of Object.keys(TEXTS) as Array<keyof typeof TEXTS>) if (told[key] !== now[key]) delete next[key]
  if (told.repositoryIds.join() !== now.repositoryIds.join()) delete next.repositoryIds
  if (Array.isArray(next.criteria)) {
    next.criteria = next.criteria.flatMap(entry => {
      const item: Sent = fields(entry) ?? { text: entry }
      const before = told.criteria.find(each => each.id === item.id || (item.id === undefined && each.text === item.text))
      if (!before) return [entry]
      const mine = now.criteria.find(each => each.id === before.id)
      // They took it out.
      if (!mine) return []
      return [{
        ...item, id: mine.id, ...(mine.text !== before.text ? { text: mine.text } : {}),
        ...(mine.shown !== before.shown && item.shown !== undefined ? { shown: mine.shown ?? null } : {}),
        ...(mine.judgement !== before.judgement && item.kind !== undefined ? { kind: mine.judgement ? 'judgement' : 'checkable' } : {}),
      }]
    })
  }
  for (const key of Object.keys(LISTS) as Array<keyof typeof LISTS>) {
    const sent = next[key]
    if (!Array.isArray(sent)) continue
    const out = told[key].filter(line => !now[key].includes(line)), added = now[key].filter(line => !told[key].includes(line))
    next[key] = [...sent.filter(line => !out.includes(line as string)), ...added.filter(line => !sent.includes(line))]
  }
  return next as DefineInput
}
