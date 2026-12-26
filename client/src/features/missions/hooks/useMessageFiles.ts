import { useEffect, useMemo, useRef, useState } from 'react'
import { listAgentAttachments, type AgentAttachment, type AgentMessage, type AgentPendingMessage } from '../lib/agent-api'

/**
 * What the files of each message are. The message says it, so that its pictures have their place from the start. When one
 * comes without saying it (written in another window, or on a phone) it is asked for, and what is known is not forgotten.
 */
export function useMessageFiles(conversationId: string | undefined, rows: readonly AgentMessage[], queued: readonly AgentPendingMessage[]): (ids: readonly string[] | undefined, told: AgentAttachment[] | undefined) => AgentAttachment[] {
  const known = useRef(new Map<string, AgentAttachment>())
  const unknown = useMemo(() => {
    const messages = [...rows.map(({ attachment_ids: ids, attachments }) => ({ ids, attachments })), ...queued.map(({ attachmentIds: ids, attachments }) => ({ ids, attachments }))]
    for (const { attachments } of messages) for (const one of attachments ?? []) known.current.set(one.id, one)
    const ids = messages.flatMap(({ ids: its, attachments }) => (attachments ? [] : its ?? []))
    return [...new Set(ids)].filter((one) => !known.current.has(one)).sort().join('\0')
  }, [rows, queued])
  const [, setAnswers] = useState(0)
  useEffect(() => {
    if (!conversationId || !unknown) return
    let isCancelled = false
    listAgentAttachments(conversationId).then((all) => {
      if (isCancelled) return
      for (const one of all) known.current.set(one.id, one)
      setAnswers((count) => count + 1)
    }).catch(() => {})
    return () => { isCancelled = true }
  }, [conversationId, unknown])
  return (ids, told) => told ?? (ids ?? []).flatMap((one) => known.current.get(one) ?? [])
}
