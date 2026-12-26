/**
 * What the person already decided in a project, in the Specs they defined in it: a later one follows it instead of
 * asking it again.
 *
 * Pure: from the records, as they are kept.
 */
import { decisionsInForce, type SpecRecord } from './spec-record'

/** The most it may take of what somebody reads. */
export const DECIDED_BEFORE_LIMIT = 1_500
/** One of them that needs more than this says it in its own Spec. */
const LINE_LIMIT = 300

/** Only what is theirs: a recommended answer that nobody touched was the agent's. */
const decidedIn = (record: SpecRecord): string[] => [
  ...record.openQuestions.flatMap(item => item.answer && item.settledBy !== 'recommended' ? [`${item.question} ${item.answer}`] : []),
  ...decisionsInForce(record).flatMap(item => item.by === 'person' || item.turned ? [item.text] : []),
]
const plain = (line: string): string => line.toLowerCase().replace(/\s+/g, ' ')

/** One line each, the newest first: when two say something else of the same, that one stands. `except`: the Specs whoever reads it already has. */
export function decidedBefore(records: readonly SpecRecord[], except: readonly number[] = [], limit: number = DECIDED_BEFORE_LIMIT): string {
  const seen = new Set<string>(), said: string[] = []
  let room = limit
  for (const record of [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)) {
    // Nobody agreed yet to what is still an Intent.
    if (record.state === 'intent' || record.state === 'discarded' || except.includes(record.id)) continue
    for (const decided of decidedIn(record)) {
      if (seen.has(plain(decided))) continue
      seen.add(plain(decided))
      const line = `- ${(decided.length > LINE_LIMIT ? `${decided.slice(0, LINE_LIMIT - 1).trimEnd()}…` : decided).replace(/\s+/g, ' ')} (Spec ${record.id}, ${record.title})`
      if (line.length + 1 > room) return said.join('\n')
      room -= line.length + 1
      said.push(line)
    }
  }
  return said.join('\n')
}
