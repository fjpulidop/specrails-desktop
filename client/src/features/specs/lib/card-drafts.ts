// What the person is writing on the card of an Intent, field by field, until the Spec says it; and what they wrote about
// something that has gone. By project and Spec, and outside the card, so that it outlives the card, the mission and the
// yes. No React here.

import { agreementStore, type AgreedId } from './agreement-store'
import { asAgreed, ownAnswer, type TheirChange } from './intent-card'
import { activeCriteria, type SpecRecord } from './spec-record'

/** The field where a criterion is added. Each one on its way has a field of its own, so that this one is free for the next. */
export const ADD = 'add'
/** The names of the fields about something that can go away, or change its place: they carry what it is known by. */
export const fieldOf = {
  criterion: (id: string): string => `criterion:${id}`,
  shown: (id: string): string => `shown:${id}`,
  answer: (question: string): string => `answer:${question}`,
  instead: (decision: string): string => `instead:${decision}`,
}
/** One of those: it has no place in the Intent until it is written. */
export const isAdded = (field: string): boolean => field.startsWith(`${ADD}:`)
/** What kind of field it is, and what it is about. */
const partsOf = (field: string): [kind: string, about: string] => { const [kind = ''] = field.split(':', 1); return [kind, field.slice(kind.length + 1)] }
/** Left empty, these say what they said: there is another way to take it out. */
export const saysNothingEmpty = (field: string): boolean => ['criterion', 'instead', ADD].includes(partsOf(field)[0])
/** Their answers go together, once they have written all of them: each one sets the reading going again. */
export const goesWithOthers = (field: string): boolean => ['answer', 'instead'].includes(partsOf(field)[0])
/** One line for each thing of a list, however they mark them. */
const listed = (text: string): string[] => text.split('\n').map((line) => line.trim().replace(/^[-*•]\s*/, '')).filter(Boolean)

/** What the card says in a field now. */
export function valueOf(field: string, record: SpecRecord): string {
  const [kind, about] = partsOf(field), criterion = () => record.criteria.find(({ id }) => id === about)
  switch (kind) {
    case 'title': case 'problem': return record[kind]
    case 'outcome': return asAgreed(record).outcome
    case 'outOfScope': case 'constraints': return record[kind].join('\n')
    case 'criterion': return criterion()?.text ?? ''
    case 'shown': return criterion()?.shown ?? ''
    case 'answer': { const question = record.openQuestions.find((asked) => asked.question === about); return question ? ownAnswer(question) : '' }
    default: return ''
  }
}
/** The change that says `text` in a field, where what it is about is now. Null: that is not in the Intent any more. */
export function changeOf(field: string, text: string, record: SpecRecord): TheirChange | null {
  if (record.state !== 'intent') return null
  const [kind, about] = partsOf(field), isThere = () => activeCriteria(record).some(({ id }) => id === about)
  switch (kind) {
    case 'criterion': return isThere() ? { criterion: about, text } : null
    case 'shown': return isThere() ? { criterion: about, shown: text } : null
    case 'instead': return record.decisions.some(({ id }) => id === about) ? { decision: about, instead: text } : null
    case 'answer': {
      const question = record.openQuestions.findIndex((asked) => asked.question === about)
      return question < 0 ? null : { question, asked: about, ...(text ? { answer: text } : { open: true as const }) }
    }
    case 'outOfScope': case 'constraints': return { [kind]: listed(text) }
    case ADD: return { text }
    default: return { [kind]: text }
  }
}

/** `typing`: they are at it. `said`: it goes as soon as they are not typing anywhere on the card. `writing`: it is on its way. `failed`: it could not be written. */
export type DraftState = 'typing' | 'said' | 'writing' | 'failed'
export interface Draft {
  text: string
  state: DraftState
  /** What the Spec said there when they began. */
  was: string
  /** What it is about, in words: that can go away. */
  about: string
}
/** Words of theirs with no place on the card any more, and what they were about. */
export interface Unplaced { about: string; text: string }

/** What a card has to know of all of it: it changes when a field is begun, said, written or fails, and not with each key. */
export interface CardDrafts {
  fields: ReadonlyMap<string, DraftState>
  /** The questions with an answer of theirs on its way. */
  answering: ReadonlySet<string>
  unplaced: readonly Unplaced[]
  /** What they changed was not as they had it, and nothing was done. */
  stale: boolean
}
interface Card { drafts: Map<string, Draft>; /** What ends each one as a change on its way. */ ends: Map<string, () => void>; /** Options of a question on their way. */ options: Map<string, number>; added: number; view: CardDrafts }

