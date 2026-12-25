// What the card of an Intent says, worked out from its record. Pure: no React, no network.

import { activeCriteria, carefulOf, chosenOption, definingDecisions, openMarks, untouchedQuestions, type SpecCriterion, type SpecQuestion, type SpecRecord, type SpecStanding } from './spec-record'
import type { IntentItem, IntentPatch } from './spec-record-api'

/** `recommended`: it is not written yet. The recommended answer to that question writes it, when they choose it or agree without touching it. */
export interface CardCriterion extends SpecCriterion { recommended?: string }

/**
 * The criteria as agreeing leaves them: the ones there are, with what the recommended answers nobody has touched would
 * reword or add. The person agrees to this list, so it is the one they are shown.
 */
export function asAgreed(record: Pick<SpecRecord, 'criteria' | 'openQuestions'>): CardCriterion[] {
  let list: CardCriterion[] = activeCriteria(record)
  for (const question of untouchedQuestions(record)) {
    const option = question.options?.find((item) => item.recommended)
    for (const [position, item] of (option?.criteria ?? []).entries()) {
      const existing = item.id ? list.find((criterion) => criterion.id === item.id) : undefined
      if ((item.id && !existing) || list.some((criterion) => criterion.text === item.text)) continue
      const written = { text: item.text, ...(item.shown ? { shown: item.shown } : {}), recommended: question.question }
      list = existing
        ? list.map((criterion) => criterion.id === existing.id ? { ...criterion, ...written, kind: item.kind ?? criterion.kind, before: criterion.text } : criterion)
        : [...list, { id: `${question.question}#${position}`, kind: item.kind ?? 'checkable', accepted: false, proposedBy: 'agent', ...written }]
    }
  }
  return list
}

/** A question, and its position in the Intent: what names it to the server. */
export interface AskedQuestion { question: SpecQuestion; position: number }
/** Left to whoever builds it without asking the person. */
const isBuilders = (question: SpecQuestion): boolean => question.delegated === true && question.settledBy !== 'person'
/** It does not wait for the person, who has enough to decide: the recommended answer was taken, or whoever builds it decides. They can still say. */
export const isAside = (question: SpecQuestion): boolean => isBuilders(question) || question.settledBy === 'recommended'
/** What agreeing settles of what was asked: everything but what is left to whoever builds it. */
const settledByAgreeing = (record: Pick<SpecRecord, 'openQuestions'>): SpecQuestion[] => record.openQuestions.filter((question) => !isBuilders(question))

const isRecommended = (question: SpecQuestion): boolean => question.options?.some((option) => option.recommended) ?? false
/** How many go with their recommended answer when the person agrees without touching them. */
export const withRecommended = (record: Pick<SpecRecord, 'openQuestions'>): number => untouchedQuestions(record).filter(isRecommended).length
/** Nothing goes on until it is answered: nobody recommends an answer to it. */
export const stopsAll = (question: SpecQuestion): boolean => !question.answer && !question.delegated && !isRecommended(question)
/** How many have to be answered before anything goes on. `answering`: the questions with an answer of theirs on its way. */
export const unanswered = (record: Pick<SpecRecord, 'openQuestions'>, answering?: ReadonlySet<string>): number => record.openQuestions.filter((question) => stopsAll(question) && !answering?.has(question.question)).length
/** The first of them, by its position. */
export function firstUnanswered(record: Pick<SpecRecord, 'openQuestions'>, answering?: ReadonlySet<string>): number | null {
  const position = record.openQuestions.findIndex((question) => stopsAll(question) && !answering?.has(question.question))
  return position < 0 ? null : position
}
/** The answer they wrote themselves, when what stands is not one of the options. */
export const ownAnswer = (question: SpecQuestion): string => question.answer !== undefined && chosenOption(question) === null ? question.answer : ''
/** What stands as the answer, in words: the person's, the one that was taken, or the recommended one until they touch it. */
export const standingAnswer = (question: SpecQuestion): string | undefined => question.delegated ? undefined : question.answer ?? question.options?.[chosenOption(question) ?? -1]?.text

