import { beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { KEEP_AWAKE_KEY, getKeepAwakeMode, isKeepAwakeMode, setKeepAwakeMode } from '../settings'

let db: DbInstance
beforeEach(() => { db = initDesktopDb(':memory:') })

describe('power settings', () => {
  it('defaults to awake while work runs', () => {
    expect(getKeepAwakeMode(db)).toBe('runs')
  })

  it('round-trips the mode and ignores a stored value it does not know', () => {
    setKeepAwakeMode(db, 'always')
    expect(getKeepAwakeMode(db)).toBe('always')
    setKeepAwakeMode(db, 'off')
    expect(getKeepAwakeMode(db)).toBe('off')
    setDesktopSetting(db, KEEP_AWAKE_KEY, 'sometimes')
    expect(getKeepAwakeMode(db)).toBe('runs')
  })

  it('validates a mode and survives an unreadable database', () => {
    expect(isKeepAwakeMode('runs')).toBe(true)
    expect(isKeepAwakeMode('on')).toBe(false)
    expect(isKeepAwakeMode(true)).toBe(false)
    db.close()
    expect(getKeepAwakeMode(db)).toBe('runs')
  })
})
