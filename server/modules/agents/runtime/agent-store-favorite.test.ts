import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import {
  createAgentConversation, getAgentConversation, listFavoriteAgentConversationIds, restoreAgentConversation,
  setAgentConversationFavorite, softDeleteAgentConversation, archiveAgentConversation,
} from './agent-store'

describe('favorite missions store (migration 46)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })
  afterEach(() => { db.close() })

  it('marks and unmarks idempotently, oldest mark first, without touching activity', () => {
    const a = createAgentConversation(db)
    const b = createAgentConversation(db)
    expect(getAgentConversation(db, a.id)!.favorite).toBe(false)
    const updatedAt = getAgentConversation(db, a.id)!.updated_at
    expect(setAgentConversationFavorite(db, b.id, true, new Date('2026-01-01'))!.favorite).toBe(true)
    expect(setAgentConversationFavorite(db, a.id, true, new Date('2026-02-01'))!.favorite).toBe(true)
    setAgentConversationFavorite(db, b.id, true, new Date('2026-03-01'))
    expect(listFavoriteAgentConversationIds(db)).toEqual([b.id, a.id])
    expect(getAgentConversation(db, a.id)!.updated_at).toBe(updatedAt)
    expect(setAgentConversationFavorite(db, b.id, false)!.favorite).toBe(false)
    expect(listFavoriteAgentConversationIds(db)).toEqual([a.id])
    expect(setAgentConversationFavorite(db, 'missing', true)).toBeNull()
  })

  it('an archived favorite stays listed; a deleted one is hidden and comes back on restore', () => {
    const a = createAgentConversation(db)
    setAgentConversationFavorite(db, a.id, true)
    archiveAgentConversation(db, a.id)
    expect(listFavoriteAgentConversationIds(db)).toEqual([a.id])
    softDeleteAgentConversation(db, a.id)
    expect(listFavoriteAgentConversationIds(db)).toEqual([])
    expect(setAgentConversationFavorite(db, a.id, true)).toBeNull()
    restoreAgentConversation(db, a.id)
    expect(listFavoriteAgentConversationIds(db)).toEqual([a.id])
  })
})