/** Something of the card that the person reads, by a name that stays when its text changes. */
export type CardPart = readonly [key: string, text: string]
/** What there is of one question: what it asks, and the answer that stands. */
export const ofQuestion = (question: string): [asked: string, answer: string] => [`question:${question}`, `answer:${question}`]
/** What there is of one criterion: its words, how it will be shown and who judges it. */
export const ofCriterion = (id: string): [words: string, shown: string, kind: string] => [`criterion:${id}`, `shown:${id}`, `kind:${id}`]
/** An answer the agent will choose is not the same as none. */
const answerSaid = (question: SpecQuestion): string => question.delegated ? '\n' : standingAnswer(question) ?? ''
/**
 * Everything agreeing to it settles, part by part: what a press compares, and what is said afterwards to be new or to say
 * something else. What was left to whoever builds it is not part of it: agreeing means the same with or without it.
 */
export function cardParts(record: SpecRecord): CardPart[] {
  const single: CardPart[] = [
    ['title', record.title.trim()], ['outcome', record.outcome.trim()], ['completes', record.completes ?? ''], ['later', (record.later ?? []).join('\n')], ['seeing', record.seeing ?? ''], ['sketch', record.sketch?.hash ?? ''], ['repositories', (record.repositoryIds ?? []).join('\n')],
    ['problem', record.problem.trim()], ['outOfScope', record.outOfScope.join('\n')], ['constraints', record.constraints.join('\n')],
  ]
  return [
    ...single.filter(([, text]) => text),
    ...settledByAgreeing(record).flatMap((question): CardPart[] => { const [asked, answer] = ofQuestion(question.question); return [[asked, [question.changes, ...(question.options ?? []).map((option) => option.text)].filter(Boolean).join('\n')], [answer, answerSaid(question)]] }),
    ...asAgreed(record).flatMap((criterion): CardPart[] => { const [words, shown, kind] = ofCriterion(criterion.id); return [[words, criterion.text], [shown, criterion.shown ?? ''], [kind, criterion.kind]] }),
    ...definingDecisions(record).map((decision): CardPart => [`decision:${decision.id}`, decision.text]),
    ...carefulOf(record).map((text): CardPart => [`careful:${text}`, text]),
  ]
}

/** What the card says, part by part. Each part is named with its Spec, so that a plan says what all its steps say. */
export type CardSays = ReadonlyMap<string, string>
const MARK = 'mark:'
const inSpec = (id: number, part: string): string => `${id}/${part}`
const isMark = (part: string): boolean => part.slice(part.indexOf('/') + 1).startsWith(MARK)
export const cardSays = (...records: readonly SpecRecord[]): CardSays =>
  new Map(records.flatMap((record) => [...cardParts(record), ...openMarks(record).map((mark): CardPart => [`${MARK}${mark.id}`, mark.text])].map(([part, text]) => [inSpec(record.id, part), text] as const)))
/** What the person has in front when they press the gesture. While it is being read no card shows what is marked, so that is not. */
export const seenNow = (...cards: ReadonlyArray<Pick<SpecStanding, 'record' | 'summary'>>): CardSays =>
  new Map(cards.flatMap(({ record, summary }) => [...cardSays(record)].filter(([part]) => summary.intent?.stage !== 'checking' || !isMark(part))))
/** What a whole plan says: what its steps say, and which goes before which. */
export const planSays = (order: readonly number[], steps: CardSays): CardSays => new Map([...steps, ...order.flatMap((id, at) => order.slice(at + 1).map((later) => [`${id}<${later}`, ''] as const))])
/** The same once the person has put its steps in this `order`, or taken some out of it. */
export const withOrder = (seen: CardSays, order: readonly number[]): CardSays => planSays(order, new Map([...seen].filter(([part]) => order.some((id) => part.startsWith(inSpec(id, ''))))))
/** It would mean the same to agree to it. What is marked is apart: settling a mark changes nothing by itself. */
export function saysTheSame(one: CardSays, other: CardSays): boolean {
  const [words, others] = [one, other].map((says) => [...says].filter(([part]) => !isMark(part)))
  return words.length === others.length && words.every(([part, text]) => other.get(part) === text)
}
/** All it says `now` was in what they had `seen`, and something of that is gone. */
export const saysLess = (now: CardSays, seen: CardSays): boolean => !saysTheSame(now, seen) && [...now].every(([part, text]) => isMark(part) || seen.get(part) === text)
/** Something is marked that they had not `seen`. */
export const marksSomethingNew = (now: CardSays, seen: CardSays): boolean => [...now.keys()].some((part) => isMark(part) && !seen.has(part))

