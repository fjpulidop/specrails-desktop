import { afterEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import {
  IntentConflictError,
  IntentLaunchRejectedError,
  IntentNotFoundError,
  IntentTransitionError,
  IntentUnavailableError,
  IntentValidationError,
  type IntentService,
} from '..'
import { registerIntentHttp } from '../adapters/http'

afterEach(() => vi.restoreAllMocks())

const FLOW = { id: 'flow-1', conversationId: 'conv-1', state: 'active' }

function service(overrides: Partial<Record<keyof IntentService, unknown>> = {}): IntentService {
  return {
    startFlow: vi.fn(async () => FLOW),
    pauseFlow: vi.fn(async () => ({ ...FLOW, state: 'paused' })),
    resumeFlow: vi.fn(async () => FLOW),
    discardFlow: vi.fn(async () => ({ ...FLOW, state: 'discarded' })),
    closeFlow: vi.fn(async () => ({ ...FLOW, state: 'discarded' })),
    handOffFlow: vi.fn(async () => ({ flow: { ...FLOW, state: 'handed_off' }, loopRunIds: ['run-1'], deliveryId: 'd-1' })),
    onFlowDelivered: vi.fn(),
    reconcile: vi.fn(),
    getFlow: vi.fn(() => FLOW),
    getByConversation: vi.fn(() => FLOW),
    listOpen: vi.fn(() => [{ ...FLOW, branch: 'feat/7-idea', worktreePath: '/wt/secret' }]),
    diffSummary: vi.fn(async () => ({ branch: 'b', baseSha: null, headSha: null, files: [], totals: { files: 0, additions: 0, deletions: 0 } })),
    returnToFlow: vi.fn(async () => ({ ...FLOW, deliveryId: 'd-1' })),
    relaunchFlow: vi.fn(async () => ({ flow: { ...FLOW, state: 'handed_off' }, loopRunIds: ['run-2'], deliveryId: 'd-2' })),
    costSoFar: vi.fn(() => ({ flowId: 'flow-1', costUsd: 0.5, turns: 2, unpricedTurns: 0, tokensIn: 10, tokensOut: 5 })),
    availability: vi.fn(async () => ({ available: true, reason: 'ok', missing: [] })),
    ...overrides,
  } as unknown as IntentService
}

function app(target: IntentService | undefined) {
  const instance = express()
  instance.use(express.json())
  registerIntentHttp(instance as unknown as express.Router, () => target)
  return instance
}

describe('Intent HTTP routes', () => {
  it('answers every route under the /intent alias with the /flow response', async () => {
    const flows = service()
    const server = app(flows)
    for (const path of ['/availability', '/open', '/flow-1', '/flow-1/diff', '/flow-1/cost', '/by-conversation/conv-1']) {
      const legacy = await request(server).get(`/p1/flow${path}`)
      const alias = await request(server).get(`/p1/intent${path}`)
      expect(alias.status, path).toBe(legacy.status)
      expect(alias.body, path).toEqual(legacy.body)
    }
    const started = await request(server).post('/p1/intent').send({ conversationId: 'conv-1', idea: 'Try it' })
    expect(started.status).toBe(201)
    expect((await request(server).post('/p1/intent/flow-1/pause')).status).toBe(200)
    expect(flows.pauseFlow).toHaveBeenCalledWith('flow-1')
  })

  it('serves the lifecycle routes with thin translation', async () => {
    const flows = service()
    const server = app(flows)
    expect((await request(server).get('/p1/flow/availability')).body).toEqual({ available: true, reason: 'ok', missing: [] })
    const started = await request(server).post('/p1/flow').send({ conversationId: 'conv-1', idea: 'Try it', title: ' T ', flowId: 'client-id' })
    expect(started.status).toBe(201)
    expect(flows.startFlow).toHaveBeenCalledWith({ conversationId: 'conv-1', idea: 'Try it', title: 'T', flowId: 'client-id' })
    // From an existing spec: the ticket id rides along, the idea may be empty.
    expect((await request(server).post('/p1/flow').send({ conversationId: 'conv-1', ticketId: 12 })).status).toBe(201)
    expect(flows.startFlow).toHaveBeenLastCalledWith({ conversationId: 'conv-1', idea: '', ticketId: 12 })
    const invalid = await request(server).post('/p1/flow').send({ conversationId: 'conv-1', ticketId: '12' })
    expect(invalid.status).toBe(400)
    expect(invalid.body.error).toBe('invalid_ticket_id')
    expect((await request(server).get('/p1/flow/by-conversation/conv-1')).body).toEqual({ flow: FLOW })
    // The mission list's mark: conversations in Intent, without worktree paths.
    expect((await request(server).get('/p1/flow/open')).body).toEqual({ flows: [{ id: 'flow-1', conversationId: 'conv-1', state: 'active', branch: 'feat/7-idea' }] })
    expect((await request(server).get('/p1/flow/flow-1')).body).toEqual({ flow: FLOW })
    expect((await request(server).post('/p1/flow/flow-1/pause')).body.flow.state).toBe('paused')
    expect((await request(server).post('/p1/flow/flow-1/resume')).body.flow.state).toBe('active')
    expect((await request(server).post('/p1/flow/flow-1/discard')).body.flow.state).toBe('discarded')
    expect((await request(server).post('/p1/flow/flow-1/close')).body.flow.state).toBe('discarded')
    const handOff = await request(server).post('/p1/flow/flow-1/hand-off').send({ railIndex: 2, loopId: 'factory:flow-spec', reasoning_effort: 'high' })
    expect(handOff.status).toBe(202)
    expect(handOff.body).toMatchObject({ loopRunIds: ['run-1'], deliveryId: 'd-1' })
    expect(flows.handOffFlow).toHaveBeenCalledWith({ flowId: 'flow-1', railIndex: 2, options: { loopId: 'factory:flow-spec', aiEngine: undefined, model: undefined, reasoningEffort: 'high' } })
    await request(server).post('/p1/flow/flow-1/hand-off').send({ railIndex: 3, engine: 'mission' })
    expect(flows.handOffFlow).toHaveBeenLastCalledWith({ flowId: 'flow-1', railIndex: 3, options: { loopId: undefined, aiEngine: undefined, model: undefined, reasoningEffort: undefined }, missionEngine: true })
    await request(server).post('/p1/flow/flow-1/hand-off').send({ railIndex: 3, verifyInCi: true })
    expect(flows.handOffFlow).toHaveBeenLastCalledWith(expect.objectContaining({ options: expect.objectContaining({ verifyInCi: true }) }))
    expect((await request(server).post('/p1/flow/flow-1/hand-off').send({ railIndex: 3, verifyInCi: 1 })).status).toBe(400)
    expect((await request(server).get('/p1/flow/flow-1/diff')).body.totals).toEqual({ files: 0, additions: 0, deletions: 0 })
    expect((await request(server).get('/p1/flow/flow-1/cost')).body).toMatchObject({ costUsd: 0.5, unpricedTurns: 0 })
  })

  it('validates identifiers and the rail index', async () => {
    const server = app(service())
    expect((await request(server).get('/p1/flow/bad%20id')).status).toBe(400)
    expect((await request(server).post('/p1/flow/flow-1/hand-off').send({ railIndex: '2' })).body).toMatchObject({ error: 'invalid_rail_index' })
    expect((await request(server).post('/p1/flow/flow-1/hand-off').send({ railIndex: 1, loopId: 5 })).body).toMatchObject({ error: 'invalid_loopId' })
  })

  it.each([
    [new IntentValidationError('idea_required', 'Describe it'), 400, 'idea_required'],
    [new IntentNotFoundError('flow-1'), 404, 'flow_not_found'],
    [new IntentUnavailableError('needs flowSessions', ['flowSessions']), 409, 'feature_unavailable'],
    [new IntentConflictError('flow_already_open', 'open', 'flow-9'), 409, 'flow_already_open'],
    [new IntentTransitionError('illegal_transition', 'no'), 409, 'illegal_transition'],
    [new IntentLaunchRejectedError(409, 'pr_decision_pending', 'pending'), 409, 'pr_decision_pending'],
    [new IntentLaunchRejectedError(500, 'boom', 'internal'), 502, 'boom'],
    [new Error('private detail'), 500, 'flow_failed'],
  ])('maps %s to HTTP', async (error, status, code) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const server = app(service({ startFlow: vi.fn(async () => { throw error }) }))
    const response = await request(server).post('/p1/flow').send({ conversationId: 'c', idea: 'x' })
    expect(response.status).toBe(status)
    expect(response.body.error).toBe(code)
    if (error instanceof IntentUnavailableError) expect(response.body.missing).toEqual(['flowSessions'])
    if (error instanceof IntentConflictError) expect(response.body.flowId).toBe('flow-9')
  })

  it('answers feature_unavailable when the project has no Intent service', async () => {
    const response = await request(app(undefined)).get('/p1/flow/availability')
    expect(response.status).toBe(409)
    expect(response.body.error).toBe('feature_unavailable')
  })
})

