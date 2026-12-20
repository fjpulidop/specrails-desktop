import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { seedProvenance } from './__fixtures__/provenance-rows'
import {
  getFileStory,
  getContribution,
  setContributionSummary,
} from './file-story'

const SAMPLE_PATCH = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 111..222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,3 +1,4 @@',
  '-const a = 1',
  '+const a = 2',
  '+const b = 3',
  ' const keep = true',
  '',
].join('\n')

let db: DbInstance

beforeEach(() => {
  db = initDb(':memory:')
})

afterEach(() => {
  db.close()
})

describe('getFileStory', () => {
  it('returns interventions oldest-first with stats, summary, and ticket enrichment', () => {
    const patches = new Map([['src/app.ts', { patch: SAMPLE_PATCH, truncated: false }]])
    const first = seedProvenance(db, 'job-1', 7, [{ path: 'src/app.ts', status: 'A' }], 1000, patches)
    seedProvenance(db, 'job-2', 9, [{ path: 'src/app.ts', status: 'M' }], 2000)
    setContributionSummary(db, first[0].id, 'It laid the foundation.', 'haiku', '2026-07-01T00:00:00.000Z')

    const getTicketSpec = vi.fn((id: number) =>
      id === 7 ? { id, title: 'Login screen', status: 'done' } : undefined)
    const story = getFileStory(db, 'src/app.ts', getTicketSpec)

    expect(story).toHaveLength(2)
    expect(story[0].kind).toBe('created')
    expect(story[0].ticketId).toBe(7)
    expect(story[0].ticket).toEqual({ id: 7, title: 'Login screen', status: 'done' })
    expect(story[0].addedLines).toBe(2)
    expect(story[0].removedLines).toBe(1)
    expect(story[0].hasPatch).toBe(true)
    expect(story[0].summary).toBe('It laid the foundation.')
    expect(story[0].summaryModel).toBe('haiku')

    expect(story[1].kind).toBe('modified')
    expect(story[1].ticket).toBeNull() // unknown ticket → honest null
    expect(story[1].addedLines).toBeNull()
    expect(story[1].hasPatch).toBe(false)
    expect(story[1].summary).toBeNull()
  })

  it('returns [] for an untouched file', () => {
    expect(getFileStory(db, 'never-touched.ts')).toEqual([])
  })

  it('tolerates a throwing ticket lookup', () => {
    seedProvenance(db, 'job-1', 7, [{ path: 'a.ts', status: 'M' }], 1000)
    const story = getFileStory(db, 'a.ts', () => { throw new Error('store unreadable') })
    expect(story).toHaveLength(1)
    expect(story[0].ticket).toBeNull()
  })
})

describe('setContributionSummary', () => {
  it('updates an existing stats row', () => {
    const patches = new Map([['a.ts', { patch: SAMPLE_PATCH, truncated: false }]])
    const rows = seedProvenance(db, 'job-1', 1, [{ path: 'a.ts', status: 'M' }], 1000, patches)
    expect(setContributionSummary(db, rows[0].id, 'Did a thing.', 'haiku')).toBe(true)
    const c = getContribution(db, rows[0].id)!
    expect(c.summary).toBe('Did a thing.')
    expect(c.summary_model).toBe('haiku')
    expect(c.added_lines).toBe(2) // stats preserved
  })

  it('inserts a summary-only row for a patchless historical intervention', () => {
    const rows = seedProvenance(db, 'job-1', 1, [{ path: 'a.ts', status: 'M' }], 1000)
    expect(getContribution(db, rows[0].id)).toBeNull()
    expect(setContributionSummary(db, rows[0].id, 'Explained anyway.', 'haiku')).toBe(true)
    const c = getContribution(db, rows[0].id)!
    expect(c.summary).toBe('Explained anyway.')
    expect(c.added_lines).toBe(0)
    expect(c.patch_excerpt).toBeNull()
  })

  it('returns false for an unknown provenance id', () => {
    expect(setContributionSummary(db, 9999, 'x', 'haiku')).toBe(false)
  })
})
