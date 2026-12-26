import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import express from 'express'
import request from 'supertest'
import { EventEmitter } from 'node:events'
import { projectBases } from './build-base'
import { callerMark } from './caller'
import { initDb, type DbInstance } from './db'
import { migrateRepositoryProvenance } from './project-repository-provenance'
import { getProvenanceDiff, listProvenanceByPath } from './modules/code/runtime/file-provenance'
import { seedProvenance } from './modules/code/runtime/__fixtures__/provenance-rows'
import { getFileStory } from './modules/code/runtime/file-story'
import { FileStoryManager } from './modules/code/runtime/file-story-manager'
import { FileSummaryManager, repositorySummaryRoot, readSummary, writeSummary, __resetDesktopSummaryStateForTests, type GenerateOutput } from './modules/code/runtime/file-summary-manager'
import { discoverProjectCode } from './modules/code/runtime/project-code-discovery'
import { createCodeExplorerRouter, gitIgnoredSet } from './modules/code/runtime/code-explorer-router'
import { createProjectRouter } from './project-router'
import type { ProjectContext, ProjectRegistry } from './project-registry'
import type { ProjectRepository, RepositoryProject } from './project-repositories'

let root: string, db: DbInstance, repositories: ProjectRepository[], project: RepositoryProject
const disposals: Array<() => void> = []
const write = (dir: string, relative: string, contents: string) => {
  const target = path.join(dir, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, contents)
}
const output = (summary = 'Summary'): GenerateOutput => ({ summary, model: 'test-model', provider: 'claude', costUsd: 0.01, tokensIn: 5, tokensOut: 5, durationMs: 1 })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-repository-code-'))
  db = initDb(':memory:')
  migrateRepositoryProvenance(db)
  __resetDesktopSummaryStateForTests()
  repositories = ['app', 'api'].map((id, index) => {
    const directory = path.join(root, id)
    write(directory, 'src/index.ts', `export const name = '${id}'; // needle\n`)
    return { id, projectId: 'p', name: id, path: directory, isPrimary: index === 0, kind: 'folder', integrationBranch: null, addedAt: '' }
  })
  project = { id: 'p', name: 'Shared product', path: repositories[0].path, repositories }
})
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose()
  db.close()
  fs.rmSync(root, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

describe('repository code discovery', () => {
  it('finds identical relative paths with separate addresses and one result limit', async () => {
    const all = await discoverProjectCode(project, { kind: 'find', query: 'index.ts' })
    expect(all.matches.map(match => match.repositoryId)).toEqual(['app', 'api'])
    expect(all.matches.every(match => match.path === 'src/index.ts')).toBe(true)
    const limited = await discoverProjectCode(project, { kind: 'find', query: 'index.ts', limit: 1 })
    expect(limited.matches).toHaveLength(1)
    expect(limited.truncated).toBe(true)
  })

  it('searches non-Git context folders and distinguishes missing members from empty results', async () => {
    write(repositories[1].path, 'server.ts', 'only-backend-symbol')
    const found = await discoverProjectCode(project, { kind: 'search', query: 'only-backend-symbol' })
    expect(found.matches).toMatchObject([{ repositoryId: 'api', path: 'server.ts', lineNumber: 1 }])
    fs.rmSync(repositories[1].path, { recursive: true })
    const missing = await discoverProjectCode(project, { kind: 'search', query: 'absent' })
    expect(missing.truncated).toBe(true)
    expect(missing.repositories).toContainEqual(expect.objectContaining({ repositoryId: 'api', status: 'unavailable' }))
  })

  it('looks in every repository, and shares what fits in the answer between those that have something', async () => {
    write(repositories[0].path, 'src/more.ts', 'needle\nneedle\nneedle\n')
    const some = await discoverProjectCode(project, { kind: 'search', query: 'needle', limit: 2 })
    expect(some.matches.map(match => match.repositoryId)).toEqual(['app', 'api'])
    expect(some.truncationReasons).toContain('match-limit')
    execFileSync('git', ['init', '-q'], { cwd: repositories[0].path })
    execFileSync('git', ['init', '-q'], { cwd: repositories[1].path })
    expect(await discoverProjectCode(project, { kind: 'search', query: 'needle', limit: 3 })).toMatchObject({ total: 5, files: 3, truncated: true, repositories: [{ repositoryId: 'app', status: 'ok', lines: 4 }, { repositoryId: 'api', status: 'ok', lines: 1 }] })
    expect((await discoverProjectCode(project, { kind: 'search', query: 'needle' })).matches).toHaveLength(5)
  })

  it('refuses a path outside the project or a limit that is not one', async () => {
    await expect(discoverProjectCode(project, { kind: 'search', query: 'needle', path: '../api' })).rejects.toThrow('invalid_discovery_path')
    await expect(discoverProjectCode(project, { kind: 'find', query: 'x', limit: 0 })).rejects.toThrow('invalid_discovery_limit')
  })

  it('never follows external symlinks or reads a gitignored explicit file', async () => {
    const dir = repositories[0].path
    execFileSync('git', ['init', '-q'], { cwd: dir })
    write(dir, '.gitignore', 'ignored.txt\n')
    write(dir, 'ignored.txt', 'private-symbol')
    write(root, 'outside.txt', 'private-symbol')
    fs.symlinkSync(path.join(root, 'outside.txt'), path.join(dir, 'linked.txt'))
    expect((await discoverProjectCode(project, { kind: 'search', query: 'private-symbol' })).matches).toEqual([])
    expect((await discoverProjectCode(project, { kind: 'search', query: 'private-symbol', path: 'ignored.txt' })).matches).toEqual([])
  })
  it('fails closed if the shared budget cannot verify Git ignore rules', async () => {
    execFileSync('git', ['init', '-q'], { cwd: repositories[0].path })
    const ignored = await gitIgnoredSet(repositories[0].path, ['private.txt', 'public.ts'], 0)
    expect(ignored.incomplete).toBe(true)
    expect([...ignored]).toEqual(['private.txt', 'public.ts'])
    const folder = await gitIgnoredSet(repositories[1].path, ['readable.txt'], 0)
    expect(folder.size).toBe(0)
  })
})

describe('repository provenance and summaries', () => {
  function record(repositoryId?: string, patch = '+change') {
    return seedProvenance(db, 'shared-run', 1, [{ path: 'src/index.ts', status: 'M' }], Date.now(), new Map([['src/index.ts', { patch, truncated: false }]]), repositoryId)[0]
  }
  it('migrates idempotently and only exposes legacy rows in primary history', () => {
    const legacy = record(undefined, '+legacy')
    const app = record('app', '+app')
    const api = record('api', '+api')
    migrateRepositoryProvenance(db)
    const primary = { repositoryId: 'app', includeLegacy: true }
    expect(new Set(listProvenanceByPath(db, 'p', 'src/index.ts', primary).map(row => row.id))).toEqual(new Set([legacy.id, app.id]))
    expect(listProvenanceByPath(db, 'p', 'src/index.ts', { repositoryId: 'api' }).map(row => row.id)).toEqual([api.id])
    expect(getProvenanceDiff(db, 'p', 'shared-run', 'src/index.ts', primary)?.patch).toBe('+app')
    expect(getProvenanceDiff(db, 'p', 'shared-run', 'src/index.ts', { repositoryId: 'api' })?.patch).toBe('+api')
    expect(getFileStory(db, 'src/index.ts', undefined, { repositoryId: 'api' }).map(row => row.provenanceId)).toEqual([api.id])
  })
  it('rejects a story ID from a different repository even when its path matches', async () => {
    const app = record('app')
    const generate = vi.fn(async () => output())
    const manager = new FileStoryManager({ db, broadcast: vi.fn(), generate, monthlyBudgetUsd: () => 5, monthToDateSpend: () => 0 })
    expect(await manager.explain({ projectId: 'p', relPath: 'src/index.ts', provenanceId: app.id, repository: { repositoryId: 'api' } })).toBe('skipped:not-found')
    expect(generate).not.toHaveBeenCalled()
  })
  it('does not coalesce two repository files and stores separate summaries under the shared artifact root', async () => {
    const broadcast = vi.fn()
    const generate = vi.fn(async input => output(input.contents))
    const manager = new FileSummaryManager({ db, broadcast, generate, monthlyBudgetUsd: () => 5, monthToDateSpend: () => 0 })
    disposals.push(() => manager.dispose())
    await Promise.all(repositories.map(repository => manager.enqueue({ projectId: 'p', projectSlug: 'p', repositoryId: repository.id, projectPath: repository.path, summaryRoot: repositorySummaryRoot(root, repository), relPath: 'src/index.ts', triggeredBy: { kind: 'user', id: 'manual', ticketId: null } })))
    expect(generate).toHaveBeenCalledTimes(2)
    expect(repositorySummaryRoot(root, repositories[0])).toBe(root)
    for (const repository of repositories) {
      expect(readSummary(repositorySummaryRoot(root, repository), 'src/index.ts')?.summary).toContain(`'${repository.id}'`)
      expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'file.summary_updated', projectId: 'p', repositoryId: repository.id }))
    }
  })
  it('keeps concurrent repository summaries within one project budget', async () => {
    let release!: (value: GenerateOutput) => void
    const generate = vi.fn(() => new Promise<GenerateOutput>(resolve => { release = resolve }))
    const manager = new FileSummaryManager({ db, broadcast: vi.fn(), generate, monthlyBudgetUsd: () => 0.01, monthToDateSpend: () => 0 })
    disposals.push(() => manager.dispose())
    const enqueue = (repository: ProjectRepository) => manager.enqueue({ projectId: 'p', projectSlug: 'p', repositoryId: repository.id, projectPath: repository.path, summaryRoot: repositorySummaryRoot(root, repository), relPath: 'src/index.ts', triggeredBy: { kind: 'user', id: 'manual', ticketId: null } })
    const first = enqueue(repositories[0])
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
    expect(await enqueue(repositories[1])).toBe('skipped:budget')
    release(output())
    await first
    expect(generate).toHaveBeenCalledTimes(1)
  })
  it('keeps source watchers separate and detaches only the selected repository', () => {
    const close = [vi.fn(), vi.fn()]
    let index = 0
    const fsWatch = vi.fn(() => Object.assign(new EventEmitter(), { close: close[index++] }))
    const manager = new FileSummaryManager({ db, broadcast: vi.fn(), generate: async () => output(), monthlyBudgetUsd: () => 5, monthToDateSpend: () => 0, watchEngine: 'native', fsWatch: fsWatch as never })
    disposals.push(() => manager.dispose())
    for (const repository of repositories) manager.attachWatcher('p', repository.path, repositorySummaryRoot(root, repository), repository.id)
    expect(fsWatch).toHaveBeenCalledTimes(2)
    manager.detachWatcher('p', 'api')
    expect(close[1]).toHaveBeenCalledTimes(1)
    expect(close[0]).not.toHaveBeenCalled()
    expect(manager.watcherStatus('p', 'app')).toBe('native')
  })
})

