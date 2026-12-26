import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chainBranchName, freeBranchName, headOf, setAsideUncommitted } from './spec-chain-host'
import { defaultGitRunner } from './worktree-manager'

// What a chain asks of git, against a real repository.

let repo: string
const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const write = (file: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text) }

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-chain-host-'))
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.test'); git('config', 'user.name', 'Test'); git('config', 'commit.gpgsign', 'false')
  write('README.md', '# App\n')
  git('add', '-A'); git('commit', '-q', '-m', 'first')
  git('checkout', '-q', '-b', 'feat/milestone-1')
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(repo, { recursive: true, force: true }) })

describe('what a chain asks of git', () => {
  it('reads the commit a checkout stands on, and says so when it cannot', async () => {
    expect(await headOf(defaultGitRunner, repo)).toBe(git('rev-parse', 'HEAD'))
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-chain-empty-'))
    try { await expect(headOf(defaultGitRunner, empty)).rejects.toThrow(/could not be read/) } finally { fs.rmSync(empty, { recursive: true, force: true }) }
  })

  it('names the chain\'s branch after the chain, and finds a name no branch has', async () => {
    expect(chainBranchName({ id: 'K1', name: 'Hito 1: Exportación y más' })).toBe('feat/hito-1-exportacion-y-mas')
    expect(chainBranchName({ id: 'K3', name: '¡¿?!' })).toBe('feat/chain-k3')
    expect(await freeBranchName(defaultGitRunner, repo, 'feat/milestone-2')).toBe('feat/milestone-2')
    expect(await freeBranchName(defaultGitRunner, repo, 'feat/milestone-1')).toBe('feat/milestone-1-2')
    git('branch', 'feat/milestone-1-2')
    expect(await freeBranchName(defaultGitRunner, repo, 'feat/milestone-1')).toBe('feat/milestone-1-3')
    // Names that were delivered on elsewhere count too, though nothing here has them.
    expect(await freeBranchName(defaultGitRunner, repo, 'feat/milestone-2', new Set(['feat/milestone-2', 'feat/milestone-2-2']))).toBe('feat/milestone-2-3')
  })

  it('moves what nobody committed to a branch of its own and leaves the checkout clean where it was', async () => {
    const before = git('rev-parse', 'HEAD')
    write('src/half-done.js', 'export const half = true\n')
    write('README.md', '# App\n\nEdited and never delivered.\n')
    const aside = await setAsideUncommitted(defaultGitRunner, { path: repo, branch: 'feat/milestone-1' }, 'before-8')
    expect(aside).toBe('feat/milestone-1-set-aside-before-8')
    // The chain's branch is where it was, clean: the next Spec starts from what was delivered.
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/milestone-1')
    expect(git('rev-parse', 'HEAD')).toBe(before)
    expect(git('status', '--porcelain')).toBe('')
    expect(fs.existsSync(path.join(repo, 'src/half-done.js'))).toBe(false)
    // Nothing was lost: it is all on the branch that was set aside.
    expect(git('show', `${aside}:src/half-done.js`)).toBe('export const half = true')
    expect(git('show', `${aside}:README.md`)).toContain('Edited and never delivered.')
    expect(git('log', '-1', '--format=%s', aside)).toBe('Set aside by Specrails: work nobody delivered')
    expect(git('log', '-1', '--format=%an', aside)).toBe('Test')
  })

  it('keeps it also on a computer where git does not know the person, and gives nobody a name for the rest', async () => {
    git('config', '--unset', 'user.email'); git('config', '--unset', 'user.name'); git('config', 'user.useConfigOnly', 'true')
    fs.writeFileSync(path.join(repo, '.git', 'no-settings'), '')
    vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(repo, '.git', 'no-settings')); vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    for (const name of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) vi.stubEnv(name, undefined)
    write('src/half-done.js', 'export const half = true\n')
    const aside = await setAsideUncommitted(defaultGitRunner, { path: repo, branch: 'feat/milestone-1' }, 'before-8')
    expect(git('show', `${aside}:src/half-done.js`)).toBe('export const half = true')
    expect([git('log', '-1', '--format=%an', aside!), git('status', '--porcelain'), git('rev-parse', '--abbrev-ref', 'HEAD')]).toEqual(['Specrails', '', 'feat/milestone-1'])
    expect(() => git('commit', '--allow-empty', '-m', 'Their own')).toThrow()
  })

  it('does nothing to a clean checkout, and never takes what Specrails itself put there', async () => {
    expect(await setAsideUncommitted(defaultGitRunner, { path: repo, branch: 'feat/milestone-1' }, 'before-8')).toBeUndefined()
    expect(git('branch', '--list', '*set-aside*')).toBe('')
    // An agent's local settings, laid in the checkout by Specrails: they stay, and no branch is left behind for them.
    write('.claude/settings.local.json', '{}\n')
    expect(await setAsideUncommitted(defaultGitRunner, { path: repo, branch: 'feat/milestone-1', excludes: ['.claude'] }, 'before-8')).toBeUndefined()
    expect(fs.existsSync(path.join(repo, '.claude/settings.local.json'))).toBe(true)
    expect(git('branch', '--list', '*set-aside*')).toBe('')
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/milestone-1')
    // With real work beside it, the work moves and what Specrails put stays in the checkout.
    write('src/work.js', 'export const work = 1\n')
    const aside = await setAsideUncommitted(defaultGitRunner, { path: repo, branch: 'feat/milestone-1', excludes: ['.claude'] }, 'before-9')
    expect(aside).toBe('feat/milestone-1-set-aside-before-9')
    expect(fs.existsSync(path.join(repo, '.claude/settings.local.json'))).toBe(true)
    expect(git('ls-tree', '-r', '--name-only', aside!)).not.toContain('.claude')
  })
})
