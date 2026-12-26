import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'

import { addProject, initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { AgentChatManager } from './agent-chat-manager'
import { createAgentChatRouter } from './agent-chat-router'
import { createMissionFileSearch, FILE_LISTING_TTL_MS, fuzzyPathScore, rankMissionFiles, type MissionFileRoot } from './mission-file-search'
import { toolInputDetail, TOOL_DETAIL_MAX_CHARS } from './mission-tool-detail'

const root = (name: string, worktree = false): MissionFileRoot => ({ repositoryId: `r-${name}`, repositoryName: name, path: `/tmp/${name}`, worktree })

describe('@file fuzzy ranking', () => {
  it('matches letters in order, best in the file name, exact paths first', () => {
    expect(fuzzyPathScore('agcomp', 'client/src/AgentComposer.tsx')).not.toBeNull()
    expect(fuzzyPathScore('xyz', 'client/src/AgentComposer.tsx')).toBeNull()
    const entries = ['client/src/AgentComposer.tsx', 'client/src/agent/compose-utils.ts', 'docs/agent-components.md', 'server/a.ts']
      .map((rel) => ({ root: root('app'), rel }))
    expect(rankMissionFiles(entries, 'agcomp', 10).map((match) => match.path)[0]).toBe('client/src/AgentComposer.tsx')
    expect(rankMissionFiles(entries, 'server/a.ts', 10)[0].path).toBe('server/a.ts')
    expect(rankMissionFiles(entries, 'a.ts', 1)).toHaveLength(1)
    expect(rankMissionFiles(entries, 'zzz', 10)).toEqual([])
  })

  it('lists each root once per short window and reports roots it cannot read', async () => {
    let now = 0
    const listEntries = vi.fn(async (dir: string) => {
      if (dir.endsWith('broken')) throw new Error('EACCES')
      return { entries: [{ rel: 'src', isDir: true }, { rel: 'src/limits.ts', isDir: false }, { rel: 'README.md', isDir: false }], truncated: dir.endsWith('big') }
    })
    const search = createMissionFileSearch({ listEntries, now: () => now })
    const first = await search([root('app'), root('broken'), root('big', true)], 'limits', 10)
    expect(first.matches.map((match) => [match.repositoryName, match.path, match.worktree])).toEqual([['app', 'src/limits.ts', false], ['big', 'src/limits.ts', true]])
    expect(first).toMatchObject({ truncated: true, unavailable: ['broken'] })
    await search([root('app')], 'readme', 10)
    expect(listEntries.mock.calls.filter(([dir]) => dir.endsWith('app'))).toHaveLength(1)
    now += FILE_LISTING_TTL_MS + 1
    await search([root('app')], 'readme', 10)
    expect(listEntries.mock.calls.filter(([dir]) => dir.endsWith('app'))).toHaveLength(2)
  })

  it('reads a real tree through the code explorer listing (deny-list applied)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mission-files-'))
    try {
      fs.mkdirSync(path.join(dir, 'src'))
      fs.writeFileSync(path.join(dir, 'src', 'AgentComposer.tsx'), 'x')
      fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1')
      const found = await createMissionFileSearch()([{ repositoryId: 'r', repositoryName: 'repo', path: dir, worktree: false }], 'agcomp', 5)
      expect(found.matches.map((match) => match.path)).toEqual(['src/AgentComposer.tsx'])
      expect((await createMissionFileSearch()([{ repositoryId: 'r', repositoryName: 'repo', path: dir, worktree: false }], 'env', 5)).matches).toEqual([])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('GET /api/agent/conversations/:id/files', () => {
  let db: DbInstance
  let search: ReturnType<typeof vi.fn>
  let worktrees: Array<{ name: string; path: string }> | null
  const app = () => {
    const server = express()
    server.use(express.json())
    server.use('/api/agent', createAgentChatRouter({
      manager: { intentWorktrees: () => worktrees } as unknown as AgentChatManager,
      desktopDb: db,
      fileSearch: search as unknown as ReturnType<typeof createMissionFileSearch>,
    }))
    return server
  }
  beforeEach(() => {
    db = initDesktopDb(':memory:')
    worktrees = null
    search = vi.fn(async (roots: MissionFileRoot[]) => ({ matches: [{ ...roots[0], path: 'src/limits.ts', score: 40 }], truncated: false, unavailable: [] }))
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('searches the pinned project\'s repositories, or the Intent worktrees while one is active', async () => {
    addProject(db, { id: 'p1', slug: 'shop', name: 'shop', path: os.tmpdir() })
    const mission = createAgentConversation(db, { pinnedProjectId: 'p1' })
    const project = await request(app()).get(`/api/agent/conversations/${mission.id}/files?q=lim&limit=5`)
    expect(project.status).toBe(200)
    expect(project.body).toEqual({ scope: 'project', truncated: false, matches: [{ repositoryId: 'primary-p1', repositoryName: 'shop', path: 'src/limits.ts', worktree: false }] })
    expect(search).toHaveBeenLastCalledWith([expect.objectContaining({ path: os.tmpdir(), worktree: false })], 'lim', 5)

    worktrees = [{ name: 'shop', path: '/tmp/wt/shop' }]
    const intent = await request(app()).get(`/api/agent/conversations/${mission.id}/files?q=lim`)
    expect(intent.body.scope).toBe('worktree')
    expect(search).toHaveBeenLastCalledWith([{ repositoryId: 'primary-p1', repositoryName: 'shop', path: '/tmp/wt/shop', worktree: true }], 'lim', 20)
  })

  it('the pictures that a mission shows are looked for in the same folders', async () => {
    addProject(db, { id: 'p1', slug: 'shop', name: 'shop', path: os.tmpdir() })
    const mission = createAgentConversation(db, { pinnedProjectId: 'p1' }), manager = new AgentChatManager(() => {}, db, 4200)
    try {
      expect(manager.folders(mission.id)).toEqual([os.tmpdir()])
      expect(manager.folders(createAgentConversation(db, {}).id)).toEqual([])
      // While it builds a Spec, only its worktrees: what is in the project is not what it has done.
      manager.setFlowTurnContext({ forConversation: () => ({ flowId: 'f1', cwd: '/w/shop', worktrees: [{ name: 'shop', path: '/w/shop' }, { name: 'web', path: '/w/web' }] }) } as unknown as Parameters<AgentChatManager['setFlowTurnContext']>[0])
      expect(manager.folders(mission.id)).toEqual(['/w/shop', '/w/web'])
    } finally { await manager.shutdown() }
  })

  it('validates the query, the mission and a mission without a project', async () => {
    const home = createAgentConversation(db, {})
    expect((await request(app()).get(`/api/agent/conversations/${home.id}/files?q=x`)).body).toEqual({ scope: 'none', matches: [], truncated: false })
    expect((await request(app()).get(`/api/agent/conversations/${home.id}/files`)).status).toBe(400)
    expect((await request(app()).get(`/api/agent/conversations/${home.id}/files?q=${'x'.repeat(201)}`)).status).toBe(400)
    expect((await request(app()).get('/api/agent/conversations/ghost/files?q=x')).status).toBe(404)
    expect(search).not.toHaveBeenCalled()
  })
})

describe('agent_tool detail', () => {
  it('carries the whole input when the preview was cut, and stays parseable when clipped', () => {
    const input = { file_path: '/a.ts', old_string: 'x'.repeat(500), new_string: 'y' }
    const whole = toolInputDetail(input, JSON.stringify(input).slice(0, 200))
    expect(whole).toEqual({ detail: JSON.stringify(input), truncated: false })
    expect(toolInputDetail({ a: 1 }, '{"a":1}')).toBeNull()
    expect(toolInputDetail(undefined)).toBeNull()
    expect(toolInputDetail({})).toBeNull()
    const huge = toolInputDetail({ file_path: '/b.ts', content: 'z'.repeat(TOOL_DETAIL_MAX_CHARS * 2) })!
    expect(huge.truncated).toBe(true)
    expect(huge.detail.length).toBeLessThanOrEqual(TOOL_DETAIL_MAX_CHARS)
    const parsed = JSON.parse(huge.detail) as { file_path: string; content: string }
    expect(parsed.file_path).toBe('/b.ts')
    expect(parsed.content).toMatch(/more characters\]$/)
  })
})
