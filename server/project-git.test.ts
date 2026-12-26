import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import express, { Router, type Request } from 'express'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getProjectGitInfo, checkoutProjectBranch, parseWorktreePorcelain, compactCheckoutError, readWithoutCommits } from './project-git'
import { registerGitRoutes } from './project-router-git'
import type { ProjectRoutesDeps } from './project-router-helpers'
import { listenOnLoopback } from './__fixtures__/loopback-test-server'

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@test.local',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@test.local',
}

function run(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'pipe' })
}

let repo: string
let plainDir: string

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-git-'))
  plainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-plain-'))
  run(repo, 'init', '--initial-branch=main')
  fs.writeFileSync(path.join(repo, 'file.txt'), 'a\n')
  run(repo, 'add', '.')
  run(repo, 'commit', '-m', 'first commit')
  run(repo, 'checkout', '-b', 'feature')
  fs.writeFileSync(path.join(repo, 'file.txt'), 'b\n')
  run(repo, 'commit', '-am', 'feature commit')
  run(repo, 'checkout', 'main')
})

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true })
  fs.rmSync(plainDir, { recursive: true, force: true })
})

describe('project-git', () => {
  it('reports git:false outside a work tree', async () => {
    const info = await getProjectGitInfo(plainDir)
    expect(info.git).toBe(false)
    expect(info.branches).toEqual([])
  })

  it('reads branch, local branches and last commit', async () => {
    const info = await getProjectGitInfo(repo)
    expect(info.git).toBe(true)
    expect(info.branch).toBe('main')
    expect(info.detached).toBe(false)
    expect(info.dirty).toBe(false)
    expect(info.branches.sort()).toEqual(['feature', 'main'])
    expect(info.lastCommit?.subject).toBe('first commit')
    expect(info.lastCommit?.hash).toMatch(/^[0-9a-f]{7,}$/)
  })

  it('flags a dirty working tree', async () => {
    fs.writeFileSync(path.join(repo, 'file.txt'), 'dirty\n')
    expect((await getProjectGitInfo(repo)).dirty).toBe(true)
    run(repo, 'checkout', '--', 'file.txt')
    expect((await getProjectGitInfo(repo)).dirty).toBe(false)
  })

  it('checks out an existing local branch', async () => {
    const r = await checkoutProjectBranch(repo, 'feature')
    expect(r).toEqual({ ok: true })
    const info = await getProjectGitInfo(repo)
    expect(info.branch).toBe('feature')
    expect(info.lastCommit?.subject).toBe('feature commit')
    run(repo, 'checkout', 'main')
  })

  it('rejects a branch not in the local list (no flag smuggling)', async () => {
    for (const bad of ['nope', '--force', '-b evil', 'origin/main']) {
      const r = await checkoutProjectBranch(repo, bad)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toContain('Unknown local branch')
    }
    expect((await getProjectGitInfo(repo)).branch).toBe('main')
  })

  it('REFUSES a checkout that would overwrite uncommitted changes — repo untouched', async () => {
    fs.writeFileSync(path.join(repo, 'file.txt'), 'precious uncommitted work\n')
    const r = await checkoutProjectBranch(repo, 'feature')
    expect(r.ok).toBe(false)
    // Still on main, the uncommitted content survived.
    const info = await getProjectGitInfo(repo)
    expect(info.branch).toBe('main')
    expect(fs.readFileSync(path.join(repo, 'file.txt'), 'utf-8')).toContain('precious')
    run(repo, 'checkout', '--', 'file.txt')
  })

  it('works with the Git settings of the whole computer, where Windows keeps how lines end and the filters of large files', async () => {
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-git-own-'))
    const copy = path.join(own, 'copy'), notes = path.join(copy, 'notes.txt'), photo = path.join(copy, 'sea.photo')
    const write = (lines: string, picture: string): void => { fs.writeFileSync(notes, lines); fs.writeFileSync(photo, picture) }
    fs.mkdirSync(copy)
    fs.writeFileSync(path.join(own, 'computer'), '[core]\n\tautocrlf = true\n[filter "large"]\n\tclean = sed s/photo/pointer/\n\tsmudge = sed s/pointer/photo/\n\trequired = true\n')
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '0'); vi.stubEnv('GIT_CONFIG_SYSTEM', path.join(own, 'computer')); vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(own, 'person'))
    const git = (...args: string[]): string => execFileSync('git', args, { cwd: copy, encoding: 'utf8', stdio: 'pipe', env: { ...GIT_ENV, ...process.env } })
    try {
      git('init', '--initial-branch=main')
      fs.writeFileSync(path.join(copy, '.gitattributes'), '*.photo filter=large -text\n')
      write('one\r\n', 'photo of the sea\n')
      git('add', '.'); git('commit', '-m', 'first')
      git('checkout', '-b', 'feature')
      write('one\r\ntwo\r\n', 'photo of the beach\n')
      git('commit', '-am', 'second')
      git('checkout', 'main')
      // Saved again as it was: Git has to read it to know that it is the same.
      for (const file of [notes, photo]) fs.utimesSync(file, new Date(), new Date(Date.now() - 60_000))
      expect((await getProjectGitInfo(copy)).dirty).toBe(false)
      expect(await checkoutProjectBranch(copy, 'feature')).toEqual({ ok: true })
      expect([notes, photo].map((file) => fs.readFileSync(file, 'utf8'))).toEqual(['one\r\ntwo\r\n', 'photo of the beach\n'])
      expect(git('status', '--porcelain')).toBe('')
    } finally { vi.unstubAllEnvs(); fs.rmSync(own, { recursive: true, force: true }) }
  })

  it('reports an unborn fresh repo as git:true with no commits', async () => {
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-fresh-'))
    try {
      run(fresh, 'init', '--initial-branch=main')
      const info = await getProjectGitInfo(fresh)
      expect(info.git).toBe(true)
      expect(info.branch).toBe('main')
      expect(info.lastCommit).toBeNull()
    } finally {
      fs.rmSync(fresh, { recursive: true, force: true })
    }
  })

  it('compacts the many-files checkout refusal into a toast-sized message', () => {
    const raw = [
      'error: Your local changes to the following files would be overwritten by checkout:',
      ...Array.from({ length: 44 }, (_, i) => `\tclient/src/file-${i}.tsx`),
      'Please commit your changes or stash them before you switch branches.',
      'Aborting',
    ].join('\n')
    const compact = compactCheckoutError(raw)
    expect(compact).toContain('44 files')
    expect(compact).toContain('file-0.tsx')
    expect(compact).toContain('+41 more')
    expect(compact.length).toBeLessThan(300)
    // Unrelated errors pass through (capped).
    expect(compactCheckoutError('fatal: reference is not a tree')).toBe('fatal: reference is not a tree')
  })

  it('parses `git worktree list --porcelain` blocks', () => {
    const out = [
      'worktree /repo',
      'HEAD aaaa111',
      'branch refs/heads/main',
      '',
      'worktree /repo/.claude/worktrees/ticket-7',
      'HEAD bbbb222',
      'branch refs/heads/sr/ticket-7',
      '',
      'worktree /repo/.claude/worktrees/probe',
      'HEAD cccc333',
      'detached',
    ].join('\n')
    expect(parseWorktreePorcelain(out)).toEqual([
      { path: '/repo', branch: 'main', head: 'aaaa111', isMain: true },
      { path: '/repo/.claude/worktrees/ticket-7', branch: 'sr/ticket-7', head: 'bbbb222', isMain: false },
      { path: '/repo/.claude/worktrees/probe', branch: null, head: 'cccc333', isMain: false },
    ])
  })

  it('surfaces linked worktrees in the info payload', async () => {
    const wtPath = path.join(os.tmpdir(), `sr-wt-${process.pid}`)
    run(repo, 'worktree', 'add', wtPath, 'feature')
    try {
      const info = await getProjectGitInfo(repo)
      expect(info.worktrees.length).toBe(2)
      expect(info.worktrees[0].isMain).toBe(true)
      const linked = info.worktrees[1]
      expect(linked.branch).toBe('feature')
      expect(fs.realpathSync.native(linked.path)).toBe(fs.realpathSync.native(wtPath))
    } finally {
      run(repo, 'worktree', 'remove', '--force', wtPath)
    }
  })

  it('reports a detached HEAD', async () => {
    const hash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, env: GIT_ENV }).toString().trim()
    run(repo, 'checkout', hash)
    const info = await getProjectGitInfo(repo)
    expect(info.detached).toBe(true)
    expect(info.branch).toBeNull()
    run(repo, 'checkout', 'main')
  })
})

