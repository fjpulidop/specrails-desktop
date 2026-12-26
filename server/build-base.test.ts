import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { basesOf, buildBaseNote, buildBaseOf, filesThatDiffer, projectBases, whoLooks, type FolderGap } from './build-base'
import { callerMark } from './caller'
import { initDb, type DbInstance } from './db'
import { __resetFetchOriginCache } from './integration-branch'
import type { ProjectRepository } from './project-repositories'
import { defaultGitRunner, type GitRunner } from './worktree-manager'

let made: string, root: string
const at = (...parts: string[]): string => path.join(root, ...parts)
const git = (name: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: at(name), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const write = (file: string, text: string): void => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text) }
const commit = (name: string, files: Record<string, string | null>, message = 'Change'): string => {
  for (const [file, text] of Object.entries(files)) { if (text === null) fs.rmSync(at(name, file)); else write(path.join(name, file), text) }
  git(name, 'add', '-A'); git(name, 'commit', '-qm', message)
  return git(name, 'rev-parse', 'HEAD')
}
const repository = (name: string, over: Partial<ProjectRepository> = {}): ProjectRepository => ({ id: `id-${name}`, projectId: 'p', name, path: at(name), isPrimary: true, kind: 'git', integrationBranch: null, addedAt: '', ...over })
/** What runs, to tell what is asked of the server. */
const counted = (): GitRunner & { asked: string[] } => { const asked: string[] = []; return { asked, run: (args, cwd) => { asked.push(args.join(' ')); return defaultGitRunner.run(args, cwd) } } }

/**
 * `shop`, the folder the person has open, and `server` with two commits more, of somebody else: it knows of them once it
 * asks. Made once, and copied for each test.
 */
