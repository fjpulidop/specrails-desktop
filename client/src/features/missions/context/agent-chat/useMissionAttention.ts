/**
 * Mission attention marks: which missions have something waiting for the
 * person, per conversation. An extension that derives it app-wide (the Spec of
 * each mission) covers every listed mission, open or not; a run without such a
 * source reports from the strip while its mission is open. What waits in a mission
 * that another computer has waits there, not here, unless that computer is not in the account any more.
 */
import { useCallback, useMemo, useState } from 'react'
import type { AgentConversation } from '../../lib/agent-api'
import { mergeAttention, type MissionAttentionKind } from '../../components/mission-run-strip'
import { useHasLeft } from '../../../cloud-profiles/hooks/useLastSeen'
import { useMissionRunAttention } from '../MissionExtensionsContext'

export function useMissionAttention(conversations: AgentConversation[]) {
  const [runAttention, setRunAttention] = useState<ReadonlyMap<string, ReadonlyMap<string, MissionAttentionKind>>>(new Map())
  const reportRunAttention = useCallback((conversationId: string, runKey: string, needsPerson: boolean | MissionAttentionKind): void => {
    const kind: MissionAttentionKind | null = needsPerson === true ? 'decision' : needsPerson === false ? null : needsPerson
    setRunAttention((current) => {
      const before = current.get(conversationId)
      if ((before?.get(runKey) ?? null) === kind) return current
      const keys = new Map(before ?? [])
      if (kind) keys.set(runKey, kind)
      else keys.delete(runKey)
      return new Map(current).set(conversationId, keys)
    })
  }, [])
  const extensionAttention = useMissionRunAttention(conversations), hasLeft = useHasLeft()
  const attentionKinds = useMemo<ReadonlyMap<string, MissionAttentionKind>>(() => {
    const kinds = new Map<string, MissionAttentionKind[]>()
    const add = (conversationId: string, values: Iterable<MissionAttentionKind>): void => {
      const list = kinds.get(conversationId) ?? []
      list.push(...values)
      if (list.length) kinds.set(conversationId, list)
    }
    for (const [conversationId, keys] of runAttention) add(conversationId, keys.values())
    // An extension's app-wide source says only "needs you": read as a decision.
    for (const [conversationId, keys] of extensionAttention) if (keys.size > 0) add(conversationId, ['decision'])
    const merged = new Map<string, MissionAttentionKind>()
    for (const [conversationId, list] of kinds) {
      const kind = mergeAttention(list)
      if (kind) merged.set(conversationId, kind)
    }
    for (const { id, elsewhere } of conversations) if (elsewhere && !hasLeft(elsewhere.computerId)) merged.delete(id)
    return merged
  }, [runAttention, extensionAttention, conversations, hasLeft])
  const attentionConversationIds = useMemo<ReadonlySet<string>>(() => new Set(attentionKinds.keys()), [attentionKinds])

  return { reportRunAttention, attentionKinds, attentionConversationIds }
}
