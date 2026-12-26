import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import type { ProjectRepository } from '../../../project-repositories'
import { hasAt, readAt, treeAt } from './code-at'
import { createCodeExplorerRouter } from './code-explorer-router'
import { MAX_FILE_BYTES } from './code-files'
import { searchCode } from './code-search'
import { discoverProjectCode } from './project-code-discovery'

/** A repository whose folder stays at its first commit, and `newest`, the one a build starts from. */
let root: string, newest: string
const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const write = (rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text) }
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-at-')))
  git('init', '-q', '-b', 'main')
  write('web/list.js', 'export const orders = 1\n'); write('web/old.js', 'export const orders = "old"\n'); write('.gitignore', 'made.js\n')
  git('add', '-A'); git('commit', '-qm', 'Start'); git('checkout', '-qb', 'next')
  write('web/list.js', 'export const orders = 2\nexport const total = 3\n'); write('web/añadido nuevo.js', 'export const orders = "new"\n'); write('.env', 'orders=secret\n'); write('web/big.js', 'x'.repeat(MAX_FILE_BYTES + 1))
  fs.rmSync(path.join(root, 'web/old.js')); fs.symlinkSync('list.js', path.join(root, 'web/link.js'))
  git('add', '-A', '-f'); git('commit', '-qm', 'Go on'); newest = git('rev-parse', 'HEAD'); git('checkout', '-q', 'main')
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('a repository as it is in one of its commits', () => {
  it('lists and reads the files that commit has, and never a secret, a link or one too big', async () => {
    expect((await treeAt(root, newest))!.map(file => file.rel).sort()).toEqual(['web/añadido nuevo.js', 'web/big.js', 'web/list.js'])
    expect((await readAt(root, newest, 'web/list.js')).toString()).toBe('export const orders = 2\nexport const total = 3\n')
    expect([await readAt(root, newest, 'web/old.js'), await readAt(root, newest, 'web'), await readAt(root, newest, 'web/link.js'), await readAt(root, newest, 'web/big.js'), await readAt(root, newest, '.env')]).toEqual(['not-found', 'not-file', 'not-file', 'too-large', 'not-file'])
    expect([await hasAt(root, newest, 'web'), await hasAt(root, newest, 'gone')]).toEqual([true, false])
    expect(await treeAt(root, 'f'.repeat(40))).toBeNull()
  })

  it('is seen from the folder of the project when that is one inside the repository', async () => {
    const web = path.join(root, 'web')
    expect((await treeAt(web, newest))!.map(file => file.rel)).toContain('list.js')
    expect((await readAt(web, newest, 'list.js')).toString()).toContain('= 2')
    expect(await searchCode(web, { query: 'orders = 2', limit: 5, at: newest })).toMatchObject({ matches: [{ path: 'list.js', lineNumber: 1 }], total: 1 })
  })

  it('is searched whatever the folder has, by the same rules', async () => {
    const found = await searchCode(root, { query: 'orders', limit: 10, at: newest })
    expect(found).toMatchObject({ total: 2, files: 2, truncated: false, matches: [{ path: 'web/añadido nuevo.js', lineNumber: 1, snippet: 'export const orders = "new"' }, { path: 'web/list.js', lineNumber: 1, snippet: 'export const orders = 2' }] })
    expect(await searchCode(root, { query: 'orders', limit: 10, path: 'web/list.js', at: newest })).toMatchObject({ total: 1 })
    expect(await searchCode(root, { query: 'orders', limit: 10, path: 'web/old.js', at: newest })).toEqual({ refused: 'path-not-found' })
    expect(await searchCode(root, { query: 'orders', limit: 10 })).toMatchObject({ total: 2, matches: [{ path: 'web/list.js', snippet: 'export const orders = 1' }, { path: 'web/old.js' }] })
  })
})

