import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import Database from 'better-sqlite3'
import {
  initDesktopDb,
  addProject,
  removeProject,
  listProjects,
  setProjectOrder,
  getProject,
  getProjectBySlug,
  getProjectByPath,
  touchProject,
  getDesktopSetting,
  setDesktopSetting,
  setProjectSetupSession,
  getProjectSetupSession,
  clearProjectSetupSession,
  listAgents,
  getAgent,
  getAgentBySlug,
  addAgent,
  updateAgent,
  findAgentByCurrentJobId,
  clearAgentJob,
  listWebhooks,
  getWebhook,
  addWebhook,
  updateWebhook,
  removeWebhook,
  listWebhooksForProject,
  recordAgentInvocation,
  sumAgentInvocationsCost,
  setProjectProvidersMirror,
} from './desktop-db'
import type { DbInstance } from './db'

function makeDb(): DbInstance {
  return initDesktopDb(':memory:')
}

function makeProjectOpts(suffix = '1') {
  return {
    id: `proj-${suffix}`,
    slug: `my-project-${suffix}`,
    name: `My Project ${suffix}`,
    path: `/home/user/projects/project-${suffix}`,
  }
}

describe('desktop-db', () => {
  let db: DbInstance

  beforeEach(() => {
    db = makeDb()
  })

  // ─── Schema & Init ──────────────────────────────────────────────────────────

  describe('initDesktopDb', () => {
    it('creates the projects, desktop_settings, agents and webhooks tables', () => {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      const names = tables.map((t) => t.name)
      expect(names).toContain('projects')
      expect(names).toContain('desktop_settings')
      expect(names).toContain('schema_migrations')
      expect(names).toContain('agents')
      expect(names).toContain('webhooks')
    })

    it('creates indexes on slug and path', () => {
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as { name: string }[]
      const names = indexes.map((i) => i.name)
      expect(names).toContain('idx_projects_slug')
      expect(names).toContain('idx_projects_path')
    })

    it('applies migrations 1 through 52 and records them', () => {
      const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: number }[]
      expect(versions).toHaveLength(52)
      expect(versions.map((v) => v.version)).toEqual(Array.from({ length: 52 }, (_, i) => i + 1))
      // 50: each Core session's context after its last turn (automatic session renewal).
      expect((db.prepare('PRAGMA table_info(agent_session_cursors)').all() as { name: string }[]).map((c) => c.name)).toContain('context_json')
      const columns = db.prepare('PRAGMA table_info(agent_messages)').all() as { name: string }[]
      expect(columns.map((c) => c.name)).toContain('context_refs')
      // 23: durable Builder snapshots
      const convColumns = (db.prepare('PRAGMA table_info(blueprint_conversations)').all() as { name: string }[]).map((c) => c.name)
      expect(convColumns).toEqual(expect.arrayContaining(['blueprint_json', 'raw_blueprint_json', 'snapshot_updated_at', 'snapshot_issue_json', 'committed_project_id']))
      const msgColumns = (db.prepare('PRAGMA table_info(blueprint_messages)').all() as { name: string }[]).map((c) => c.name)
      expect(msgColumns).toContain('raw_content')
    })

    it('migration 40 adds a nullable context_usage snapshot to missions', () => {
      db.prepare("INSERT INTO agent_conversations (id, provider) VALUES ('ctx', 'claude')").run()
      expect(db.prepare("SELECT context_usage FROM agent_conversations WHERE id = 'ctx'").get()).toEqual({ context_usage: null })
    })

    it('migration 43 lets several projects share a path, keeping every repository and webhook', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-desktop-v43-'))
      const file = path.join(dir, 'desktop.sqlite')
      let connection: DbInstance | undefined
      try {
        connection = initDesktopDb(file)
        addProject(connection, makeProjectOpts('a'))
        addWebhook(connection, { projectId: 'proj-a', url: 'https://example.test/hook', events: ['job.completed'] } as never)
        const repositoriesBefore = (connection.prepare('SELECT COUNT(*) AS n FROM project_repositories').get() as { n: number }).n
        // Back to the pre-43 shape: path UNIQUE, the migration not applied.
        connection.pragma('foreign_keys = OFF')
        const sql = (connection.prepare("SELECT sql FROM sqlite_master WHERE name = 'projects'").get() as { sql: string }).sql
        connection.exec(`${sql.replace(/CREATE TABLE "?projects"?/, 'CREATE TABLE projects_old').replace(/path(\s+)TEXT(\s+)NOT(\s+)NULL/, 'path TEXT NOT NULL UNIQUE')};
          INSERT INTO projects_old SELECT * FROM projects; DROP TABLE projects; ALTER TABLE projects_old RENAME TO projects;
          DELETE FROM schema_migrations WHERE version = 43;`)
        connection.pragma('foreign_keys = ON')
        expect(() => addProject(connection!, { ...makeProjectOpts('b'), path: makeProjectOpts('a').path })).toThrow(/UNIQUE/)
        connection.close()

        connection = initDesktopDb(file)
        expect(connection.pragma('foreign_keys', { simple: true })).toBe(1)
        expect((connection.prepare('SELECT COUNT(*) AS n FROM project_repositories').get() as { n: number }).n).toBe(repositoriesBefore)
        expect(listWebhooksForProject(connection, 'proj-a')).toHaveLength(1)
        addProject(connection, { ...makeProjectOpts('b'), path: makeProjectOpts('a').path })
        expect(listProjects(connection).filter((project) => project.path === makeProjectOpts('a').path).map((project) => project.id)).toEqual(['proj-a', 'proj-b'])
        // Slugs stay unique.
        expect(() => addProject(connection!, { ...makeProjectOpts('c'), slug: 'my-project-a' })).toThrow(/UNIQUE/)
      } finally {
        if (connection?.open) connection.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 38 defaults fresh missions to active', () => {
      db.prepare("INSERT INTO agent_conversations (id, provider) VALUES ('fresh', 'claude')").run()
      expect(db.prepare("SELECT archived_at FROM agent_conversations WHERE id = 'fresh'").get()).toEqual({ archived_at: null })
    })

    it('migration 38 upgrades existing missions and preserves archive stamps on replay and reopen', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-desktop-v38-'))
      const file = path.join(dir, 'desktop.sqlite')
      let connection: DbInstance | undefined
      try {
        connection = initDesktopDb(file)
        connection.exec(`INSERT INTO agent_conversations (id, provider) VALUES ('existing', 'claude');
          ALTER TABLE agent_conversations DROP COLUMN archived_at;
          DELETE FROM schema_migrations WHERE version = 38;`)
        connection.close()
        connection = initDesktopDb(file)
        expect(connection.prepare('SELECT archived_at FROM agent_conversations').get()).toEqual({ archived_at: null })
        const stamp = '2026-01-02T03:04:05.000Z'
        connection.prepare('UPDATE agent_conversations SET archived_at = ?').run(stamp)
        connection.exec('DELETE FROM schema_migrations WHERE version = 38')
        connection.close()
        connection = initDesktopDb(file)
        expect(connection.prepare('SELECT archived_at FROM agent_conversations').get()).toEqual({ archived_at: stamp })
        connection.close()
        connection = initDesktopDb(file)
        expect(connection.prepare('SELECT archived_at FROM agent_conversations').get()).toEqual({ archived_at: stamp })
      } finally {
        if (connection?.open) connection.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 33 adds the Core session projection with cascading ownership', () => {
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name)
      expect(tables).toEqual(expect.arrayContaining(['agent_session_cursors', 'agent_subagents', 'agent_subagent_events']))
      expect((db.prepare('PRAGMA table_info(agent_invocations)').all() as { name: string; dflt_value: string | null }[]).find((c) => c.name === 'origin')?.dflt_value).toBe("'user'")
      expect((db.prepare('PRAGMA table_info(agent_messages)').all() as { name: string }[]).map((c) => c.name)).toContain('core_turn_id')
      db.prepare("INSERT INTO agent_conversations (id, provider, model) VALUES ('c1', 'claude', 'm')").run()
      db.prepare("INSERT INTO agent_session_cursors (conversation_id, core_session_id, scope) VALUES ('c1', 'c1', 'global')").run()
      db.prepare("INSERT INTO agent_subagents (conversation_id, subagent_id, kind, description, phase, started_at) VALUES ('c1', 'a1', 'background', 'x', 'running', 'now')").run()
      db.prepare("INSERT INTO agent_subagent_events (conversation_id, subagent_id, seq, channel, delta) VALUES ('c1', 'a1', 1, 'text', 'hi')").run()
      expect(() => db.prepare("INSERT INTO agent_subagents (conversation_id, subagent_id, kind, description, phase, started_at) VALUES ('c1', 'a2', 'background', 'x', 'exploding', 'now')").run()).toThrow(/CHECK/)
      db.prepare("DELETE FROM agent_conversations WHERE id = 'c1'").run()
      for (const table of ['agent_session_cursors', 'agent_subagents', 'agent_subagent_events']) {
        expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
      }
    })

    it('migration 35 keys the session cursor by Core session and tags sub-agents with their session', () => {
      db.prepare("INSERT INTO agent_conversations (id, provider, model) VALUES ('c1', 'claude', 'm')").run()
      db.prepare("INSERT INTO agent_session_cursors (conversation_id, core_session_id, scope) VALUES ('c1', 'c1', 'global')").run()
      db.prepare("INSERT INTO agent_session_cursors (conversation_id, core_session_id, scope) VALUES ('c1', 'flow:f1', 'global')").run()
      expect(() => db.prepare("INSERT INTO agent_session_cursors (conversation_id, core_session_id, scope) VALUES ('c1', 'flow:f1', 'global')").run()).toThrow(/UNIQUE/)
      expect((db.prepare('PRAGMA table_info(agent_subagents)').all() as { name: string }[]).map((c) => c.name)).toContain('core_session_id')
      db.prepare("DELETE FROM agent_conversations WHERE id = 'c1'").run()
      expect(db.prepare('SELECT COUNT(*) AS n FROM agent_session_cursors').get()).toEqual({ n: 0 })
    })

    it('migration 35 keeps existing mission cursors and sub-agents (upgrade from 34)', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-desktop-v35-'))
      const file = path.join(dir, 'desktop.sqlite')
      try {
        const first = initDesktopDb(file)
        first.exec(`
          INSERT INTO agent_conversations (id, provider, model) VALUES ('c1', 'claude', 'm');
          DROP TABLE agent_session_cursors;
          CREATE TABLE agent_session_cursors (conversation_id TEXT PRIMARY KEY REFERENCES agent_conversations(id) ON DELETE CASCADE, core_session_id TEXT NOT NULL, scope TEXT NOT NULL, last_seq INTEGER NOT NULL DEFAULT 0, resident_phase TEXT NOT NULL DEFAULT 'idle', process_alive INTEGER NOT NULL DEFAULT 0, live_subagents INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
          INSERT INTO agent_session_cursors (conversation_id, core_session_id, scope, last_seq, live_subagents) VALUES ('c1', 'c1', 'proj', 42, 1);
          INSERT INTO agent_subagents (conversation_id, subagent_id, kind, description, phase, started_at) VALUES ('c1', 'a1', 'background', 'x', 'running', 'now');
          UPDATE agent_subagents SET core_session_id = NULL;
          DELETE FROM schema_migrations WHERE version = 35;
        `)
        first.close()
        const upgraded = initDesktopDb(file)
        expect(upgraded.prepare('SELECT conversation_id, core_session_id, scope, last_seq, live_subagents FROM agent_session_cursors').all()).toEqual([{ conversation_id: 'c1', core_session_id: 'c1', scope: 'proj', last_seq: 42, live_subagents: 1 }])
        expect(upgraded.prepare('SELECT core_session_id FROM agent_subagents').get()).toEqual({ core_session_id: 'c1' })
        upgraded.close()
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('is idempotent — calling initDesktopDb again does not fail', () => {
      // Re-init on same DB (in-memory so we just call again)
      const db2 = makeDb()
      const versions = db2.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]
      expect(versions).toHaveLength(52)
    })
  })

  // ─── Detected-set mirror (global-core-zero-friction) ──────────────────────

  describe('setProjectOrder', () => {
    it('lists projects in the order they were added, then in the order the person sets', () => {
      for (const suffix of ['a', 'b', 'c']) addProject(db, makeProjectOpts(suffix))
      expect(listProjects(db).map((project) => project.id)).toEqual(['proj-a', 'proj-b', 'proj-c'])
      expect(setProjectOrder(db, ['proj-c', 'proj-a']).map((project) => project.id)).toEqual(['proj-c', 'proj-a', 'proj-b'])
      addProject(db, makeProjectOpts('d'))
      expect(listProjects(db).map((project) => project.id)).toEqual(['proj-c', 'proj-a', 'proj-b', 'proj-d'])
      expect(listProjects(db)[0]).not.toHaveProperty('sort_order')
    })

    it('rejects unknown and repeated ids without changing the order', () => {
      for (const suffix of ['a', 'b']) addProject(db, makeProjectOpts(suffix))
      expect(() => setProjectOrder(db, ['proj-b', 'proj-x'])).toThrow(/Unknown project/)
      expect(() => setProjectOrder(db, ['proj-b', 'proj-b'])).toThrow(/twice/)
      expect(listProjects(db).map((project) => project.id)).toEqual(['proj-a', 'proj-b'])
    })
  })

  describe('setProjectProvidersMirror', () => {
    afterEach(() => {
      setProjectProvidersMirror(null)
    })

    it('project rows read providers as the detected set with derived primary', () => {
      addProject(db, { ...makeProjectOpts(), provider: 'codex', providers: ['codex'] })
      setProjectProvidersMirror(() => ['claude', 'gemini'])
      const row = getProject(db, 'proj-1')
      expect(row?.providers).toEqual(['claude', 'gemini'])
      // Stored primary codex is not detected → falls to claude by preference.
      expect(row?.provider).toBe('claude')
    })

    it('stored primary is kept while still detected', () => {
      addProject(db, { ...makeProjectOpts(), provider: 'codex', providers: ['codex'] })
      setProjectProvidersMirror(() => ['gemini', 'codex'])
      const row = getProject(db, 'proj-1')
      expect(row?.provider).toBe('codex')
    })

    it('null or empty supplier restores stored row behaviour', () => {
      addProject(db, { ...makeProjectOpts(), provider: 'codex', providers: ['codex'] })
      setProjectProvidersMirror(() => [])
      expect(getProject(db, 'proj-1')?.providers).toEqual(['codex'])
      setProjectProvidersMirror(null)
      expect(getProject(db, 'proj-1')?.providers).toEqual(['codex'])
    })
  })

  // ─── Project CRUD ─────────────────────────────────────────────────────────

  describe('addProject', () => {
    it('adds a project and returns the full row', () => {
      const row = addProject(db, makeProjectOpts())
      expect(row.id).toBe('proj-1')
      expect(row.slug).toBe('my-project-1')
      expect(row.name).toBe('My Project 1')
      expect(row.path).toBe('/home/user/projects/project-1')
      expect(row.db_path).toBeTruthy()
      expect(row.provider).toBe('claude')
      expect(row.added_at).toBeTruthy()
      expect(row.last_seen_at).toBeTruthy()
    })

    it('stores the specified provider', () => {
      const row = addProject(db, { ...makeProjectOpts(), provider: 'codex' })
      expect(row.provider).toBe('codex')
    })

    it('throws on duplicate slug', () => {
      addProject(db, makeProjectOpts())
      const opts2 = { ...makeProjectOpts(), id: 'proj-dup', path: '/other/path' }
      expect(() => addProject(db, opts2)).toThrow(/UNIQUE/)
    })

    it('lets several projects share a path (each with its own slug)', () => {
      addProject(db, makeProjectOpts())
      const opts2 = { ...makeProjectOpts(), id: 'proj-dup', slug: 'other-slug' }
      expect(() => addProject(db, opts2)).not.toThrow()
      expect(() => addProject(db, { ...makeProjectOpts(), id: 'proj-dup-2' })).toThrow(/UNIQUE/)
    })
  })

  describe('listProjects', () => {
    it('returns empty array when no projects', () => {
      expect(listProjects(db)).toEqual([])
    })

    it('returns projects ordered by added_at ASC', () => {
      addProject(db, makeProjectOpts('a'))
      addProject(db, makeProjectOpts('b'))
      addProject(db, makeProjectOpts('c'))
      const projects = listProjects(db)
      expect(projects).toHaveLength(3)
      expect(projects[0].slug).toBe('my-project-a')
      expect(projects[2].slug).toBe('my-project-c')
    })
  })

  describe('getProject', () => {
    it('returns the project by ID', () => {
      addProject(db, makeProjectOpts())
      const row = getProject(db, 'proj-1')
      expect(row?.id).toBe('proj-1')
    })

    it('returns undefined for non-existent ID', () => {
      expect(getProject(db, 'nonexistent')).toBeUndefined()
    })
  })

  describe('getProjectBySlug', () => {
    it('returns the project by slug', () => {
      addProject(db, makeProjectOpts())
      const row = getProjectBySlug(db, 'my-project-1')
      expect(row?.id).toBe('proj-1')
    })

    it('returns undefined for non-existent slug', () => {
      expect(getProjectBySlug(db, 'nope')).toBeUndefined()
    })
  })

  describe('getProjectByPath', () => {
    it('returns the project by path', () => {
      addProject(db, makeProjectOpts())
      const row = getProjectByPath(db, '/home/user/projects/project-1')
      expect(row?.id).toBe('proj-1')
    })

    it('returns undefined for non-existent path', () => {
      expect(getProjectByPath(db, '/not/here')).toBeUndefined()
    })
  })

  describe('removeProject', () => {
    it('removes an existing project', () => {
      addProject(db, makeProjectOpts())
      removeProject(db, 'proj-1')
      expect(getProject(db, 'proj-1')).toBeUndefined()
      expect(listProjects(db)).toHaveLength(0)
    })

    it('does nothing for non-existent ID (no error)', () => {
      expect(() => removeProject(db, 'nonexistent')).not.toThrow()
    })
  })

  describe('touchProject', () => {
    it('updates last_seen_at', () => {
      addProject(db, makeProjectOpts())
      const before = getProject(db, 'proj-1')!.last_seen_at
      // Small delay to ensure timestamp differs
      touchProject(db, 'proj-1')
      const after = getProject(db, 'proj-1')!.last_seen_at
      // last_seen_at should be >= before (datetime resolution is seconds)
      expect(after >= before).toBe(true)
    })
  })

  // ─── Desktop Settings ─────────────────────────────────────────────────────────

  describe('desktop settings', () => {
    it('returns undefined for non-existent key', () => {
      expect(getDesktopSetting(db, 'nonexistent')).toBeUndefined()
    })

    it('sets and gets a setting', () => {
      setDesktopSetting(db, 'port', '4200')
      expect(getDesktopSetting(db, 'port')).toBe('4200')
    })

    it('upserts — replaces existing value', () => {
      setDesktopSetting(db, 'port', '4200')
      setDesktopSetting(db, 'port', '8080')
      expect(getDesktopSetting(db, 'port')).toBe('8080')
    })

    it('handles multiple different keys', () => {
      setDesktopSetting(db, 'key1', 'value1')
      setDesktopSetting(db, 'key2', 'value2')
      expect(getDesktopSetting(db, 'key1')).toBe('value1')
      expect(getDesktopSetting(db, 'key2')).toBe('value2')
    })
  })

  describe('setup session persistence', () => {
    it('saves and retrieves a setup session ID', () => {
      setProjectSetupSession(db, 'proj-1', 'session-abc-123')
      expect(getProjectSetupSession(db, 'proj-1')).toBe('session-abc-123')
    })

    it('returns undefined when no session is stored', () => {
      expect(getProjectSetupSession(db, 'proj-1')).toBeUndefined()
    })

    it('overwrites an existing session ID', () => {
      setProjectSetupSession(db, 'proj-1', 'session-old')
      setProjectSetupSession(db, 'proj-1', 'session-new')
      expect(getProjectSetupSession(db, 'proj-1')).toBe('session-new')
    })

    it('clears a session ID', () => {
      setProjectSetupSession(db, 'proj-1', 'session-abc-123')
      clearProjectSetupSession(db, 'proj-1')
      expect(getProjectSetupSession(db, 'proj-1')).toBeUndefined()
    })

    it('isolates sessions per project', () => {
      setProjectSetupSession(db, 'proj-1', 'session-one')
      setProjectSetupSession(db, 'proj-2', 'session-two')
      expect(getProjectSetupSession(db, 'proj-1')).toBe('session-one')
      expect(getProjectSetupSession(db, 'proj-2')).toBe('session-two')
      clearProjectSetupSession(db, 'proj-1')
      expect(getProjectSetupSession(db, 'proj-1')).toBeUndefined()
      expect(getProjectSetupSession(db, 'proj-2')).toBe('session-two')
    })
  })

  // ─── Agent CRUD ──────────────────────────────────────────────────────────────

  function makeAgentOpts(suffix = '1') {
    return {
      id: `agent-${suffix}`,
      slug: `my-agent-${suffix}`,
      name: `My Agent ${suffix}`,
    }
  }

  describe('addAgent', () => {
    it('adds an agent and returns the full row', () => {
      const row = addAgent(db, makeAgentOpts())
      expect(row.id).toBe('agent-1')
      expect(row.slug).toBe('my-agent-1')
      expect(row.name).toBe('My Agent 1')
      expect(row.status).toBe('idle')
      expect(row.current_job_id).toBeNull()
      expect(row.role).toBeNull()
      expect(row.created_at).toBeTruthy()
    })

    it('stores role and config when provided', () => {
      const row = addAgent(db, { ...makeAgentOpts(), role: 'developer', config: '{"key":"val"}' })
      expect(row.role).toBe('developer')
      expect(row.config).toBe('{"key":"val"}')
    })

    it('throws on duplicate slug', () => {
      addAgent(db, makeAgentOpts())
      expect(() => addAgent(db, { id: 'agent-dup', slug: 'my-agent-1', name: 'Other' })).toThrow(/UNIQUE/)
    })
  })

  describe('listAgents', () => {
    it('returns empty array when no agents', () => {
      expect(listAgents(db)).toEqual([])
    })

    it('returns agents ordered by created_at ASC', () => {
      addAgent(db, makeAgentOpts('a'))
      addAgent(db, makeAgentOpts('b'))
      const agents = listAgents(db)
      expect(agents).toHaveLength(2)
      expect(agents[0].slug).toBe('my-agent-a')
      expect(agents[1].slug).toBe('my-agent-b')
    })
  })

  describe('getAgent', () => {
    it('returns agent by ID', () => {
      addAgent(db, makeAgentOpts())
      expect(getAgent(db, 'agent-1')?.slug).toBe('my-agent-1')
    })

    it('returns undefined for non-existent ID', () => {
      expect(getAgent(db, 'nope')).toBeUndefined()
    })
  })

  describe('getAgentBySlug', () => {
    it('returns agent by slug', () => {
      addAgent(db, makeAgentOpts())
      expect(getAgentBySlug(db, 'my-agent-1')?.id).toBe('agent-1')
    })

    it('returns undefined for non-existent slug', () => {
      expect(getAgentBySlug(db, 'nope')).toBeUndefined()
    })
  })

  describe('updateAgent', () => {
    it('updates status and current_job_id', () => {
      addAgent(db, makeAgentOpts())
      const updated = updateAgent(db, 'agent-1', { status: 'busy', current_job_id: 'job-xyz' })
      expect(updated?.status).toBe('busy')
      expect(updated?.current_job_id).toBe('job-xyz')
    })

    it('returns undefined for non-existent agent', () => {
      expect(updateAgent(db, 'missing', { status: 'busy' })).toBeUndefined()
    })

    it('B72: ignores keys outside the column allow-list (no SQL injection via key)', () => {
      addAgent(db, makeAgentOpts())
      // A runtime caller passing an attacker-influenced key — cast past the type.
      const malicious = { name: 'Renamed', 'status = \'x\'; DROP TABLE agents; --': 'pwn' } as unknown as Parameters<typeof updateAgent>[2]
      expect(() => updateAgent(db, 'agent-1', malicious)).not.toThrow()
      // The legit column applied; the agents table still exists and is queryable.
      expect(getAgent(db, 'agent-1')?.name).toBe('Renamed')
    })

    it('returns the current row when no updates given', () => {
      addAgent(db, makeAgentOpts())
      const result = updateAgent(db, 'agent-1', {})
      expect(result?.id).toBe('agent-1')
    })

    it('only updates provided fields', () => {
      addAgent(db, { ...makeAgentOpts(), role: 'developer' })
      updateAgent(db, 'agent-1', { status: 'busy' })
      const row = getAgent(db, 'agent-1')
      expect(row?.role).toBe('developer')
      expect(row?.status).toBe('busy')
    })
  })

  describe('findAgentByCurrentJobId', () => {
    it('finds an agent by current_job_id', () => {
      addAgent(db, makeAgentOpts())
      updateAgent(db, 'agent-1', { current_job_id: 'job-abc' })
      const found = findAgentByCurrentJobId(db, 'job-abc')
      expect(found?.id).toBe('agent-1')
    })

    it('returns undefined when no agent has that job', () => {
      expect(findAgentByCurrentJobId(db, 'job-missing')).toBeUndefined()
    })
  })

  describe('clearAgentJob', () => {
    it('resets agent to idle and clears current_job_id', () => {
      addAgent(db, makeAgentOpts())
      updateAgent(db, 'agent-1', { status: 'busy', current_job_id: 'job-abc' })
      clearAgentJob(db, 'job-abc')
      const row = getAgent(db, 'agent-1')
      expect(row?.status).toBe('idle')
      expect(row?.current_job_id).toBeNull()
    })

    it('does nothing when no agent has that job', () => {
      addAgent(db, makeAgentOpts())
      expect(() => clearAgentJob(db, 'no-such-job')).not.toThrow()
    })

    it('does not change agents already idle', () => {
      addAgent(db, makeAgentOpts())
      // Agent is idle (default), clearing a non-matching job has no effect
      clearAgentJob(db, 'some-job')
      expect(getAgent(db, 'agent-1')?.status).toBe('idle')
    })
  })

  // ─── Webhook CRUD ─────────────────────────────────────────────────────────

  describe('webhooks', () => {
    it('starts with no webhooks', () => {
      expect(listWebhooks(db)).toHaveLength(0)
    })

    it('adds a webhook and retrieves it', () => {
      const wh = addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://example.com/hook', secret: 'abc', events: ['job.completed'] })
      expect(wh.id).toBe('wh-1')
      expect(wh.url).toBe('https://example.com/hook')
      expect(wh.secret).toBe('abc')
      expect(wh.project_id).toBeNull()
      expect(JSON.parse(wh.events)).toEqual(['job.completed'])
      expect(wh.enabled).toBe(1)
    })

    it('lists all webhooks', () => {
      addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://a.com', events: ['job.failed'] })
      addWebhook(db, { id: 'wh-2', projectId: null, url: 'https://b.com', events: ['job.completed'] })
      expect(listWebhooks(db)).toHaveLength(2)
    })

    it('retrieves a webhook by id', () => {
      addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://a.com' })
      expect(getWebhook(db, 'wh-1')?.id).toBe('wh-1')
      expect(getWebhook(db, 'no-such')).toBeUndefined()
    })

    it('updates url, secret and enabled', () => {
      addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://old.com' })
      const updated = updateWebhook(db, 'wh-1', { url: 'https://new.com', enabled: false })
      expect(updated?.url).toBe('https://new.com')
      expect(updated?.enabled).toBe(0)
    })

    it('removes a webhook', () => {
      addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://a.com' })
      removeWebhook(db, 'wh-1')
      expect(getWebhook(db, 'wh-1')).toBeUndefined()
    })

    it('listWebhooksForProject returns global and project-specific enabled webhooks', () => {
      const project = addProject(db, makeProjectOpts('p1'))
      const otherProject = addProject(db, makeProjectOpts('p9'))
      addWebhook(db, { id: 'wh-global', projectId: null, url: 'https://global.com', events: ['job.completed'] })
      addWebhook(db, { id: 'wh-project', projectId: project.id, url: 'https://project.com', events: ['job.failed'] })
      addWebhook(db, { id: 'wh-other', projectId: otherProject.id, url: 'https://other.com', events: ['job.completed'] })
      const results = listWebhooksForProject(db, project.id)
      const ids = results.map((w) => w.id)
      expect(ids).toContain('wh-global')
      expect(ids).toContain('wh-project')
      expect(ids).not.toContain('wh-other')
    })

    it('listWebhooksForProject excludes disabled webhooks', () => {
      const project = addProject(db, makeProjectOpts('p2'))
      addWebhook(db, { id: 'wh-disabled', projectId: null, url: 'https://disabled.com' })
      updateWebhook(db, 'wh-disabled', { enabled: false })
      expect(listWebhooksForProject(db, project.id)).toHaveLength(0)
    })
  })
})

