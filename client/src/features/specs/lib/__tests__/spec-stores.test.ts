import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = { summaries: vi.fn(), standing: vi.fn(), rails: vi.fn() }
vi.mock('../spec-record-api', () => ({ specApi: { summaries: (...args: unknown[]) => api.summaries(...args), standing: (...args: unknown[]) => api.standing(...args), rails: (...args: unknown[]) => api.rails(...args) } }))

import { specRailsStore } from '../spec-rails-store'
import { specSummariesStore } from '../spec-summaries-store'
import { specStandingStore } from '../spec-standing-store'
import type { RailRow, SpecStanding, SpecSummary } from '../spec-record'

const summary = (id: number, state: SpecSummary['state'] = 'saved'): SpecSummary => ({ id, state, title: `Spec ${id}`, criteria: { total: 1, accepted: 1, proven: 0, judgement: 0 }, decisions: 0, amendments: { applied: 0, pending: 0 }, marks: 0, findings: { open: 0, blocking: 0 } })
const standing = (id: number, title = 'T'): SpecStanding => ({ record: { id, title } as SpecStanding['record'], summary: summary(id), rules: {} as SpecStanding['rules'], gaps: [], supervisor: { log: [] }, delivering: false })

beforeEach(() => { api.summaries.mockReset(); api.standing.mockReset(); api.rails.mockReset(); specSummariesStore.reset(); specStandingStore.reset(); specRailsStore.reset() })

describe('the summaries of a project’s Specs', () => {
  it('are read once, however many surfaces ask, and replaced one by one as Specs change', async () => {
    api.summaries.mockResolvedValue([summary(1), summary(2)])
    const heard = vi.fn()
    specSummariesStore.subscribe('p1', heard)
    await Promise.all([specSummariesStore.ensure('p1'), specSummariesStore.ensure('p1')])
    expect(api.summaries).toHaveBeenCalledTimes(1)
    expect([...specSummariesStore.read('p1').keys()]).toEqual([1, 2])
    await specSummariesStore.ensure('p1')
    expect(api.summaries).toHaveBeenCalledTimes(1)
    const before = specSummariesStore.version()
    expect(specSummariesStore.apply('p1', summary(2, 'stopped'))).toMatchObject({ id: 2, state: 'saved' })
    expect(specSummariesStore.read('p1').get(2)!.state).toBe('stopped')
    expect(specSummariesStore.apply('p1', summary(3))).toBeUndefined()
    expect(specSummariesStore.read('p1').size).toBe(3)
    expect(specSummariesStore.version()).toBeGreaterThan(before)
    expect(heard).toHaveBeenCalledTimes(3)
  })

  it('hold nothing of a project that was never read, and try again after a failed read', async () => {
    expect(specSummariesStore.apply('p2', summary(1))).toBeUndefined()
    expect(specSummariesStore.read('p2').size).toBe(0)
    api.summaries.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([summary(1)])
    await specSummariesStore.ensure('p2')
    expect(specSummariesStore.loadedProjects()).toEqual([])
    await specSummariesStore.ensure('p2')
    expect(specSummariesStore.loadedProjects()).toEqual(['p2'])
    expect(specSummariesStore.read(null).size).toBe(0)
  })
})

