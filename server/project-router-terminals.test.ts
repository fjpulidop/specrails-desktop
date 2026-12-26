import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express, { Router, type Express } from 'express'
import request from 'supertest'
import { initDb } from './db'
import { initDesktopDb } from './desktop-db'
import { createAgentConversation } from './modules/agents/runtime/agent-store'
import { registerTerminalsRoutes } from './project-router-terminals'
import { missionCheckout } from './modules/terminals/runtime/mission-checkout'
import { getTerminalManager, TerminalLimitExceededError } from './modules/terminals/runtime/terminal-manager'
import type { ProjectRoutesDeps } from './project-router-helpers'

vi.mock('./modules/terminals/runtime/mission-checkout', () => ({ missionCheckout: vi.fn(() => null) }))

const URL = '/api/projects/p1/terminals'
const meta = { id: 't1', projectId: 'p1', name: 'x', shell: '/bin/zsh', cwd: '/p', cols: 80, rows: 24, createdAt: 1 }
let app: Express
let mission: string

beforeEach(() => {
  const desktopDb = initDesktopDb(':memory:')
  mission = createAgentConversation(desktopDb, { title: `Sign in with a passkey ${'x'.repeat(60)}` } as never).id
  const router = Router()
  const project = { id: 'p1', slug: 'p1', name: 'One', path: '/p', provider: 'claude' }
  registerTerminalsRoutes({ router, registry: { desktopDb }, ctx: () => ({ db: initDb(':memory:'), project }) } as unknown as ProjectRoutesDeps)
  app = express().use(express.json()).use('/api/projects', router)
})
afterEach(() => { vi.restoreAllMocks() })

describe('the terminals of a project', () => {
  it('a command of a mission goes to the terminal they share, where the mission works, with its name', async () => {
    const shared = vi.spyOn(getTerminalManager(), 'sharedInTurn').mockResolvedValue(meta)
    vi.mocked(missionCheckout).mockReturnValueOnce({ path: '/checkout' } as never)
    const res = await request(app).post(URL).send({ conversationId: mission, shared: true, run: 'npm test', runId: 'r-1', cols: 120 })
    expect(res.status).toBe(201)
    expect(res.body).toEqual({ session: meta, shared: true })
    expect(shared).toHaveBeenCalledWith('p1', expect.objectContaining({ conversationId: mission, cwd: '/checkout', cols: 120, projectSlug: 'p1', run: { id: 'r-1', command: 'npm test' }, settings: expect.objectContaining({ shellIntegrationEnabled: true }) }))
    const { name } = shared.mock.calls[0]![1]
    expect(name).toMatch(/^Sign in with a passkey/)
    expect(name).toHaveLength(64)
  })

  it('without a command, it is the terminal itself', async () => {
    const shared = vi.spyOn(getTerminalManager(), 'sharedInTurn').mockResolvedValue(meta)
    expect((await request(app).post(URL).send({ conversationId: mission, shared: true, name: '1' })).body.shared).toBe(true)
    expect(shared.mock.calls[0]![1]).toMatchObject({ name: '1' })
    expect(shared.mock.calls[0]![1]).not.toHaveProperty('run')
  })

  it('where they cannot share one, each runs on its own', async () => {
    vi.spyOn(getTerminalManager(), 'sharedInTurn').mockResolvedValue(null)
    const create = vi.spyOn(getTerminalManager(), 'create').mockReturnValue(meta)
    const alone = await request(app).post(URL).send({ conversationId: mission, shared: true, run: 'npm test', runId: 'r-1' })
    expect(alone.body).toEqual({ session: meta, shared: false })
    expect(create).toHaveBeenLastCalledWith('p1', expect.objectContaining({ name: 'npm test', holdForViewer: true, command: expect.objectContaining({ args: expect.arrayContaining(['npm test']) }) }))
    await request(app).post(URL).send({ name: 'zsh' })
    expect(create.mock.lastCall![1]).not.toHaveProperty('command')
  })

  it('refuses what is not one command, and says when there is no room', async () => {
    const shared = vi.spyOn(getTerminalManager(), 'sharedInTurn').mockRejectedValue(new TerminalLimitExceededError())
    for (const body of [{ run: 'a\nb' }, { run: '' }, { run: 'ls\x1b' }, { run: 'ls', runId: '../x' }, { run: 'ls' }]) {
      expect((await request(app).post(URL).send({ conversationId: mission, shared: true, ...body })).body).toEqual({ error: 'terminal_run_invalid' })
    }
    expect(shared).not.toHaveBeenCalled()
    expect((await request(app).post(URL).send({ conversationId: mission, shared: true })).status).toBe(409)
  })

  it('stops a command, not its terminal', async () => {
    const stop = vi.spyOn(getTerminalManager(), 'stopCommand').mockReturnValueOnce(true)
    expect((await request(app).post(`${URL}/t1/stop`).send({ runId: 'r-1' })).status).toBe(200)
    expect(stop).toHaveBeenCalledWith('p1', 't1', 'r-1')
    expect((await request(app).post(`${URL}/t1/stop`).send({ runId: 'r-2' })).status).toBe(404)
    expect((await request(app).post(`${URL}/t1/stop`).send({})).status).toBe(404)
  })
})
