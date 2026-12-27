import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The attachment manager singleton resolves its home at import time.
const home = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? '/tmp'}/turn-pictures-${process.pid}`
  process.env.SPECRAILS_REGISTRY_HOME = dir
  return dir
})

import { attachmentManager } from '../../../attachment-manager'
import type { DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { ended, newTurn, said, type PieceChange, type TurnPieces } from '../../agent-sessions'
import { createAgentConversation, listAgentMessages } from '../../agents/runtime/agent-store'
import { liveTurnEnded, liveTurnOf, liveTurnStarted, liveTurnView } from './mission-live'
import { imageImporter, keepOpenPiece, transcribe, type TranscribedTurn, type TranscriptPort } from './turn-transcript'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('the rest')])
const at = (second: number) => `2026-12-25T10:00:0${second}.250Z`

describe('the pictures that an agent shows by the path of a file', () => {
  let db: DbInstance, port: TranscriptPort, turn: TranscribedTurn, pieces: TurnPieces, shop: string, told: Array<Record<string, unknown>>
  const move = ([next, changes]: [TurnPieces, PieceChange[]]): void => { pieces = next; for (const change of changes) transcribe(port, turn, change) }
  const say = (text: string): void => { move(said(pieces, { delta: text, at: at(1) })); move(ended(pieces, { text, at: at(2), isCompleted: true })) }
  const row = () => listAgentMessages(db, turn.conversationId)[0]!
  const draw = (file: string): void => { fs.mkdirSync(path.dirname(path.join(shop, file)), { recursive: true }); fs.writeFileSync(path.join(shop, file), PNG) }

  beforeEach(() => {
    fs.mkdirSync(home, { recursive: true })
    shop = path.join(fs.realpathSync.native(home), 'shop')
    draw('docs/a.png'); draw('docs/b.png'); draw('../outside.png')
    db = initDesktopDb(':memory:'); told = []
    const conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    turn = { conversationId, turnId: 't1', origin: 'user', coreSessionId: null }
    port = { db, send: (message) => told.push(message), importImage: imageImporter(conversationId), folders: () => [shop] }
    pieces = newTurn('t1', at(0))
    liveTurnStarted(conversationId, 'person', { turnId: 't1', origin: 'user', startedAt: at(0) })
  })
  afterEach(() => { liveTurnEnded(turn.conversationId, 'person'); db.close(); fs.rmSync(home, { recursive: true, force: true }); vi.restoreAllMocks() })

  it('are kept with the conversation, and its row says what each one is and where the text has it', () => {
    say('Before: ![before](docs/a.png)\n\nAfter: ![after](./docs/b.png "Now")')
    const { attachment_ids: ids, content } = row()
    expect(content).toBe('Before: ![before](docs/a.png)\n\nAfter: ![after](./docs/b.png "Now")')
    expect(told.at(-1)).toMatchObject({ type: 'agent_message', message: { attachment_ids: ids, attachments: [
      { id: ids[0], filename: 'a.png', mimeType: 'image/png', size: PNG.length, writtenAs: 'docs/a.png' },
      { id: ids[1], filename: 'b.png', mimeType: 'image/png', size: PNG.length, writtenAs: './docs/b.png' },
    ] } })
    // It is seen the same when the project goes on, or its checkout is gone.
    fs.rmSync(shop, { recursive: true })
    expect(fs.readFileSync(attachmentManager.getAgentFilePath(turn.conversationId, ids[0]!)!)).toEqual(PNG)
  })

  it('are also of anywhere in this computer, by their whole path', () => {
    const outside = path.join(path.dirname(shop), 'outside.png')
    say(`![the car](<${outside}>)`)
    expect(told.at(-1)).toMatchObject({ message: { attachments: [{ filename: 'outside.png', writtenAs: outside }] } })
  })

  it('are also the ones attached already, and another file that is given goes with the text', async () => {
    const attach = (originalname: string, mimetype: string, buffer: Buffer) => attachmentManager.uploadAgent({ conversationId: turn.conversationId, file: { originalname, mimetype, size: buffer.length, buffer } })
    const car = await attach('car.png', 'image/png', PNG), report = await attach('report.txt', 'text/plain', Buffer.from('fine'))
    say(`![the car](attachment:${car.id})\n\n[The report](attachment:${report.id}) and [one of nowhere](attachment:11111111-1111-4111-8111-111111111111)`)
    // The one that was there stays as it was: it can be of a message of the person.
    expect(attachmentManager.getAgentMeta(turn.conversationId, car.id)).not.toHaveProperty('writtenAs')
    expect(told.at(-1)).toMatchObject({ message: { attachments: [{ filename: 'car.png', writtenAs: `attachment:${car.id}` }, { id: report.id, filename: 'report.txt' }] } })
    expect(row().attachment_ids).toHaveLength(2)
  })

  it('are told with the words that end them, and to whoever looks in the middle of the text', () => {
    const grow = (delta: string) => { move(said(pieces, { delta, at: at(1) })); return told.at(-1)! }
    const open = () => (liveTurnView(liveTurnOf(turn.conversationId, 'person')!).piece as { attachments?: Array<{ writtenAs: string }> }).attachments?.map(({ writtenAs }) => writtenAs)
    expect(grow('Before (as it was): ![before](docs/a')).not.toHaveProperty('attachments')
    expect(open()).toBeUndefined()
    expect(grow('.png) and')).toMatchObject({ type: 'agent_stream', attachments: [{ filename: 'a.png', writtenAs: 'docs/a.png' }] })
    // Nothing is said again of what is known.
    expect(grow(' (now) ')).not.toHaveProperty('attachments')
    // One that is not there is known not to be.
    expect(grow('![gone](docs/gone.png)').attachments).toMatchObject([{ writtenAs: 'docs/a.png' }])
    const { attachments } = grow('![after](docs/b.png)') as { attachments: Array<{ id: string }> }
    expect(attachments).toMatchObject([{ writtenAs: 'docs/a.png' }, { writtenAs: 'docs/b.png' }])
    expect(open()).toEqual(['docs/a.png', 'docs/b.png'])
    draw('docs/gone.png')
    move(ended(pieces, { text: '', at: at(2), isCompleted: true }))
    // Its row has the same files, and the one that got there meanwhile.
    expect(row().attachment_ids).toEqual([...attachments.map(({ id }) => id), expect.any(String)])
    expect(attachmentManager.listAgent(turn.conversationId).map(({ writtenAs }) => writtenAs).sort()).toEqual(['docs/a.png', 'docs/b.png', 'docs/gone.png'])
  })

  it('are only the ones that a path of the mission, or a whole one, finds here', () => {
    fs.writeFileSync(path.join(shop, 'notes.png'), 'not a picture')
    say(`![one](../outside.png) ![two](${path.join(home, 'gone.png')}) ![three](docs/gone.png) ![four](notes.png) ![five](https://example.com/a.png)`)
    expect(row().attachment_ids).toEqual([])
    expect(attachmentManager.listAgent(turn.conversationId)).toEqual([])
  })

  it('are copied once, however many times the text is written', () => {
    move(said(pieces, { delta: '![before](docs/a.png) and', at: at(1) }))
    keepOpenPiece(port, turn)
    const [first] = row().attachment_ids
    move(said(pieces, { delta: ' ![after](docs/b.png)', at: at(1) }))
    move(ended(pieces, { text: '![before](docs/a.png) and ![after](docs/b.png)', at: at(2), isCompleted: true }))
    expect(row().attachment_ids).toEqual([first, expect.any(String)])
    expect(attachmentManager.listAgent(turn.conversationId)).toHaveLength(2)
  })

  it('never lose what the agent said: when the folders cannot be known, the text stays', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    port = { ...port, folders: () => { throw new Error('no project') } }
    say('![before](docs/a.png)')
    expect(row()).toMatchObject({ content: '![before](docs/a.png)', attachment_ids: [] })
    expect(warn.mock.calls.flat().join(' ')).toContain('no project')
  })
})
