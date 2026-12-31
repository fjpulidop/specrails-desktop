/** Missions that another computer of the person has: pure rules of the chat provider and of the lists. */
import { ApiResponseError } from '../../../lib/api-response'
import type { AgentConversation, MissionElsewhere } from './agent-api'

/** Who has the mission, when a write was refused because of that (`409 mission-elsewhere`). The refusal knows only its name. */
export function elsewhereOf(refusal: unknown): MissionElsewhere | null {
  if (!(refusal instanceof ApiResponseError) || refusal.status !== 409) return null
  const { error, details } = (refusal.body ?? {}) as { error?: unknown; details?: unknown }
  if (error !== 'mission-elsewhere') return null
  return { computerId: '', name: Array.isArray(details) && typeof details[0] === 'string' ? details[0] : '' }
}

/** The mission with another place, or here (`null`). */
export function placedAt(conversation: AgentConversation, elsewhere: MissionElsewhere | null): AgentConversation {
  const { elsewhere: _before, ...rest } = conversation
  return elsewhere ? { ...rest, elsewhere } : rest
}

/** The missions among `ids` that are on this computer. What another one does is neither running nor waiting here. */
export function withoutElsewhere(ids: ReadonlySet<string>, missions: ReadonlyArray<Pick<AgentConversation, 'id' | 'elsewhere'>>): ReadonlySet<string> {
  const away = missions.filter(({ id, elsewhere }) => elsewhere && ids.has(id))
  if (!away.length) return ids
  const here = new Set(ids)
  for (const { id } of away) here.delete(id)
  return here
}