describe('repository code routes', () => {
  it('keeps content, provenance and summaries distinct at the HTTP boundary', async () => {
    const app = express()
    for (const repository of repositories) {
      const artifactRoot = repositorySummaryRoot(root, repository)
      writeSummary(artifactRoot, 'src/index.ts', { schemaVersion: 1, path: 'src/index.ts', fileHash: 'a'.repeat(64), summary: repository.name, language: 'en', generatedAt: '2026-01-01T00:00:00Z', generatedBy: { model: 'test', promptVersion: 1 }, triggeredBy: { kind: 'user', id: 'manual', ticketId: null } })
      seedProvenance(db, 'run', 1, [{ path: 'src/index.ts', status: 'M' }], 1, undefined, repository.id)
      app.use(`/${repository.id}`, createCodeExplorerRouter({ db, projectId: 'p', projectPath: repository.path, repositoryId: repository.id, includeLegacyProvenance: repository.isPrimary, resolveSummaryRoot: () => artifactRoot, broadcast: vi.fn(), fileSummaryManager: { enqueue: vi.fn(), attachWatcher: vi.fn() }, aiTransformProvider: 'claude' }))
    }
    for (const repository of repositories) {
      const file = await request(app).get(`/${repository.id}/file`).query({ path: 'src/index.ts' })
      expect(file.status).toBe(200)
      expect(file.body).toMatchObject({ repositoryId: repository.id, summary: { summary: repository.name }, provenance: [{ repositoryId: repository.id }] })
      expect(file.body.content).toContain(`'${repository.id}'`)
      expect((await request(app).get(`/${repository.id}/tree`).query({ filter: 'all' })).body.entries.every((entry: { repositoryId: string }) => entry.repositoryId === repository.id)).toBe(true)
    }
  })
  it('revalidates membership before using a cached router and keeps legacy routes on primary', async () => {
    const detachWatcher = vi.fn()
    const context = { project: { ...project, slug: 'p', provider: 'claude', providers: ['claude'] }, db, desktopDb: db, broadcast: vi.fn(), fileSummaryManager: { enqueue: vi.fn(), attachWatcher: vi.fn(), detachWatcher }, getTicketSpec: vi.fn() } as unknown as ProjectContext
    const registry = { getContext: () => context, getProjectRow: () => context.project, touchProject: vi.fn() } as unknown as ProjectRegistry
    const app = express().use('/projects', createProjectRouter(registry))
    const endpoint = '/projects/p/repositories/api/code/file?path=src/index.ts&startLine=1'
    expect((await request(app).get(endpoint)).body.content).toContain("'api'")
    expect((await request(app).get('/projects/p/code/file?path=src/index.ts&startLine=1')).body.content).toContain("'app'")
    const relocated = path.join(root, 'relocated-api')
    write(relocated, 'src/index.ts', 'relocated backend')
    context.project.repositories = [repositories[0], { ...repositories[1], path: relocated }]
    expect((await request(app).get(endpoint)).body.content).toBe('relocated backend')
    context.project.repositories = [repositories[0]]
    expect((await request(app).get(endpoint)).status).toBe(404)
    await request(app).get('/projects/p/code/file?path=src/index.ts&startLine=1')
    expect(detachWatcher).toHaveBeenCalledWith('p', 'api')
    expect((await request(app).get('/projects/p/repositories/foreign/code/file?path=src/index.ts')).status).toBe(404)
  })
  it('routes Git reads to the chosen member and refuses Git actions for context folders', async () => {
    for (const repository of repositories) {
      execFileSync('git', ['init', '-q', '-b', `${repository.id}-main`], { cwd: repository.path })
      execFileSync('git', ['add', '.'], { cwd: repository.path })
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'fixture'], { cwd: repository.path })
      execFileSync('git', ['branch', 'feature'], { cwd: repository.path })
      repository.kind = 'git'
    }
    const folder = { ...repositories[1], id: 'docs', name: 'Docs', path: path.join(root, 'docs'), kind: 'folder' as const }
    fs.mkdirSync(folder.path)
    project.repositories!.push(folder)
    const context = { project: { ...project, slug: 'p', provider: 'claude' }, db, desktopDb: db, broadcast: vi.fn(), fileSummaryManager: { enqueue: vi.fn(), attachWatcher: vi.fn(), detachWatcher: vi.fn() } } as unknown as ProjectContext
    const registry = { getContext: () => context, getProjectRow: () => context.project, touchProject: vi.fn() } as unknown as ProjectRegistry
    const app = express().use(express.json()).use('/projects', createProjectRouter(registry))
    expect((await request(app).get('/projects/p/git')).body).toMatchObject({ git: true, branch: 'app-main', repositoryId: 'app' })
    expect((await request(app).get('/projects/p/repositories/api/git')).body).toMatchObject({ git: true, branch: 'api-main', repositoryId: 'api' })
    expect((await request(app).get('/projects/p/repositories/docs/git')).body).toEqual({ git: false, repositoryId: 'docs' })
    expect((await request(app).get('/projects/p/repositories/docs/git/diagnostic?action=status')).status).toBe(409)
    expect((await request(app).get('/projects/p/repositories/foreign/git')).status).toBe(404)
    expect((await request(app).post('/projects/p/git/checkout').send({ branch: 'feature' })).status).toBe(400)
    expect((await request(app).post('/projects/p/repositories/api/git/checkout').send({ branch: 'feature', repositoryId: 'app' })).status).toBe(400)
    expect((await request(app).post('/projects/p/git/checkout').send({ branch: 'feature', repositoryId: 'foreign' })).status).toBe(404)
    expect((await request(app).post('/projects/p/repositories/docs/git/checkout').send({ branch: 'feature' })).status).toBe(409)
    const checkout = await request(app).post('/projects/p/repositories/api/git/checkout').send({ branch: 'feature', repositoryId: 'api' })
    expect(checkout.status).toBe(200)
    expect(checkout.body).toMatchObject({ repositoryId: 'api', branch: 'feature' })
    expect((await request(app).get('/projects/p/git')).body.branch).toBe('app-main')
  })
  it('shows what a build of each repository starts from, and keeps what each agent has looked at there', async () => {
    const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    for (const repository of repositories) {
      git(repository.path, 'init', '-q', '-b', 'main'); git(repository.path, 'add', '.'); git(repository.path, 'commit', '-qm', 'fixture'); git(repository.path, 'checkout', '-qb', 'mine')
      git(repository.path, 'checkout', '-q', 'main'); write(repository.path, 'src/index.ts', `export const newest = '${repository.id}'; // needle\n`); write(repository.path, 'src/more.ts', 'needle\n'); git(repository.path, 'add', '.'); git(repository.path, 'commit', '-qm', 'go on'); git(repository.path, 'checkout', '-q', 'mine')
      repository.kind = 'git'; repository.integrationBranch = 'main'
    }
    const context = { project: { ...project, slug: 'p', provider: 'claude', providers: ['claude'] }, db, desktopDb: db, broadcast: vi.fn(), fileSummaryManager: { enqueue: vi.fn(), attachWatcher: vi.fn(), detachWatcher: vi.fn() }, getTicketSpec: vi.fn() } as unknown as ProjectContext
    const registry = { getContext: () => context, getProjectRow: () => context.project, touchProject: vi.fn() } as unknown as ProjectRegistry
    const app = express().use('/projects', createProjectRouter(registry)), get = (route: string, by?: string) => { const call = request(app).get(`/projects/p/${route}`); return by ? call.set(callerMark({ kind: 'agent', mission: by })) : call }
    const seenBy = async (by: string) => (await projectBases(context).gaps({ by })).map(gap => [...gap.seen])
    const newest = repositories.map(repository => git(repository.path, 'rev-parse', 'main'))

    const found = (await get('code/discover?kind=search&q=needle&at=build', 'm1')).body
    expect(found.repositories).toMatchObject([{ repositoryId: 'app', at: { ref: 'main', sha: newest[0] }, lines: 2 }, { repositoryId: 'api', at: { ref: 'main', sha: newest[1] }, lines: 2 }])
    expect(await seenBy('m1')).toEqual([['src/index.ts', 'src/more.ts'], ['src/index.ts', 'src/more.ts']])
    expect((await get('repositories/api/code/file?path=src/index.ts&at=build', 'm2')).body).toMatchObject({ at: { ref: 'main', sha: newest[1] }, content: "export const newest = 'api'; // needle\n" })
    expect(await seenBy('m2')).toEqual([[], ['src/index.ts']])
    // The person's own window looks where it is asked to, and nothing is kept of it.
    expect((await get('code/file?path=src/more.ts&at=build')).body.content).toBe('needle\n')
    expect((await get('code/discover?kind=find&q=more.ts&at=build')).body.matches).toHaveLength(2)
    expect((await get('code/discover?kind=find&q=more.ts')).body.matches).toHaveLength(0)
    expect((await get('code/discover?kind=find&q=more.ts&at=main')).status).toBe(400)
    const pattern = (await get(`code/discover?kind=search&q=${encodeURIComponent('needle$|^export const [a-z]+ =')}&regex=true&at=build`)).body
    expect(pattern).toMatchObject({ regex: true, total: pattern.matches.length })
    expect(new Set(pattern.matches.map((match: { repositoryId: string }) => match.repositoryId))).toEqual(new Set(repositories.map(({ id }) => id)))
    expect((await get('code/discover?kind=search&q=needle&at=build')).body).not.toHaveProperty('regex')
    expect((await get(`repositories/api/code/search?q=${encodeURIComponent('n[e]{2}dle$')}&regex=true&at=build`)).body).toMatchObject({ regex: true, total: 2, matches: [{ path: 'src/index.ts' }, { path: 'src/more.ts' }] })
    expect(await seenBy('m3')).toEqual([[], []])
  })
})
