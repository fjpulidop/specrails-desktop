import type { DbInstance } from '../../../db'
import { fromMicros } from '../domain/cost-attribution'
import {
  NO_TOKENS,
  addTokens,
  allTokens,
  contextLevel,
  contextPercentOf,
  hasTokens,
  normalizeTokens,
  parseTokenCounts,
  processedTokens,
  unitemizedTokens,
  type ContextLevel,
  type UsageTokens,
} from '../domain/agent-usage'
import { missionBilled, type CostScope } from './mission-cost'
import { resolvePriceEntry } from './pricing'

/**
 * Consumption by agent of a mission (all its Core sessions) or of one Intent
 * (`scope.flowId`): who processed how many tokens, by kind, and what it cost —
 * the main agent, each Intent's agent, every sub-agent (native or delegated to
 * another provider) and what the provider reported in total but never
 * itemized. Tokens come from Core (contract 5.26) and the cost ledger; nothing
 * is estimated except the cost shares the attribution already marks.
 *
 * Index-backed reads only. The summary (`limit` > 0) keeps the main agents,
 * every running sub-agent and the top `limit` others, folding the rest into one
 * `others` row; `limit: null` lists every sub-agent.
 */

export type AgentUsageRole = 'main' | 'intent' | 'subagent' | 'delegated' | 'unitemized' | 'others'
export type AgentUsageState = 'running' | 'background' | 'idle' | 'done' | 'failed' | 'stopped'

export interface AgentContextView {
  usedTokens: number | null
  windowTokens: number | null
  percent: number | null
  level: ContextLevel
  model: string | null
  compacted?: boolean
}

export interface AgentUsageEntry {
  /** `main`, `intent:<flowId>`, a sub-agent id, `unitemized` or `others`. */
  id: string
  role: AgentUsageRole
  coreSessionId: string | null
  parentId: string | null
  flowId: string | null
  /** A sub-agent's own description (agent-written: untrusted). */
  description: string | null
  agentType: string | null
  planStep: string | null
  provider: string | null
  model: string | null
  state: AgentUsageState
  tokens: UsageTokens
  /** Fresh input + cache writes + output. */
  processedTokens: number | null
  /** `full`: every kind its provider reports; `prompt-only`: output not itemized (Claude sub-agents); `none`: nothing reported. */
  itemized: 'full' | 'prompt-only' | 'none'
  costUsd: number | null
  /** The cost is a carved share or a rate-card figure, not billed to it by the provider. */
  costEstimated: boolean
  /** Its own context window, while it runs (the main agent's always). */
  context: AgentContextView | null
  toolUses: number | null
  durationMs: number | null
  startedAt: string | null
  /** `others`: how many sub-agents it folds. */
  count?: number
}

export type UsageCoverageNote =
  /** Turns recorded before Core 5.26 carry no all-agents total: no not-itemized remainder for them. */
  | 'legacy-turns'
  /** Sub-agents whose provider reported no consumption (an older Core, a Claude sub-agent with no streamed request). */
  | 'unreported-subagents'
  /** No Core turn was recorded: the main agent's tokens come from the provider ledger. */
  | 'ledger-only'

export type ProviderBillingMode = 'plan' | 'api' | 'unknown'
export type ProviderBillingLookup = (provider: string) => { billing: ProviderBillingMode; plan: string | null }

let registeredBilling: ProviderBillingLookup | null = null

/**
 * How each provider's turns are paid on this machine (subscription-usage
 * `providerBilling`: a signed-in plan, an API key, or not observed yet).
 * Registered once at startup; without it every provider is `unknown`.
 */
export function setUsageBillingLookup(lookup: ProviderBillingLookup | null): void {
  registeredBilling = lookup
}

