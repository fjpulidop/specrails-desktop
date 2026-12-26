import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultGitRunner, type GitRunner } from '../../../../worktree-manager'
import { isBranchIn, mergeBranch, readBranchMerge, type DeliveredBranch } from './branch-merge'

// Against a real repository, as a person has it: with their files open in it, and the work of a Spec on a branch of its own.

let root: string, repo: string, checkout: string, target: DeliveredBranch
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const write = (cwd: string, file: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), text) }
const read = (file: string): string => fs.readFileSync(path.join(repo, file), 'utf8')
const commit = (cwd: string, message: string, files: Record<string, string>): string => {
  for (const [file, text] of Object.entries(files)) write(cwd, file, text)
  git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}
const now = () => readBranchMerge(defaultGitRunner, target)
const merge = (git: GitRunner = defaultGitRunner) => mergeBranch(git, target)
/** Everything Git knows of the person's checkout and of its branches, to see that nothing moved. */
const asItIs = (): string[] => [git(repo, 'status', '--porcelain', '--ignored'), git(repo, 'rev-parse', 'HEAD', 'main', 'feat/export'), git(repo, 'stash', 'list')]

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'branch merge-')))
  repo = path.join(root, 'shop'); checkout = path.join(root, 'wt')
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'test@example.test'); git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'commit.gpgsign', 'false')
  commit(repo, 'first', { 'app.txt': 'one\n', 'other.txt': 'other\n', '.gitignore': 'out/\n' })
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/export', checkout, 'main')
  const delivered = commit(checkout, 'export', { 'app.txt': 'two\n', 'export/csv.txt': 'csv\n' })
  target = { repositoryId: 'r1', repository: 'shop', path: repo, branch: 'feat/export', base: 'main', commits: [delivered] }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('bringing in what stayed on a branch', () => {
  it('moves the base forward to it when nothing else happened there, and the files of the person with it', async () => {
    const view = await now()
    expect(view).toEqual({ repositoryId: 'r1', repository: 'shop', branch: 'feat/export', base: 'main', state: 'ready', headSha: target.commits[0], files: [], command: `git -C '${repo}' merge feat/export` })
    expect(await merge()).toEqual({ merged: true })
    expect(git(repo, 'rev-parse', 'main')).toBe(target.commits[0])
    expect([read('app.txt'), read('export/csv.txt'), git(repo, 'status', '--porcelain')]).toEqual(['two\n', 'csv\n', ''])
    expect(await now()).toMatchObject({ state: 'merged' })
    expect(await merge()).toEqual({ merged: true })
  })

  it('joins them when the base moved on meanwhile, in the name of the person and with nothing of either lost', async () => {
    const theirs = commit(repo, 'theirs', { 'other.txt': 'mine\n' })
    expect(await now()).toMatchObject({ state: 'ready' })
    expect(await merge()).toEqual({ merged: true })
    expect(git(repo, 'log', '-1', '--format=%an|%s|%P')).toBe(`Test|Merge branch 'feat/export'|${theirs} ${target.commits[0]}`)
    expect([read('app.txt'), read('other.txt'), git(repo, 'status', '--porcelain')]).toEqual(['two\n', 'mine\n', ''])
  })

  it('says which files are in conflict, and leaves everything as it was', async () => {
    commit(repo, 'theirs', { 'app.txt': 'mine\n' })
    const before = asItIs()
    expect(await now()).toMatchObject({ state: 'conflict', files: ['app.txt'], command: expect.stringContaining('merge feat/export') })
    expect(await merge()).toEqual({ merged: false, reason: 'conflict' })
    expect([asItIs(), read('app.txt')]).toEqual([before, 'mine\n'])
  })

  it.each([
    ['one it changes', 'app.txt', () => write(repo, 'app.txt', 'half\n')],
    ['one it changes, ready to be committed', 'app.txt', () => { write(repo, 'app.txt', 'half\n'); git(repo, 'add', 'app.txt') }],
    ['one it brings, that they have not added yet', 'export/csv.txt', () => write(repo, 'export/csv.txt', 'half\n')],
    ['one it brings, that their repository ignores', 'out/report.txt', () => { write(checkout, 'out/report.txt', 'built\n'); git(checkout, 'add', '-f', 'out/report.txt'); git(checkout, 'commit', '-q', '-m', 'report'); target.commits = [git(checkout, 'rev-parse', 'HEAD')]; write(repo, 'out/report.txt', 'half\n') }],
  ])('does not write over what nobody committed: %s', async (_name, file, dirty) => {
    dirty()
    const before = asItIs()
    expect(await now()).toMatchObject({ state: 'uncommitted', files: [file] })
    expect(await merge()).toEqual({ merged: false, reason: 'uncommitted' })
    expect([asItIs(), read(file)]).toEqual([before, 'half\n'])
  })

  it('goes in beside the work of the person that it does not touch, which stays uncommitted', async () => {
    write(repo, 'other.txt', 'half\n'); write(repo, 'draft.txt', 'half\n')
    expect(await merge()).toEqual({ merged: true })
    expect([read('app.txt'), read('other.txt'), read('draft.txt'), git(repo, 'status', '--porcelain')]).toEqual(['two\n', 'half\n', 'half\n', 'M other.txt\n?? draft.txt'])
  })

  it('waits while a merge of theirs is halfway', async () => {
    git(repo, 'checkout', '-q', '-b', 'aside'); commit(repo, 'aside', { 'other.txt': 'aside\n' })
    git(repo, 'checkout', '-q', 'main'); commit(repo, 'theirs', { 'other.txt': 'mine\n' })
    expect(() => git(repo, 'merge', '-q', 'aside')).toThrow()
    const before = asItIs()
    expect(await now()).toMatchObject({ state: 'busy' })
    expect(await merge()).toEqual({ merged: false, reason: 'busy' })
    expect(asItIs()).toEqual(before)
  })

  it('moves a base that is checked out nowhere without touching where they are, and the command goes to it first', async () => {
    git(repo, 'checkout', '-q', '-b', 'mine'); write(repo, 'app.txt', 'half\n')
    expect(await now()).toMatchObject({ state: 'ready', command: `git -C '${repo}' switch main && git -C '${repo}' merge feat/export` })
    expect(await merge()).toEqual({ merged: true })
    expect([git(repo, 'rev-parse', 'main'), git(repo, 'branch', '--show-current'), read('app.txt')]).toEqual([target.commits[0], 'mine', 'half\n'])
  })

  it('goes to the checkout that has the base, wherever it is', async () => {
    git(repo, 'checkout', '-q', '-b', 'mine')
    const other = path.join(root, 'main here'); git(repo, 'worktree', 'add', '-q', other, 'main')
    expect(await now()).toMatchObject({ state: 'ready', command: `git -C '${other}' merge feat/export` })
    expect(await merge()).toEqual({ merged: true })
    expect(fs.readFileSync(path.join(other, 'app.txt'), 'utf8')).toBe('two\n')
  })

  it('brings in what was delivered: with commits that came later it waits, and says so', async () => {
    const before = git(repo, 'rev-parse', 'main'), later = commit(checkout, 'more', { 'more.txt': 'more\n' })
    expect(await now()).toMatchObject({ state: 'undelivered', headSha: target.commits[0] })
    expect(await merge()).toEqual({ merged: false, reason: 'undelivered' })
    expect(git(repo, 'rev-parse', 'main')).toBe(before)
    // Delivered too, they go in with the rest.
    target.commits = [...target.commits, 'f'.repeat(40), later, 'd'.repeat(40)]
    expect(await now()).toMatchObject({ state: 'ready', headSha: later })
    expect(await merge()).toEqual({ merged: true })
    expect(read('more.txt')).toBe('more\n')
  })

  it('knows that it is in when the person merged it by hand, also after deleting the branch', async () => {
    expect(await isBranchIn(defaultGitRunner, target)).toBe(false)
    git(repo, 'merge', '-q', 'feat/export')
    expect(await isBranchIn(defaultGitRunner, target)).toBe(true)
    git(repo, 'worktree', 'remove', '--force', checkout); git(repo, 'branch', '-d', 'feat/export')
    expect(await now()).toMatchObject({ state: 'merged' })
    expect(await isBranchIn(defaultGitRunner, target)).toBe(true)
  })

  it('says that a branch deleted without being merged is gone', async () => {
    git(repo, 'worktree', 'remove', '--force', checkout); git(repo, 'branch', '-D', 'feat/export')
    expect(await now()).toEqual(expect.not.objectContaining({ command: expect.anything() }))
    expect(await now()).toMatchObject({ state: 'gone' })
    expect(await merge()).toEqual({ merged: false, reason: 'gone' })
  })

  it('with a Git that cannot work out a join beforehand, does nothing and leaves the command', async () => {
    commit(repo, 'theirs', { 'other.txt': 'mine\n' })
    const old: GitRunner = { run: (args, cwd) => args[0] === 'merge-tree' ? Promise.resolve({ code: 129, stdout: '', stderr: 'usage: git merge-tree' }) : defaultGitRunner.run(args, cwd) }
    const view = await readBranchMerge(old, target)
    expect(view).toMatchObject({ state: 'unknown', command: expect.stringContaining('merge feat/export') })
    expect(await merge(old)).toEqual({ merged: false, reason: 'unknown' })
  })

  it('says what Git said when it refuses at the last moment, and nothing went in', async () => {
    const head = git(repo, 'rev-parse', 'main')
    const refusing: GitRunner = { run: (args, cwd) => args[0] === 'merge' ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: cannot lock ref\nmore' }) : defaultGitRunner.run(args, cwd) }
    expect(await merge(refusing)).toEqual({ merged: false, reason: 'failed', detail: 'fatal: cannot lock ref' })
    expect(git(repo, 'rev-parse', 'main')).toBe(head)
  })
})
