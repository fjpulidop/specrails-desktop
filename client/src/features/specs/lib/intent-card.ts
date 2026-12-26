// What the card of an Intent says, worked out from its record. Pure: no React, no network.

import { activeCriteria, carefulOf, chosenOption, definingDecisions, isAskedByThem, openMarks, untouchedQuestions, type ChoiceDid, type QuestionOption, type SpecCriterion, type SpecDecision, type SpecQuestion, type SpecRecord, type SpecStanding } from './spec-record'
import type { IntentItem, IntentPatch } from './spec-record-api'

/** `recommended`: it is not written yet. The recommended answer to that question writes it, when they choose it or agree without touching it. */
export interface CardCriterion extends SpecCriterion { recommended?: string }

/** What an Intent says once it is agreed to. */
export interface Agreed { outcome: string; seeing: string; criteria: CardCriterion[]; decisions: SpecDecision[] }
type AgreedTo = Pick<SpecRecord, 'criteria' | 'openQuestions' | 'decisions' | 'outcome' | 'seeing'>
/** The same with one answer more: what it takes out, says otherwise, rewords and adds. What the person asked for never goes with it. */
function withAnswer(agreed: Agreed, question: string, option: QuestionOption): Agreed {
  const goes = ({ id }: { id: string }): boolean => option.drop?.includes(id) ?? false
  let criteria = agreed.criteria.filter((criterion) => !goes(criterion))
  for (const [position, item] of (option.criteria ?? []).entries()) {
    const existing = item.id ? criteria.find((criterion) => criterion.id === item.id) : undefined
    if ((item.id && !existing) || criteria.some((criterion) => criterion.text === item.text)) continue
    const written = { text: item.text, ...(item.shown ? { shown: item.shown } : {}), recommended: question }
    criteria = existing
      ? criteria.map((criterion) => criterion.id === existing.id ? { ...criterion, ...written, kind: item.kind ?? criterion.kind, before: criterion.text } : criterion)
      : [...criteria, { id: `${question}#${position}`, kind: item.kind ?? 'checkable', accepted: false, proposedBy: 'agent', ...written }]
  }
  return { outcome: option.outcome ?? agreed.outcome, seeing: option.seeing ?? agreed.seeing, criteria, decisions: agreed.decisions.filter((decision) => !goes(decision) || isAskedByThem(decision)) }
}
const recommendedOf = (question: SpecQuestion): QuestionOption | undefined => question.options?.find((option) => option.recommended)
/**
 * The Intent as agreeing leaves it: what it says, with all that the recommended answers nobody has touched change in it.
 * The person agrees to this, so it is what they are shown.
 */
export function asAgreed(record: AgreedTo): Agreed {
  const now: Agreed = { outcome: record.outcome, seeing: record.seeing ?? '', criteria: activeCriteria(record), decisions: definingDecisions(record) }
  return untouchedQuestions(record).reduce((agreed, question) => { const option = recommendedOf(question); return option ? withAnswer(agreed, question.question, option) : agreed }, now)
}
/** The question whose standing answer makes a criterion say what it says, where there is one: it is shown there, so that whoever answers sees what comes of it. */
export const answeredIn = (record: Pick<SpecRecord, 'openQuestions'>, { id, text, recommended }: CardCriterion): string | undefined =>
  recommended ?? record.openQuestions.filter((question) => question.wrote?.some((written) => written.id === id && written.text === text)).pop()?.question
/** What went with the answer that stands, or would go by agreeing to the recommended one, in words. */
export function takenOut(record: AgreedTo, question: SpecQuestion): string[] {
  if (question.answer !== undefined || question.delegated) return goneWith(question)
  const drop = recommendedOf(question)?.drop ?? []
  return [...activeCriteria(record), ...definingDecisions(record).filter((decision) => !isAskedByThem(decision))].filter(({ id }) => drop.includes(id)).map(({ text }) => text)
}
/** What went with a choice of theirs, in words. */
export const goneWith = ({ took }: ChoiceDid): string[] => [...took?.criteria ?? [], ...took?.decisions ?? []].map(({ was }) => was.text)

