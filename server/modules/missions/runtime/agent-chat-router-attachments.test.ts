import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import express from 'express'
import fs from 'fs'
import path from 'path'
import request from 'supertest'

// The attachment manager singleton resolves its home at import time.
const testHome = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? '/tmp'}/agent-chat-attachments-${process.pid}`
  process.env.SPECRAILS_REGISTRY_HOME = dir
  return dir
})

import { initDesktopDb, type DbInstance } from '../../../desktop-db'
import { attachmentManager } from '../../../attachment-manager'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'
import { createAgentChatRouter } from './agent-chat-router'
import type { AgentChatManager } from './agent-chat-manager'

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
const ZIP_HEADER = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])

let db: DbInstance
let conversationId: string

beforeEach(() => {
  fs.mkdirSync(testHome, { recursive: true })
  db = initDesktopDb(':memory:')
  conversationId = createAgentConversation(db, { provider: 'claude' }).id
})

afterEach(() => {
  db.close()
  fs.rmSync(testHome, { recursive: true, force: true })
})

function served() {
  const app = express()
  app.use(express.json())
  const manager = { pendingMessages: () => [], conversationLive: () => ({ isStreaming: false }), sessionState: () => null }
  app.use('/api/agent', createAgentChatRouter({ manager: manager as unknown as AgentChatManager, desktopDb: db }))
  return app
}

function upload(file: Buffer, filename: string, contentType?: string) {
  return request(served())
    .post(`/api/agent/conversations/${conversationId}/attachments`)
    .attach('file', file, { filename, contentType })
}

describe('agent conversation attachment upload', () => {
  it.each(['notes.md', 'dump.sql', 'main.ts', 'config.yaml'])('accepts %s as readable text', async (filename) => {
    const res = await upload(Buffer.from('some content'), filename)

    expect(res.status).toBe(201)
    expect(Object.keys(res.body)).toEqual(['attachment'])
    expect(res.body.attachment).toMatchObject({ filename, mimeType: 'text/plain', size: 12 })
  })

  it('refuses a zip with a message naming the file and the reason', async () => {
    const res = await upload(ZIP_HEADER, 'bundle.zip', 'application/zip')

    expect(res.status).toBe(400)
    expect(res.body.error).toBe('"bundle.zip" is not a text file and cannot be attached')
  })

  it('refuses a file over 25 MB with the size error', async () => {
    const res = await upload(Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61), 'huge.log')

    expect(res.status).toBe(400)
    expect(res.body.error).toBe('File too large (max 25 MB)')
  })

  it('keeps application/pdf for a PDF named .png', async () => {
    const res = await upload(Buffer.from('%PDF-1.4'), 'report.png', 'application/pdf')

    expect(res.status).toBe(201)
    expect(res.body.attachment.mimeType).toBe('application/pdf')
  })

  it.each(['diseño.png', 'Screenshot 2026-12-26 at 2.39.37\u202fAM.png', '画面.png'])('keeps the name of %s, and serves it', async (filename) => {
    const { body: { attachment } } = await upload(PNG, filename, 'image/png')
    expect(attachment.filename).toBe(filename)

    const res = await request(served()).get(`/api/agent/conversations/${conversationId}/attachments/${attachment.id}`)

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('image/png')
    expect(decodeURIComponent(/filename\*=UTF-8''(.*)$/.exec(res.headers['content-disposition']!)![1]!)).toBe(filename)
  })

  it('says with each message what its files are', async () => {
    const { body: { attachment } } = await upload(PNG, 'sign-in.png', 'image/png')
    const ofPerson = addAgentMessage(db, { conversationId, role: 'user', content: 'Like this', attachmentIds: [attachment.id, 'gone'] })
    const picture = `${testHome}/drawn.png`
    fs.writeFileSync(picture, PNG)
    const drawn = attachmentManager.importAgentGeneratedImage(conversationId, picture, 'docs/drawn.png')!
    addAgentMessage(db, { conversationId, role: 'assistant', content: '![Drawn](docs/drawn.png)', attachmentIds: [drawn.id] })
    addAgentMessage(db, { conversationId, role: 'user', content: 'Thanks' })

    const { body: { messages } } = await request(served()).get(`/api/agent/conversations/${conversationId}`)

    expect(messages[0]).toMatchObject({ id: ofPerson.id, attachment_ids: [attachment.id, 'gone'], attachments: [attachment] })
    expect(messages[1].attachments).toEqual([{ ...drawn, writtenAs: 'docs/drawn.png' }])
    expect(messages[2]).not.toHaveProperty('attachments')
  })

  it('still reports a missing file field', async () => {
    const app = express()
    app.use('/api/agent', createAgentChatRouter({ manager: {} as unknown as AgentChatManager, desktopDb: db }))

    const res = await request(app).post(`/api/agent/conversations/${conversationId}/attachments`)

    expect(res.status).toBe(400)
    expect(res.body.error).toBe('No file uploaded')
  })
})
