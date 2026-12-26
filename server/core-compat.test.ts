import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const testOriginalPath = process.env.PATH
beforeEach(() => {
  process.env.PATH = ''
  _resetGlobalNpmRootForTests()
  __resetBinaryProbeCacheForTest()
})
afterEach(() => { process.env.PATH = testOriginalPath })
import path from 'path'
import os from 'os'
import fs from 'fs'

// Mock child_process before importing the module under test
vi.mock('child_process', () => ({ execSync: vi.fn(), execFile: vi.fn() }))
// The async probes (binary-probe → util/bounded-exec) route through the same
// execSync stub, keyed by the shell command, so one mock drives both paths.
vi.mock('./util/bounded-exec', () => ({
  // Plain function, resolved at call time against the mocked execSync below.
  execBounded: async (cmd: string) => String((execSync as unknown as (c: string) => unknown)(cmd) ?? ''),
}))

import { checkCoreCompat, findCoreContract, detectAvailableCLIsAsync, getCLIStatus, EXPECTED_CORE_CONTRACT_SCHEMA_VERSION, _resetGlobalNpmRootForTests } from './core-compat'
import { __resetBinaryProbeCacheForTest } from './binary-probe'
import { execFile, execSync } from 'child_process'

// The contract a Core 7 publishes, as far as Desktop reads it.
const COMPATIBLE_CONTRACT = { schemaVersion: '6.1', coreVersion: '7.2.0' }

/**
 * Write contract JSON to a temp dir as `<tmpDir>/specrails-core/integration-contract.json`
 * and mock execSync to return tmpDir (simulating `npm root -g`).
 */
function setupContractInTmpDir(contract: object, tmpDir: string): string {
  const coreDir = path.join(tmpDir, 'specrails-core')
  fs.mkdirSync(coreDir, { recursive: true })
  const contractPath = path.join(coreDir, 'integration-contract.json')
  fs.writeFileSync(contractPath, JSON.stringify(contract))
  vi.mocked(execSync).mockReturnValue(tmpDir as any)
  return contractPath
}

