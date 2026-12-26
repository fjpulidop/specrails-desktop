/**
 * What the other steps of a Spec's plan settled: an answer the person gave to one holds
 * for all, and what was decided while the ones before were built is what this one finds.
 */
import { chainOfSpec } from '../../specs/domain/spec-chain'
import { decisionsInForce, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, readSpecRecord } from '../../specs/runtime/spec-record-store'
import { onBoard } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'

const LINES = 30
const LINE = 400

/** One line each, in the order of the plan. Nothing for a Spec that is in none, nor of a step they gave up or deleted. */
export function settledInPlan(env: Pick<BuildEnv, 'projectHome' | 'ticketStorePath'>, id: number): string[] {
  const chain = chainOfSpec(listSpecChains(env.projectHome), id)
  if (!chain) return []
  const own = chain.specs.indexOf(id), here = onBoard(env)
  const linesOf = (record: SpecRecord, isBefore: boolean): string[] => [
    ...record.openQuestions.filter(item => item.answer).map(item => `${item.question} ${item.answer}`),
    ...decisionsInForce(record).filter(item => !item.outsideSpec && (item.defining || isBefore)).map(item => item.text),
  ].map(line => `#${record.id} ${line}`.slice(0, LINE))
  return chain.specs.flatMap((other, index) => {
    const record = other === id ? undefined : readSpecRecord(env.projectHome, other)
    return record && record.state !== 'discarded' && here(record) ? linesOf(record, index < own) : []
  }).slice(0, LINES)
}
