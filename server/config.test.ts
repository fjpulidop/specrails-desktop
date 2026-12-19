import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import { execSync, execFileSync } from 'child_process'

// Mock child_process execSync/execFileSync to avoid real CLI calls.
// Detection commands (which/auth status/git remote) go through execSync; the
// issue-fetch path goes through execFileSync (argv form, no shell — H-12).
vi.mock('child_process', async () => {
  const actual = await vi.importActual<typeof import('child_process')>('child_process')
  return {
    ...actual,
    execSync: vi.fn(),
    execFileSync: vi.fn(),
  }
})

// config.ts now runs every probe through the async, bounded runner; route it
// to the same stubs: shell commands → execSync, argv commands → execFileSync.
// A plain function (not vi.fn) so the suites' vi.resetAllMocks() keeps it.
vi.mock('./util/bounded-exec', () => ({
  execBounded: async (file: string, args: string[], opts: { shell?: boolean; cwd?: string }) => {
    // Resolved at call time: the (mocked) child_process stubs imported below.
    const out = opts.shell
      ? mockExecSync(file, { cwd: opts.cwd })
      : mockExecFileSync(file, args, { cwd: opts.cwd })
    return String(out ?? '')
  },
}))

import { getConfig, __resetTrackerDetectionCacheForTest } from './config'

const mockExecSync = execSync as ReturnType<typeof vi.fn>
const mockExecFileSync = execFileSync as ReturnType<typeof vi.fn>

// Spy references — typed as any to avoid overloaded-signature inference conflicts
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let existsSyncSpy: any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let readdirSyncSpy: any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let readFileSyncSpy: any

describe('getConfig', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    __resetTrackerDetectionCacheForTest()
    mockExecSync.mockReturnValue(Buffer.from(''))
    existsSyncSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    readdirSyncSpy = vi.spyOn(fs, 'readdirSync').mockReturnValue([])
    readFileSyncSpy = vi.spyOn(fs, 'readFileSync').mockReturnValue('')
  })

  afterEach(() => {
    existsSyncSpy.mockRestore()
    readdirSyncSpy.mockRestore()
    readFileSyncSpy.mockRestore()
  })

  it('returns config structure with all required fields', async () => {
    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config).toHaveProperty('project')
    expect(config).toHaveProperty('issueTracker')
    // The slash-command scan is gone: Desktop installs no commands into a project.
    expect(config).not.toHaveProperty('commands')
    expect(config.issueTracker).toHaveProperty('github')
    expect(config.issueTracker).toHaveProperty('jira')
    expect(config.issueTracker).toHaveProperty('active')
    expect(config.issueTracker).toHaveProperty('labelFilter')
  })

  it('detects gh as available when which gh succeeds', async () => {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'which gh') return Buffer.from('/usr/bin/gh')
      if (cmd === 'gh auth status') return Buffer.from('Logged in to github.com')
      return Buffer.from('')
    })

    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config.issueTracker.github.available).toBe(true)
    expect(config.issueTracker.github.authenticated).toBe(true)
  })

  it('reports gh as unavailable when which gh fails', async () => {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'which gh') throw new Error('not found')
      return Buffer.from('')
    })

    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config.issueTracker.github.available).toBe(false)
    expect(config.issueTracker.github.authenticated).toBe(false)
  })

  it('coalesces concurrent getConfig calls onto one tracker probe', async () => {
    let gh = 0
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'which gh') { gh++; return Buffer.from('/usr/bin/gh') }
      return Buffer.from('')
    })
    await Promise.all([getConfig('/a'), getConfig('/b'), getConfig('/c')])
    expect(gh).toBe(1)
  })

  it('extracts repo name from git remote HTTPS URL', async () => {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'git remote get-url origin') return Buffer.from('https://github.com/owner/myrepo.git')
      return Buffer.from('')
    })

    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config.project.repo).toBe('owner/myrepo')
  })

  it('extracts repo name from git remote SSH URL', async () => {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'git remote get-url origin') return Buffer.from('git@github.com:owner/myrepo.git')
      return Buffer.from('')
    })

    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config.project.repo).toBe('owner/myrepo')
  })

  it('returns null repo when git remote is not github', async () => {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'git remote get-url origin') return Buffer.from('https://gitlab.com/owner/repo.git')
      return Buffer.from('')
    })

    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config.project.repo).toBe(null)
  })

  it('auto-detects github as active when authenticated', async () => {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'which gh') return Buffer.from('/usr/bin/gh')
      if (cmd === 'gh auth status') return Buffer.from('Logged in')
      if (cmd === 'which jira') throw new Error('not found')
      return Buffer.from('')
    })

    const config = await getConfig('/some/project/specrails/web-manager')

    expect(config.issueTracker.active).toBe('github')
  })

  it('accepts custom projectName parameter', async () => {
    const config = await getConfig('/some/project/specrails/web-manager', undefined, 'CustomName')

    expect(config.project.name).toBe('CustomName')
  })
})

