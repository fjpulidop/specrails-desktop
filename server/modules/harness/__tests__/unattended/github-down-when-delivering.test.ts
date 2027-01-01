// The Spec is finished and for a while there is no way to GitHub, it takes the person to sign, or the reviewer has nobody to
// answer it. The agent asks to deliver again and again, and the Spec stops saying that Specrails itself failed, with the work done.
import { execFileSync } from 'child_process'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const deliverMock = vi.fn()
vi.mock('../../runtime/deliver-service', () => ({ deliver: (...args: unknown[]) => deliverMock(...args), stop: vi.fn(), takeBackDelivery: vi.fn() }))
// The tool of the agent calls the routes of this very app.
vi.mock('../../../../mcp/tools/types', async original => {
  const types = await original<typeof import('../../../../mcp/tools/types')>()
  return { ...types, requireProject: () => ({ project: { id: 'shop' } }), apiCall: async (_: unknown, method: 'GET' | 'POST', route: string, sent: object) => {
    const { status, body } = await request(app)[method === 'GET' ? 'get' : 'post'](`/api${route}`).set(callerMark({ kind: 'agent', mission: 'c' })).send(sent)
    if (status >= 400) throw new types.McpApiError(String(body.detail ?? body.error), status, body)
    return body
  } }
})

import { callerMark } from '../../../../caller'
import { initDb } from '../../../../db'
import { initDesktopDb } from '../../../../desktop-db'
import { projectHomeDir } from '../../../../install-config-path'
import type { ProjectContext, ProjectRegistry } from '../../../../project-registry'
import { createProjectRouter } from '../../../../project-router'
import type { McpToolContext } from '../../../../mcp/tools/types'
import { specAction } from '../../../../mcp/v2/tools/mission-spec'
import { allAccepted } from '../../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, saveSpec, startBuilding } from '../../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../../specs/runtime/spec-records'
import type { BuildEnv } from '../../runtime/build-service'
import { HarnessFailure } from '../../runtime/harness-failure'
import { setHarnessSessionHost } from '../../runtime/harness-hosts'
import { presentIntent } from '../../runtime/intent-service'
import { superviseRails, type RailPorts } from '../../runtime/rail-supervisor'
import { railRows } from '../../runtime/rail-view'
import { writeSpecWorkspace } from '../../runtime/spec-workspace'

let root: string, repo: string, env: BuildEnv, app: express.Express, before: string | undefined, turns: number
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'github-down-'))
  repo = path.join(root, 'shop')
  fs.mkdirSync(path.join(repo, '.specrails'), { recursive: true })
  execFileSync('git', ['init', '-q', repo])
  before = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = path.join(root, 'home')
  for (const method of ['log', 'warn', 'info', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
  const ctx = { project: { id: 'shop', slug: 'shop', name: 'Shop', path: repo, db_path: ':memory:', added_at: '', last_seen_at: '' }, db: initDb(':memory:'), queueManager: { getJobs: () => [] }, setupManager: {}, proposalManager: {}, specLauncherManager: {},
    ticketWatcher: { notifyDesktopWrite: () => {}, start: () => {}, close: () => {} }, broadcast: () => {}, dailyBudgetRejection: () => null } as unknown as ProjectContext
  app = express().use(express.json()).use('/api/projects', createProjectRouter({ desktopDb: initDesktopDb(':memory:'), getContext: () => ctx, getContextByPath: () => undefined, touchProject: () => {}, listContexts: () => [ctx] } as unknown as ProjectRegistry))
  setHarnessSessionHost({ acquire: vi.fn(), track: vi.fn(), untrack: vi.fn() } as never)
  env = { projectHome: projectHomeDir('shop'), ticketStorePath: path.join(repo, '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted, verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async () => 'c1') } as unknown as BuildEnv['verification'] }
  deliverMock.mockReset(); turns = 0
})
afterEach(() => {
  if (before === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = before
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

/** A Spec being built with nobody present, and what the supervisor sees of it. */
function rail(): { id: number; look: () => Promise<unknown>; standing: () => string } {
  const id = presentIntent(PERSON, env, { conversationId: 'c' }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), 'alone', at, 'c'))
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: 'a'.repeat(40), branch: 'spec/1' }], createdAt: new Date().toISOString() })
  const ports: RailPorts = { projects: () => [{ projectId: 'shop', env }], conversation: () => ({ turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 0.5, turnsEnded: turns }), unattended: () => null, capacity: () => 2, now: () => new Date(),
    say: () => {}, note: () => {}, interrupt: async () => {}, ci: async () => ({ state: 'none' }), pullRequest: async () => 'open', changed: () => {}, moved: () => {}, delivering: () => false } as RailPorts
  return { id, look: () => superviseRails(ports), standing: () => railRows(env, { facts: ports.conversation, delivering: () => false, limitSpent: () => null }).find(row => row.id === id)!.standing }
}
type Needs = { of: string; why: string; said: string }
/** What a delivery throws: with what was not there (git, or the engine of its reviewer), when it is something that passes. */
const failure = (message: string, needs?: Needs): Error => Object.assign(new HarnessFailure(message), needs ? { needs } : {})
const AWAY = "fatal: unable to access 'https://github.com/example/shop.git/': Could not resolve host: github.com"
/** The agent asks to deliver, is told that it could not be, and its turn ends. */
async function asksToDeliver(id: number): Promise<void> {
  expect((await request(app).post(`/api/projects/shop/tickets/${id}/build/deliver`).send({})).status).toBeGreaterThanOrEqual(400)
  turns += 1
}

