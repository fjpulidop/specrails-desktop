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