export interface MissionUsage {
  conversationId: string
  flowId: string | null
  measuredAt: string
  totals: {
    tokens: UsageTokens
    processedTokens: number | null
    allTokens: number | null
    /** Provider-billed plus rate-card cost of the scope. */
    costUsd: number
    /** Part of `costUsd` is a rate-card estimate (a provider that reports no USD). */
    costEstimated: boolean
    unpricedTurns: number
  }
  /** The window of the agent working most recently (an Intent's while it runs, else the mission's own): the warning colour and "Start fresh". */
  mainContext: AgentContextView | null
  /** The id of the agent `mainContext` belongs to (in `agents`); null when no window was measured. */
  mainContextAgent: string | null
  agents: AgentUsageEntry[]
  counts: { subagents: number; running: number; listed: number }
  coverage: { tokens: 'complete' | 'partial'; notes: UsageCoverageNote[] }
  /** How each provider that did work in the scope is paid. */
  billing: Array<{ provider: string; billing: ProviderBillingMode; plan: string | null }>
  /**
   * The figure to lead with: `tokens` when every provider runs on a plan (a
   * turn has no marginal cost: the cost is only its list-price value), `cost`
   * when one bills per token (an API key), `tokens` with the cost beside it when
   * the billing is not known yet.
   */
  headline: 'cost' | 'tokens'
}

export interface MissionUsageOptions {
  /** Non-running sub-agents listed before folding into `others`; null lists all. Default 5. */
  limit?: number | null
  /** Intent scope: the Intent's provider-billed total (the Intent service's figure). */
  billedUsd?: number
  /** How a provider is paid; default the lookup registered at startup. */
  billing?: ProviderBillingLookup
  now?: () => string
}

interface TurnGroupRow {
  core_session_id: string; provider: string | null; model: string | null; turns: number; without_all: number
  tokens_in: number | null; tokens_out: number | null; tokens_cache_read: number | null; tokens_cache_create: number | null
  all_in: number | null; all_out: number | null; all_cache_read: number | null; all_cache_create: number | null
  own_micros: number | null; estimated: number; last_completed: string
}

interface SubagentRowRaw {
  subagent_id: string; core_session_id: string | null; parent_id: string | null; description: string; agent_type: string | null; phase: string
  started_at: string; usage_json: string | null; consumed_json: string | null; context_json: string | null; tool_uses: number | null; duration_ms: number | null
  delegated_driver: string | null; delegated_model: string | null; plan_step: string | null
}

interface CursorRow { core_session_id: string; resident_phase: string; context_json: string | null; updated_at: string }

const DEFAULT_LIMIT = 5

/** Whether a provider's `inputTokens` already contains its cache reads (rate card first, then the provider's convention). */
export function inputIncludesCacheReads(provider: string | null, model: string | null): boolean {
  const entry = provider && model ? resolvePriceEntry(provider, model) : undefined
  if (entry?.inputIncludesCacheReads !== undefined) return entry.inputIncludesCacheReads
  return provider !== 'claude'
}

function sessionClause(scope: CostScope, column: string): { sql: string; args: string[] } {
  if (!scope.flowId) return { sql: '', args: [] }
  return { sql: ` AND (${column} = ? OR ${column} LIKE ?)`, args: [`flow:${scope.flowId}`, `flow:${scope.flowId}:%`] }
}

/** `flow:<id>` and its renewals `flow:<id>:<n>` belong to Intent `<id>`; anything else is the mission's own agent. */
export function flowOfSession(coreSessionId: string): string | null {
  if (!coreSessionId.startsWith('flow:')) return null
  const rest = coreSessionId.slice('flow:'.length)
  const end = rest.indexOf(':')
  return end === -1 ? rest : rest.slice(0, end)
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

function contextView(raw: unknown, fallbackWindow: (model: string | null) => number | null): AgentContextView | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
  const model = typeof value.model === 'string' ? value.model : null
  const usedTokens = num(value.usedTokens)
  const windowTokens = num(value.windowTokens) ?? fallbackWindow(model)
  const compacted = value.compacted === true
  if (usedTokens === null && windowTokens === null && !compacted) return null
  const percent = contextPercentOf(usedTokens, windowTokens)
  return { usedTokens, windowTokens, percent, level: contextLevel(percent), model, ...(compacted ? { compacted: true } : {}) }
}

function subagentState(phase: string): AgentUsageState {
  if (phase === 'running') return 'running'
  if (phase === 'idle') return 'done'
  if (phase === 'failed') return 'failed'
  return 'stopped'
}

function mainState(cursors: CursorRow[]): AgentUsageState {
  if (cursors.some((cursor) => cursor.resident_phase === 'turn')) return 'running'
  if (cursors.some((cursor) => cursor.resident_phase === 'background')) return 'background'
  return 'idle'
}

