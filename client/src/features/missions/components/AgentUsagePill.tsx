import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { formatUsd } from '../../../lib/format-usd'
import { cn } from '../../../lib/utils'
import type { AgentContextUsage } from '../lib/agent-api'
import { providerLabel } from '../../providers/lib/provider-capabilities'
import { formatCompactTokens } from '../lib/format-tokens'
import { agentShares, getMissionUsage, hasUsage, planOf, type AgentUsageEntry, type MissionUsage, type UsageContext, type UsageContextLevel, type UsageTokens } from '../lib/mission-usage'
import { SessionRenewAction, type RenewState } from './AgentSessionRenewAction'

/** Product names of the CLIs whose session files are read. */
const SESSION_FILE_PROVIDER: Record<string, string> = { claude: 'Claude Code', codex: 'Codex' }

const LEVEL_TEXT: Record<UsageContextLevel, string> = {
  normal: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
  warning: 'text-accent-warning',
  danger: 'text-destructive',
}
const LEVEL_BAR: Record<UsageContextLevel, string> = {
  normal: 'bg-accent-primary',
  unknown: 'bg-muted-foreground/40',
  warning: 'bg-accent-warning',
  danger: 'bg-destructive',
}

/** One colour per kind of agent, shared by the bar and the list's dots. */
export const ROLE_COLOR: Record<AgentUsageEntry['role'], string> = {
  main: 'bg-accent-primary',
  intent: 'bg-accent-intent',
  subagent: 'bg-accent-info',
  delegated: 'bg-accent-secondary',
  others: 'bg-accent-info/50',
  unitemized: 'bg-muted-foreground/40',
}

/** The main agent's window from the usage view, else from the conversation's own snapshot (before the first read). */
function mainContextOf(usage: MissionUsage | null, snapshot: AgentContextUsage | null | undefined): UsageContext | null {
  if (usage?.mainContext) return usage.mainContext
  if (!snapshot) return null
  const percent = snapshot.percent
  const level: UsageContextLevel = percent === null ? 'unknown' : percent >= 90 ? 'danger' : percent >= 75 ? 'warning' : 'normal'
  return { usedTokens: snapshot.usedTokens, windowTokens: snapshot.windowTokens, percent, level, model: snapshot.model, ...(snapshot.compacted ? { compacted: true } : {}) }
}

/** The pill's figure: the cost when a provider bills per token, else the tokens processed. */
export function usageHeadline(usage: MissionUsage | null): string | null {
  if (!usage) return null
  if (usage.headline === 'cost' && usage.totals.costUsd > 0) return `${usage.totals.costEstimated ? '≈ ' : ''}${formatUsd(usage.totals.costUsd)}`
  const processed = usage.totals.processedTokens
  return processed !== null && processed > 0 ? formatCompactTokens(processed) : null
}

/**
 * The mission's consumption in the composer: a pill with what the agents
 * processed (or cost, when a provider bills per token) and a bar of who did
 * it; its panel lists the main agent, each Intent's agent, every running
 * sub-agent with its own memory, the top others and what the provider never
 * itemized. The memory of the agent at work and "Start fresh with a summary" live at
 * its foot; the pill turns amber / red when that memory passes 75% / 90%.
 * Hidden until the mission has done some work or measured its window.
 */
