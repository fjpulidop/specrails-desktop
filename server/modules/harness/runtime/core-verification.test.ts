import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'
import { checkoutContentRefusal, coreVerification } from './core-verification'

let cli: string
vi.mock('../../../core-runtime-entry', () => ({ findCoreAgentRuntimeCli: () => cli }))
vi.mock('../../../core-node-runtime', () => ({ resolveCoreNodeRuntime: () => process.execPath }))
vi.mock('../../terminals/runtime/run-port-leases', () => ({ runPortLeases: { ensure: async () => null }, withRunPortEnv: (env: unknown) => env }))

describe('what Core refuses in the checkouts', () => {
  const repositories = [{ name: 'web', path: '/w/spec-20/web' }, { name: 'docs', path: '/w/spec-20/docs' }]
  it('is said as the agent\'s to put right, naming the path in its checkout and the repository when there are several', () => {
    const refusal = checkoutContentRefusal('Candidate contains a directory entry or unsupported file: /w/spec-20/web/.sources/companion/', repositories)
    expect(refusal).toMatchObject({ code: 'checkout-content' })
    expect(refusal!.message).toContain('Your checkout holds .sources/companion in web, which cannot be part of the work')
    expect(checkoutContentRefusal('Candidate has a dangling or cyclic symlink: /w/spec-20/docs/link', [repositories[1]!])!.message).toContain('Your checkout holds link, which')
  })
  it('leaves any other refusal of Core alone', () => {
    expect(checkoutContentRefusal('Verification needs workspace: { id, stateRoot, repositories }', repositories)).toBeUndefined()
  })
})

describe('a command that says nothing', () => {
  it('is taken for hung after ten times what the longest known one took, between a minute and a half and the five minutes of Core', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-verification-'))
    try {
      cli = path.join(root, 'core.js')
      // A Core that only says how long it was told to wait.
      fs.writeFileSync(cli, `process.stdin.resume(); process.stdin.on('end', () => console.log(JSON.stringify({ type: 'verification-result', outcome: { limit: process.env.SPECRAILS_VERIFY_IDLE_TIMEOUT_MS ?? null } })))`)
      const limit = async (state?: unknown): Promise<unknown> => (await coreVerification.verify({ workspace: { id: 'w', stateRoot: root, repositories: [{ id: 'app', name: 'App', path: root }] }, state }) as unknown as { limit: unknown }).limit
      vi.stubEnv('SPECRAILS_VERIFY_IDLE_TIMEOUT_MS', undefined)
      expect(await limit()).toBeNull()
      expect(await limit({ durations: {} })).toBeNull()
      expect(await limit({ durations: { lint: 900, tests: 1_200 } })).toBe('90000')
      expect(await limit({ durations: { tests: 15_000 } })).toBe('150000')
      expect(await limit({ durations: { tests: 80_000 } })).toBe('300000')
      vi.stubEnv('SPECRAILS_VERIFY_IDLE_TIMEOUT_MS', '1000')
      expect(await limit({ durations: { tests: 15_000 } })).toBe('1000')
    } finally { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) }
  })
})

describe('a verification that is cut', () => {
  it('ends Core with it and fails with the reason; cut before it began, Core is not even started', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-verification-'))
    try {
      cli = path.join(root, 'core.js')
      // A Core that never finishes: it says which process it is, and waits.
      fs.writeFileSync(cli, `process.stdin.resume(); setInterval(() => {}, 1000); console.log(JSON.stringify({ type: 'verification-progress', line: String(process.pid) }))`)
      const request = { workspace: { id: 'w', stateRoot: root, repositories: [{ id: 'app', name: 'App', path: root }] } } as never
      const cut = new AbortController(), taken = new Error('taken over')
      let pid = 0
      const verifying = coreVerification.verify(request, { signal: cut.signal, onProgress: line => { pid = Number(line); cut.abort(taken) } })
      await expect(verifying).rejects.toBe(taken)
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 5000 })
      const onProgress = vi.fn()
      await expect(coreVerification.verify(request, { signal: cut.signal, onProgress })).rejects.toBe(taken)
      expect(onProgress).not.toHaveBeenCalled()
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})
