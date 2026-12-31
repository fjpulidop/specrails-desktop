import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freeBranchName, setAsideUncommitted } from '../../../spec-chain-host'
import { defaultGitRunner } from '../../../worktree-manager'
import { bringDeliveredBranch, type DeliveredBranchPorts } from './delivered-branch'

// Two clones of one repository: what one delivered is brought to the other, against real Git.

let root: string, here: string, there: string
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const commit = (cwd: string, file: string, text: string): string => { fs.writeFileSync(path.join(cwd, file), text); git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', file); return git(cwd, 'rev-parse', 'HEAD') }
const ports: DeliveredBranchPorts = { git: defaultGitRunner, fetch: async repoDir => { git(repoDir, 'fetch', '-q', 'origin'); return { ok: true } }, setAside: (checkout, label) => setAsideUncommitted(defaultGitRunner, checkout, label), freeBranchName: (repoDir, preferred) => freeBranchName(defaultGitRunner, repoDir, preferred) }
const bring = (over: Partial<Parameters<typeof bringDeliveredBranch>[1]> = {}) => bringDeliveredBranch(ports, { repoDir: here, branch: 'feat/x', commits: [], integrationBranch: 'main', label: 'spec-1', ...over })
const checkoutOf = (branch: string) => ({ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: '', branch })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'delivered-branch-'))
  const origin = path.join(root, 'origin.git'); here = path.join(root, 'here'); there = path.join(root, 'there')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  for (const clone of [here, there]) {
    execFileSync('git', ['clone', '-q', origin, clone], { stdio: 'ignore' })
    git(clone, 'config', 'user.email', 'test@example.test'); git(clone, 'config', 'user.name', 'Test'); git(clone, 'config', 'commit.gpgsign', 'false')
  }
  git(there, 'checkout', '-q', '-B', 'main'); commit(there, 'README.md', 'one'); git(there, 'push', '-q', '-u', 'origin', 'main')
  git(here, 'fetch', '-q', 'origin'); git(here, 'checkout', '-q', '-B', 'main', 'origin/main')
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })
function deliverThere(file = 'theirs.txt'): string { git(there, 'checkout', '-q', '-B', 'feat/x'); const head = commit(there, file, 'theirs'); git(there, 'push', '-q', '-u', 'origin', 'feat/x'); return head }

describe('bringing what another computer delivered', () => {
  it('makes the branch here, and says where its work starts from', async () => {
    const start = git(here, 'rev-parse', 'main'), head = deliverThere()
    expect(await bring()).toEqual({ baseSha: start, setAside: [] })
    expect(git(here, 'rev-parse', 'feat/x')).toBe(head)
    // Delivered again: the branch that was here only moves on.
    const next = commit(there, 'more.txt', 'more'); git(there, 'push', '-q')
    expect(await bring()).toEqual({ baseSha: start, setAside: [] })
    expect(git(here, 'rev-parse', 'feat/x')).toBe(next)
  })

  it('finds nothing when the remote does not have it, unless this computer delivered it itself', async () => {
    expect(await bring({ commits: ['f'.repeat(40)] })).toBeUndefined()
    git(here, 'checkout', '-q', '-b', 'feat/x'); const mine = commit(here, 'mine.txt', 'mine'); git(here, 'checkout', '-q', 'main')
    expect(await bring({ commits: ['f'.repeat(40)] })).toBeUndefined()
    expect(await bring({ commits: [mine] })).toEqual({ baseSha: git(here, 'rev-parse', 'main'), setAside: [] })
  })

  it('moves a checkout left behind to what was delivered, and keeps what was only here in branches of its own', async () => {
    git(here, 'worktree', 'add', '-q', '-b', 'feat/x', path.join(root, 'wt'), 'main')
    const mine = commit(path.join(root, 'wt'), 'mine.txt', 'mine')
    fs.writeFileSync(path.join(root, 'wt', 'half-done.txt'), 'half')
    const head = deliverThere()
    const brought = await bring({ checkout: checkoutOf('feat/x') })
    expect(brought!.setAside).toHaveLength(2)
    expect(git(path.join(root, 'wt'), 'rev-parse', 'HEAD')).toBe(head)
    expect(git(path.join(root, 'wt'), 'status', '--porcelain')).toBe('')
    const [uncommitted, diverged] = brought!.setAside
    expect(git(here, 'show', `${uncommitted}:half-done.txt`)).toBe('half')
    expect(git(here, 'rev-parse', diverged!)).toBe(mine)
  })

  it('leaves a checkout that already has all that was delivered as it is, with what nobody committed in it', async () => {
    git(here, 'worktree', 'add', '-q', '-b', 'feat/x', path.join(root, 'wt'), 'main')
    const mine = commit(path.join(root, 'wt'), 'mine.txt', 'mine')
    git(path.join(root, 'wt'), 'push', '-q', 'origin', 'feat/x')
    fs.writeFileSync(path.join(root, 'wt', 'half-done.txt'), 'half')
    expect((await bring({ checkout: checkoutOf('feat/x'), commits: [mine] }))!.setAside).toEqual([])
    expect(fs.readFileSync(path.join(root, 'wt', 'half-done.txt'), 'utf8')).toBe('half')
  })

  it('puts a checkout on the delivered branch when the other computer gave it another name', async () => {
    git(here, 'worktree', 'add', '-q', '-b', 'feat/old', path.join(root, 'wt'), 'main')
    const head = deliverThere()
    await bring({ checkout: checkoutOf('feat/old') })
    expect(git(path.join(root, 'wt'), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/x')
    expect(git(path.join(root, 'wt'), 'rev-parse', 'HEAD')).toBe(head)
  })

  it('does not go on from an older delivery when the latest one could not be fetched', async () => {
    const first = deliverThere()
    await bring()
    const second = commit(there, 'more.txt', 'more'); git(there, 'push', '-q')
    const offline: DeliveredBranchPorts = { ...ports, fetch: async () => ({ ok: false, error: 'could not resolve host' }) }
    const input = { repoDir: here, branch: 'feat/x', integrationBranch: 'main', label: 'spec-1' }
    await expect(bringDeliveredBranch(offline, { ...input, commits: [first, second] })).rejects.toThrow('could not resolve host')
    // With all of it here already, no connection is needed.
    expect(await bringDeliveredBranch(offline, { ...input, commits: [first] })).toMatchObject({ setAside: [] })
    // A repository with nowhere to publish: what the other computer delivered never left it.
    git(here, 'remote', 'remove', 'origin')
    expect(await bringDeliveredBranch(offline, { ...input, branch: 'feat/y', commits: [second] })).toBeUndefined()
  })

  it('says so when the branch cannot be moved', async () => {
    git(here, 'checkout', '-q', '-b', 'feat/x') // open in the person's own checkout
    deliverThere()
    await expect(bring()).rejects.toThrow('The branch feat/x could not be brought here')
  })
})