let start: string, newest: string
beforeAll(() => {
  root = made = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'build-base-made-')))
  fs.mkdirSync(at('other')); git('other', 'init', '-q', '-b', 'main')
  start = commit('other', { 'web/list.js': 'one\n', 'web/old.js': 'old\n', 'api/orders.js': 'orders\n' }, 'Start')
  git('.', 'clone', '-q', '--bare', 'other', 'server'); git('.', 'clone', '-q', 'server', 'shop')
  git('shop', 'remote', 'set-url', 'origin', '../server')
  commit('other', { 'web/list.js': 'two\n', 'web/old.js': null }); newest = commit('other', { 'web/añadido nuevo.js': 'new\n' })
  git('other', 'push', '-q', '../server', 'main')
})
afterAll(() => { fs.rmSync(made, { recursive: true, force: true }) })
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'build-base-')))
  __resetFetchOriginCache()
  fs.cpSync(made, root, { recursive: true })
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('what a build starts from', () => {
  it('is said with how far the folder is from it, in both directions', async () => {
    expect(await buildBaseOf(at('shop'), null)).toEqual({ ref: 'origin/main', sha: start, head: start, behind: 0, ahead: 0 })
    git('shop', 'fetch', '-q')
    expect(await buildBaseOf(at('shop'), null)).toEqual({ ref: 'origin/main', sha: newest, head: start, behind: 2, ahead: 0 })
    git('shop', 'checkout', '-qb', 'idea'); const mine = commit('shop', { 'api/mine.js': 'mine\n' })
    expect(await buildBaseOf(at('shop'), null)).toEqual({ ref: 'origin/main', sha: newest, head: mine, behind: 2, ahead: 1 })
    // What they have finished here and not sent yet is what a build starts from: the folder has it.
    git('shop', 'checkout', '-q', 'main'); git('shop', 'merge', '-q', '--ff-only', 'idea')
    expect(await buildBaseOf(at('shop'), null)).toEqual({ ref: 'main', sha: mine, head: mine, behind: 0, ahead: 0 })
  })

  it('is the branch the project works on, also when the person has another one open or nothing is on a server', async () => {
    git('shop', 'remote', 'remove', 'origin'); git('shop', 'checkout', '-qb', 'idea')
    const mine = commit('shop', { 'idea.js': 'idea\n' }), main = git('shop', 'rev-parse', 'main')
    expect(await buildBaseOf(at('shop'), 'main')).toEqual({ ref: 'main', sha: main, head: mine, behind: 0, ahead: 1 })
    fs.mkdirSync(at('empty')); git('empty', 'init', '-q')
    expect(await buildBaseOf(at('empty'), null)).toBeUndefined()
  })

  it('knows which files are not the same, by their names as they are, and only the ones that are asked for', async () => {
    git('shop', 'fetch', '-q')
    const base = (await buildBaseOf(at('shop'), null))!
    expect(await filesThatDiffer(at('shop'), base)).toEqual([{ path: 'web/añadido nuevo.js', is: 'new' }, { path: 'web/list.js', is: 'changed' }, { path: 'web/old.js', is: 'gone' }])
    expect(await filesThatDiffer(at('shop'), base, ['api', 'web/list.js'])).toEqual([{ path: 'web/list.js', is: 'changed' }])
    // The project may be a folder of its repository: its files are named from there.
    expect((await filesThatDiffer(at('shop', 'web'), base)).map(file => file.path)).toEqual(['añadido nuevo.js', 'list.js', 'old.js'])
    expect(await filesThatDiffer(at('shop'), { head: base.sha, sha: base.sha })).toEqual([])
    expect(await filesThatDiffer(at('shop'), { head: base.head, sha: 'f'.repeat(40) })).toEqual([])
  })

  it('brings what the server has once in a while, and never moves the folder', async () => {
    const runner = counted()
    write('shop/web/list.js', 'half written\n')
    const read = (bringMs?: number) => basesOf([repository('shop'), repository('notes', { kind: 'folder' })], null, { git: runner, ...(bringMs === undefined ? {} : { bringMs }) })
    expect(await read()).toEqual([{ repositoryId: 'id-shop', name: 'shop', ref: 'origin/main', sha: start, head: start, behind: 0, ahead: 0 }])
    expect(await read(10_000)).toMatchObject([{ sha: newest, head: start, behind: 2 }])
    expect(runner.asked.filter(each => each.startsWith('fetch'))).toHaveLength(1)
    __resetFetchOriginCache()
    await read(10_000)
    expect(runner.asked.filter(each => each.startsWith('fetch'))).toHaveLength(1)
    expect([git('shop', 'rev-parse', 'HEAD'), fs.readFileSync(at('shop/web/list.js'), 'utf8'), git('shop', 'branch', '--show-current')]).toEqual([start, 'half written\n', 'main'])
  })

  it('does not ask the server again when somebody has just done it, and never waits long for it', async () => {
    git('shop', 'fetch', '-q')
    const recent = counted()
    await basesOf([repository('shop')], null, { bringMs: 10_000, git: recent })
    expect(recent.asked.some(each => each.startsWith('fetch'))).toBe(false)
    git('.', 'clone', '-q', 'server', 'slow')
    let answer!: () => void
    const slow: GitRunner = { run: (args, cwd) => args[0] === 'fetch' ? new Promise(resolve => { answer = () => resolve({ code: 0, stdout: '', stderr: '' }) }) : defaultGitRunner.run(args, cwd) }
    expect(await basesOf([repository('slow')], null, { bringMs: 20, git: slow })).toHaveLength(1)
    answer()
  })
})