describe('checkCoreCompat', () => {
  let tmpDir: string

  beforeEach(() => {
    vi.restoreAllMocks()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-compat-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('returns compatible=true and contractFound=false when core is not installed', async () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })

    const result = await checkCoreCompat()

    expect(result.compatible).toBe(true)
    expect(result.contractFound).toBe(false)
    expect(result.coreVersion).toBeNull()
  })

  it('pairs with the 6.1 contract (Core 7.2) and still reads an earlier 6.0 or 5.x one, informational only', async () => {
    expect(EXPECTED_CORE_CONTRACT_SCHEMA_VERSION).toBe('6.1')
    setupContractInTmpDir(COMPATIBLE_CONTRACT, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractFound: true, contractSchemaVersion: '6.1', coreVersion: '7.2.0' })
    setupContractInTmpDir({ ...COMPATIBLE_CONTRACT, schemaVersion: '6.0', coreVersion: '7.1.0' }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '6.0', coreVersion: '7.1.0' })
    setupContractInTmpDir({ ...COMPATIBLE_CONTRACT, schemaVersion: '5.1', coreVersion: '6.0.1' }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.1' })
  })

  it('reports the agent session contract without making older or newer Cores incompatible', async () => {
    const { KNOWN_EVENT_TYPES } = await import('./modules/agent-sessions')
    setupContractInTmpDir({ ...COMPATIBLE_CONTRACT, agentRuntime: { sessions: { version: 1, protocolVersions: [1], capability: 'sessions', cliOperation: 'host', eventTypes: [...KNOWN_EVENT_TYPES, 'session.future'] } } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, sessions: { compatible: true, protocolVersion: 1, unknownEventTypes: ['session.future'] } })
    setupContractInTmpDir({ ...COMPATIBLE_CONTRACT, agentRuntime: { sessions: { version: 2, protocolVersions: [2], capability: 'sessions', cliOperation: 'host', eventTypes: [] } } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, sessions: { compatible: false, protocolVersion: null } })
    setupContractInTmpDir(COMPATIBLE_CONTRACT, tmpDir)
    expect((await checkCoreCompat()).sessions).toBeNull()
  })

  it('accepts the paired 5.24 contract (sessionFreshProvider) and keeps a 5.23 Core working without it', async () => {
    const { KNOWN_EVENT_TYPES } = await import('./modules/agent-sessions')
    const providers = Object.fromEntries(['claude', 'codex'].map(provider => [provider, {
      initCommand: 'init',
      cli: { initArgs: ['init', '--yes', '--provider', provider] },
      workflows: { implement: 'implement', retry: 'retry' },
    }]))
    const sessions = (capabilities: string[], extra: string[] = []) => ({ version: 1, protocolVersions: [1], capability: 'sessions', cliOperation: 'host', eventTypes: [...KNOWN_EVENT_TYPES, ...extra], capabilities, deliveries: ['queue', 'steer', 'interrupt'] })
    const base = { coreVersion: '6.16.0', lifecycle: { mode: 'deterministic', requiresEnrich: false }, providers, checkpoints: { base_install: 'Installed', command_generation: 'Verified' } }
    setupContractInTmpDir({ ...base, schemaVersion: '5.25', agentRuntime: { sessions: sessions(['sessions', 'delegation', 'flowSessions', 'sessionBackgroundLimits', 'sessionFreshProvider'], ['notice.seed']) } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.25', sessions: { compatible: true, flowSessions: true, freshProvider: true, unknownEventTypes: [] } })
    setupContractInTmpDir({ ...base, schemaVersion: '5.24', agentRuntime: { sessions: sessions(['sessions', 'delegation', 'flowSessions', 'sessionBackgroundLimits', 'sessionFreshProvider'], ['notice.seed']) } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.24', sessions: { compatible: true, flowSessions: true, freshProvider: true, unknownEventTypes: [] } })
    setupContractInTmpDir({ ...base, coreVersion: '6.15.0', schemaVersion: '5.23', agentRuntime: { sessions: sessions(['sessions', 'delegation', 'flowSessions', 'sessionBackgroundLimits']) } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.23', sessions: { compatible: true, flowSessions: true, freshProvider: false } })
  })

  it('reports desktopVersion from package.json', async () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })

    const result = await checkCoreCompat()

    expect(result.desktopVersion).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('getCLIStatus', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('returns provider and parsed semver version when claude is found', async () => {
    vi.mocked(execSync).mockImplementation((cmd: any) => {
      const c = String(cmd)
      if (c.includes('which claude') || c.includes('where claude')) return '' as any
      if (c.includes('claude --version')) return 'Claude Code 1.2.3\n' as any
      throw new Error('not found')
    })
    const result = await getCLIStatus()
    expect(result.provider).toBe('claude')
    expect(result.version).toBe('1.2.3')
  })

  it('returns provider and version null when version command fails', async () => {
    vi.mocked(execSync).mockImplementation((cmd: any) => {
      if (String(cmd).includes('which claude') || String(cmd).includes('where claude')) return '' as any
      throw new Error('version cmd failed')
    })
    const result = await getCLIStatus()
    expect(result.provider).toBe('claude')
    expect(result.version).toBeNull()
  })

  it('returns null provider and null version when no CLI found', async () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })
    const result = await getCLIStatus()
    expect(result.provider).toBeNull()
    expect(result.version).toBeNull()
  })

  it('returns codex provider when only codex is found', async () => {
    vi.mocked(execSync).mockImplementation((cmd: any) => {
      const c = String(cmd)
      if (c.includes('which codex') || c.includes('where codex')) return '' as any
      if (c.includes('codex --version')) return '0.1.5\n' as any
      throw new Error('not found')
    })
    const result = await getCLIStatus()
    expect(result.provider).toBe('codex')
    expect(result.version).toBe('0.1.5')
  })
})

describe('findCoreContract', () => {
  let tmpDir: string

  beforeEach(() => {
    vi.restoreAllMocks()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-compat-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('returns null when core is not installed anywhere', async () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })

    const result = await findCoreContract()
    expect(result).toBeNull()
  })

  it('finds contract via npm root -g strategy', async () => {
    const coreDir = path.join(tmpDir, 'specrails-core')
    fs.mkdirSync(coreDir, { recursive: true })
    const contractPath = path.join(coreDir, 'integration-contract.json')
    fs.writeFileSync(contractPath, '{}')
    vi.mocked(execSync).mockReturnValue(tmpDir as any)

    const result = await findCoreContract()
    expect(result).toBe(contractPath)
  })

  it('prefers the packaged bundled Core contract', async () => {
    const previous = process.env.SPECRAILS_BUNDLED_CORE_PATH
    const bundledRoot = path.join(tmpDir, 'bundled-core')
    fs.mkdirSync(bundledRoot, { recursive: true })
    const contractPath = path.join(bundledRoot, 'integration-contract.json')
    fs.writeFileSync(contractPath, '{}')
    process.env.SPECRAILS_BUNDLED_CORE_PATH = bundledRoot
    vi.mocked(execSync).mockImplementation(() => { throw new Error('global lookup must not run') })
    vi.mocked(execSync).mockClear()
    try {
      await expect(findCoreContract()).resolves.toBe(contractPath)
      expect(execSync).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env.SPECRAILS_BUNDLED_CORE_PATH
      else process.env.SPECRAILS_BUNDLED_CORE_PATH = previous
    }
  })
})

describe('detectAvailableCLIsAsync', () => {
  it('probes every registered binary with a non-blocking `which` and maps the result per provider', async () => {
    vi.mocked(execSync).mockClear()
    vi.mocked(execFile).mockImplementation(((_cmd: string, args: string[], _opts: unknown, callback: (error: Error | null) => void) => {
      setImmediate(() => callback(args[0] === 'claude' ? null : new Error('not found')))
      return {} as never
    }) as never)
    const result = await detectAvailableCLIsAsync()
    expect(result.claude).toBe(true)
    expect(result.codex).toBe(false)
    expect(Object.keys(result)).toEqual(expect.arrayContaining(['claude', 'codex', 'gemini', 'kimi']))
    expect(vi.mocked(execFile).mock.calls.every(([cmd]) => cmd === (process.platform === 'win32' ? 'where' : 'which'))).toBe(true)
    expect(execSync).not.toHaveBeenCalled()
  })
})
