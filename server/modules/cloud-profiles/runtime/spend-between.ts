/**
 * What the computers of the person say that they spent in a project, read from the documents of the cloud (`SpendDocument`).
 * It needs no ledger: whoever has some of its own tells what is in them (`SpentHere`), and that is not told twice.
 */
import { SPEND_FIGURES, addSpent, nothingSpent, spendKey, type SpendSum } from '../../accounting/domain/spend-sum'
import type { ComputerSpend } from '../../accounting/runtime/spent-elsewhere'
import type { Json, LocalName, SpendLedger } from '../domain/contract'
import { isObject } from './kept-values'

const amount = (value: Json | undefined): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
export const text = (value: Json | undefined): string => typeof value === 'string' ? value : ''
/** Another version may have written it: what is not understood is not counted. */
export function ledgersOf(content: Json | undefined): Record<string, SpendLedger> {
  const ledgers = isObject(content) && isObject(content.ledgers) ? content.ledgers : {}
  return Object.fromEntries(Object.entries(ledgers).flatMap(([id, ledger]) => isObject(ledger) && Array.isArray(ledger.rows) ? [[id, { last: text(ledger.last), rows: ledger.rows.flatMap(rowOf) }]] : []))
}
function rowOf(row: Json): SpendSum[] {
  if (!isObject(row) || !/^\d{4}-\d{2}-\d{2}$/.test(text(row.day))) return []
  return [{ day: text(row.day), category: text(row.category), provider: text(row.provider), model: typeof row.model === 'string' ? row.model : null, ...Object.fromEntries(SPEND_FIGURES.map(figure => [figure, amount(row[figure])])) } as SpendSum]
}
/** What the first ones have that the second ones do not. */
export function without(rows: readonly SpendSum[], others: readonly SpendSum[]): SpendSum[] {
  const there = new Map(others.map(row => [spendKey(row), row]))
  return rows.flatMap(row => {
    const left = nothingSpent(), same = there.get(spendKey(row))
    addSpent(left, row)
    if (same) addSpent(left, same, -1)
    for (const figure of SPEND_FIGURES) left[figure] = Math.max(0, left[figure])
    return left.runs > 0 ? [{ ...row, ...left }] : []
  })
}
/** Which computer and month a document is of: `spend/<computer>/2026-12`. */
export const spendPlace = (local: LocalName): { computer: string; month: string } => { const [, computer = '', month = ''] = local.split('/'); return { computer, month } }

/** What whoever asks has in ledgers of its own. */
export interface SpentHere {
  /** One of its documents, by whose it is and by who signed it. */
  isHere(computer: string, writer: string): boolean
  /** What its own ledger says of a month. */
  said(month: string): { ledger: string; rows: readonly SpendSum[] }
  /** Of one of its documents, what its ledger does not have any more. */
  lost(month: string, content: Json): Record<string, SpendLedger>
  /** What it already counts of an earlier ledger of this project. */
  counted(ledger: string, month: string): readonly SpendSum[]
}

/** Between two days (`YYYY-MM-DD`), both included. `nameOf`: empty for a computer that is not in the account any more. */
export function spentBetween(documents: ReadonlyArray<{ local: LocalName; content: Json }>, from: string, to: string, nameOf: (computer: string) => string, own?: SpentHere): ComputerSpend[] {
  const found = new Map<string, ComputerSpend>()
  const all = documents.flatMap(({ local, content }) => content === null ? [] : [{ ...spendPlace(local), content, writer: isObject(content) ? text(content.computer) : '' }]).sort((a, b) => (a.month > b.month ? -1 : 1))
  const spends = all.map(document => {
    const known = found.get(document.computer) ?? { id: document.computer, name: '', here: !!own?.isHere(document.computer, document.writer), rows: [] }
    found.set(document.computer, known)
    known.name ||= nameOf(document.writer)
    return { ...document, spend: known }
  })
  /**
   * A home folder copied to another computer takes its ledgers along, and both say what was spent before that. A day that
   * two copies of one ledger tell with the same figures is the same day: it is counted once, here if it is here.
   */
  const told = new Set<string>(), rank = ({ here, name }: ComputerSpend): number => here ? 0 : name ? 1 : 2
  const isIn = (month: string): boolean => month >= from.slice(0, 7) && month <= to.slice(0, 7)
  const byDay = (ledger: string, rows: readonly SpendSum[]): Array<[string, SpendSum[]]> => {
    const days = new Map<string, SpendSum[]>()
    for (const row of rows) { const day = days.get(row.day); if (day) day.push(row); else days.set(row.day, [row]) }
    return [...days.values()].map(rows => [JSON.stringify([ledger, rows.map(row => [spendKey(row), ...SPEND_FIGURES.map(figure => row[figure])]).sort()]), rows])
  }
  if (own) for (const month of new Set(spends.map(({ month }) => month).filter(isIn))) { const { ledger, rows } = own.said(month); for (const [day] of byDay(ledger, rows)) told.add(day) }
  for (const { month, content, spend } of spends.filter(({ month }) => isIn(month)).sort((a, b) => rank(a.spend) - rank(b.spend) || (a.computer < b.computer ? -1 : 1))) {
    for (const [ledger, { rows }] of Object.entries(own && spend.here ? own.lost(month, content) : ledgersOf(content))) {
      const counted = own && spend.here ? own.counted(ledger, month) : []
      for (const [day, spent] of byDay(ledger, rows)) {
        if (told.has(day)) continue
        told.add(day)
        spend.rows.push(...(counted.length ? without(spent, counted) : spent).filter(row => row.day >= from && row.day <= to))
      }
    }
  }
  return [...found.values()].filter(({ rows }) => rows.length)
}
