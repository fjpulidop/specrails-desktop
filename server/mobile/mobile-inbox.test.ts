import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { initDesktopDb, setDesktopSetting } from '../desktop-db'
import type { DbInstance } from '../db'
import { applyInboxDismissals, companionTargetsFor, dismissalHides, dismissInboxItem, readInboxDismissals, restoreInboxItem, INBOX_DISMISSALS_KEY, MAX_INBOX_DISMISSALS } from './mobile-inbox'
import type { InboxItem } from '../modules/inbox'

// The inbox helpers MCP `specrails_inbox` / `specrails_overview` share (the
// phone reaches the inbox through MCP v2; see server/mcp/v2/tools/inbox.test.ts).

const item = (over: Partial<InboxItem>): InboxItem => ({
  id: 'p1:question:r1', projectId: 'p1', projectName: 'P1', kind: 'question', title: 'Run', detail: null,
  at: '2026-10-25T10:00:00.000Z', version: 'v', action: 'open-run', subjectId: 'r1', conversationId: null, diagnosis: null, ...over,
})
const diagnosis = (remedies: string[]): InboxItem['diagnosis'] => ({
  kind: 'provider_limit', confidence: 'high', phase: null, rounds: null, resetAt: null, detail: null, resumablePhase: null, source: 'test', remedies,
})

describe('companion inbox helpers', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })
  afterEach(() => { db.close() })

  describe('the dismissal store', () => {
    const now = new Date('2026-11-21T10:00:00.000Z')
    it('Done holds while the version is unchanged; a snooze until its time', () => {
      const done = dismissInboxItem(db, { itemId: 'p1:question:r1', version: 'v1' }, now)
      expect(dismissalHides(done, 'v1', now)).toBe(true)
      expect(dismissalHides(done, 'v2', now)).toBe(false)
      const snooze = dismissInboxItem(db, { itemId: 'p1:question:r1', version: 'v1', until: '2026-11-21T11:00:00.000Z' }, now)
      expect(dismissalHides(snooze, 'v9', now)).toBe(true)
      expect(dismissalHides(snooze, 'v9', new Date('2026-11-21T11:00:01.000Z'))).toBe(false)
    })

    it('caps a snooze at 30 days and refuses a past or invalid time', () => {
      expect(dismissInboxItem(db, { itemId: 'p1:question:r1', version: 'v', until: '2027-12-01T00:00:00Z' }, now).until).toBe('2026-12-21T10:00:00.000Z')
      expect(() => dismissInboxItem(db, { itemId: 'p1:question:r1', version: 'v', until: '2026-11-20T00:00:00Z' }, now)).toThrow(RangeError)
      expect(() => dismissInboxItem(db, { itemId: 'bad id', version: 'v' }, now)).toThrow(RangeError)
    })

    it('splits visible from hidden and prunes dismissals that no longer hide anything', () => {
      dismissInboxItem(db, { itemId: 'p1:question:r1', version: 'v' }, now)
      dismissInboxItem(db, { itemId: 'p1:failed:gone', version: 'v' }, now)
      dismissInboxItem(db, { itemId: 'p2:question:r9', version: 'old' }, now)
      const { visible, hidden } = applyInboxDismissals(db, [item({}), item({ id: 'p2:question:r9' })], { now, prune: true })
      expect(visible.map((i) => i.id)).toEqual(['p2:question:r9'])
      expect(hidden.map((i) => i.id)).toEqual(['p1:question:r1'])
      expect(Object.keys(readInboxDismissals(db))).toEqual(['p1:question:r1'])
      expect(restoreInboxItem(db, 'p1:question:r1')).toBe(true)
      expect(restoreInboxItem(db, 'p1:question:r1')).toBe(false)
    })

    it('reads a corrupt record as empty and keeps at most the newest entries', () => {
      setDesktopSetting(db, INBOX_DISMISSALS_KEY, '{not json')
      expect(readInboxDismissals(db)).toEqual({})
      for (let i = 0; i < MAX_INBOX_DISMISSALS + 5; i++) dismissInboxItem(db, { itemId: `p1:failed:r${i}`, version: 'v' }, new Date(now.getTime() + i))
      const stored = readInboxDismissals(db)
      expect(Object.keys(stored)).toHaveLength(MAX_INBOX_DISMISSALS)
      expect(stored['p1:failed:r0']).toBeUndefined()
    })
  })

  describe('which actions a row offers', () => {
    it('offers Answer for a question, Resume for a paused run, Create PR only while on review', () => {
      expect(companionTargetsFor(item({})).ids).toEqual(['answer'])
      expect(companionTargetsFor(item({ kind: 'budget', action: 'resume-run' })).ids).toEqual(['resume'])
      expect(companionTargetsFor(item({ kind: 'review', action: 'open-review', decision: 'on_review' })).ids).toEqual(['create-pr'])
      expect(companionTargetsFor(item({ kind: 'review', action: 'open-review', decision: 'pr_draft' })).ids).toEqual([])
    })

    it('offers Retry only when retry is the primary executable remedy, addressing the run or delivery', () => {
      const failedRun = item({ kind: 'failed', railIndex: 2, diagnosis: diagnosis(['open-logs', 'retry']) })
      expect(companionTargetsFor(failedRun)).toEqual({ ids: ['retry'], target: { sourceId: 'run:r1', railIndex: 2 } })
      const failedDelivery = item({ kind: 'failed', action: 'open-review', subjectId: 'd1', railIndex: 0, decision: 'implementation_failed', diagnosis: diagnosis(['retry']) })
      expect(companionTargetsFor(failedDelivery).target).toEqual({ sourceId: 'd1', railIndex: 0 })
      expect(companionTargetsFor(item({ kind: 'blocked', railIndex: 2, diagnosis: diagnosis(['fix-environment', 'retry']) })).ids).toEqual([])
      expect(companionTargetsFor(item({ kind: 'failed', diagnosis: diagnosis(['retry']) })).ids).toEqual([])
      expect(companionTargetsFor(item({ kind: 'failed', railIndex: 1, diagnosis: null })).ids).toEqual([])
    })

    it('offers Resume for a run whose primary remedy is Continue (and its older id)', () => {
      expect(companionTargetsFor(item({ kind: 'failed', diagnosis: diagnosis(['continue', 'open-logs', 'retry']) }))).toEqual({ ids: ['resume'], target: { runId: 'r1' } })
      expect(companionTargetsFor(item({ kind: 'blocked', diagnosis: diagnosis(['resume', 'retry']) })).ids).toEqual(['resume'])
    })

    it('leaves budget caps and Jira to the desktop', () => {
      expect(companionTargetsFor(item({ kind: 'budget', action: 'raise-cap' })).ids).toEqual([])
      expect(companionTargetsFor(item({ kind: 'jira', action: 'retry-jira' })).ids).toEqual([])
    })
  })
})
