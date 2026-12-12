import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createStepGit, execGit, type GitExec } from '../adapters/git'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
}
const write = (dir: string, file: string, content: string) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), content) }
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8')
const indexHash = (dir: string) => createHash('sha256').update(fs.readFileSync(path.resolve(dir, git(dir, 'rev-parse', '--git-path', 'index')))).digest('hex')

/** A repository with a committed base and an "Intent" worktree that has uncommitted work. */
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-delegation-git-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  write(repo, 'src/a.ts', 'one\ntwo\nthree\n')
  write(repo, 'src/b.ts', 'b\n')
  write(repo, '.gitignore', 'node_modules/\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'base')
  const parent = path.join(root, 'intent')
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/intent', parent, 'main')
  // The Intent's uncommitted work, a new file, and the overlay Specrails linked in.
  write(parent, 'src/a.ts', 'one\nTWO\nthree\n')
  write(parent, 'src/new.ts', 'new\n')
  write(parent, '.claude/agents/custom-sr-builder.md', 'overlay\n')
  write(parent, '.specrails/pipeline/run/state.json', '{}')
  git(parent, 'add', 'src/new.ts') // something staged: the real index must stay exactly as it is
  return { root, repo, parent }
}

const stepGit = (exec?: GitExec) => createStepGit({ excludes: () => ['.claude/agents/custom-sr-builder.md'], ...(exec ? { exec } : {}) })

/** The step's worktree on a branch at the snapshot, with the step's edit committed as R. */
async function stepResult(f: ReturnType<typeof fixture>, edit: (dir: string) => void, exec?: GitExec) {
  const g = stepGit(exec)
  const { sha: base } = await g.snapshot({ worktreePath: f.parent, provider: 'claude' })
  const dir = path.join(f.root, 'step')
  git(f.repo, 'worktree', 'add', '-q', '-b', 'sr/p/step-1', dir, base)
  edit(dir)
  const committed = await g.commitResult({ worktreePath: dir, branch: 'sr/p/step-1', baseSha: base, provider: 'claude', message: 'Specrails delegated step: test' })
  return { g, base, dir, committed }
}

