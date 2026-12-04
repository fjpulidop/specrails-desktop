import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { extractAgentIntentDraft } from '../client/src/features/missions/components/agent-intent-draft'
import { extractAgentOptions } from '../client/src/features/missions/components/agent-options'
import { extractAgentProblemFrame } from '../client/src/features/missions/components/agent-problem-frame'
import { extractAgentSpecDraft } from '../client/src/features/missions/components/agent-spec-draft'
import { initDb, createConversation, addMessage, type DbInstance } from './db'
import { initDesktopDb, addProject } from './desktop-db'
import { addAgentMessage, archiveAgentConversation, copyAgentHistory, createAgentConversation, getAgentMessage, listAgentMessages, softDeleteAgentConversation, updateAgentConversation } from './modules/agents/runtime/agent-store'
import { recordSpecCommitted } from './modules/missions/runtime/agent-spec-framing'
import { setAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { createProjectRouter } from './project-router'
import { runContractRefineForQuick } from './modules/specs/runtime/contract-refine-runner'
import { readStore, resolveTicketStoragePath } from './modules/specs/runtime/ticket-store'
import type { ProjectContext, ProjectRegistry } from './project-registry'

vi.mock('./modules/specs/runtime/contract-refine-runner', () => ({ runContractRefine: vi.fn().mockResolvedValue(undefined), runContractRefineForQuick: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./util/cli-prompt', async (actual) => ({ ...await actual<typeof import('./util/cli-prompt')>(), spawnAiCli: vi.fn(() => { throw new Error('No AI process is allowed in this test') }) }))

let temp: string, db: DbInstance, desktopDb: DbInstance, ctx: ProjectContext, otherCtx: ProjectContext, app: express.Express
let scope: string[]

function mountApp() {
  const registry = { desktopDb, touchProject: vi.fn(), getContext: (id: string) => id === 'p' ? ctx : id === 'other' ? otherCtx : undefined } as unknown as ProjectRegistry
  app = express(); app.use(express.json()); app.use('/api/projects', createProjectRouter(registry))
}

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-repository-scope-'))
  const primary = path.join(temp, 'app'), secondary = path.join(temp, 'api')
  fs.mkdirSync(primary); fs.mkdirSync(secondary)
  db = initDb(':memory:'); desktopDb = initDesktopDb(path.join(temp, 'desktop.db'))
  const project = addProject(desktopDb, { id: 'p', slug: 'scope-project', name: 'Scope project', path: primary, repositories: [{ path: secondary }] })
  scope = project.repositories!.map((repo) => repo.id)
  ctx = { project, db, desktopDb, broadcast: vi.fn(), ticketWatcher: { notifyDesktopWrite: vi.fn() }, chatManager: { forgetSpecDraft: vi.fn(), forgetExploreLifecycle: vi.fn() } } as unknown as ProjectContext
  const otherPath = path.join(temp, 'other')
  fs.mkdirSync(otherPath)
  const otherProject = addProject(desktopDb, { id: 'other', slug: 'other-project', name: 'Other project', path: otherPath })
  otherCtx = { ...ctx, project: otherProject, broadcast: vi.fn() }
  mountApp()
})
afterEach(() => { setAgentChatManager(null); db.close(); desktopDb.close(); fs.rmSync(temp, { recursive: true, force: true }) })

describe('shared ticket repository scope', () => {
  it.each(['', '/generate-spec', '/save-as-draft', '/from-draft', '/from-prompt'])('[spec:explore-spec/commit-endpoint-for-structured-draft] rejects foreign selection before any authoring side effect at POST tickets%s', async (suffix) => {
    const response = await request(app).post(`/api/projects/p/tickets${suffix}`).send({ title: 'Scoped', idea: 'Scoped', description: 'Scoped', conversationId: 'none', repositoryIds: ['foreign-project-repository'] })
    expect(response.status).toBe(400)
    expect(response.body.code).toBe('invalid_repository_ids')
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})
    expect(ctx.broadcast).not.toHaveBeenCalled()
  })

  it.each([[], ['primary-p', 'primary-p'], null, [7]].map((repositoryIds) => ({ repositoryIds })))('rejects malformed selection $repositoryIds', async ({ repositoryIds }) => {
    const response = await request(app).post('/api/projects/p/tickets').send({ title: 'Scoped', repositoryIds })
    expect(response.status).toBe(400)
    expect(response.body.code).toBe('invalid_repository_ids')
  })

  it('preserves selections through ordinary edits and rejects invalid PATCH without rewriting the shared store', async () => {
    const created = await request(app).post('/api/projects/p/tickets').send({ title: 'Both repos', repositoryIds: scope })
    expect(created.status).toBe(201)
    const file = resolveTicketStoragePath(ctx.project.path)
    const before = fs.readFileSync(file, 'utf8')
    const invalid = await request(app).patch('/api/projects/p/tickets/1').send({ title: 'Changed', repositoryIds: ['foreign'] })
    expect(invalid.status).toBe(400); expect(fs.readFileSync(file, 'utf8')).toBe(before)
    const edited = await request(app).patch('/api/projects/p/tickets/1').send({ title: 'Changed' })
    expect(edited.body.ticket.repositoryIds).toEqual(scope)
    const narrowed = await request(app).patch('/api/projects/p/tickets/1').send({ repositoryIds: [scope[1]] })
    expect(narrowed.body.ticket.repositoryIds).toEqual([scope[1]])
    const legacy = await request(app).post('/api/projects/p/tickets').send({ title: 'Legacy primary' })
    expect(legacy.body.ticket).not.toHaveProperty('repositoryIds')
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] keeps raw prompt and committed draft scopes in the same backlog sequence', async () => {
    const raw = await request(app).post('/api/projects/p/tickets/from-prompt').send({ description: 'Across app and API', repositoryIds: scope })
    expect(raw.status).toBe(201); expect(raw.body.ticket.repositoryIds).toEqual(scope)
    const committed = await request(app).post('/api/projects/p/tickets/from-draft').send({ title: 'API work', repositoryIds: [scope[1]] })
    expect(committed.status).toBe(201); expect(committed.body.ticket.id).toBe(2)
    expect(committed.body.ticket.repositoryIds).toEqual([scope[1]])
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1', '2'])
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] preserves scope across save, update, commit, idempotent retry and continue editing', async () => {
    createConversation(db, { id: 'conversation', model: 'sonnet', kind: 'explore' })
    addMessage(db, { conversation_id: 'conversation', role: 'user', content: 'A feature across both repositories' })
    const saved = await request(app).post('/api/projects/p/tickets/save-as-draft').send({ conversationId: 'conversation', title: 'Feature', repositoryIds: scope })
    expect(saved.status).toBe(201); expect(saved.body.ticket.repositoryIds).toEqual(scope)
    const updated = await request(app).post('/api/projects/p/tickets/save-as-draft').send({ conversationId: 'conversation', title: 'Refined feature' })
    expect(updated.body.ticket.repositoryIds).toEqual(scope)
    const committed = await request(app).post('/api/projects/p/tickets/from-draft').send({ conversationId: 'conversation', draftTicketId: 1, title: 'Final feature' })
    expect(committed.status).toBe(201); expect(committed.body.ticket.repositoryIds).toEqual(scope)
    const retry = await request(app).post('/api/projects/p/tickets/from-draft').send({ conversationId: 'conversation', title: 'Retry', repositoryIds: [scope[0]] })
    expect(retry.body.ticket.id).toBe(1); expect(retry.body.ticket.repositoryIds).toEqual(scope)
    const editing = await request(app).post('/api/projects/p/tickets/save-as-draft').send({ conversationId: 'conversation', editTicketId: 1, repositoryIds: [scope[1]] })
    expect(editing.status).toBe(200); expect(editing.body.ticket.repositoryIds).toEqual([scope[1]])
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])
  })
})