export function AgentUsagePill({ conversationId, usage, contextUsage, busy = false, modeBlocked = false }: {
  conversationId: string
  /** The latest `agent_usage` push for this mission (null until one arrives). */
  usage: MissionUsage | null | undefined
  /** The conversation's context snapshot (the composer's measure before this view existed). */
  contextUsage?: AgentContextUsage | null
  busy?: boolean
  modeBlocked?: boolean
}) {
  const { t } = useTranslation('agent')
  const [fetched, setFetched] = useState<{ id: string; usage: MissionUsage } | null>(null)
  const [detail, setDetail] = useState<{ id: string; usage: MissionUsage } | null>(null)
  const [renew, setRenew] = useState<{ conversationId: string | null; state: RenewState }>({ conversationId: null, state: { step: 'idle' } })

  // The first read of a mission opened before any push; pushes then keep it current.
  useEffect(() => {
    if (usage) return
    let cancelled = false
    getMissionUsage(conversationId).then((value) => { if (!cancelled) setFetched({ id: conversationId, usage: value }) }).catch(() => { /* the pill stays hidden */ })
    return () => { cancelled = true }
  }, [conversationId, usage])

  const current = usage ?? (fetched?.id === conversationId ? fetched.usage : null)
  const main = mainContextOf(current, contextUsage)
  if (!hasUsage(current) && !main) return null

  const level: UsageContextLevel = main?.level ?? 'unknown'
  const headline = usageHeadline(current)
  const label = headline ?? (main?.percent !== null && main?.percent !== undefined ? `${main.percent}%` : '—')
  const shares = current ? agentShares(current) : []
  const showAll = detail?.id === conversationId && current && detail.usage.measuredAt >= current.measuredAt ? detail.usage : null
  const listed = showAll ?? current

  const openChange = (open: boolean) => {
    // Opening refreshes the panel when it never had a push (a quiet mission).
    if (open && !usage) getMissionUsage(conversationId).then((value) => setFetched({ id: conversationId, usage: value })).catch(() => undefined)
  }

  return (
    <HoverPopover
      label={t('usage.title')}
      description={t('usage.description')}
      testId="agent-usage-popover"
      width={340}
      onOpenChange={openChange}
      trigger={
        <button
          type="button"
          aria-label={main?.percent !== null && main?.percent !== undefined && level !== 'normal'
            ? t('usage.openWarning', { value: label, percent: main.percent })
            : t('usage.open', { value: label })}
          data-testid="agent-usage"
          data-level={level}
          className={cn(
            'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-label tabular-nums hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
            LEVEL_TEXT[level],
          )}
        >
          <span aria-hidden className="flex h-1.5 w-6 overflow-hidden rounded-full bg-muted" data-testid="agent-usage-bar">
            {shares.length > 0
              ? shares.map(({ entry, share }) => <span key={entry.id} className={cn('h-full', ROLE_COLOR[entry.role])} style={{ width: `${share * 100}%` }} />)
              : main?.percent !== null && main?.percent !== undefined && <span className={cn('h-full', LEVEL_BAR[level])} style={{ width: `${Math.min(100, Math.max(0, main.percent))}%` }} />}
          </span>
          <span data-testid="agent-usage-label">{label}</span>
        </button>
      }
    >
      <div className="space-y-3" data-testid="agent-usage-panel">
        {current && hasUsage(current) ? (
          <>
            <UsageTotals usage={current} />
            <AgentUsageList usage={listed!} onShowAll={() => {
              getMissionUsage(conversationId, { detail: true }).then((value) => setDetail({ id: conversationId, usage: value })).catch(() => undefined)
            }} onShowFewer={() => setDetail(null)} expanded={!!showAll} />
          </>
        ) : (
          <p className="text-caption text-muted-foreground" data-testid="agent-usage-empty">{t('usage.empty')}</p>
        )}
        <MainMemory context={main} snapshot={contextUsage ?? null} agent={memoryAgentOf(current)} />
        <SessionRenewAction
          conversationId={conversationId}
          highlighted={level === 'warning' || level === 'danger'}
          busy={busy}
          modeBlocked={modeBlocked}
          state={renew.conversationId === conversationId ? renew.state : { step: 'idle' }}
          onState={(state) => setRenew({ conversationId, state })}
        />
      </div>
    </HoverPopover>
  )
}

