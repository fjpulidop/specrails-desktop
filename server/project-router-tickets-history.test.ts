import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { callerMark, type MarkedCaller } from './caller'
import { initDb } from './db'
import { initDesktopDb } from './desktop-db'
import { projectHomeDir } from './install-config-path'
import { insertLinkWithId } from './jira/jira-db'
import { bindProjectOwnership } from './modules/cloud-profiles/runtime/binding'
import { FakeOwnership } from './modules/harness/__fixtures__/fake-ownership'
import { createSpecHistory } from './modules/specs/runtime/spec-history'
import { bindSpecHistory } from './modules/specs/runtime/spec-history-binding'
import { resolveTicketStoragePath } from './modules/specs/runtime/ticket-store'
import { createProjectRouter } from './project-router'
import type { ProjectContext, ProjectRegistry } from './project-registry'

let root: string, previousHome: string | undefined, app: express.Express, ctx: ProjectContext, unbind: () => void
const broadcast = vi.fn(), onSpecEdited = vi.fn()
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-history-routes-'))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = path.join(root, 'home')
  broadcast.mockClear(); onSpecEdited.mockClear()
  ctx = {
    project: { id: 'proj-1', slug: 'proj', name: 'Test', path: path.join(root, 'project'), db_path: ':memory:', added_at: '', last_seen_at: '' }, db: initDb(':memory:'), broadcast,
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() }, jiraSyncManager: { onSpecEdited, isActive: () => true },
  } as unknown as ProjectContext
  fs.mkdirSync(ctx.project.path, { recursive: true })
  const ticketStorePath = () => resolveTicketStoragePath(ctx.project.path)
  unbind = bindSpecHistory(ticketStorePath, createSpecHistory({ db: ctx.db, projectHome: projectHomeDir('proj'), ticketStorePath }))
  app = express()
  app.use(express.json())
  app.use('/api/projects', createProjectRouter({ desktopDb: initDesktopDb(':memory:'), getContext: () => ctx, getContextByPath: () => undefined, touchProject: vi.fn(), listContexts: () => [ctx] } as unknown as ProjectRegistry))
})
afterEach(() => {
  unbind()
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(root, { recursive: true, force: true })
})

const api = '/api/projects/proj-1'
const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', at: string, body?: object, caller?: MarkedCaller) => request(app)[method](`${api}${at}`).set(caller ? callerMark(caller) : {}).send(body)
async function card(): Promise<number> { return (await call('post', '/tickets', { title: 'Export customers', status: 'todo', priority: 'medium', description: 'By hand.' })).body.ticket.id as number }
const history = async (id: number, query = '') => (await call('get', `/tickets/${id}/history${query}`)).body
const types = () => broadcast.mock.calls.map(([message]) => (message as { type: string }).type)

describe('the history of a Spec', () => {
  it('says who did each thing from what the request proves, not from what it says', async () => {
    const id = await card()
    await call('patch', `/tickets/${id}`, { priority: 'high', actor: 'agent', by: 'agent' })
    await call('patch', `/tickets/${id}`, { priority: 'low' }, { kind: 'agent', mission: 'conv-1' })
    await call('patch', `/tickets/${id}`, { priority: 'high' }, { kind: 'mcp' })
    await call('patch', `/tickets/${id}`, { priority: 'low' }, { kind: 'phone', device: 'phone-1' })
    // Whoever words an Intent is one thing, and who asks for it is another.
    await call('put', `/tickets/${id}/record/intent`, { problem: 'P', by: 'person' }, { kind: 'agent', mission: 'conv-1' })
    const { changes, total } = await history(id)
    expect(changes.map(({ actor, via, op }: Record<string, string>) => [actor, via, op])).toEqual([['agent', 'app', 'edited'], ['person', 'companion', 'edited'], ['person', 'mcp', 'edited'], ['agent', 'app', 'edited'], ['person', 'app', 'edited'], ['person', 'app', 'created']])
    expect(total).toBe(6)
  })

  it('is read in pages, and of a Spec that is there', async () => {
    const id = await card()
    for (const priority of ['high', 'low', 'high']) await call('patch', `/tickets/${id}`, { priority })
    const first = await history(id, '?limit=3')
    expect(first.changes).toHaveLength(3)
    expect((await history(id, `?limit=3&after=${first.next}`)).changes).toMatchObject([{ op: 'created' }])
    expect((await history(id, '?limit=-1')).changes).toHaveLength(4)
    expect((await call('get', '/tickets/99/history')).status).toBe(404)
    expect((await call('get', '/tickets/x/history')).status).toBe(400)
    expect((await call('get', `/tickets/${id}/history/nothing`)).body).toMatchObject({ error: 'unknown-version' })
  })
})

