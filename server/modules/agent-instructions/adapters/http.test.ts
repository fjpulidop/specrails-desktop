import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addProject, initDesktopDb, setMissionAgentInstructions } from '../../../desktop-db'
import type { ProjectContext, ProjectRegistry } from '../../../project-registry'
import { registerSettingsRoutes } from '../../../project-router-settings'
import { registerAgentInstructionsHttp, type AgentInstructionsHttpPorts, type AgentInstructionsView } from './http'
import { createFileAgentInstructionsStore } from './file-store'

describe('agent instructions HTTP adapter', () => {
  let home: string
  let global: string
  let onChanged: ReturnType<typeof vi.fn<(view: AgentInstructionsView) => void>>
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-instr-http-')); global = ''; onChanged = vi.fn() })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

  function app(register = (router: express.Router) => {
    registerAgentInstructionsHttp(router, (): AgentInstructionsHttpPorts => ({
      store: createFileAgentInstructionsStore('proj', home),
      readGlobal: () => global,
      onChanged,
    }))
  }) {
    const server = express()
    server.use(express.json())
    const router = express.Router()
    register(router)
    server.use('/api/projects', router)
    return server
  }

  it('[spec:project-agent-instructions/read-and-write-over-http] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] reports none, then inherits the app-wide text', async () => {
    const first = await request(app()).get('/api/projects/p1/agent-instructions')
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ instructions: '', updatedAt: null, max: 8000, global: '', effective: 'none' })
    expect(first.body.file).toBe(path.join(home, '.specrails', 'projects', 'proj', 'agent-instructions.md'))
    global = 'Global rules'
    expect((await request(app()).get('/api/projects/p1/agent-instructions')).body).toMatchObject({ global: 'Global rules', effective: 'app' })
  })

  it('[spec:project-agent-instructions/read-and-write-over-http] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] [spec:project-agent-instructions/instructions-are-stored-outside-repositories] [spec:project-agent-instructions/instructions-are-bounded-and-validated] saves project text that replaces the app-wide one, and clears it', async () => {
    global = 'Global rules'
    const saved = await request(app()).put('/api/projects/p1/agent-instructions').send({ instructions: '  Think in tests first.\r\n' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ instructions: 'Think in tests first.', effective: 'project', global: 'Global rules' })
    expect(onChanged).toHaveBeenCalledTimes(1)
    const cleared = await request(app()).put('/api/projects/p1/agent-instructions').send({ instructions: '' })
    expect(cleared.body).toMatchObject({ instructions: '', updatedAt: null, effective: 'app' })
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('[spec:project-agent-instructions/read-and-write-over-http] [spec:project-agent-instructions/instructions-are-stored-outside-repositories] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] reads back a project settings write and broadcasts it for that project', async () => {
    const desktopDb = initDesktopDb(':memory:')
    vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
    try {
      setMissionAgentInstructions(desktopDb, 'Global rules')
      const repository = fs.mkdtempSync(path.join(home, 'repository-'))
      const project = addProject(desktopDb, { id: 'p1', slug: 'proj', name: 'Project', path: repository })
      const broadcast = vi.fn<ProjectContext['broadcast']>()
      const context: Pick<ProjectContext, 'project' | 'broadcast'> = { project, broadcast }
      const server = app(router => registerSettingsRoutes({
        router,
        registry: { desktopDb } as ProjectRegistry,
        ctx: () => context as ProjectContext,
        ticketPath: () => '',
      }))
      const url = '/api/projects/p1/agent-instructions'
      const saved = await request(server).put(url).send({ instructions: 'Project rules' }).expect(200)
      const file = path.join(home, '.specrails', 'projects', 'proj', 'agent-instructions.md')
      expect(saved.body).toEqual({ instructions: 'Project rules', updatedAt: expect.any(String), file, max: 8000, global: 'Global rules', effective: 'project' })
      await request(server).get(url).expect(200, saved.body)
      expect(broadcast).toHaveBeenCalledExactlyOnceWith({
        type: 'project.agent_instructions_changed', projectId: 'p1', timestamp: expect.any(String),
      })
      expect(fs.readFileSync(file, 'utf-8')).toBe('Project rules\n')
      expect(fs.readdirSync(repository)).toEqual([])
    } finally {
      desktopDb.close()
      vi.unstubAllEnvs()
    }
  })

  it('[spec:project-agent-instructions/read-and-write-over-http] [spec:project-agent-instructions/instructions-are-stored-outside-repositories] reports a failed clear without broadcasting or losing the old text', async () => {
    const store = createFileAgentInstructionsStore('proj', home)
    store.write('Keep these rules')
    const unlink = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('Permission denied'), { code: 'EACCES' })
    })
    try {
      await request(app()).put('/api/projects/p1/agent-instructions').send({ instructions: '' })
        .expect(500, { error: 'agent_instructions_write_failed' })
      expect(unlink).toHaveBeenCalledWith(store.file)
      expect(onChanged).not.toHaveBeenCalled()
      expect(store.read().text).toBe('Keep these rules')
    } finally {
      unlink.mockRestore()
    }
  })

  it('[spec:project-agent-instructions/instructions-are-bounded-and-validated] rejects invalid bodies without touching the file', async () => {
    for (const body of [{}, { instructions: 5 }, { instructions: 'x'.repeat(8001) }]) {
      const res = await request(app()).put('/api/projects/p1/agent-instructions').send(body)
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('invalid_agent_instructions')
    }
    expect(onChanged).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(home, '.specrails', 'projects', 'proj'))).toBe(false)
  })
})
