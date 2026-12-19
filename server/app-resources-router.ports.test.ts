import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express, { Router } from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAppResourceRoutes } from './app-resources-router'
import { projectHomeDir } from './install-config-path'
import { writeSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { newIntent } from './modules/specs/domain/spec-record'
import { writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { runPortLeases } from './modules/terminals/runtime/run-port-leases'

const ORIG_HOME = process.env.SPECRAILS_REGISTRY_HOME
let home = ''
afterEach(() => {
  if (ORIG_HOME === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = ORIG_HOME
  fs.rmSync(home, { recursive: true, force: true })
})
beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ports-route-')))
  process.env.SPECRAILS_REGISTRY_HOME = home
})

describe('GET /api/resources/ports', () => {
  it('labels each listening port with the Spec whose checkout serves it and flags squatters', async () => {
    const worktree = path.join(home, '.specrails', 'projects', 'app', 'worktrees', 'spec-7', 'ticket-7')
    fs.mkdirSync(worktree, { recursive: true })
    const lease = runPortLeases.lease(worktree)!
    // The Spec being built there, and an earlier one of the same chain that shares the checkout.
    const projectHome = projectHomeDir('app')
    const checkout = { repositories: [{ id: 'primary', name: 'app', path: worktree, baseSha: 'abc', branch: 'feat/7-x' }], createdAt: '2026-12-19T10:00:00.000Z' }
    writeSpecRecord(projectHome, { ...newIntent(6, '2026-12-19T09:00:00.000Z'), state: 'delivered' })
    writeSpecWorkspace(projectHome, 6, checkout)
    writeSpecRecord(projectHome, { ...newIntent(7, '2026-12-19T09:00:00.000Z'), state: 'building', mode: 'alone' })
    writeSpecWorkspace(projectHome, 7, checkout)
    const registry = { listContexts: () => [{ project: { id: 'p1', name: 'Web app', slug: 'app' } }], getProjectRow: () => undefined, desktopDb: undefined }
    const app = express()
    const router = Router()
    registerAppResourceRoutes(router, registry as never, {
      readProcessTable: async () => [],
      readListeners: async () => ({ supported: true, scannedAt: 5, listeners: [
        { port: lease.start, host: '*', pid: 10, command: 'node', cwd: path.join(worktree, 'web') },
        { port: lease.start + 1, host: '*', pid: 11, command: 'python', cwd: '/tmp' },
        { port: 5432, host: '*', pid: 12, command: 'postgres', cwd: '/' },
      ] }),
    })
    app.use('/api', router)
    const res = await request(app).get('/api/resources/ports').expect(200)
    const spec = { projectId: 'p1', projectName: 'Web app', specId: 7, branch: 'feat/7-x' }
    expect(res.body.supported).toBe(true)
    expect(res.body.ports).toEqual([
      expect.objectContaining({ port: lease.start, confidence: 'cwd', squatting: false, worktreePath: worktree, assigned: { start: lease.start, end: lease.end }, spec }),
      expect.objectContaining({ port: lease.start + 1, confidence: 'none', squatting: true, spec }),
    ])
    expect(res.body.leases).toEqual([{ worktreePath: worktree, start: lease.start, end: lease.end, spec }])
  })

  it('names no Spec for a leased checkout that none of the open projects knows', async () => {
    const worktree = path.join(home, '.specrails', 'projects', 'gone', 'worktrees', 'spec-1', 'ticket-1')
    fs.mkdirSync(worktree, { recursive: true })
    const lease = runPortLeases.lease(worktree)!
    const registry = { listContexts: () => [{ project: { id: 'p1', name: 'Web app', slug: 'app' } }], getProjectRow: () => undefined, desktopDb: undefined }
    const app = express()
    const router = Router()
    registerAppResourceRoutes(router, registry as never, { readProcessTable: async () => [], readListeners: async () => ({ supported: true, scannedAt: 5, listeners: [] }) })
    app.use('/api', router)
    const res = await request(app).get('/api/resources/ports').expect(200)
    expect(res.body.leases).toEqual([{ worktreePath: worktree, start: lease.start, end: lease.end, spec: null }])
  })
})
