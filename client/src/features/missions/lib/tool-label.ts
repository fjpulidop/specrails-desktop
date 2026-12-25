/** What a call that runs is doing, in a word or two, whichever provider names it and however it does. Pure. */
import type { ToolCallView } from './tool-activity'
import type { WorkKind } from './turn-work'

const BY_KIND: Partial<Record<WorkKind, string>> = { read: 'reading', search: 'searching', edit: 'editing', run: 'terminal', web: 'web', agent: 'agent' }

/** The tools of Specrails that have a plain word. */
const OWN: Record<string, string> = {
  specs: 'specs',
  rails: 'rails',
  runs: 'rails',
  deliveries: 'rails',
  overview: 'reading',
  integrations: 'reading',
}

export function toolLabel({ tool, do: kind }: Pick<ToolCallView, 'tool' | 'do'>, t: (key: string, options?: Record<string, unknown>) => string): string {
  const word = kind && BY_KIND[kind]
  if (word) return t(`activity.tool.${word}`)
  // An MCP tool: `mcp__<server>__<tool>` (Claude) or `<server>.<tool>` (Codex).
  if (/^mcp__|\./.test(tool)) {
    const name = tool.split(/__|\./).pop()!
    const own = /^specrails_(.+)$/.exec(name)?.[1]
    if (own) return OWN[own] ? t(`activity.tool.${OWN[own]}`) : 'Specrails'
    return name ? t('activity.tool.mcp', { name }) : t('activity.tool.mcpTool')
  }
  // A tool of the provider that nobody knows here is work, never its raw name.
  return t('activity.tool.working')
}