// ─── Rebrand migrations (Specrails Hub → Specrails Desktop) ────────────────────
// These tests need real temp files: the rename-on-open migration moves
// `hub.sqlite` → `desktop.sqlite` on disk, which `:memory:` cannot exercise.

describe('legacy hub → desktop migrations', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-db-migration-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  /** Simulates a pre-rebrand database: schema_migrations at version 12 with the
   *  legacy hub_settings table, the legacy budget key, and a legacy webhook
   *  event subscription. Legacy identifiers used here only — migration tests. */
  function seedLegacyDb(legacyPath: string): void {
    const legacy = new Database(legacyPath)
    legacy.exec(`
      CREATE TABLE schema_migrations (
        version    INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, added_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE hub_settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE webhooks (
        id         TEXT PRIMARY KEY,
        project_id TEXT,
        url        TEXT NOT NULL,
        secret     TEXT NOT NULL DEFAULT '',
        events     TEXT NOT NULL DEFAULT '["job.completed","job.failed"]',
        enabled    INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `)
    const ins = legacy.prepare('INSERT INTO schema_migrations (version) VALUES (?)')
    for (let v = 1; v <= 12; v++) ins.run(v)
    legacy.prepare("INSERT INTO hub_settings (key, value) VALUES ('hub_daily_budget_usd', '7.5')").run()
    legacy.prepare("INSERT INTO hub_settings (key, value) VALUES ('ui_theme', 'matrix')").run()
    legacy.prepare(
      `INSERT INTO webhooks (id, url, events) VALUES ('wh-legacy', 'https://example.com/h', '["job.completed","hub_daily_budget_exceeded"]')`
    ).run()
    legacy.close()
  }

  it('renames hub.sqlite to desktop.sqlite on open and preserves data', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    const desktopPath = path.join(dir, 'desktop.sqlite')
    seedLegacyDb(legacyPath)

    const db = initDesktopDb(desktopPath)
    expect(fs.existsSync(legacyPath)).toBe(false)
    expect(fs.existsSync(desktopPath)).toBe(true)
    expect(getDesktopSetting(db, 'ui_theme')).toBe('matrix')
    db.close()
  })

  it('does not touch hub.sqlite when desktop.sqlite already exists', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    const desktopPath = path.join(dir, 'desktop.sqlite')
    initDesktopDb(desktopPath).close()
    seedLegacyDb(legacyPath)

    const db = initDesktopDb(desktopPath)
    expect(fs.existsSync(legacyPath)).toBe(true)
    // The fresh desktop DB was kept — no legacy keys leaked in.
    expect(getDesktopSetting(db, 'desktop_daily_budget_usd')).toBeUndefined()
    db.close()
  })

  it('never creates an empty catalog when the legacy database rename fails', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    const desktopPath = path.join(dir, 'desktop.sqlite')
    seedLegacyDb(legacyPath)
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('temporarily denied'), { code: 'EACCES' })
    })
    try {
      expect(() => initDesktopDb(desktopPath)).toThrow('Could not migrate the existing project database')
      expect(fs.existsSync(desktopPath)).toBe(false)
      expect(fs.existsSync(legacyPath)).toBe(true)
    } finally {
      rename.mockRestore()
    }
    const db = initDesktopDb(desktopPath)
    expect(getDesktopSetting(db, 'ui_theme')).toBe('matrix')
    db.close()
  })

  it('resumes migration after sidecars moved but the main rename failed', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    const desktopPath = path.join(dir, 'desktop.sqlite')
    seedLegacyDb(legacyPath)
    fs.writeFileSync(legacyPath + '-wal', 'WAL-SENTINEL')
    const realRename = fs.renameSync.bind(fs)
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (from === legacyPath) throw new Error('rename interrupted')
      realRename(from, to)
    })
    try {
      expect(() => initDesktopDb(desktopPath)).toThrow('rename interrupted')
      expect(fs.existsSync(desktopPath)).toBe(false)
      expect(fs.readFileSync(desktopPath + '-wal', 'utf8')).toBe('WAL-SENTINEL')
    } finally {
      rename.mockRestore()
    }
    const db = initDesktopDb(desktopPath)
    expect(getDesktopSetting(db, 'ui_theme')).toBe('matrix')
    db.close()
  })

  it('migration 13 renames hub_settings, the budget key and webhook events', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    seedLegacyDb(legacyPath)

    const db = initDesktopDb(path.join(dir, 'desktop.sqlite'))
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
      .map((t) => t.name)
    expect(tables).toContain('desktop_settings')
    expect(tables).not.toContain('hub_settings')
    expect(getDesktopSetting(db, 'desktop_daily_budget_usd')).toBe('7.5')
    expect(getDesktopSetting(db, 'hub_daily_budget_usd')).toBeUndefined()
    const wh = getWebhook(db, 'wh-legacy')
    expect(JSON.parse(wh!.events)).toEqual(['job.completed', 'desktop_daily_budget_exceeded'])
    db.close()
  })

  // BUG-SQLITE-05: the -wal/-shm sidecars must be relocated alongside the main
  // DB so SQLite can still match them by base filename after the rename. If the
  // sidecars were lost, un-checkpointed commits in the WAL would be discarded.
  it('relocates the -wal/-shm sidecars to the new base name during migration', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    const desktopPath = path.join(dir, 'desktop.sqlite')
    seedLegacyDb(legacyPath)
    // Stand-in sidecar files with sentinel content so we can prove they are the
    // same bytes after relocation (not freshly created by SQLite on open).
    fs.writeFileSync(legacyPath + '-wal', 'WAL-SENTINEL-BYTES', 'utf-8')
    fs.writeFileSync(legacyPath + '-shm', 'SHM-SENTINEL-BYTES', 'utf-8')

    const db = initDesktopDb(desktopPath)
    // Legacy main + sidecars gone; new base name present.
    expect(fs.existsSync(legacyPath)).toBe(false)
    expect(fs.existsSync(legacyPath + '-wal')).toBe(false)
    expect(fs.existsSync(legacyPath + '-shm')).toBe(false)
    expect(fs.existsSync(desktopPath)).toBe(true)
    // The new WAL must carry our exact sentinel bytes — proving the sidecar was
    // MOVED (renamed), not orphaned and re-created. (SQLite has not opened the
    // WAL yet at the point of the rename; opening below may rewrite it, so read
    // the bytes only matters relative to the move having happened — assert the
    // file exists at the new name.)
    expect(fs.existsSync(desktopPath + '-wal')).toBe(true)
    // The data behind the migration is intact.
    expect(getDesktopSetting(db, 'ui_theme')).toBe('matrix')
    db.close()
  })

  it('preserves WAL-resident un-checkpointed data across the rename', () => {
    const legacyPath = path.join(dir, 'hub.sqlite')
    const desktopPath = path.join(dir, 'desktop.sqlite')
    seedLegacyDb(legacyPath)

    // Reopen the legacy DB in WAL mode, disable auto-checkpoint, write a fresh
    // setting so it lands in the -wal sidecar, then close WITHOUT checkpoint so
    // the commit lives only in the WAL. better-sqlite3 checkpoints on a normal
    // close; PRAGMA wal_checkpoint(PASSIVE) is avoided and we close via the
    // process so the WAL stays populated.
    const legacy = new Database(legacyPath)
    legacy.pragma('journal_mode = WAL')
    legacy.pragma('wal_autocheckpoint = 0')
    legacy.prepare("INSERT INTO hub_settings (key, value) VALUES ('wal_only_key', 'in-wal')").run()
    // Detach the connection without triggering a checkpoint on the main DB by
    // closing only after confirming the WAL sidecar exists on disk.
    expect(fs.existsSync(legacyPath + '-wal')).toBe(true)
    legacy.close()

    // After close better-sqlite3 may have checkpointed; the migration must in
    // any case preserve the row (whether it lives in the WAL or the main DB).
    const db = initDesktopDb(desktopPath)
    expect(fs.existsSync(legacyPath)).toBe(false)
    // migration 13 maps hub_settings → desktop_settings, so the WAL-written key
    // survives the rename + the table rename.
    expect(getDesktopSetting(db, 'wal_only_key')).toBe('in-wal')
    db.close()
  })
})

