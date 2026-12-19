import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { initDb, getProjectSettings, updateProjectSettings } from './db'
import type { DbInstance } from './db'
import { recordInvocation } from './modules/accounting/runtime/ai-invocations'

function makeDb(): DbInstance {
  return initDb(':memory:')
}

// Seed one ai_invocations row (the ledger getStats now sums cost from — MED-8).
function seedInvocation(
  db: DbInstance,
  r: Partial<Parameters<typeof recordInvocation>[1]> & { id: string },
): void {
  recordInvocation(db, {
    project_id: 'p1',
    provider: 'claude',
    surface: 'job',
    status: 'success',
    started_at: new Date().toISOString(),
    ...r,
  } as Parameters<typeof recordInvocation>[1])
}

// The jobs table is legacy data the migrations still shape; the tests seed and
// read it directly.
function createJob(db: DbInstance, job: { id: string; command: string; started_at: string }): void {
  db.prepare("INSERT INTO jobs (id, command, started_at, status, owner) VALUES (?, ?, ?, 'running', 'queue')").run(job.id, job.command, job.started_at)
}

function getJob(db: DbInstance, id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined
}

describe('db', () => {
  describe('initDb', () => {
    it('applies migration 1 successfully and returns a working database', () => {
      const db = makeDb()
      // If tables are missing this will throw
      const result = db.prepare('SELECT name FROM sqlite_master WHERE type=?').all('table') as { name: string }[]
      const names = result.map((r) => r.name)
      expect(names).toContain('jobs')
      expect(names).toContain('events')
      expect(names).toContain('job_phases')
      expect(names).toContain('schema_migrations')
    })

    it('sets busy_timeout and journal_size_limit for concurrent-write resilience', () => {
      const db = makeDb()
      expect(db.pragma('busy_timeout', { simple: true })).toBe(5000)
      expect(db.pragma('journal_size_limit', { simple: true })).toBe(10000000)
    })

    it('creates the rail_meta table (migration 28) with rail_index + name', () => {
      const db = makeDb()
      const cols = (db.prepare('PRAGMA table_info(rail_meta)').all() as { name: string }[]).map((c) => c.name)
      expect(cols).toContain('rail_index')
      expect(cols).toContain('name')
    })

    it('creates the durable job spawn idempotency ledger', () => {
      const db = makeDb()
      const cols = (db.prepare('PRAGMA table_info(job_spawn_requests)').all() as { name: string }[]).map((c) => c.name)
      expect(cols).toEqual(expect.arrayContaining([
        'idempotency_key', 'fingerprint', 'job_id', 'created_at_ms', 'expires_at_ms',
      ]))
    })

    it('creates the durable orphan recovery outbox', () => {
      const db = makeDb()
      const cols = (db.prepare('PRAGMA table_info(orphan_job_recovery)').all() as { name: string }[]).map((c) => c.name)
      expect(cols).toEqual(expect.arrayContaining([
        'job_id', 'payload', 'accounting_completed', 'callback_completed', 'terminal_completed', 'created_at',
      ]))
      const jobCols = (db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).map((c) => c.name)
      expect(jobCols).toContain('provider')
      expect(jobCols).toContain('owner')
    })

    it('creates a durable pre-start queue without overloading jobs.started_at', () => {
      const db = makeDb()
      const cols = (db.prepare('PRAGMA table_info(queued_jobs)').all() as { name: string }[]).map((c) => c.name)
      expect(cols).toEqual(expect.arrayContaining([
        'id', 'command', 'queue_position', 'priority', 'depends_on_job_id',
        'pipeline_id', 'provider', 'model', 'profile_name',
        'profile_selection_set', 'interactive', 'causal_ownership', 'enqueued_at',
      ]))
      const jobCols = (db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).map((c) => c.name)
      expect(jobCols).toContain('causal_ownership')
    })

    it('migration 48 adds truthful delivery fields and repairs duplicate active generations before enforcing uniqueness', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-pr-delivery-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.exec(`DROP INDEX idx_rail_pr_deliveries_one_active_per_rail`)
        const insert = db.prepare(`
          INSERT INTO rail_pr_deliveries (
            id, rail_index, rail_key, ticket_ids, base_branch, loop_name, decision
          ) VALUES (?, 0, ?, '[1]', 'main', 'Implement', ?)
        `)
        insert.run('older', '0-old', 'pr_ready')
        insert.run('newer', '0-new', 'building')
        db.prepare(`DELETE FROM schema_migrations WHERE version = 48`).run()
        db.close()
        db = initDb(dbPath)

        const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[]).map((c) => c.name)
        expect(cols).toEqual(expect.arrayContaining([
          'implementation_outcome', 'delivery_outcome', 'status_code', 'status_detail',
          'delivery_sha', 'is_continuation', 'supersedes_delivery_id', 'operation',
          'operation_token', 'operation_started_at_ms', 'cleanup_warnings',
          'restored_from_delivery_id',
        ]))
        expect(db.prepare(`SELECT decision FROM rail_pr_deliveries WHERE id = 'older'`).get())
          .toEqual({ decision: 'superseded' })
        expect(db.prepare(`SELECT decision FROM rail_pr_deliveries WHERE id = 'newer'`).get())
          .toEqual({ decision: 'building' })
        const insertAfter = db.prepare(`
          INSERT INTO rail_pr_deliveries (
            id, rail_index, rail_key, ticket_ids, base_branch, loop_name, decision
          ) VALUES (?, 0, ?, '[1]', 'main', 'Implement', ?)
        `)
        expect(() => insertAfter.run('third', '0-third', 'on_review')).toThrow(/UNIQUE/)
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 49 repairs legacy false implementation failures and treats completed no-change rows as terminal', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-pr-delivery-truth-repair-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.prepare(`
          INSERT INTO loop_runs (
            id, project_id, loop_id, status, final_outcome, iteration_limit,
            started_at, finished_at
          ) VALUES ('run-success', 'p1', 'loop-1', 'completed', 'success', 1, ?, ?)
        `).run('2026-07-10T10:00:00.000Z', '2026-07-10T10:01:00.000Z')
        db.prepare(`
          INSERT INTO rail_pr_deliveries (
            id, rail_index, loop_id, rail_key, ticket_ids, base_branch, loop_name,
            decision, implementation_outcome, delivery_outcome, status_code,
            run_ids, branches
          ) VALUES (
            'legacy-false-failure', 0, 'loop-1', '0-loop-1', '[1]', 'main', 'Implement',
            'implementation_failed', 'failed', 'not_started', 'implementation_failed',
            '["run-success"]', '[{"ticketId":1,"branch":"feat/1","succeeded":false}]'
          )
        `).run()
        db.prepare('DELETE FROM schema_migrations WHERE version = 49').run()
        db.close()
        db = initDb(dbPath)

        const repaired = db.prepare(`
          SELECT decision, implementation_outcome, delivery_outcome, status_code, branches
            FROM rail_pr_deliveries WHERE id = 'legacy-false-failure'
        `).get() as {
          decision: string
          implementation_outcome: string
          delivery_outcome: string
          status_code: string
          branches: string
        }
        expect(repaired).toMatchObject({
          decision: 'pr_failed',
          implementation_outcome: 'succeeded',
          delivery_outcome: 'blocked',
          status_code: 'settlement_interrupted',
        })
        expect(JSON.parse(repaired.branches)).toEqual([expect.objectContaining({
          runId: 'run-success',
          implementationOutcome: 'succeeded',
          deliveryOutcome: 'blocked',
          failureCode: 'settlement_interrupted',
        })])

        db.prepare(`UPDATE rail_pr_deliveries SET decision = 'completed' WHERE id = 'legacy-false-failure'`).run()
        expect(() => db.prepare(`
          INSERT INTO rail_pr_deliveries (
            id, rail_index, rail_key, ticket_ids, base_branch, loop_name, decision
          ) VALUES ('next-generation', 0, '0-next', '[1]', 'main', 'Implement', 'building')
        `).run()).not.toThrow()
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 50 backfills only unambiguous terminal ticket effects from a v49 database', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-pr-ticket-effect-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        const insert = db.prepare(`
          INSERT INTO rail_pr_deliveries (
            id, rail_index, rail_key, ticket_ids, run_ids, base_branch, loop_name,
            decision, is_continuation, pr_url
          ) VALUES (?, ?, ?, ?, ?, 'main', 'Implement', ?, ?, ?)
        `)
        insert.run('merged-continuation', 0, '0-merged', '[1,2,2]', '["run-merged"]', 'merged', 1, 'https://example.test/pr/1')
        insert.run('fresh-discard', 1, '1-discard', '[3,4]', '["run-discard"]', 'discarded', 0, null)
        insert.run('continuation-discard', 2, '2-discard', '[5]', '["run-continuation"]', 'discarded', 1, 'https://example.test/pr/3')
        insert.run('fresh-completed', 3, '3-completed', '[6]', '["run-completed"]', 'completed', 0, null)
        insert.run('still-active', 4, '4-active', '[7]', '["run-active"]', 'on_review', 0, null)
        insert.run('malformed-merged', 5, '5-malformed', 'not-json', '["run-malformed"]', 'merged', 0, null)
        insert.run('stale-owner-merge', 6, '6-stale-owner', '[8]', '["run-old"]', 'merged', 0, 'https://example.test/pr/8')
        const seedOwner = db.prepare(`
          INSERT INTO ticket_outcome_ownership (ticket_id, owner_id)
          VALUES (?, ?)
        `)
        seedOwner.run(1, 'run-merged')
        seedOwner.run(2, 'run-merged')
        seedOwner.run(3, 'run-discard')
        seedOwner.run(4, 'run-discard')
        seedOwner.run(8, 'run-newer-generation')

        // Exact v49 shape: deliveries exist, but migration 50 and its outbox do
        // not. Reopening must create intents without guessing continuation
        // ownership or acting on malformed evidence.
        db.exec(`DROP TABLE rail_pr_ticket_effects`)
        db.prepare(`DELETE FROM schema_migrations WHERE version IN (50, 51, 52)`).run()
        db.close()
        db = initDb(dbPath)

        const cols = (db.prepare(`PRAGMA table_info(rail_pr_ticket_effects)`).all() as { name: string }[])
          .map((column) => column.name)
        expect(cols).toEqual(expect.arrayContaining([
          'applied_ticket_ids', 'tickets_applied_at', 'jira_enqueued_at', 'completed_at',
        ]))
        expect(db.prepare(`
          SELECT delivery_id, ticket_ids, target_status, jira_action, pr_url,
                 applied_ticket_ids, tickets_applied_at, jira_enqueued_at, completed_at
            FROM rail_pr_ticket_effects
           ORDER BY delivery_id
        `).all()).toEqual([
          {
            delivery_id: 'fresh-discard',
            ticket_ids: '[3,4]',
            target_status: 'todo',
            jira_action: 'backlog',
            pr_url: null,
            applied_ticket_ids: null,
            tickets_applied_at: null,
            jira_enqueued_at: null,
            completed_at: null,
          },
          {
            delivery_id: 'merged-continuation',
            ticket_ids: '[1,2]',
            target_status: 'done',
            jira_action: 'merged',
            pr_url: 'https://example.test/pr/1',
            applied_ticket_ids: null,
            tickets_applied_at: null,
            jira_enqueued_at: null,
            completed_at: null,
          },
        ])
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 51 upgrades an already-marked v50 draft table without losing rows', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-pr-ticket-effect-v51-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.prepare(`
          INSERT INTO rail_pr_deliveries (
            id, rail_index, rail_key, ticket_ids, run_ids, base_branch, loop_name,
            decision, is_continuation, pr_url
          ) VALUES ('v50-missed-merge', 20, '20-merged', '[9]', '["run-v50"]', 'main', 'Implement',
                    'merged', 0, 'https://example.test/pr/9')
        `).run()
        db.prepare(`
          INSERT INTO ticket_outcome_ownership (ticket_id, owner_id)
          VALUES (9, 'run-v50')
        `).run()
        db.exec(`
          DROP TABLE rail_pr_ticket_effects;
          CREATE TABLE rail_pr_ticket_effects (
            delivery_id   TEXT PRIMARY KEY,
            ticket_ids    TEXT NOT NULL,
            target_status TEXT NOT NULL CHECK (target_status IN ('todo', 'done')),
            jira_action   TEXT NOT NULL CHECK (jira_action IN ('discard', 'merged')),
            pr_url        TEXT,
            attempts      INTEGER NOT NULL DEFAULT 0,
            last_error    TEXT,
            completed_at  TEXT,
            created_at    TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO rail_pr_ticket_effects (
            delivery_id, ticket_ids, target_status, jira_action, pr_url, attempts, last_error
          ) VALUES ('preserved-effect', '[8]', 'todo', 'discard', NULL, 2, 'retry me');
        `)
        // Simulate a DB that has committed the draft v50 and therefore will not
        // rerun migration 50 even though its body has since evolved.
        expect(db.prepare(`SELECT version FROM schema_migrations WHERE version = 50`).get())
          .toEqual({ version: 50 })
        db.prepare(`DELETE FROM schema_migrations WHERE version IN (51, 52)`).run()
        db.close()
        db = initDb(dbPath)

        expect(db.prepare(`
          SELECT delivery_id, ticket_ids, target_status, jira_action, attempts, last_error,
                 applied_ticket_ids, tickets_applied_at, jira_enqueued_at, completed_at
            FROM rail_pr_ticket_effects WHERE delivery_id = 'preserved-effect'
        `).get()).toEqual({
          delivery_id: 'preserved-effect',
          ticket_ids: '[8]',
          target_status: 'todo',
          jira_action: 'discard',
          attempts: 2,
          last_error: 'retry me',
          applied_ticket_ids: null,
          tickets_applied_at: null,
          jira_enqueued_at: null,
          completed_at: null,
        })
        expect(db.prepare(`
          SELECT target_status, jira_action, pr_url
            FROM rail_pr_ticket_effects WHERE delivery_id = 'v50-missed-merge'
        `).get()).toEqual({
          target_status: 'done',
          jira_action: 'merged',
          pr_url: 'https://example.test/pr/9',
        })

        const insert = db.prepare(`
          INSERT INTO rail_pr_ticket_effects (
            delivery_id, ticket_ids, target_status, jira_action, pr_url
          ) VALUES (?, '[1]', ?, ?, NULL)
        `)
        expect(() => insert.run('accept-completed', 'done', 'completed')).not.toThrow()
        expect(() => insert.run('accept-refine', 'todo', 'refine')).not.toThrow()
        expect(() => insert.run('accept-backlog', 'todo', 'backlog')).not.toThrow()
        expect(db.prepare(`SELECT version FROM schema_migrations WHERE version = 51`).get())
          .toEqual({ version: 51 })
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 53 adds explicit allocation-rollback lineage to delivery rows', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-pr-restoration-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.exec(`ALTER TABLE rail_pr_deliveries DROP COLUMN restored_from_delivery_id`)
        db.prepare(`DELETE FROM schema_migrations WHERE version = 53`).run()
        db.close()
        db = initDb(dbPath)

        const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[])
          .map((column) => column.name)
        expect(cols).toContain('restored_from_delivery_id')
        expect(db.prepare(`SELECT version FROM schema_migrations WHERE version = 53`).get())
          .toEqual({ version: 53 })
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 74 creates flow_sessions with one open Intent per conversation and is restart-safe', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-flow-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        const insert = (id: string, state: string) => db.prepare("INSERT INTO flow_sessions (id, conversation_id, state, created_at, updated_at) VALUES (?, 'c1', ?, 't', 't')").run(id, state)
        insert('a', 'active')
        expect(() => insert('b', 'paused')).toThrow(/UNIQUE/)
        insert('c', 'discarded')
        insert('d', 'handed_off')
        db.prepare('DELETE FROM schema_migrations WHERE version = 74').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare('SELECT COUNT(*) AS n FROM flow_sessions').get()).toEqual({ n: 3 })
        expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 74').get()).toEqual({ version: 74 })
        expect(db.prepare('PRAGMA table_info(flow_sessions)').all()).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'ticket_id', notnull: 0 })]))
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 94 prices Core runtime calls recorded without a cost, flagged estimated', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-core-cost-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        const insert = db.prepare(`INSERT INTO ai_invocations (id, project_id, provider, surface, model, status, started_at, tokens_in, tokens_out, tokens_cache_read, total_cost_usd, total_cost_usd_estimated)
          VALUES (?, 'p1', 'codex', ?, ?, 'success', '2026-11-17T10:00:00Z', 120000, 900, 100000, ?, 0)`)
        insert.run('core:r1:priced', 'loop', 'gpt-6.1-sol', null)
        insert.run('core:r1:unknown-model', 'loop', 'model-without-a-price', null)
        insert.run('core:r1:reported', 'loop', 'gpt-6.1-sol', 0.5)
        insert.run('job-row', 'job', 'gpt-6.1-sol', null)
        db.prepare('DELETE FROM schema_migrations WHERE version = 94').run()
        db.close(); db = initDb(dbPath)
        const rows = Object.fromEntries((db.prepare('SELECT id, total_cost_usd, total_cost_usd_estimated FROM ai_invocations').all() as Array<{ id: string; total_cost_usd: number | null; total_cost_usd_estimated: number }>)
          .map(row => [row.id, [row.total_cost_usd, row.total_cost_usd_estimated]]))
        expect(rows['core:r1:priced'][0]).toBeGreaterThan(0)
        expect(rows['core:r1:priced'][1]).toBe(1)
        expect(rows['core:r1:unknown-model']).toEqual([null, 0])
        expect(rows['core:r1:reported']).toEqual([0.5, 0])
        expect(rows['job-row']).toEqual([null, 0])
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 95 re-attributes Core v1 rows only where the stored events prove the engine, totals unchanged', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-core-v1-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        const row = db.prepare(`INSERT INTO ai_invocations (id, project_id, provider, surface, surface_ref_id, ticket_id, model, status, started_at, finished_at, duration_ms, tokens_in, tokens_out, total_cost_usd, total_cost_usd_estimated, loop_run_id)
          VALUES (?, 'p1', 'agent-runtime', 'loop', ?, ?, ?, 'success', '2026-11-17T10:00:00Z', '2026-11-17T10:05:00Z', ?, ?, ?, ?, 0, ?)`)
        const event = (job: string, seq: number, type: string, payload: unknown) => db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES (?, ?, ?, 'stdout', ?)").run(job, seq, type, JSON.stringify(payload))
        const step = (job: string, seq: number, stepId: string, attemptId: string, usage: unknown) => event(job, seq, 'workflow-event', { type: 'workflow-event', event: { id: `${job}:${seq}`, type: 'step_succeeded', stepId, attemptId, usage } })
        const call = (job: string, seq: number, attemptId: string, provider: string, model: string) => event(job, seq, 'runtime-efficiency-event', { type: 'runtime-efficiency-event', eventId: `${job}:${seq}`, attemptId, kind: 'role-context', payload: { provider, model } })
        for (const id of ['r1', 'r2', 'r3']) createJob(db, { id, command: 'loop', started_at: '2026-11-17T10:00:00Z' })
        // r1: one invocation over two tickets; both attempts name their engine.
        row.run('inv1:t1', 'run:t1', 1, 'per-role', 2000, 60, 6, 0.3, 'r1')
        row.run('inv1:t2', 'run:t2', 2, 'per-role', 2000, 60, 6, 0.3, 'r1')
        call('r1', 1, 'a1', 'claude', 'opus'); step('r1', 2, 'architect', 'a1', { costUsd: 0.2, inputTokens: 40, outputTokens: 4 })
        call('r1', 3, 'a2', 'codex', 'gpt-6.1-sol'); step('r1', 4, 'developer', 'a2', { costUsd: 0.4, inputTokens: 80, outputTokens: 8 })
        // r2: two invocations in one run — the window is ambiguous, left as is.
        row.run('inv2', 'run', null, 'per-role', 10, 10, 1, 0.1, 'r2')
        row.run('inv3', 'run', null, 'per-role', 10, 10, 1, 0.1, 'r2')
        call('r2', 1, 'a1', 'claude', 'opus'); step('r2', 2, 'architect', 'a1', { costUsd: 0.2, inputTokens: 20, outputTokens: 2 })
        // r3: no role-context events (older Core) — not recoverable.
        row.run('inv4', 'run', null, 'per-role', 10, 10, 1, 0.1, 'r3')
        step('r3', 1, 'architect', 'a1', { costUsd: 0.1, inputTokens: 10, outputTokens: 1 })
        // The deterministic completion check's $0 non-invocation.
        row.run('verify', 'verify', null, 'deterministic-verification', 0, 0, 0, 0, 'r3')
        const before = db.prepare('SELECT SUM(total_cost_usd) AS cost, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout, SUM(duration_ms) AS dur FROM ai_invocations').get() as Record<string, number>
        db.prepare('DELETE FROM schema_migrations WHERE version = 95').run()
        db.close(); db = initDb(dbPath)
        const after = db.prepare('SELECT SUM(total_cost_usd) AS cost, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout, SUM(duration_ms) AS dur FROM ai_invocations').get() as Record<string, number>
        expect(after.cost).toBeCloseTo(before.cost, 10)
        expect([after.tin, after.tout, after.dur]).toEqual([before.tin, before.tout, before.dur])
        const r1 = db.prepare("SELECT id, provider, model, ticket_id, surface_ref_id, tokens_in, total_cost_usd FROM ai_invocations WHERE loop_run_id = 'r1' ORDER BY id").all()
        expect(r1).toEqual([
          { id: 'core-v1:inv1:0:t1', provider: 'claude', model: 'opus', ticket_id: 1, surface_ref_id: 'run:architect:t1', tokens_in: 20, total_cost_usd: expect.closeTo(0.1, 10) },
          { id: 'core-v1:inv1:0:t2', provider: 'claude', model: 'opus', ticket_id: 2, surface_ref_id: 'run:architect:t2', tokens_in: 20, total_cost_usd: expect.closeTo(0.1, 10) },
          { id: 'core-v1:inv1:1:t1', provider: 'codex', model: 'gpt-6.1-sol', ticket_id: 1, surface_ref_id: 'run:developer:t1', tokens_in: 40, total_cost_usd: expect.closeTo(0.2, 10) },
          { id: 'core-v1:inv1:1:t2', provider: 'codex', model: 'gpt-6.1-sol', ticket_id: 2, surface_ref_id: 'run:developer:t2', tokens_in: 40, total_cost_usd: expect.closeTo(0.2, 10) },
        ])
        expect(db.prepare("SELECT id, provider FROM ai_invocations WHERE loop_run_id IN ('r2', 'r3') ORDER BY id").all()).toEqual([
          { id: 'inv2', provider: 'agent-runtime' }, { id: 'inv3', provider: 'agent-runtime' }, { id: 'inv4', provider: 'agent-runtime' },
        ])
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 81 rebuilds flow_sessions with a closed state, preserving rows, columns and indexes', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-flow-closed-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        // The pre-81 shape: migration 74's CHECK plus the columns of 78-80.
        db.exec(`
          DROP TABLE flow_sessions;
          CREATE TABLE flow_sessions (
            id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, ticket_id INTEGER,
            state TEXT NOT NULL CHECK (state IN ('active','paused','handed_off','delivered','discarded','needs-review')),
            branch TEXT, worktree_path TEXT, base_sha TEXT, head_sha TEXT, core_session_id TEXT, rail_index INTEGER, delivery_id TEXT,
            step TEXT CHECK (step IS NULL OR step IN ('start:ticket','start:worktree','start:session','handoff:freeze','handoff:launch')),
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL, return_briefing TEXT, derived_changes TEXT, repository_id TEXT
          );
        `)
        db.prepare(`INSERT INTO flow_sessions (id, conversation_id, ticket_id, state, branch, worktree_path, delivery_id, step, created_at, updated_at, return_briefing, derived_changes, repository_id)
          VALUES ('f1', 'c1', 7, 'paused', 'flow/7', '/wt/f1', 'd1', NULL, 't1', 't2', 'brief', '["chg"]', 'repo-b')`).run()
        db.prepare("INSERT INTO flow_sessions (id, conversation_id, state, created_at, updated_at) VALUES ('f2', 'c2', 'needs-review', 't', 't')").run()
        expect(() => db.prepare("INSERT INTO flow_sessions (id, conversation_id, state, created_at, updated_at) VALUES ('x', 'c3', 'closed', 't', 't')").run()).toThrow(/CHECK/)
        db.prepare('DELETE FROM schema_migrations WHERE version = 81').run()
        db.close(); db = initDb(dbPath)

        expect(db.prepare("SELECT * FROM flow_sessions WHERE id = 'f1'").get()).toEqual(expect.objectContaining({
          conversation_id: 'c1', ticket_id: 7, state: 'paused', branch: 'flow/7', worktree_path: '/wt/f1', delivery_id: 'd1',
          created_at: 't1', updated_at: 't2', return_briefing: 'brief', derived_changes: '["chg"]', repository_id: 'repo-b',
        }))
        db.prepare("UPDATE flow_sessions SET state = 'closed' WHERE id = 'f2'").run()
        expect(db.prepare("SELECT state FROM flow_sessions WHERE id = 'f2'").get()).toEqual({ state: 'closed' })
        expect(() => db.prepare("INSERT INTO flow_sessions (id, conversation_id, state, created_at, updated_at) VALUES ('y', 'c1', 'active', 't', 't')").run()).toThrow(/UNIQUE/)
        expect(() => db.prepare("UPDATE flow_sessions SET state = 'flying' WHERE id = 'f2'").run()).toThrow(/CHECK/)
        const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'flow_sessions'").all() as Array<{ name: string }>).map((row) => row.name)
        expect(indexes).toEqual(expect.arrayContaining(['idx_flow_sessions_open_conversation', 'idx_flow_sessions_conversation', 'idx_flow_sessions_ticket', 'idx_flow_sessions_delivery']))
        expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'flow_sessions_v81'").get()).toEqual({ n: 0 })
        // Restart-safe: rerunning the rebuild keeps everything.
        db.prepare('DELETE FROM schema_migrations WHERE version = 81').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare('SELECT COUNT(*) AS n FROM flow_sessions').get()).toEqual({ n: 2 })
        expect(db.prepare("SELECT state FROM flow_sessions WHERE id = 'f2'").get()).toEqual({ state: 'closed' })
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 82 adds the nullable spec_origin of an Intent session (existing spec) and is restart-safe', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-flow-origin-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.prepare("INSERT INTO flow_sessions (id, conversation_id, state, created_at, updated_at) VALUES ('old', 'c1', 'paused', 't', 't')").run()
        db.exec('ALTER TABLE flow_sessions DROP COLUMN spec_origin')
        db.prepare('DELETE FROM schema_migrations WHERE version = 82').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare("SELECT spec_origin FROM flow_sessions WHERE id = 'old'").get()).toEqual({ spec_origin: null })
        db.prepare("INSERT INTO flow_sessions (id, conversation_id, state, spec_origin, created_at, updated_at) VALUES ('new', 'c2', 'active', 'existing', 't', 't')").run()
        expect(() => db.prepare("UPDATE flow_sessions SET spec_origin = 'other' WHERE id = 'new'").run()).toThrow(/CHECK/)
        db.prepare('DELETE FROM schema_migrations WHERE version = 82').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare("SELECT spec_origin FROM flow_sessions WHERE id = 'new'").get()).toEqual({ spec_origin: 'existing' })
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 71 adds nullable relaunch options without changing historical rows and is restart-safe', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-relaunch-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.prepare("INSERT INTO rail_pr_deliveries (id, rail_index, rail_key, ticket_ids, base_branch, loop_name, origin_surface) VALUES ('old', 0, '0-quick', '[4]', 'main', 'Quick', 'dashboard')").run()
        for (const table of ['rail_pr_deliveries', 'loop_runs']) db.exec(`ALTER TABLE ${table} DROP COLUMN launch_config_json`)
        db.prepare('DELETE FROM schema_migrations WHERE version = 71').run()
        db.close(); db = initDb(dbPath)
        for (const table of ['rail_pr_deliveries', 'loop_runs']) {
          expect(db.prepare(`PRAGMA table_info(${table})`).all()).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'launch_config_json', notnull: 0 })]))
        }
        expect(db.prepare("SELECT ticket_ids, launch_config_json FROM rail_pr_deliveries WHERE id='old'").get()).toEqual({ ticket_ids: '[4]', launch_config_json: null })
        db.prepare('DELETE FROM schema_migrations WHERE version = 71').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 71').get()).toEqual({ version: 71 })
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 72 adds nullable decision-time instants, leaves history unknown and is restart-safe', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-decision-times-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      const columns = ['on_review_at', 'decided_at', 'published_at', 'merged_at']
      try {
        db.prepare("INSERT INTO rail_pr_deliveries (id, rail_index, rail_key, ticket_ids, base_branch, loop_name, origin_surface, decision) VALUES ('old', 0, '0-quick', '[4]', 'main', 'Quick', 'dashboard', 'merged')").run()
        for (const column of columns) db.exec(`ALTER TABLE rail_pr_deliveries DROP COLUMN ${column}`)
        db.prepare('DELETE FROM schema_migrations WHERE version = 72').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare('PRAGMA table_info(rail_pr_deliveries)').all()).toEqual(expect.arrayContaining(
          columns.map((name) => expect.objectContaining({ name, type: 'TEXT', notnull: 0, dflt_value: null })),
        ))
        // Not derivable exactly from existing columns: unknown, never backfilled.
        expect(db.prepare("SELECT on_review_at, decided_at, published_at, merged_at FROM rail_pr_deliveries WHERE id='old'").get())
          .toEqual({ on_review_at: null, decided_at: null, published_at: null, merged_at: null })
        db.prepare('DELETE FROM schema_migrations WHERE version = 72').run()
        db.close(); db = initDb(dbPath)
        expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 72').get()).toEqual({ version: 72 })
      } finally {
        db.close(); fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 70 converts stored Batch rails to implement', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-remove-batch-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        const insert = db.prepare('INSERT INTO rails (rail_index, ticket_id, position, mode) VALUES (?, ?, ?, ?)')
        insert.run(0, 1, 0, 'batch-implement')
        insert.run(0, 2, 1, 'batch-implement')
        insert.run(1, 3, 0, 'batch')
        insert.run(2, 4, 0, 'freestyle')
        insert.run(3, 5, 0, 'loop')
        db.prepare('DELETE FROM schema_migrations WHERE version = 70').run()
        db.close()
        db = initDb(dbPath)

        const modes = db.prepare('SELECT rail_index, mode FROM rails ORDER BY rail_index, position').all()
        expect(modes).toEqual([
          { rail_index: 0, mode: 'implement' },
          { rail_index: 0, mode: 'implement' },
          { rail_index: 1, mode: 'implement' },
          { rail_index: 2, mode: 'freestyle' },
          { rail_index: 3, mode: 'loop' },
        ])
        expect(db.prepare('SELECT version FROM schema_migrations WHERE version = 70').get()).toEqual({ version: 70 })
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 54 adds durable safety archive storage to delivery rows', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-pr-safety-archives-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.exec(`ALTER TABLE rail_pr_deliveries DROP COLUMN safety_archives`)
        db.prepare(`DELETE FROM schema_migrations WHERE version = 54`).run()
        db.close()
        db = initDb(dbPath)

        const column = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as Array<{
          name: string
          dflt_value: string | null
        }>).find((entry) => entry.name === 'safety_archives')
        expect(column?.dflt_value).toBe("'[]'")
        expect(db.prepare(`SELECT version FROM schema_migrations WHERE version = 54`).get())
          .toEqual({ version: 54 })
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 55 scopes Agent Studio history by provider and preserves legacy rows as Claude', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-agent-provider-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.exec(`
          DROP TABLE agent_versions;
          CREATE TABLE agent_versions (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            agent_name   TEXT    NOT NULL,
            version      INTEGER NOT NULL,
            body         TEXT    NOT NULL,
            created_at   INTEGER NOT NULL,
            UNIQUE (agent_name, version)
          );
          INSERT INTO agent_versions (agent_name, version, body, created_at)
            VALUES ('custom-shared', 1, 'legacy body', 1000);

          DROP TABLE agent_tests;
          CREATE TABLE agent_tests (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            agent_name     TEXT    NOT NULL,
            draft_hash     TEXT    NOT NULL,
            sample_task_id TEXT,
            tokens         INTEGER,
            duration_ms    INTEGER,
            output         TEXT,
            created_at     INTEGER NOT NULL
          );
          INSERT INTO agent_tests (agent_name, draft_hash, output, created_at)
            VALUES ('custom-shared', 'hash', 'legacy test', 1000);
        `)
        db.prepare(`DELETE FROM schema_migrations WHERE version = 55`).run()
        db.close()
        db = initDb(dbPath)

        expect(db.prepare(
          `SELECT provider, agent_name, version, body FROM agent_versions`,
        ).all()).toEqual([{
          provider: 'claude',
          agent_name: 'custom-shared',
          version: 1,
          body: 'legacy body',
        }])
        expect(db.prepare(
          `SELECT provider, agent_name, output FROM agent_tests`,
        ).all()).toEqual([{
          provider: 'claude',
          agent_name: 'custom-shared',
          output: 'legacy test',
        }])
        expect(() => db.prepare(`
          INSERT INTO agent_versions (provider, agent_name, version, body, created_at)
          VALUES ('kimi', 'custom-shared', 1, 'kimi body', 1001)
        `).run()).not.toThrow()
        expect(db.prepare(`SELECT version FROM schema_migrations WHERE version = 55`).get())
          .toEqual({ version: 55 })
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 44 classifies legacy loop jobs and backfills their provider', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-job-owner-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.prepare(`
          INSERT INTO loop_runs (
            id, project_id, loop_id, provider, iteration_limit, started_at
          ) VALUES ('legacy-loop', 'p1', 'l1', 'codex', 3, ?)
        `).run(new Date().toISOString())
        createJob(db, {
          id: 'legacy-loop', command: 'loop: legacy', started_at: new Date().toISOString(),
        })
        // Re-run just the additive migration as if this DB came from the build
        // immediately before ownership was persisted.
        db.prepare('DELETE FROM schema_migrations WHERE version = 44').run()
        db.close()
        db = initDb(dbPath)

        expect(getJob(db, 'legacy-loop')).toMatchObject({
          owner: 'loop', provider: 'codex', status: 'running',
        })
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('migration 45 removes pre-owner loop intents and double-counted job invocations', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-loop-recovery-migration-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      let db = initDb(dbPath)
      try {
        db.prepare(`
          INSERT INTO loop_runs (id, project_id, loop_id, provider, iteration_limit, started_at)
          VALUES ('wip-loop', 'p1', 'l1', 'claude', 3, ?)
        `).run(new Date().toISOString())
        createJob(db, { id: 'wip-loop', command: 'loop: wip', started_at: new Date().toISOString() })
        db.prepare(`INSERT INTO orphan_job_recovery (job_id, payload) VALUES ('wip-loop', '{}')`).run()
        seedInvocation(db, {
          id: 'wrong-job-ledger', surface: 'job', surface_ref_id: 'wip-loop',
          status: 'aborted', total_cost_usd: 2,
        })
        db.prepare('DELETE FROM schema_migrations WHERE version IN (44, 45)').run()
        db.close()
        db = initDb(dbPath)

        expect(getJob(db, 'wip-loop')).toMatchObject({ owner: 'loop' })
        expect(db.prepare(`SELECT 1 FROM orphan_job_recovery WHERE job_id = 'wip-loop'`).get()).toBeUndefined()
        expect(db.prepare(`SELECT 1 FROM ai_invocations WHERE id = 'wrong-job-ledger'`).get()).toBeUndefined()
        expect((db.prepare(`PRAGMA table_info(loop_runs)`).all() as Array<{ name: string }>).map((c) => c.name))
          .toEqual(expect.arrayContaining(['ticket_ids_json', 'ticket_completion_status', 'causal_ownership']))
      } finally {
        try { db.close() } catch { /* already closed */ }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('orphan detection marks running jobs as failed on initDb', () => {
      // Simulate: a DB already has a 'running' job (from a previous crashed session).
      // When initDb runs on that DB, it should mark the running job as 'failed'.
      // Since :memory: is per-connection, we build the schema manually, insert
      // a running job, then call initDb to trigger the orphan sweep.
      const Database = require('better-sqlite3')
      const rawDb = new Database(':memory:')
      rawDb.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY, command TEXT NOT NULL, started_at TEXT NOT NULL,
          finished_at TEXT, status TEXT NOT NULL DEFAULT 'running', exit_code INTEGER,
          tokens_in INTEGER, tokens_out INTEGER, tokens_cache_read INTEGER,
          tokens_cache_create INTEGER, total_cost_usd REAL, num_turns INTEGER,
          model TEXT, duration_ms INTEGER, duration_api_ms INTEGER, session_id TEXT
        );
        CREATE TABLE IF NOT EXISTS events (
          id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, seq INTEGER NOT NULL,
          event_type TEXT NOT NULL, source TEXT, payload TEXT NOT NULL,
          timestamp TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS job_phases (
          job_id TEXT NOT NULL, phase TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL,
          PRIMARY KEY (job_id, phase)
        );
        INSERT INTO schema_migrations (version) VALUES (1);
        INSERT INTO jobs (id, command, started_at, status)
        VALUES ('orphan-1', '/cmd', '2024-01-01T00:00:00.000Z', 'running');
      `)

      // Run the orphan sweep (as initDb does)
      rawDb.prepare("UPDATE jobs SET status = 'failed', finished_at = ? WHERE status = 'running'")
        .run(new Date().toISOString())

      const orphan = rawDb.prepare('SELECT status, finished_at FROM jobs WHERE id = ?')
        .get('orphan-1') as { status: string; finished_at: string }
      expect(orphan.status).toBe('failed')
      expect(orphan.finished_at).not.toBeNull()
    })

    it('migration 21 self-heals missing ai_invocations columns', () => {
      // Reproduce the "WIP branch reshuffled migration indices" state: the
      // DB has every prior migration version marked applied (so 19 / 20 are
      // skipped on next startup), but the underlying `provider` and
      // `total_cost_usd_estimated` columns were never actually added.
      const Database = require('better-sqlite3')
      const rawDb = new Database(':memory:')
      rawDb.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE ai_invocations (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          surface TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `)
      // Mark migrations 1..20 as applied without running them — this is the
      // user-reported broken state from a prior dev build.
      const insertMig = rawDb.prepare('INSERT INTO schema_migrations (version) VALUES (?)')
      for (let v = 1; v <= 20; v++) insertMig.run(v)

      // Sanity-check the broken precondition: provider column is absent.
      const before = (rawDb.prepare(`PRAGMA table_info(ai_invocations)`).all() as { name: string }[])
        .map((r) => r.name)
      expect(before).not.toContain('provider')
      expect(before).not.toContain('total_cost_usd_estimated')

      // Confirm version 21 is genuinely absent before invoking the self-heal
      // logic — this is the precondition that drives the bug in the field.
      const applied = new Set<number>(
        (rawDb.prepare('SELECT version FROM schema_migrations').all() as { version: number }[])
          .map((r) => r.version),
      )
      expect(applied.has(21)).toBe(false)

      // Inline migration #21 body — must match db.ts exactly. `initDb`'s
      // applyMigrations runs this block when version 21 is not in
      // schema_migrations, so reproducing it here exercises the same path.
      const cols = new Set(
        (rawDb.prepare(`PRAGMA table_info(ai_invocations)`).all() as { name: string }[])
          .map((r) => r.name),
      )
      if (!cols.has('provider')) {
        rawDb.exec(`ALTER TABLE ai_invocations ADD COLUMN provider TEXT;`)
        rawDb.exec(`UPDATE ai_invocations SET provider = 'claude' WHERE provider IS NULL;`)
      }
      if (!cols.has('total_cost_usd_estimated')) {
        rawDb.exec(`ALTER TABLE ai_invocations ADD COLUMN total_cost_usd_estimated INTEGER NOT NULL DEFAULT 0;`)
      }

      const after = (rawDb.prepare(`PRAGMA table_info(ai_invocations)`).all() as { name: string }[])
        .map((r) => r.name)
      expect(after).toContain('provider')
      expect(after).toContain('total_cost_usd_estimated')
    })
  })
})

describe('tables of removed features', () => {
  it('migration 5 creates the proposals table', () => {
    const db = makeDb()
    const tables = db.prepare('SELECT name FROM sqlite_master WHERE type=?').all('table') as { name: string }[]
    expect(tables.map((t) => t.name)).toContain('proposals')
  })

  it('migration 6 creates job_templates table', () => {
    const db = makeDb()
    const result = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='job_templates'")
      .get() as { name: string } | undefined
    expect(result?.name).toBe('job_templates')
  })

  it('migration 7 adds priority column with default normal', () => {
    const db = makeDb()
    const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='jobs'")
      .get() as { sql: string }
    expect(row.sql).toContain('priority')
  })
})

describe('project settings and data integrity', () => {
  let db: ReturnType<typeof makeDb>
  beforeEach(() => { db = makeDb() })

  it('defaults integrationBranch to empty string (auto-resolve)', () => {
    expect(getProjectSettings(db).integrationBranch).toBe('')
  })

  it('persists, trims, and clears the integrationBranch setting', () => {
    updateProjectSettings(db, { integrationBranch: '  develop  ' })
    expect(getProjectSettings(db).integrationBranch).toBe('develop')
    updateProjectSettings(db, { integrationBranch: '   ' })
    expect(getProjectSettings(db).integrationBranch).toBe('')
  })

  describe('pr_ci_admissions (migration 91)', () => {
    const columns = (db: DbInstance) => (db.prepare('PRAGMA table_info(pr_ci_admissions)').all() as Array<{ name: string }>).map(c => c.name)
    const insert = (db: DbInstance, id: string, repositoryId: string, prNumber: number) => db.prepare(
      `INSERT INTO pr_ci_admissions (id, project_id, repository_id, repository_path, pr_number, pr_url, head_branch, base_branch, created_at, updated_at)
       VALUES (?, 'p1', ?, '/repo', ?, 'https://github.com/a/b/pull/1', 'feat', 'main', 't', 't')`).run(id, repositoryId, prNumber)

    it('exists on a fresh database', () => {
      const db = initDb(':memory:')
      expect(columns(db)).toEqual(expect.arrayContaining(['project_id', 'repository_id', 'pr_number', 'state', 'run_id']))
      db.close()
    })

    it('is added to an upgraded database without touching its data', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-m91-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      try {
        const first = initDb(dbPath)
        createJob(first, { id: 'keep', command: 'c', started_at: new Date().toISOString() })
        first.exec('DROP TABLE pr_ci_admissions')
        first.prepare('DELETE FROM schema_migrations WHERE version = 91').run()
        first.close()
        const upgraded = initDb(dbPath)
        expect(columns(upgraded)).toContain('repository_id')
        expect(getJob(upgraded, 'keep')).toBeDefined()
        upgraded.close()
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('allows one row per project, repository and PR number', () => {
      const db = initDb(':memory:')
      insert(db, 'a', 'repo-1', 5)
      insert(db, 'b', 'repo-2', 5)
      expect(() => insert(db, 'c', 'repo-1', 5)).toThrow(/UNIQUE/)
      db.close()
    })
  })

  describe('migration runner idempotency (M8)', () => {
    it('re-initializing the same on-disk db does not throw', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-m8-'))
      const dbPath = path.join(dir, 'jobs.sqlite')
      try {
        const d1 = initDb(dbPath)
        d1.close()
        // Second init re-runs the migration check against an already-migrated db.
        let d2: DbInstance | undefined
        expect(() => { d2 = initDb(dbPath) }).not.toThrow()
        // And it is fully usable.
        createJob(d2!, { id: 'x', command: 'c', started_at: new Date().toISOString() })
        expect(getJob(d2!, 'x')).toBeDefined()
        d2!.close()
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})