/** The same question, whatever its case, its spaces and how it ends: steps of a plan that ask it share one answer, as on the server. */
export const isSameQuestion = (one: string, other: string): boolean => plain(one) === plain(other)
const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?。？]+$/, '').trim()
/** A question, and its position in the Intent: what names it to the server. */
export interface AskedQuestion { question: SpecQuestion; position: number }
/** Left to whoever builds it without asking the person. */
const isBuilders = (question: SpecQuestion): boolean => question.delegated === true && question.settledBy !== 'person'
/** It does not wait for the person, who has enough to decide: the recommended answer was taken, or whoever builds it decides. They can still say. */
export const isAside = (question: SpecQuestion): boolean => isBuilders(question) || question.settledBy === 'recommended'
/** What agreeing settles of what was asked: everything but what is left to whoever builds it. */
const settledByAgreeing = (record: Pick<SpecRecord, 'openQuestions'>): SpecQuestion[] => record.openQuestions.filter((question) => !isBuilders(question))

const isRecommended = (question: SpecQuestion): boolean => recommendedOf(question) !== undefined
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
 * Everything it says to them, part by part: what a press compares (`cardSays`), and what is said afterwards to be new or to
 * say something else. What was left to whoever builds it is not part of it: agreeing means the same with or without it.
 */
export function cardParts(record: SpecRecord): CardPart[] {
  const { outcome, seeing, criteria, decisions } = asAgreed(record)
  const single: CardPart[] = [
    ['title', record.title.trim()], ['outcome', outcome.trim()], ['completes', record.completes ?? ''], ['later', (record.later ?? []).join('\n')], ['seeing', seeing], ['sketch', record.sketch?.hash ?? ''], ['repositories', (record.repositoryIds ?? []).join('\n')],
    ['problem', record.problem.trim()], ['outOfScope', record.outOfScope.join('\n')], ['constraints', record.constraints.join('\n')],
  ]
  return [
    ...single.filter(([, text]) => text),
    ...settledByAgreeing(record).flatMap((question): CardPart[] => { const [asked, answer] = ofQuestion(question.question); return [[asked, [question.changes, ...(question.options ?? []).map((option) => option.text)].filter(Boolean).join('\n')], [answer, answerSaid(question)]] }),
    ...criteria.flatMap((criterion): CardPart[] => { const [words, shown, kind] = ofCriterion(criterion.id); return [[words, criterion.text], [shown, criterion.shown ?? ''], [kind, criterion.kind]] }),
    ...decisions.map((decision): CardPart => [`decision:${decision.id}`, decision.text]),
    ...carefulOf(record).map((text): CardPart => [`careful:${text}`, text]),
  ]
}

