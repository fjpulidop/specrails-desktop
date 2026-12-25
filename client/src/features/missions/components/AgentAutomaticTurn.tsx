import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react'
import { AgentContextInlineTokens } from './AgentMessage'
import type { AgentContextReference, AgentMessage } from '../lib/agent-api'

/**
 * A `user` row Specrails wrote itself, not the person: its first context ref is
 * `{ kind: 'system-briefing', id: <turn key> }` (server: agent-chat-manager).
 * Returns the turn's key, or null for a message the person typed.
 */
export function automaticTurnKey(message: Pick<AgentMessage, 'role' | 'context_refs'>): string | null {
  if (message.role !== 'user') return null
  const first = (message.context_refs ?? [])[0] as { kind?: unknown; id?: unknown } | undefined
  if (!first || first.kind !== 'system-briefing') return null
  return typeof first.id === 'string' && first.id ? first.id : null
}

/**
 * A turn Specrails sent to the agent on its own: rendered as a muted,
 * collapsible chip instead of a person's speech bubble, so the transcript never
 * reads as if the person typed it. It names what it is: what the supervisor of
 * a rail tells the agent while nobody is there (server/modules/harness), what
 * came up on the card of an Intent while it was not working (what its reading
 * marked, what the person wrote there), or the turn a mission continues with
 * once its provider is reachable again (mission-network-wait.ts).
 */
export function AgentAutomaticTurn({ content, contextRefs }: { content: string; contextRefs?: AgentContextReference[] }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  const key = (contextRefs?.[0] as { id?: unknown } | undefined)?.id
  const kind = typeof key !== 'string' ? 'generic' : key.startsWith('network:') ? 'network' : key.startsWith('rail') ? 'rail' : key.startsWith('intent') ? 'intent' : 'generic'
  return (
    <div data-testid="agent-system-briefing" className="flex flex-col items-end gap-1">
      <button
        type="button"
        data-agent-interactive
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-surface/50 px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:border-accent-primary/40 hover:text-foreground"
      >
        <Sparkles className="h-3 w-3 text-accent-primary" aria-hidden />
        {t(`automaticTurn.${kind}`)}
        {open ? <ChevronDown className="h-3 w-3 opacity-60" aria-hidden /> : <ChevronRight className="h-3 w-3 opacity-60" aria-hidden />}
      </button>
      {open && (
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-sm border border-border/40 bg-surface/40 px-3.5 py-2 text-xs text-muted-foreground" data-testid="agent-system-briefing-body">
          <AgentContextInlineTokens content={content} contextRefs={contextRefs} />
        </div>
      )}
    </div>
  )
}