describe('create from a mission spec draft', () => {
  const post = (missionId: string, messageId: string, extra = {}, project = 'p') => request(app)
    .post(`/api/projects/${project}/tickets/from-draft`)
    .send({ agentDraft: { missionId, messageId }, ...extra })

  function reopenDesktop() {
    desktopDb.close()
    desktopDb = initDesktopDb(path.join(temp, 'desktop.db'))
    ctx.desktopDb = desktopDb
    otherCtx.desktopDb = desktopDb
    mountApp()
  }

  function addDraft(conversationId: string, title: string, repositoryIds: string[] | null = scope, closing = '\n```') {
    return addAgentMessage(desktopDb, {
      conversationId,
      role: 'assistant',
      content: '```spec-draft\n' + JSON.stringify({
        title, repositoryIds: repositoryIds ?? undefined, description: 'Build the feature', acceptanceCriteria: ['It works'],
      }) + closing,
    })
  }

  function emitIntent(conversationId: string, problem = 'People cannot find their settings.') {
    const framing = {
      title: 'Find settings',
      problem,
      outcome: 'Settings are reachable in two steps.',
      successSignals: ['Search succeeds'], affects: ['Users'], constraints: [], openQuestions: [],
      readings: { restated: 'Search', alternative: 'Browse', discriminator: 'Which do you prefer?' },
    }
    addAgentMessage(desktopDb, { conversationId, role: 'assistant', content: '```intent-draft\n' + JSON.stringify(framing) + '\n```' })
    return framing
  }

  function answerIntent(conversationId: string, problem?: string) {
    const framing = emitIntent(conversationId, problem)
    addAgentMessage(desktopDb, { conversationId, role: 'user', content: 'Use search.' })
    return framing
  }

  function rejectReceipts() {
    desktopDb.exec(`CREATE TRIGGER reject_spec_receipt BEFORE UPDATE OF intent ON agent_messages
      BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END`)
  }

  it('[spec:agent-spec-framing/one-frame-authorises-one-spec] requires a frame emitted after publication even if an older pending frame receives a reply', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    const answered = answerIntent(mission.id)
    emitIntent(mission.id, 'An unanswered frame from before the first publication.')
    const first = addDraft(mission.id, 'First')
    const created = await post(mission.id, first.id)
    expect(created.status).toBe(201)
    expect(created.body.ticket.intent.problem).toBe(answered.problem)
    vi.mocked(ctx.broadcast).mockClear()

    addAgentMessage(desktopDb, { conversationId: mission.id, role: 'user', content: 'I agree with the earlier frame.' })
    const next = addDraft(mission.id, 'Second')
    const refused = await post(mission.id, next.id)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('intent_incomplete')
    expect(getAgentMessage(desktopDb, next.id)?.intents).toEqual([])
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])
    expect(ctx.broadcast).not.toHaveBeenCalled()

    const fresh = answerIntent(mission.id, 'Fresh framing for the second spec.')
    const revised = addDraft(mission.id, 'Second with fresh framing')
    const retried = await post(mission.id, revised.id)
    expect(retried.status).toBe(201)
    expect(retried.body.ticket).toMatchObject({ id: 2, intent: { problem: fresh.problem } })
  })

  it('[spec:agent-spec-framing/one-frame-authorises-one-spec] consumes the original frame even when its receipt fails and leaves a later answered frame available', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const first = addDraft(mission.id, 'First')
    rejectReceipts()
    expect((await post(mission.id, first.id)).status).toBe(500)
    expect(getAgentMessage(desktopDb, first.id)?.intents).toEqual([])
    desktopDb.exec('DROP TRIGGER reject_spec_receipt')
    reopenDesktop()

    const unauthorized = addDraft(mission.id, 'No fresh framing')
    const refused = await post(mission.id, unauthorized.id)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('intent_incomplete')
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])

    const freshFrame = answerIntent(mission.id, 'The settings search also needs keyboard navigation.')
    const next = addDraft(mission.id, 'Fresh framing')
    const retry = await post(mission.id, first.id)
    expect(retry.status).toBe(200)
    expect(retry.body.intent.ticketId).toBe(1)
    const created = await post(mission.id, next.id)
    expect(created.status).toBe(201)
    expect(created.body.ticket).toMatchObject({ id: 2, intent: { problem: freshFrame.problem } })
  })

  it('[spec:agent-spec-framing/one-frame-authorises-one-spec] releases the frame when the ticket write itself fails', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const draft = addDraft(mission.id, 'Feature')
    const file = resolveTicketStoragePath(ctx.project.path)
    // An obstructed atomic-write destination fails after reserving the frame.
    fs.mkdirSync(file + '.tmp', { recursive: true })
    expect((await post(mission.id, draft.id)).status).toBe(500)
    expect(getAgentMessage(desktopDb, draft.id)?.intents).toEqual([])
    expect(readStore(file).tickets).toEqual({})
    expect(ctx.broadcast).not.toHaveBeenCalled()

    fs.rmdirSync(file + '.tmp')
    const revised = addDraft(mission.id, 'Revised feature')
    const retry = await post(mission.id, revised.id)
    expect(retry.status).toBe(201)
    expect(retry.body.ticket).toMatchObject({ id: 1, title: 'Revised feature' })
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] refuses replay after the saved ticket is deleted without a receipt', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const draft = addDraft(mission.id, 'Saved then deleted')
    rejectReceipts()
    expect((await post(mission.id, draft.id)).status).toBe(500)
    expect((await request(app).delete('/api/projects/p/tickets/1')).status).toBe(200)
    reopenDesktop()

    const replay = await post(mission.id, draft.id)
    expect(replay.status).toBe(409)
    expect(replay.body.code).toBe('draft_superseded')
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})
  })

  it.each([false, true])('[spec:explore-spec/commit-endpoint-for-structured-draft] [spec:agent-spec-framing/one-frame-authorises-one-spec] releases the interrupted frame after restart (number allocated elsewhere: %s)', async (numberReused) => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const draft = addDraft(mission.id, 'Interrupted draft')
    const file = resolveTicketStoragePath(ctx.project.path)
    // Persist exactly the pre-rename state left by an interrupted request.
    const markerId = recordSpecCommitted(desktopDb, mission.id, {
      messageId: draft.id, projectId: 'p', ticketId: readStore(file).next_id, intent: null,
    })

    reopenDesktop()
    if (numberReused) {
      const unrelated = await request(app).post('/api/projects/p/tickets').send({ title: 'Unrelated ticket' })
      expect(unrelated.status).toBe(201)
      expect(unrelated.body.ticket.id).toBe(1)
      const replay = await post(mission.id, draft.id)
      expect(replay.status).toBe(409)
      expect(replay.body.code).toBe('draft_superseded')
      reopenDesktop()
    }

    const expectedId = numberReused ? 2 : 1
    const revised = addDraft(mission.id, 'Revised after interruption')
    const result = await post(mission.id, revised.id)
    expect(result.status).toBe(201)
    expect(result.body.ticket).toMatchObject({
      id: expectedId, title: 'Revised after interruption', intent: { problem: 'People cannot find their settings.' },
    })
    if (!numberReused) expect(getAgentMessage(desktopDb, markerId)).toBeUndefined()
    const stale = await post(mission.id, draft.id)
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('draft_superseded')
    expect(Object.keys(readStore(file).tickets)).toEqual(numberReused ? ['1', '2'] : ['1'])
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] prevents republishing into a second project after receipt failure', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    addAgentMessage(desktopDb, { conversationId: mission.id, role: 'user', content: '#noframe Create it' })
    const draft = addDraft(mission.id, 'Feature', null)
    rejectReceipts()
    expect((await post(mission.id, draft.id)).status).toBe(500)
    expect(getAgentMessage(desktopDb, draft.id)?.intents).toEqual([])
    desktopDb.exec('DROP TRIGGER reject_spec_receipt')

    updateAgentConversation(desktopDb, mission.id, { pinned_project_id: 'other' })
    const refused = await post(mission.id, draft.id, {}, 'other')
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('draft_project_changed')
    expect(readStore(resolveTicketStoragePath(otherCtx.project.path)).tickets).toEqual({})
    expect(otherCtx.broadcast).not.toHaveBeenCalled()

    updateAgentConversation(desktopDb, mission.id, { pinned_project_id: 'p' })
    const retry = await post(mission.id, draft.id)
    expect(retry.status).toBe(200)
    expect(retry.body.intent).toMatchObject({ projectId: 'p', ticketId: 1 })
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] validates the saved repository scope and ignores invalid body scope on creation and replay', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const invalid = addDraft(mission.id, 'Invalid saved scope', ['foreign'])
    const refused = await post(mission.id, invalid.id, { repositoryIds: scope })
    expect(refused.status).toBe(400)
    expect(refused.body.code).toBe('invalid_repository_ids')
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})

    const draft = addDraft(mission.id, 'Valid saved scope', [...scope].reverse())
    const created = await post(mission.id, draft.id, { repositoryIds: ['foreign'] })
    expect(created.status).toBe(201)
    expect(created.body.ticket.repositoryIds).toEqual([...scope].reverse())
    const replay = await post(mission.id, draft.id, { repositoryIds: [7] })
    expect(replay.status).toBe(200)
    expect(replay.body.ticket.id).toBe(created.body.ticket.id)
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] [spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] publishes the displayed settled draft with trailing backticks on the JSON line', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const draft = addDraft(mission.id, 'Inline fence', scope, '```')
    const result = await post(mission.id, draft.id)
    expect(result.status).toBe(201)
    expect(result.body.ticket).toMatchObject({ title: 'Inline fence', repositoryIds: scope })
  })

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] [spec:explore-spec/commit-endpoint-for-structured-draft] publishes inline closing backticks before valid trailing options', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const invalid = addDraft(mission.id, 'Invalid composed draft', scope, '```\n```options\n["Only one"]\n```')
    expect((await post(mission.id, invalid.id)).status).toBe(404)
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})

    const draft = addDraft(mission.id, 'Inline fence and options', scope, '```\n```options\n["Review","Continue"]\n```')
    const result = await post(mission.id, draft.id)
    expect(result.status).toBe(201)
    expect(result.body.ticket).toMatchObject({ title: 'Inline fence and options', repositoryIds: scope })
  })

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] [spec:explore-spec/commit-endpoint-for-structured-draft] saves the newer inline snapshot before a legacy problem frame', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    const older = { title: 'Older snapshot', repositoryIds: [scope[0]] }
    const newer = { title: 'Displayed snapshot', repositoryIds: [scope[1]] }
    const frame = {
      restated: { reading: 'Change the API' },
      alternative: { reading: 'Change the app' },
      discriminator: 'Which repository owns the change?',
    }
    const message = addAgentMessage(desktopDb, {
      conversationId: mission.id,
      role: 'assistant',
      content: [
        '```spec-draft\n' + JSON.stringify(older) + '\n```',
        '```spec-draft\n' + JSON.stringify(newer) + '```',
        '```problem-frame\n' + JSON.stringify(frame) + '\n```',
      ].join('\n\n'),
    })
    addAgentMessage(desktopDb, { conversationId: mission.id, role: 'user', content: 'Change the API.' })

    const withoutOptions = extractAgentOptions(message.content)
    const withoutIntent = extractAgentIntentDraft(withoutOptions.body)
    const withoutFrame = extractAgentProblemFrame(withoutIntent.body)
    const displayed = extractAgentSpecDraft(withoutFrame.body).draft
    expect(displayed).toMatchObject(newer)

    const result = await post(mission.id, message.id)
    expect(result.status).toBe(201)
    expect(result.body.ticket).toMatchObject(newer)
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets[result.body.ticket.id]).toMatchObject(newer)
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] refuses inherited unsaved history in a fork', async () => {
    const source = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(source.id)
    const draft = addDraft(source.id, 'Source draft')
    const fork = createAgentConversation(desktopDb, {
      pinnedProjectId: 'p', forkSource: { conversationId: source.id, messageId: draft.id, title: null },
    })
    copyAgentHistory(desktopDb, fork.id, listAgentMessages(desktopDb, source.id))
    const inherited = listAgentMessages(desktopDb, fork.id).find((row) => row.source_message_id === draft.id)!
    const refused = await post(fork.id, inherited.id)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('draft_superseded')
    expect(getAgentMessage(desktopDb, inherited.id)?.intents).toEqual([])
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})
    expect(ctx.broadcast).not.toHaveBeenCalled()
  })

  it.each([
    { state: 'busy', code: 'draft_streaming', change: () => setAgentChatManager({ isBusy: () => true } as unknown as AgentChatManager) },
    { state: 'archived', code: 'draft_superseded', change: (id: string) => archiveAgentConversation(desktopDb, id) },
    { state: 'deleted', code: 'draft_superseded', change: (id: string) => {
      archiveAgentConversation(desktopDb, id)
      expect(softDeleteAgentConversation(desktopDb, id)).toBe(true)
    } },
  ])('[spec:explore-spec/commit-endpoint-for-structured-draft] refuses an unsaved draft in a $state mission', async ({ code, change }) => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    answerIntent(mission.id)
    const draft = addDraft(mission.id, 'Feature')
    change(mission.id)
    const refused = await post(mission.id, draft.id)
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe(code)
    expect(getAgentMessage(desktopDb, draft.id)?.intents).toEqual([])
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})
    expect(ctx.broadcast).not.toHaveBeenCalled()
  })

  it('[spec:agent-spec-framing/persisting-an-agent-authored-spec-requires-an-answered-frame] [spec:agent-spec-framing/the-gate-applies-only-to-first-party-in-app-calls] refuses incomplete framing and ignores a forged intent in the payload', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    const draft = addDraft(mission.id, 'Feature')
    const result = await post(mission.id, draft.id, { intent: { problem: 'Made up by the client' } })
    expect(result.status).toBe(409)
    expect(result.body.code).toBe('intent_incomplete')
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets).toEqual({})
    expect(getAgentMessage(desktopDb, draft.id)?.intents).toEqual([])
    expect(ctx.broadcast).not.toHaveBeenCalled()
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] [spec:agent-spec-framing/persisting-an-agent-authored-spec-requires-an-answered-frame] refines the saved draft with the mission provider', async () => {
    ctx.project.providers = ['claude', 'codex']
    vi.mocked(runContractRefineForQuick).mockClear()
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p', provider: 'codex' })
    addAgentMessage(desktopDb, { conversationId: mission.id, role: 'user', content: '#noframe Create it' })
    const draft = addDraft(mission.id, 'Feature')

    const result = await post(mission.id, draft.id, { agentProvider: 'claude', contractRefine: false })
    expect(result.status).toBe(201)
    expect(result.body.ticket.intent).toBeUndefined()
    expect(runContractRefineForQuick).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'codex', projectId: 'p' }),
      result.body.ticket.id, 'Feature', result.body.ticket.description, null,
    )
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] recovers the same backlog ticket after the message receipt fails', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    addAgentMessage(desktopDb, { conversationId: mission.id, role: 'user', content: '#noframe Create it' })
    const draft = addDraft(mission.id, 'Feature')
    rejectReceipts()

    expect((await post(mission.id, draft.id)).status).toBe(500)
    expect(getAgentMessage(desktopDb, draft.id)?.intents).toEqual([])
    expect(readStore(resolveTicketStoragePath(ctx.project.path)).tickets['1']).toMatchObject({ title: 'Feature', status: 'todo' })

    desktopDb.exec('DROP TRIGGER reject_spec_receipt')
    const retry = await post(mission.id, draft.id)
    expect(retry.status).toBe(200)
    expect(retry.body.intent).toMatchObject({ kind: 'spec-draft-created', ticketId: 1, projectId: 'p' })
    expect(ctx.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'ticket_created', ticket: expect.objectContaining({ id: 1 }) }))
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])
  })

  it('[spec:explore-spec/commit-endpoint-for-structured-draft] [spec:agent-spec-framing/persisting-an-agent-authored-spec-requires-an-answered-frame] [spec:agent-spec-framing/one-frame-authorises-one-spec] [spec:agent-spec-framing/the-gate-applies-only-to-first-party-in-app-calls] creates only the newest draft once, with the reserved scope and answered intent', async () => {
    const mission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    const stale = addDraft(mission.id, 'Earlier draft')
    const framing = answerIntent(mission.id)
    const draft = addDraft(mission.id, 'Latest draft', [...scope].reverse())

    expect((await post(mission.id, stale.id)).body.code).toBe('draft_superseded')
    const otherMission = createAgentConversation(desktopDb, { pinnedProjectId: 'p' })
    expect((await post(otherMission.id, draft.id)).status).toBe(404)

    const results = await Promise.all([
      post(mission.id, draft.id, { title: 'Client override', repositoryIds: [scope[0]] }),
      post(mission.id, draft.id, { title: 'Client override', repositoryIds: [scope[0]] }),
    ])
    expect(results.map((result) => result.status).sort()).toEqual([200, 201])
    const created = results.find((result) => result.status === 201)!
    expect(created.body.ticket).toMatchObject({
      id: 1, title: 'Latest draft', status: 'todo', origin_conversation_id: null,
      repositoryIds: [...scope].reverse(), intent: { problem: framing.problem },
    })
    expect(ctx.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'ticket_created', ticket: expect.objectContaining({ id: 1 }) }))
    expect(getAgentMessage(desktopDb, draft.id)?.intents).toEqual([
      expect.objectContaining({ kind: 'spec-draft-created', ticketId: 1, proposalIndex: 0 }),
    ])
    const next = addDraft(mission.id, 'Needs a new intent')
    expect((await post(mission.id, next.id)).body.code).toBe('intent_incomplete')
    expect((await post(mission.id, draft.id)).body.ticket.id).toBe(1)
    expect(Object.keys(readStore(resolveTicketStoragePath(ctx.project.path)).tickets)).toEqual(['1'])
  })
})