describe('getConfig with db parameter', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    __resetTrackerDetectionCacheForTest()
    mockExecSync.mockReturnValue(Buffer.from(''))
    existsSyncSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    readdirSyncSpy = vi.spyOn(fs, 'readdirSync').mockReturnValue([])
    readFileSyncSpy = vi.spyOn(fs, 'readFileSync').mockReturnValue('')
  })

  afterEach(() => {
    existsSyncSpy.mockRestore()
    readdirSyncSpy.mockRestore()
    readFileSyncSpy.mockRestore()
  })

  it('uses persisted active tracker from db', async () => {
    const mockDb = {
      prepare: vi.fn((sql: string) => ({
        get: vi.fn(() => {
          if (sql.includes('active_tracker')) return { value: 'jira' }
          if (sql.includes('label_filter')) return { value: 'my-label' }
          return undefined
        }),
      })),
    }

    const config = await getConfig('/some/project/specrails/web-manager', mockDb)

    expect(config.issueTracker.active).toBe('jira')
    expect(config.issueTracker.labelFilter).toBe('my-label')
  })

  it('uses persisted labelFilter from db when active_tracker is null', async () => {
    const mockDb = {
      prepare: vi.fn((sql: string) => ({
        get: vi.fn(() => {
          if (sql.includes('label_filter')) return { value: 'bug' }
          return undefined
        }),
      })),
    }

    const config = await getConfig('/some/project/specrails/web-manager', mockDb)

    expect(config.issueTracker.labelFilter).toBe('bug')
  })

  it('falls back gracefully when db.prepare throws', async () => {
    const mockDb = {
      prepare: vi.fn(() => { throw new Error('DB error') }),
    }

    const config = await getConfig('/some/project/specrails/web-manager', mockDb)

    expect(config.issueTracker.active).toBeNull()
    expect(config.issueTracker.labelFilter).toBe('')
  })
})

describe('tracker detection memo (H19)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    __resetTrackerDetectionCacheForTest()
    existsSyncSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    readdirSyncSpy = vi.spyOn(fs, 'readdirSync').mockReturnValue([])
    readFileSyncSpy = vi.spyOn(fs, 'readFileSync').mockReturnValue('')
  })

  afterEach(() => {
    existsSyncSpy.mockRestore()
    readdirSyncSpy.mockRestore()
    readFileSyncSpy.mockRestore()
    vi.useRealTimers()
  })

  function mockTrackerProbes(counters: { gh: number; jira: number }) {
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'which gh') { counters.gh++; return Buffer.from('/usr/bin/gh') }
      if (cmd === 'gh auth status') return Buffer.from('Logged in')
      if (cmd === 'which jira') { counters.jira++; throw new Error('not found') }
      return Buffer.from('')
    })
  }

  it('probes gh/jira once and reuses the result across getConfig calls within the TTL', async () => {
    const counters = { gh: 0, jira: 0 }
    mockTrackerProbes(counters)

    const first = await getConfig('/project/one')
    const second = await getConfig('/project/two')

    expect(counters.gh).toBe(1)
    expect(counters.jira).toBe(1)
    expect(second.issueTracker.github).toEqual(first.issueTracker.github)
    expect(second.issueTracker.github.authenticated).toBe(true)
  })

  it('still probes the project-dependent git remote on every call', async () => {
    const counters = { gh: 0, jira: 0 }
    let gitCalls = 0
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'which gh') { counters.gh++; return Buffer.from('/usr/bin/gh') }
      if (cmd === 'gh auth status') return Buffer.from('Logged in')
      if (cmd === 'which jira') throw new Error('not found')
      if (cmd === 'git remote get-url origin') { gitCalls++; return Buffer.from('https://github.com/o/r.git') }
      return Buffer.from('')
    })

    await getConfig('/project/one')
    await getConfig('/project/two')

    expect(counters.gh).toBe(1)
    expect(gitCalls).toBe(2)
  })

  it('re-probes after the TTL expires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const counters = { gh: 0, jira: 0 }
    mockTrackerProbes(counters)

    await getConfig('/project/one')
    expect(counters.gh).toBe(1)

    // Within TTL — cached.
    vi.setSystemTime(new Date('2026-01-01T00:00:30Z'))
    await getConfig('/project/one')
    expect(counters.gh).toBe(1)

    // Past TTL — re-probed.
    vi.setSystemTime(new Date('2026-01-01T00:01:01Z'))
    await getConfig('/project/one')
    expect(counters.gh).toBe(2)
  })

  it('re-probes after an explicit cache reset', async () => {
    const counters = { gh: 0, jira: 0 }
    mockTrackerProbes(counters)

    await getConfig('/project/one')
    __resetTrackerDetectionCacheForTest()
    await getConfig('/project/one')

    expect(counters.gh).toBe(2)
  })
})

