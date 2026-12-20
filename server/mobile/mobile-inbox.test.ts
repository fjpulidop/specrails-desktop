import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { initDesktopDb, setDesktopSetting } from '../desktop-db'
import type { DbInstance } from '../db'
import { applyInboxDismissals, dismissalHides, dismissInboxItem, readInboxDismissals, restoreInboxItem, INBOX_DISMISSALS_KEY, MAX_INBOX_DISMISSALS } from './mobile-inbox'

// The Snooze / Done record MCP `specrails_inbox` / `specrails_overview` share (the
// phone reaches the inbox through MCP v2; see server/mcp/v2/tools/inbox.test.ts).

const item = (over: { id?: string; version?: string }) => ({ id: 'p1:stopped:7', version: 'v', ...over })

describe('companion inbox helpers', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })
  afterEach(() => { db.close() })

  describe('the dismissal store', () => {
    const now = new Date('2026-11-21T10:00:00.000Z')
    it('Done holds while the version is unchanged; a snooze until its time', () => {
      const done = dismissInboxItem(db, { itemId: 'p1:stopped:7', version: 'v1' }, now)
      expect(dismissalHides(done, 'v1', now)).toBe(true)
      expect(dismissalHides(done, 'v2', now)).toBe(false)
      const snooze = dismissInboxItem(db, { itemId: 'p1:stopped:7', version: 'v1', until: '2026-11-21T11:00:00.000Z' }, now)
      expect(dismissalHides(snooze, 'v9', now)).toBe(true)
      expect(dismissalHides(snooze, 'v9', new Date('2026-11-21T11:00:01.000Z'))).toBe(false)
    })

    it('caps a snooze at 30 days and refuses a past or invalid time', () => {
      expect(dismissInboxItem(db, { itemId: 'p1:stopped:7', version: 'v', until: '2027-12-01T00:00:00Z' }, now).until).toBe('2026-12-21T10:00:00.000Z')
      expect(() => dismissInboxItem(db, { itemId: 'p1:stopped:7', version: 'v', until: '2026-11-20T00:00:00Z' }, now)).toThrow(RangeError)
      expect(() => dismissInboxItem(db, { itemId: 'bad id', version: 'v' }, now)).toThrow(RangeError)
    })

    it('splits visible from hidden and prunes dismissals that no longer hide anything', () => {
      dismissInboxItem(db, { itemId: 'p1:stopped:7', version: 'v' }, now)
      dismissInboxItem(db, { itemId: 'p1:stopped:gone', version: 'v' }, now)
      dismissInboxItem(db, { itemId: 'p2:amendment:9:A1', version: 'old' }, now)
      const { visible, hidden } = applyInboxDismissals(db, [item({}), item({ id: 'p2:amendment:9:A1' })], { now, prune: true })
      expect(visible.map((i) => i.id)).toEqual(['p2:amendment:9:A1'])
      expect(hidden.map((i) => i.id)).toEqual(['p1:stopped:7'])
      expect(Object.keys(readInboxDismissals(db))).toEqual(['p1:stopped:7'])
      expect(restoreInboxItem(db, 'p1:stopped:7')).toBe(true)
      expect(restoreInboxItem(db, 'p1:stopped:7')).toBe(false)
    })

    it('reads a corrupt record as empty and keeps at most the newest entries', () => {
      setDesktopSetting(db, INBOX_DISMISSALS_KEY, '{not json')
      expect(readInboxDismissals(db)).toEqual({})
      for (let i = 0; i < MAX_INBOX_DISMISSALS + 5; i++) dismissInboxItem(db, { itemId: `p1:stopped:${i}`, version: 'v' }, new Date(now.getTime() + i))
      const stored = readInboxDismissals(db)
      expect(Object.keys(stored)).toHaveLength(MAX_INBOX_DISMISSALS)
      expect(stored['p1:stopped:0']).toBeUndefined()
    })
  })
})