function UsageTotals({ usage }: { usage: MissionUsage }) {
  const { t } = useTranslation('agent')
  const { totals } = usage
  const plan = planOf(usage)
  const headline = usageHeadline(usage)
  const cost = totals.costUsd > 0 ? formatUsd(totals.costUsd) : null
  const planCost = cost && totals.costEstimated ? `≈ ${cost}` : cost
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-label font-medium text-foreground">{t('usage.title')}</h3>
        {headline && <span className="text-label font-medium tabular-nums text-foreground" data-testid="agent-usage-headline">{headline}</span>}
      </div>
      {totals.processedTokens !== null && (
        <p className="text-body tabular-nums text-foreground" data-testid="agent-usage-tokens">
          {t('usage.processed', { tokens: formatCompactTokens(totals.processedTokens) })}
          {(totals.tokens.cacheReadTokens ?? 0) > 0 && (
            <span className="text-muted-foreground"> · {t('usage.cached', { tokens: formatCompactTokens(totals.tokens.cacheReadTokens!) })}</span>
          )}
        </p>
      )}
      {cost && (
        <p className="text-caption text-muted-foreground" data-testid="agent-usage-cost">
          {plan
            ? plan.plan ? t('usage.planValueNamed', { usd: planCost, plan: plan.plan }) : t('usage.planValue', { usd: planCost })
            : totals.costEstimated ? t('usage.costEstimated', { usd: cost }) : t('usage.cost', { usd: cost })}
        </p>
      )}
      <p className="text-caption text-muted-foreground" data-testid="agent-usage-kinds">{kindsLine(t, totals.tokens)}</p>
    </div>
  )
}

function kindsLine(t: (key: string, options?: Record<string, unknown>) => string, tokens: UsageTokens): string {
  const value = (n: number | null) => (n === null ? '—' : formatCompactTokens(n))
  return t('usage.kinds', { input: value(tokens.inputTokens), cacheWrite: value(tokens.cacheWriteTokens), output: value(tokens.outputTokens), cacheRead: value(tokens.cacheReadTokens) })
}

/** The agents of a usage view: dot, name, tokens processed, model and cost, and a running one's own memory. */
export function AgentUsageList({ usage, expanded = false, onShowAll, onShowFewer }: {
  usage: MissionUsage
  expanded?: boolean
  onShowAll?: () => void
  onShowFewer?: () => void
}) {
  const { t } = useTranslation('agent')
  const promptOnly = usage.agents.some((entry) => entry.itemized === 'prompt-only')
  const more = usage.counts.subagents - usage.counts.listed
  return (
    <section aria-label={t('usage.agentsTitle')} className="space-y-1.5">
      <p className="text-caption font-medium uppercase tracking-wide text-muted-foreground">{t('usage.agentsTitle')}</p>
      <p className="text-caption leading-4 text-muted-foreground" data-testid="agent-usage-agents-hint">{t('usage.agentsHint')}</p>
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        {agentShares(usage).map(({ entry, share }) => <span key={entry.id} className={cn('h-full', ROLE_COLOR[entry.role])} style={{ width: `${share * 100}%` }} />)}
      </div>
      <ul className="max-h-64 space-y-1 overflow-y-auto pr-1" data-testid="agent-usage-agents">
        {usage.agents.map((entry) => <AgentUsageRow key={entry.id} entry={entry} all={usage.agents} footAgent={footAgentId(usage)} />)}
      </ul>
      {!expanded && more > 0 && onShowAll && (
        <button type="button" className="text-caption text-accent-primary hover:underline" onClick={onShowAll} data-testid="agent-usage-show-all">
          {t('usage.showAll', { count: usage.counts.subagents })}
        </button>
      )}
      {expanded && onShowFewer && (
        <button type="button" className="text-caption text-accent-primary hover:underline" onClick={onShowFewer}>{t('usage.showFewer')}</button>
      )}
      {promptOnly && <p className="text-caption leading-4 text-muted-foreground" data-testid="agent-usage-prompt-only">{t('usage.promptOnly')}</p>}
      {usage.coverage.notes.map((note) => (
        <p key={note} className="text-caption italic leading-4 text-muted-foreground" data-testid={`agent-usage-note-${note}`}>{t(`usage.coverage.${note}`)}</p>
      ))}
    </section>
  )
}

