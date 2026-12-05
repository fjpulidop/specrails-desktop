import { useTranslation } from 'react-i18next'
import { motion, AnimatePresence } from 'motion/react'
import { ScrollText } from 'lucide-react'
import { LiveDot } from '../../../components/ui/live-dot'

/** The i18n key under `activity.tool.*` for each built-in tool verb. */
const TOOL_KEYS: Record<string, string> = {
  Bash: 'terminal',
  Read: 'reading',
  Grep: 'searching',
  Glob: 'searching',
  Write: 'editing',
  Edit: 'editing',
  NotebookEdit: 'editing',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'agent',
  Agent: 'agent',
  spawnAgent: 'agent',
}

/** Specrails MCP suffixes that have a plain verb (same vocabulary as the built-ins). */
const MCP_KEYS: Record<string, string> = {
  // v2 catalog (what agents call today).
  specs: 'specs',
  rails: 'rails',
  runs: 'rails',
  deliveries: 'rails',
  overview: 'reading',
  integrations: 'reading',
  // v1 names, still in the transcripts of older missions.
  jobs: 'rails',
  loops: 'rails',
  code: 'reading',
  search: 'searching',
  context: 'reading',
  git: 'git',
}

/** True when the tool is a sub-agent spawn (its label can carry a description). */
export function isAgentTool(tool: string): boolean {
  return TOOL_KEYS[tool] === 'agent'
}

/**
 * Abbreviated, synthetic label for the current tool activity. MCP calls collapse
 * to `MCP · <domain>`; built-ins map to a short localized verb; anything else
 * shows raw.
 */
export type ToolLabelTranslate = (key: string, options?: Record<string, unknown>) => string

export function toolChipLabel(tool: string, t: ToolLabelTranslate): string {
  if (tool.startsWith('mcp__')) {
    const last = tool.split('__').pop()?.replace(/^specrails_/, '') ?? ''
    const verb = last ? MCP_KEYS[last] : undefined
    if (verb) return t(`activity.tool.${verb}`)
    return last ? t('activity.tool.mcp', { name: last }) : t('activity.tool.mcpTool')
  }
  const key = TOOL_KEYS[tool]
  // Unknown built-ins (TodoWrite, LSP, Skill…) read as plain work, never as a raw identifier.
  return key ? t(`activity.tool.${key}`) : t('activity.tool.working')
}

/**
 * A single, compact activity chip that mutates as tool calls stream in (industry
 * pattern) — replaces the stacked per-tool log. Shows "Thinking…" until the first
 * tool fires, then crossfades to the latest activity label.
 */
/** Tool names that carry no useful signal → show "Thinking…" instead. */
const NOISE = new Set(['<unnamed>', '<missing>', ''])

/**
 * `agentDescription` names the sub-agent a spawn tool launched (from Core
 * session state), turning a bare "Agent" into "Agent · <description>".
 */
export function AgentActivityChip({ tool, onClick, agentDescription }: { tool: string | null; onClick?: () => void; agentDescription?: string | null }) {
  const { t } = useTranslation('agent')
  const named = !!tool && !NOISE.has(tool)
  const label = named && isAgentTool(tool) && agentDescription
    ? t('activity.tool.agentNamed', { description: agentDescription })
    : named ? toolChipLabel(tool, t) : t('thinking')

  const body = (
    <>
      <LiveDot tone="info" size="xs" aria-hidden />
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={label}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="min-w-0 truncate"
        >
          {label}
        </motion.span>
      </AnimatePresence>
    </>
  )

  const baseCls =
    'inline-flex max-w-full items-center gap-2 rounded-full border border-border/50 bg-surface/60 px-3 py-1 text-label text-foreground'

  // Clickable variant (agent chat): opens the execution-log modal. The plain
  // div variant stays for callers with no activity stream (BuilderConversation).
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        // The visible, changing label stays in the accessible name; the action follows it.
        aria-label={`${label} — ${t('activity.openLog')}`}
        title={t('activity.openLog')}
        data-testid="agent-activity-chip"
        className={`${baseCls} group cursor-pointer transition-colors hover:border-accent-info/50 hover:bg-surface/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-info/50`}
      >
        {body}
        <ScrollText className="h-3 w-3 text-muted-foreground transition-colors group-hover:text-accent-info" aria-hidden />
      </button>
    )
  }
  return <div className={baseCls}>{body}</div>
}
