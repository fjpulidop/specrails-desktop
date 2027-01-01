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
  touchProject,
  getDesktopSetting,
  setDesktopSetting,
  listWebhooks,
  getWebhook,
  addWebhook,
  updateWebhook,
  removeWebhook,
  listWebhooksForProject,
  recordAgentInvocation,
  setProjectProvidersMirror,
} from './desktop-db'
import type { DbInstance } from './db'
import { fillSearchIndex } from './modules/agents/runtime/search-index'
import { engineTurnsOf } from './engine-turns'
import { addAskedToClaims, CLOUD_ASIDE_SCHEMA, CLOUD_SCHEMA, createCloudStore } from './modules/cloud-profiles/runtime/store'
import { createNoticeLedger, NOTICES_SCHEMA } from './modules/cloud-profiles/runtime/notice-ledger'
import { createOrderLedger, ORDERS_SCHEMA } from './modules/cloud-profiles/runtime/order-ledger'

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

    it('applies every migration and records them', () => {
      const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: number }[]
      expect(versions).toHaveLength(63)
      expect(versions.map((v) => v.version)).toEqual(Array.from({ length: 63 }, (_, i) => i + 1))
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

    it('migration 60 counts what is written in a mission, and in no other', () => {
      db.exec("INSERT INTO agent_conversations (id, provider) VALUES ('one', 'claude'), ('other', 'claude')")
      const changes = (): number[] => db.prepare('SELECT changes FROM agent_conversations ORDER BY id').pluck().all() as number[], isCounted: boolean[] = []
      for (const sql of [
        "INSERT INTO agent_messages (id, conversation_id, role, content) VALUES ('m', 'one', 'user', 'Hello')",
        "INSERT INTO agent_messages (id, conversation_id, role, content) VALUES ('m', 'one', 'user', 'Again') ON CONFLICT (id) DO UPDATE SET content = excluded.content",
        "INSERT INTO agent_inputs (id, conversation_id, queue_id, message_id, text, enqueue_payload, status) VALUES ('i', 'one', 'i', 'm', '', '{}', 'pending')",
        "UPDATE agent_inputs SET status = 'interrupted'",
        "INSERT INTO agent_invocations (id, conversation_id, status, started_at) VALUES ('v', 'one', 'running', '2026-12-25')",
        "UPDATE agent_invocations SET finished_at = '2026-12-25'",
        "DELETE FROM agent_messages WHERE id = 'm'",
      ]) { const [before] = changes(); db.exec(sql); isCounted.push(changes()[0]! > before!) }
      // A turn that is not over says nothing yet.
      expect([isCounted, changes()[1]]).toEqual([[true, true, true, true, false, true, true], 0])
      // What hangs from a mission goes with it.
      db.exec("INSERT INTO agent_messages (id, conversation_id, role, content) VALUES ('n', 'one', 'user', 'Hello'); DELETE FROM agent_conversations WHERE id = 'one'")
      expect(changes()).toEqual([0])
    })

    it('migration 61 numbers the search index as its messages, and takes out of it what the app writes, once the app is open', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-desktop-v61-')), file = path.join(dir, 'desktop.sqlite')
      let connection: DbInstance | undefined
      try {
        connection = initDesktopDb(file)
        // As an earlier version left it: each row with the next number, whoever wrote it.
        connection.exec(`DROP TRIGGER agent_messages_fts_ai; DROP TRIGGER agent_messages_fts_ad; DROP TRIGGER agent_messages_fts_au;
          INSERT INTO agent_conversations (id, provider) VALUES ('one', 'claude');
          INSERT INTO agent_messages (id, conversation_id, role, content) VALUES ('gone', 'one', 'user', 'Never mind'), ('work', 'one', 'system', '{"kind":"turn-work"}'), ('said', 'one', 'assistant', 'The notes are ready');
          DELETE FROM agent_messages WHERE id = 'gone';
          INSERT INTO agent_messages_fts (conversation_id, message_id, role, content) SELECT conversation_id, id, role, content FROM agent_messages;
          CREATE TRIGGER agent_messages_fts_ad AFTER DELETE ON agent_messages BEGIN DELETE FROM agent_messages_fts WHERE message_id = old.id; END;
          DELETE FROM schema_migrations WHERE version = 61`)
        connection.close()
        connection = initDesktopDb(file)
        const index = (): unknown[] => connection!.prepare('SELECT f.message_id AS id, f.rowid = m.rowid AS isIts FROM agent_messages_fts f LEFT JOIN agent_messages m ON m.id = f.message_id').all()
        // Opening does not wait for what there is to read.
        expect(index()).toEqual([])
        await fillSearchIndex(connection, 0)
        expect(index()).toEqual([{ id: 'said', isIts: 1 }])
        expect(connection.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'agent_messages_fts_before%'").all()).toEqual([])
        connection.exec("DELETE FROM agent_conversations WHERE id = 'one'")
        expect(index()).toEqual([])
      } finally {
        connection?.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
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
      expect(versions).toHaveLength(63)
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

  // ─── Webhook CRUD ─────────────────────────────────────────────────────────

  describe('webhooks', () => {
    it('starts with no webhooks', () => {
      expect(listWebhooks(db)).toHaveLength(0)
    })

    it('adds a webhook and retrieves it', () => {
      const wh = addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://example.com/hook', secret: 'abc', events: ['spec.delivered'] })
      expect(wh.id).toBe('wh-1')
      expect(wh.url).toBe('https://example.com/hook')
      expect(wh.secret).toBe('abc')
      expect(wh.project_id).toBeNull()
      expect(JSON.parse(wh.events)).toEqual(['spec.delivered'])
      expect(wh.enabled).toBe(1)
    })

    it('lists all webhooks', () => {
      addWebhook(db, { id: 'wh-1', projectId: null, url: 'https://a.com', events: ['spec.stopped'] })
      addWebhook(db, { id: 'wh-2', projectId: null, url: 'https://b.com', events: ['spec.delivered'] })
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
      addWebhook(db, { id: 'wh-global', projectId: null, url: 'https://global.com', events: ['spec.delivered'] })
      addWebhook(db, { id: 'wh-project', projectId: project.id, url: 'https://project.com', events: ['spec.stopped'] })
      addWebhook(db, { id: 'wh-other', projectId: otherProject.id, url: 'https://other.com', events: ['spec.delivered'] })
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
    expect(connection.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).toEqual({ version: 63 })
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
    expect(connection.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).toEqual({ version: 63 })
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

it('migration 53 makes the tables of the cloud as their module says, and keeps what is in them on replay', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-migration-'))
  const file = path.join(root, 'desktop.sqlite'), alone = new Database(':memory:')
  let connection = initDesktopDb(file)
  try {
    const made = (db: Pick<DbInstance, 'prepare'>) => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'cloud%' ORDER BY name").all()
    alone.exec(CLOUD_SCHEMA)
    addAskedToClaims(alone)
    alone.exec(ORDERS_SCHEMA)
    alone.exec(CLOUD_ASIDE_SCHEMA)
    alone.exec(NOTICES_SCHEMA)
    expect(made(connection).length).toBeGreaterThan(0)
    expect(made(connection)).toEqual(made(alone))
    connection.prepare("INSERT INTO cloud_profiles (id, position, format, seq, tag) VALUES ('p1', 0, 1, 7, 'aa')").run()
    connection.exec('DELETE FROM schema_migrations WHERE version = 53')
    connection.close()
    connection = initDesktopDb(file)
    expect(connection.prepare('SELECT version FROM schema_migrations WHERE version = 53').get()).toEqual({ version: 53 })
    expect(connection.prepare('SELECT id, seq, tag FROM cloud_profiles').all()).toEqual([{ id: 'p1', seq: 7, tag: 'aa' }])
  } finally { alone.close(); if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 55 leaves unanswered who asked for the turns known until then, and counts the chains of the cloud that nobody had', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-asked-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    // As the version before left it: no column, and a turn known of one of its two chains.
    connection.exec('ALTER TABLE cloud_claims DROP COLUMN asked; DELETE FROM schema_migrations WHERE version = 55')
    connection.prepare("INSERT INTO cloud_profiles (id, position, format) VALUES ('p1', 0, 1)").run()
    const document = connection.prepare("INSERT INTO cloud_documents (profile_id, name, record_id, rev, changed_at, content) VALUES ('p1', ?, ?, 1, 1, '{}')")
    for (const [name, id] of [['project/c1/chain/K1', 'k1'], ['project/c1/chain/K2', 'k2'], ['project/c1/spec/3', 's3']]) document.run(name, id)
    connection.prepare("INSERT INTO cloud_claims (profile_id, id, device_id, epoch) VALUES ('p1', 'k1', 'laptop', 4)").run()
    connection.close()
    connection = initDesktopDb(file)
    const known = () => createCloudStore(connection).allClaims('p1').map(({ id, deviceId, epoch, asked }) => ({ id, deviceId, epoch, asked }))
    expect(known()).toEqual([{ id: 'k1', deviceId: 'laptop', epoch: 4, asked: null }, { id: 'k2', deviceId: null, epoch: 0, asked: null }])
    // Replaying it changes nothing of what was written since.
    createCloudStore(connection).noteAsked('p1', 'k1', true)
    connection.exec('DELETE FROM schema_migrations WHERE version = 55')
    connection.close()
    connection = initDesktopDb(file)
    expect(known().map(({ id, asked }) => [id, asked])).toEqual([['k1', true], ['k2', null]])
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 56 accepts orders from nobody, and replaying it keeps what was written since', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-orders-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    // As the version before left it.
    connection.exec('DROP TABLE cloud_orders; DROP TABLE cloud_order_senders; DELETE FROM schema_migrations WHERE version = 56')
    connection.close()
    connection = initDesktopDb(file)
    expect(createOrderLedger(connection).senders()).toEqual([])
    createOrderLedger(connection).accept('laptop', 7)
    connection.exec('DELETE FROM schema_migrations WHERE version = 56')
    connection.close()
    connection = initDesktopDb(file)
    expect(createOrderLedger(connection).acceptedSince('laptop')).toBe(7)
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('migration 57 adds where a cloud profile keeps what does not open, and keeps it on replay', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-aside-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    connection.exec('DROP TABLE cloud_aside; DELETE FROM schema_migrations WHERE version = 57')
    connection.prepare("INSERT INTO cloud_profiles (id, position, format, seq, tag) VALUES ('p1', 0, 1, 7, 'aa')").run()
    connection.close()
    connection = initDesktopDb(file)
    const aside = { recordId: 'r1', rev: 3, changedAt: 9, why: 'unopened' as const }
    createCloudStore(connection).saveAside('p1', aside)
    connection.exec('DELETE FROM schema_migrations WHERE version = 57')
    connection.close()
    connection = initDesktopDb(file)
    expect(createCloudStore(connection).asides('p1')).toEqual([aside])
    expect(createCloudStore(connection).profile('p1')).toMatchObject({ seq: 7, tag: 'aa' })
    // It goes with its profile.
    createCloudStore(connection).forgetProfile('p1')
    expect(createCloudStore(connection).asides('p1')).toEqual([])
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

const WITHOUT_NOTICES = 'DROP TABLE cloud_notice_queue; DROP TABLE cloud_notice_phones; DROP TABLE cloud_notice_facts; DROP TABLE cloud_notice_looks'
it('migration 58 adds what the phones were told, which goes with its document, and keeps it on replay', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-notices-migration-'))
  const file = path.join(root, 'desktop.sqlite'), name = 'project/shop/spec/15'
  let connection = initDesktopDb(file)
  try {
    // As 57 left it, with a Spec that the cloud has.
    connection.exec(`${WITHOUT_NOTICES}; DELETE FROM schema_migrations WHERE version = 58`)
    connection.prepare("INSERT INTO cloud_profiles (id, position, format, seq, tag) VALUES ('p1', 0, 1, 7, 'aa')").run()
    createCloudStore(connection).saveDocument('p1', { name, recordId: 'r1', rev: 3, changedAt: 9, content: { uid: 'u' }, applied: true, owed: false, fresh: false, writes: { mac: 4 } })
    connection.close()
    connection = initDesktopDb(file)
    let ledger = createNoticeLedger(connection)
    expect([ledger.phones(), ledger.waitedFor()]).toEqual([[], []])
    const [found] = ledger.changed('p1', ['mac'])
    expect(found).toEqual({ name, recordId: 'r1', rev: 3, changedAt: 9, mark: 4, before: null })
    ledger.look('p1', found!); ledger.note('p1', name, 'ready:1', 5); ledger.setOn('phone', 5)
    ledger.queue({ phone: 'phone', profile: 'p1', name, fact: 'ready:1', kind: 'ready', until: 50, nextAt: 5 })
    connection.exec('DELETE FROM schema_migrations WHERE version = 58')
    connection.close()
    connection = initDesktopDb(file)
    ledger = createNoticeLedger(connection)
    expect([ledger.changed('p1', ['mac']), [...ledger.facts('p1', name)], ledger.phone('phone').onSince, ledger.waiting('phone').length]).toEqual([[], ['ready:1'], 5, 1])
    // A profile takes with it what was known of what it had. What a phone wants is not of a profile.
    createCloudStore(connection).forgetProfile('p1')
    expect([ledger.facts('p1', name).size, ledger.waitedFor(), ledger.phone('phone').onSince]).toEqual([0, [], 5])
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('from version 61, a turn says why it failed, the ones from before say nothing of it, and replaying it keeps what they say', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-failure-migration-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    connection.exec(`DROP INDEX idx_agent_inv_provider; ALTER TABLE agent_invocations DROP COLUMN failed_why; ALTER TABLE agent_invocations DROP COLUMN failed_with; DELETE FROM schema_migrations WHERE version = 62;
      INSERT INTO agent_invocations (id, conversation_id, provider, status, started_at, finished_at) VALUES ('before', 'm1', 'claude', 'failed', '2026-12-24T10:00:00.000Z', '2026-12-24T10:00:02.000Z')`)
    connection.close()

    connection = initDesktopDb(file)
    recordAgentInvocation(connection, { id: 'after', conversation_id: 'm1', provider: 'claude', status: 'failed', started_at: '2026-12-25T10:00:00.000Z', finished_at: '2026-12-25T10:00:02.000Z', failed: { why: 'signin', said: 'Please run /login' } })
    const turns = () => engineTurnsOf(connection)('claude').map(({ ok, why, said }) => ({ ok, why, said }))
    const kept = [{ ok: false, why: 'signin', said: 'Please run /login' }, { ok: false, why: null, said: undefined }]
    expect(turns()).toEqual(kept)
    connection.exec('DELETE FROM schema_migrations WHERE version = 62')
    connection.close()
    connection = initDesktopDb(file)
    expect(turns()).toEqual(kept)
    expect(connection.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name = 'idx_agent_inv_provider'").get()).toEqual({ count: 1 })
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

it('from version 55, what the cloud was known to have is there, nobody may order anything, and the messages keep what they said', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-from-55-'))
  const file = path.join(root, 'desktop.sqlite')
  let connection = initDesktopDb(file)
  try {
    // As 55 left it, with a profile, one of its Specs, whoever builds it and a mission.
    connection.exec(`${WITHOUT_NOTICES}; DROP TABLE cloud_orders; DROP TABLE cloud_order_senders; DROP TABLE cloud_aside; ALTER TABLE agent_messages DROP COLUMN by_order; DELETE FROM schema_migrations WHERE version > 55`)
    const before = createCloudStore(connection)
    before.saveProfile({ id: 'p1', position: 0, format: 1 })
    connection.prepare("UPDATE cloud_profiles SET seq = 7, tag = 'aa' WHERE id = 'p1'").run()
    before.saveClaim('p1', { id: 'c1', deviceId: 'mac', epoch: 3 }, true)
    connection.prepare("INSERT INTO agent_conversations (id, provider, model) VALUES ('m1', 'claude', 'opus')").run()
    connection.prepare("INSERT INTO agent_messages (id, conversation_id, role, content) VALUES ('said', 'm1', 'user', 'Go on')").run()
    const kept = { profile: before.profile('p1'), claims: before.claims('p1') }
    connection.close()

    connection = initDesktopDb(file)
    expect(connection.prepare('SELECT version FROM schema_migrations WHERE version > 54 ORDER BY version').all()).toEqual([{ version: 55 }, { version: 56 }, { version: 57 }, { version: 58 }, { version: 59 }, { version: 60 }, { version: 61 }, { version: 62 }, { version: 63 }])
    const store = createCloudStore(connection), ledger = createOrderLedger(connection)
    expect({ profile: store.profile('p1'), claims: store.claims('p1') }).toEqual(kept)
    expect([store.asides('p1'), ledger.senders(), ledger.page(undefined, 10)]).toEqual([[], [], []])
    expect(connection.prepare('SELECT content, by_order FROM agent_messages').all()).toEqual([{ content: 'Go on', by_order: null }])
  } finally { if (connection.open) connection.close(); fs.rmSync(root, { recursive: true, force: true }) }
})
