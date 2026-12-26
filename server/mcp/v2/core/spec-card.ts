import { asRecord, type Row } from './text'

/** What only the host keeps in a Spec. */
const OF_THE_HOST = new Set(['schemaVersion', 'counters', 'readerSeen', 'wordedAt', 'passed', 'cameFrom', 'createdAt', 'updatedAt', 'ruleChanges'])
const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'object' && !Object.keys(value).length)

/**
 * A Spec as an assistant reads it unless it asks for the detail: what its card has in front of the person. What only
 * the host uses, what is over (a mark that was settled, a decision that was replaced, a finding that was closed, an earlier review) and what is
 * empty would take the room of the criteria, and a yes is about those.
 */
export function cardOf(record: Row): Row {
  const still = (list: unknown, isOver: (item: Row) => boolean): unknown => Array.isArray(list) ? list.filter((item) => !isOver(asRecord(item))) : list
  // What a choice took out is kept with it, to put it back.
  const found = asRecord(record.found), chosen = ({ took: _took, ...choice }: Row): Row => choice, each = (list: unknown, of: (item: Row) => Row): unknown => Array.isArray(list) ? list.map((item) => of(asRecord(item))) : list
  const card: Row = {
    ...record,
    openQuestions: each(record.openQuestions, chosen),
    decisions: still(each(record.decisions, (item) => item.turned ? { ...item, turned: chosen(asRecord(item.turned)) } : item), ({ replacedBy }) => !!replacedBy),
    criteria: still(record.criteria, ({ retiredBy }) => !!retiredBy),
    marks: still(record.marks, ({ state }) => state !== 'open'),
    findings: still(record.findings, ({ state }) => state !== 'open'),
    reviews: Array.isArray(record.reviews) ? record.reviews.slice(-1) : record.reviews,
    reading: asRecord(record.reading).state === 'done' ? undefined : record.reading,
    found: { ...(found.today ? { today: found.today } : {}), ...(isEmpty(found.base) ? {} : { base: found.base }) },
  }
  return Object.fromEntries(Object.entries(card).filter(([key, value]) => !OF_THE_HOST.has(key) && !isEmpty(value)))
}