/** Something of an Intent that the person changes on its card. */
export type TheirChange = IntentItem | IntentPatch | { repositories: string[] }
/** The parts that say what they have just done. What an answer, or a decision turned over, leaves of the criteria is not one: they have not read it. */
export function saidBy(item: TheirChange, before: SpecRecord, after: SpecRecord): Set<string> {
  if ('criterion' in item) return new Set(ofCriterion(item.criterion))
  if ('text' in item) return new Set(asAgreed(after).filter((criterion) => criterion.text === item.text).flatMap(({ id }) => ofCriterion(id)))
  if (!('question' in item) && !('decision' in item)) return new Set(Object.keys(item))
  const parts = new Set(['question' in item ? ofQuestion(item.asked)[1] : `decision:${item.decision}`])
  for (const record of [before, after]) {
    const choices = 'question' in item ? record.openQuestions.find((asked) => asked.question === item.asked)?.options ?? [] : [record.decisions.find((each) => each.id === item.decision)?.otherwise]
    for (const choice of choices) if (choice?.careful) parts.add(`careful:${choice.careful}`)
  }
  return parts
}
/** What a change of theirs writes, by part: what they said, and the criteria that an answer, or a decision turned over, writes or leaves as they were. */
function writtenBy(item: TheirChange, before: SpecRecord, after: SpecRecord): Set<string> {
  const parts = saidBy(item, before, after), words = new Map<string, Set<string | undefined>>()
  for (const record of [before, after]) {
    const question = 'question' in item ? record.openQuestions.find((asked) => asked.question === item.asked) : undefined
    const decision = 'decision' in item ? record.decisions.find((each) => each.id === item.decision) : undefined
    const wrote = [...(question?.wrote ?? decision?.turned?.wrote ?? []).map((written) => ({ id: written.id, text: written.text, before: written.before?.text })), ...asAgreed(record).filter((criterion) => question && criterion.recommended === question.question)]
    for (const written of wrote) words.set(written.id, new Set([...(words.get(written.id) ?? []), written.text, ...(record === before ? [written.before] : [])]))
  }
  // A criterion that says something else by now was written by somebody else.
  const now = new Map(asAgreed(after).map((criterion) => [criterion.id, criterion.text]))
  for (const [id, own] of words) if (!now.has(id) || own.has(now.get(id))) for (const part of ofCriterion(id)) parts.add(part)
  return parts
}
/** What a change of theirs leaves on the card beside what they said: the criteria that an answer, or a decision turned over, writes. They have not read it, and nobody else changed it. */
export const leftBy = (item: TheirChange, before: SpecRecord, after: SpecRecord): Set<string> => { const said = saidBy(item, before, after); return new Set([...writtenBy(item, before, after)].filter((part) => !said.has(part))) }
/** What the person had in front, with what a change of theirs has just written, and nothing that somebody else wrote meanwhile. */
export function withTheirs(seen: CardSays, item: TheirChange, before: SpecRecord, after: SpecRecord): CardSays {
  const wrote = new Set([...writtenBy(item, before, after)].map((part) => inSpec(after.id, part)))
  return new Map([...[...seen].filter(([part]) => !wrote.has(part)), ...[...cardSays(after)].filter(([part]) => wrote.has(part))])
}

/** Nobody has written anything in it yet. */
export const isBlank = (record: SpecRecord): boolean => !record.outcome.trim() && !record.problem.trim() && !activeCriteria(record).length && !record.openQuestions.length
