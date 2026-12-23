/**
 * What a project costs on each computer (`SpendDocument`): one document per computer and month, written only by that
 * computer from its two ledgers, already added up. Runs, prompts and conversations never travel. What the others wrote is
 * read where it arrives (the documents of the cloud): there is no second copy of it here.
 *
 * The ledgers are the truth of this computer while it has them. A ledger that is lost, or goes back to an older copy, does
 * not take with it what it had said: that part stays in the document as of another ledger, for everybody and for this
 * computer too, which shows it as spent here before.
 */
import { createHash } from 'crypto'
import { SPEND_FIGURES, addSpent, nanosOf, nothingSpent, spendKey, type SpendFigures, type SpendSum } from '../../accounting/domain/spend-sum'
import { ledgersTouched, monthSpent, runsAround, spendingMark, spendingMonths, type ProjectLedgers } from '../../accounting/runtime/spend-sums'
import type { ComputerSpend } from '../../accounting/runtime/spent-elsewhere'
import type { Json, LocalName, SpendDocument, SpendLedger } from '../domain/contract'
import { sameContent } from '../domain/merge'
import type { Computers, DocumentSource } from '../ports'
import { isObject } from './kept-values'

const markOf = (text: string): string => createHash('sha256').update(`specrails-cloud/1 spent ${text}`).digest('hex')
/**
 * How one computer signs what it spends: the same after signing in again or installing everything again, another one when its
 * home folder is copied to another computer, and of no use outside the account. Where the machine cannot be known it is of
 * this session in the account: signing in again starts another one, and what both say is counted once (`between`).
 */
export function spendingComputer({ account, machine, device }: { account: string | null; machine: string | null; device: string | null }): string | null {
  if (!account || !device) return null
  const mark = markOf(`computer ${account} ${machine ?? `session ${device}`}`)
  return [mark.slice(0, 8), mark.slice(8, 12), mark.slice(12, 16), mark.slice(16, 20), mark.slice(20, 32)].join('-')
}

export interface SpendFilesDeps {
  /** Its database is another one after the project is loaded again. */
  ledgers: () => ProjectLedgers
  /** What the app counts beside this project: the others that are in it, and the missions of the ones that were removed. */
  others: () => ProjectLedgers[]
  /** `spendingComputer`. Null while nobody is signed in. */
  key: () => string | null
  computers: Computers
  /** What is shown of the other computers is not right any more. */
  changed: () => void
}
export interface SpendFiles extends DocumentSource {
  /**
   * What the documents of the cloud say that the ledgers of this computer do not, between two days (`YYYY-MM-DD`), both included.
   * `inApp`: nor what the app counts of an earlier ledger of this project, which it has under the id the project had then.
   */
  between(documents: ReadonlyArray<{ local: LocalName; content: Json }>, from: string, to: string, inApp?: boolean): ComputerSpend[]
}

const amount = (value: Json | undefined): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
const text = (value: Json | undefined): string => typeof value === 'string' ? value : ''
/** Another version may have written it: what is not understood is not counted. */
function ledgersOf(content: Json | undefined): Record<string, SpendLedger> {
  const ledgers = isObject(content) && isObject(content.ledgers) ? content.ledgers : {}
  return Object.fromEntries(Object.entries(ledgers).flatMap(([id, ledger]) => isObject(ledger) && Array.isArray(ledger.rows) ? [[id, { last: text(ledger.last), rows: ledger.rows.flatMap(rowOf) }]] : []))
}
function rowOf(row: Json): SpendSum[] {
  if (!isObject(row) || !/^\d{4}-\d{2}-\d{2}$/.test(text(row.day))) return []
  return [{ day: text(row.day), category: text(row.category), provider: text(row.provider), model: typeof row.model === 'string' ? row.model : null, ...Object.fromEntries(SPEND_FIGURES.map(figure => [figure, amount(row[figure])])) } as SpendSum]
}
/** Some day costs less, or has fewer tokens, in the second ones: runs are missing there, and not only told in another way. */
function isShort(rows: readonly SpendSum[], others: readonly SpendSum[]): boolean {
  const byDay = (all: readonly SpendSum[]): Map<string, SpendFigures> => { const days = new Map<string, SpendFigures>(); for (const row of all) { const day = days.get(row.day) ?? nothingSpent(); days.set(row.day, day); addSpent(day, row) } return days }
  const sizes = ({ usd, estimatedUsd, tokensIn, tokensOut, cacheRead, cacheCreate }: SpendFigures): number[] => [nanosOf(usd + estimatedUsd), tokensIn + tokensOut + cacheRead + cacheCreate]
  const there = byDay(others)
  return [...byDay(rows)].some(([day, figures]) => { const left = sizes(there.get(day) ?? nothingSpent()); return sizes(figures).some((size, at) => size > left[at]!) })
}
/** What the first ones have that the second ones do not. */
function without(rows: readonly SpendSum[], others: readonly SpendSum[]): SpendSum[] {
  const there = new Map(others.map(row => [spendKey(row), row]))
  return rows.flatMap(row => {
    const left = nothingSpent(), same = there.get(spendKey(row))
    addSpent(left, row)
    if (same) addSpent(left, same, -1)
    for (const figure of SPEND_FIGURES) left[figure] = Math.max(0, left[figure])
    return left.runs > 0 ? [{ ...row, ...left }] : []
  })
}
const neighbours = (month: string): string[] => { const [year, number] = month.split('-').map(Number) as [number, number]; return [-2, 0].map(step => new Date(Date.UTC(year, number + step, 1)).toISOString().slice(0, 7)) }