describe('a finished Spec that cannot be delivered', () => {
  it.each([
    ['there is no way to GitHub', 'The branch of App could not be pushed', { of: 'git', why: 'network', said: AWAY }],
    ['GitHub asks to sign in', 'The branch of App could not be pushed', { of: 'git', why: 'signin', said: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" }],
    ['nobody is there to sign the commit', 'The work in App could not be committed', { of: 'git', why: 'signin', said: 'error: gpg failed to sign the data' }],
    ['its reviewer has used up the plan', "The agent's turn ended as failed", { of: 'codex', why: 'quota', said: "You've hit your usage limit." }],
    ['the service of its reviewer is down', "The agent's turn ended as failed", { of: 'codex', why: 'provider', said: 'API Error: 529 Overloaded' }],
  ])('because %s: it does not stop, it waits', async (_, what, needs) => {
    const { id, look, standing } = rail()
    await look()
    deliverMock.mockRejectedValue(failure(`${what}: ${needs.said}`, needs))
    await asksToDeliver(id); await asksToDeliver(id); await asksToDeliver(id)
    await look()
    expect([loadSpec(env, id).record.state, loadSpec(env, id).record.stop?.reason]).toEqual(['building', undefined])
    expect(standing()).toMatch(/^paused-/)
  })

  // An agent that works alone and reads that it has to stop, stops: the finished work ends as if it needed the person.
  it('is not told to stop by the answer that its agent reads', async () => {
    rail()
    const answer = () => specAction({ firstPartyAgent: true, originConversationId: 'c' } as unknown as McpToolContext, { action: 'deliver', input: {} }).then(() => 'delivered', (error: Error) => error.message)
    deliverMock.mockRejectedValue(failure(`The branch of App could not be pushed: ${AWAY}`, { of: 'git', why: 'network', said: AWAY }))
    expect(await answer()).toMatch(/could not be pushed/)
    expect(await answer()).not.toMatch(/Try once more|tell the person and stop/)
    deliverMock.mockRejectedValue(new HarnessFailure('The verification left no result to read.'))
    expect(await answer()).toMatch(/Try once more; if it fails again, tell the person and stop/)
  })

  it('because Specrails itself failed twice: it stops', async () => {
    const { id, look } = rail()
    await look()
    deliverMock.mockRejectedValue(new HarnessFailure('The verification left no result to read.'))
    await asksToDeliver(id); await asksToDeliver(id)
    await look()
    expect(loadSpec(env, id).record).toMatchObject({ state: 'stopped', stop: { rule: 'specrailsFailure' } })
  })
})
