import { describe, it, expect } from 'vitest'
import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  worktreeBranch,
  worktreePath,
  createWorktree,
  removeWorktree,
  listWorktrees,
  listLocalBranches,
  commitWorktree,
  commitWorktreeAndVerify,
  defaultGitRunner,
  ensurePrNeverStageExcludes,
  isGitRepo,
  repoIsolationStatus,
  PR_NEVER_STAGE_PATHS,
  PR_NEVER_STAGE_PATHSPEC_ROOTS,
  type GitRunner,
  type GitResult,
} from './worktree-manager'

function fakeGit(opts: { worktrees?: string[]; branchExists?: boolean; addFails?: boolean; removeFails?: boolean; insideWorktree?: boolean; hasCommits?: boolean; mountedBranch?: string; headFails?: boolean; ancestor?: boolean; dirtyStatus?: string } = {}) {
  const calls: string[][] = []
  const git: GitRunner = {
    async run(args): Promise<GitResult> {
      calls.push(args)
      if (args[0] === 'worktree' && args[1] === 'list') {
        const lines = ['worktree /repo', ...(opts.worktrees ?? []).map((p) => `worktree ${p}`)]
        return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' }
      }
      if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref') {
        return opts.headFails
          ? { code: 128, stdout: '', stderr: 'fatal: not a git repository' }
          : { code: 0, stdout: `${opts.mountedBranch ?? ''}\n`, stderr: '' }
      }
      if (args[0] === 'rev-parse' && args.includes('--is-inside-work-tree')) {
        return opts.insideWorktree === false ? { code: 128, stdout: '', stderr: 'not a git repo' } : { code: 0, stdout: 'true\n', stderr: '' }
      }
      if (args[0] === 'rev-parse' && args.includes('--verify') && args.includes('HEAD')) {
        return opts.hasCommits === false ? { code: 1, stdout: '', stderr: '' } : { code: 0, stdout: 'headsha\n', stderr: '' }
      }
      if (args[0] === 'rev-parse' && args.includes('--verify')) {
        return opts.branchExists ? { code: 0, stdout: 'sha\n', stderr: '' } : { code: 1, stdout: '', stderr: '' }
      }
      if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
        return opts.ancestor === false ? { code: 1, stdout: '', stderr: '' } : { code: 0, stdout: '', stderr: '' }
      }
      if (args[0] === 'update-ref' || args[0] === 'merge') {
        return { code: 0, stdout: '', stderr: '' }
      }
      if (args[0] === 'worktree' && args[1] === 'add') {
        return opts.addFails ? { code: 1, stdout: '', stderr: 'fatal: boom' } : { code: 0, stdout: '', stderr: '' }
      }
      if (args[0] === 'worktree' && args[1] === 'remove') {
        return opts.removeFails ? { code: 1, stdout: '', stderr: 'fatal: dirty worktree' } : { code: 0, stdout: '', stderr: '' }
      }
      if (args[0] === 'status') {
        return { code: 0, stdout: opts.dirtyStatus ?? '', stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    },
  }
  const addCalls = () => calls.filter((c) => c[0] === 'worktree' && c[1] === 'add')
  return { git, calls, addCalls }
}

const base = { repoDir: '/repo', worktreesRoot: '/wt', slug: 'p', ticketId: 3 }

describe('worktree path/branch helpers', () => {
  it('builds the legacy fallback branch + the stable path', () => {
    expect(worktreeBranch('myproject', 7)).toBe('sr/myproject/ticket-7')
    expect(worktreePath('/home/u/.specrails/projects/myproject/worktrees', 7)).toBe('/home/u/.specrails/projects/myproject/worktrees/ticket-7')
  })
})