/** The agent whose window the panel's foot shows: the one the server names, else the mission's own (an older server). */
function footAgentId(usage: MissionUsage): string | null {
  if (typeof usage.mainContextAgent === 'string') return usage.mainContextAgent
  return usage.agents.find((entry) => entry.role === 'main')?.id ?? null
}

/** That agent's entry, to name it over the memory; null when the server did not say whose window it is. */
function memoryAgentOf(usage: MissionUsage | null): { entry: AgentUsageEntry; all: readonly AgentUsageEntry[] } | null {
  if (!usage || typeof usage.mainContextAgent !== 'string') return null
  const entry = usage.agents.find((item) => item.id === usage.mainContextAgent)
  return entry ? { entry, all: usage.agents } : null
}

/** The same agent worked on several providers (a mission moved from Claude to Codex): each row names its provider. */
function sharesAgent(entry: AgentUsageEntry, all: readonly AgentUsageEntry[]): boolean {
  return (entry.role === 'main' || entry.role === 'intent')
    && all.some((other) => other !== entry && other.role === entry.role && other.flowId === entry.flowId)
}

function agentName(t: (key: string, options?: Record<string, unknown>) => string, entry: AgentUsageEntry, all: readonly AgentUsageEntry[] = []): string {
  const name = baseAgentName(t, entry)
  return sharesAgent(entry, all) ? `${name} · ${providerLabel(entry.provider)}` : name
}

function baseAgentName(t: (key: string, options?: Record<string, unknown>) => string, entry: AgentUsageEntry): string {
  switch (entry.role) {
    case 'main': return t('usage.agent.main')
    case 'intent': return t('usage.agent.intent')
    case 'others': return t('usage.agent.others', { count: entry.count ?? 0 })
    case 'unitemized': return t('usage.agent.unitemized')
    default: return entry.description?.trim() || t('usage.agent.subagent')
  }
}

