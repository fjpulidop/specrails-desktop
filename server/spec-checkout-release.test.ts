import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkoutLeftovers, checkoutReleasePorts, porcelainPaths } from './spec-checkout-release'
import { defaultGitRunner } from './worktree-manager'

// Against a real repository: the work of a Spec that is over is set aside, nothing but what
// Specrails put there is left, and the checkout goes while its branches stay.

let root: string, repo: string, checkout: string, previousHome: string | undefined
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' } }).trim()

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-checkout-release-')))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = path.join(root, 'home')
  repo = path.join(root, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  // The person's repository has an author, as any repository Specrails delivers from (a CI machine has none of its own).
  git(repo, 'config', 'user.email', 'test@example.test'); git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, 'app.txt'), 'one\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  checkout = path.join(root, 'wt', 'spec-1')
  git(repo, 'worktree', 'add', '-q', '-b', 'spec/1-export', checkout, 'main')
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(root, { recursive: true, force: true })
})

describe('taking the checkout of a Spec that is over off the disk', () => {
  it('sets aside what nobody committed, leaves only what Specrails put there, removes the checkout and keeps both branches', async () => {
    fs.writeFileSync(path.join(checkout, 'app.txt'), 'two\n')
    fs.writeFileSync(path.join(checkout, 'notes.md'), 'draft\n')
    fs.mkdirSync(path.join(checkout, '.claude'))
    fs.writeFileSync(path.join(checkout, '.claude', 'settings.local.json'), '{}')
    const item = { id: 'primary-p1', name: 'App', path: checkout, baseSha: git(repo, 'rev-parse', 'main'), branch: 'spec/1-export', excludes: ['.claude'] }
    const ports = checkoutReleasePorts({ id: 'p1', path: repo } as Parameters<typeof checkoutReleasePorts>[0])
    expect((await checkoutLeftovers(defaultGitRunner, item)).sort()).toEqual(['app.txt', 'notes.md'])
    const aside = await ports.setAside(item, 'spec-1')
    expect(aside).toBe('spec/1-export-set-aside-spec-1')
    expect(await ports.leftovers(item)).toEqual([])
    await ports.stopProcesses(1, [checkout])
    await ports.remove(item)
    expect(fs.existsSync(checkout)).toBe(false)
    expect(git(repo, 'branch', '--format=%(refname:short)').split('\n').sort()).toEqual(['main', 'spec/1-export', 'spec/1-export-set-aside-spec-1'])
    // The work is on the branch it was set aside to, and what Specrails put there is not.
    expect(git(repo, 'show', 'spec/1-export-set-aside-spec-1:app.txt')).toBe('two')
    expect(git(repo, 'show', 'spec/1-export-set-aside-spec-1:notes.md')).toBe('draft')
    expect(git(repo, 'ls-tree', '-r', '--name-only', 'spec/1-export-set-aside-spec-1')).not.toContain('.claude')
    expect(git(repo, 'log', '-1', '--format=%B', 'spec/1-export-set-aside-spec-1')).toContain('its checkout was taken off the disk')
    expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain(checkout)
  })

  it('refuses a checkout of a repository the project no longer has', async () => {
    const ports = checkoutReleasePorts({ id: 'p1', path: repo } as Parameters<typeof checkoutReleasePorts>[0])
    await expect(ports.remove({ id: 'gone', name: 'Api', path: checkout, baseSha: 'a', branch: 'spec/1-export' })).rejects.toThrow('no longer part of the project')
    expect(fs.existsSync(checkout)).toBe(true)
  })

  it('reads the paths git names, renamed and quoted ones included', () => {
    expect(porcelainPaths(' M app.txt\n?? notes.md\nR  old.txt -> new.txt\n?? "with space.txt"\n?? dir/\n')).toEqual(['app.txt', 'notes.md', 'new.txt', 'with space.txt', 'dir'])
  })
})
