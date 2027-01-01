import type { SpecIntent } from './features/specs/lib/spec-intent'
export type BackgroundProcessStatus = 'starting' | 'running' | 'stopping' | 'exited' | 'killed' | 'failed' | 'interrupted'

export interface BackgroundProcess {
  /** Stable execution identity; optional only for older server payloads. */
  processId?: string
  pid: number
  command: string
  cwd: string
  startedAt: number
  endedAt?: number
  stopRequestedAt?: number
  error?: string
  repositoryId?: string
  repositoryName?: string
  /** The Intent whose worktree this process runs in (Specrails stops it with the Intent). */
  flowId?: string
  recoveredAt?: number
  persistenceError?: string
  status: BackgroundProcessStatus
  chatId: string
  projectId: string
  exitCode?: number | null
  signal?: string | null
  /** Addresses a running app announced: `local` for this computer, `network`
   *  for a phone on the same Wi-Fi/VPN. Absent once it stops. */
  appUrls?: { local: string[]; network: string[] }
}

/** What the project settings header reads of `GET /:projectId/config`. */
export interface ProjectConfig {
  project: {
    name: string
    repo: string | null
  }
}

export type AnalyticsPeriod = '7d' | '30d' | '90d' | 'all' | 'custom'

interface DesktopProjectStats {
  projectId: string
  projectName: string
  totalCostUsd: number
  estimatedCostUsd?: number
  pricedRuns?: number
  unpricedRuns?: number
  /** 'app' = the Home & Blueprint row (agent turns pinned to no loaded project). */
  kind?: 'project' | 'app'
  /** Agent-ledger turns (missions, Intent) included in this row's cost. */
  agentTurns?: number
}

/** What was spent, added up. `costUsd` has the estimated part in it. */
export interface Spent { costUsd: number; estimatedCostUsd: number; count: number; unpricedCount: number; tokens: number }
type SpentCategory = 'implementation' | 'missions' | 'specs' | 'code' | 'support'
export interface SpentElsewhere extends Spent {
  /** Costliest first. `name` is empty for one that is not in the account any more; `here`: this one, before it was set up again. */
  computers: Array<Spent & { id: string; name: string; here?: true }>
  byDay: Array<Spent & { date: string; byCategory: Record<SpentCategory, number> }>
  byCategory: Array<Spent & { category: SpentCategory }>
}

export interface DesktopAnalyticsResponse {
  period: {
    label: string
    from: string | null
    to: string | null
  }
  kpi: {
    totalCostUsd: number
    estimatedCostUsd?: number
    includesEstimated?: boolean
    pricedRuns?: number
    unpricedRuns?: number
    costToday: number
    estimatedCostToday?: number
    pricedTodayRuns?: number
    unpricedTodayRuns?: number
  }
  projectBreakdown: DesktopProjectStats[]
  costTimeline: Array<{
    date: string
    costUsd: number
    estimatedCostUsd?: number
    unpricedCount?: number
  }>
  /** The window's spend in the five spend categories (absent on older servers). */
  byCategory?: Array<{
    category: 'implementation' | 'missions' | 'specs' | 'code' | 'support'
    costUsd: number
    estimatedCostUsd: number
    count: number
    tokens: number
    unpricedCount: number
  }>
  /** What the person's other computers spent in the same days; everything else is of this one. Absent when they spent nothing. */
  elsewhere?: SpentElsewhere & { today: Spent; byProject: Array<Spent & { projectId: string }> }
}

// ─── Local Tickets ───────────────────────────────────────────────────────────

export type TicketStatus = 'draft' | 'todo' | 'in_progress' | 'on_review' | 'done' | 'cancelled'
export type TicketPriority = 'critical' | 'high' | 'medium' | 'low'

export interface Attachment {
  id: string
  filename: string
  storedName: string
  mimeType: string
  size: number
  addedAt: string
}

export interface LocalTicket {
  repositoryIds?: string[]
  id: number
  title: string
  description: string
  status: TicketStatus
  priority: TicketPriority | null
  labels: string[]
  assignee: string | null
  prerequisites: number[]
  metadata: {
    vpc_scores?: Record<string, unknown>
    effort_level?: string
    user_story?: string
    area?: string
  }
  attachments?: Attachment[]
  origin_conversation_id?: string | null
  is_epic?: boolean
  parent_epic_id?: number | null
  execution_order?: number | null
  /** AI-generated short summary (≤240 chars). Shown in dashboard postit tier when non-null. */
  short_summary?: string | null
  created_at: string
  updated_at: string
  created_by: string
  source: 'manual' | 'product-backlog' | 'hub' | 'propose-spec' | 'get-backlog-specs' | 'explore-draft' | 'specs-smash' | 'free-prompt' | 'mcp' | 'jira' | 'project-builder' | 'flow' | 'rules'
  /** Desktop-managed: set when a job that had already marked this spec `done` then
   *  failed/was canceled/zombie-killed. The board shows a "review" badge on the
   *  Done card. Cleared on the next clean completion. */
  needs_review?: boolean
  /** Non-goals ("Out of scope", feedback-2026-10 task 3.2): shown under the
   *  description; absent on older tickets. */
  nonGoals?: string[]
  /** Intent (intent-mode): problem, outcome, signals, affects, constraints and
   *  open questions; never the solution. See features/specs/lib/spec-intent.ts. */
  intent?: SpecIntent
}
