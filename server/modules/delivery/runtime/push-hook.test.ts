// The repository has a hook of its own that runs before each push, as many do: its tests. With real git.
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBoundedExec, pushBranch } from './pr-publisher'

let root: string, repo: string
beforeEach(() => {
  // Nothing of the git of whoever runs this: neither its signature nor its hooks.
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null'); vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-of-push-')); repo = path.join(root, 'shop')
  fs.mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
  execFileSync('git', ['init', '--bare', '-q', path.join(root, 'origin.git')])
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'dev@example.test'); git('config', 'user.name', 'Dev')
  git('commit', '-q', '--allow-empty', '-m', 'first'); git('remote', 'add', 'origin', path.join(root, 'origin.git')); git('checkout', '-q', '-b', 'spec/1')
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })
/** What a push says with that hook. `seconds`: how long a push may take. */
const pushes = (hook: string, seconds: number) => { fs.writeFileSync(path.join(repo, '.git', 'hooks', 'pre-push'), `#!/bin/sh\n${hook}\n`, { mode: 0o755 }); return pushBranch(createBoundedExec(seconds * 1000), { repoDir: repo, branch: 'spec/1', baseBranch: 'main' }) }

describe.skipIf(process.platform === 'win32')('a hook that runs before each push', { timeout: 30_000 }, () => {
  it('has all the time it needs, once the remote says that it is there', async () => { expect(await pushes('exec sleep 3', 1)).toEqual({ state: 'pushed', branch: 'spec/1' }) })

  it('that does not let the work through is the repository\'s, and what it said is told: pushing the same again changes nothing', async () => {
    expect(await pushes('echo "3 tests failed: connect ECONNREFUSED, connection refused" >&2; exit 1', 20)).toEqual({ state: 'local-only', branch: 'spec/1', isRefused: true, reason: '3 tests failed: connect ECONNREFUSED, connection refused' })
  })

  it('is nobody\'s when the remote is not there', async () => {
    fs.rmSync(path.join(root, 'origin.git'), { recursive: true })
    const result = await pushes('exit 0', 20)
    expect([result.state, 'isRefused' in result]).toEqual(['local-only', false])
  })
})