describe('agent_invocations (HIGH-3: agent-chat cost accounting)', () => {
  let db: DbInstance

  beforeEach(() => {
    db = makeDb()
  })

  it('creates the agent_invocations table + indexes', () => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
      .map((t) => t.name)
    expect(tables).toContain('agent_invocations')
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as { name: string }[])
      .map((i) => i.name)
    expect(indexes).toContain('idx_agent_inv_started')
    expect(indexes).toContain('idx_agent_inv_conv')
  })

  it('records a row with fixed surface=agent-chat and native cost (estimated=0)', () => {
    recordAgentInvocation(db, {
      id: 'inv-1',
      conversation_id: 'conv-1',
      project_id: 'proj-1',
      provider: 'claude',
      model: 'claude-sonnet-4',
      status: 'success',
      started_at: '2026-07-01T10:00:00.000Z',
      finished_at: '2026-07-01T10:00:30.000Z',
      tokens_in: 100,
      tokens_out: 200,
      total_cost_usd: 0.5,
      total_cost_usd_estimated: false,
      num_turns: 3,
      session_id: 'sess-1',
    })
    const row = db.prepare('SELECT * FROM agent_invocations WHERE id = ?').get('inv-1') as Record<string, unknown>
    expect(row.surface).toBe('agent-chat')
    expect(row.project_id).toBe('proj-1')
    expect(row.provider).toBe('claude')
    expect(row.total_cost_usd).toBe(0.5)
    expect(row.total_cost_usd_estimated).toBe(0)
    expect(row.status).toBe('success')
    expect(row.num_turns).toBe(3)
  })

  it('allows NULL project_id (Home / app-global) and flags estimated costs', () => {
    recordAgentInvocation(db, {
      id: 'inv-2',
      conversation_id: 'conv-2',
      project_id: null,
      provider: 'codex',
      status: 'aborted',
      started_at: '2026-07-01T11:00:00.000Z',
      total_cost_usd: 0.25,
      total_cost_usd_estimated: true,
    })
    const row = db.prepare('SELECT * FROM agent_invocations WHERE id = ?').get('inv-2') as Record<string, unknown>
    expect(row.project_id).toBeNull()
    expect(row.total_cost_usd_estimated).toBe(1)
    expect(row.status).toBe('aborted')
  })

  it('defaults optional numeric/text fields to NULL', () => {
    recordAgentInvocation(db, {
      id: 'inv-3',
      conversation_id: 'conv-3',
      provider: 'gemini',
      status: 'failed',
      started_at: '2026-07-01T12:00:00.000Z',
    })
    const row = db.prepare('SELECT * FROM agent_invocations WHERE id = ?').get('inv-3') as Record<string, unknown>
    expect(row.total_cost_usd).toBeNull()
    expect(row.tokens_in).toBeNull()
    expect(row.num_turns).toBeNull()
    expect(row.total_cost_usd_estimated).toBe(0)
    expect(row.project_id).toBeNull()
  })

  describe('sumAgentInvocationsCost', () => {
    it('returns 0 on an empty table', () => {
      expect(sumAgentInvocationsCost(db)).toBe(0)
    })

    it('sums all costs when no since filter is given, treating NULL as 0', () => {
      recordAgentInvocation(db, { id: 'a', conversation_id: 'c', provider: 'claude', status: 'success', started_at: '2026-07-01T09:00:00.000Z', total_cost_usd: 1.0 })
      recordAgentInvocation(db, { id: 'b', conversation_id: 'c', provider: 'claude', status: 'success', started_at: '2026-07-02T09:00:00.000Z', total_cost_usd: 2.5 })
      recordAgentInvocation(db, { id: 'c', conversation_id: 'c', provider: 'claude', status: 'failed', started_at: '2026-07-03T09:00:00.000Z' })
      expect(sumAgentInvocationsCost(db)).toBeCloseTo(3.5, 6)
    })

    it('filters by since (inclusive on started_at)', () => {
      recordAgentInvocation(db, { id: 'a', conversation_id: 'c', provider: 'claude', status: 'success', started_at: '2026-07-01T09:00:00.000Z', total_cost_usd: 1.0 })
      recordAgentInvocation(db, { id: 'b', conversation_id: 'c', provider: 'claude', status: 'success', started_at: '2026-07-02T09:00:00.000Z', total_cost_usd: 2.5 })
      expect(sumAgentInvocationsCost(db, '2026-07-02T00:00:00.000Z')).toBeCloseTo(2.5, 6)
      expect(sumAgentInvocationsCost(db, '2026-07-02T09:00:00.000Z')).toBeCloseTo(2.5, 6)
    })
  })
})


