import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../db'
import { createJiraRouter } from '../jira-router'
import { bindProjectOwnership } from '../modules/cloud-profiles/runtime/binding'
import { LOCAL_OWNERSHIP } from '../modules/specs/domain/spec-ownership'
import { mutateStore, readStore, resolveTicketStoragePath, type Ticket } from '../modules/specs/runtime/ticket-store'
import type { ProjectContext } from '../project-registry'
import { setSecretStore } from './jira-credential-store'
import { enqueueMany, getConnection, getLinkByLocalId, insertLinkWithId, listOutbox, setSprintFieldId, upsertConnection } from './jira-db'
import { JiraSyncManager } from './jira-sync-manager'

/** Jira and what another computer of the person is building: neither writes on the other from here. */

const issueOf = (id: number, summary: string, updated: string, status = { name: 'Done', statusCategory: { key: 'done' } }) => ({ id: `500${id}`, key: `ACME-${id}`, fields: { summary, updated, labels: [], status, assignee: { displayName: 'Somebody else' } } })
let db: DbInstance, root: string, jira: JiraSyncManager
/** Specs that another computer has. */
let away: Set<number>
/** What Jira answers to a search, and every request it got. */
let found: Array<ReturnType<typeof issueOf>>, asked: Array<{ method: string; path: string; body?: Record<string, unknown> }>
const card = (id: number): Ticket => readStore(resolveTicketStoragePath(root)).tickets[String(id)]!
const wrote = () => asked.filter(({ method, path: to }) => method !== 'GET' && !to.includes('/search'))

beforeEach(() => {
  db = initDb(':memory:')
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-elsewhere-'))
  away = new Set(); found = []; asked = []
  setSecretStore({ encrypt: text => `enc:${text}`, decrypt: text => text.slice(4) })
  bindProjectOwnership(() => ({ ...LOCAL_OWNERSHIP, elsewhere: item => 'spec' in item && away.has(item.spec) ? 'Tower' : null }))
  upsertConnection(db, { projectId: 'p1', baseUrl: 'https://acme.atlassian.net', deployment: 'cloud', apiVersion: '3', authScheme: 'basic', accountEmail: 'me@acme.com', jiraProjectKey: 'ACME', jiraProjectId: '10000', token: 'tok', enabled: true, statusMap: null })
  setSprintFieldId(db, 'p1', 'none')
  for (const id of [5, 6]) {
    insertLinkWithId(db, { localId: id, jiraIssueId: `500${id}`, jiraKey: `ACME-${id}`, jiraProjectId: '10000', deployment: 'cloud' })
    mutateStore(null, resolveTicketStoragePath(root), store => {
      store.tickets[String(id)] = { id, title: `Spec ${id}`, description: '', status: 'in_progress', priority: 'medium', labels: [], assignee: null, prerequisites: [], metadata: {}, comments: [], origin_conversation_id: null, is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', created_by: 'jira', source: 'jira', jira_key: `ACME-${id}`, jira_url: `https://acme.atlassian.net/browse/ACME-${id}` }
      store.next_id = 7
    })
  }
  jira = new JiraSyncManager({
    db, projectId: 'p1', projectPath: root, broadcast: () => {}, startTimers: false,
    fetchImpl: async (url, init) => {
      const method = init?.method ?? 'GET', to = String(url).replace('https://acme.atlassian.net', '')
      asked.push({ method, path: to, ...(init?.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}) })
      const one = /\/issue\/(\d+)(\?|$)/.exec(to)
      const body = method === 'PUT' ? {} : to.includes('/search') ? { issues: found } : to.includes('/comment') ? { comments: [], total: 0 } : to.includes('/transitions') ? { transitions: [] } : one ? found.find(({ id }) => id === one[1]) : {}
      return { status: body ? 200 : 404, ok: !!body, headers: { get: () => null }, text: async () => JSON.stringify(body ?? {}), json: async () => body ?? {} }
    },
  })
})
afterEach(() => { jira.stop(); bindProjectOwnership(null); setSecretStore(null); fs.rmSync(root, { recursive: true, force: true }) })

