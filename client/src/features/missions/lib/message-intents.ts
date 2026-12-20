// ─── Local overlay of card decisions ──────────────────────────────────────────
// The server persists the decision taken on a card of a message, but the
// message array in AgentChatContext is only re-fetched on conversation (re)load.
// A decision taken RIGHT NOW must freeze the card at once, so this tiny store
// keeps a session-local overlay keyed by message id that a card merges over the
// persisted decisions. Cold loads read the row.

import { useSyncExternalStore } from 'react'
import type { AgentMessageIntent, AgentMessageIntentKind } from './agent-api'

type Listener = () => void
let intents: ReadonlyMap<string, readonly AgentMessageIntent[]> = new Map()
const listeners = new Set<Listener>()

export function recordLocalIntent(messageId: string, intent: AgentMessageIntent): void {
  const next = new Map(intents)
  const current = next.get(messageId) ?? []
  next.set(messageId, [...current.filter((i) => i.kind !== intent.kind || i.proposalIndex !== intent.proposalIndex), intent])
  intents = next
  for (const l of listeners) l()
}

function subscribe(l: Listener): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useLocalIntents(): ReadonlyMap<string, readonly AgentMessageIntent[]> {
  return useSyncExternalStore(subscribe, () => intents, () => intents)
}

/** The decision that applies to ONE card of a message: the local overlay
 *  wins over the persisted row; each (kind, card index) is decided independently. */
export function intentFor(
  local: ReadonlyMap<string, readonly AgentMessageIntent[]>,
  messageId: string,
  persisted: readonly AgentMessageIntent[] | null | undefined,
  proposalIndex: number,
  kind: AgentMessageIntentKind,
): AgentMessageIntent | null {
  const matches = (i: AgentMessageIntent) => i.kind === kind && i.proposalIndex === proposalIndex
  return local.get(messageId)?.find(matches)
    ?? persisted?.find(matches)
    ?? null
}