describe('createWorktree (resume-aware)', () => {
  it('creates a fresh branch off base when neither worktree nor branch exists', async () => {
    const { git, addCalls } = fakeGit()
    const h = await createWorktree(git, base)
    expect(h).toEqual({ branch: 'sr/p/ticket-3', worktreePath: '/wt/ticket-3', worktreeCreated: true, branchCreated: true })
    expect(addCalls()[0]).toEqual(['worktree', 'add', '-b', 'sr/p/ticket-3', '/wt/ticket-3', 'HEAD'])
  })

  it('honours an explicit baseRef on a fresh create', async () => {
    const { git, addCalls } = fakeGit()
    await createWorktree(git, { ...base, baseRef: 'abc123' })
    expect(addCalls()[0]?.[addCalls()[0].length - 1]).toBe('abc123')
  })

  it('REUSES an existing worktree (resume) without re-adding', async () => {
    const { git, addCalls } = fakeGit({ worktrees: ['/wt/ticket-3'], mountedBranch: 'sr/p/ticket-3' })
    const h = await createWorktree(git, base)
    expect(h).toEqual({ branch: 'sr/p/ticket-3', worktreePath: '/wt/ticket-3', worktreeCreated: false, branchCreated: false })
    expect(addCalls()).toHaveLength(0) // reused, not recreated
  })

  it('REPRO (live #37 wedge): a mounted worktree on a DIFFERENT branch — the handle reports the branch that actually carries the commits, never the preferred name', async () => {
    // A prior auto-discarded run left /wt/ticket-3 mounted on the legacy
    // sr/ branch; a new launch asks for the conventional name. Reporting the
    // preferred name here recorded a branch that never existed → `git push`
    // had no ref → the PR delivery wedged at local-only forever.
    const { git, addCalls } = fakeGit({ worktrees: ['/wt/ticket-3'], mountedBranch: 'sr/p/ticket-3' })
    const h = await createWorktree(git, { ...base, branch: 'feat/3-add-guess-the-number-mini-game' })
    expect(h).toEqual({ branch: 'sr/p/ticket-3', worktreePath: '/wt/ticket-3', worktreeCreated: false, branchCreated: false })
    expect(addCalls()).toHaveLength(0)
  })

  it('a detached-HEAD mounted worktree falls back to the caller branch', async () => {
    const { git } = fakeGit({ worktrees: ['/wt/ticket-3'], mountedBranch: 'HEAD' })
    const h = await createWorktree(git, { ...base, branch: 'feat/3-x' })
    expect(h.branch).toBe('feat/3-x')
  })

  it('a failing HEAD probe on the mounted worktree falls back to the caller branch', async () => {
    const { git } = fakeGit({ worktrees: ['/wt/ticket-3'], headFails: true })
    const h = await createWorktree(git, { ...base, branch: 'feat/3-x' })
    expect(h.branch).toBe('feat/3-x')
  })

  it('RESUMES an existing branch (worktree cleaned, commits kept) — re-checkout, no -b/base', async () => {
    const { git, addCalls } = fakeGit({ branchExists: true })
    await createWorktree(git, base)
    expect(addCalls()[0]).toEqual(['worktree', 'add', '/wt/ticket-3', 'sr/p/ticket-3'])
  })

  it('throws on git failure', async () => {
    const { git } = fakeGit({ addFails: true })
    await expect(createWorktree(git, base)).rejects.toThrow(/boom/)
  })

  it('removes the branch and registration a failed add created, and keeps a branch that existed', async () => {
    // lowdisk: each launch on a full disk left another fix/2-…-N branch behind.
    const fresh = fakeGit({ addFails: true })
    await expect(createWorktree(fresh.git, { ...base, branch: 'fix/2-x' })).rejects.toThrow(/boom/)
    expect(fresh.calls).toContainEqual(['worktree', 'prune'])
    expect(fresh.calls).toContainEqual(['branch', '-D', 'fix/2-x'])
    const existing = fakeGit({ addFails: true, branchExists: true })
    await expect(createWorktree(existing.git, { ...base, branch: 'fix/2-x' })).rejects.toThrow(/boom/)
    expect(existing.calls.some((c) => c[0] === 'branch' && c[1] === '-D')).toBe(false)
  })

  it('names a full disk instead of git\'s raw error', async () => {
    const { git } = fakeGit({ addFails: true })
    const full: GitRunner = { run: async (args, cwd) => (args[0] === 'worktree' && args[1] === 'add'
      ? { code: 128, stdout: '', stderr: "fatal: could not write to '/wt/ticket-3/.git': No space left on device" } : git.run(args, cwd)) }
    await expect(createWorktree(full, base)).rejects.toThrow(/The disk that holds the run checkouts is full.*Free disk space there, then launch again/)
  })

  it('uses the preferred conventional branch name when provided', async () => {
    const { git, addCalls } = fakeGit()
    const h = await createWorktree(git, { ...base, branch: 'feat/PROJ-3-add-dark-mode' })
    expect(h).toEqual({ branch: 'feat/PROJ-3-add-dark-mode', worktreePath: '/wt/ticket-3', worktreeCreated: true, branchCreated: true })
    expect(addCalls()[0]).toEqual(['worktree', 'add', '-b', 'feat/PROJ-3-add-dark-mode', '/wt/ticket-3', 'HEAD'])
  })

  it('resumes an existing PREFERRED branch (same resume semantics as legacy)', async () => {
    const { git, addCalls } = fakeGit({ branchExists: true })
    const handle = await createWorktree(git, { ...base, branch: 'feat/3-x' })
    expect(addCalls()[0]).toEqual(['worktree', 'add', '/wt/ticket-3', 'feat/3-x'])
    expect(handle).toMatchObject({ worktreeCreated: true, branchCreated: false })
  })

  it('active-PR continuation fast-forwards an existing local branch from the remote PR head when safe', async () => {
    const { git, calls, addCalls } = fakeGit({ branchExists: true })
    await createWorktree(git, {
      ...base,
      branch: 'feat/3-x',
      baseRef: 'origin/feat/3-x',
      refreshFromBaseRef: true,
    })
    expect(calls).toContainEqual(['merge-base', '--is-ancestor', 'refs/heads/feat/3-x', 'origin/feat/3-x'])
    expect(calls).toContainEqual(['update-ref', 'refs/heads/feat/3-x', 'origin/feat/3-x'])
    expect(addCalls()[0]).toEqual(['worktree', 'add', '/wt/ticket-3', 'feat/3-x'])
  })

  it('active-PR continuation never rewrites a diverged or locally-ahead branch', async () => {
    const { git, calls } = fakeGit({ branchExists: true, ancestor: false })
    await createWorktree(git, {
      ...base,
      branch: 'feat/3-x',
      baseRef: 'origin/feat/3-x',
      refreshFromBaseRef: true,
    })
    expect(calls).toContainEqual(['merge-base', '--is-ancestor', 'refs/heads/feat/3-x', 'origin/feat/3-x'])
    expect(calls.some((c) => c[0] === 'update-ref')).toBe(false)
  })
})

describe('listLocalBranches', () => {
  it('parses for-each-ref output into a set', async () => {
    const git: GitRunner = {
      run: async () => ({ code: 0, stdout: 'main\nfeat/1-a\n\n  feat/2-b \n', stderr: '' }),
    }
    expect(await listLocalBranches(git, '/repo')).toEqual(new Set(['main', 'feat/1-a', 'feat/2-b']))
  })
  it('returns an empty set on git failure', async () => {
    const git: GitRunner = { run: async () => ({ code: 128, stdout: '', stderr: 'boom' }) }
    expect(await listLocalBranches(git, '/repo')).toEqual(new Set())
  })
})