describe('looking at what a build starts from, through the project', () => {
  let db: DbInstance, app: express.Express
  const seen = vi.fn(), mount = (buildsFrom?: () => Promise<{ ref: string; sha: string } | undefined>): void => {
    app = express()
    app.use(createCodeExplorerRouter({ db, projectPath: root, projectId: 'p', broadcast: vi.fn(), fileSummaryManager: { enqueue: vi.fn() as never, attachWatcher: vi.fn() as never }, aiTransformProvider: 'claude', ...(buildsFrom ? { buildsFrom } : {}), onSeenAtBuild: (_req, sha, paths) => seen(sha, paths) }))
  }
  const get = (route: string, query: Record<string, unknown>) => request(app).get(route).query(query)
  beforeEach(() => { db = initDb(':memory:'); seen.mockReset(); mount(async () => ({ ref: 'origin/main', sha: newest })) })
  afterEach(() => { db.close() })

  it('reads, searches and finds there when it is asked to, and says where', async () => {
    const at = { ref: 'origin/main', sha: newest }
    const read = await get('/file', { path: 'web/list.js', at: 'build' })
    expect(read.body).toMatchObject({ at, content: 'export const orders = 2\nexport const total = 3\n', startLine: 1, totalLines: 3, fileHash: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect((await get('/file', { path: 'web/añadido nuevo.js', at: 'build', startLine: 1, endLine: 1 })).body.content).toContain('"new"')
    expect((await get('/search', { q: 'orders', at: 'build' })).body).toMatchObject({ at, total: 2 })
    expect((await get('/find', { q: 'nuevo', at: 'build' })).body).toMatchObject({ at, matches: [{ path: 'web/añadido nuevo.js' }] })
    // Only what was shown counts as looked at: a name in a list is not.
    expect(seen.mock.calls).toEqual([[newest, ['web/list.js']], [newest, ['web/añadido nuevo.js']], [newest, ['web/añadido nuevo.js', 'web/list.js']]])
  })

  it('lists its folders and files there, whole, folder by folder and by pages, and counts none as looked at', async () => {
    const at = { ref: 'origin/main', sha: newest }, listed = (body: { entries: Array<{ path: string; kind: string }> }) => body.entries.map(entry => `${entry.kind} ${entry.path}`)
    const whole = await get('/tree', { at: 'build' })
    expect(whole.body).toMatchObject({ at, nextCursor: null })
    expect(listed(whole.body)).toEqual(['dir web', 'file web/añadido nuevo.js', 'file web/big.js', 'file web/list.js'])
    expect((await get('/tree', { at: 'build', dir: 'web' })).body).toMatchObject({ at, dir: 'web', total: 3 })
    const first = await get('/tree', { at: 'build', limit: 3 }), rest = await get('/tree', { at: 'build', limit: 3, cursor: first.body.nextCursor })
    expect([...listed(first.body), ...listed(rest.body)]).toEqual(listed(whole.body))
    // The folder is another list, and a page of one is not a page of the other.
    expect(listed((await get('/tree', {})).body)).toContain('file web/old.js')
    expect((await get('/tree', { limit: 3, cursor: first.body.nextCursor })).status).toBe(400)
    expect((await get('/tree', { at: 'build', filter: 'touched-by-ai' })).body.error).toBe('invalid_tree_scope')
    expect((await get('/tree', { at: 'build', dir: 'gone' })).status).toBe(404)
    expect(seen).not.toHaveBeenCalled()
  })

  it('keeps reading the folder when it is not asked to', async () => {
    const read = await get('/file', { path: 'web/list.js', startLine: 1 })
    expect(read.body.content).toBe('export const orders = 1\n')
    expect(read.body).not.toHaveProperty('at')
    expect((await get('/search', { q: 'orders' })).body).not.toHaveProperty('at')
    expect((await get('/find', { q: 'old.js' })).body.matches).toHaveLength(1)
    expect(seen).not.toHaveBeenCalled()
  })

  it('refuses there what it refuses in the folder, and says when there is nothing to look at', async () => {
    const statusOf = async (route: string, query: Record<string, unknown>) => (await get(route, { at: 'build', ...query })).status
    expect([await statusOf('/file', { path: '.env' }), await statusOf('/file', { path: '../other/a.js' }), await statusOf('/file', { path: 'web/old.js' }), await statusOf('/file', { path: 'web/link.js' }), await statusOf('/file', { path: 'web/big.js' }), await statusOf('/search', { q: 'orders', path: 'web/old.js' }), await statusOf('/file', { path: 'web/list.js', at: 'main' })]).toEqual([403, 400, 404, 400, 413, 404, 400])
    mount(async () => undefined)
    expect((await get('/file', { path: 'web/list.js', at: 'build' })).body.error).toBe('no_build_base')
    mount()
    expect(await statusOf('/search', { q: 'orders' })).toBe(409)
    mount(async () => ({ ref: 'origin/main', sha: 'f'.repeat(40) }))
    expect([await statusOf('/find', { q: 'orders' }), await statusOf('/tree', {})]).toEqual([503, 503])
  })

  it('looks in every repository of the project at what a build of each starts from', async () => {
    const other = path.join(root, 'notes'); write('notes/orders.txt', 'orders\n')
    const repositories = [{ id: 'shop', name: 'shop', path: root, kind: 'git' }, { id: 'notes', name: 'notes', path: other, kind: 'folder' }] as ProjectRepository[]
    const at = (id: string) => id === 'shop' ? { ref: 'origin/main', sha: newest } : undefined
    const found = await discoverProjectCode({ id: 'p', path: root, name: 'Shop', repositories }, { kind: 'search', query: 'orders', at })
    expect(found.matches).toMatchObject([{ repositoryId: 'shop', path: 'web/añadido nuevo.js' }, { repositoryId: 'shop', path: 'web/list.js', snippet: 'export const orders = 2' }, { repositoryId: 'notes', path: 'orders.txt' }])
    expect(found.repositories).toMatchObject([{ repositoryId: 'shop', at: { ref: 'origin/main' } }, { repositoryId: 'notes', status: 'ok' }])
    const named = await discoverProjectCode({ id: 'p', path: root, name: 'Shop', repositories }, { kind: 'find', query: 'nuevo', at })
    expect(named).toMatchObject({ matches: [{ repositoryId: 'shop', path: 'web/añadido nuevo.js' }], truncated: false })
    const inside = await discoverProjectCode({ id: 'p', path: root, name: 'Shop', repositories }, { kind: 'find', query: 'js', path: 'gone', at })
    expect(inside.repositories).toMatchObject([{ repositoryId: 'shop', status: 'path-not-found' }, { repositoryId: 'notes', status: 'path-not-found' }])
  })
})
