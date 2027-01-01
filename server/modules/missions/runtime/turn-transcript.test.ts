import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { callStarted, newTurn, said, type PieceChange, type TurnPieces } from '../../agent-sessions'
import { createAgentConversation, listAgentMessages } from '../../agents/runtime/agent-store'
import { ensureSessionCursor } from './agent-session-store'
import { liveTurnEnded, liveTurnStarted } from './mission-live'
import { parseTurnWork } from './turn-rows'
import { imageImporter, keepOpenPiece, pieceIdOf, saidInTurn, transcribe, withOpenableWork, workSpanOf, type TranscribedTurn, type TranscriptPort } from './turn-transcript'

const at = (second: number) => `2026-12-25T10:00:0${second}.250Z`

describe('the rows of a turn', () => {
  let db: DbInstance, port: TranscriptPort, told: Array<Record<string, unknown>>, turn: TranscribedTurn, pieces: TurnPieces
  const move = ([next, changes]: [TurnPieces, PieceChange[]]): void => { pieces = next; for (const change of changes) transcribe(port, turn, change) }

  beforeEach(() => {
    db = initDesktopDb(':memory:'); told = []
    const conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    ensureSessionCursor(db, conversationId, conversationId, 'global')
    turn = { conversationId, turnId: 't1', origin: 'user', coreSessionId: conversationId }
    port = { db, send: (message) => told.push(message), importImage: () => null }
    pieces = newTurn('t1', at(0))
    liveTurnStarted(conversationId, 'person', { turnId: 't1', origin: 'user', startedAt: at(0) })
  })
  afterEach(() => { liveTurnEnded(turn.conversationId, 'person'); db.close() })

  it('have the same id every time for the same piece, and another for any other', () => {
    const id = pieceIdOf(turn, 0)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(pieceIdOf({ ...turn }, 0)).toBe(id)
    expect(new Set([id, pieceIdOf(turn, 1), pieceIdOf({ ...turn, turnId: 't2' }, 0), pieceIdOf({ ...turn, coreSessionId: 'flow:f1' }, 0), pieceIdOf({ ...turn, conversationId: 'other', coreSessionId: null }, 0)]).size).toBe(5)
  })

  it('are dated when each began, and read back as one answer', () => {
    move(said(pieces, { delta: 'I look. ', at: at(1) }))
    move(callStarted(pieces, { id: 'a', tool: 'Read', input: { file_path: 'a.ts' }, at: at(2), seq: 7 }))
    move(said(pieces, { delta: 'Fine.', at: at(3) }))
    expect(listAgentMessages(db, turn.conversationId).map(({ created_at }) => created_at)).toEqual(['2026-12-25 10:00:01.250', '2026-12-25 10:00:02.250'])
    expect(saidInTurn(db, turn.conversationId, 't1')).toEqual({ text: 'I look.', messageId: pieceIdOf(turn, 0) })
    keepOpenPiece(port, turn)
    expect(saidInTurn(db, turn.conversationId, 't1')).toEqual({ text: 'I look.\n\nFine.', messageId: pieceIdOf(turn, 2) })
    expect(told.at(-1)).toMatchObject({ type: 'agent_message', message: { id: pieceIdOf(turn, 2), content: 'Fine.' } })
    expect(saidInTurn(db, turn.conversationId, 'another')).toEqual({ text: '', messageId: null })
  })

  it('keep the work that was open when nobody goes on following the turn', () => {
    move(callStarted(pieces, { id: 'a', tool: 'Bash', input: { command: 'npm test' }, at: at(1), seq: 7 }))
    keepOpenPiece(port, { ...turn, turnId: 'another' })
    expect(listAgentMessages(db, turn.conversationId)).toEqual([])
    keepOpenPiece(port, turn)
    const [row] = listAgentMessages(db, turn.conversationId)
    expect(parseTurnWork(row!)).toMatchObject({ calls: 1, running: 1, endedAt: expect.any(String) })
  })

  it('do not take the failure of an engine for the beginning of an answer until the agent goes on', () => {
    const quoted = 'API Error: 529 Overloaded'
    move(said(pieces, { delta: quoted, at: at(1) }))
    expect(told).toEqual([])
    move(said(pieces, { delta: ' is what the log says.', at: at(2) }))
    expect(told).toEqual([expect.objectContaining({ type: 'agent_stream', offset: quoted.length })])
    keepOpenPiece(port, turn)
    expect(told.at(-1)).toMatchObject({ type: 'agent_message', message: { content: `${quoted} is what the log says.` } })
  })

  it('never hold a command, a path or an output', () => {
    move(callStarted(pieces, { id: 'a', tool: 'Bash', input: { command: 'cat /private/thing' }, at: at(1), seq: 7 }))
    move(said(pieces, { delta: 'Done.', at: at(2) }))
    expect(listAgentMessages(db, turn.conversationId)[0]!.content).not.toMatch(/private|cat/)
  })

  it('say whether the work can be opened: here, where its journal is, and not where it only came', () => {
    move(callStarted(pieces, { id: 'a', tool: 'Bash', input: { command: 'npm test' }, at: at(1), seq: 7 }))
    move(said(pieces, { delta: 'Done.', at: at(2) }))
    const messages = listAgentMessages(db, turn.conversationId), work = (list = withOpenableWork(db, messages)) => JSON.parse(list[0]!.content) as Record<string, unknown>
    expect(work()).toMatchObject({ canOpen: true, session: turn.conversationId, seq: [7, 7] })
    expect(withOpenableWork(db, [{ ...messages[0]!, role: 'assistant', content: 'Text' }])[0]!.content).toBe('Text')
    db.prepare('DELETE FROM agent_session_cursors').run()
    expect(work()).not.toHaveProperty('canOpen')
  })

  it('tell where the calls of the work are, of the one that is open and of the ones that are stored', () => {
    const { conversationId } = turn, id = pieceIdOf(turn, 0)
    liveTurnStarted(conversationId, 'person', { turnId: 't1', origin: 'user', startedAt: at(0), coreSessionId: conversationId })
    move(callStarted(pieces, { id: 'a', tool: 'Bash', input: { command: 'npm test' }, at: at(1), seq: 7 }))
    expect(told.at(-1)).toMatchObject({ type: 'agent_tool', workId: id, work: { canOpen: true } })
    expect(workSpanOf(db, conversationId, id)).toEqual({ coreSessionId: conversationId, first: 7, last: null, count: 1 })
    move(said(pieces, { delta: 'Done.', at: at(2) }))
    expect(told.find(({ type }) => type === 'agent_message')).toMatchObject({ message: { id, content: expect.stringContaining('"canOpen":true') } })
    expect(workSpanOf(db, conversationId, id)).toEqual({ coreSessionId: conversationId, first: 7, last: 7, count: 1 })
    // Not from another conversation, nor for something said.
    expect(workSpanOf(db, createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id, id)).toBeNull()
    keepOpenPiece(port, turn)
    expect(workSpanOf(db, conversationId, pieceIdOf(turn, 1))).toBeNull()
  })

  it('of a turn that does not run in Core say nothing of opening its work', () => {
    turn = { ...turn, coreSessionId: null }
    move(callStarted(pieces, { id: 'a', tool: 'Bash', input: { command: 'npm test' }, at: at(1), seq: null }))
    expect(told.at(-1)!.work).not.toHaveProperty('canOpen')
    expect(workSpanOf(db, turn.conversationId, pieceIdOf(turn, 0))).toBeNull()
  })

  it('an image that cannot be used is left out, and says so in the log', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(imageImporter('c', () => null)('/g/gone.png')).toBeNull()
    expect(imageImporter('c', () => { throw new Error('no room') })('/g/a.png')).toBeNull()
    expect(imageImporter('c', (_id, path) => `att:${path}`)('/g/a.png')).toBe('att:/g/a.png')
    expect(warn.mock.calls.flat().join(' ')).toMatch(/gone\.png is missing[\s\S]*no room/)
    warn.mockRestore()
  })
})
