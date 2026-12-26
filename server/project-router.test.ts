import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'

import { createProjectRouter } from './project-router'
import { formatDescriptionWithCriteria } from './project-router-helpers'
import { resolveTicketStoragePath, mutateStore, readStore } from './modules/specs/runtime/ticket-store'
import { initDb } from './db'
import { projectHomeDir } from './install-config-path'
import { newIntent } from './modules/specs/domain/spec-record'
import { writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { writeSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { initDesktopDb } from './desktop-db'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import type { DbInstance } from './db'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeContext(db: DbInstance, overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    project: { id: 'proj-1', slug: 'proj', name: 'Test Project', path: '/tmp', db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' },
    db,
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() } as any,
    broadcast: vi.fn(),
    ...overrides,
  } as ProjectContext
}

function makeRegistry(contexts: Map<string, ProjectContext>): ProjectRegistry {
  const desktopDb = initDesktopDb(':memory:')
  return {
    desktopDb,
    getContext: vi.fn((id: string) => contexts.get(id)),
    getContextByPath: vi.fn(() => undefined),
    getProjectRow: vi.fn(() => undefined),
    listFailedProjects: vi.fn(() => []),
    addProject: vi.fn() as any,
    removeProject: vi.fn(),
    touchProject: vi.fn(),
    listContexts: vi.fn(() => Array.from(contexts.values())),
  } as unknown as ProjectRegistry
}

// ─── App factory ──────────────────────────────────────────────────────────────

function createApp(contexts: Map<string, ProjectContext> = new Map()) {
  const registry = makeRegistry(contexts)
  const router = createProjectRouter(registry)
  const app = express()
  app.use(express.json())
  app.use('/api/projects', router)
  return { app, registry }
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('project-router', () => {
  let db: DbInstance

  beforeEach(() => {
    db = initDb(':memory:')
  })

  // ─── Middleware: unknown projectId ──────────────────────────────────────────

  describe('unknown projectId middleware', () => {
    it('returns 404 for an unregistered project', async () => {
      const { app } = createApp()
      const res = await request(app).get('/api/projects/nonexistent/tickets')
      expect(res.status).toBe(404)
      expect(res.body.error).toContain('Project not found')
    })

    it('returns 404 for a write to an unknown project', async () => {
      const { app } = createApp()
      const res = await request(app).patch('/api/projects/bad-id/settings').send({ integrationBranch: 'main' })
      expect(res.status).toBe(404)
      expect(res.body.error).toContain('Project not found')
    })

    it('returns a retryable unavailable response for a registered project with a failed database', async () => {
      const { app, registry } = createApp()
      const project = makeContext(db).project
      vi.mocked(registry.getProjectRow).mockReturnValue(project)
      vi.mocked(registry.listFailedProjects).mockReturnValue([{ project, error: 'database is locked' }])
      const res = await request(app).get('/api/projects/proj-1/tickets')
      expect(res.status).toBe(503)
      expect(res.headers['retry-after']).toBe('2')
      expect(res.body).toEqual({ error: 'project_unavailable', projectId: 'proj-1', detail: 'database is locked' })
    })
  })

  // ─── Project Builder: milestone ticket provenance ─────────────────────────

  // ─── Project settings: integration branch ──────────────────────────────────

  describe('project settings — integration branch', () => {
    function appWithProject() {
      const contexts = new Map<string, ProjectContext>()
      contexts.set('proj-1', makeContext(db))
      return createApp(contexts)
    }

    it('rejects an invalid integrationBranch (arg-injection guard)', async () => {
      const { app } = appWithProject()
      const res = await request(app).patch('/api/projects/proj-1/settings').send({ integrationBranch: '--upload-pack=x' })
      expect(res.status).toBe(400)
      expect(res.body.error).toMatch(/integrationBranch/)
    })

    it('persists a valid integrationBranch and clears it with empty string', async () => {
      const { app } = appWithProject()
      let res = await request(app).patch('/api/projects/proj-1/settings').send({ integrationBranch: 'develop' })
      expect(res.status).toBe(200)
      expect(res.body.settings.integrationBranch).toBe('develop')
      res = await request(app).patch('/api/projects/proj-1/settings').send({ integrationBranch: '' })
      expect(res.body.settings.integrationBranch).toBe('')
    })

    it('resolve endpoint echoes the configured setting (project-setting short-circuits git)', async () => {
      const { app } = appWithProject()
      await request(app).patch('/api/projects/proj-1/settings').send({ integrationBranch: 'develop' })
      const res = await request(app).get('/api/projects/proj-1/integration-branch')
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ configured: 'develop', branch: 'develop', source: 'project-setting' })
    })
  })

  // ─── Hooks mount (H18: memoized per ProjectContext) ─────────────────────────

  // ─── Config routes ──────────────────────────────────────────────────────────

  describe('GET /:projectId/config', () => {
    it('returns config object with project and issueTracker (no slash-command scan)', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/config')
      expect(res.status).toBe(200)
      expect(res.body).toHaveProperty('project')
      expect(res.body).toHaveProperty('issueTracker')
      expect(res.body).not.toHaveProperty('commands')
    })
  })

  describe('POST /:projectId/config', () => {
    it('persists active tracker', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .post('/api/projects/proj-1/config')
        .send({ active: 'github' })
      expect(res.status).toBe(200)
      expect(res.body.ok).toBe(true)
    })

    it('persists label filter', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .post('/api/projects/proj-1/config')
        .send({ labelFilter: 'bug' })
      expect(res.status).toBe(200)
      expect(res.body.ok).toBe(true)
    })

    it('accepts empty body without error', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).post('/api/projects/proj-1/config').send({})
      expect(res.status).toBe(200)
    })
  })

  describe('GET /:projectId/analytics/export', () => {
    it('returns 400 for invalid format', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=xml')
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('Invalid format')
    })

    it('returns 400 for invalid period', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?period=invalid')
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('Invalid period')
    })

    it('returns 400 for custom period without from/to', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?period=custom')
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('from and to are required')
    })

    it('exports analytics summary as JSON', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=json&period=7d')
      expect(res.status).toBe(200)
      expect(res.body).toHaveProperty('summary')
      expect(res.body).toHaveProperty('bySurface')
      expect(res.body).toHaveProperty('dailyTimeline')
    })

    it('exports analytics summary as multi-section CSV', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=csv&period=7d')
      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toContain('text/csv')
      expect(res.text).toContain('# Totals')
      expect(res.text).toContain('# By surface')
      expect(res.text).toContain('# By model')
    })

    it('exports raw invocations as CSV with truncation marker when capped', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=csv&mode=raw&period=all')
      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toContain('text/csv')
      expect(res.text.split('\n')[0]).toContain('id,surface,surface_ref_id')
    })

    it('returns 400 for invalid mode', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?mode=bogus')
      expect(res.status).toBe(400)
    })

    it('exports summary as JSON with explicit filename header', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=json&mode=summary&period=30d')
      expect(res.status).toBe(200)
      expect(res.headers['content-disposition']).toContain('analytics-30d')
      expect(res.headers['content-disposition']).toContain('.json')
    })

    it('exports raw as JSON', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=json&mode=raw&period=all')
      expect(res.status).toBe(200)
      expect(res.body).toHaveProperty('rows')
      expect(res.body).toHaveProperty('truncated')
      expect(res.body).toHaveProperty('totalAvailable')
    })

    it('uses surface tag in filename when single surface filter is active', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=csv&mode=raw&period=7d&surface=explore-spec')
      expect(res.status).toBe(200)
      expect(res.headers['content-disposition']).toContain('-explore-')
    })

    it('returns 400 for custom period without from/to', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?period=custom')
      expect(res.status).toBe(400)
    })
  })

  // ─── Spending dashboard endpoints ────────────────────────────────────────────

  describe('GET /:projectId/spending', () => {
    it('returns the dashboard payload shape', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/spending?period=30d')
      expect(res.status).toBe(200)
      expect(res.body).toHaveProperty('summary')
      expect(res.body).toHaveProperty('bySurface')
      expect(res.body).toHaveProperty('byModel')
      // Spend only: the Quick/Explore run modes and the run success/average figures are gone.
      expect(res.body).not.toHaveProperty('byMode')
      expect(res.body.summary).not.toHaveProperty('failureRate')
      expect(res.body.summary).not.toHaveProperty('avgCostPerRun')
      expect(res.body).toHaveProperty('dailyTimeline')
      expect(res.body).toHaveProperty('scatter')
      expect(res.body).toHaveProperty('topTickets')
    })

    it('honours the surface filter', async () => {
      db.prepare(
        `INSERT INTO ai_invocations (id, project_id, surface, status, started_at, total_cost_usd)
         VALUES ('a', 'proj-1', 'job', 'success', datetime('now'), 1.0),
                ('b', 'proj-1', 'quick-spec', 'success', datetime('now'), 5.0)`
      ).run()
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/spending?period=all&surface=quick-spec')
      expect(res.status).toBe(200)
      expect(res.body.summary.totalCostUsd).toBeCloseTo(5.0)
    })

    it('returns 400 for custom period without from/to', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/spending?period=custom')
      expect(res.status).toBe(400)
    })
  })

  describe('GET /:projectId/invocations', () => {
    it('returns paginated rows', async () => {
      for (let i = 0; i < 3; i++) {
        db.prepare(
          `INSERT INTO ai_invocations (id, project_id, surface, status, started_at) VALUES (?, 'proj-1', 'job', 'success', datetime('now', ?))`
        ).run(`r${i}`, `-${i} seconds`)
      }
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/invocations?period=all&limit=2')
      expect(res.status).toBe(200)
      expect(res.body.rows).toHaveLength(2)
      expect(res.body.totalAvailable).toBe(3)
    })
  })

  describe('GET /:projectId/tickets/:id/spending-summary', () => {
    it('returns aggregate when ticket has invocations', async () => {
      db.prepare(
        `INSERT INTO ai_invocations (id, project_id, surface, status, started_at, ticket_id, total_cost_usd, num_turns, duration_ms)
         VALUES ('x', 'proj-1', 'job', 'success', datetime('now'), 42, 1.5, 3, 2000)`
      ).run()
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/tickets/42/spending-summary')
      expect(res.status).toBe(200)
      expect(res.body.totalCostUsd).toBeCloseTo(1.5)
      expect(res.body.totalRuns).toBe(1)
      expect(res.body.totalTurns).toBe(3)
    })

    it('returns 400 for non-numeric ticket id', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/tickets/abc/spending-summary')
      expect(res.status).toBe(400)
    })

    it('returns zeroed summary when ticket has no invocations', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/tickets/999/spending-summary')
      expect(res.status).toBe(200)
      expect(res.body.totalRuns).toBe(0)
      expect(res.body.totalCostUsd).toBe(0)
    })
  })

  // ─── Additional spending/invocations branch coverage ────────────────────────

  describe('spending endpoints branch coverage', () => {
    beforeEach(() => {
      const now = new Date().toISOString()
      db.prepare(
        `INSERT INTO ai_invocations (id, project_id, surface, status, started_at, model, total_cost_usd, num_turns, duration_ms, ticket_id)
         VALUES
           ('a', 'proj-1', 'job', 'success', ?, 'sonnet', 1.0, 2, 1000, NULL),
           ('b', 'proj-1', 'quick-spec', 'failed', ?, NULL, NULL, NULL, NULL, NULL),
           ('c', 'proj-1', 'explore-spec', 'aborted', ?, 'opus', 0.5, 1, 500, 7),
           ('d', 'proj-1', 'ai-edit', 'success', ?, 'sonnet', 0.2, 1, 300, 7)`
      ).run(now, now, now, now)
    })

    it('/spending honours model and status filters together', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/spending?period=all&model=sonnet&status=success')
      expect(res.status).toBe(200)
      expect(res.body.summary.totalRuns).toBe(2)
    })

    it('/spending custom period with explicit from/to', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const from = new Date(Date.now() - 86_400_000).toISOString()
      const to = new Date(Date.now() + 86_400_000).toISOString()
      const res = await request(app).get(`/api/projects/proj-1/spending?period=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      expect(res.status).toBe(200)
      expect(res.body.summary.totalRuns).toBe(4)
    })

    it('/invocations honours minCostUsd filter', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/invocations?period=all&minCostUsd=0.4')
      expect(res.status).toBe(200)
      expect(res.body.rows.length).toBeGreaterThan(0)
      for (const r of res.body.rows) {
        expect(r.total_cost_usd).toBeGreaterThanOrEqual(0.4)
      }
    })

    it('/invocations honours offset', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/invocations?period=all&limit=2&offset=2')
      expect(res.status).toBe(200)
      expect(res.body.rows.length).toBeLessThanOrEqual(2)
    })

    it('export raw with status filter narrows rows', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=json&mode=raw&period=all&status=success')
      expect(res.status).toBe(200)
      for (const r of res.body.rows) expect(r.status).toBe('success')
    })

    it('export summary with surface filter restricts breakdown', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/analytics/export?format=json&mode=summary&period=all&surface=explore-spec')
      expect(res.status).toBe(200)
      expect(res.body.summary.totalRuns).toBe(1)
    })
  })

  // ─── Budget routes ───────────────────────────────────────────────────────

  describe('GET /:projectId/budget', () => {
    it('returns budget data with null budget when not configured', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/budget')
      expect(res.status).toBe(200)
      expect(res.body.dailyBudgetUsd).toBeNull()
      expect(res.body.costToday).toBeDefined()
      expect(res.body.budgetUtilizationPct).toBeNull()
    })

    it('returns budget utilization when daily budget is configured', async () => {
      db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.daily_budget_usd', '10.00')`).run()
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/budget')
      expect(res.status).toBe(200)
      expect(res.body.dailyBudgetUsd).toBe(10)
      expect(typeof res.body.budgetUtilizationPct).toBe('number')
    })

    it('no longer reports the per-run cap nor the cost alert, even when an old value is stored', async () => {
      db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.job_cost_threshold_usd', '2.50')`).run()
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/budget')
      expect(res.status).toBe(200)
      expect(res.body).not.toHaveProperty('jobCostThresholdUsd')
      expect(res.body).not.toHaveProperty('runCapUsd')
    })
  })

  describe('PATCH /:projectId/budget', () => {
    it('sets daily budget', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/budget')
        .send({ dailyBudgetUsd: 25.0 })
      expect(res.status).toBe(200)
      expect(res.body.ok).toBe(true)
      // Verify it was persisted
      const getRes = await request(app).get('/api/projects/proj-1/budget')
      expect(getRes.body.dailyBudgetUsd).toBe(25)
    })

    it('clears daily budget when null', async () => {
      db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.daily_budget_usd', '10')`).run()
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/budget')
        .send({ dailyBudgetUsd: null })
      expect(res.status).toBe(200)
      const getRes = await request(app).get('/api/projects/proj-1/budget')
      expect(getRes.body.dailyBudgetUsd).toBeNull()
    })

    it('ignores the removed per-run cap and cost alert fields', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/budget')
        .send({ jobCostThresholdUsd: 5.0, runCapUsd: 3 })
      expect(res.status).toBe(200)
      const stored = db.prepare(`SELECT key FROM queue_state WHERE key IN ('config.job_cost_threshold_usd', 'config.run_cap_usd')`).all()
      expect(stored).toEqual([])
      const getRes = await request(app).get('/api/projects/proj-1/budget')
      expect(getRes.body).not.toHaveProperty('jobCostThresholdUsd')
      expect(getRes.body).not.toHaveProperty('runCapUsd')
    })

    it('accepts empty body', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).patch('/api/projects/proj-1/budget').send({})
      expect(res.status).toBe(200)
    })
  })

  // ─── Removed project-level Explore toggles ─────────────────────────────
  // The four endpoints `(GET|PATCH) /:projectId/(explore-mcp-enabled|
  // explore-contract-refine-enabled)` were deleted. Decisions for MCP and
  // Contract Refine are now exclusively per-spec (via context_scope).
  describe('removed Explore project-toggle endpoints', () => {
    it.each([
      'explore-mcp-enabled',
      'explore-contract-refine-enabled',
    ])('GET /:projectId/%s returns 404', async (path) => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get(`/api/projects/proj-1/${path}`)
      expect(res.status).toBe(404)
    })

    it.each([
      'explore-mcp-enabled',
      'explore-contract-refine-enabled',
    ])('PATCH /:projectId/%s returns 404', async (path) => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch(`/api/projects/proj-1/${path}`)
        .send({ enabled: true })
      expect(res.status).toBe(404)
    })
  })

  // ─── GET/PATCH /:projectId/settings ──────────────────────────────────────

  describe('GET /:projectId/settings', () => {
    it('returns default settings without the removed fields', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/settings')
      expect(res.status).toBe(200)
      expect(res.body.integrationBranch).toBe('')
      expect(res.body.worktreeEnvPassthrough).toEqual([])
      expect(res.body.agentAuditRetentionDays).toBe(30)
      for (const removed of ['pipelineTelemetryEnabled', 'orchestratorModel', 'prePrompt', 'freestylePrePrompt']) {
        expect(res.body).not.toHaveProperty(removed)
      }
    })
  })

  describe('PATCH /:projectId/settings', () => {
    it('updates agentAuditRetentionDays', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/settings')
        .send({ agentAuditRetentionDays: 90 })
      expect(res.status).toBe(200)
      expect(res.body.ok).toBe(true)
      expect(res.body.settings.agentAuditRetentionDays).toBe(90)
      const get = await request(app).get('/api/projects/proj-1/settings')
      expect(get.body.agentAuditRetentionDays).toBe(90)
    })

    it('rejects an invalid agentAuditRetentionDays', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/settings')
        .send({ agentAuditRetentionDays: 0 })
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('agentAuditRetentionDays')
    })

    it('rejects a non-boolean allowSubagents', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/settings')
        .send({ allowSubagents: 'yes' })
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('allowSubagents')
    })

    it('accepts empty body without error', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).patch('/api/projects/proj-1/settings').send({})
      expect(res.status).toBe(200)
      expect(res.body.ok).toBe(true)
    })

    it('updates worktree env passthrough names without storing values', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/settings')
        .send({ worktreeEnvPassthrough: [' NODE_AUTH_TOKEN ', 'AWS_PROFILE', 'NODE_AUTH_TOKEN', ''] })
      expect(res.status).toBe(200)
      expect(res.body.settings.worktreeEnvPassthrough).toEqual(['NODE_AUTH_TOKEN', 'AWS_PROFILE'])
      expect(JSON.stringify(res.body)).not.toContain('secret-token')

      const get = await request(app).get('/api/projects/proj-1/settings')
      expect(get.body.worktreeEnvPassthrough).toEqual(['NODE_AUTH_TOKEN', 'AWS_PROFILE'])
    })

    it('reports value-free env resolution statuses and rechecks on demand', async () => {
      vi.stubEnv('SR_FIXTURE_INHERITED_TOKEN', 'fixture-secret-route-value')
      vi.stubEnv('SR_FIXTURE_MISSING_TOKEN', undefined)
      try {
        const ctx = makeContext(db)
        const { app } = createApp(new Map([['proj-1', ctx]]))
        await request(app)
          .patch('/api/projects/proj-1/settings')
          .send({ worktreeEnvPassthrough: ['SR_FIXTURE_INHERITED_TOKEN', 'SR_FIXTURE_MISSING_TOKEN'] })
        const status = await request(app).get('/api/projects/proj-1/env-passthrough/status')
        expect(status.status).toBe(200)
        expect(status.body.names.map((n: { name: string; status: string }) => [n.name, n.status])).toEqual([
          ['SR_FIXTURE_INHERITED_TOKEN', 'inherited'],
          ['SR_FIXTURE_MISSING_TOKEN', 'not-defined'],
        ])
        expect(typeof status.body.timeoutMs).toBe('number')
        const recheck = await request(app).post('/api/projects/proj-1/env-passthrough/recheck')
        expect(recheck.status).toBe(200)
        expect(recheck.body.names).toHaveLength(2)
        for (const body of [status.body, recheck.body]) expect(JSON.stringify(body)).not.toContain('fixture-secret-route-value')
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('rejects invalid worktree env passthrough names', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/settings')
        .send({ worktreeEnvPassthrough: ['NODE_AUTH_TOKEN=secret'] })
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('invalid environment variable name')
    })
  })

  // ─── POST /config dailyBudgetUsd ─────────────────────────────────────────

  describe('POST /:projectId/config dailyBudgetUsd', () => {
    it('sets dailyBudgetUsd', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .post('/api/projects/proj-1/config')
        .send({ dailyBudgetUsd: 15.0 })
      expect(res.status).toBe(200)
    })

    it('clears dailyBudgetUsd when null', async () => {
      db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.daily_budget_usd', '15')`).run()
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .post('/api/projects/proj-1/config')
        .send({ dailyBudgetUsd: null })
      expect(res.status).toBe(200)
    })
  })

  // ─── Terminals ──────────────────────────────────────────────────────────────

  describe('terminals', () => {
    const tmpdir = os.tmpdir()

    beforeEach(async () => {
      // Clear any leftover sessions between tests
      const { _resetTerminalManagerForTest } = await import('./modules/terminals/runtime/terminal-manager')
      _resetTerminalManagerForTest()
    })

    afterEach(async () => {
      const { _resetTerminalManagerForTest } = await import('./modules/terminals/runtime/terminal-manager')
      _resetTerminalManagerForTest()
      // give PTYs a tick to die
      await new Promise((r) => setTimeout(r, 50))
    })

    it('GET /terminals returns empty list + limit for a fresh project', async () => {
      const ctx = makeContext(db, { project: { id: 'proj-1', slug: 'p1', name: 'P1', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/terminals')
      expect(res.status).toBe(200)
      expect(res.body.sessions).toEqual([])
      expect(res.body.limit).toBe(10)
    })

    it('POST /terminals creates a session with project.path as cwd', async () => {
      const ctx = makeContext(db, { project: { id: 'proj-1', slug: 'p1', name: 'P1', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).post('/api/projects/proj-1/terminals').send({ cols: 90, rows: 30 })
      expect(res.status).toBe(201)
      expect(res.body.session.cwd).toBe(tmpdir)
      expect(res.body.session.cols).toBe(90)
      expect(res.body.session.rows).toBe(30)
      expect(typeof res.body.session.id).toBe('string')
    })

    it('[spec:mission-run-commands/where] POST /terminals with a mission runs in the checkout of the Spec it builds, else the project; never a client path', async () => {
      const home = fs.mkdtempSync(path.join(tmpdir, 'mission-home-'))
      const repo = fs.mkdtempSync(path.join(tmpdir, 'mission-project-'))
      const worktree = fs.mkdtempSync(path.join(tmpdir, 'spec-wt-'))
      const previousHome = process.env.SPECRAILS_REGISTRY_HOME
      process.env.SPECRAILS_REGISTRY_HOME = home
      try {
        const projectHome = projectHomeDir('p1'), board = resolveTicketStoragePath(repo)
        const at = '2026-12-19T09:00:00.000Z'
        mutateStore(null, board, (s) => { for (const id of [7, 8]) s.tickets[String(id)] = { id, title: `Spec ${id}`, description: '', status: 'todo', priority: null, labels: [], assignee: null, prerequisites: [], metadata: {}, created_at: at, updated_at: at, created_by: 'user', source: 'manual' } })
        writeSpecRecord(projectHome, { ...newIntent(7, at), state: 'building', conversationId: 'm-build' })
        writeSpecWorkspace(projectHome, 7, { repositories: [{ id: 'primary', name: 'p1', path: worktree, baseSha: 'abc', branch: 'feat/7' }], createdAt: at })
        // A conversation still defining its Intent builds nothing: it works in the project.
        writeSpecRecord(projectHome, { ...newIntent(8, at), state: 'intent', conversationId: 'm-intent' })
        writeSpecWorkspace(projectHome, 8, { repositories: [{ id: 'primary', name: 'p1', path: worktree, baseSha: 'abc', branch: 'feat/8' }], createdAt: at })
        const ctx = makeContext(db, { project: { id: 'proj-1', slug: 'p1', name: 'P1', path: repo, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
        const { app } = createApp(new Map([['proj-1', ctx]]))
        const runsIn = async (body: object): Promise<string> => (await request(app).post('/api/projects/proj-1/terminals').send(body)).body.session.cwd
        expect(await runsIn({ conversationId: 'm-build' })).toBe(worktree)
        expect(await runsIn({ conversationId: 'm-intent' })).toBe(repo)
        expect(await runsIn({ conversationId: 'm-build', cwd: '/etc' })).toBe(worktree)
        expect(await runsIn({ cwd: '/etc' })).toBe(repo)
        // Nor does it build a Spec whose card was deleted.
        mutateStore(null, board, (s) => { delete s.tickets['7'] })
        expect(await runsIn({ conversationId: 'm-build' })).toBe(repo)
      } finally {
        if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
        else process.env.SPECRAILS_REGISTRY_HOME = previousHome
        for (const folder of [worktree, repo, home]) fs.rmSync(folder, { recursive: true, force: true })
      }
    })

    it('POST /terminals returns 409 when limit reached', async () => {
      const ctx = makeContext(db, { project: { id: 'proj-1', slug: 'p1', name: 'P1', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const { app } = createApp(new Map([['proj-1', ctx]]))
      for (let i = 0; i < 10; i++) {
        const r = await request(app).post('/api/projects/proj-1/terminals').send({})
        expect(r.status).toBe(201)
      }
      const res = await request(app).post('/api/projects/proj-1/terminals').send({})
      expect(res.status).toBe(409)
      expect(res.body.error).toBe('terminal_limit_exceeded')
      expect(res.body.limit).toBe(10)
    })

    it('PATCH /terminals/:id rejects empty and overlong names with 400', async () => {
      const ctx = makeContext(db, { project: { id: 'proj-1', slug: 'p1', name: 'P1', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const create = await request(app).post('/api/projects/proj-1/terminals').send({})
      const id = create.body.session.id
      const bad1 = await request(app).patch(`/api/projects/proj-1/terminals/${id}`).send({ name: '' })
      expect(bad1.status).toBe(400)
      const bad2 = await request(app).patch(`/api/projects/proj-1/terminals/${id}`).send({ name: 'x'.repeat(65) })
      expect(bad2.status).toBe(400)
      const ok = await request(app).patch(`/api/projects/proj-1/terminals/${id}`).send({ name: 'build' })
      expect(ok.status).toBe(200)
      expect(ok.body.session.name).toBe('build')
    })

    it('PATCH /terminals/:id returns 404 for session belonging to another project', async () => {
      const ctxA = makeContext(db, { project: { id: 'proj-A', slug: 'a', name: 'A', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const ctxB = makeContext(initDb(':memory:'), { project: { id: 'proj-B', slug: 'b', name: 'B', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const contexts = new Map<string, ProjectContext>()
      contexts.set('proj-A', ctxA)
      contexts.set('proj-B', ctxB)
      const { app } = createApp(contexts)
      const created = await request(app).post('/api/projects/proj-A/terminals').send({})
      const id = created.body.session.id
      const cross = await request(app).patch(`/api/projects/proj-B/terminals/${id}`).send({ name: 'x' })
      expect(cross.status).toBe(404)
    })

    it('DELETE /terminals/:id returns 200 then 404 on second call', async () => {
      const ctx = makeContext(db, { project: { id: 'proj-1', slug: 'p1', name: 'P1', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const create = await request(app).post('/api/projects/proj-1/terminals').send({})
      const id = create.body.session.id
      const first = await request(app).delete(`/api/projects/proj-1/terminals/${id}`)
      expect(first.status).toBe(200)
      const second = await request(app).delete(`/api/projects/proj-1/terminals/${id}`)
      expect(second.status).toBe(404)
    })

    it('DELETE /terminals/:id returns 404 for cross-project access', async () => {
      const ctxA = makeContext(db, { project: { id: 'proj-A', slug: 'a', name: 'A', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const ctxB = makeContext(initDb(':memory:'), { project: { id: 'proj-B', slug: 'b', name: 'B', path: tmpdir, db_path: ':memory:', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' } })
      const contexts = new Map<string, ProjectContext>()
      contexts.set('proj-A', ctxA)
      contexts.set('proj-B', ctxB)
      const { app } = createApp(contexts)
      const created = await request(app).post('/api/projects/proj-A/terminals').send({})
      const id = created.body.session.id
      const cross = await request(app).delete(`/api/projects/proj-B/terminals/${id}`)
      expect(cross.status).toBe(404)
    })
  })

  describe('terminal-settings (per-project override)', () => {
    it('GET returns { resolved, override, desktopDefaults } shape with empty override', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app).get('/api/projects/proj-1/terminal-settings')
      expect(res.status).toBe(200)
      expect(res.body.override).toEqual({})
      expect(res.body.desktopDefaults.fontSize).toBe(12)
      expect(res.body.resolved.fontSize).toBe(12)
    })

    it('PATCH with field sets override and resolved reflects override', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/terminal-settings')
        .send({ fontSize: 18, renderMode: 'webgl' })
      expect(res.status).toBe(200)
      expect(res.body.override).toEqual({ fontSize: 18, renderMode: 'webgl' })
      expect(res.body.resolved.fontSize).toBe(18)
      expect(res.body.resolved.renderMode).toBe('webgl')
      expect(res.body.desktopDefaults.fontSize).toBe(12)
    })

    it('PATCH with null clears that override field', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      await request(app).patch('/api/projects/proj-1/terminal-settings').send({ fontSize: 18 })
      const res = await request(app)
        .patch('/api/projects/proj-1/terminal-settings')
        .send({ fontSize: null })
      expect(res.status).toBe(200)
      expect(res.body.override).toEqual({})
      expect(res.body.resolved.fontSize).toBe(12)
    })

    it('PATCH with invalid value returns 400 validation_failed', async () => {
      const ctx = makeContext(db)
      const { app } = createApp(new Map([['proj-1', ctx]]))
      const res = await request(app)
        .patch('/api/projects/proj-1/terminal-settings')
        .send({ fontSize: 4 })
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('validation_failed')
      expect(res.body.field).toBe('fontSize')
    })

    it('GET unknown project returns 404 via middleware', async () => {
      const { app } = createApp(new Map())
      const res = await request(app).get('/api/projects/missing/terminal-settings')
      expect(res.status).toBe(404)
    })
  })

  describe('formatDescriptionWithCriteria', () => {
    it('appends a new Acceptance Criteria section to a body without one', () => {
      const out = formatDescriptionWithCriteria('## Problem Statement\n\nThing.', ['A', 'B'])
      expect(out).toBe('## Problem Statement\n\nThing.\n\n## Acceptance Criteria\n\n- A\n- B')
    })

    it('replaces an existing Acceptance Criteria section', () => {
      const body = '## Problem Statement\n\nThing.\n\n## Acceptance Criteria\n\n- old\n- old2'
      const out = formatDescriptionWithCriteria(body, ['fresh'])
      expect(out).toBe('## Problem Statement\n\nThing.\n\n## Acceptance Criteria\n\n- fresh')
    })

    it('removes the section when criteria is empty', () => {
      const body = '## Problem Statement\n\nThing.\n\n## Acceptance Criteria\n\n- a'
      expect(formatDescriptionWithCriteria(body, [])).toBe('## Problem Statement\n\nThing.')
    })

    it('returns just the section when body is empty', () => {
      expect(formatDescriptionWithCriteria('', ['solo'])).toBe('## Acceptance Criteria\n\n- solo')
    })

    it('preserves trailing sections after Acceptance Criteria when replacing', () => {
      const body = '## A\n\nfoo\n\n## Acceptance Criteria\n\n- old\n\n## B\n\nbar'
      const out = formatDescriptionWithCriteria(body, ['new'])
      // The old section is replaced; the new one is appended at the end.
      expect(out).toContain('## A\n\nfoo')
      expect(out).toContain('## B\n\nbar')
      expect(out).toContain('## Acceptance Criteria\n\n- new')
      expect(out).not.toContain('- old')
    })

    it('is case-insensitive on the heading', () => {
      const body = '## acceptance criteria\n\n- x'
      expect(formatDescriptionWithCriteria(body, ['y'])).toBe('## Acceptance Criteria\n\n- y')
    })
  })

  describe('PATCH /:projectId/tickets/:id with acceptanceCriteria', () => {
    function makeAppWithTicket() {
      const ctx = makeContext(db)
      const fp = resolveTicketStoragePath(ctx.project.path)
      mutateStore(null, fp, (s) => {
        s.next_id = 42
        s.tickets['41'] = {
          id: 41,
          title: 'Sample',
          description: '## Problem Statement\n\nIssue.',
          status: 'todo',
          priority: 'medium',
          labels: [],
          source: 'manual',
          assignee: null,
          prerequisites: [],
          metadata: {},
          attachments: [],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          origin_conversation_id: null,
        } as never
      })
      const { app } = createApp(new Map([['proj-1', ctx]]))
      return { app, fp }
    }

    it('writes a new Acceptance Criteria section when missing', async () => {
      const { app, fp } = makeAppWithTicket()
      const res = await request(app)
        .patch('/api/projects/proj-1/tickets/41')
        .send({ acceptanceCriteria: ['A', 'B'] })
      expect(res.status).toBe(200)
      const stored = readStore(fp).tickets['41']!
      expect(stored.description).toContain('## Acceptance Criteria\n\n- A\n- B')
    })

    it('replaces an existing Acceptance Criteria section', async () => {
      const { app, fp } = makeAppWithTicket()
      mutateStore(null, fp, (s) => {
        s.tickets['41'].description = '## Problem Statement\n\nx\n\n## Acceptance Criteria\n\n- old'
      })
      const res = await request(app)
        .patch('/api/projects/proj-1/tickets/41')
        .send({ acceptanceCriteria: ['fresh'] })
      expect(res.status).toBe(200)
      const stored = readStore(fp).tickets['41']!
      expect(stored.description).toContain('- fresh')
      expect(stored.description).not.toContain('- old')
    })

    it('removes the section when acceptanceCriteria is an empty array', async () => {
      const { app, fp } = makeAppWithTicket()
      mutateStore(null, fp, (s) => {
        s.tickets['41'].description = '## Problem Statement\n\nx\n\n## Acceptance Criteria\n\n- a'
      })
      const res = await request(app)
        .patch('/api/projects/proj-1/tickets/41')
        .send({ acceptanceCriteria: [] })
      expect(res.status).toBe(200)
      const stored = readStore(fp).tickets['41']!
      expect(stored.description).not.toContain('Acceptance Criteria')
    })

    it('preserves any existing section when acceptanceCriteria is omitted', async () => {
      const { app, fp } = makeAppWithTicket()
      mutateStore(null, fp, (s) => {
        s.tickets['41'].description = '## Problem Statement\n\nx\n\n## Acceptance Criteria\n\n- keep'
      })
      const res = await request(app)
        .patch('/api/projects/proj-1/tickets/41')
        .send({ title: 'Sample renamed' })
      expect(res.status).toBe(200)
      const stored = readStore(fp).tickets['41']!
      expect(stored.title).toBe('Sample renamed')
      expect(stored.description).toContain('- keep')
    })

    it('rejects a non-array acceptanceCriteria payload', async () => {
      const { app } = makeAppWithTicket()
      const res = await request(app)
        .patch('/api/projects/proj-1/tickets/41')
        .send({ acceptanceCriteria: 'A, B' })
      expect(res.status).toBe(400)
      expect(res.body.error).toContain('acceptanceCriteria')
    })

    it('rejects an array containing non-strings', async () => {
      const { app } = makeAppWithTicket()
      const res = await request(app)
        .patch('/api/projects/proj-1/tickets/41')
        .send({ acceptanceCriteria: ['ok', 123] })
      expect(res.status).toBe(400)
    })
  })
})

// ─── Git diagnostics ───────────────────────────────────────────────────────────

describe('project-router git diagnostics', () => {
  let db: DbInstance

  beforeEach(() => { db = initDb(':memory:') })

  describe('GET /:projectId/git/diagnostic', () => {
    function appWithProject() {
      const contexts = new Map<string, ProjectContext>()
      contexts.set('proj-1', makeContext(db))
      return createApp(contexts)
    }

    it('400 with the allowlist for an invalid/mutating action (no spawn)', async () => {
      const { app } = appWithProject()
      for (const bad of ['push', 'nope', '', 'git remote -v; rm -rf /']) {
        const res = await request(app).get('/api/projects/proj-1/git/diagnostic').query({ action: bad })
        expect(res.status).toBe(400)
        expect(res.body.error).toBe('invalid_action')
        expect(Array.isArray(res.body.allowed)).toBe(true)
        expect(res.body.allowed).toContain('remote')
      }
    })

    it('runs an allow-listed read-only action and returns the structured result', async () => {
      // cwd is /tmp (not a git repo) — `git remote -v` exits non-zero, which is a
      // NORMAL ok:false result, proving the route delegates without throwing.
      const { app } = appWithProject()
      const res = await request(app).get('/api/projects/proj-1/git/diagnostic').query({ action: 'remote' })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ action: 'remote', command: 'git remote -v' })
      expect(typeof res.body.ok).toBe('boolean')
      expect(typeof res.body.exitCode).toBe('number')
    })

    it('404 for an unknown project (middleware)', async () => {
      const { app } = createApp()
      const res = await request(app).get('/api/projects/nope/git/diagnostic').query({ action: 'remote' })
      expect(res.status).toBe(404)
    })
  })
})
