import { describe, expect, it } from 'vitest'
import type { Json, LocalName } from '../domain/contract'
import { spentBetween } from './spend-between'

const MAC = '11111111-1111-4111-8111-111111111111', PC = '22222222-2222-4222-8222-222222222222'
const row = (day: string, usd: number): Json => ({ day, category: 'implementation', provider: 'claude', model: 'opus', usd, runs: 1 })
const spend = (computer: string, month: string, ledgers: Record<string, Json[]>): { local: LocalName; content: Json } => ({ local: `spend/${computer}/${month}` as LocalName, content: { computer, ledgers: Object.fromEntries(Object.entries(ledgers).map(([id, rows]) => [id, { last: '', rows }])) } })
const NAMES: Record<string, string> = { [MAC]: 'Mac', [PC]: 'PC' }
const between = (documents: Parameters<typeof spentBetween>[0], from = '2026-03-01', to = '2026-03-31') => spentBetween(documents, from, to, computer => NAMES[computer] ?? '').map(({ name, here, rows }) => ({ name, here, usd: rows.reduce((sum, { usd }) => sum + usd, 0) }))

describe('what was spent, for whoever has no ledger of its own', () => {
  it('is what each computer says, between the two days', () => {
    expect(between([spend(MAC, '2026-03', { a: [row('2026-03-01', 2), row('2026-03-31', 3)] }), spend(PC, '2026-03', { b: [row('2026-03-05', 1)] }), spend(PC, '2026-02', { b: [row('2026-02-28', 9)] })]))
      .toEqual([{ name: 'Mac', here: false, usd: 5 }, { name: 'PC', here: false, usd: 1 }])
    expect(between([spend(MAC, '2026-03', { a: [row('2026-03-01', 2), row('2026-03-31', 3)] })], '2026-03-02')).toEqual([{ name: 'Mac', here: false, usd: 3 }])
  })

  it('counts once a day that two copies of one ledger tell, and leaves out what it does not understand', () => {
    expect(between([spend(MAC, '2026-03', { a: [row('2026-03-01', 2)] }), spend(PC, '2026-03', { a: [row('2026-03-01', 2), row('2026-03-02', 1)] })]).reduce((sum, { usd }) => sum + usd, 0)).toBe(3)
    expect(between([spend(MAC, '2026-03', { a: ['x', { day: 'yesterday', usd: 5, runs: 1 }, row('2026-03-01', -4), row('2026-03-01', 1)] }), { local: `spend/${PC}/2026-03` as LocalName, content: { ledgers: 7 } }, { local: `spend/${PC}/2026-02` as LocalName, content: null }])).toEqual([{ name: 'Mac', here: false, usd: 1 }])
  })

  it('has no name for a computer that left', () => {
    expect(between([spend('33333333-3333-4333-8333-333333333333', '2026-03', { a: [row('2026-03-01', 2)] })])).toEqual([{ name: '', here: false, usd: 2 }])
  })
})