describe('git routes', () => {
  function makeApp(repoDir: string, exec?: ProjectRoutesDeps['exec']) {
    const app = express()
    app.use(express.json())
    const router = Router()
    registerGitRoutes({
      router,
      ctx: () => ({ project: { id: 'p1', path: repoDir } }),
      exec,
      registry: {},
      ticketPath: () => '',
    } as unknown as ProjectRoutesDeps)
    // Same mount shape as index.ts: the ROUTER paths carry the :projectId
    // prefix (this exact mismatch once shipped /api/projects/git by accident).
    app.use('/api/projects', router)
    return app
  }

  async function req(app: express.Express, method: string, p: string, body?: unknown) {
    const fixture = await listenOnLoopback(app)
    try {
      const res = await fetch(`${fixture.baseUrl}${p}`, {
        method,
        headers: body !== undefined ? { 'content-type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      return { status: res.status, body: await res.json() }
    } finally {
      await fixture.close()
    }
  }

  it('GET /git returns the info payload', async () => {
    const r = await req(makeApp(repo), 'GET', '/api/projects/p1/git')
    expect(r.status).toBe(200)
    expect(r.body.git).toBe(true)
    expect(r.body.branch).toBe('main')
  })

  it('POST /git/checkout: 400 without branch, 409 unknown branch, 200 switching', async () => {
    const app = makeApp(repo)
    expect((await req(app, 'POST', '/api/projects/p1/git/checkout', {})).status).toBe(400)
    const unknown = await req(app, 'POST', '/api/projects/p1/git/checkout', { branch: 'ghost' })
    expect(unknown.status).toBe(409)
    expect(unknown.body.error).toContain('Unknown local branch')
    const ok = await req(app, 'POST', '/api/projects/p1/git/checkout', { branch: 'feature' })
    expect(ok.status).toBe(200)
    expect(ok.body.branch).toBe('feature')
    await req(app, 'POST', '/api/projects/p1/git/checkout', { branch: 'main' })
  })

  it('GET /git/pull-requests/:number resolves a bare PR number through gh', async () => {
    const exec = {
      run: vi.fn(async () => ({
        code: 0,
        stdout: JSON.stringify({ url: 'https://github.com/o/r/pull/515' }),
        stderr: '',
      })),
    }
    const r = await req(makeApp(repo, exec), 'GET', '/api/projects/p1/git/pull-requests/515')
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ prNumber: 515, url: 'https://github.com/o/r/pull/515', repositoryId: 'primary-p1' })
    expect(exec.run).toHaveBeenCalledWith('gh', ['pr', 'view', '515', '--json', 'url'], repo)
  })

  it('GET /git/pull-requests/:number returns 404 when gh cannot resolve it', async () => {
    const exec = { run: vi.fn(async () => ({ code: 1, stdout: '', stderr: 'not found' })) }
    const r = await req(makeApp(repo, exec), 'GET', '/api/projects/p1/git/pull-requests/999')
    expect(r.status).toBe(404)
    expect(r.body.error).toBe('pull_request_not_found')
  })

  describe('POST /git/initial-commit', () => {
    const IDENTITY_KEYS = ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL', 'GIT_CONFIG_GLOBAL', 'HOME', 'XDG_CONFIG_HOME'] as const
    let saved: Record<string, string | undefined>
    let scratch: string
    beforeEach(() => {
      saved = Object.fromEntries(IDENTITY_KEYS.map((key) => [key, process.env[key]]))
      scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-initial-'))
      // No global identity: an empty global config and a throwaway HOME.
      const globalConfig = path.join(scratch, 'gitconfig')
      fs.writeFileSync(globalConfig, '')
      for (const key of IDENTITY_KEYS) delete process.env[key]
      process.env.GIT_CONFIG_GLOBAL = globalConfig
      process.env.HOME = scratch
      process.env.XDG_CONFIG_HOME = path.join(scratch, 'xdg')
    })
    afterEach(() => {
      for (const key of IDENTITY_KEYS) {
        if (saved[key] === undefined) delete process.env[key]
        else process.env[key] = saved[key]
      }
      fs.rmSync(scratch, { recursive: true, force: true })
    })
    function unbornRepo(): string {
      const dir = path.join(scratch, 'repo')
      fs.mkdirSync(dir)
      execFileSync('git', ['init', '-q', '-b', 'main', dir])
      // Untracked AND staged files must stay out of the commit.
      fs.writeFileSync(path.join(dir, 'untracked.txt'), 'u\n')
      fs.writeFileSync(path.join(dir, 'staged.txt'), 's\n')
      execFileSync('git', ['add', 'staged.txt'], { cwd: dir })
      return dir
    }

    it('creates an empty "Initial commit" with zero files on an unborn HEAD, using the configured identity', async () => {
      const dir = unbornRepo()
      execFileSync('git', ['config', 'user.name', 'Ada'], { cwd: dir })
      execFileSync('git', ['config', 'user.email', 'ada@example.com'], { cwd: dir })
      const r = await req(makeApp(dir), 'POST', '/api/projects/p1/git/initial-commit', {})
      expect(r.status).toBe(201)
      expect(r.body.sha).toMatch(/^[0-9a-f]{40,64}$/)
      expect(execFileSync('git', ['log', '--format=%s|%an <%ae>'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('Initial commit|Ada <ada@example.com>')
      expect(execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], { cwd: dir, encoding: 'utf8' })).toBe('')
      // The user's index and working tree are untouched.
      expect(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('staged.txt')
      expect(fs.existsSync(path.join(dir, 'untracked.txt'))).toBe(true)

      const again = await req(makeApp(dir), 'POST', '/api/projects/p1/git/initial-commit', {})
      expect(again.status).toBe(409)
      expect(again.body.error).toBe('repository_has_commits')
      expect(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('1')
    })

    it('is made in the repository that is named, in a project with several', async () => {
      const dir = unbornRepo()
      execFileSync('git', ['config', 'user.name', 'Ada'], { cwd: dir })
      execFileSync('git', ['config', 'user.email', 'ada@example.com'], { cwd: dir })
      const r = await req(makeApp(dir), 'POST', '/api/projects/p1/repositories/primary-p1/git/initial-commit', {})
      expect([r.status, r.body.repositoryId]).toEqual([201, 'primary-p1'])
      expect((await req(makeApp(dir), 'POST', '/api/projects/p1/repositories/other/git/initial-commit', {})).status).toBe(404)
    })

    it('is known to be missing, with whether there is something in the folder that it would leave out', async () => {
      const dir = unbornRepo(), empty = path.join(scratch, 'empty')
      execFileSync('git', ['init', '-q', '-b', 'main', empty])
      expect([await readWithoutCommits(dir), await readWithoutCommits(empty)]).toEqual([{ hasFiles: true }, { hasFiles: false }])
      execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '-q', '--allow-empty', '-m', 'First'], { cwd: empty })
      expect(await readWithoutCommits(empty)).toBeNull()
      // Also once its branches are packed, on a commit and no branch, and in a checkout of it; and a folder outside Git is none.
      execFileSync('git', ['pack-refs', '--all'], { cwd: empty })
      expect(await readWithoutCommits(empty)).toBeNull()
      execFileSync('git', ['checkout', '-q', '--detach'], { cwd: empty })
      const beside = path.join(scratch, 'beside')
      execFileSync('git', ['worktree', 'add', '-q', '-b', 'side', beside], { cwd: empty })
      expect([await readWithoutCommits(empty), await readWithoutCommits(beside), await readWithoutCommits(scratch)]).toEqual([null, null, null])
      // A branch that was started apart from the others has none yet, and the repository does.
      execFileSync('git', ['checkout', '-q', '--orphan', 'apart'], { cwd: empty })
      expect(await readWithoutCommits(empty)).toBeNull()
    })

    it('refuses with 409 when the repository already has commits', async () => {
      const r = await req(makeApp(repo), 'POST', '/api/projects/p1/git/initial-commit', {})
      expect(r.status).toBe(409)
      expect(r.body.error).toBe('repository_has_commits')
    })

    it('refuses with git_identity_missing (and creates nothing) when Git has no author identity', async () => {
      const dir = unbornRepo()
      const r = await req(makeApp(dir), 'POST', '/api/projects/p1/git/initial-commit', {})
      expect(r.status).toBe(409)
      expect(r.body).toMatchObject({ error: 'git_identity_missing', detail: 'Git has no author identity. Set user.name and user.email first.' })
      expect(() => execFileSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: dir, stdio: 'pipe' })).toThrow()
    })
  })
})