describe('Back to Intent and Relaunch routes', () => {
  it('return and relaunch by delivery id', async () => {
    const flows = service()
    const server = app(flows)
    const returned = await request(server).post('/p1/flow/by-delivery/d-1/return')
    expect(returned.status).toBe(200)
    expect(returned.body).toEqual({ flow: { ...FLOW, deliveryId: 'd-1' } })
    expect(flows.returnToFlow).toHaveBeenCalledWith({ deliveryId: 'd-1' })
    const relaunched = await request(server).post('/p1/flow/by-delivery/d-1/relaunch')
    expect(relaunched.status).toBe(202)
    expect(relaunched.body).toMatchObject({ loopRunIds: ['run-2'], deliveryId: 'd-2' })
    expect(flows.relaunchFlow).toHaveBeenCalledWith({ deliveryId: 'd-1' })
    // Leaving verification to CI is the person's choice at Relaunch; only a boolean is accepted.
    await request(server).post('/p1/flow/by-delivery/d-1/relaunch').send({ verifyInCi: true })
    expect(flows.relaunchFlow).toHaveBeenLastCalledWith({ deliveryId: 'd-1', verifyInCi: true })
    expect((await request(server).post('/p1/flow/by-delivery/d-1/relaunch').send({ verifyInCi: 'yes' })).status).toBe(400)
  })

  it('validates the delivery id and maps refusals to 404/409', async () => {
    expect((await request(app(service())).post('/p1/flow/by-delivery/bad%20id/return')).status).toBe(400)
    const missing = app(service({ returnToFlow: vi.fn(async () => { throw new IntentNotFoundError('d-9') }) }))
    expect((await request(missing).post('/p1/flow/by-delivery/d-9/return')).status).toBe(404)
    const refused = app(service({ relaunchFlow: vi.fn(async () => { throw new IntentConflictError('flow_return_not_allowed', 'not stopped', 'flow-1') }) }))
    const response = await request(refused).post('/p1/flow/by-delivery/d-1/relaunch')
    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ error: 'flow_return_not_allowed', flowId: 'flow-1' })
  })
})
