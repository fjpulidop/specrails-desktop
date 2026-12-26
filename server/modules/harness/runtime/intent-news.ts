/**
 * What the agent that defines an Intent already knows of it, kept beside the Intent. Its next turn begins with what the
 * person did on the card meanwhile, and with nothing it knows already.
 */
import fs from 'fs'
import path from 'path'
import { chainOfSpec } from '../../specs/domain/spec-chain'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, listSpecRecords, specRecordDir, writeAtomic } from '../../specs/runtime/spec-record-store'
import { leftFrom, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import { NEWS_LIMIT, builtApart, factsOf, goesOnElsewhere, newsOf, type IntentFacts } from '../domain/intent-news'

/** `before`: what it knew before the turn that is running, which may not get to its end. */
interface Told { facts: IntentFacts; before?: IntentFacts; /** The missions it went away from whose agent knows it. */ left?: string[]; /** What came after it when a turn ended: its agent has said it by then. */ later?: string[] }
const fileOf = (env: SpecRecordsEnv, id: number): string => path.join(specRecordDir(env.projectHome, id), 'told.json')
function read(env: SpecRecordsEnv, id: number): Told | undefined {
  try { const told = JSON.parse(fs.readFileSync(fileOf(env, id), 'utf8')) as Told; return told.facts?.criteria && told.facts.decisions ? told : undefined } catch { return undefined }
}
const save = (env: SpecRecordsEnv, id: number, told: Told): void => writeAtomic(fileOf(env, id), JSON.stringify(told) + '\n')

export const toldOf = (env: SpecRecordsEnv, id: number): IntentFacts | undefined => read(env, id)?.facts
/** It has it in front, as it stands. */
export function noteTold(env: SpecRecordsEnv, record: SpecRecord): void {
  const told = read(env, record.id), left = told?.left?.filter(id => record.cameFrom?.includes(id))
  save(env, record.id, { facts: factsOf(record), ...(left?.length ? { left } : {}), ...(told?.later ? { later: told.later } : {}) })
}
/** Something comes after it that is still to be said to them: whatever is settled first, it goes with the last word of the turn that wrote it. */
export const leavesUnsaid = (env: SpecRecordsEnv, { id, state, later = [] }: SpecRecord): boolean => {
  if (state !== 'intent' || !later.length) return false
  const said = read(env, id)?.later
  return later.some(line => !said?.includes(line))
}

interface Defined { record: SpecRecord; told: Told; /** Its place in the plan, when it is one of several steps. */ step?: number; /** They agreed to it, and it is built somewhere else. */ apart: boolean }
/** What a mission defines or has defined, and its agent was told of. */
function definedIn(env: SpecRecordsEnv, conversationId: string): Defined[] {
  const chains = listSpecChains(env.projectHome), tickets = readStore(env.ticketStorePath).tickets
  return listSpecRecords(env.projectHome).flatMap(record => {
    const chain = chainOfSpec(chains, record.id), own = record.conversationId === conversationId, planned = chain?.conversationId === conversationId
    const card = tickets[String(record.id)], told = card && (own || planned || card.origin_conversation_id === conversationId) ? read(env, record.id) : undefined
    if (!told) return []
    const steps = planned && chain.state === 'draft' ? chain.specs.filter(id => tickets[String(id)]) : []
    const apart = record.state !== 'intent' && !own && (record.state !== 'saved' || (chain !== undefined && chain.state !== 'draft'))
    return [{ record, told, apart, ...(steps.length > 1 ? { step: steps.indexOf(record.id) + 1 } : {}) }]
  })
}
/** The news for the turn that is about to begin. From here on it knows them. */
export function newsForTurn(env: SpecRecordsEnv, conversationId: string): string {
  const known = definedIn(env, conversationId), apart = known.filter(each => each.apart && each.told.facts.state === 'intent')
  const news = known.filter(({ record, told, apart }) => !apart && newsOf(told.facts, record)), limit = Math.floor(NEWS_LIMIT / Math.max(1, news.length))
  const left = leftFrom(env, conversationId).flatMap(record => { const told = record.state === 'intent' ? read(env, record.id) : undefined; return told && !told.left?.includes(conversationId) ? [{ record, told }] : [] })
  const said = [...news.map(({ record, told, step }) => `${step ? `Step ${step}, Spec ${record.id}: ` : ''}${newsOf(told.facts, record, limit)}`), ...(apart.length ? [builtApart(apart.map(({ record }) => record.id))] : [])]
  for (const { record, told } of known) {
    const facts = factsOf(record)
    if (JSON.stringify(facts) !== JSON.stringify(told.facts)) save(env, record.id, { ...told, facts, before: told.before ?? told.facts })
  }
  for (const { record, told } of left) save(env, record.id, { ...told, left: [...(told.left ?? []), conversationId] })
  const onCard = said.length ? `On the card since your last turn: ${said.join('\n')}${news.some(({ record }) => record.state === 'intent') ? ' Send only what this changes.' : ''}` : ''
  return [onCard, goesOnElsewhere(left.map(({ record }) => record))].filter(Boolean).join('\n')
}
/** That turn ended. One that was cut may have told it nothing: it is told again. */
export function newsWereRead(env: SpecRecordsEnv, conversationId: string, gotToTheEnd: boolean): void {
  for (const { record, told: { before, ...told } } of definedIn(env, conversationId)) {
    const isNew = gotToTheEnd && record.later !== undefined && record.later.join('\n') !== told.later?.join('\n')
    if (before || isNew) save(env, record.id, { ...told, facts: gotToTheEnd || !before ? told.facts : before, ...(isNew ? { later: record.later } : {}) })
  }
  if (gotToTheEnd) return
  for (const { id } of leftFrom(env, conversationId)) { const told = read(env, id); if (told?.left) save(env, id, { ...told, left: told.left.filter(each => each !== conversationId) }) }
}