describe('step snapshot', () => {
  it('captures the working tree without touching HEAD, the branch or the index', async () => {
    const f = fixture()
    const before = { head: git(f.parent, 'rev-parse', 'HEAD'), branch: git(f.parent, 'rev-parse', '--abbrev-ref', 'HEAD'), status: git(f.parent, 'status', '--porcelain'), index: indexHash(f.parent) }
    const { sha } = await stepGit().snapshot({ worktreePath: f.parent, provider: 'claude' })
    expect(git(f.parent, 'rev-parse', 'HEAD')).toBe(before.head)
    expect(git(f.parent, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(before.branch)
    expect(git(f.parent, 'status', '--porcelain')).toBe(before.status)
    expect(indexHash(f.parent)).toBe(before.index)
    // Parented on HEAD, with the uncommitted and untracked work, without Specrails' own files.
    expect(git(f.parent, 'rev-parse', `${sha}^`)).toBe(before.head)
    expect(git(f.parent, 'show', `${sha}:src/a.ts`)).toBe('one\nTWO\nthree')
    expect(git(f.parent, 'show', `${sha}:src/new.ts`)).toBe('new')
    const files = git(f.parent, 'ls-tree', '-r', '--name-only', sha).split('\n')
    expect(files).not.toContain('.claude/agents/custom-sr-builder.md')
    expect(files.some((file) => file.startsWith('.specrails/pipeline'))).toBe(false)
  })

  it('refuses a repository without commits', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-delegation-empty-'))
    roots.push(root)
    git(root, 'init', '-q')
    await expect(stepGit().snapshot({ worktreePath: root, provider: 'claude' })).rejects.toThrow(/no commit/)
  })
})

describe('step integration', () => {
  it('commits the result on the step branch and applies it cleanly into the working tree only', async () => {
    const f = fixture()
    const { g, base, committed } = await stepResult(f, (dir) => { write(dir, 'src/b.ts', 'b\nb2\n'); write(dir, 'src/c.ts', 'c\n') })
    expect(git(f.repo, 'rev-parse', 'sr/p/step-1')).toBe(committed.sha)
    expect(committed.files.map((file) => file.path).sort()).toEqual(['src/b.ts', 'src/c.ts'])
    expect(committed.diffstat).toEqual({ files: 2, additions: 2, deletions: 0 })
    // The parent keeps working meanwhile, elsewhere.
    write(f.parent, 'src/a.ts', 'one\nTWO\nthree\nfour\n')
    const indexBefore = indexHash(f.parent)
    const out = await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'auto' })
    expect(out).toMatchObject({ outcome: 'clean', method: 'merge-tree' })
    expect(out.files.sort()).toEqual(['src/b.ts', 'src/c.ts'])
    expect(read(f.parent, 'src/b.ts')).toBe('b\nb2\n')
    expect(read(f.parent, 'src/c.ts')).toBe('c\n')
    expect(read(f.parent, 'src/a.ts')).toBe('one\nTWO\nthree\nfour\n')
    expect(indexHash(f.parent)).toBe(indexBefore)
    // Idempotent: applying it again finds it already merged and changes nothing.
    const again = await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'auto' })
    expect(again).toMatchObject({ outcome: 'already_merged', files: [] })
    expect(read(f.parent, 'src/b.ts')).toBe('b\nb2\n')
  })

  it('reports conflicts and applies nothing, unless the strategy says otherwise', async () => {
    const f = fixture()
    const { g, base, committed } = await stepResult(f, (dir) => write(dir, 'src/a.ts', 'one\nSTEP\nthree\n'))
    write(f.parent, 'src/a.ts', 'one\nPARENT\nthree\n')
    const conflicts = await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'auto' })
    expect(conflicts).toMatchObject({ outcome: 'conflicts', conflicts: ['src/a.ts'] })
    expect(read(f.parent, 'src/a.ts')).toBe('one\nPARENT\nthree\n')
    const theirs = await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'theirs' })
    expect(theirs).toMatchObject({ outcome: 'theirs', files: ['src/a.ts'] })
    expect(read(f.parent, 'src/a.ts')).toBe('one\nSTEP\nthree\n')
  })

  it('leaves conflict markers when asked', async () => {
    const f = fixture()
    const { g, base, committed } = await stepResult(f, (dir) => write(dir, 'src/a.ts', 'one\nSTEP\nthree\n'))
    write(f.parent, 'src/a.ts', 'one\nPARENT\nthree\n')
    const markers = await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'markers' })
    expect(markers).toMatchObject({ outcome: 'markers', conflicts: ['src/a.ts'] })
    expect(read(f.parent, 'src/a.ts')).toMatch(/<<<<<<< [\s\S]*PARENT[\s\S]*=======[\s\S]*STEP[\s\S]*>>>>>>>/)
  })

  it('answers no_changes for a step that changed nothing', async () => {
    const f = fixture()
    const { g, base, committed } = await stepResult(f, () => undefined)
    expect(committed.files).toEqual([])
    expect(await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'auto' })).toEqual({ outcome: 'no_changes', files: [] })
  })

  it('falls back to a checked patch on a Git without merge-tree --merge-base', async () => {
    const oldGit: GitExec = (args, cwd, env) => args[0] === 'merge-tree'
      ? Promise.resolve({ code: 129, stdout: '', stderr: 'error: unknown option `merge-base=x\'\nusage: git merge-tree' })
      : execGit(args, cwd, env)
    const f = fixture()
    const { g, base, committed } = await stepResult(f, (dir) => write(dir, 'src/b.ts', 'b\nb2\n'), oldGit)
    const clean = await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'auto' })
    expect(clean).toMatchObject({ outcome: 'clean', method: 'apply', files: ['src/b.ts'] })
    expect(read(f.parent, 'src/b.ts')).toBe('b\nb2\n')
    expect(await g.integrate({ parentWorktree: f.parent, provider: 'claude', baseSha: base, resultSha: committed.sha, strategy: 'auto' })).toMatchObject({ outcome: 'already_merged', method: 'apply' })

    const g2 = await stepResult(fixture(), (dir) => write(dir, 'src/a.ts', 'one\nSTEP\nthree\n'), oldGit)
    const parent2 = path.join(roots.at(-1)!, 'intent')
    write(parent2, 'src/a.ts', 'one\nPARENT\nthree\n')
    const conflict = await g2.g.integrate({ parentWorktree: parent2, provider: 'claude', baseSha: g2.base, resultSha: g2.committed.sha, strategy: 'auto' })
    expect(conflict).toMatchObject({ outcome: 'conflicts', method: 'apply', conflicts: ['src/a.ts'] })
    expect(read(parent2, 'src/a.ts')).toBe('one\nPARENT\nthree\n')
  })
})
