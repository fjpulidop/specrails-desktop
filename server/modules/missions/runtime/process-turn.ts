/**
 * A turn that does not run in Core, as its provider's process tells it: the same pieces, by the same rule, as the ones
 * that are read from a journal (`agent-sessions/domain/turn-pieces.ts`). There is no journal here to read them again
 * from: a piece that is open when the server ends is lost.
 */
import type { AdapterEvent } from '../../../providers/types'
import { boundary, callEnded, callOutcome, callStarted, ended, newTurn, pictured, said, type PieceChange, type TurnPieces } from '../../agent-sessions'
import { getAgentConversation } from '../../agents/runtime/agent-store'
import { liveTurnStarted } from './mission-live'
import { transcribe, type CallText, type TranscribedTurn, type TranscriptPort } from './turn-transcript'

export interface ProcessTurn {
  hear(event: AdapterEvent): void
  /** The agent has a message that the person sent meanwhile: what it says from here on is another thing. */
  messageTaken(): void
  /** `error`: what its provider gave as the reason, when it did not end well. */
  end(isCompleted: boolean, error?: string | null): void
}

export function followProcessTurn(port: TranscriptPort, conversationId: string, turnId: string): ProcessTurn {
  const turn: TranscribedTurn = { conversationId, turnId, origin: 'user', coreSessionId: null }
  const now = (): string => new Date().toISOString()
  let pieces = newTurn(turnId, now())
  let calls = 0
  /** The call that its provider gave no id to, so it will not say when it ends: it is over when something else comes. */
  let untold: string | null = null
  const tools = new Map<string, string>()

  const move = ([next, changes]: [TurnPieces, PieceChange[]], text?: CallText): void => {
    pieces = next
    if (!changes.length) return
    const outbox: Array<Record<string, unknown>> = []
    try {
      port.db.transaction(() => {
        // Deleted meanwhile: its process can still be emptying what it had written.
        if (!getAgentConversation(port.db, conversationId)) return
        for (const change of changes) transcribe({ ...port, send: (message) => { outbox.push(message) } }, turn, change, text)
      })()
    } catch (error) {
      console.error(`[agent-chat] could not store what the agent said (${conversationId}):`, error)
    }
    for (const message of outbox) port.send(message)
  }
  const callOver = (): void => {
    if (untold !== null) move(callEnded(pieces, { id: untold, state: 'done', at: now() }))
    untold = null
  }

  liveTurnStarted(conversationId, 'person', { turnId, origin: 'user', startedAt: pieces.at })
  return {
    hear(event) {
      if (event.kind === 'text-delta') {
        if (event.text.trim()) callOver()
        move(said(pieces, { delta: event.text, at: now() }))
      } else if (event.kind === 'tool-use') {
        callOver()
        const id = event.toolUseId ?? `${turnId}:${++calls}`
        if (event.toolUseId) tools.set(id, event.name)
        else untold = id
        // Providers that give the input only as text cut it short: what is left of it cannot always be read.
        const input = event.input ?? event.inputPreview
        move(callStarted(pieces, { id, tool: event.name, input, at: now() }), { input })
      } else if (event.kind === 'tool-result' && event.toolUseId) {
        const outcome = callOutcome({ name: tools.get(event.toolUseId) ?? '', isError: event.isError, output: event.outputPreview })
        move(callEnded(pieces, { id: event.toolUseId, state: outcome, at: now() }), { output: event.outputPreview })
      } else if (event.kind === 'image') {
        move(pictured(pieces, { image: { imageId: event.imageId, path: event.path, mimeType: event.mimeType, prompt: null }, at: now() }))
      }
    },
    messageTaken: () => { move(boundary(pieces, now())) },
    end: (isCompleted, error) => { move(ended(pieces, { text: '', error, isCompleted, at: now() })) },
  }
}