/** How many times each field is on the screen: two cards can show the same Intent. */
const shown = new Map<string, number>()
const NOTHING: CardDrafts = Object.freeze({ fields: new Map<string, DraftState>(), answering: new Set<string>(), unplaced: [], stale: false })
const cards = new Map<string, Card>(), listeners = new Set<() => void>()
const keyOf = (projectId: string, specId: number): string => `${projectId}:${specId}`
let version = 0
function cardOf(projectId: string, specId: number): Card {
  const key = keyOf(projectId, specId), found = cards.get(key) ?? { drafts: new Map(), ends: new Map(), options: new Map(), added: 0, view: NOTHING }
  cards.set(key, found)
  return found
}
const tell = (): void => { for (const listener of [...listeners]) listener() }
function redraw(card: Card, patch: Partial<Pick<CardDrafts, 'unplaced' | 'stale'>> = {}): void {
  const said = [...card.drafts].flatMap(([field, { state, text }]) => { const [kind, about] = partsOf(field); return kind === 'answer' && (state === 'said' || state === 'writing') && text.trim() ? [about] : [] })
  card.view = { ...card.view, fields: new Map([...card.drafts].map(([field, { state }]) => [field, state] as const)), answering: new Set([...said, ...card.options.keys()]), ...patch }
  version += 1
  tell()
}
/** Whatever they agreed to waits for it: until it is written, thrown away, or known not to be written. */
const isOnItsWay = (draft: Draft | null): boolean => draft !== null && draft.state !== 'failed'

export const cardDrafts = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** Moves whenever what `of` says of any card does. */
  version: (): number => version,
  of: (projectId: string, specId: number): CardDrafts => cards.get(keyOf(projectId, specId))?.view ?? NOTHING,
  read: (projectId: string, specId: number, field: string): Draft | undefined => cards.get(keyOf(projectId, specId))?.drafts.get(field),
  hasFailed: (projectId: string, specId: number): boolean => [...cardDrafts.of(projectId, specId).fields.values()].includes('failed'),
  /** That field is on the screen, until what it returns is called. */
  show(projectId: string, specId: number, field: string): () => void {
    const key = `${keyOf(projectId, specId)}:${field}`
    shown.set(key, (shown.get(key) ?? 0) + 1)
    return () => { const left = (shown.get(key) ?? 1) - 1; if (left > 0) shown.set(key, left); else shown.delete(key) }
  },
  isShown: (projectId: string, specId: number, field: string): boolean => shown.has(`${keyOf(projectId, specId)}:${field}`),
  /** `agreed`: what the gesture of that card agrees to. Null: nothing of theirs is in that field any more. */
  put(projectId: string, specId: number, agreed: AgreedId, field: string, draft: Draft | null): void {
    const card = cardOf(projectId, specId), before = card.drafts.get(field)
    if (draft) card.drafts.set(field, draft); else if (!card.drafts.delete(field)) return
    if (isOnItsWay(draft) && !card.ends.has(field)) card.ends.set(field, agreementStore.beginChange(projectId, agreed))
    if (before?.state === draft?.state) tell(); else redraw(card)
    if (isOnItsWay(draft)) return
    // Last: what they pressed goes on from here.
    const end = card.ends.get(field)
    card.ends.delete(field)
    end?.()
  },
  /** What is typed where a criterion is added goes on in a field of its own. It answers its name. */
  add(projectId: string, specId: number, agreed: AgreedId, draft: Draft): string {
    const card = cardOf(projectId, specId), field = `${ADD}:${card.added += 1}`
    cardDrafts.put(projectId, specId, agreed, field, draft)
    cardDrafts.put(projectId, specId, agreed, ADD, null)
    return field
  },
  /** An option of that question is on its way, until what it returns is called. */
  answering(projectId: string, specId: number, question: string): () => void {
    const card = cardOf(projectId, specId), count = (by: 1 | -1): void => {
      const now = (card.options.get(question) ?? 0) + by
      if (now > 0) card.options.set(question, now); else card.options.delete(question)
      redraw(card)
    }
    count(1)
    return () => count(-1)
  },
  /** What they wrote has no place on the card: it is theirs until they send it or throw it away. */
  keep(projectId: string, specId: number, words: Unplaced): void { const card = cardOf(projectId, specId); redraw(card, { unplaced: [...card.view.unplaced, words] }) },
  drop(projectId: string, specId: number, words: Unplaced): void { const card = cardOf(projectId, specId); redraw(card, { unplaced: card.view.unplaced.filter((item) => item !== words) }) },
  setStale(projectId: string, specId: number, stale: boolean): void { if (cardDrafts.of(projectId, specId).stale !== stale) redraw(cardOf(projectId, specId), { stale }) },
  /** What was left in a field and is about something that is not in the Spec any more has no place either. What is on its way finds out by itself. */
  displace(projectId: string, record: SpecRecord, agreed: AgreedId): void {
    for (const [field, draft] of [...cards.get(keyOf(projectId, record.id))?.drafts ?? []]) {
      if (draft.state !== 'failed' || changeOf(field, draft.text.trim(), record)) continue
      cardDrafts.keep(projectId, record.id, { about: draft.about, text: draft.text.trim() })
      cardDrafts.put(projectId, record.id, agreed, field, null)
    }
  },
  /** Tests start from nothing. */
  reset(): void { cards.clear(); shown.clear() },
}