/** A main agent's raw turn sums, by provider and model, in the common meaning. */
function mainTokensOf(rows: TurnGroupRow[]): UsageTokens {
  return addTokens(...rows.map((row) => normalizeTokens({ inputTokens: row.tokens_in, cacheReadTokens: row.tokens_cache_read, cacheWriteTokens: row.tokens_cache_create, outputTokens: row.tokens_out }, inputIncludesCacheReads(row.provider, row.model))))
}

const entryOrder = (entry: AgentUsageEntry): number => ({ main: 0, intent: 1, subagent: 2, delegated: 2, others: 3, unitemized: 4 })[entry.role]

export function missionUsage(db: DbInstance, scope: CostScope, options: MissionUsageOptions = {}): MissionUsage {
  const { conversationId } = scope
  const flowId = scope.flowId ?? null
  const limit = options.limit === undefined ? DEFAULT_LIMIT : options.limit
  const conversation = db.prepare('SELECT provider, model, context_usage FROM agent_conversations WHERE id = ?').get(conversationId) as { provider: string; model: string | null; context_usage: string | null } | undefined

  const turnSessions = sessionClause(scope, 'core_session_id')
  const turnRows = db.prepare(`SELECT core_session_id, provider, model, COUNT(*) AS turns,
      SUM(CASE WHEN all_tokens_in IS NULL AND all_tokens_out IS NULL AND all_tokens_cache_read IS NULL AND all_tokens_cache_create IS NULL THEN 1 ELSE 0 END) AS without_all,
      SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, SUM(tokens_cache_read) AS tokens_cache_read, SUM(tokens_cache_create) AS tokens_cache_create,
      SUM(all_tokens_in) AS all_in, SUM(all_tokens_out) AS all_out, SUM(all_tokens_cache_read) AS all_cache_read, SUM(all_tokens_cache_create) AS all_cache_create,
      SUM(own_micros) AS own_micros, MAX(CASE WHEN cost_estimated = 1 OR subagent_micros > 0 THEN 1 ELSE 0 END) AS estimated, MAX(completed_at) AS last_completed
    FROM agent_turn_costs WHERE conversation_id = ?${turnSessions.sql}
    GROUP BY core_session_id, provider, model`).all(conversationId, ...turnSessions.args) as TurnGroupRow[]

  const subagentSessions = sessionClause(scope, 'core_session_id')
  const subagentRows = db.prepare(`SELECT subagent_id, core_session_id, parent_id, description, agent_type, phase, started_at, usage_json, consumed_json, context_json,
      tool_uses, duration_ms, delegated_driver, delegated_model, plan_step
    FROM agent_subagents WHERE conversation_id = ?${subagentSessions.sql} ORDER BY started_at, rowid`).all(conversationId, ...subagentSessions.args) as SubagentRowRaw[]

  const costSessions = sessionClause(scope, 'core_session_id')
  const costRows = db.prepare(`SELECT core_session_id, subagent_id, SUM(micros) AS micros, MAX(estimated) AS estimated, COUNT(micros) AS priced
    FROM agent_subagent_costs WHERE conversation_id = ?${costSessions.sql} GROUP BY core_session_id, subagent_id`).all(conversationId, ...costSessions.args) as Array<{ core_session_id: string; subagent_id: string; micros: number | null; estimated: number; priced: number }>
  const costOf = new Map(costRows.map((row) => [`${row.core_session_id}\u0000${row.subagent_id}`, row]))

  const cursorSessions = sessionClause(scope, 'core_session_id')
  const cursors = db.prepare(`SELECT core_session_id, resident_phase, context_json, updated_at FROM agent_session_cursors WHERE conversation_id = ?${cursorSessions.sql}`)
    .all(conversationId, ...cursorSessions.args) as CursorRow[]

  // Windows the main agents reported, by model: a sub-agent on the same model whose provider gave no window yet uses it.
  const knownWindows = new Map<string, number>()
  const noteWindow = (raw: unknown) => {
    const value = raw as { model?: unknown; windowTokens?: unknown } | null
    if (value && typeof value.model === 'string' && typeof value.windowTokens === 'number' && value.windowTokens > 0) knownWindows.set(value.model, value.windowTokens)
  }
  const missionSnapshot = parseJson(conversation?.context_usage ?? null)
  noteWindow(missionSnapshot)
  for (const cursor of cursors) noteWindow(parseJson(cursor.context_json))
  for (const row of subagentRows) noteWindow(parseJson(row.context_json))
  const fallbackWindow = (model: string | null) => (model ? knownWindows.get(model) ?? null : null)

  // ── Main agents: the mission's own, and one per Intent ──────────────────────
  const groupKey = (coreSessionId: string): string => {
    if (flowId) return 'main'
    const flow = flowOfSession(coreSessionId)
    return flow ? `intent:${flow}` : 'main'
  }
  const groups = new Map<string, { rows: TurnGroupRow[]; cursors: CursorRow[] }>()
  const group = (key: string) => {
    let entry = groups.get(key)
    if (!entry) { entry = { rows: [], cursors: [] }; groups.set(key, entry) }
    return entry
  }
  for (const row of turnRows) group(groupKey(row.core_session_id)).rows.push(row)
  for (const cursor of cursors) group(groupKey(cursor.core_session_id)).cursors.push(cursor)
  if (!groups.has('main') && !flowId) group('main')

  const notes = new Set<UsageCoverageNote>()
  const agents: AgentUsageEntry[] = []
  // Which provider runs each Core session: the projection keeps the session's driver (a session never
  // changes provider: switching opens a new one); else its turns name it; else the mission's.
  const sessionDriver = new Map<string, string>()
  const snapshotSessions = sessionClause(scope, 'core_session_id')
  for (const row of db.prepare(`SELECT core_session_id, json_extract(state_json, '$.driver') AS driver FROM agent_session_snapshots WHERE conversation_id = ?${snapshotSessions.sql}`)
    .all(conversationId, ...snapshotSessions.args) as Array<{ core_session_id: string; driver: unknown }>) {
    if (typeof row.driver === 'string' && row.driver) sessionDriver.set(row.core_session_id, row.driver)
  }
  for (const row of [...turnRows].sort((a, b) => a.last_completed.localeCompare(b.last_completed))) {
    if (row.provider && !sessionDriver.has(row.core_session_id)) sessionDriver.set(row.core_session_id, row.provider)
  }
  const providerOfSession = (coreSessionId: string): string | null => sessionDriver.get(coreSessionId) ?? conversation?.provider ?? null
  const stamp = (value: string) => Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`) || 0

  // One row per agent and provider: a mission (or an Intent) that moved from Claude to Codex shows what each
  // did, never Claude's work under Codex's name.
  const activityAt = new Map<string, number>()
  for (const [key, { rows, cursors: groupCursors }] of groups) {
    const byProvider = new Map<string, { rows: TurnGroupRow[]; cursors: CursorRow[] }>()
    const part = (provider: string | null) => {
      const name = provider ?? ''
      let entry = byProvider.get(name)
      if (!entry) { entry = { rows: [], cursors: [] }; byProvider.set(name, entry) }
      return entry
    }
    for (const row of rows) part(row.provider ?? providerOfSession(row.core_session_id)).rows.push(row)
    for (const cursor of groupCursors) part(providerOfSession(cursor.core_session_id)).cursors.push(cursor)
    if (byProvider.size === 0) part(conversation?.provider ?? null)
    // When each part last worked: its newest turn. A session's own stamp also moves on upkeep (a restart
    // settles cursors), so it counts only for a part with no recorded turn.
    const parts = [...byProvider.entries()].map(([provider, entry]) => ({
      provider: provider || null,
      ...entry,
      activity: entry.rows.length ? Math.max(...entry.rows.map((row) => Date.parse(row.last_completed) || 0)) : Math.max(0, ...entry.cursors.map((cursor) => stamp(cursor.updated_at))),
    })).sort((a, b) => b.activity - a.activity)
    parts.forEach((partEntry, index) => {
      // The part that worked last keeps the agent's own id; earlier providers' parts are `<id>:<provider>`.
      const id = index === 0 ? key : `${key}:${partEntry.provider ?? 'unknown'}`
      const latest = [...partEntry.rows].sort((a, b) => b.last_completed.localeCompare(a.last_completed))[0]
      let tokens = mainTokensOf(partEntry.rows)
      let provider = partEntry.provider
      let model = latest?.model ?? (key === 'main' && provider === conversation?.provider ? conversation?.model ?? null : null)
      if (key === 'main' && !flowId && rows.length === 0 && index === 0) {
        // A mission with no Core turn recorded (an older transport): the provider ledger's own turns.
        const ledger = db.prepare(`SELECT provider, model, SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, SUM(tokens_cache_read) AS tokens_cache_read, SUM(tokens_cache_create) AS tokens_cache_create
          FROM agent_invocations WHERE conversation_id = ? AND surface = 'agent-chat' GROUP BY provider, model`).all(conversationId) as Array<{ provider: string | null; model: string | null; tokens_in: number | null; tokens_out: number | null; tokens_cache_read: number | null; tokens_cache_create: number | null }>
        tokens = addTokens(...ledger.map((row) => normalizeTokens({ inputTokens: row.tokens_in, cacheReadTokens: row.tokens_cache_read, cacheWriteTokens: row.tokens_cache_create, outputTokens: row.tokens_out }, inputIncludesCacheReads(row.provider ?? provider, row.model ?? model))))
        if (hasTokens(tokens)) notes.add('ledger-only')
        provider = ledger[0]?.provider ?? provider
        model = ledger[0]?.model ?? model
      }
      const latestCursor = [...partEntry.cursors].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0]
      // This part's Core session holds its window (a renewed one starts unmeasured). The mission's own
      // agent falls back to the conversation's snapshot, when it was measured on the same provider: a
      // session measured before per-session snapshots, or a transport without Core sessions, has only that.
      const snapshotProvider = (missionSnapshot as { provider?: unknown } | null)?.provider
      const sessionContext = latestCursor ? contextView(parseJson(latestCursor.context_json), fallbackWindow) : null
      const context = sessionContext ?? (key === 'main' && !flowId && (!snapshotProvider || snapshotProvider === provider) ? contextView(missionSnapshot, fallbackWindow) : null)
      activityAt.set(id, partEntry.activity)
      const ownMicros = partEntry.rows.reduce<number | null>((sum, row) => (row.own_micros === null ? sum : (sum ?? 0) + row.own_micros), null)
      agents.push({
        id,
        role: key === 'main' ? 'main' : 'intent',
        coreSessionId: latestCursor?.core_session_id ?? latest?.core_session_id ?? null,
        parentId: null,
        flowId: key === 'main' ? flowId : key.slice('intent:'.length),
        description: null,
        agentType: null,
        planStep: null,
        provider,
        model: context?.model ?? model,
        state: mainState(partEntry.cursors),
        tokens,
        processedTokens: processedTokens(tokens),
        itemized: hasTokens(tokens) ? 'full' : 'none',
        costUsd: ownMicros === null ? null : fromMicros(ownMicros),
        costEstimated: partEntry.rows.some((row) => row.estimated === 1),
        context,
        toolUses: null,
        durationMs: null,
        startedAt: null,
      })
    })
  }

  // ── Sub-agents ──────────────────────────────────────────────────────────────
  const subagents: AgentUsageEntry[] = []
  const itemizedBySession = new Map<string, UsageTokens>()
  for (const row of subagentRows) {
    const coreSessionId = row.core_session_id ?? conversationId
    const delegated = row.delegated_driver !== null
    // A native sub-agent runs on its session's provider; a delegated one on its own.
    const provider = delegated ? row.delegated_driver : providerOfSession(coreSessionId)
    const consumed = parseTokenCounts(parseJson(row.consumed_json))
    const usage = parseJson(row.usage_json) as { inputTokens?: number | null; cacheReadTokens?: number | null; cacheWriteTokens?: number | null; outputTokens?: number | null; model?: string | null } | null
    const rawContext = parseJson(row.context_json)
    const contextModel = rawContext && typeof (rawContext as { model?: unknown }).model === 'string' ? String((rawContext as { model: string }).model) : null
    const model = row.delegated_model || usage?.model || contextModel || null
    // Core 5.26 itemizes a native sub-agent; a delegated one (and a Codex thread before 5.26) reports its provider's own totals.
    const fromUsage = usage ? normalizeTokens(usage, inputIncludesCacheReads(provider, model)) : null
    const tokens = !delegated && consumed ? consumed : fromUsage && hasTokens(fromUsage) && (delegated || usage?.inputTokens !== undefined && usage.inputTokens !== null) ? fromUsage : NO_TOKENS
    const reported = hasTokens(tokens)
    if (!reported && row.agent_type !== 'shell') notes.add('unreported-subagents')
    if (!delegated && consumed) itemizedBySession.set(coreSessionId, addTokens(itemizedBySession.get(coreSessionId), consumed))
    const cost = costOf.get(`${coreSessionId}\u0000${row.subagent_id}`)
    const running = row.phase === 'running'
    // A background shell (Claude `local_bash`) calls no model: it is listed only while it reports tokens.
    if (row.agent_type === 'shell' && !reported) continue
    subagents.push({
      id: row.subagent_id,
      role: delegated ? 'delegated' : 'subagent',
      coreSessionId,
      parentId: row.parent_id,
      flowId: flowOfSession(coreSessionId),
      description: row.description,
      agentType: row.agent_type,
      planStep: row.plan_step,
      provider,
      model,
      state: subagentState(row.phase),
      tokens,
      processedTokens: processedTokens(tokens),
      itemized: !reported ? 'none' : tokens.outputTokens === null ? 'prompt-only' : 'full',
      costUsd: cost && cost.priced > 0 ? fromMicros(Number(cost.micros ?? 0)) : null,
      costEstimated: !!cost && cost.estimated === 1,
      context: running ? contextView(rawContext, fallbackWindow) : null,
      toolUses: row.tool_uses,
      durationMs: row.duration_ms,
      startedAt: row.started_at,
    })
  }

  // ── What the provider reported for every agent but never itemized ───────────
  let unitemized: UsageTokens = NO_TOKENS
  for (const [coreSessionId, rows] of new Map(turnRows.reduce((map, row) => map.set(row.core_session_id, [...(map.get(row.core_session_id) ?? []), row]), new Map<string, TurnGroupRow[]>()))) {
    const covered = rows.every((row) => row.without_all === 0)
    const reportsAll = rows.some((row) => row.all_in !== null || row.all_out !== null || row.all_cache_read !== null || row.all_cache_create !== null)
    if (!covered) {
      if (reportsAll || rows.some((row) => row.provider === 'claude')) notes.add('legacy-turns')
      continue
    }
    const all = addTokens(...rows.map((row) => ({ inputTokens: row.all_in, cacheReadTokens: row.all_cache_read, cacheWriteTokens: row.all_cache_create, outputTokens: row.all_out })))
    unitemized = addTokens(unitemized, unitemizedTokens(all, mainTokensOf(rows), itemizedBySession.get(coreSessionId) ?? NO_TOKENS))
  }

  // ── Order, fold and totals ──────────────────────────────────────────────────
  const byWork = (a: AgentUsageEntry, b: AgentUsageEntry) => (b.processedTokens ?? -1) - (a.processedTokens ?? -1) || (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.id.localeCompare(b.id)
  const live = subagents.filter((entry) => entry.state === 'running').sort(byWork)
  const finished = subagents.filter((entry) => entry.state !== 'running').sort(byWork)
  const shown = limit === null ? finished : finished.slice(0, Math.max(0, limit))
  const folded = limit === null ? [] : finished.slice(Math.max(0, limit))
  const listed: AgentUsageEntry[] = [...agents, ...live, ...shown]
  if (folded.length > 0) {
    const tokens = addTokens(...folded.map((entry) => entry.tokens))
    const priced = folded.filter((entry) => entry.costUsd !== null)
    listed.push({
      id: 'others', role: 'others', coreSessionId: null, parentId: null, flowId: null, description: null, agentType: null, planStep: null, provider: null, model: null,
      state: 'done', tokens, processedTokens: processedTokens(tokens), itemized: folded.every((entry) => entry.itemized === 'full') ? 'full' : hasTokens(tokens) ? 'prompt-only' : 'none',
      costUsd: priced.length ? priced.reduce((sum, entry) => sum + entry.costUsd!, 0) : null, costEstimated: folded.some((entry) => entry.costEstimated),
      context: null, toolUses: null, durationMs: null, startedAt: null, count: folded.length,
    })
  }
  if (hasTokens(unitemized) && (allTokens(unitemized) ?? 0) > 0) {
    listed.push({
      id: 'unitemized', role: 'unitemized', coreSessionId: null, parentId: null, flowId: null, description: null, agentType: null, planStep: null, provider: null, model: null,
      state: 'done', tokens: unitemized, processedTokens: processedTokens(unitemized), itemized: 'full', costUsd: null, costEstimated: false,
      context: null, toolUses: null, durationMs: null, startedAt: null,
    })
  }
  listed.sort((a, b) => entryOrder(a) - entryOrder(b))

  const totalTokens = addTokens(...agents.map((entry) => entry.tokens), ...subagents.map((entry) => entry.tokens), unitemized)
  const cost = costTotals(db, scope, options.billedUsd)
  // The window that matters now is the agent working most recently: an Intent's while the mission runs
  // one, the mission's own otherwise.
  const main = [...agents].filter((entry) => entry.context).sort((a, b) => (activityAt.get(b.id) ?? 0) - (activityAt.get(a.id) ?? 0))[0]
    ?? agents.find((entry) => entry.role === 'main') ?? null
  const lookup = options.billing ?? registeredBilling
  const working = new Set<string>()
  for (const entry of [...agents, ...subagents]) if (entry.provider && ((entry.processedTokens ?? 0) > 0 || (entry.costUsd ?? 0) > 0)) working.add(entry.provider)
  if (working.size === 0 && conversation?.provider) working.add(conversation.provider)
  const billing = [...working].sort().map((provider) => {
    let answer: { billing: ProviderBillingMode; plan: string | null } = { billing: 'unknown', plan: null }
    try { if (lookup) answer = lookup(provider) } catch { /* advisory */ }
    return { provider, billing: answer.billing, plan: answer.plan }
  })
  const headline: MissionUsage['headline'] = billing.some((entry) => entry.billing === 'api') ? 'cost' : 'tokens'
  return {
    conversationId,
    flowId,
    measuredAt: (options.now ?? (() => new Date().toISOString()))(),
    totals: { tokens: totalTokens, processedTokens: processedTokens(totalTokens), allTokens: allTokens(totalTokens), ...cost },
    mainContext: main?.context ?? null,
    mainContextAgent: main?.context ? main.id : null,
    agents: listed,
    counts: { subagents: subagents.length, running: live.length, listed: live.length + shown.length },
    coverage: { tokens: notes.size === 0 ? 'complete' : 'partial', notes: [...notes].sort() },
    billing,
    headline,
  }
}

/** The scope's cost: provider-billed plus rate-card figures (a provider that reports no USD). */
function costTotals(db: DbInstance, scope: CostScope, billedUsd: number | undefined): { costUsd: number; costEstimated: boolean; unpricedTurns: number } {
  if (!scope.flowId) {
    const billed = missionBilled(db, scope.conversationId)
    const estimated = db.prepare('SELECT COALESCE(SUM(total_cost_usd), 0) AS usd FROM agent_invocations WHERE conversation_id = ? AND total_cost_usd_estimated = 1 AND total_cost_usd IS NOT NULL')
      .get(scope.conversationId) as { usd: number }
    return { costUsd: billed.costUsd + estimated.usd, costEstimated: estimated.usd > 0, unpricedTurns: billed.unpricedTurns }
  }
  const sessions = sessionClause(scope, 'core_session_id')
  const estimated = db.prepare(`SELECT COALESCE(SUM(reported_micros), 0) AS micros, SUM(CASE WHEN reported_micros IS NULL THEN 1 ELSE 0 END) AS unpriced
    FROM agent_turn_costs WHERE conversation_id = ? AND cost_estimated = 1${sessions.sql}`).get(scope.conversationId, ...sessions.args) as { micros: number; unpriced: number | null }
  const unpriced = db.prepare(`SELECT COUNT(*) AS n FROM agent_turn_costs WHERE conversation_id = ? AND reported_micros IS NULL${sessions.sql}`).get(scope.conversationId, ...sessions.args) as { n: number }
  const estimatedUsd = fromMicros(estimated.micros)
  return { costUsd: (billedUsd ?? 0) + estimatedUsd, costEstimated: estimatedUsd > 0, unpricedTurns: unpriced.n }
}