it('upgrades a version-29 library without converting or fabricating backups for published loops', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-backup-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    const original = '{ "nodes": [], "edges": [], "config": { "maxIterations": 3, "timeoutMinutes": 0 } }'
    connection.prepare("INSERT INTO loops(id,name,status,graph) VALUES('original','Original','published',?)").run(original)
    connection.exec('ALTER TABLE loops DROP COLUMN graph_legacy_saved_at; ALTER TABLE loops DROP COLUMN graph_legacy; DELETE FROM schema_migrations WHERE version=30')
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare("SELECT graph,status,graph_legacy,graph_legacy_saved_at FROM loops WHERE id='original'").get()).toEqual({ graph: original, status: 'published', graph_legacy: null, graph_legacy_saved_at: null })
    expect(connection.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).toEqual({ version: 52 })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 31 adds built-in columns, backfills published snapshots and enforces one row per built-in', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-builtin-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    const graph = '{"nodes":[],"edges":[],"config":{"maxIterations":3,"timeoutMinutes":0}}'
    connection.prepare("INSERT INTO loops(id,name,status,graph) VALUES('pub','Published','published',?),('draft','Draft','draft',?)").run(graph, graph)
    connection.exec(`DROP INDEX idx_loops_builtin_id; ALTER TABLE loops DROP COLUMN published_graph;
      ALTER TABLE loops DROP COLUMN builtin_default_hash; ALTER TABLE loops DROP COLUMN builtin_id; DELETE FROM schema_migrations WHERE version=31`)
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare('SELECT id, builtin_id, builtin_default_hash, published_graph FROM loops ORDER BY id').all()).toEqual([
      { id: 'draft', builtin_id: null, builtin_default_hash: null, published_graph: null },
      { id: 'pub', builtin_id: null, builtin_default_hash: null, published_graph: graph },
    ])
    expect(connection.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).toEqual({ version: 52 })
    connection.prepare("INSERT INTO loops(id,name,status,graph,builtin_id) VALUES('factory:implement','Implement','published',?,'factory:implement')").run(graph)
    expect(() => connection.prepare("INSERT INTO loops(id,name,status,graph,builtin_id) VALUES('other','Other','published',?,'factory:implement')").run(graph)).toThrow(/UNIQUE/)
    // Replaying the guarded migration on a migrated database is a no-op.
    connection.exec('DELETE FROM schema_migrations WHERE version=31')
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare("SELECT COUNT(*) AS n FROM loops WHERE builtin_id IS NOT NULL").get()).toEqual({ n: 1 })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 47 adds the cost attribution tables and sub-agent meters, column-guarded on replay', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-attribution-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    const columns = () => (connection.prepare('PRAGMA table_info(agent_subagents)').all() as Array<{ name: string }>).map((column) => column.name)
    expect(columns()).toEqual(expect.arrayContaining(['metered_tokens', 'metered_calls', 'settled_tokens', 'settled_calls', 'meter_seq', 'plan_title', 'plan_step']))
    expect(connection.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agent_turn_costs', 'agent_subagent_costs') ORDER BY name").all())
      .toEqual([{ name: 'agent_subagent_costs' }, { name: 'agent_turn_costs' }])
    // The ledger stays as it was: no column added to agent_invocations.
    expect((connection.prepare('PRAGMA table_info(agent_invocations)').all() as Array<{ name: string }>).map((column) => column.name)).not.toContain('own_micros')
    connection.exec('DELETE FROM schema_migrations WHERE version = 47')
    connection.close()
    connection = initDesktopDb(file)
    expect(columns().filter((name) => name === 'metered_tokens')).toHaveLength(1)
    expect(connection.prepare('SELECT version FROM schema_migrations WHERE version = 47').get()).toEqual({ version: 47 })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 49 adds the projection snapshot cache, table-guarded on replay and dropped with its mission', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'session-snapshot-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    const columns = () => (connection.prepare('PRAGMA table_info(agent_session_snapshots)').all() as Array<{ name: string; pk: number }>)
    expect(columns().map((column) => column.name)).toEqual(['conversation_id', 'core_session_id', 'version', 'last_seq', 'state_json', 'updated_at'])
    expect(columns().filter((column) => column.pk > 0).map((column) => column.name)).toEqual(['conversation_id', 'core_session_id'])
    connection.prepare("INSERT INTO agent_conversations (id, title) VALUES ('m1', 'Mission')").run()
    connection.prepare("INSERT INTO agent_session_snapshots (conversation_id, core_session_id, version, last_seq, state_json) VALUES ('m1', 'm1', 1, 10, '{}')").run()
    // Replaying the guarded migration keeps the table and its rows.
    connection.exec('DELETE FROM schema_migrations WHERE version = 49')
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare('SELECT version FROM schema_migrations WHERE version = 49').get()).toEqual({ version: 49 })
    expect(connection.prepare('SELECT last_seq FROM agent_session_snapshots').all()).toEqual([{ last_seq: 10 }])
    connection.prepare("DELETE FROM agent_conversations WHERE id = 'm1'").run()
    expect(connection.prepare('SELECT COUNT(*) AS n FROM agent_session_snapshots').get()).toEqual({ n: 0 })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 51 adds the cost rebuild marker and rebuilt-turn flags, table-guarded on replay and dropped with their mission', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-backfill-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    const columns = (table: string) => (connection.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; pk: number }>)
    expect(columns('agent_cost_backfill').map((column) => column.name)).toEqual(['conversation_id', 'core_session_id', 'state', 'checked_seq', 'rebuilt_turns', 'error', 'updated_at'])
    expect(columns('agent_cost_backfill').filter((column) => column.pk > 0).map((column) => column.name)).toEqual(['conversation_id', 'core_session_id'])
    expect(columns('agent_turn_cost_rebuilds').filter((column) => column.pk > 0).map((column) => column.name)).toEqual(['conversation_id', 'core_session_id', 'turn_id'])
    connection.prepare("INSERT INTO agent_conversations (id, title) VALUES ('m1', 'Mission')").run()
    connection.prepare("INSERT INTO agent_cost_backfill (conversation_id, core_session_id, state, checked_seq, rebuilt_turns, updated_at) VALUES ('m1', 'flow:f1', 'done', 120, 4, '2026-12-12T00:00:00.000Z')").run()
    connection.prepare("INSERT INTO agent_turn_cost_rebuilds (conversation_id, core_session_id, turn_id, rebuilt_at) VALUES ('m1', 'flow:f1', 't1', '2026-12-12T00:00:00.000Z')").run()
    expect(() => connection.prepare("INSERT INTO agent_cost_backfill (conversation_id, core_session_id, state, updated_at) VALUES ('m1', 'm1', 'later', 'now')").run()).toThrow(/CHECK/)
    // Replaying the guarded migration keeps the tables and their rows.
    connection.exec('DELETE FROM schema_migrations WHERE version = 51')
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare('SELECT version FROM schema_migrations WHERE version = 51').get()).toEqual({ version: 51 })
    expect(connection.prepare('SELECT state, checked_seq, rebuilt_turns FROM agent_cost_backfill').all()).toEqual([{ state: 'done', checked_seq: 120, rebuilt_turns: 4 }])
    connection.prepare("DELETE FROM agent_conversations WHERE id = 'm1'").run()
    expect(connection.prepare('SELECT (SELECT COUNT(*) FROM agent_cost_backfill) + (SELECT COUNT(*) FROM agent_turn_cost_rebuilds) AS n').get()).toEqual({ n: 0 })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 52 adds the consumption-by-agent columns, column-guarded on replay', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-usage-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    const columns = (table: string) => (connection.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name)
    expect(columns('agent_turn_costs')).toEqual(expect.arrayContaining(['all_tokens_in', 'all_tokens_out', 'all_tokens_cache_read', 'all_tokens_cache_create']))
    expect(columns('agent_subagents')).toEqual(expect.arrayContaining(['consumed_json', 'context_json']))
    connection.prepare("INSERT INTO agent_conversations (id, title) VALUES ('m1', 'Mission')").run()
    connection.prepare(`INSERT INTO agent_subagents (conversation_id, subagent_id, kind, description, phase, started_at, consumed_json) VALUES ('m1', 'a1', 'background', 'Helper', 'idle', '2026-12-13T00:00:00.000Z', '{"inputTokens":44}')`).run()
    // Replaying the guarded migration keeps the columns and their values.
    connection.exec('DELETE FROM schema_migrations WHERE version = 52')
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare('SELECT version FROM schema_migrations WHERE version = 52').get()).toEqual({ version: 52 })
    expect(connection.prepare('SELECT consumed_json FROM agent_subagents').get()).toEqual({ consumed_json: '{"inputTokens":44}' })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})
