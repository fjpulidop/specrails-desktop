/**
 * What the agent that defines an Intent already knows of it, kept beside the Intent. Its next turn begins with what the
 * person did on the card meanwhile, and with nothing it knows already.
 */
import fs from 'fs'
import path from 'path'
import { chainOfSpec } from '../../specs/domain/spec-chain'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, listSpecRecords, specRecordDir, writeAtomic } from '../../specs/runtime/spec-record-store'
import type { SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import { NEWS_LIMIT, builtApart, factsOf, newsOf, type IntentFacts } from '../domain/intent-news'

/** `before`: what it knew before the turn that is running, which may not get to its end. */
interface Told { facts: IntentFacts; before?: IntentFacts }
const fileOf = (env: SpecRecordsEnv, id: number): string => path.join(specRecordDir(env.projectHome, id), 'told.json')
function read(env: SpecRecordsEnv, id: number): Told | undefined {
  try { const told = JSON.parse(fs.readFileSync(fileOf(env, id), 'utf8')) as Told; return told.facts?.criteria && told.facts.decisions ? told : undefined } catch { return undefined }
}
const save = (env: SpecRecordsEnv, id: number, told: Told): void => writeAtomic(fileOf(env, id), JSON.stringify(told) + '\n')

export const toldOf = (env: SpecRecordsEnv, id: number): IntentFacts | undefined => read(env, id)?.facts
/** It has it in front, as it stands. */
export function noteTold(env: SpecRecordsEnv, record: SpecRecord): void { save(env, record.id, { facts: factsOf(record) }) }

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
  const said = [...news.map(({ record, told, step }) => `${step ? `Step ${step}, Spec ${record.id}: ` : ''}${newsOf(told.facts, record, limit)}`), ...(apart.length ? [builtApart(apart.map(({ record }) => record.id))] : [])]
  for (const { record, told } of known) {
    const facts = factsOf(record)
    if (JSON.stringify(facts) !== JSON.stringify(told.facts)) save(env, record.id, { facts, before: told.before ?? told.facts })
  }
  return said.length ? `On the card since your last turn: ${said.join('\n')}${news.some(({ record }) => record.state === 'intent') ? ' Send only what this changes.' : ''}` : ''
}
/** That turn ended. One that was cut may have told it nothing: it is told again. */
export function newsWereRead(env: SpecRecordsEnv, conversationId: string, gotToTheEnd: boolean): void {
  for (const { record, told } of definedIn(env, conversationId)) if (told.before) save(env, record.id, { facts: gotToTheEnd ? told.facts : told.before })
}
