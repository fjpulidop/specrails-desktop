import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createWorkspacePlanRouter, type PlanMessage } from '../adapters/http'
import { extractWorkspacePlanBlocks } from '../domain'
import type { WorkspaceSetup } from '../application'
import { WorkspaceSetupError } from '../ports'

const block = '```workspace-plan\n{"project":{"mode":"create","name":"Checkout"},"repositories":[{"url":"acme/web"}]}\n```'

function app(over: { message?: PlanMessage | null; setup?: Partial<WorkspaceSetup>; recordAccepted?: () => boolean } = {}) {
  const setup: WorkspaceSetup = {
    preview: vi.fn(async () => ({ project: { mode: 'create', name: 'Checkout' }, repositories: [], specId: null, cloneRoot: '/r', canApply: true })),
    apply: vi.fn(async () => ({ projectId: 'p1', projectName: 'Checkout', created: true, repositories: [], specId: null })),
    ...over.setup,
  } as WorkspaceSetup
  const recordAccepted = vi.fn(over.recordAccepted ?? (() => true))
  const goOn = vi.fn((_conversationId: string, queueId: string) => ({ queueId, queued: false }))
  const message = over.message === undefined ? { role: 'assistant', content: `Plan:\n${block}`, intents: [] } : over.message
  const server = express()
  server.use(express.json())
  server.use(createWorkspacePlanRouter({ setup, message: () => message, planBlocks: extractWorkspacePlanBlocks, recordAccepted, goOn }))
  return { server, setup, recordAccepted, goOn }
}

const url = (action: string) => `/conversations/c1/messages/m1/workspace-plan/${action}`

describe('workspace plan routes', () => {
  it('previews the stored plan with the person\'s choices', async () => {
    const { server, setup } = app()
    const res = await request(server).post(url('preview')).send({ proposalIndex: 0, include: [0, 'x'], destinations: { 0: ' /d ', bad: '/x' }, projectName: 'Shop' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ decided: false, preview: { canApply: true } })
    expect(setup.preview).toHaveBeenCalledWith(expect.objectContaining({ project: { mode: 'create', name: 'Checkout' } }), { include: [0], destinations: { 0: '/d' }, projectName: 'Shop' })
  })

  it('applies, then records the decision and lets the mission go on', async () => {
    const { server, setup, recordAccepted, goOn } = app()
    const res = await request(server).post(url('apply')).send({ proposalIndex: 0, cloneIds: { 0: 'abcdef12-3456', 1: 'bad id' } })
    expect(res.status).toBe(200)
    expect(setup.apply).toHaveBeenCalledWith(expect.anything(), { destinations: {} }, { 0: 'abcdef12-3456' })
    expect(recordAccepted).toHaveBeenCalledWith('m1', 0, expect.objectContaining({ projectId: 'p1', created: true }))
    expect(goOn).toHaveBeenCalledWith('c1', 'workspace:m1:0', expect.objectContaining({ projectId: 'p1' }))
    expect(res.body.turn).toEqual({ queueId: 'workspace:m1:0', queued: false })
  })

  it('tells the agent once when the same plan is approved twice at the same time', async () => {
    const { server, goOn } = app({ recordAccepted: () => false })
    const res = await request(server).post(url('apply')).send({ proposalIndex: 0 })
    expect(res.body).toMatchObject({ applied: { projectId: 'p1' }, turn: null })
    expect(goOn).not.toHaveBeenCalled()
  })

  it('refuses a decided plan', async () => {
    const { server, setup } = app({ message: { role: 'assistant', content: block, intents: [{ kind: 'workspace-plan', proposalIndex: 0 }] } })
    const res = await request(server).post(url('apply')).send({ proposalIndex: 0 })
    expect(res.status).toBe(409)
    expect(setup.apply).not.toHaveBeenCalled()
  })

  it('answers the setup error and records nothing', async () => {
    const { server, recordAccepted, goOn } = app({ setup: { apply: vi.fn(async () => { throw new WorkspaceSetupError('clone_failed', 'web: failed', 502) }) } })
    const res = await request(server).post(url('apply')).send({ proposalIndex: 0 })
    expect(res.status).toBe(502)
    expect(res.body).toEqual({ error: 'clone_failed', message: 'web: failed' })
    expect(recordAccepted).not.toHaveBeenCalled()
    expect(goOn).not.toHaveBeenCalled()
  })

  it.each([
    [{ proposalIndex: -1 }, undefined, 400],
    [{ proposalIndex: 3 }, undefined, 404],
    [{ proposalIndex: 0 }, null, 404],
    [{ proposalIndex: 0 }, { role: 'user', content: block, intents: [] }, 404],
    [{ proposalIndex: 0 }, { role: 'assistant', content: '```workspace-plan\n{"project":{}}\n```', intents: [] }, 422],
  ])('rejects %j', async (body, message, status) => {
    const { server } = app({ message: message as PlanMessage | null | undefined })
    expect((await request(server).post(url('preview')).send(body)).status).toBe(status)
  })
})
