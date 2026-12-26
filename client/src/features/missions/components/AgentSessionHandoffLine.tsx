// ─── "Continued in a fresh session" ──────────────────────────────────────────
// A server-authored `session-handoff` row marks where Specrails renewed the
// agent session at a plan-step boundary to keep its context lean (automatic
// session renewal), or the handoff a paused Intent resumes from (reasons
// `pause` / `resume`). Zero-config and quiet: ONE subtle event line in its
// chronological slot, never an unread mark; it expands to the handoff the new
// session started from, for the curious.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { RefreshCcw } from 'lucide-react'
import { AgentRunEventLine } from './AgentRunEventLine'
import { MISSION_MARKDOWN_CLASS, MISSION_MARKDOWN_PARTS } from './AgentMessage'

interface SessionHandoffRow {
  kind: 'session-handoff'
  handoff: string
  reason: string
  contextPercent: number | null
  at: string
}

/** Parse a system row; null when it is not a session handoff marker. */
export function parseSessionHandoffRow(content: string): SessionHandoffRow | null {
  if (!content.startsWith('{')) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(content) as Record<string, unknown> } catch { return null }
  if (!o || o.kind !== 'session-handoff' || typeof o.handoff !== 'string' || !o.handoff.trim()) return null
  return {
    kind: 'session-handoff',
    handoff: o.handoff,
    reason: typeof o.reason === 'string' ? o.reason : 'step-boundary',
    contextPercent: typeof o.contextPercent === 'number' && Number.isFinite(o.contextPercent) ? Math.round(o.contextPercent) : null,
    at: typeof o.at === 'string' ? o.at : '',
  }
}

/** Reasons of a paused Intent's handoff (its next session starts from it), not a renewal. */
const RESUME_REASONS = new Set(['pause', 'resume'])

export function AgentSessionHandoffLine({ row }: { row: SessionHandoffRow }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  const resume = RESUME_REASONS.has(row.reason)
  return (
    <div data-testid="agent-session-handoff" className="my-0.5">
      <AgentRunEventLine
        icon={RefreshCcw}
        tone="neutral"
        testId="agent-session-handoff-line"
        attributes={{ 'data-reason': row.reason }}
        onActivate={() => setOpen((value) => !value)}
        expanded={open}
        actionLabel={open ? t('sessionHandoff.hide') : t('sessionHandoff.show')}
      >
        {resume ? t('sessionHandoff.resumeMarker') : t('sessionHandoff.marker')}
      </AgentRunEventLine>
      {open && (
        <div data-testid="agent-session-handoff-detail" className="space-y-1 px-8 pb-1">
          <p className="text-caption text-muted-foreground">
            {resume ? t('sessionHandoff.resumeWhy') : row.contextPercent !== null ? t('sessionHandoff.whyPercent', { percent: row.contextPercent }) : t('sessionHandoff.why')}
          </p>
          <div className={MISSION_MARKDOWN_CLASS}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={MISSION_MARKDOWN_PARTS}>{row.handoff}</ReactMarkdown>
          </div>
        </div>
      )}
    </div>
  )
}
