import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('child_process', () => ({
  execSync: vi.fn(),
}))

vi.mock('./util/bounded-exec', () => ({ execBounded: vi.fn() }))

import { execSync as mockExecSync } from 'child_process'
import { execBounded } from './util/bounded-exec'
import { binaryOnPathAsync, probeCliBinary, runProbeCommand, WHICH_RETRY_TIMEOUT_MS, WHICH_TIMEOUT_MS, __resetBinaryProbeCacheForTest } from './binary-probe'

describe('async probes (event-loop safe)', () => {
  const mockBounded = vi.mocked(execBounded)
  const whichCmd = process.platform === 'win32' ? 'where' : 'which'
  beforeEach(() => {
    vi.resetAllMocks()
    __resetBinaryProbeCacheForTest()
  })

  it('runProbeCommand runs the constant command through the shell with a timeout and trims stdout', async () => {
    mockBounded.mockResolvedValue('  1.2.3\n')
    await expect(runProbeCommand('claude --version', { timeout: 3000 })).resolves.toBe('1.2.3')
    expect(mockBounded).toHaveBeenCalledWith('claude --version', [], expect.objectContaining({ shell: true, timeoutMs: 3000 }))
  })

  it('probeCliBinary: missing on PATH → not installed (and never runs --version)', async () => {
    mockBounded.mockRejectedValue(new Error('not found'))
    await expect(probeCliBinary('kimi', { versionTimeoutMs: 3000 })).resolves.toEqual({ installed: false, executable: false })
    expect(mockBounded).toHaveBeenCalledTimes(1)
    expect(mockBounded).toHaveBeenCalledWith(`${whichCmd} kimi`, [], expect.objectContaining({ timeoutMs: WHICH_TIMEOUT_MS }))
  })

  it('probeCliBinary: installed but --version fails/times out → not executable', async () => {
    mockBounded.mockResolvedValueOnce('/usr/bin/gemini').mockRejectedValueOnce(new Error('timed out'))
    await expect(probeCliBinary('gemini', { versionTimeoutMs: 8000 })).resolves.toEqual({ installed: true, executable: false })
    expect(mockBounded).toHaveBeenLastCalledWith('gemini --version', [], expect.objectContaining({ timeoutMs: 8000 }))
  })

  it('probeCliBinary passes the caller env (Windows SystemRoot backfill) to both probes', async () => {
    const env = { PATH: '/x', SystemRoot: 'C:\\Windows' }
    mockBounded.mockResolvedValue('ok')
    await probeCliBinary('kimi', { versionTimeoutMs: 3000, env })
    for (const call of mockBounded.mock.calls) expect(call[2]).toMatchObject({ env })
  })

  // Seen in the speed benchmark: on a machine at load 70, `which claude` outlived its 3 s budget and every
  // launch was refused with "The claude CLI is not installed on this machine".
  const timeout = () => Object.assign(new Error('which claude timed out after 3000 ms'), { timedOut: true })
  it('probeCliBinary: a timed-out lookup is retried with a longer budget, never reported as not installed', async () => {
    mockBounded.mockRejectedValueOnce(timeout()).mockResolvedValueOnce('/usr/bin/claude').mockResolvedValueOnce('2.1.322 (Claude Code)')
    await expect(probeCliBinary('claude', { versionTimeoutMs: 3000 })).resolves.toEqual({ installed: true, executable: true, versionOutput: '2.1.322 (Claude Code)' })
    expect(mockBounded.mock.calls.map(call => call[2]?.timeoutMs)).toEqual([WHICH_TIMEOUT_MS, WHICH_RETRY_TIMEOUT_MS, 3000])
  })
  it('probeCliBinary: a lookup that times out twice leaves the decision to --version and caches nothing', async () => {
    mockBounded.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockResolvedValueOnce('2.1.322 (Claude Code)')
    await expect(probeCliBinary('claude', { versionTimeoutMs: 3000 })).resolves.toMatchObject({ installed: true, executable: true })
    mockBounded.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout())
    await expect(probeCliBinary('claude', { versionTimeoutMs: 3000 })).resolves.toEqual({ installed: true, executable: false })
    // A real "not found" still answers at once.
    mockBounded.mockRejectedValueOnce(new Error('not found'))
    await expect(probeCliBinary('claude', { versionTimeoutMs: 3000 })).resolves.toEqual({ installed: false, executable: false })
  })
  it('binaryOnPathAsync: an unanswered lookup is not proof of absence and is not cached', async () => {
    mockBounded.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout())
    expect(await binaryOnPathAsync('claude')).toBe(true)
    mockBounded.mockRejectedValueOnce(new Error('not found'))
    expect(await binaryOnPathAsync('claude')).toBe(false)
  })
  it('binaryOnPathAsync shares the memo and caches negatives', async () => {
    mockBounded.mockRejectedValue(new Error('not found'))
    expect(await binaryOnPathAsync('claude')).toBe(false)
    expect(await binaryOnPathAsync('claude')).toBe(false)
    expect(mockBounded).toHaveBeenCalledTimes(1)
    expect(mockExecSync).not.toHaveBeenCalled()
    expect(await binaryOnPathAsync(process.execPath)).toBe(true)
  })
})
