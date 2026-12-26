import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import { initDesktopDb, addProject } from '../desktop-db'
import { createAgentConversation } from '../modules/agents/runtime/agent-store'
import { createDevice, hashToken, setAllowedProjects, getAllowedProjects, _resetAclColumnCacheForTests } from './mobile-devices'
import { createMobileMissionsRouter } from './mobile-missions'
import { missionSnapshot, mobileAttachmentView } from '../modules/missions/runtime/mobile-view'
import type { DbInstance } from '../db'
import { attachmentManager } from '../attachment-manager'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// What stays off MCP: the capability handshake and a mission image's bytes.
describe('mobile mission routes', () => {
  let db: DbInstance
  let app: express.Express
  let deviceId: string
  let cid: string
  beforeEach(() => {
    _resetAclColumnCacheForTests()
    db = initDesktopDb(':memory:')
    addProject(db, { id: 'p1', name: 'Checkout', slug: 'mobile-test', path: '/tmp/mobile-no-user-project' })
    addProject(db, { id: 'p2', name: 'Other', slug: 'mobile-other', path: '/tmp/mobile-no-other-project' })
    deviceId = createDevice(db, { name: 'Phone', platform: 'ios', tokenHash: hashToken('test-only'), certFingerprint: 'fp' }).id
    cid = createAgentConversation(db, { pinnedProjectId: 'p1' }).id
    app = express(); app.use(express.json())
    app.use((req, _res, next) => { Object.assign(req, { mobileDevice: { id: deviceId } }); next() })
    app.use('/v1', createMobileMissionsRouter({ db }))
  })
  afterEach(() => { db.close(); vi.unstubAllEnvs(); vi.restoreAllMocks() })
  const base = () => '/v1/projects/p1/missions'
  it('lists a message image without its stored path and serves it inline to the phone', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-img-'))
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    fs.writeFileSync(path.join(dir, 'img.png'), png)
    const metas: Record<string, { mimeType: string; size: number }> = { img: { mimeType: 'image/png', size: png.length }, doc: { mimeType: 'application/pdf', size: 10 }, big: { mimeType: 'image/png', size: 7 * 1024 * 1024 } }
    vi.spyOn(attachmentManager, 'getAgentMeta').mockImplementation((_cid, aid) => metas[aid] ? { id: aid, filename: `sub/${aid}.png`, storedName: `${aid}-stored`, addedAt: 'now', ...metas[aid] } as never : null)
    vi.spyOn(attachmentManager, 'getAgentFilePath').mockImplementation((_cid, aid) => aid === 'img' ? path.join(dir, 'img.png') : null)
    try {
      // The snapshot MCP serves (options.view "mobile") lists the image by id; this route serves its bytes.
      const snap = missionSnapshot({ messages: [{ id: 'm1', role: 'assistant', content: 'Here', attachment_ids: ['img', 'gone', '../x'] }] }, aid => mobileAttachmentView(cid, aid))
      expect(snap.messages[0].attachments).toEqual([{ id: 'img', name: 'img.png', mimeType: 'image/png', size: png.length }])
      expect(JSON.stringify(snap)).not.toContain('stored')
      // One that its text shows says where in it.
      vi.mocked(attachmentManager.getAgentMeta).mockReturnValueOnce({ id: 'img', filename: 'img.png', storedName: 's', addedAt: 'now', mimeType: 'image/png', size: 3, writtenAs: 'docs/img.png' })
      expect(mobileAttachmentView(cid, 'img')).toEqual({ id: 'img', name: 'img.png', mimeType: 'image/png', size: 3, writtenAs: 'docs/img.png' })
      const image = await request(app).get(`${base()}/${cid}/attachments/img`)
      expect(image.status).toBe(200)
      expect(image.body.attachment).toEqual({ id: 'img', name: 'img.png', mimeType: 'image/png', size: png.length })
      expect(Buffer.from(image.body.base64, 'base64')).toEqual(png)
      expect((await request(app).get(`${base()}/${cid}/attachments/doc`)).status).toBe(415)
      expect((await request(app).get(`${base()}/${cid}/attachments/big`)).status).toBe(413)
      expect((await request(app).get(`${base()}/${cid}/attachments/gone`)).status).toBe(404)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
  it('serves an image only from a live mission pinned to the addressed project', async () => {
    vi.spyOn(attachmentManager, 'getAgentMeta').mockReturnValue({ id: 'img', filename: 'img.png', storedName: 'x', addedAt: 'now', mimeType: 'image/png', size: 3 } as never)
    const foreign = createAgentConversation(db, { pinnedProjectId: 'p2' }).id
    expect((await request(app).get(`${base()}/${foreign}/attachments/img`)).status).toBe(404)
    const trash = createAgentConversation(db, { pinnedProjectId: 'p1' })
    db.prepare('UPDATE agent_conversations SET deleted_at = ? WHERE id = ?').run('2026-01-01', trash.id)
    expect((await request(app).get(`${base()}/${trash.id}/attachments/img`)).status).toBe(404)
    expect((await request(app).get(`/v1/projects/nope/missions/${cid}/attachments/img`)).status).toBe(404)
    expect((await request(app).get(`${base()}/${encodeURIComponent('bad id')}/attachments/img`)).status).toBe(400)
  })
  it('negotiates additive capabilities; restricted and disabled missions explain why', async () => {
    expect((await request(app).get('/v1/capabilities')).body).toMatchObject({ protocolVersion: 3, features: { missions: true, missionControl: true, missionProcesses: true, repositories: true, mcp: expect.objectContaining({ specrails_missions: expect.arrayContaining(['get', 'list']) }) } })
    setAllowedProjects(db, deviceId, ['p1'])
    const limited = (await request(app).get('/v1/capabilities')).body
    expect(limited).toMatchObject({ features: { missions: false }, missionsUnavailableReason: expect.stringContaining('all-projects') })
    // Specs (their record: rails and chains included) and the inbox on its own projects; nothing that reaches past them.
    expect(limited.features.mcp).toMatchObject({ specrails_specs: expect.arrayContaining(['list', 'get', 'record']), specrails_inbox: expect.arrayContaining(['list']) })
    expect(limited.features.mcp.specrails_missions).toBeUndefined()
    expect(limited.features.mcp.specrails_system).toBeUndefined()
    expect((await request(app).get(`${base()}/${cid}/attachments/img`)).status).toBe(403)
    setAllowedProjects(db, deviceId, [])
    vi.stubEnv('SPECRAILS_AGENT_CHAT', 'false')
    expect((await request(app).get('/v1/capabilities')).body.features.missions).toBe(false)
  })
  it('has no mission REST surface besides the image bytes', async () => {
    for (const [method, url] of [['get', base()], ['post', base()], ['get', `${base()}/${cid}`], ['post', `${base()}/${cid}/send`], ['get', `${base()}/${cid}/processes`], ['get', '/v1/projects/p1/repositories'], ['get', '/v1/mission-models']] as const) {
      expect((await request(app)[method](url)).status, `${method} ${url}`).toBe(404)
    }
  })
  it('never turns corrupt stored restrictions into all-project grants', () => {
    setAllowedProjects(db, deviceId, ['p1'])
    for (const value of ['broken', '{}', '[]', '[123]']) {
      db.prepare('UPDATE mobile_devices SET allowed_projects = ? WHERE id = ?').run(value, deviceId)
      expect(getAllowedProjects(db, deviceId)).toEqual(new Set())
    }
    expect(getAllowedProjects(db, 'missing-device')).toEqual(new Set())
  })
})