describe('bringing a version back', () => {
  it('does what was shown, tells the windows and writes to Jira what the board would', async () => {
    const id = await card()
    insertLinkWithId(ctx.db, { localId: id, jiraIssueId: '10001', jiraKey: 'ABC-1', jiraProjectId: '1', deployment: 'cloud' })
    const first = (await history(id)).changes[0].id
    await call('patch', `/tickets/${id}`, { title: 'Other', labels: ['x'], assignee: 'me' })
    onSpecEdited.mockClear(); broadcast.mockClear()
    const preview = (await call('get', `/tickets/${id}/history/${first}`)).body
    expect(preview).toMatchObject({ way: 'card', changes: ['title', 'labels', 'assignee'], stays: [], jira: ['title', 'labels'], version: { title: 'Export customers' }, now: { title: 'Other' } })
    expect((await call('post', `/tickets/${id}/history/${first}/bring-back`, {})).status).toBe(400)
    expect((await call('post', `/tickets/${id}/history/${first}/bring-back`, { expect: 'other' })).body).toMatchObject({ error: 'changed-since' })
    const done = await call('post', `/tickets/${id}/history/${first}/bring-back`, { expect: preview.expect }, { kind: 'phone', device: 'phone-1' })
    expect(done.body).toEqual({ way: 'card', id, changes: ['title', 'labels', 'assignee'], jira: ['title', 'labels'] })
    expect(onSpecEdited.mock.calls).toEqual([[id, { title: 'Export customers', labels: [] }]])
    expect(types()).toEqual(['ticket_updated'])
    expect((await history(id)).changes[0]).toMatchObject({ op: 'brought_back', actor: 'person', via: 'companion', ref: first })
  })

  it('makes a new Intent out of one, and the Spec stays', async () => {
    const id = await card(), first = (await history(id)).changes[0].id
    broadcast.mockClear()
    const { expect: mark } = (await call('get', `/tickets/${id}/history/${first}?asNew=1`)).body
    const made = await call('post', `/tickets/${id}/history/${first}/bring-back`, { expect: mark, asNew: true })
    expect([made.status, made.body]).toEqual([201, expect.objectContaining({ way: 'new', id: id + 1 })])
    expect(types()).toEqual(['ticket_created', 'spec_record_updated'])
    expect((await call('get', `/tickets/${id + 1}/record`)).body.record).toMatchObject({ state: 'intent', title: 'Export customers', problem: 'By hand.' })
    expect(onSpecEdited).not.toHaveBeenCalled()
  })

  it('is refused to an agent', async () => {
    const id = await card(), first = (await history(id)).changes[0].id
    await call('patch', `/tickets/${id}`, { title: 'Other' })
    const { expect: mark } = (await call('get', `/tickets/${id}/history/${first}`)).body
    const answer = await call('post', `/tickets/${id}/history/${first}/bring-back`, { expect: mark }, { kind: 'agent', mission: 'conv-1' })
    expect([answer.status, answer.body.error]).toEqual([409, 'person-only'])
    expect((await call('get', `/tickets/${id}`)).body.ticket.title).toBe('Other')
  })
})

describe('taking something out of a history', () => {
  it('forgets what a version said, and clears it all, and tells the windows', async () => {
    const id = await card(), first = (await history(id)).changes[0].id
    await call('patch', `/tickets/${id}`, { description: 'Clean.' })
    broadcast.mockClear()
    expect((await call('post', `/tickets/${id}/history/${first}/forget`)).body).toEqual({ forgotten: true })
    expect((await history(id)).changes[1]).toMatchObject({ id: first, forgotten: true, kept: false })
    expect((await call('post', `/tickets/${id}/history/nothing/forget`)).status).toBe(404)
    expect((await call('delete', `/tickets/${id}/history`, undefined, { kind: 'mcp' })).body).toEqual({ cleared: true })
    expect((await history(id)).changes).toMatchObject([{ op: 'cleared', actor: 'person', via: 'mcp' }])
    expect(broadcast.mock.calls.map(([message]) => message)).toMatchObject([{ type: 'spec_history_changed', ticketId: id }, { type: 'spec_history_changed', ticketId: id }])
    expect((await call('delete', '/tickets/99/history')).status).toBe(404)
  })

  it.each([{ kind: 'agent', mission: null }, { kind: 'phone', device: 'phone-1' }, { kind: 'order', device: 'mac-2' }, { kind: 'app' }] satisfies MarkedCaller[])('is not for $kind', async caller => {
    const id = await card(), first = (await history(id)).changes[0].id
    for (const [method, at] of [['post', `/tickets/${id}/history/${first}/forget`], ['delete', `/tickets/${id}/history`]] as const) expect((await call(method, at, undefined, caller)).body.error).toBe('person-only')
    expect((await history(id)).changes).toMatchObject([{ kept: true }])
  })

  it('is only read while another computer has the Spec', async () => {
    const id = await card(), first = (await history(id)).changes[0].id, ownership = new FakeOwnership()
    bindProjectOwnership(() => ownership)
    try {
      await call('patch', `/tickets/${id}`, { title: 'Other' })
      const { expect: mark } = (await call('get', `/tickets/${id}/history/${first}`)).body
      ownership.away.set(`#${id}`, 'Studio')
      expect((await call('get', `/tickets/${id}/history`)).status).toBe(200)
      for (const [method, at, body] of [['post', `/${first}/bring-back`, { expect: mark }], ['post', `/${first}/forget`], ['delete', '']] as const) expect((await call(method, `/tickets/${id}/history${at}`, body)).body.error).toBe('built-elsewhere')
    } finally { bindProjectOwnership(null) }
  })
})
