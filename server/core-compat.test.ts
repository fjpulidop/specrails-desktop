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

import {
  checkCoreCompat,
  coreCompatSupportsProvider,
  findCoreContract,
  detectCLI,
  detectCLISync,
  detectAvailableCLIsAsync,
  getCLIStatus,
  EXPECTED_CORE_CONTRACT_SCHEMA_VERSION,
  _resetGlobalNpmRootForTests,
} from './core-compat'
import { __resetBinaryProbeCacheForTest } from './binary-probe'
import { execFile, execSync } from 'child_process'

// Minimal valid contract matching app constants
const COMPATIBLE_CONTRACT = {
  schemaVersion: '1',
  coreVersion: '1.0.0',
  minimumHubVersion: '1.0.0', // legacy field name frozen in the specrails-core contract
  cli: { initArgs: [], updateArgs: [] },
  checkpoints: [
    'base_install',
    'agent_selection',
    'codebase_analysis',
    'vpc_discovery',
    'agent_generation',
    'persona_synthesis',
    'command_generation',
  ],
  commands: [
    'implement',
    'batch-implement',
    'retry',
  ],
}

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
    expect(result.missingCheckpoints).toEqual([])
    expect(result.missingCommands).toEqual([])
  })

  it('returns compatible=true when contract exactly matches app constants', async () => {
    setupContractInTmpDir(COMPATIBLE_CONTRACT, tmpDir)

    const result = await checkCoreCompat()

    expect(result.compatible).toBe(true)
    expect(result.contractFound).toBe(true)
    expect(result.coreVersion).toBe('1.0.0')
    expect(result.missingCheckpoints).toEqual([])
    expect(result.extraCheckpoints).toEqual([])
    expect(result.missingCommands).toEqual([])
    expect(result.extraCommands).toEqual([])
  })

  it('exposes provider rendering support from the Core contract', async () => {
    const renderedProvider = {
      enrichCommand: '/specrails:enrich',
      enrichArgs: ['--from-config'],
      updateCommand: '/specrails:enrich',
      updateArgs: ['--update'],
      cli: {},
    }
    const kimiRunner = '.kimi-code/specrails/run-skill.mjs'
    setupContractInTmpDir({
      ...COMPATIBLE_CONTRACT,
      providers: {
        claude: renderedProvider,
        codex: renderedProvider,
        kimi: {
          ...renderedProvider,
          enrichCommand: '/skill:specrails-enrich',
          cli: {
            providerBinary: 'kimi',
            skillRunner: kimiRunner,
            enrichArgs: [kimiRunner, '--skill', 'specrails-enrich'],
          },
        },
      },
    }, tmpDir)
    const result = await checkCoreCompat()
    expect(result.supportedProviders).toEqual(['claude', 'codex', 'kimi'])
    expect(coreCompatSupportsProvider(result, 'kimi')).toBe(true)
    expect(coreCompatSupportsProvider(result, 'gemini')).toBe(false)
  })

  it('accepts Core 5 deterministic installation for all providers without enrich', async () => {
    const providers = Object.fromEntries(['claude', 'codex', 'gemini', 'kimi'].map(provider => [provider, {
      initCommand: 'init', updateCommand: 'update',
      cli: { initArgs: ['init', '--yes', '--provider', provider], updateArgs: ['update', '--provider', provider],
        ...(provider === 'kimi' ? { providerBinary: 'kimi', skillRunner: '.kimi-code/specrails/run-skill.mjs', workflowArgs: ['.kimi-code/specrails/run-skill.mjs', '--skill', '<id>'] } : {}) },
      workflows: { implement: 'implement', 'batch-implement': 'batch-implement', retry: 'retry' },
    }]))
    setupContractInTmpDir({ schemaVersion: '4.0', coreVersion: '5.0.0', lifecycle: { mode: 'deterministic', requiresEnrich: false },
      providers, checkpoints: { base_install: 'Installed', agent_generation: 'Placed', command_generation: 'Verified' } }, tmpDir)
    const result = await checkCoreCompat()
    expect(result.compatible).toBe(true)
    expect(result.extraCheckpoints).toEqual([])
    expect(result.supportedProviders).toEqual(['claude', 'codex', 'gemini', 'kimi'])
  })

  it('accepts the contract 5.0 shape without a standalone update command', async () => {
    const providers = Object.fromEntries(['claude', 'codex', 'gemini', 'kimi'].map(provider => [provider, {
      initCommand: 'init',
      cli: { initArgs: ['init', '--yes', '--provider', provider],
        ...(provider === 'kimi' ? { providerBinary: 'kimi', skillRunner: '.kimi-code/specrails/run-skill.mjs', workflowArgs: ['.kimi-code/specrails/run-skill.mjs', '--skill', '<id>'] } : {}) },
      workflows: { implement: 'implement', 'batch-implement': 'batch-implement', retry: 'retry' },
    }]))
    setupContractInTmpDir({ schemaVersion: '5.0', coreVersion: '6.0.0', lifecycle: { mode: 'deterministic', requiresEnrich: false },
      providers, checkpoints: { base_install: 'Installed', agent_generation: 'Placed', command_generation: 'Verified' } }, tmpDir)
    const result = await checkCoreCompat()
    expect(result.compatible).toBe(true)
    expect(result.supportedProviders).toEqual(['claude', 'codex', 'gemini', 'kimi'])
  })

  it('does not require the removed batch-implement workflow or command', async () => {
    const providers = Object.fromEntries(['claude', 'codex'].map(provider => [provider, {
      initCommand: 'init',
      cli: { initArgs: ['init', '--yes', '--provider', provider] },
      workflows: { implement: 'implement', retry: 'retry' },
    }]))
    setupContractInTmpDir({ ...COMPATIBLE_CONTRACT, commands: ['implement', 'retry'], schemaVersion: '5.1', coreVersion: '6.1.0', providers }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, missingCommands: [], extraCommands: [], supportedProviders: ['claude', 'codex'] })
  })

  it('keeps older Cores that still ship batch-implement compatible', async () => {
    setupContractInTmpDir(COMPATIBLE_CONTRACT, tmpDir)
    expect(COMPATIBLE_CONTRACT.commands).toContain('batch-implement')
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, missingCommands: [], extraCommands: [] })
  })

  it('keeps schema 5.1 engine metadata informational and preserves the Desktop command surface', async () => {
    expect(EXPECTED_CORE_CONTRACT_SCHEMA_VERSION).toBe('5.25')
    setupContractInTmpDir({ ...COMPATIBLE_CONTRACT, schemaVersion: '5.1', coreVersion: '6.0.1',
      agentRuntime: { engine: { version: 2, nodeKindsVersion: 0 }, nodeKinds: [], builtins: [{ id: 'specrails-implementation', version: '7', deprecated: false }] },
    }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.1', missingCommands: [], extraCommands: [] })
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

  it('accepts the 5.2 contract that drops the agent_generation checkpoint', async () => {
    const providers = Object.fromEntries(['claude', 'codex', 'gemini', 'kimi'].map(provider => [provider, {
      initCommand: 'init',
      cli: { initArgs: ['init', '--yes', '--provider', provider],
        ...(provider === 'kimi' ? { providerBinary: 'kimi', skillRunner: '.kimi-code/specrails/run-skill.mjs', workflowArgs: ['.kimi-code/specrails/run-skill.mjs', '--skill', '<id>'] } : {}) },
      workflows: { implement: 'implement', retry: 'retry' },
    }]))
    setupContractInTmpDir({ schemaVersion: '5.2', coreVersion: '6.3.0', lifecycle: { mode: 'deterministic', requiresEnrich: false },
      providers, checkpoints: { base_install: 'Installed', command_generation: 'Verified' } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.2', missingCheckpoints: [], extraCheckpoints: [], supportedProviders: ['claude', 'codex', 'gemini', 'kimi'] })
  })

  it('still accepts the 5.1 contract whose agent_generation checkpoint Desktop retired', async () => {
    const providers = Object.fromEntries(['claude', 'codex'].map(provider => [provider, {
      initCommand: 'init',
      cli: { initArgs: ['init', '--yes', '--provider', provider] },
      workflows: { implement: 'implement', retry: 'retry' },
    }]))
    setupContractInTmpDir({ schemaVersion: '5.1', coreVersion: '6.2.2', lifecycle: { mode: 'deterministic', requiresEnrich: false },
      providers, checkpoints: { base_install: 'Installed', agent_generation: 'Placed', command_generation: 'Verified' } }, tmpDir)
    expect(await checkCoreCompat()).toMatchObject({ compatible: true, contractSchemaVersion: '5.1', missingCheckpoints: [], extraCheckpoints: [] })
  })

  it('rejects empty or runner-less Kimi provider declarations', async () => {
    setupContractInTmpDir({
      ...COMPATIBLE_CONTRACT,
      providers: {
        empty: {},
        kimi: {
          enrichCommand: '/skill:specrails-enrich',
          enrichArgs: ['--from-config'],
          updateCommand: '/skill:specrails-enrich',
          updateArgs: ['--update'],
          cli: { providerBinary: 'kimi' },
        },
      },
    }, tmpDir)

    const result = await checkCoreCompat()
    expect(result.supportedProviders).toEqual([])
    expect(coreCompatSupportsProvider(result, 'kimi')).toBe(false)
  })

  it('does not treat a missing/legacy contract provider entry as Kimi support', () => {
    expect(coreCompatSupportsProvider({
      contractFound: false,
      supportedProviders: [],
    }, 'kimi')).toBe(false)
    expect(coreCompatSupportsProvider({
      contractFound: true,
      supportedProviders: [],
    }, 'kimi')).toBe(false)
  })

  it('detects drift when core adds a new checkpoint phase', async () => {
    const driftedContract = {
      ...COMPATIBLE_CONTRACT,
      checkpoints: [...COMPATIBLE_CONTRACT.checkpoints, 'new_phase_v2'],
    }
    setupContractInTmpDir(driftedContract, tmpDir)

    const result = await checkCoreCompat()

    expect(result.compatible).toBe(false)
    expect(result.contractFound).toBe(true)
    expect(result.missingCheckpoints).toContain('new_phase_v2')
    expect(result.extraCheckpoints).toEqual([])
    expect(result.missingCommands).toEqual([])
  })

  it('detects drift when the app has a checkpoint that core dropped', async () => {
    const driftedContract = {
      ...COMPATIBLE_CONTRACT,
      checkpoints: COMPATIBLE_CONTRACT.checkpoints.filter((c) => c !== 'command_generation'),
    }
    setupContractInTmpDir(driftedContract, tmpDir)

    const result = await checkCoreCompat()

    expect(result.compatible).toBe(false)
    expect(result.extraCheckpoints).toContain('command_generation')
    expect(result.missingCheckpoints).toEqual([])
  })

  it('detects drift when core adds a new command verb', async () => {
    const driftedContract = {
      ...COMPATIBLE_CONTRACT,
      commands: [...COMPATIBLE_CONTRACT.commands, 'new-command'],
    }
    setupContractInTmpDir(driftedContract, tmpDir)

    const result = await checkCoreCompat()

    expect(result.compatible).toBe(false)
    expect(result.missingCommands).toContain('new-command')
    expect(result.extraCommands).toEqual([])
  })

  it('detects drift when the app has a command that core dropped', async () => {
    const driftedContract = {
      ...COMPATIBLE_CONTRACT,
      commands: COMPATIBLE_CONTRACT.commands.filter((c) => c !== 'retry'),
    }
    setupContractInTmpDir(driftedContract, tmpDir)

    const result = await checkCoreCompat()

    expect(result.compatible).toBe(false)
    expect(result.extraCommands).toContain('retry')
    expect(result.missingCommands).toEqual([])
  })

  it('reports desktopVersion from package.json', async () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })

    const result = await checkCoreCompat()

    expect(result.desktopVersion).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('detectCLISync', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('returns claude when claude binary is found', () => {
    vi.mocked(execSync).mockImplementation((cmd: any) => {
      if (String(cmd).includes('claude')) return '' as any
      throw new Error('not found')
    })
    expect(detectCLISync()).toBe('claude')
  })

  it('returns codex when only codex binary is found', () => {
    vi.mocked(execSync).mockImplementation((cmd: any) => {
      if (String(cmd).includes('codex')) return '' as any
      throw new Error('not found')
    })
    expect(detectCLISync()).toBe('codex')
  })

  it('prefers claude over codex when both are present', () => {
    vi.mocked(execSync).mockReturnValue('' as any)
    expect(detectCLISync()).toBe('claude')
  })

  it('returns null when neither CLI is found', () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })
    expect(detectCLISync()).toBeNull()
  })
})

describe('detectCLI', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('resolves to claude when claude binary is found', async () => {
    vi.mocked(execSync).mockImplementation((cmd: any) => {
      if (String(cmd).includes('claude')) return '' as any
      throw new Error('not found')
    })
    await expect(detectCLI()).resolves.toBe('claude')
  })

  it('resolves to null when no CLI is found', async () => {
    vi.mocked(execSync).mockImplementation(() => { throw new Error('not found') })
    await expect(detectCLI()).resolves.toBeNull()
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
