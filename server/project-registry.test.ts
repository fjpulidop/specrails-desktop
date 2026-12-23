import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import os from 'os'
import Database from 'better-sqlite3'
import { TicketWatcher } from './modules/specs/runtime/ticket-watcher'
import { mutateStore as mutateRepositoryTickets, resolveTicketStoragePath as repositoryTicketPath } from './modules/specs/runtime/ticket-store'
import { resolveProjectExecution as repositoryExecution } from './workspace-resolution'
import { ProjectRegistry, type ProjectContext } from './project-registry'
import {
  addProject,
  listProjects,
  getProject,
} from './desktop-db'
import * as projectDb from './db'
import { initDb, type DbInstance } from './db'
import type { WsMessage } from './types'
import {
  captureProcessAdmission,
  isProjectAdmissionPending,
  resetProcessAdmissionForTests,
} from './process-admission'
import { projectHomeDir } from './install-config-path'
import { newIntent } from './modules/specs/domain/spec-record'
import { writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { writeSpecWorkspace } from './modules/harness/runtime/spec-workspace'

describe('ProjectRegistry', () => {
  let desktopDb: DbInstance
  let broadcast: ReturnType<typeof vi.fn<(msg: WsMessage) => void>>
  let registry: ProjectRegistry
  let registryHome: string
  let prevRegistryHome: string | undefined

  beforeEach(() => {
    vi.resetAllMocks()
    // Redirect the shared artifact-registry writes (mirror/reconcile/remove that
    // ProjectRegistry now performs) to a tmp home so tests never touch the real
    // ~/.specrails/registry.json.
    registryHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-registry-home-'))
    // Registry entries AND jobs.sqlite paths must stay inside the test home.
    vi.spyOn(os, 'homedir').mockReturnValue(registryHome)
    vi.spyOn(TicketWatcher.prototype, 'start').mockImplementation(() => {})
    prevRegistryHome = process.env.SPECRAILS_REGISTRY_HOME
    process.env.SPECRAILS_REGISTRY_HOME = registryHome
    broadcast = vi.fn<(msg: WsMessage) => void>()
    registry = new ProjectRegistry(broadcast, ':memory:')
    desktopDb = registry.desktopDb
  })

  afterEach(() => {
    registry.shutdown()
    vi.restoreAllMocks()
    resetProcessAdmissionForTests()
    if (prevRegistryHome !== undefined) process.env.SPECRAILS_REGISTRY_HOME = prevRegistryHome
    else delete process.env.SPECRAILS_REGISTRY_HOME
    fs.rmSync(registryHome, { recursive: true, force: true })
  })

  it('notifies settings listeners, isolates a failing one and supports unsubscribe', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: Array<string | null> = []
    registry.onSettingsChanged(() => { throw new Error('listener down') })
    const stop = registry.onSettingsChanged(({ projectId }) => seen.push(projectId))
    registry.notifySettingsChanged({ projectId: 'p1' })
    registry.notifySettingsChanged({ projectId: null })
    stop()
    registry.notifySettingsChanged({ projectId: 'p2' })
    expect(seen).toEqual(['p1', null])
  })

  describe('repository membership lifecycle', () => {
    function makeMembershipProject() {
      const primary = path.join(registryHome, 'app'), secondary = path.join(registryHome, 'api')
      fs.mkdirSync(primary); fs.mkdirSync(secondary)
      const context = registry.addProject({ id: 'membership', slug: 'membership', name: 'Membership', path: primary })
      const repository = registry.addRepository(context.project.id, { path: secondary })
      return { context, repository }
    }
    function ticketsPath(context: ProjectContext) {
      const execution = repositoryExecution(context.project)
      return execution.relocated ? execution.ticketsPath : repositoryTicketPath(context.project.path)
    }

    it('refreshes the existing project object and closures while preserving primary artifact registration', () => {
      const { context, repository } = makeMembershipProject()
      const project = context.project, watcher = context.ticketWatcher, getTicketSpec = context.getTicketSpec
      const registryBefore = fs.readFileSync(path.join(registryHome, '.specrails', 'registry.json'), 'utf8')
      registry.updateRepository(project.id, repository.id, { name: 'Backend', integrationBranch: 'develop' })
      expect(registry.getContext(project.id)?.project).toBe(project)
      expect(context.ticketWatcher).toBe(watcher); expect(context.getTicketSpec).toBe(getTicketSpec)
      expect(context.project.repositories?.find((repo) => repo.id === repository.id)?.name).toBe('Backend')
      expect(fs.readFileSync(path.join(registryHome, '.specrails', 'registry.json'), 'utf8')).toBe(registryBefore)
      expect(registry.getContextByPath(path.join(repository.path, 'src'), project.id)).toBe(context)
      registry.removeRepository(project.id, repository.id)
      expect(context.project.repositories).toHaveLength(1)
      expect(fs.existsSync(repository.path)).toBe(true)
    })

    it('blocks secondary removal and relocation while any spec references it; getTicketSpec retains scope', () => {
      const { context, repository } = makeMembershipProject()
      mutateRepositoryTickets(null, ticketsPath(context), (store) => { store.tickets['1'] = { id: 1, title: 'Cross repo', repositoryIds: [repository.id], status: 'done', metadata: {} } as any })
      expect(context.getTicketSpec(1)?.repositoryIds).toEqual([repository.id])
      expect(() => registry.removeRepository(context.project.id, repository.id)).toThrow('referenced')
      expect(() => registry.updateRepository(context.project.id, repository.id, { path: path.join(registryHome, 'new') })).toThrow('referenced')
      expect(registry.updateRepository(context.project.id, repository.id, { path: repository.path, name: 'Renamed API' }).name).toBe('Renamed API')
      expect(context.project.repositories).toHaveLength(2)
    })

    function specInRepository(context: ProjectContext, id: number, state: 'building' | 'stopped' | 'delivered' | 'closed', repositoryId: string, repositoryPath: string) {
      const home = projectHomeDir(context.project.slug)
      writeSpecRecord(home, { ...newIntent(id, '2026-12-19T09:00:00.000Z'), state } as ReturnType<typeof newIntent>)
      writeSpecWorkspace(home, id, { repositories: [{ id: repositoryId, name: 'api', path: path.join(repositoryPath, `spec-${id}`), baseSha: 'abc', branch: `feat/${id}` }], createdAt: '2026-12-19T10:00:00.000Z' })
    }

    it('blocks removal and relocation while a Spec is being built or delivered in the repository', () => {
      const { context, repository } = makeMembershipProject()
      specInRepository(context, 7, 'building', repository.id, repository.path)
      expect(() => registry.removeRepository(context.project.id, repository.id)).toThrow('referenced')
      expect(() => registry.updateRepository(context.project.id, repository.id, { path: path.join(registryHome, 'moved') })).toThrow('referenced')
      specInRepository(context, 7, 'delivered', repository.id, repository.path)
      expect(() => registry.removeRepository(context.project.id, repository.id)).toThrow('referenced')
      // A Spec that is over no longer holds the repository.
      specInRepository(context, 7, 'closed', repository.id, repository.path)
      registry.removeRepository(context.project.id, repository.id)
      expect(context.project.repositories).toHaveLength(1)
    })

    it('saves a settings form that resends unchanged workspaces, and still refuses a real workspace change', () => {
      const { context, repository } = makeMembershipProject()
      fs.mkdirSync(path.join(repository.path, 'pkg'), { recursive: true })
      fs.mkdirSync(path.join(repository.path, 'web'), { recursive: true })
      specInRepository(context, 8, 'building', repository.id, repository.path)
      // No workspace: the form sends both fields empty.
      const form = { name: 'API', integrationBranch: 'staging', workspacePath: null, workspacePaths: null, pushAfterLocalMerge: true }
      expect(registry.updateRepository(context.project.id, repository.id, form)).toMatchObject({ name: 'API', integrationBranch: 'staging', pushAfterLocalMerge: true })
      expect(() => registry.updateRepository(context.project.id, repository.id, { ...form, workspacePaths: ['pkg'] })).toThrow('being built or delivered')
      // A stored workspace resent relative or absolute is no change either.
      specInRepository(context, 8, 'closed', repository.id, repository.path)
      registry.updateRepository(context.project.id, repository.id, { workspacePaths: ['pkg'] })
      specInRepository(context, 9, 'building', repository.id, repository.path)
      expect(registry.updateRepository(context.project.id, repository.id, { ...form, workspacePaths: ['pkg'], pushAfterLocalMerge: false }).pushAfterLocalMerge).toBe(false)
      expect(registry.updateRepository(context.project.id, repository.id, { ...form, workspacePaths: [path.join(repository.path, 'pkg')] }).workspacePaths).toEqual([fs.realpathSync(path.join(repository.path, 'pkg'))])
      expect(() => registry.updateRepository(context.project.id, repository.id, { ...form, workspacePaths: ['pkg', 'web'] })).toThrow('being built or delivered')
    })
  })

  // ─── Constructor ────────────────────────────────────────────────────────────

  describe('constructor', () => {
    it('initializes the desktop DB and empty context map', () => {
      expect(registry.desktopDb).toBeDefined()
      expect(registry.listContexts()).toHaveLength(0)
    })
  })

  // ─── loadAll ────────────────────────────────────────────────────────────────

  describe('loadAll', () => {
    it('loads all projects from the desktop DB', () => {
      addProject(desktopDb, { id: 'p1', slug: 'proj-1', name: 'Project 1', path: '/path/1' })
      addProject(desktopDb, { id: 'p2', slug: 'proj-2', name: 'Project 2', path: '/path/2' })

      registry.loadAll()

      expect(registry.listContexts()).toHaveLength(2)
    })

    it('handles empty project list', () => {
      registry.loadAll()
      expect(registry.listContexts()).toHaveLength(0)
    })

    it('M9: a single failing project DB does not abort loading the rest', () => {
      addProject(desktopDb, { id: 'good', slug: 'good', name: 'Good', path: '/path/good' })
      addProject(desktopDb, { id: 'bad', slug: 'bad', name: 'Bad', path: '/path/bad' })
      // Corrupt the bad project's db_path so initDb throws (ENOTDIR: /dev/null is
      // not a directory, so mkdirSync of its parent fails).
      desktopDb.prepare('UPDATE projects SET db_path = ? WHERE id = ?').run('/dev/null/jobs.sqlite', 'bad')

      expect(() => registry.loadAll()).not.toThrow()
      expect(registry.getContext('good')).toBeDefined()
      expect(registry.getContext('bad')).toBeUndefined()
      expect(registry.listFailedProjects().map((f) => f.project.id)).toContain('bad')
      expect(registry.listProjects().map((project) => project.id)).toEqual(['good', 'bad'])
    })
  })

  describe('background warm-up', () => {
    it('loads every project in the background, most recently used first', async () => {
      for (const id of ['p1', 'p2', 'p3']) addProject(desktopDb, { id, slug: `s-${id}`, name: id, path: `/path/${id}` })
      desktopDb.prepare("UPDATE projects SET last_seen_at = '2026-01-01 00:00:00' WHERE id = 'p1'").run()
      desktopDb.prepare("UPDATE projects SET last_seen_at = '2026-03-01 00:00:00' WHERE id = 'p2'").run()
      desktopDb.prepare("UPDATE projects SET last_seen_at = '2026-02-01 00:00:00' WHERE id = 'p3'").run()

      const warm = registry.startWarmup()
      // Nothing is loaded synchronously: the server can answer first.
      expect(registry.listContexts()).toHaveLength(0)
      expect(registry.warmupStatus()).toEqual({ pending: 3, loaded: 0 })
      await warm
      expect(registry.listContexts().map((ctx) => ctx.project.id)).toEqual(['p2', 'p3', 'p1'])
      expect(registry.warmupStatus()).toEqual({ pending: 0, loaded: 3 })
      await expect(registry.whenWarm()).resolves.toBeUndefined()
    })

    it('loads a project that is asked for before its turn', async () => {
      addProject(desktopDb, { id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      addProject(desktopDb, { id: 'p2', slug: 's2', name: 'N2', path: '/p2' })
      const warm = registry.startWarmup()
      const ctx = registry.getContext('p2')
      expect(ctx?.project.id).toBe('p2')
      expect(registry.warmupStatus().pending).toBe(1)
      expect(registry.getContextByPath('/p1')?.project.id).toBe('p1')
      await warm
      expect(registry.getContext('p2')).toBe(ctx)
    })

    it('runs startup recovery for every background-loaded project', async () => {
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) addProject(desktopDb, { id, slug: `s-${id}`, name: id, path: `/path/${id}` })
      await registry.startWarmup()
      expect(registry.listContexts()).toHaveLength(6)
      // Recovery opens each project's process admission when it settles.
      await vi.waitFor(() => {
        for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) expect(isProjectAdmissionPending(id)).toBe(false)
      })
    })

    it('wires every background-loaded project for the chain replay that waits for the warm-up', async () => {
      for (const id of ['a', 'b', 'c']) addProject(desktopDb, { id, slug: `s-${id}`, name: id, path: `/path/${id}` })
      const warm = registry.startWarmup()
      // The listen-time chain replay iterates listContexts() after whenWarm(): nothing may be missing then.
      expect(registry.listContexts()).toHaveLength(0)
      await registry.whenWarm()
      await warm
      const contexts = registry.listContexts()
      expect(contexts.map((ctx) => ctx.project.id).sort()).toEqual(['a', 'b', 'c'])
      for (const ctx of contexts) {
        expect(ctx.db).toBeDefined()
        expect(typeof ctx.getTicketSpec).toBe('function')
      }
    })

    it('skips a project removed before the warm-up reached it', async () => {
      addProject(desktopDb, { id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      addProject(desktopDb, { id: 'p2', slug: 's2', name: 'N2', path: '/p2' })
      const warm = registry.startWarmup()
      registry.removeProject('p1')
      await warm
      expect(registry.listContexts().map((ctx) => ctx.project.id)).toEqual(['p2'])
      expect(registry.getContext('p1')).toBeUndefined()
    })

    it('counts warming projects in an app-wide budget', async () => {
      addProject(desktopDb, { id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      addProject(desktopDb, { id: 'p2', slug: 's2', name: 'N2', path: '/p2' })
      desktopDb.prepare("INSERT OR REPLACE INTO desktop_settings (key, value) VALUES ('desktop_daily_budget_usd', '5')").run()
      void registry.startWarmup()
      const ctx = registry.getContext('p1')!
      ctx.db.prepare(`INSERT INTO ai_invocations (id, project_id, surface, status, started_at, total_cost_usd) VALUES ('i1', 'p1', 'loop', 'completed', ?, 2)`).run(new Date().toISOString())
      const desktop = registry.desktopCapStatuses().find((cap) => cap.period === 'day')
      expect(desktop?.spentUsd).toBe(2)
      // The other project was loaded so its spend could count.
      expect(registry.warmupStatus().pending).toBe(0)
      await registry.whenWarm()
    })
  })

  describe('app-wide spend', () => {
    it('reads no project spend when no app-wide daily budget is set', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      const spy = vi.spyOn(registry as unknown as { _spendProjects: () => unknown[] }, '_spendProjects')
      expect(registry.listContexts()[0].budgetCaps?.()).toEqual([])
      expect(spy).not.toHaveBeenCalled()
    })

    it('sums every project once per spend snapshot', async () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      registry.addProject({ id: 'p2', slug: 's2', name: 'N2', path: '/p2' })
      desktopDb.prepare("INSERT OR REPLACE INTO desktop_settings (key, value) VALUES ('desktop_daily_budget_usd', '5')").run()
      const spy = vi.spyOn(registry as unknown as { _spendProjects: () => unknown[] }, '_spendProjects')
      await registry.withSpendSnapshot(async () => {
        for (const ctx of registry.listContexts()) ctx.budgetCaps?.()
        await new Promise((resolve) => setImmediate(resolve))
        for (const ctx of registry.listContexts()) ctx.budgetCaps?.()
      })
      expect(spy).toHaveBeenCalledTimes(1)
      // Outside a snapshot every read is current.
      registry.listContexts()[0].budgetCaps?.()
      registry.listContexts()[0].budgetCaps?.()
      expect(spy).toHaveBeenCalledTimes(3)
    })
  })

  describe('startup lock recovery', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => {
      registry.shutdown()
      vi.useRealTimers()
    })

    it('recovers a real WAL write lock without losing the registered project or requiring restart', () => {
      const project = addProject(desktopDb, { id: 'locked', slug: 'locked', name: 'Locked', path: '/path/locked' })
      initDb(project.db_path).close()
      const holder = new Database(project.db_path)
      holder.pragma('journal_mode = WAL')
      holder.exec('BEGIN IMMEDIATE')
      const realPragma = Database.prototype.pragma
      // Exercise SQLite's real BUSY error quickly; production waits 5s before
      // scheduling this retry, tests use a 1ms lock wait on the same statements.
      vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: DbInstance, source, options) {
        return realPragma.call(this, source === 'busy_timeout = 5000' ? 'busy_timeout = 1' : source, options)
      })
      try {
        registry.loadAll()
        expect(registry.getContext(project.id)).toBeUndefined()
        expect(registry.listProjects()).toHaveLength(1)
        expect(registry.listFailedProjects()[0].error).toContain('locked')
        holder.exec('ROLLBACK')
        vi.advanceTimersByTime(1000)
        expect(registry.getContext(project.id)).toBeDefined()
        expect(registry.listFailedProjects()).toEqual([])
        expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({
          type: 'desktop.project_recovered', projectId: project.id,
        }))
      } finally {
        if (holder.inTransaction) holder.exec('ROLLBACK')
        holder.close()
      }
    })

    it('backs off persistent locks and can recover after the initial retry burst', () => {
      addProject(desktopDb, { id: 'locked', slug: 'locked', name: 'Locked', path: '/path/locked' })
      const initialize = vi.spyOn(projectDb, 'initDb').mockImplementation(() => {
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
      })
      registry.loadAll()
      vi.advanceTimersByTime(30000)
      expect(initialize).toHaveBeenCalledTimes(4)
      expect(registry.listProjects()).toHaveLength(1)
      expect(registry.listFailedProjects()).toHaveLength(1)
      initialize.mockRestore()
      vi.advanceTimersByTime(8000)
      expect(registry.getContext('locked')).toBeDefined()
      expect(registry.listFailedProjects()).toEqual([])
    })

    it('does not retry corruption or callbacks after shutdown', () => {
      addProject(desktopDb, { id: 'bad', slug: 'bad', name: 'Bad', path: '/path/bad' })
      const initialize = vi.spyOn(projectDb, 'initDb').mockImplementation(() => {
        throw Object.assign(new Error('database is malformed'), { code: 'SQLITE_CORRUPT' })
      })
      registry.loadAll()
      vi.advanceTimersByTime(30000)
      expect(initialize).toHaveBeenCalledOnce()

      initialize.mockImplementation(() => { throw Object.assign(new Error('locked'), { code: 'SQLITE_LOCKED' }) })
      registry.loadAll()
      registry.shutdown()
      vi.advanceTimersByTime(30000)
      expect(initialize).toHaveBeenCalledTimes(2)
    })

    it('cancels pending retry when the project is removed', () => {
      addProject(desktopDb, { id: 'locked', slug: 'locked', name: 'Locked', path: '/path/locked' })
      const initialize = vi.spyOn(projectDb, 'initDb').mockImplementation(() => {
        throw Object.assign(new Error('locked'), { code: 'SQLITE_BUSY' })
      })
      registry.loadAll()
      registry.removeProject('locked')
      vi.advanceTimersByTime(30000)
      expect(initialize).toHaveBeenCalledOnce()
      expect(registry.listProjects()).toEqual([])
      expect(registry.listFailedProjects()).toEqual([])
    })
  })

  // ─── installedProvidersUnion ─────────────────────────────────────────────────

  describe('installedProvidersUnion', () => {
    it('defaults to [claude] with no projects', () => {
      expect(registry.installedProvidersUnion()).toEqual(['claude'])
    })

    it('returns the deduped union across projects (from the desktop DB)', () => {
      addProject(desktopDb, { id: 'p1', slug: 'p1', name: 'P1', path: '/path/u1', providers: ['claude'] })
      addProject(desktopDb, { id: 'p2', slug: 'p2', name: 'P2', path: '/path/u2', providers: ['gemini', 'claude'] })
      addProject(desktopDb, { id: 'p3', slug: 'p3', name: 'P3', path: '/path/u3', provider: 'codex' })
      addProject(desktopDb, { id: 'p4', slug: 'p4', name: 'P4', path: '/path/u4', provider: 'kimi' })
      const union = registry.installedProvidersUnion().sort()
      expect(union).toEqual(['claude', 'codex', 'gemini', 'kimi'])
    })

    it('includes projects that failed to load a per-project DB (reads desktop DB, not contexts)', () => {
      addProject(desktopDb, { id: 'good', slug: 'good', name: 'Good', path: '/path/g', providers: ['claude'] })
      addProject(desktopDb, { id: 'bad', slug: 'bad', name: 'Bad', path: '/path/b', providers: ['gemini'] })
      desktopDb.prepare('UPDATE projects SET db_path = ? WHERE id = ?').run('/dev/null/jobs.sqlite', 'bad')
      registry.loadAll()
      // 'bad' has no context but its provider still counts toward the union.
      expect(registry.installedProvidersUnion().sort()).toEqual(['claude', 'gemini'])
    })
  })

  describe('addProject', () => {
    it('rolls back the desktop row when context hydration fails', () => {
      vi.spyOn(registry as unknown as { _loadProjectContext: () => never }, '_loadProjectContext')
        .mockImplementation(() => { throw new Error('corrupt jobs db') })

      expect(() => registry.addProject({
        id: 'broken', slug: 'broken', name: 'Broken', path: '/path/broken',
      })).toThrow('corrupt jobs db')

      expect(getProject(desktopDb, 'broken')).toBeUndefined()
      expect(listProjects(desktopDb)).toEqual([])
      expect(registry.listFailedProjects()).toEqual([])
    })

    it('adds a project and returns context', () => {
      const ctx = registry.addProject({
        id: 'p1',
        slug: 'my-proj',
        name: 'My Proj',
        path: '/path/to/proj',
      })

      expect(ctx.project.id).toBe('p1')
      expect(ctx.project.slug).toBe('my-proj')
      expect(ctx.db).toBeDefined()
      expect(ctx.fileSummaryManager).toBeDefined()
      expect(ctx.ticketWatcher).toBeDefined()
      expect(ctx.jiraSyncManager).toBeDefined()
      // Nothing of the old run world is held any more: registering installs nothing of it.
      for (const removed of ['setupManager', 'queueManager', 'chatManager', 'proposalManager', 'specLauncherManager']) {
        expect(ctx).not.toHaveProperty(removed)
      }
      expect(ctx.broadcast).toBeDefined()
    })

    it('context broadcast injects projectId', () => {
      const ctx = registry.addProject({
        id: 'p1',
        slug: 'my-proj',
        name: 'My Proj',
        path: '/path/to/proj',
      })

      ctx.broadcast({ type: 'project.agent_instructions_changed', timestamp: new Date().toISOString() } as any)

      expect(broadcast).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'p1' })
      )
    })
  })

  // ─── removeProject ─────────────────────────────────────────────────────────

  describe('removeProject', () => {
    it('invalidates project continuations before manager teardown begins', async () => {
      registry.addProject({ id: 'p1', slug: 'my-proj', name: 'My Proj', path: '/path/to/proj' })
      const ctx = registry.getContext('p1')!
      // Project admission opens asynchronously only after startup worktree /
      // delivery reconciliation has completed.
      await vi.waitFor(() => expect(() => captureProcessAdmission('p1')).not.toThrow())
      const lease = captureProcessAdmission('p1')
      const shutdown = vi.fn(() => {
        expect(lease.isCurrent()).toBe(false)
      })
      ;(ctx.jiraSyncManager as unknown as { stop: () => void }).stop = shutdown

      registry.removeProject('p1')

      expect(shutdown).toHaveBeenCalledTimes(1)
      expect(lease.isCurrent()).toBe(false)
    })

    it('removes project from contexts and the desktop DB', () => {
      registry.addProject({
        id: 'p1',
        slug: 'my-proj',
        name: 'My Proj',
        path: '/path/to/proj',
      })

      expect(registry.getContext('p1')).toBeDefined()

      registry.removeProject('p1')

      expect(registry.getContext('p1')).toBeUndefined()
      expect(getProject(desktopDb, 'p1')).toBeUndefined()
    })

    it('handles removing non-existent project gracefully', () => {
      expect(() => registry.removeProject('nonexistent')).not.toThrow()
    })

    it('tears down what spawns or watches before closing the project database', () => {
      registry.addProject({ id: 'p1', slug: 'my-proj', name: 'My Proj', path: '/path/to/proj' })
      const ctx = registry.getContext('p1')!
      const order: string[] = []
      const close = ctx.db.close.bind(ctx.db)
      vi.spyOn(ctx.jiraSyncManager, 'stop').mockImplementation(() => { order.push('jira') })
      vi.spyOn(ctx.fileSummaryManager, 'dispose').mockImplementation(() => { order.push('summaries') })
      vi.spyOn(ctx.db, 'close').mockImplementation(() => { order.push('db'); return close() })
      registry.removeProject('p1')
      expect(order).toEqual(['jira', 'summaries', 'db'])
    })
  })

  // ─── shutdown (process-level) ────────────────────────────────────────────────

  describe('shutdown', () => {
    it('stops the Jira sync and the summary managers of every loaded project', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      registry.addProject({ id: 'p2', slug: 's2', name: 'N2', path: '/p2' })
      const spies = registry.listContexts().flatMap((ctx) => [
        vi.spyOn(ctx.jiraSyncManager, 'stop').mockImplementation(() => {}),
        vi.spyOn(ctx.fileSummaryManager, 'dispose').mockImplementation(() => {}),
      ])
      registry.shutdown()
      for (const spy of spies) expect(spy).toHaveBeenCalled()
    })

    it('is safe with no projects loaded', () => {
      expect(() => registry.shutdown()).not.toThrow()
    })
  })

  // ─── getContext / getContextByPath ──────────────────────────────────────────

  describe('getContext', () => {
    it('returns context for existing project', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      expect(registry.getContext('p1')).toBeDefined()
    })

    it('returns undefined for non-existent project', () => {
      expect(registry.getContext('nonexistent')).toBeUndefined()
    })
  })

  describe('getContextByPath', () => {
    it('returns context for matching path', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/path/1' })
      const ctx = registry.getContextByPath('/path/1')
      expect(ctx?.project.id).toBe('p1')
    })

    it('returns undefined for non-matching path', () => {
      expect(registry.getContextByPath('/not/found')).toBeUndefined()
    })
  })

  // ─── listContexts ──────────────────────────────────────────────────────────

  describe('listContexts', () => {
    it('returns all loaded contexts', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      registry.addProject({ id: 'p2', slug: 's2', name: 'N2', path: '/p2' })
      expect(registry.listContexts()).toHaveLength(2)
    })
  })

  // ─── touchProject ──────────────────────────────────────────────────────────

  describe('touchProject', () => {
    it('delegates to desktop-db touchProject', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      expect(() => registry.touchProject('p1')).not.toThrow()
    })

    it('writes last_seen_at at most once per interval', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      const writes = vi.spyOn(desktopDb, 'prepare')
      registry.touchProject('p1')
      registry.touchProject('p1')
      registry.touchProject('p1')
      const touches = writes.mock.calls.filter(([sql]) => String(sql).includes('last_seen_at'))
      expect(touches).toHaveLength(1)
    })
  })

  // ─── getProjectRow ─────────────────────────────────────────────────────────

  describe('getProjectRow', () => {
    it('returns project row from the desktop DB', () => {
      registry.addProject({ id: 'p1', slug: 's1', name: 'N1', path: '/p1' })
      const row = registry.getProjectRow('p1')
      expect(row?.id).toBe('p1')
    })

    it('returns undefined for non-existent', () => {
      expect(registry.getProjectRow('nope')).toBeUndefined()
    })
  })

  // ─── Double-load prevention ────────────────────────────────────────────────

  describe('double-load prevention', () => {
    it('does not create duplicate contexts for same project', () => {
      addProject(desktopDb, { id: 'p1', slug: 'proj-1', name: 'Project 1', path: '/path/1' })

      registry.loadAll()
      const ctx1 = registry.getContext('p1')

      registry.loadAll()
      const ctx2 = registry.getContext('p1')

      // Same instance
      expect(ctx1).toBe(ctx2)
      expect(registry.listContexts()).toHaveLength(1)
    })
  })

  // ─── QueueManager constructor callback tests ──────────────────────────────

  // ─── artifact-registry mirror wiring ─────────────────────────────────────────

  describe('artifact-registry mirror wiring', () => {
    function readRegistry(): {
      schemaVersion: number
      generator?: string
      projects: Record<string, { slug: string; source: string; desktopProjectId?: string; providers: string[] }>
    } {
      const p = path.join(registryHome, '.specrails', 'registry.json')
      return JSON.parse(fs.readFileSync(p, 'utf8'))
    }

    it('addProject mirrors a desktop-owned entry keyed by the repo path', () => {
      registry.addProject({ id: 'p1', slug: 'my-proj', name: 'My Proj', path: '/repo/my-proj', provider: 'claude' })
      const reg = readRegistry()
      const key = process.platform === 'darwin' || process.platform === 'win32'
        ? path.resolve('/repo/my-proj').toLowerCase()
        : path.resolve('/repo/my-proj')
      const entry = reg.projects[key]
      expect(entry).toBeDefined()
      expect(entry.slug).toBe('my-proj')
      expect(entry.source).toBe('desktop')
      expect(entry.desktopProjectId).toBe('p1')
      expect(entry.providers).toEqual(['claude'])
      expect(reg.generator).toBe('specrails-desktop')
    })

    it('restores an adopted core-standalone entry when context hydration fails', () => {
      const repo = '/repo/core-owned-before-failed-add'
      const key = process.platform === 'darwin' || process.platform === 'win32'
        ? path.resolve(repo).toLowerCase()
        : path.resolve(repo)
      const workspaceDir = path.join(registryHome, '.specrails', 'projects', 'core-slug', 'workspace')
      const specrailsDir = path.join(workspaceDir, '.specrails')
      const previousEntry = {
        repoPath: path.resolve(repo),
        slug: 'core-slug',
        workspaceDir,
        artifactRoot: workspaceDir,
        codeRoot: path.resolve(repo),
        stateDir: path.join(workspaceDir, '.claude'),
        ticketsPath: path.join(specrailsDir, 'local-tickets.json'),
        backlogConfigPath: path.join(specrailsDir, 'backlog-config.json'),
        profilesDir: path.join(specrailsDir, 'profiles'),
        pluginsStateDir: path.join(specrailsDir, 'plugins'),
        fileSummariesDir: path.join(specrailsDir, 'file-summaries'),
        providers: ['codex'],
        primaryProvider: 'codex',
        coreVersion: '9.9.9',
        createdAt: '2025-01-02T03:04:05.000Z',
        lastInstallAt: '2025-02-03T04:05:06.000Z',
        updatedAt: '2025-03-04T05:06:07.000Z',
        source: 'core-standalone',
      }
      const regPath = path.join(registryHome, '.specrails', 'registry.json')
      fs.mkdirSync(path.dirname(regPath), { recursive: true })
      fs.writeFileSync(regPath, JSON.stringify({
        schemaVersion: 1,
        generator: 'specrails-core',
        projects: { [key]: previousEntry },
      }))
      vi.spyOn(registry as unknown as { _loadProjectContext: () => never }, '_loadProjectContext')
        .mockImplementation(() => { throw new Error('corrupt jobs db') })

      expect(() => registry.addProject({
        id: 'failed-adoption',
        slug: 'desktop-slug',
        name: 'Failed adoption',
        path: repo,
      })).toThrow('corrupt jobs db')

      expect(getProject(desktopDb, 'failed-adoption')).toBeUndefined()
      expect(readRegistry().projects[key]).toEqual(previousEntry)
    })

    it('addProject failure to mirror does not break project creation', () => {
      // Occupy registry.json with a non-empty directory so only the mirror
      // write throws (the project's own data lives under the same home and
      // must still be created); addProject must still succeed.
      const blocked = path.join(registryHome, '.specrails', 'registry.json')
      fs.mkdirSync(path.join(blocked, 'occupied'), { recursive: true })
      const ctx = registry.addProject({ id: 'p1', slug: 'my-proj', name: 'My Proj', path: '/repo/x' })
      expect(ctx.project.id).toBe('p1')
      expect(registry.getContext('p1')).toBeDefined()
      expect(fs.statSync(blocked).isDirectory()).toBe(true)
    })

    it('removeProject deletes the registry entry', () => {
      registry.addProject({ id: 'p1', slug: 'my-proj', name: 'My Proj', path: '/repo/my-proj' })
      const key = process.platform === 'darwin' || process.platform === 'win32'
        ? path.resolve('/repo/my-proj').toLowerCase()
        : path.resolve('/repo/my-proj')
      expect(readRegistry().projects[key]).toBeDefined()
      registry.removeProject('p1')
      expect(readRegistry().projects[key]).toBeUndefined()
    })

    it('removeProject deletes the relocated workspace for an adopted (slug-mismatched) project', async () => {
      // Adopted project: the registry entry's slug differs from the desktop slug.
      // Pre-plant a core-standalone entry under a DIFFERENT slug, then add the
      // desktop project at the same repo path so addProject ADOPTS it (keeps the
      // core slug + workspaceDir). The workspace must be removed under the
      // REGISTRY slug, not the desktop slug.
      const repo = '/repo/adopted-proj'
      const key = process.platform === 'darwin' || process.platform === 'win32'
        ? path.resolve(repo).toLowerCase()
        : path.resolve(repo)
      const coreSlug = 'core-allocated-slug'
      const wsDir = path.join(registryHome, '.specrails', 'projects', coreSlug, 'workspace')
      const specrailsDir = path.join(wsDir, '.specrails')
      // Plant a complete core-standalone entry on disk.
      const regPath = path.join(registryHome, '.specrails', 'registry.json')
      fs.mkdirSync(path.dirname(regPath), { recursive: true })
      fs.writeFileSync(regPath, JSON.stringify({
        schemaVersion: 1,
        projects: {
          [key]: {
            repoPath: path.resolve(repo), slug: coreSlug, workspaceDir: wsDir,
            artifactRoot: wsDir, codeRoot: path.resolve(repo),
            stateDir: path.join(wsDir, '.claude'),
            ticketsPath: path.join(specrailsDir, 'local-tickets.json'),
            backlogConfigPath: path.join(specrailsDir, 'backlog-config.json'),
            profilesDir: path.join(specrailsDir, 'profiles'),
            pluginsStateDir: path.join(specrailsDir, 'plugins'),
            fileSummariesDir: path.join(specrailsDir, 'file-summaries'),
            providers: ['claude'], primaryProvider: 'claude', source: 'core-standalone',
          },
        },
      }))
      // Materialize the workspace dir on disk (the orphan that must be removed).
      fs.mkdirSync(specrailsDir, { recursive: true })
      fs.writeFileSync(path.join(specrailsDir, 'local-tickets.json'), '{}')

      // Add the desktop project at the same repo with a DIFFERENT desktop slug.
      registry.addProject({ id: 'pAdopt', slug: 'desktop-different-slug', name: 'Adopted', path: repo })
      // Sanity: the entry kept the core slug (adoption preserved workspace identity).
      expect(readRegistry().projects[key].slug).toBe(coreSlug)
      expect(fs.existsSync(wsDir)).toBe(true)

      registry.removeProject('pAdopt')

      // The workspace under the REGISTRY slug is gone (no orphan leak) and the
      // registry entry is dropped.
      expect(fs.existsSync(wsDir)).toBe(false)
      expect(readRegistry().projects[key]).toBeUndefined()
    })

    it('loadAll reconciles all desktop projects into the registry', () => {
      addProject(desktopDb, { id: 'p1', slug: 'proj-1', name: 'Project 1', path: '/repo/proj-1' })
      addProject(desktopDb, { id: 'p2', slug: 'proj-2', name: 'Project 2', path: '/repo/proj-2' })
      registry.loadAll()
      const reg = readRegistry()
      const slugs = Object.values(reg.projects).map((e) => e.slug).sort()
      expect(slugs).toEqual(['proj-1', 'proj-2'])
      for (const e of Object.values(reg.projects)) expect(e.source).toBe('desktop')
    })

    it('loadAll leaves a core-standalone entry for an untracked repo untouched', () => {
      // Pre-plant a core-standalone entry for a repo desktop does NOT track.
      const otherKey = process.platform === 'darwin' || process.platform === 'win32'
        ? path.resolve('/repo/untracked').toLowerCase()
        : path.resolve('/repo/untracked')
      const regPath = path.join(registryHome, '.specrails', 'registry.json')
      fs.mkdirSync(path.dirname(regPath), { recursive: true })
      fs.writeFileSync(regPath, JSON.stringify({
        schemaVersion: 1,
        projects: { [otherKey]: { slug: 'untracked', source: 'core-standalone', providers: ['claude'], workspaceDir: '/ws' } },
      }))
      addProject(desktopDb, { id: 'p1', slug: 'proj-1', name: 'Project 1', path: '/repo/proj-1' })
      registry.loadAll()
      const reg = readRegistry()
      expect(reg.projects[otherKey]).toBeDefined()
      expect(reg.projects[otherKey].source).toBe('core-standalone')
    })
  })

  // ─── onLoopRunFinished — ticket completion status (ask-first PR delivery) ────
})