describe('what another computer is building', () => {
  it('does not take what arrives from Jira, whatever part of the card it is, and takes it when it is free again', async () => {
    away.add(5)
    const before = card(5)
    found = [issueOf(5, 'Renamed in Jira', '2026-12-22T10:00:00Z'), issueOf(6, 'The other one', '2026-12-22T11:00:00Z')]
    await jira.pollOnce()
    expect(card(5)).toEqual(before)
    expect(card(6)).toMatchObject({ title: 'The other one', status: 'done' })
    // The polls go on after the last issue seen, so this one would not come again by itself.
    expect(getConnection(db, 'p1')!.highWaterMs).toBe(Date.parse('2026-12-22T11:00:00Z'))
    const missed = found.shift()!
    await jira.pollOnce()
    expect(card(5)).toEqual(before)

    away.clear()
    found = [missed]
    asked = []
    await jira.pollOnce()
    expect(card(5)).toMatchObject({ title: 'Renamed in Jira', status: 'done', assignee: 'Somebody else' })
    expect(getLinkByLocalId(db, 5)!.state).toBe('linked')
    found = []
    asked = []
    await jira.pollOnce()
    expect(asked.map(({ path: to }) => to.includes('/search'))).toEqual([true])
  })

  it('asks once for the ones it missed, and no more for one that is gone from Jira', async () => {
    away.add(5)
    found = [issueOf(5, 'Renamed in Jira', '2026-12-22T10:00:00Z')]
    await jira.pollOnce()
    expect(getLinkByLocalId(db, 5)!.state).toBe('behind')
    // What the other computer took from Jira came with the Spec: there is nothing left to ask for.
    mutateStore(null, resolveTicketStoragePath(root), store => { store.tickets['5'] = { ...store.tickets['5']!, title: 'Renamed in Jira', status: 'done', assignee: 'Somebody else', jira_status: 'Done' } })
    await jira.pollOnce()
    expect(getLinkByLocalId(db, 5)!.state).toBe('linked')

    found = [issueOf(5, 'Renamed again', '2026-12-22T12:00:00Z')]
    await jira.pollOnce()
    expect(getLinkByLocalId(db, 5)!.state).toBe('behind')
    found = []
    away.clear()
    await jira.pollOnce(); await jira.pollOnce()
    expect(asked.filter(({ path: to }) => to.includes('/issue/5005'))).toHaveLength(1)
    expect(getLinkByLocalId(db, 5)!.state).toBe('linked')
  })

  it('is not moved in Jira from here; what the person had written waits, and goes when it is back', async () => {
    const link = '5005'
    enqueueMany(db, [
      { jiraIssueId: link, opType: 'transition', idempotencyKey: 'spec:5:a:5:transition:in_progress', payload: { localId: 5, jiraIssueId: link, logicalState: 'in_progress' } },
      { jiraIssueId: link, opType: 'update', idempotencyKey: 'update:5:b', payload: { jiraIssueId: link, fields: { summary: 'Written here' } } },
      { jiraIssueId: 'local:9', opType: 'create', idempotencyKey: 'spec:9:promote', payload: { localTicketId: 9 } },
      { jiraIssueId: '5006', opType: 'update', idempotencyKey: 'update:6:c', payload: { jiraIssueId: '5006', fields: { summary: 'Mine' } } },
    ])
    away.add(5); away.add(9)
    await jira.drainOnce()
    expect(wrote().map(({ path: to, body }) => [to, body])).toEqual([[expect.stringContaining('/issue/5006'), { fields: { summary: 'Mine' } }]])
    expect(Object.fromEntries(listOutbox(db).map(({ idempotencyKey, state, attempts }) => [idempotencyKey, [state, attempts]]))).toEqual({
      'spec:5:a:5:transition:in_progress': ['superseded', 0], 'update:5:b': ['pending', 0], 'spec:9:promote': ['pending', 0], 'update:6:c': ['done', 0],
    })

    away.delete(5)
    asked = []
    await jira.drainOnce()
    expect(wrote().map(({ body }) => body)).toEqual([{ fields: { summary: 'Written here' } }])
  })

  it('is refused, in the same words as everywhere, to whoever moves or discards it', async () => {
    const app = express()
    app.use(express.json(), (req, _res, next) => { req.projectCtx = { db, project: { id: 'p1' }, jiraSyncManager: jira } as unknown as ProjectContext; next() }, createJiraRouter())
    away.add(5)
    for (const [to, body] of [['move-to-status', { status: 'Done' }], ['discard', { comment: 'No' }]] as const) {
      const refused = await request(app).post(`/specs/5/${to}`).send(body)
      expect([refused.status, refused.body]).toEqual([409, { error: 'built-elsewhere', detail: expect.stringContaining('Tower'), details: ['Tower'] }])
    }
    expect([listOutbox(db), card(5).status]).toEqual([[], 'in_progress'])
    expect((await request(app).post('/specs/6/move-to-status').send({ status: 'Done' })).status).toBe(202)
  })
})
