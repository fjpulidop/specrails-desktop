// The night in which the clock changes has 23 hours, or 25. What waits for an hour of that night waits for the right one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dailyBudgetResetsAt, periodResetsAtIso } from '../../../execution'
import { resolveResetText } from '../../../provider-quota/domain'

let before: string | undefined
beforeEach(() => { before = process.env.TZ; process.env.TZ = 'Europe/Madrid' })
afterEach(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before })

const SPRING = Date.parse('2027-03-27T22:00:00.000Z'), AUTUMN = Date.parse('2026-10-24T21:00:00.000Z')

describe('the night the clock changes', () => {
  it('a limit comes back at the hour the provider says', () => {
    // 23:00 on the evening before. At two it is three, and at three it is two.
    expect(['3am (Europe/Madrid)', '7:30am', '1am'].map(text => resolveResetText(text, SPRING))).toEqual(['2027-03-28T01:00:00.000Z', '2027-03-28T05:30:00.000Z', '2027-03-28T00:00:00.000Z'])
    expect(['4am (Europe/Madrid)', '7:30am', '1am'].map(text => resolveResetText(text, AUTUMN))).toEqual(['2026-10-25T03:00:00.000Z', '2026-10-25T06:30:00.000Z', '2026-10-24T23:00:00.000Z'])
  })

  it('an hour that does not exist that night, or that comes twice, is within the hour', () => {
    const missing = Date.parse(resolveResetText('2:30am (Europe/Madrid)', SPRING)!), twice = Date.parse(resolveResetText('2:30am (Europe/Madrid)', AUTUMN)!)
    expect(missing).toBeGreaterThanOrEqual(Date.parse('2027-03-28T00:30:00.000Z'))
    expect(missing).toBeLessThanOrEqual(Date.parse('2027-03-28T01:30:00.000Z'))
    expect([Date.parse('2026-10-25T00:30:00.000Z'), Date.parse('2026-10-25T01:30:00.000Z')]).toContain(twice)
  })

  it('a spending limit comes back at midnight', () => {
    expect(dailyBudgetResetsAt(new Date('2027-03-28T10:00:00.000Z'))).toBe('2027-03-28T22:00:00.000Z')
    expect(dailyBudgetResetsAt(new Date('2026-10-25T10:00:00.000Z'))).toBe('2026-10-25T23:00:00.000Z')
    expect(periodResetsAtIso('week', new Date('2027-03-27T10:00:00.000Z'))).toBe('2027-03-28T22:00:00.000Z')
    expect(periodResetsAtIso('month', new Date('2026-10-20T10:00:00.000Z'))).toBe('2026-10-31T23:00:00.000Z')
  })
})
