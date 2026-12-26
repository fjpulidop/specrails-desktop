import { asRecord, type Row } from './text'

/** What only the host keeps in a Spec. */
const OF_THE_HOST = new Set(['schemaVersion', 'counters', 'readerSeen', 'wordedAt', 'passed', 'createdAt', 'updatedAt', 'ruleChanges'])
const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'object' && !Object.keys(value).length)

/**
 * A Spec as an assistant reads it unless it asks for the detail: what its card has in front of the person. What only
 * the host uses, what is over (a mark that was settled, a decision that was replaced, a finding that was closed, an earlier review) and what is
 * empty would take the room of the criteria, and a yes is about those.
 */
export function cardOf(record: Row): Row {
  const still = (list: unknown, isOver: (item: Row) => boolean): unknown => Array.isArray(list) ? list.filter((item) => !isOver(asRecord(item))) : list
  const card: Row = {
    ...record,
    criteria: still(record.criteria, ({ retiredBy }) => !!retiredBy),
    decisions: still(record.decisions, ({ replacedBy }) => !!replacedBy),
    marks: still(record.marks, ({ state }) => state !== 'open'),
    findings: still(record.findings, ({ state }) => state !== 'open'),
    reviews: Array.isArray(record.reviews) ? record.reviews.slice(-1) : record.reviews,
    reading: asRecord(record.reading).state === 'done' ? undefined : record.reading,
    found: asRecord(record.found).today ? { today: asRecord(record.found).today } : undefined,
  }
  return Object.fromEntries(Object.entries(card).filter(([key, value]) => !OF_THE_HOST.has(key) && !isEmpty(value)))
}
