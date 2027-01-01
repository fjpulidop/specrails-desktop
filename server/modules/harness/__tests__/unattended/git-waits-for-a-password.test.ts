// The keychain, or the helper that keeps the password of git, opens a window to ask for it, and nobody is there. After two
// minutes the push is cut, and all that is known in the morning is "Command failed: git push": not that it was waiting.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBoundedExec, pushBranch } from '../../../delivery/runtime/pr-publisher'

let root: string, before: string | undefined
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-waits-'))
  // A git that asks something and waits.
  fs.writeFileSync(path.join(root, 'git'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 })
  before = process.env.PATH
  process.env.PATH = `${root}${path.delimiter}${before}`
})
afterEach(() => { process.env.PATH = before; fs.rmSync(root, { recursive: true, force: true }) })

describe.skipIf(process.platform === 'win32')('git waits for a password that nobody types', () => {
  it('says that it got no answer, so that it can be told from a push that was refused', async () => {
    const pushed = await pushBranch(createBoundedExec(500), { repoDir: root, branch: 'spec/1', baseBranch: 'main', remote: 'origin' })
    expect(pushed.state).toBe('local-only')
    expect((pushed as { reason?: string }).reason).toMatch(/did not answer/)
  })
})
