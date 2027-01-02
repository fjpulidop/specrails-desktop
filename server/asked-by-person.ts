/** Whether the person asked for what the agent of a mission is at. The rest is what it was told by Specrails, or by the agent of another mission. */
import type { DbInstance } from './db'
import { ASKED_TO_RESOLVE } from './modules/harness/runtime/spec-merge'
import { isAppAuthored } from './modules/missions/runtime/person-messages'

interface Row { content: string; refs: string | null; key: string | null; options: string | null }

/** They wrote it, here, on another of their computers or on their phone; or pressed the button that has a pull request put right, which Specrails words for them. */
export function askedByPerson(db: DbInstance): (conversationId: string) => boolean {
  const last = db.prepare(`SELECT m.content, m.context_refs AS refs, i.queue_id AS key, i.options_json AS options FROM agent_messages m LEFT JOIN agent_inputs i ON i.message_id = m.id
    WHERE m.conversation_id = ? AND m.role = 'user' ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`)
  return conversationId => {
    const said = last.get(conversationId) as Row | undefined
    if (!said) return false
    return !!said.key?.startsWith(ASKED_TO_RESOLVE) || !(isAppAuthored(said.content, JSON.parse(said.refs ?? 'null')) || JSON.parse(said.options ?? '{}').byAgent === true)
  }
}
