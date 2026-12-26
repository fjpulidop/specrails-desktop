import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentChat } from '../context/AgentChatContext'
import { useActiveLive } from '../hooks/useAgentLive'
import { resultPreview } from '../lib/subagent-result'
import { endWords, turnRowOf } from '../lib/turn-work'
import { STATUS_WORDS } from './MissionStatusLine'

/** A long text is read in the conversation itself. */
const MAX_SPOKEN = 600
/** What is said stays for a moment, so that nothing that comes right after it takes its place before it is heard. */
const KEPT = 5
/** What is worth saying of what the agent is doing, beside that it began and that it ended. */
const SPOKEN_STATUS = new Set(['sending', 'stopping', 'retrying'])

/**
 * What a screen reader hears of the open mission: that the agent works, each thing it says once it is whole, and how its
 * turn ended. Not a text while it grows, nor each call, nor the clock; and nothing of what was there when it was opened.
 */
export function MissionAnnouncements({ isElsewhere }: { isElsewhere: boolean }) {
  const { t } = useTranslation('agent')
  const { messages } = useAgentChat()
  const live = useActiveLive()
  const [spoken, setSpoken] = useState<ReadonlyArray<{ id: number; text: string }>>([])
  const isAtWork = !isElsewhere && (live.isStreaming || live.background !== null)
  const status = !isElsewhere && live.status !== null && SPOKEN_STATUS.has(live.status) ? live.status : null
  const heard = useRef<{ rows: ReadonlySet<string> | null; isAtWork: boolean; status: string | null; count: number }>({ rows: null, isAtWork, status, count: 0 })

  useEffect(() => {
    const before = heard.current
    const now: string[] = []
    if (isAtWork && !before.isAtWork) now.push(t('conversation.agentWorking'))
    if (status && status !== before.status) now.push(t(STATUS_WORDS[status]))
    const rows = new Set(messages.map(({ id }) => id))
    let hasEnded = false
    if (before.rows && !isElsewhere) {
      for (const row of messages) {
        if (before.rows.has(row.id)) continue
        const line = turnRowOf(row)
        if (line?.kind === 'turn-end') {
          now.push(endWords(line, t))
          hasEnded = true
        } else if (row.role === 'assistant') now.push(resultPreview(row.content).slice(0, MAX_SPOKEN))
      }
    }
    if (!isAtWork && before.isAtWork) {
      const last = messages.length > 0 ? turnRowOf(messages[messages.length - 1]) : null
      if (!hasEnded && last?.kind !== 'turn-end') now.push(t('conversation.agentReplied'))
    }
    const texts = now.filter(Boolean)
    heard.current = { rows: messages.length ? rows : before.rows, isAtWork, status, count: before.count + texts.length }
    if (texts.length) setSpoken((previous) => [...previous, ...texts.map((text, index) => ({ id: before.count + index, text }))].slice(-KEPT))
  }, [messages, isAtWork, status, isElsewhere, t])

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="false" data-testid="agent-conversation-live">
      {spoken.map(({ id, text }) => <p key={id}>{text}</p>)}
    </div>
  )
}
