import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = { summaries: vi.fn(), standing: vi.fn() }
vi.mock('../spec-record-api', () => ({ specApi: { summaries: (...args: unknown[]) => api.summaries(...args), standing: (...args: unknown[]) => api.standing(...args) } }))

import { specSummariesStore } from '../spec-summaries-store'
import { specStandingStore } from '../spec-standing-store'
import type { SpecStanding, SpecSummary } from '../spec-record'

const summary = (id: number, state: SpecSummary['state'] = 'saved'): SpecSummary => ({ id, state, title: `Spec ${id}`, criteria: { total: 1, accepted: 1, proven: 0, judgement: 0 }, decisions: 0, amendments: { applied: 0, pending: 0 }, marks: 0, findings: { open: 0, blocking: 0 } })
const standing = (id: number, title = 'T'): SpecStanding => ({ record: { id, title } as SpecStanding['record'], summary: summary(id), rules: {} as SpecStanding['rules'], gaps: [], supervisor: { log: [] }, delivering: false })

beforeEach(() => { api.summaries.mockReset(); api.standing.mockReset(); specSummariesStore.reset(); specStandingStore.reset() })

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