/** What agreeing to a card settles, part by part. Each part is named with its Spec, so that a plan says what all its steps say. */
export type CardSays = ReadonlyMap<string, string>
const MARK = 'mark:'
const inSpec = (id: number, part: string): string => `${id}/${part}`
const isMark = (part: string): boolean => part.slice(part.indexOf('/') + 1).startsWith(MARK)
/** Agreeing takes nothing of what comes after it: those lines may become steps of a plan meanwhile, and the yes is the same. */
const isSettled = ([part]: CardPart): boolean => part !== 'later'
export const cardSays = (...records: readonly SpecRecord[]): CardSays =>
  new Map(records.flatMap((record) => [...cardParts(record).filter(isSettled), ...openMarks(record).map((mark): CardPart => [`${MARK}${mark.id}`, mark.text])].map(([part, text]) => [inSpec(record.id, part), text] as const)))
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
  if ('text' in item) return new Set(asAgreed(after).criteria.filter((criterion) => criterion.text === item.text).flatMap(({ id }) => ofCriterion(id)))
  if (!('question' in item) && !('decision' in item)) return new Set(Object.keys(item))
  const parts = new Set(['question' in item ? ofQuestion(item.asked)[1] : `decision:${item.decision}`])
  for (const record of [before, after]) {
    const choices = 'question' in item ? record.openQuestions.find((asked) => asked.question === item.asked)?.options ?? [] : [record.decisions.find((each) => each.id === item.decision)?.otherwise]
    for (const choice of choices) if (choice?.careful) parts.add(`careful:${choice.careful}`)
  }
  return parts
}
/** What a change of theirs writes, by part: what they said, and all that an answer, or a decision turned over, writes, takes out, says otherwise or leaves as it was. */
function writtenBy(item: TheirChange, before: SpecRecord, after: SpecRecord): Set<string> {
  const parts = saidBy(item, before, after), words = new Map<string, Set<string | undefined>>()
  const says = (part: string, ...texts: Array<string | undefined>): void => { words.set(part, new Set([...(words.get(part) ?? []), ...texts])) }
  for (const record of [before, after]) {
    const question = 'question' in item ? record.openQuestions.find((asked) => asked.question === item.asked) : undefined
    const { wrote = [], took }: ChoiceDid = question ?? ('decision' in item ? record.decisions.find((each) => each.id === item.decision)?.turned : undefined) ?? {}
    for (const { id, text, before: had } of wrote) says(`criterion:${id}`, text, ...(record === before ? [had?.text] : []))
    for (const { was } of took?.criteria ?? []) says(`criterion:${was.id}`, was.text)
    for (const { was } of took?.decisions ?? []) says(`decision:${was.id}`, was.text)
    for (const line of ['outcome', 'seeing'] as const) if (took?.[line]) says(line, took[line].was, took[line].is)
    // Nobody had touched it: what its recommended answer would have changed was in front of them.
    const option = question && untouchedQuestions(record).includes(question) ? recommendedOf(question) : undefined
    if (!question || !option) continue
    for (const criterion of asAgreed(record).criteria) if (criterion.recommended === question.question) says(`criterion:${criterion.id}`, criterion.text, ...(record === before ? [criterion.before] : []))
    for (const { id, text } of [...activeCriteria(record), ...definingDecisions(record)]) if (option.drop?.includes(id)) says(`${id.startsWith('D') ? 'decision' : 'criterion'}:${id}`, text)
    for (const line of ['outcome', 'seeing'] as const) if (option[line]) says(line, option[line], record[line])
  }
  // What says something else by now was written by somebody else.
  const now = new Map(cardParts(after))
  for (const [part, own] of words) if (!now.has(part) || own.has(now.get(part))) for (const each of part.startsWith('criterion:') ? ofCriterion(part.slice('criterion:'.length)) : [part]) parts.add(each)
  return parts
}
/** What a change of theirs leaves on the card beside what they said: all that an answer, or a decision turned over, changes. They have not read it, and nobody else changed it. */
export const leftBy = (item: TheirChange, before: SpecRecord, after: SpecRecord): Set<string> => { const said = saidBy(item, before, after); return new Set([...writtenBy(item, before, after)].filter((part) => !said.has(part))) }
/** What the person had in front, with what a change of theirs has just written, and nothing that somebody else wrote meanwhile. */
export function withTheirs(seen: CardSays, item: TheirChange, before: SpecRecord, after: SpecRecord): CardSays {
  const wrote = new Set([...writtenBy(item, before, after)].map((part) => inSpec(after.id, part)))
  return new Map([...[...seen].filter(([part]) => !wrote.has(part)), ...[...cardSays(after)].filter(([part]) => wrote.has(part))])
}

/** Nobody has written anything in it yet. */
export const isBlank = (record: SpecRecord): boolean => !record.outcome.trim() && !record.problem.trim() && !activeCriteria(record).length && !record.openQuestions.length