describe('the folder of a project and what a build of it starts from', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })
  const project = (...repositories: ProjectRepository[]) => ({ db, project: { id: 'p', path: at('shop'), repositories } as never })

  it('says where they are not the same, and what of it each one has looked at', async () => {
    git('.', 'clone', '-q', 'server', 'api'); git('shop', 'fetch', '-q')
    const bases = projectBases(project(repository('shop'), repository('api', { isPrimary: false })))
    const [gap, ...others] = await bases.gaps({ by: 'm1' })
    expect(others).toEqual([])
    expect(gap).toMatchObject({ repositoryId: 'id-shop', ref: 'origin/main', sha: newest, behind: 2 })
    expect([gap!.files.length, gap!.seen.size]).toEqual([3, 0])
    bases.noteSeen('m1', 'id-shop', newest, ['web/list.js']); bases.noteSeen('m1', 'id-shop', newest, ['api/orders.js']); bases.noteSeen('m1', 'id-shop', newest, [])
    // What another commit had says nothing of this one, nor does what somebody else looked at.
    bases.noteSeen('m1', 'id-shop', 'f'.repeat(40), ['web/old.js']); bases.noteSeen('m2', 'id-shop', newest, ['web/old.js'])
    expect([...(await bases.gaps({ by: 'm1' }))[0]!.seen]).toEqual(['web/list.js', 'api/orders.js'])
    expect((await bases.gaps())[0]!.seen.size).toBe(0)
  })

  it('goes by the branch the project has chosen, and asks Git once for what is asked at the same time', async () => {
    git('shop', 'checkout', '-qb', 'next'); const next = commit('shop', { 'next.js': 'next\n' }); git('shop', 'checkout', '-q', 'main')
    const runner = counted(), bases = projectBases(project(repository('shop', { integrationBranch: 'next' })), runner)
    const [one, two] = await Promise.all([bases.read(), bases.read()])
    expect(one).toMatchObject([{ ref: 'next', sha: next, behind: 1 }])
    expect(two).toBe(one)
    expect(runner.asked.filter(each => each.startsWith('rev-list'))).toHaveLength(1)
  })
})

describe('what an agent is told of it', () => {
  const gap = (over: Partial<FolderGap> = {}): FolderGap => ({ repositoryId: 'id-shop', name: 'shop', ref: 'origin/main', sha: 'b', head: 'a', behind: 12, ahead: 0, files: [{ path: 'web/list.js', is: 'changed' }, { path: 'web/new.js', is: 'new' }, { path: 'api/old.js', is: 'gone' }], seen: new Set(), ...over })
  it('is nothing when the folder is what a build starts from', () => { expect(buildBaseNote([])).toBe('') })
  it('is how to look at it, how far each folder is, and which files are not the same', () => {
    const note = buildBaseNote([gap(), gap({ name: 'web', ref: 'main', behind: 0, ahead: 2, files: [] }), gap({ name: 'api', behind: 1, ahead: 1 })])
    expect(note).toContain('(code_read, code_search, code_find, code_tree), `options.at: "build"` and, as `repository`, the name it has here; leave `project` out, it is this one.')
    expect(note).toContain('- shop: origin/main is 12 commits ahead of the folder. Not the same: web/list.js, web/new.js (new), api/old.js (gone).')
    expect(note).toContain('- web: a build starts from main, and the folder has 2 commits of its own that a build will not have. No file is different.')
    expect(note).toContain('- api: origin/main is 1 commit ahead of the folder, and the folder has 1 commit of its own that a build will not have.')
  })
  it('counts them by folder when they are too many to name', () => {
    const files = [...Array.from({ length: 45 }, (_, index) => ({ path: `web/${index}.js`, is: 'changed' as const })), { path: 'package.json', is: 'changed' as const }, ...Array.from({ length: 3 }, (_, index) => ({ path: `api/${index}.js`, is: 'new' as const }))]
    expect(buildBaseNote([gap({ files })])).toContain('Not the same: 49 files, in web/ (45), api/ (3), package.json (1).')
    expect(buildBaseNote([gap({ files: Array.from({ length: 60 }, (_, index) => ({ path: `folder-${index}/a.js`, is: 'changed' as const })) })])).toMatch(/folder-11\/ \(1\)…\.$/)
  })
  it('knows who looks: the agent of a mission or an assistant outside, and never the person’s own window', () => {
    const by = (caller?: Parameters<typeof callerMark>[0]) => whoLooks({ headers: caller ? callerMark(caller) : {} })
    expect([by({ kind: 'agent', mission: 'm1' }), by({ kind: 'mcp' }), by({ kind: 'agent', mission: null }), by({ kind: 'phone', device: 'x' }), by()]).toEqual(['m1', 'mcp', null, null, null])
  })
})