export function createSpendFiles(deps: SpendFilesDeps): SpendFiles {
  // ── What the ledgers of this computer say ────────────────────────────────────────────────

  /** The id of a project is of one registration in one computer: added again, or installed again, it is another ledger. */
  const ledgerOf = (projectId: string): string => markOf(`ledger ${projectId}`).slice(0, 12), ledgerId = (): string => ledgerOf(deps.ledgers().projectId)
  const runMark = (id: string): string => markOf(`run ${id}`).slice(0, 10)
  let asked: { ledgers: ProjectLedgers; touched: string; mark: string } | undefined
  let seen: { mark: string; months: Map<string, string> } | undefined
  interface Month { mark: string; said: SpendLedger; /** The marks of its runs, once somebody asks for one that is not the last. */ runs?: Array<Set<string>> }
  /** A month that is over costs nothing: it is added up again only when something of it changes. */
  const added = new Map<string, Month>()

  function standing(): string {
    const ledgers = deps.ledgers(), touched = ledgersTouched(ledgers)
    if (asked?.touched !== touched || asked.ledgers.db !== ledgers.db || asked.ledgers.agentDb !== ledgers.agentDb) asked = { ledgers, touched, mark: spendingMark(ledgers) }
    return asked.mark
  }
  function months(): Map<string, string> {
    const mark = standing()
    if (seen?.mark !== mark) seen = { mark, months: spendingMonths(deps.ledgers()) }
    return seen.months
  }
  function monthOf(month: string): Month {
    const mark = months().get(month) ?? `none ${seen!.mark}`, known = added.get(month)
    if (known?.mark === mark) return known
    const { rows, last } = months().has(month) ? monthSpent(deps.ledgers(), month) : { rows: [], last: [] }
    const fresh: Month = { mark, said: { last: last.map(id => id === null ? '' : runMark(id)).join('.'), rows } }
    added.set(month, fresh)
    return fresh
  }
  /** The runs that a ledger ended a month with are still here. */
  function has(month: string, last: string): boolean {
    const marks = last.split('.')
    if (marks.every(mark => mark === '')) return false
    const known = monthOf(month)
    if (known.said.last === last) return true
    known.runs ??= runsAround(deps.ledgers(), month).map(ids => new Set(ids.map(runMark)))
    return marks.every((mark, at) => mark === '' || !!known.runs![at]?.has(mark))
  }

  // ── The document of a month ──────────────────────────────────────────────────────────────

  /** What was spent on this computer and its ledgers do not say, of what the cloud has of a month. */
  function lost(month: string, content: Json | undefined): Record<string, SpendLedger> {
    const id = ledgerId(), { [id]: mine, ...others } = ledgersOf(content), { said } = monthOf(month)
    // A copy that was missing something can be changed for one that has it.
    const left = Object.fromEntries(Object.entries(others).filter(([, ledger]) => !has(month, ledger.last)))
    if (mine && !has(month, mine.last) && isShort(mine.rows, said.rows)) {
      const rows = without(mine.rows, said.rows)
      if (rows.length) left[markOf(`ledger ${id} until ${mine.last}`).slice(0, 12)] = { last: mine.last, rows }
    }
    return left
  }
  function documentOf(month: string, known: Json | undefined): SpendDocument | undefined {
    const { said } = monthOf(month), mine = ledgersOf(known)[ledgerId()]
    // Nothing here is of that month. If it was, and now it is of the next one, it is because the clock of this computer is another; if not, the cloud keeps it.
    if (!said.rows.length && !(mine && has(month, mine.last))) return undefined
    const ledgers = { ...lost(month, known), ...(said.rows.length ? { [ledgerId()]: said } : {}) }
    return { ...(isObject(known) ? known : {}), computer: writerOf(known, ledgers), ledgers }
  }
  /**
   * Two Specrails on one machine, each one signed in on its own, write in the same document and are two computers of the account.
   * Who has nothing new to say leaves it as the other signed it: if not, each one would sign it again after the other, for ever.
   */
  function writerOf(known: Json | undefined, ledgers: SpendDocument['ledgers']): string {
    const { isHere, nameOf } = deps.computers, writer = isObject(known) ? text(known.computer) : ''
    const isOfAnother = writer !== '' && !isHere(writer) && nameOf(writer) !== ''
    return isOfAnother && isObject(known) && sameContent(known.ledgers, ledgers as unknown as Json) ? writer : deps.computers.here() ?? ''
  }

  const place = (local: LocalName): { computer: string; month: string } => { const [, computer = '', month = ''] = local.split('/'); return { computer, month } }
  let telling: NodeJS.Immediate | undefined

  return {
    kinds: ['spend'],
    read(known) {
      const key = deps.key(), documents = new Map<LocalName, Json>()
      if (key === null) return documents
      const here = [...months().keys()]
      for (const month of [...new Set([...here, ...here.flatMap(neighbours)])].sort()) {
        const local = `spend/${key}/${month}`, document = documentOf(month, known(local))
        if (document) documents.set(local, document as unknown as Json)
      }
      return documents
    },
    readOne(local, known) {
      const { computer, month } = place(local)
      return computer === deps.key() ? documentOf(month, known(local)) as unknown as Json | undefined : undefined
    },
    /** It is already where it is read from. Many arrive at once, and the windows are told once. */
    write() { telling ??= setImmediate(() => { telling = undefined; deps.changed() }) },
    fingerprint: () => [deps.key(), deps.computers.here(), standing()].join('\n'),

    between(documents, from, to, inApp = false) {
      const key = deps.key(), id = ledgerId(), found = new Map<string, ComputerSpend>()
      const all = documents.flatMap(({ local, content }) => content === null ? [] : [{ ...place(local), content, writer: isObject(content) ? text(content.computer) : '' }]).sort((a, b) => (a.month > b.month ? -1 : 1))
      const spends = all.map(document => {
        const known = found.get(document.computer) ?? { id: document.computer, name: '', here: document.computer === key || deps.computers.isHere(document.writer), rows: [] }
        found.set(document.computer, known)
        known.name ||= deps.computers.nameOf(document.writer)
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
      let others: Map<string, ProjectLedgers> | undefined
      const countedBy = (ledger: string, month: string): SpendSum[] => {
        others ??= new Map(deps.others().map(other => [ledgerOf(other.projectId), other]))
        const other = others.get(ledger)
        return other ? monthSpent(other, month).rows : []
      }
      for (const month of new Set(spends.map(({ month }) => month).filter(isIn))) for (const [day] of byDay(id, monthOf(month).said.rows)) told.add(day)
      for (const { month, content, spend } of spends.filter(({ month }) => isIn(month)).sort((a, b) => rank(a.spend) - rank(b.spend) || (a.computer < b.computer ? -1 : 1))) {
        for (const [ledger, { rows }] of Object.entries(spend.here ? lost(month, content) : ledgersOf(content))) {
          const counted = inApp && spend.here ? countedBy(ledger, month) : []
          for (const [day, spent] of byDay(ledger, rows)) {
            if (told.has(day)) continue
            told.add(day)
            spend.rows.push(...(counted.length ? without(spent, counted) : spent).filter(row => row.day >= from && row.day <= to))
          }
        }
      }
      return [...found.values()].filter(({ rows }) => rows.length)
    },
  }
}
