import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { getProvenanceDiff, gitExecEnv, listProvenanceByPath, listProvenanceByTicket } from './file-provenance'
import { seedProvenance } from './__fixtures__/provenance-rows'

describe('provenance history (read side)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('listProvenanceByTicket returns rows ORDER BY at DESC', () => {
    seedProvenance(db, 'j1', 5, [{ path: 'a.ts', status: 'A' }], 100)
    seedProvenance(db, 'j2', 5, [{ path: 'b.ts', status: 'M' }], 300)
    seedProvenance(db, 'j3', 5, [{ path: 'c.ts', status: 'A' }], 200)
    seedProvenance(db, 'j4', 99, [{ path: 'z.ts', status: 'A' }], 500)

    const rows = listProvenanceByTicket(db, 'p1', 5)
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => r.at)).toEqual([300, 200, 100])
  })

  it('listProvenanceByPath returns rows ORDER BY at DESC', () => {
    seedProvenance(db, 'j1', 1, [{ path: 'shared.ts', status: 'A' }], 100)
    seedProvenance(db, 'j2', 2, [{ path: 'shared.ts', status: 'M' }], 300)
    seedProvenance(db, 'j3', 3, [{ path: 'shared.ts', status: 'M' }], 200)
    seedProvenance(db, 'j4', 4, [{ path: 'other.ts', status: 'A' }], 999)

    const rows = listProvenanceByPath(db, 'p1', 'shared.ts')
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => r.at)).toEqual([300, 200, 100])
  })

  it('getProvenanceDiff reads the stored patch of a run and file, or null', () => {
    const patches = new Map([['x.ts', { patch: 'diff --git a/x.ts b/x.ts\n+hello', truncated: false }]])
    seedProvenance(db, 'job-1', 1, [{ path: 'x.ts', status: 'M' }], 100, patches)
    expect(getProvenanceDiff(db, 'p1', 'job-1', 'x.ts')).toEqual({ patch: 'diff --git a/x.ts b/x.ts\n+hello', truncated: false })
    expect(getProvenanceDiff(db, 'p1', 'job-2', 'x.ts')).toBeNull()
  })
})

describe('gitExecEnv', () => {
  it('reads PATH at call time so the startup resolver\'s bundled git is found', () => {
    const before = process.env.PATH
    try {
      process.env.PATH = `/bundled/git/bin${process.platform === 'win32' ? ';' : ':'}${before ?? ''}`
      const env = gitExecEnv()
      expect(env.PATH?.startsWith('/bundled/git/bin')).toBe(true)
      expect(env.GIT_TERMINAL_PROMPT).toBe('0')
      expect(env.GIT_CONFIG_PARAMETERS).toContain("'core.fsmonitor=false' 'core.hooksPath=/dev/null'")
      expect(env.GIT_CONFIG_NOSYSTEM).toBe(process.env.GIT_CONFIG_NOSYSTEM)
      expect(env.GIT_DIR).toBeUndefined()
    } finally {
      process.env.PATH = before
    }
  })
})
