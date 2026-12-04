import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAgentInstructionsHttp, type AgentInstructionsHttpPorts } from './http'
import { createFileAgentInstructionsStore } from './file-store'

describe('agent instructions HTTP adapter', () => {
  let home: string
  let global: string
  let onChanged: ReturnType<typeof vi.fn>
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-instr-http-')); global = ''; onChanged = vi.fn() })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

  function app() {
    const server = express()
    server.use(express.json())
    const router = express.Router()
    registerAgentInstructionsHttp(router, (): AgentInstructionsHttpPorts => ({
      store: createFileAgentInstructionsStore('proj', home),
      readGlobal: () => global,
      onChanged,
    }))
    server.use('/api/projects', router)
    return server
  }

  it('reports none, then inherits the app-wide text', async () => {
    const first = await request(app()).get('/api/projects/p1/agent-instructions')
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ instructions: '', updatedAt: null, max: 8000, global: '', effective: 'none' })
    expect(first.body.file).toBe(path.join(home, '.specrails', 'projects', 'proj', 'agent-instructions.md'))
    global = 'Global rules'
    expect((await request(app()).get('/api/projects/p1/agent-instructions')).body).toMatchObject({ global: 'Global rules', effective: 'app' })
  })

  it('saves project text that replaces the app-wide one, and clears it', async () => {
    global = 'Global rules'
    const saved = await request(app()).put('/api/projects/p1/agent-instructions').send({ instructions: '  Think in tests first.\r\n' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ instructions: 'Think in tests first.', effective: 'project', global: 'Global rules' })
    expect(onChanged).toHaveBeenCalledTimes(1)
    const cleared = await request(app()).put('/api/projects/p1/agent-instructions').send({ instructions: '' })
    expect(cleared.body).toMatchObject({ instructions: '', updatedAt: null, effective: 'app' })
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid bodies without touching the file', async () => {
    for (const body of [{}, { instructions: 5 }, { instructions: 'x'.repeat(8001) }]) {
      const res = await request(app()).put('/api/projects/p1/agent-instructions').send(body)
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('invalid_agent_instructions')
    }
    expect(onChanged).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(home, '.specrails', 'projects', 'proj'))).toBe(false)
  })
})