describe('commitWorktree', () => {
  // The add is PLAIN (no exclude pathspecs): `git add` exits 1 when any
  // pathspec item — exclude items included — names a git-ignored path, and the
  // never-stage roots ARE git-ignored via our own info/exclude block. The
  // commit keeps the authoritative `--only` exclusions.
  const plainAddArgs = ['add', '-A', '--', '.']
  const basePathspecs = ['--', '.', ...PR_NEVER_STAGE_PATHSPEC_ROOTS.map((p) => `:(exclude)${p}`)]

  it('stages plainly + commits the worktree excluding private agent artifacts at commit time', async () => {
    const { git, calls } = fakeGit()
    await commitWorktree(git, '/wt/ticket-1', 'wip')
    expect(calls).toContainEqual(plainAddArgs)
    expect(calls).toContainEqual(['commit', '--no-verify', '--only', '-m', 'wip', ...basePathspecs])
  })
  it('never throws even if git fails', async () => {
    const git: GitRunner = { run: async () => { throw new Error('git gone') } }
    await expect(commitWorktree(git, '/wt/1', 'x')).resolves.toBeUndefined()
  })
  it('excludes overlay-owned paths from the commit via literal pathspecs, never from the add', async () => {
    const { git, calls } = fakeGit()
    await commitWorktree(git, '/wt/ticket-1', 'wip', ['.claude/commands/specrails', '.sr-rail-overlay.json'])
    expect(calls).toContainEqual(plainAddArgs)
    expect(calls).toContainEqual([
      'commit', '--no-verify', '--only', '-m', 'wip',
      ...basePathspecs,
      ':(top,exclude,literal).claude/commands/specrails',
      ':(top,exclude,literal).sr-rail-overlay.json',
    ])
  })
  it('excludes each agent-memory root from PR commits without descending into the overlay symlink', async () => {
    const { git, calls } = fakeGit()
    await commitWorktree(git, '/wt/ticket-1', 'wip', [])
    const commitCall = calls.find((c) => c[0] === 'commit')!
    // Symlink-root pathspecs only — a dir-level exclude already covers all
    // contents, and any subpath (`/**`, `/explanations`) would descend INTO the
    // `agent-memory` symlink and abort git with "beyond a symbolic link".
    expect(commitCall).toEqual(expect.arrayContaining([
      ':(exclude).claude/agent-memory',
      ':(exclude).codex/agent-memory',
      ':(exclude).gemini/agent-memory',
      ':(exclude).kimi-code/agent-memory',
    ]))
    for (const spec of commitCall) {
      expect(spec).not.toMatch(/agent-memory\/(\*\*|explanations)/)
    }
    // And the add carries NO exclude pathspecs at all: naming a git-ignored
    // path in any add pathspec aborts with "The following paths are ignored".
    expect(calls.find((c) => c[0] === 'add')).toEqual(plainAddArgs)
  })
  it('reports a dirty deliverable worktree after the commit attempt', async () => {
    const { git } = fakeGit({ dirtyStatus: ' M src/app.ts\n?? src/new.ts\n' })
    const result = await commitWorktreeAndVerify(git, '/wt/ticket-1', 'wip', [])
    expect(result.clean).toBe(false)
    expect(result.dirty).toEqual([' M src/app.ts', '?? src/new.ts'])
  })
  it('treats only excluded overlay/private paths as clean after commit', async () => {
    const git: GitRunner = {
      run: async (args) => {
        if (args[0] === 'status') {
          expect(args).toEqual(expect.arrayContaining([
            ':(top,exclude,literal).claude/commands/specrails',
            ':(top,exclude,literal).sr-rail-overlay.json',
          ]))
        }
        return { code: 0, stdout: '', stderr: '' }
      },
    }
    const result = await commitWorktreeAndVerify(git, '/wt/ticket-1', 'wip', ['.claude/commands/specrails', '.sr-rail-overlay.json'])
    expect(result.clean).toBe(true)
  })
  it('treats glob metacharacters in an overlay filename literally', async () => {
    const { git, calls } = fakeGit()
    await commitWorktree(git, '/wt/ticket-1', 'wip', ['.claude/rules/user[1]*.md'])
    expect(calls.find((call) => call[0] === 'commit')).toContain(
      ':(top,exclude,literal).claude/rules/user[1]*.md',
    )
  })

  it('NUL-safely removes pre-staged private and literal overlay paths before committing allowed files', async () => {
    const before = [
      '.claude/agent-memory/private\nnotes.txt',
      '.codex/agent-memory/key\tmaterial.txt',
      '.overlay[1]*/odd\nname.txt',
      'src/allowed file.ts',
    ]
    const calls: string[][] = []
    let audits = 0
    const git: GitRunner = {
      run: async (args) => {
        calls.push(args)
        if (args[0] === 'diff') {
          audits += 1
          const paths = audits === 1 ? before : ['src/allowed file.ts']
          return { code: 0, stdout: `${paths.join('\0')}\0`, stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      },
    }

    const result = await commitWorktreeAndVerify(git, '/wt/ticket-1', 'safe commit', ['.overlay[1]*'])

    expect(result).toMatchObject({ staged: true, committed: true, clean: true })
    expect(calls.filter((call) => call[0] === 'diff')).toHaveLength(2)
    const reset = calls.find((call) => call[0] === 'reset')
    expect(reset).toEqual(expect.arrayContaining([
      ':(top,literal).claude/agent-memory',
      ':(top,literal).codex/agent-memory',
      ':(top,literal).overlay[1]*',
    ]))
    expect(reset).not.toContain('src/allowed file.ts')
    expect(calls.findIndex((call) => call[0] === 'reset')).toBeLessThan(
      calls.findIndex((call) => call[0] === 'commit'),
    )
  })

  it.each([
    {
      name: 'git failure',
      audit: { code: 128, stdout: '', stderr: 'index unavailable' },
      detail: /index unavailable/,
    },
    {
      name: 'malformed non-NUL output',
      audit: { code: 0, stdout: '.claude/agent-memory/private.txt', stderr: '' },
      detail: /malformed non-NUL-terminated/,
    },
  ])('fails closed without committing when the index audit returns $name', async ({ audit, detail }) => {
    const calls: string[][] = []
    const git: GitRunner = {
      run: async (args) => {
        calls.push(args)
        if (args[0] === 'diff') return audit
        return { code: 0, stdout: '', stderr: '' }
      },
    }

    const result = await commitWorktreeAndVerify(git, '/wt/ticket-1', 'unsafe commit')

    expect(result).toMatchObject({ staged: true, committed: false, clean: false })
    expect(result.error).toMatch(detail)
    expect(calls.some((call) => call[0] === 'commit')).toBe(false)
  })

  it('fails closed when a forbidden path remains staged after the safe reset', async () => {
    const calls: string[][] = []
    const git: GitRunner = {
      run: async (args) => {
        calls.push(args)
        if (args[0] === 'diff') {
          return { code: 0, stdout: '.claude/agent-memory/private.txt\0', stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      },
    }

    const result = await commitWorktreeAndVerify(git, '/wt/ticket-1', 'unsafe commit')

    expect(result).toMatchObject({ staged: true, committed: false, clean: false })
    expect(result.error).toContain('forbidden paths remain staged')
    expect(calls.filter((call) => call[0] === 'diff')).toHaveLength(2)
    expect(calls.some((call) => call[0] === 'commit')).toBe(false)
  })

  it('fails closed when Git cannot unstage a forbidden path', async () => {
    const calls: string[][] = []
    const git: GitRunner = {
      run: async (args) => {
        calls.push(args)
        if (args[0] === 'diff') {
          return { code: 0, stdout: '.codex/agent-memory/private.txt\0', stderr: '' }
        }
        if (args[0] === 'reset') {
          return { code: 128, stdout: '', stderr: 'index is locked' }
        }
        return { code: 0, stdout: '', stderr: '' }
      },
    }

    const result = await commitWorktreeAndVerify(git, '/wt/ticket-1', 'unsafe commit')

    expect(result).toMatchObject({ staged: true, committed: false, clean: false })
    expect(result.error).toContain('index is locked')
    expect(calls.filter((call) => call[0] === 'diff')).toHaveLength(1)
    expect(calls.some((call) => call[0] === 'commit')).toBe(false)
  })

  it('preserves pre-staged forbidden working files while committing only allowed files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-safe-index-'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    const files = {
      allowed: 'src/allowed [1].txt',
      claude: '.claude/agent-memory/private.txt',
      codex: '.codex/agent-memory/private.txt',
      overlay: '.claude/rules/custom [1].md',
    }
    try {
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      fs.writeFileSync(path.join(dir, 'README.md'), 'base\n')
      git(['add', 'README.md'])
      git(['commit', '--quiet', '-m', 'base'])
      const hooksDir = path.join(dir, '.git', 'hooks')
      const hookMarker = path.join(dir, 'pre-commit-ran')
      const preCommit = path.join(hooksDir, 'pre-commit')
      fs.writeFileSync(preCommit, [
        '#!/bin/sh',
        `touch ${JSON.stringify(hookMarker)}`,
        `git add -- ${JSON.stringify(files.claude)}`,
      ].join('\n'))
      fs.chmodSync(preCommit, 0o755)
      for (const [name, relative] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true })
        fs.writeFileSync(path.join(dir, relative), `${name}\n`)
      }
      git(['add', '-A'])

      const result = await commitWorktreeAndVerify(
        defaultGitRunner,
        dir,
        'safe delivery',
        ['.claude/rules'],
      )

      expect(result).toMatchObject({ staged: true, committed: true, clean: true })
      const committed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD'])
        .slice(0, -1).split('\0')
      expect(committed).toEqual([files.allowed])
      expect(git(['diff', '--cached', '--name-only', '-z'])).toBe('')
      expect(fs.readFileSync(path.join(dir, files.claude), 'utf8')).toBe('claude\n')
      expect(fs.readFileSync(path.join(dir, files.codex), 'utf8')).toBe('codex\n')
      expect(fs.readFileSync(path.join(dir, files.overlay), 'utf8')).toBe('overlay\n')
      expect(fs.existsSync(hookMarker)).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('commits deliverables when agent-memory is an overlay SYMLINK (regression: "beyond a symbolic link")', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-symlink-memory-'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    try {
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      fs.writeFileSync(path.join(dir, 'README.md'), 'base\n')
      git(['add', 'README.md'])
      git(['commit', '--quiet', '-m', 'base'])

      // Reproduce the overlay: a shared memory dir OUTSIDE the worktree, linked
      // in at .claude/agent-memory. Previously the `:(exclude).claude/agent-memory/**`
      // pathspec descended into this symlink and aborted the whole `git add`.
      const sharedMemory = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-shared-memory-'))
      fs.writeFileSync(path.join(sharedMemory, 'mem.md'), 'private memory\n')
      fs.mkdirSync(path.join(dir, '.claude'), { recursive: true })
      fs.symlinkSync(sharedMemory, path.join(dir, '.claude', 'agent-memory'))
      // A real deliverable change, as the SDD Quick loop would produce.
      fs.writeFileSync(path.join(dir, 'app.py'), 'code = 1\n')

      try {
        const result = await commitWorktreeAndVerify(defaultGitRunner, dir, 'sdd quick delivery', [])

        expect(result.error).toBeUndefined()
        expect(result).toMatchObject({ staged: true, committed: true, clean: true })
        const committed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD'])
          .slice(0, -1).split('\0')
        expect(committed).toEqual(['app.py'])
        // The symlink and its private target never reach the branch.
        expect(committed.some((p) => p.startsWith('.claude/agent-memory'))).toBe(false)
        expect(fs.readFileSync(path.join(sharedMemory, 'mem.md'), 'utf8')).toBe('private memory\n')
      } finally {
        fs.rmSync(sharedMemory, { recursive: true, force: true })
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('hides the overlay manifest from git status so agents never see it as untracked work', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-overlay-status-'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    try {
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      fs.writeFileSync(path.join(dir, 'README.md'), 'base\n')
      git(['add', 'README.md'])
      git(['commit', '--quiet', '-m', 'base'])
      await ensurePrNeverStageExcludes(defaultGitRunner, dir)
      fs.writeFileSync(path.join(dir, '.sr-rail-overlay.json'), '{"version":2}\n')
      fs.mkdirSync(path.join(dir, 'pkg'))
      fs.writeFileSync(path.join(dir, 'pkg', '.sr-rail-overlay.json'), 'a project file of the same name, deeper\n')
      expect(git(['status', '--porcelain', '--untracked-files=all'])).toBe('?? pkg/.sr-rail-overlay.json\n')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never commits build caches the checks leave untracked, but keeps committing tracked ones', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-generated-'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    try {
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      fs.mkdirSync(path.join(dir, 'pkg', '__pycache__'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'tracked.tsbuildinfo'), 'v1\n')
      git(['add', '-A'])
      git(['commit', '--quiet', '-m', 'base'])
      await ensurePrNeverStageExcludes(defaultGitRunner, dir)
      fs.writeFileSync(path.join(dir, 'tsconfig.tsbuildinfo'), '{}\n')
      fs.writeFileSync(path.join(dir, 'pkg', '__pycache__', 'm.cpython-312.pyc'), 'x')
      fs.mkdirSync(path.join(dir, 'target', 'debug'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'target', 'debug', 'app'), 'bin')
      fs.writeFileSync(path.join(dir, 'tracked.tsbuildinfo'), 'v2\n')
      fs.writeFileSync(path.join(dir, 'App.tsx'), 'export {}\n')
      const result = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [])
      expect(result.error).toBeUndefined()
      const committed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD']).slice(0, -1).split('\0').sort()
      expect(committed).toEqual(['App.tsx', 'tracked.tsbuildinfo'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never commits what an agent keeps under the worktree\'s .specrails directory, but keeps committing a file the repository tracks there', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-scratch-'))
    try {
      const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      // A repository that installed something of its own there and tracks it.
      fs.mkdirSync(path.join(dir, '.specrails'), { recursive: true })
      fs.writeFileSync(path.join(dir, '.specrails', 'project.json'), '{"v":1}\n')
      git(['add', '-A'])
      git(['commit', '--quiet', '-m', 'base'])
      await ensurePrNeverStageExcludes(defaultGitRunner, dir)
      // What a real delivery carried into a pull request: screenshots, a downloaded package, a patch, a package cache, the hand-off note.
      for (const file of ['dark.jpg', 'next-16.4.5.tgz', 'npm-peer.patch', 'intent-handoff.md', 'preview/shot.png', 'npm/_cacache/index-v5/41/entry', 'npm/_logs/debug-0.log']) {
        fs.mkdirSync(path.dirname(path.join(dir, '.specrails', file)), { recursive: true })
        fs.writeFileSync(path.join(dir, '.specrails', file), 'scratch\n')
      }
      fs.writeFileSync(path.join(dir, '.specrails', 'project.json'), '{"v":2}\n')
      fs.writeFileSync(path.join(dir, 'App.tsx'), 'export {}\n')
      const result = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [])
      expect(result).toMatchObject({ committed: true, clean: true })
      const committed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD']).slice(0, -1).split('\0').sort()
      expect(committed).toEqual(['.specrails/project.json', 'App.tsx'])
      // The scratch files stay where the agent left them.
      expect(fs.existsSync(path.join(dir, '.specrails', 'next-16.4.5.tgz'))).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never commits Core run state that lands in the checkout of an unassembled project', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-core-state-'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    try {
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      fs.writeFileSync(path.join(dir, 'README.md'), 'base\n')
      git(['add', 'README.md'])
      git(['commit', '--quiet', '-m', 'base'])
      await ensurePrNeverStageExcludes(defaultGitRunner, dir)
      const run = path.join(dir, '.specrails', 'pipeline', 'run-1', 'agent-workflow')
      fs.mkdirSync(run, { recursive: true })
      fs.writeFileSync(path.join(run, 'artifact.json'), '{}\n')
      fs.mkdirSync(path.join(dir, '.specrails', 'pipeline', 'runtime-packages', 'abc', 'node_modules', 'dep'), { recursive: true })
      fs.writeFileSync(path.join(dir, '.specrails', 'pipeline', 'runtime-packages', 'abc', 'node_modules', 'dep', 'index.js'), '\n')
      fs.writeFileSync(path.join(dir, '.specrails', 'engine-store.sqlite'), 'db')
      fs.writeFileSync(path.join(dir, '.specrails', 'engine-store.sqlite-wal'), 'wal')
      fs.mkdirSync(path.join(dir, '.specrails', 'browser-evidence', 'capture-1'), { recursive: true })
      fs.writeFileSync(path.join(dir, '.specrails', 'browser-evidence', 'capture-1', 'desktop.png'), 'png')
      fs.writeFileSync(path.join(dir, 'app.py'), 'code = 1\n')

      const result = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [])

      expect(result.error).toBeUndefined()
      expect(result).toMatchObject({ staged: true, committed: true })
      const committed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD']).slice(0, -1).split('\0')
      expect(committed).toEqual(['app.py'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('commits deliverables when excluded paths are git-ignored (regression: "The following paths are ignored")', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-ignored-exclude-'))
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    try {
      git(['init', '--quiet'])
      git(['config', 'user.email', 'specrails@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      // The repo's own .gitignore ignores an overlay-created file, exactly like
      // a real project ignoring `.claude/settings.local.json`.
      fs.writeFileSync(path.join(dir, '.gitignore'), '.claude/settings.local.json\n')
      git(['add', '.gitignore'])
      git(['commit', '--quiet', '-m', 'base'])

      // The real flow: createWorktree installs the never-stage info/exclude
      // block, making the agent-memory roots GIT-IGNORED. Naming an ignored
      // path in any `git add` pathspec — exclude items included — previously
      // aborted the add with exit 1 ("The following paths are ignored by one
      // of your .gitignore files") and blocked the whole PR delivery.
      await ensurePrNeverStageExcludes(defaultGitRunner, dir)
      fs.mkdirSync(path.join(dir, '.claude', 'agent-memory'), { recursive: true })
      fs.writeFileSync(path.join(dir, '.claude', 'agent-memory', 'mem.md'), 'private\n')
      fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '{}\n')
      fs.writeFileSync(path.join(dir, '.sr-rail-overlay.json'), '{"version":1}\n')
      fs.writeFileSync(path.join(dir, 'app.py'), 'code = 1\n')

      const result = await commitWorktreeAndVerify(
        defaultGitRunner, dir, 'sdd quick delivery',
        ['.claude/settings.local.json', '.sr-rail-overlay.json'],
      )

      expect(result.error).toBeUndefined()
      expect(result).toMatchObject({ staged: true, committed: true, clean: true })
      const committed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD'])
        .slice(0, -1).split('\0')
      expect(committed).toEqual(['app.py'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('removeWorktree', () => {
  it('removes the worktree and deletes its branch by default', async () => {
    const { git, calls } = fakeGit()
    await removeWorktree(git, { repoDir: '/repo', worktreePath: '/wt/ticket-1', branch: 'sr/p/ticket-1' })
    expect(calls).toContainEqual(['worktree', 'remove', '--force', '/wt/ticket-1'])
    expect(calls).toContainEqual(['branch', '-D', 'sr/p/ticket-1'])
  })
  it('keeps the branch when deleteBranch is false', async () => {
    const { git, calls } = fakeGit()
    await removeWorktree(git, { repoDir: '/repo', worktreePath: '/wt/ticket-1', branch: 'sr/p/ticket-1', deleteBranch: false })
    expect(calls).toContainEqual(['worktree', 'remove', '--force', '/wt/ticket-1'])
    expect(calls.some((c) => c[0] === 'branch')).toBe(false)
  })
  it('throws when git cannot remove the worktree', async () => {
    const { git, calls } = fakeGit({ removeFails: true })
    await expect(removeWorktree(git, { repoDir: '/repo', worktreePath: '/wt/ticket-1', branch: 'sr/p/ticket-1' })).rejects.toThrow(/dirty worktree/)
    expect(calls.some((c) => c[0] === 'branch')).toBe(false)
  })
})

describe('ensurePrNeverStageExcludes', () => {
  it('installs local git excludes for agent-memory and explanations idempotently', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-pr-exclude-'))
    const excludePath = path.join(dir, '.git', 'info', 'exclude')
    const git: GitRunner = {
      run: async (args) => {
        expect(args).toEqual(['rev-parse', '--git-path', 'info/exclude'])
        return { code: 0, stdout: `${excludePath}\n`, stderr: '' }
      },
    }

    await ensurePrNeverStageExcludes(git, dir)
    await ensurePrNeverStageExcludes(git, dir)

    const text = fs.readFileSync(excludePath, 'utf8')
    expect(text.match(/specrails: never stage private agent artifacts/g)).toHaveLength(2)
    expect(text.match(/\.claude\/agent-memory\/\*\*/g)).toHaveLength(1)
    expect(text).toContain('.claude/agent-memory/explanations/**')
    expect(text).toContain('.codex/agent-memory/**')
    expect(text).toContain('.gemini/agent-memory/**')
    expect(text).toContain('.kimi-code/agent-memory/**')
  })
})

describe('isGitRepo', () => {
  it('true inside a git work tree', async () => {
    const { git } = fakeGit({ insideWorktree: true })
    expect(await isGitRepo(git, '/repo')).toBe(true)
  })
  it('false when not a git repo', async () => {
    const { git } = fakeGit({ insideWorktree: false })
    expect(await isGitRepo(git, '/tmp/plain')).toBe(false)
  })
})

describe('repoIsolationStatus', () => {
  it('ok for a git repo with commits', async () => {
    const { git } = fakeGit({ insideWorktree: true, hasCommits: true })
    expect(await repoIsolationStatus(git, '/repo')).toBe('ok')
  })
  it('no-git when not a git repo', async () => {
    const { git } = fakeGit({ insideWorktree: false })
    expect(await repoIsolationStatus(git, '/tmp/plain')).toBe('no-git')
  })
  it('no-commits when HEAD is unborn (git init, no commit)', async () => {
    const { git } = fakeGit({ insideWorktree: true, hasCommits: false })
    expect(await repoIsolationStatus(git, '/repo')).toBe('no-commits')
  })
})

describe('removeWorktree', () => {
  it('removes the worktree and deletes the branch by default', async () => {
    const { git, calls } = fakeGit()
    await removeWorktree(git, { repoDir: '/repo', worktreePath: '/wt/ticket-1', branch: 'sr/p/ticket-1' })
    expect(calls).toContainEqual(['worktree', 'remove', '--force', '/wt/ticket-1'])
    expect(calls).toContainEqual(['branch', '-D', 'sr/p/ticket-1'])
  })
  it('keeps the branch when deleteBranch=false (resume/needs-review)', async () => {
    const { git, calls } = fakeGit()
    await removeWorktree(git, { repoDir: '/repo', worktreePath: '/wt/ticket-1', branch: 'sr/p/ticket-1', deleteBranch: false })
    expect(calls.some((c) => c[0] === 'branch')).toBe(false)
  })
})

describe('listWorktrees', () => {
  it('parses porcelain output and excludes the main repo', async () => {
    const { git } = fakeGit({ worktrees: ['/wt/ticket-1', '/wt/ticket-2'] })
    expect(await listWorktrees(git, '/repo')).toEqual(['/wt/ticket-1', '/wt/ticket-2'])
  })
})

describe('fresh launch and delivery artifact isolation with real Git', () => {
  const repository = async (verify: (dir: string, git: (args: string[], cwd?: string) => string) => Promise<void>) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-delivery-isolation-')))
    const git = (args: string[], cwd = dir) => execFileSync('git', args, { cwd, encoding: 'utf8' })
    try {
      git(['init', '-q', '-b', 'main'])
      git(['config', 'user.email', 'test@example.test'])
      git(['config', 'user.name', 'Specrails Test'])
      fs.writeFileSync(path.join(dir, 'app.ts'), 'base\n')
      git(['add', '.']); git(['commit', '-q', '-m', 'base'])
      await verify(dir, git)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }

  it('isolates a new run while preserving dirty prior work and exact continuation/resume', async () => {
    await repository(async (dir, git) => {
      const input = { repoDir: dir, slug: 'p', ticketId: 180, baseRef: 'main', branch: 'fix/180', worktreesRoot: path.join(dir, 'mounts', 'first') }
      const first = await createWorktree(defaultGitRunner, { ...input, fresh: true })
      fs.writeFileSync(path.join(first.worktreePath, 'app.ts'), 'unfinished\n')
      const stray = path.join(first.worktreePath, 'openspec/changes/stray')
      fs.mkdirSync(stray, { recursive: true }); fs.writeFileSync(path.join(stray, 'tasks.md'), '- [ ] old work\n')
      const second = await createWorktree(defaultGitRunner, { ...input, worktreesRoot: path.join(dir, 'mounts', 'second'), branch: 'fix/180-2', fresh: true })
      expect(second.worktreePath).not.toBe(first.worktreePath)
      expect(git(['status', '--porcelain'], second.worktreePath)).toBe('')
      expect(fs.readFileSync(path.join(second.worktreePath, 'app.ts'), 'utf8')).toBe('base\n')
      expect(fs.existsSync(path.join(second.worktreePath, 'openspec'))).toBe(false)
      const resumed = await createWorktree(defaultGitRunner, input)
      expect(resumed).toMatchObject({ worktreePath: first.worktreePath, worktreeCreated: false })
      const continued = await createWorktree(defaultGitRunner, { ...input, worktreesRoot: path.join(dir, 'mounts', 'third'), reuseBranchWorktree: true })
      expect(continued.worktreePath).toBe(first.worktreePath)
      expect(fs.readFileSync(path.join(stray, 'tasks.md'), 'utf8')).toContain('old work')
      expect(fs.readFileSync(path.join(first.worktreePath, 'app.ts'), 'utf8')).toBe('unfinished\n')
      await expect(createWorktree(defaultGitRunner, { ...input, fresh: true })).rejects.toThrow('cannot reuse existing worktree')
      await expect(createWorktree(defaultGitRunner, { ...input, worktreesRoot: path.join(dir, 'mounts', 'fourth'), fresh: true })).rejects.toThrow('cannot reuse existing branch')
    })
  })

  it('blocks a foreign active change without staging, then admits base changes and an archive', async () => {
    await repository(async (dir, git) => {
      const old = path.join(dir, 'openspec/changes/base-change')
      fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'tasks.md'), '- [ ] base\n')
      git(['add', '.']); git(['commit', '-q', '-m', 'existing planning'])
      const baseline = git(['rev-parse', 'HEAD']).trim()
      const stray = path.join(dir, 'openspec/changes/foreign-change')
      fs.mkdirSync(stray); fs.writeFileSync(path.join(stray, 'tasks.md'), '- [ ] unrelated\n')
      fs.writeFileSync(path.join(dir, 'app.ts'), 'updated\n')
      const blocked = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [], baseline)
      expect(blocked).toMatchObject({ staged: false, committed: false, clean: false })
      expect(blocked.error).toContain('openspec/changes/foreign-change')
      expect(git(['diff', '--cached', '--name-only'])).toBe('')
      expect(git(['rev-parse', 'HEAD']).trim()).toBe(baseline)
      const archive = path.join(dir, 'openspec/changes/archive/2026-10-02-foreign-change')
      fs.mkdirSync(path.dirname(archive)); fs.renameSync(stray, archive)
      fs.writeFileSync(path.join(old, 'tasks.md'), '- [x] base\n')
      expect(await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [], baseline)).toMatchObject({ committed: true, clean: true })
    })
  })

  it('checks a missing OpenSpec subtree, invalid baselines and agent-committed active residue', async () => {
    await repository(async (dir, git) => {
      const baseline = git(['rev-parse', 'HEAD']).trim()
      const stray = path.join(dir, 'openspec/changes/own-unarchived')
      fs.mkdirSync(stray, { recursive: true }); fs.writeFileSync(path.join(stray, 'tasks.md'), '- [x] done\n')
      git(['add', '.']); git(['commit', '-q', '-m', 'agent commit'])
      expect((await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [], baseline)).error).toContain('own-unarchived')
      expect((await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [], 'invalid-ref')).error).toContain('Committed delivery audit')
      expect(fs.existsSync(stray)).toBe(true)
    })
  })

  it('audits committed symlinks among the changed paths only (large trees never overflow the git buffer)', async () => {
    await repository(async (dir, git) => {
      const baseline = git(['rev-parse', 'HEAD']).trim()
      fs.writeFileSync(path.join(dir, 'app.ts'), 'changed\n')
      fs.symlinkSync('/etc/hosts', path.join(dir, 'external-link'))
      git(['add', '.']); git(['commit', '-q', '-m', 'agent commit'])
      const calls: string[][] = []
      const spy = { run: (args: string[], cwd: string) => { calls.push(args); return defaultGitRunner.run(args, cwd) } }
      const result = await commitWorktreeAndVerify(spy, dir, 'delivery', [], baseline)
      expect(result.error).toContain('External absolute symlink already committed on the delivery branch: "external-link"')
      const lsTree = calls.filter((args) => args[0] === 'ls-tree' && args.includes('HEAD'))
      expect(lsTree.length).toBeGreaterThan(0)
      for (const args of lsTree) expect(args).not.toContain('-r')
    })
  })

  it('leaves unknown external links out of the commit and commits the code, with or without the overlay\'s exclusions', async () => {
    await repository(async (dir, git) => {
      fs.mkdirSync(path.join(dir, '.codex/skills'), { recursive: true })
      const link = '.codex/skills/implement'
      fs.symlinkSync('/outside/workspace/.codex/skills/implement', path.join(dir, link))
      fs.writeFileSync(path.join(dir, 'app.ts'), 'updated\n')
      const initial = git(['rev-parse', 'HEAD']).trim()
      // A link to a place outside the checkout names this machine, never the repository: the delivery leaves
      // it out, says so, and commits the code. (It used to stop the whole delivery, and the person had to
      // repair the worktree by hand: a mission's own agents and skills are linked in exactly like this.)
      const first = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery')
      expect(first).toMatchObject({ committed: true, clean: true, skippedLinks: [link] })
      expect(first.error).toBeUndefined()
      expect(git(['rev-parse', 'HEAD']).trim()).not.toBe(initial)
      expect(git(['show', '--format=', '--name-only', 'HEAD']).trim()).toBe('app.ts')
      // The link itself is untouched in the working files, and not staged for a later commit either.
      expect(fs.readlinkSync(path.join(dir, link))).toContain('/outside/')
      expect(git(['diff', '--cached', '--name-only']).trim()).toBe('')
      // With the overlay's own exclusion it is not even reported: it was never the delivery's to judge.
      fs.writeFileSync(path.join(dir, 'app.ts'), 'updated again\n')
      const owned = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [link])
      expect(owned).toMatchObject({ committed: true, clean: true })
      expect(owned.skippedLinks).toBeUndefined()
      expect(git(['show', '--format=', '--name-only', 'HEAD']).trim()).toBe('app.ts')
      const clean = git(['rev-parse', 'HEAD']).trim()
      git(['add', '--', link]); git(['commit', '-q', '-m', 'agent commits its overlay'])
      const result = await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery', [link], clean)
      expect(result).toMatchObject({ staged: false, committed: false, clean: false })
      expect(result.error).toContain('already committed on the delivery branch')
    })
  })

  it('never stages framework-surface overlay SYMLINKS, even when the caller lost the overlay exclusions', async () => {
    await repository(async (dir, git) => {
      await ensurePrNeverStageExcludes(defaultGitRunner, dir)
      const links = ['.claude/skills/sr-implement', '.claude/commands/specrails', '.codex/skills/sr-review', '.agents/skills/sr-implement', '.kimi-code/skills/sr-implement', '.gemini/commands/specrails']
      for (const link of links) {
        fs.mkdirSync(path.dirname(path.join(dir, link)), { recursive: true })
        fs.symlinkSync(`/outside/framework/${link}`, path.join(dir, link))
      }
      fs.writeFileSync(path.join(dir, 'app.ts'), 'updated\n')
      expect(await commitWorktreeAndVerify(defaultGitRunner, dir, 'delivery')).toMatchObject({ committed: true, clean: true })
      expect(git(['show', '--format=', '--name-only', 'HEAD']).trim()).toBe('app.ts')
      for (const link of links) expect(fs.lstatSync(path.join(dir, link)).isSymbolicLink()).toBe(true)
    })
  })
})
