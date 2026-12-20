import { describe, expect, it, vi, beforeEach } from 'vitest'
import express, { Router } from 'express'
import request from 'supertest'
import type { ProcessSample } from './modules/terminals/domain/mission-resources'

const mocks = vi.hoisted(() => ({
  agent: { activeConversationIds: vi.fn(() => ['m1']), getProcessPids: vi.fn((): number[] => [210]) },
  background: vi.fn(() => [
    { processId: 'bp1', pid: 300, command: 'npm run dev', status: 'running', chatId: 'm1', projectId: 'p1' },
    { processId: 'bp2', pid: 301, command: 'old', status: 'exited', chatId: 'm1', projectId: 'p1' },
    // Work Specrails runs itself (the app's own tests): listed only while one of its steps has a process.
    { processId: 'bp3', pid: 0, command: 'App tests · iOS', status: 'running', chatId: 'm1', projectId: 'p1', observed: true },
  ]),
  terminals: vi.fn(() => [{ id: 't1', projectId: 'p1', name: 'zsh', pid: 400 }]),
}))
vi.mock('./modules/terminals/runtime/app-resources', async (load) => ({ ...(await load<typeof import('./modules/terminals/runtime/app-resources')>()), logicalCores: () => 1 }))
vi.mock('./modules/missions/runtime/agent-chat-registry', () => ({ getAgentChatManager: () => mocks.agent }))
vi.mock('./transient-children', () => ({ listBackgroundProcesses: mocks.background }))
vi.mock('./modules/terminals/runtime/terminal-manager', () => ({ getTerminalManager: () => ({ listProcessRoots: mocks.terminals }) }))

import { listAppResourceRoots, registerAppResourceRoutes } from './app-resources-router'

const SERVER = 100
const MB = 1024 * 1024
const table: ProcessSample[] = [
  { pid: SERVER, ppid: 1, cpuPercent: 4, rssBytes: 150 * MB, command: 'node server' },
  { pid: 200, ppid: SERVER, cpuPercent: 10, rssBytes: 300 * MB, command: 'claude -p' },
  { pid: 210, ppid: SERVER, cpuPercent: 1, rssBytes: 100 * MB, command: 'codex exec' },
  { pid: 300, ppid: SERVER, cpuPercent: 2, rssBytes: 80 * MB, command: 'npm run dev' },
  { pid: 400, ppid: SERVER, cpuPercent: 0, rssBytes: 5 * MB, command: '/bin/zsh' },
  { pid: 500, ppid: SERVER, cpuPercent: 0, rssBytes: 20 * MB, command: 'git fetch' },
]

const desktopDb = { prepare: () => ({ get: () => ({ title: 'Desktop mission', pinned_project_id: 'p1' }) }) }
const registry = {
  desktopDb,
  getProjectRow: (id: string) => (id === 'p1' ? { id: 'p1', name: 'Web app' } : undefined),
  listContexts: () => [{ project: { id: 'p1', name: 'Web app', slug: 'web-app' } }],
} as never

describe('listAppResourceRoots', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists agent sessions, live background processes and terminals with owners', () => {
    const roots = listAppResourceRoots(registry, table)
    expect(roots).toEqual([
      { category: 'missions', label: 'Desktop mission', pid: 210, chatId: 'm1', projectId: 'p1', projectName: 'Web app' },
      { category: 'background', label: 'npm run dev', pid: 300, chatId: 'm1', projectId: 'p1', projectName: 'Web app' },
      { category: 'terminals', label: 'zsh', pid: 400, projectId: 'p1', projectName: 'Web app' },
    ])
    expect(mocks.agent.getProcessPids).toHaveBeenCalledWith('m1', table)
  })
})

describe('GET /api/resources', () => {
  it('returns totals, categories and history from one table read', async () => {
    const read = vi.fn(async () => table)
    const router = Router()
    registerAppResourceRoutes(router, registry, { readProcessTable: read, serverPid: SERVER })
    const app = express().use('/api', router)

    const res = await request(app).get('/api/resources').expect(200)
    expect(read).toHaveBeenCalledTimes(1)
    expect(res.body).toMatchObject({
      supported: true,
      totals: { processCount: 6, memoryBytes: 655 * MB, cpuPercent: 17 },
      history: [expect.objectContaining({ processCount: 6 })],
    })
    // An agent CLI nobody registered (pid 200) is still counted, by its command line.
    expect(res.body.categories.map((c: { id: string }) => c.id)).toEqual(['missions', 'background', 'terminals', 'agent-cli', 'git', 'server'])
    expect(res.body.categories[0].items).toEqual([
      { label: 'Desktop mission', projectId: 'p1', projectName: 'Web app', chatId: 'm1', cpuPercent: 1, memoryBytes: 100 * MB, processCount: 1 },
    ])
    expect(res.body.categories[3]).toMatchObject({ processCount: 1, memoryBytes: 300 * MB, cpuPercent: 10 })
    expect(typeof res.body.measuredAt).toBe('number')
  })

  it('shuts down a simulator Tapflow runs, by its id, and refuses anything else', async () => {
    const shutdownDevice = vi.fn(async (_table: unknown, id: string) => (id === 'D656F70B-FFE8-46C9-83BE-D1FBC13B8779' ? { ok: true as const, name: 'iPhone 17 Pro (iOS Simulator)' } : { ok: false as const, status: 404, error: 'No simulator or emulator with that id is running under Tapflow.' }))
    const router = Router()
    registerAppResourceRoutes(router, registry, { readProcessTable: async () => table, serverPid: SERVER, shutdownDevice })
    const app = express().use('/api', router)
    expect((await request(app).post('/api/resources/devices/D656F70B-FFE8-46C9-83BE-D1FBC13B8779/shutdown').expect(200)).body).toEqual({ ok: true, name: 'iPhone 17 Pro (iOS Simulator)' })
    await request(app).post('/api/resources/devices/avd:tapflow-phone/shutdown').expect(404)
    await request(app).post('/api/resources/devices/..%2F..%2Fetc/shutdown').expect(400)
    expect(shutdownDevice).toHaveBeenCalledTimes(2)
  })

  it('answers 500 when sampling throws', async () => {
    const router = Router()
    registerAppResourceRoutes(router, registry, { readProcessTable: async () => { throw new Error('boom') }, serverPid: SERVER })
    const res = await request(express().use('/api', router)).get('/api/resources').expect(500)
    expect(res.body).toEqual({ error: 'boom' })
  })
})