function AgentUsageRow({ entry, all, footAgent }: { entry: AgentUsageEntry; all: readonly AgentUsageEntry[]; footAgent: string | null }) {
  const { t } = useTranslation('agent')
  const live = entry.state === 'running' || entry.state === 'background'
  const details = [
    // The model names the provider; without one, the provider itself (a sub-agent whose model was not reported).
    entry.model ?? (entry.provider && entry.role !== 'unitemized' && entry.role !== 'others' ? providerLabel(entry.provider) : null),
    entry.role === 'delegated' && entry.provider ? t('usage.delegatedTo', { provider: entry.provider }) : null,
    entry.costUsd !== null ? `${entry.costEstimated ? '≈ ' : ''}${formatUsd(entry.costUsd)}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <li className="space-y-0.5" data-testid="agent-usage-row" data-role={entry.role} data-agent={entry.id}>
      <div className="flex min-w-0 items-center gap-2 text-label">
        <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', ROLE_COLOR[entry.role], live && 'motion-safe:animate-pulse')} />
        <span className="min-w-0 truncate text-foreground" title={entry.role === 'unitemized' ? t('usage.unitemizedHint') : entry.planStep ? `${agentName(t, entry, all)} — ${entry.planStep}` : agentName(t, entry, all)}>
          {agentName(t, entry, all)}
          {entry.role === 'unitemized' && <span className="sr-only">. {t('usage.unitemizedHint')}</span>}
          {entry.role !== 'unitemized' && entry.planStep && <span className="sr-only"> — {entry.planStep}</span>}
        </span>
        {live && <span className="shrink-0 text-caption text-accent-success">{t('usage.running')}</span>}
        <span className="ml-auto shrink-0 tabular-nums text-foreground" title={kindsLine(t, entry.tokens)}>
          {entry.processedTokens !== null ? formatCompactTokens(entry.processedTokens) : '—'}
          <span className="sr-only"> ({kindsLine(t, entry.tokens)})</span>
        </span>
      </div>
      {(details || entry.context) && (
        <div className="flex min-w-0 items-center gap-2 pl-4 text-caption text-muted-foreground">
          {details && <span className="min-w-0 truncate">{details}</span>}
          {/* The agent whose window the foot of the panel shows does not repeat it here. */}
          {entry.context && entry.id !== footAgent && entry.context.percent !== null && (
            <span className="ml-auto flex shrink-0 items-center gap-1" title={t('usage.agentMemory', { percent: entry.context.percent })} data-testid="agent-usage-row-memory">
              <span className="sr-only">{t('usage.agentMemory', { percent: entry.context.percent })}</span>
              <span className="h-1 w-10 overflow-hidden rounded-full bg-muted">
                <span className={cn('block h-full', LEVEL_BAR[entry.context.level])} style={{ width: `${Math.min(100, Math.max(0, entry.context.percent))}%` }} />
              </span>
              <span className={cn('tabular-nums', LEVEL_TEXT[entry.context.level])}>{entry.context.percent}%</span>
            </span>
          )}
        </div>
      )}
    </li>
  )
}

/** How full the window of the agent at work is (an Intent's while one runs, else the mission's own): what decides the provider's compaction and "Start fresh". */
function MainMemory({ context, snapshot, agent }: { context: UsageContext | null; snapshot: AgentContextUsage | null; agent: { entry: AgentUsageEntry; all: readonly AgentUsageEntry[] } | null }) {
  const { t } = useTranslation('agent')
  if (!context) return null
  const level = context.level
  const known = context.usedTokens !== null && context.windowTokens !== null && context.percent !== null
  return (
    <section className="space-y-1.5 border-t border-border pt-2" data-testid="agent-usage-memory" aria-label={t('usage.memoryTitle')}>
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-label font-medium text-foreground" data-testid="agent-usage-memory-title">{agent ? t('usage.memoryTitleOf', { agent: agentName(t, agent.entry, agent.all) }) : t('usage.memoryTitle')}</h4>
        {known && <span className={cn('text-label font-medium tabular-nums', LEVEL_TEXT[level])}>{context.percent}%</span>}
      </div>
      {known ? (
        <>
          <div className="text-body tabular-nums text-foreground" data-testid="agent-usage-memory-tokens">
            {t('contextUsage.tokens', { used: formatCompactTokens(context.usedTokens!), window: formatCompactTokens(context.windowTokens!) })}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, context.percent!))} aria-label={t('usage.memoryTitle')}>
            <div className={cn('h-full rounded-full', LEVEL_BAR[level])} style={{ width: `${Math.min(100, Math.max(0, context.percent!))}%` }} />
          </div>
        </>
      ) : (
        <>
          {context.usedTokens !== null && <div className="text-body tabular-nums text-foreground" data-testid="agent-usage-memory-tokens">{t('contextUsage.tokensUsedOnly', { used: formatCompactTokens(context.usedTokens) })}</div>}
          <p className="text-caption text-muted-foreground" data-testid="agent-usage-memory-unknown">{context.usedTokens === null ? t('contextUsage.usageUnknown') : t('contextUsage.windowUnknown')}</p>
        </>
      )}
      {context.model && (
        <div className="flex justify-between gap-2 text-caption text-muted-foreground">
          <span>{t('contextUsage.model')}</span>
          <span className="truncate font-mono text-foreground">{context.model}</span>
        </div>
      )}
      {snapshot && (
        <p className="text-caption text-muted-foreground">
          {snapshot.source === 'session-file' ? t('contextUsage.sourceSessionFile', { provider: SESSION_FILE_PROVIDER[snapshot.provider] ?? snapshot.provider }) : t('contextUsage.sourceResponse')}
        </p>
      )}
      <p className="text-caption leading-4 text-muted-foreground" data-testid="agent-usage-memory-hint">{t('usage.memoryHint')}</p>
      {context.compacted && <p className="text-caption text-muted-foreground">{t('contextUsage.compacted')}</p>}
      {(level === 'warning' || level === 'danger') && <p className={cn('text-caption', LEVEL_TEXT[level])} data-testid="agent-usage-memory-note">{t('contextUsage.highNote')}</p>}
    </section>
  )
}