describe('what is known of a Spec on screen', () => {
  it('is read once for every surface that shows it, and exactly once more for whatever changed meanwhile', async () => {
    let release: (value: SpecStanding) => void = () => undefined
    api.standing.mockImplementationOnce(() => new Promise<SpecStanding>((resolve) => { release = resolve })).mockResolvedValue(standing(7, 'second'))
    const first = specStandingStore.refresh('p1', 7)
    expect(specStandingStore.read('p1', 7)).toMatchObject({ standing: null, loading: true })
    // Three changes arrive while the first read is in flight.
    void specStandingStore.refresh('p1', 7); void specStandingStore.refresh('p1', 7); void specStandingStore.refresh('p1', 7)
    release(standing(7, 'first'))
    await first
    expect(api.standing).toHaveBeenCalledTimes(2)
    expect(specStandingStore.read('p1', 7).standing!.record.title).toBe('second')
  })

  it('is read again for what changes at the moment a read ends', async () => {
    api.standing.mockResolvedValueOnce(standing(7, 'first')).mockResolvedValue(standing(7, 'second'))
    let again: Promise<void> | undefined
    specStandingStore.subscribe('p1', 7, () => { if (specStandingStore.read('p1', 7).standing) queueMicrotask(() => { again ??= specStandingStore.refresh('p1', 7) }) })
    await specStandingStore.refresh('p1', 7)
    await again
    expect(specStandingStore.read('p1', 7).standing!.record.title).toBe('second')
  })

  it('keeps what it read while a later read fails, and skips a clock tick when what it holds is fresh', async () => {
    api.standing.mockResolvedValueOnce(standing(7))
    await specStandingStore.refresh('p1', 7)
    await specStandingStore.refresh('p1', 7, 60_000)
    expect(api.standing).toHaveBeenCalledTimes(1)
    api.standing.mockRejectedValueOnce(new Error('offline'))
    await specStandingStore.refresh('p1', 7)
    expect(specStandingStore.read('p1', 7)).toMatchObject({ standing: { record: { id: 7 } }, loading: false, error: expect.any(Error) })
    expect(specStandingStore.read(null, 7)).toMatchObject({ standing: null, loading: false })
  })
})

describe('the rails of a project', () => {
  const rail = (id: number): RailRow => ({ id, title: `Spec ${id}`, standing: 'working', workedMs: 0, spentUsd: null, limit: { minutes: null, spendUsd: null }, criteria: { total: 1, proven: 0 }, updatedAt: '' })

  it('are read once for everybody who asks in the same moment, and once more for what changes while they are being read', async () => {
    let answer: (value: unknown) => void = () => undefined
    api.rails.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve })).mockResolvedValue({ rails: [rail(1), rail(2)], capacity: 3, limitSpent: 'Spent.' })
    expect(specRailsStore.read('p1')).toEqual({ rails: [], capacity: 0, limitSpent: null, loading: true, error: null })
    // Each card of the board hears the same frame.
    const [first] = [specRailsStore.refresh('p1'), specRailsStore.refresh('p1'), specRailsStore.refresh('p1')]
    await vi.waitFor(() => expect(api.rails).toHaveBeenCalledTimes(1))
    void specRailsStore.refresh('p1'); void specRailsStore.refresh('p1')
    // A clock does not ask for another one.
    void specRailsStore.refresh('p1', 1_000)
    answer({ rails: [rail(1)], capacity: 3 })
    await first
    expect(api.rails).toHaveBeenCalledTimes(2)
    expect(specRailsStore.read('p1')).toMatchObject({ rails: [{ id: 1 }, { id: 2 }], capacity: 3, limitSpent: 'Spent.', loading: false, error: null })
    await specRailsStore.refresh('p1', 60_000)
    expect(api.rails).toHaveBeenCalledTimes(2)
  })

  it('stay as they were when they cannot be read, and say so', async () => {
    api.rails.mockResolvedValueOnce({ rails: [rail(1)], capacity: 2 }).mockRejectedValueOnce(new Error('offline'))
    await specRailsStore.refresh('p1')
    await specRailsStore.refresh('p1')
    expect(specRailsStore.read('p1')).toMatchObject({ rails: [{ id: 1 }], loading: false, error: expect.any(Error) })
    // An older server says neither how many places there are nor, without rails, that there are none.
    api.rails.mockResolvedValueOnce({})
    await specRailsStore.refresh('p2')
    expect(specRailsStore.read('p2')).toEqual({ rails: [], capacity: 0, limitSpent: null, loading: false, error: null })
    expect(specRailsStore.read(null)).toMatchObject({ rails: [], loading: false })
  })
})
