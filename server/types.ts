// ─── ProjectRow (app-level) — re-exported from desktop-db for WS message use ──

import type { ProjectRow } from './desktop-db'
import type { TurnWork, WorkKind } from './modules/agent-sessions'
import type { AgentMessage } from './modules/agents/runtime/agent-store'
import type { AttentionPrefs } from './modules/inbox/attention-prefs'
import type { DisclosureBroadcast } from './modules/disclosure'
import type { CloudMessage } from './modules/cloud-profiles/domain/contract'
import type { MissionUsage } from './modules/accounting/runtime/mission-usage'
import type { Attachment } from './modules/specs/runtime/ticket-store'
export type { ProjectRow }

export type AnalyticsPeriod = '7d' | '30d' | '90d' | 'all' | 'custom'

export interface AnalyticsOpts {
  period: AnalyticsPeriod
  from?: string
  to?: string
}

// ─── App-level message types ──────────────────────────────────────────────────

interface DesktopProjectsMessage {
  type: 'desktop.projects'
  projects: ProjectRow[]
  timestamp: string
}

interface DesktopProjectAddedMessage {
  type: 'desktop.project_added'
  project: ProjectRow
  /** One of several that arrive by themselves: nobody is told of it nor taken to it. */
  quiet?: true
  timestamp: string
}

interface DesktopProjectRemovedMessage {
  type: 'desktop.project_removed'
  projectId: string
  timestamp: string
}

/** App-wide attention preferences changed (Settings ▸ Notifications); every window re-reads them. */
interface DesktopAttentionPrefsMessage {
  type: 'desktop.attention_prefs'
  prefs: AttentionPrefs
  timestamp: string
}

interface DesktopProjectRecoveredMessage {
  type: 'desktop.project_recovered'
  projectId: string
  timestamp: string
}

// ─── Ticket message types ────────────────────────────────────────────────────

export interface LocalTicket {
  repositoryIds?: string[]
  id: number
  title: string
  description: string
  status: 'draft' | 'todo' | 'in_progress' | 'on_review' | 'done' | 'cancelled'
  priority: 'critical' | 'high' | 'medium' | 'low'
  labels: string[]
  assignee: string | null
  prerequisites: number[]
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
  created_by: string
  source: string
  /** App-managed: a job that had already marked this spec `done` then failed —
   *  the spec stays in Done but the board flags it for review. See ticket-store. */
  needs_review?: boolean
}

export interface TicketCreatedMessage {
  type: 'ticket_created'
  projectId: string
  ticket: LocalTicket
  timestamp: string
}

export interface TicketUpdatedMessage {
  type: 'ticket_updated'
  projectId: string
  ticket: LocalTicket
  timestamp: string
}

/** A Spec's record changed: its criteria, decisions, amendments, proofs, findings, rules or state. */
export interface SpecRecordUpdatedMessage {
  type: 'spec_record_updated'
  projectId: string
  ticketId: number
  summary: import('./modules/specs/runtime/spec-records').SpecSummary
  timestamp: string
}

/** The history of a Spec changed without the Spec: a version was forgotten, it was cleared, or another computer told what it did. */
export interface SpecHistoryChangedMessage { type: 'spec_history_changed'; projectId: string; ticketId: number; timestamp: string }

/** A chain of Specs changed: it was put together, launched, held, finished or dissolved (`chain` null). */
export interface SpecChainUpdatedMessage {
  type: 'spec_chain_updated'
  projectId: string
  chainId: string
  chain: import('./modules/harness/runtime/chain-service').ChainView | null
  timestamp: string
}

export interface TicketDeletedMessage {
  type: 'ticket_deleted'
  projectId: string
  ticketId: number
  timestamp: string
}

// ─── Plugin system ──────────────────────────────────────────────────────────

export interface PluginRequirement {
  /** Tool name as the prerequisites detector recognizes it (e.g., "uv"). */
  name: string
  /** Optional minimum semver. */
  minVersion?: string
}

interface PluginOwnership {
  /** Keys claimed under `mcpServers` in `<project>/.mcp.json`. */
  mcpServers?: string[]
  /** Project-relative paths the plugin is exclusively allowed to write. */
  agentFragments?: string[]
  /** Reserved for future per-plugin config keys (not used in v1). */
  configKeys?: string[]
}

export interface PluginManifest {
  /** kebab-case unique id. */
  name: string
  version: string
  description: string
  /** Bullets shown on the marketplace card. */
  whatItDoes: string[]
  /** Optional category tag for grouping in the UI. */
  category?: string
  /** Executable prerequisites (e.g., uv >= 0.1). */
  requirements?: PluginRequirement[]
  /** Files / keys the plugin is allowed to mutate. Used for conflict detection. */
  owns: PluginOwnership
  /** Optional override for the verify-timeout (ms). Default 2000ms. */
  verifyTimeoutMs?: number
  /** Optional per-platform notes shown in the install dialog. Keys are
   *  `<platform>-<arch>` (e.g., `darwin-arm64`, `win32-x64`, `linux-x64`). */
  platformNotes?: Partial<Record<string, string>>
  /** Optional Markdown block appended (under marker comments) to the
   *  project's provider-native instructions path when the plugin is active.
   *  Targets `CLAUDE.md` for Claude, `AGENTS.md` for Codex, and
   *  `.kimi-code/AGENTS.md` for Kimi (resolved via the adapter's
   *  `instructionsFilename`). The block is
   *  removed on uninstall and on deactivate; any user content outside the
   *  markers is preserved byte-identical. The field name retains the
   *  historical `claudeMd` prefix for backwards compatibility; new plugins
   *  SHOULD treat it as provider-neutral. */
  claudeMdInstructions?: string
  /** Per-provider support descriptor. When present, controls how the plugin
   *  is installed for each provider (declarative MCP entry for the
   *  `project-json` registration mode, imperative command for `cli-add`).
   *  Plugins that omit this map are treated as claude-only and surface as
   *  `not-applicable` on codex projects. */
  providerSupport?: PluginProviderSupportMap
}

/** Provider-specific install descriptors, keyed by provider id. */
type PluginProviderSupportMap = {
  [providerId: string]: PluginProviderSupportEntry
}

/** Per-provider install descriptor. At least one of `mcpEntry` or `install`
 *  SHOULD be present so the manager knows how to register the plugin for
 *  that provider. */
interface PluginProviderSupportEntry {
  /** Declarative MCP entry. Used by `project-json` providers (claude) for the
   *  surgical `.mcp.json` merge; codex (`cli-add` mode) maps it to the
   *  `codex mcp add <name> -- <command> <args...>` invocation. */
  mcpEntry?: {
    command: string
    args: string[]
    env?: Record<string, string>
  }
}

/**
 * Provided to a plugin's lifecycle methods. The plugin is expected to record
 * every file it creates or modifies via `recordInstalledFile` so uninstall can
 * clean up surgically and so install rollback is deterministic.
 */
export interface PluginLifecycleContext {
  projectPath: string
  projectId: string
  /** Canonical ProjectRegistry slug — the SAME slug every other per-project
   *  `~/.specrails/projects/<slug>/` path uses (codex-home etc.). Plugins MUST
   *  prefer this over deriving a slug from the path basename, which collides
   *  between same-basename projects and points CODEX_HOME at the wrong dir. */
  slug?: string
  /** Provider id of the project the install is targeting. Plugins use this
   *  to decide between the project-json MCP merge path (claude) and the
   *  `<binary> mcp add` cli-add path (codex). Optional for backwards compat;
   *  pre-multi-provider plugins treat it as `'claude'`. */
  providerId?: string
  /** Append a project-relative path that this install created/modified. */
  recordInstalledFile(relativePath: string): void
  /** Append a log line — surfaced to the install dialog over the WS. */
  log(line: string): void
}

export interface PluginVerifyResult {
  ok: boolean
  reason?: string
  /** ISO-8601 timestamp when this verify ran. */
  checkedAt: string
}

export interface PluginPreviewFileEntry {
  path: string
  op: 'create' | 'modify'
  /** Optional human-readable summary of the change (e.g., "+ mcpServers.serena"). */
  summary?: string
}

export interface PluginPreviewResult {
  pluginName: string
  files: PluginPreviewFileEntry[]
  /** Prerequisites status at preview time, mirroring setup-prerequisites shape. */
  requirements: Array<{
    name: string
    installed: boolean
    executable: boolean
    version?: string
    meetsMinimum: boolean
  }>
  /** Platform-specific note for the user's host (resolved server-side). */
  platformNote?: string
}

/** Plugin module value: manifest + lifecycle implementations. */
export interface Plugin {
  manifest: PluginManifest
  install(ctx: PluginLifecycleContext): Promise<void>
  uninstall(ctx: PluginLifecycleContext): Promise<void>
  verify(
    ctx: Pick<PluginLifecycleContext, 'projectPath' | 'projectId' | 'providerId' | 'slug'>,
  ): Promise<PluginVerifyResult>
  /** Optional. Drives the diff preview UI; falls back to a derived preview. */
  previewInstall?(
    ctx: Pick<PluginLifecycleContext, 'projectPath' | 'projectId' | 'providerId' | 'slug'>,
  ): Promise<PluginPreviewFileEntry[]>
  /** Optional. Returns the canonical mcpServers entry value the plugin would
   *  write today. Used for drift detection (manifest vs. on-disk). When the
   *  plugin owns multiple mcpServers, callers may use the same entry for all
   *  or supply a richer keyed structure in a future revision. */
  expectedMcpEntry?(): Record<string, unknown>
}

/** Provider-specific part of a plugin installation. The parent
 * `PluginStateEntry` retains its historical aggregate fields so existing
 * state readers remain compatible, while new readers use this map as the
 * source of truth for multi-provider projects. */
export interface PluginProviderStateEntry {
  installedAt: string
  installedFiles: string[]
  /** Explicit activation survives when another provider keeps the same plugin
   * active in a different MCP registry. Missing means "infer from registry"
   * for state written before this field existed. */
  active?: boolean
  health?: 'ok' | 'degraded' | 'unknown'
  healthReason?: string
  /** Recovery metadata used when the bundled plugin disappears. */
  ownedMcpServers?: string[]
}

export interface PluginStateEntry {
  version: string
  installedAt: string
  installedFiles: string[]
  /** Last verify result captured by the manager (cache). */
  health?: 'ok' | 'degraded' | 'unknown'
  healthReason?: string
  /** Provider-scoped installations. Absent means legacy schema-v1 state; the
   * caller-supplied primary provider owns that historical installation. */
  providers?: Record<string, PluginProviderStateEntry>
}

export interface PluginState {
  schemaVersion: 1
  plugins: Record<string, PluginStateEntry>
}

type PluginCardStatus =
  | 'installed'           // installed + activated (app-managed Claude approval)
  | 'deactivated'         // installed but user toggled off → Claude no longer loads
  | 'not-installed'
  | 'orphan'              // state.json entry but no plugin in registry
  | 'degraded'            // installed but verify failed
  | 'not-applicable'      // plugin lacks providerSupport for the project's provider

export interface PluginCatalogEntry {
  name: string
  version: string
  description: string
  whatItDoes: string[]
  category?: string
  requirements: PluginRequirement[]
  owns: PluginOwnership
  status: PluginCardStatus
  installedAt?: string
  health?: 'ok' | 'degraded' | 'unknown'
  healthReason?: string
  /** Provider this catalog projection describes. */
  providerId?: string
  /** Claude marketplace plugin keys (e.g., `serena@claude-plugins-official`)
   *  currently enabled that shadow this plugin's MCP server. When non-empty,
   *  the user has the plugin globally and the app's project-scoped install
   *  is redundant; UI surfaces a "Disable global" affordance. */
  marketplaceConflicts?: string[]
  /** Marketplace keys that are physically installed in Claude's plugin cache
   *  but NOT enabled. Claude may still resolve the server from the cached
   *  `.mcp.json`, masking the project-scoped install. UI surfaces a hint to
   *  uninstall the marketplace plugin via Claude's own command. */
  marketplaceCachedButDisabled?: string[]
  /** True when the project's `.mcp.json` entry for this plugin no longer
   *  matches the bundled manifest (e.g., upstream renamed the binary). UI
   *  surfaces an "Update" affordance. */
  updateAvailable?: boolean
}

// ─── Plugin WS messages ─────────────────────────────────────────────────────

export interface PluginInstalledMessage {
  type: 'plugin.installed'
  projectId: string
  name: string
  version: string
  providerId?: string
  timestamp: string
}

export interface PluginUninstalledMessage {
  type: 'plugin.uninstalled'
  projectId: string
  name: string
  providerId?: string
  timestamp: string
}

export interface PluginHealthChangedMessage {
  type: 'plugin.health_changed'
  projectId: string
  name: string
  providerId?: string
  status: 'ok' | 'degraded' | 'unknown'
  reason?: string
  timestamp: string
}

export interface PluginInstallProgressMessage {
  type: 'plugin.install_progress'
  projectId: string
  name: string
  providerId?: string
  line: string
  timestamp: string
}

interface PluginPrereqInstallProgressMessage {
  type: 'plugin.prereq_install_progress'
  projectId: string
  prereq: string
  line: string
  timestamp: string
}

interface PluginPrereqInstalledMessage {
  type: 'plugin.prereq_installed'
  projectId: string
  prereq: string
  ok: boolean
  reason?: string
  timestamp: string
}

type BackgroundProcess = import('./transient-children').BackgroundProcess

interface BackgroundProcessStartedMessage {
  type: 'background_process.started'
  process: BackgroundProcess
  timestamp: string
  projectId: string
}

interface BackgroundProcessExitedMessage {
  type: 'background_process.exited'
  process: BackgroundProcess
  timestamp: string
  projectId: string
}

interface BackgroundProcessUpdatedMessage {
  type: 'background_process.updated'
  process: BackgroundProcess
  timestamp: string
  projectId: string
}

export type WsMessage =
  /** Per-project agent instructions changed (settings screen or MCP); open screens re-read them. */
  | { type: 'project.agent_instructions_changed'; projectId: string; timestamp: string }
  | DesktopProjectsMessage | DesktopProjectAddedMessage | DesktopProjectRemovedMessage | DesktopProjectRecoveredMessage | DesktopAttentionPrefsMessage
  /** The interface level or its first-use flags changed (Settings, MCP, a first use); every window re-reads it. */
  | DisclosureBroadcast
  /** Cloud profiles: the whole view, whenever anything of it changes. */
  | CloudMessage
  /** App settings that arrived from another computer of the person (their `desktop_settings` keys); whoever shows them reads them again. */
  | { type: 'desktop.settings_changed'; keys: string[]; timestamp: string }
  | { type: 'project.settings_changed'; projectId: string; keys: string[]; timestamp: string }
  | TicketCreatedMessage | TicketUpdatedMessage | TicketDeletedMessage | SpecRecordUpdatedMessage | SpecHistoryChangedMessage
  | SpecChainUpdatedMessage
  | PluginInstalledMessage | PluginUninstalledMessage
  | PluginHealthChangedMessage
  | PluginInstallProgressMessage
  | PluginPrereqInstallProgressMessage | PluginPrereqInstalledMessage
  | BackgroundProcessStartedMessage | BackgroundProcessExitedMessage | BackgroundProcessUpdatedMessage
  | SpendingInvalidatedMessage
  | FileSummaryUpdatedMessage | FileSummaryFailedMessage | FileSummarySkippedMessage
  | FileStoryUpdatedMessage | MobileDevicePairedMessage
  | MobileDeviceRevokedMessage | MobileDeviceUpdatedMessage | MobileGatewayStateMessage | MobilePairCodeMessage
  | JiraSyncedMessage | JiraSyncErrorMessage | JiraAuthExpiredMessage
  | JiraOutboxChangedMessage | JiraDegradedMessage
  | AgentStreamMessage | AgentMessageMessage | AgentMessageWithdrawnMessage | AgentDoneMessage | AgentErrorMessage | AgentToolMessage | AgentToolResultMessage
  | AgentSessionRenewalMessage
  | AgentTitleMessage | AgentFavoriteMessage | AgentLiveMessage | AgentMessageUpdatedMessage | AgentContextUsageMessage | AgentUsageMessage | AgentLimitContinueMessage | AgentNetworkWaitMessage | AgentPlanReminderMessage
  | { type: 'agent_conversation_created'; conversationId: string; timestamp: string }
  /** Something of it came from another computer, or it changed hands: whoever shows it reads it again. */
  /** `continuedIn`: it was put away because it goes on in that one, which takes its place in front of whoever had it open. */
  | { type: 'agent_conversation_changed'; conversationId: string; continuedIn?: string; timestamp: string }
  | AgentQueuedMessage | AgentDequeuedMessage | AgentQueueClearedMessage | AgentSteeredMessage | AgentInputReceiptMessage
  | AgentQueueEditedMessage | AgentQueueRemovedMessage | AgentSystemRowMessage

// ─── App-global agent chat (no projectId — fans to all subscribers) ───────────

/** What a turn does, the person's or one the agent runs on its own, belongs to one of its pieces (`agent-sessions/domain/turn-pieces.ts`). */
interface AgentTurnPart {
  turnId: string
  origin: 'user' | 'subagent' | 'system'
}

/** What the agent is saying grows. `offset`: where `delta` goes in it, in UTF-16 units. */
interface AgentStreamMessage extends AgentTurnPart {
  type: 'agent_stream'
  conversationId: string
  /** The piece it is of, which is the id that its message will have. */
  messageId: string
  startedAt: string
  offset: number
  delta: string
  /** When the text shows one more picture by its path: the files of all that it shows up to here. One that is not among them is not there. */
  attachments?: Attachment[]
  timestamp: string
}

/** A piece of a turn is in the conversation: `message` is the row, new or written again. */
interface AgentMessageMessage {
  type: 'agent_message'
  conversationId: string
  message: AgentMessage
  timestamp: string
}

/** What was growing was not of the agent (the error of its provider): it goes, and no row comes for it. */
interface AgentMessageWithdrawnMessage extends AgentTurnPart {
  type: 'agent_message_withdrawn'
  conversationId: string
  messageId: string
  timestamp: string
}

/** Auto-generated conversation title (from the first two user prompts). */
interface AgentTitleMessage {
  type: 'agent_title'
  conversationId: string
  title: string
  timestamp: string
}

/** A mission started working (`live`) or is free again: a read of it now shows that state. */
interface AgentLiveMessage {
  type: 'agent_live'
  conversationId: string
  live: boolean
  timestamp: string
}

/** A message of a mission changed in place: a decision taken on one of its cards. */
interface AgentMessageUpdatedMessage {
  type: 'agent_message_updated'
  conversationId: string
  messageId: string
  /** The message's decisions, as they now stand. */
  intents: import('./modules/agents/runtime/agent-store').AgentMessageIntent[]
  timestamp: string
}

/** A mission joined or left the Favorite missions (any window, the companion or the MCP). */
interface AgentFavoriteMessage {
  type: 'agent_favorite'
  conversationId: string
  favorite: boolean
  timestamp: string
}

/** provider-quota: the person scheduled (or cancelled, `at` null) a mission continue at a usage-limit reset. */
interface AgentLimitContinueMessage {
  type: 'agent_limit_continue'
  conversationId: string
  at: string | null
  timestamp: string
}

/**
 * A mission waits for its provider's network, or stopped waiting (`wait` null):
 * mission-network-wait.ts. `wait` is the same view as the mission route's
 * `supervisor.networkWait`.
 */
interface AgentNetworkWaitMessage {
  type: 'agent_network_wait'
  conversationId: string
  /** The project the mission is pinned to (the inbox lists its wait when it needs the person). */
  projectId: string | null
  wait: {
    key: string
    since: string
    deadline: string
    provider: string
    reason: string
    mode: 'auto' | 'retry_once' | 'manual'
    paused: boolean
    nextProbeAt: string | null
    probes: number
    resumes: number
    queued: number
  } | null
  timestamp: string
}

/** A mission's plan reminder settings changed (mission-plan-reminder.ts): `planReminder` is the new view. */
interface AgentPlanReminderMessage {
  type: 'agent_plan_reminder'
  conversationId: string
  planReminder: {
    settings: { planNudge: boolean; planStaleMinutes: number }
    overrides: Record<string, unknown>
    defaults: { planNudge: boolean; planStaleMinutes: number }
  }
  timestamp: string
}

/**
 * Automatic session renewal (server/modules/missions/runtime/session-renewal.ts): a renewal of
 * the conversation's agent session was requested and waits on live work (`pending`, with
 * `waitsOn`), dropped (`cancelled`), started (`renewing`), done (`renewed`: `fromSession` →
 * `toSession`, the `session-handoff` row is `messageId`) or failed (`failed`, with `code`).
 */
interface AgentSessionRenewalMessage {
  type: 'agent_session_renewal'
  conversationId: string
  phase: 'pending' | 'cancelled' | 'renewing' | 'renewed' | 'failed'
  surface?: 'intent' | 'mission'
  coreSessionId: string
  generation?: number
  contextPercent?: number | null
  reason?: string
  waitsOn?: Array<'turn' | 'background-turn' | 'queued-input' | 'sub-agents'>
  since?: string
  fromSession?: string | null
  toSession?: string | null
  messageId?: string
  source?: 'note' | 'summary'
  code?: string
  why?: string
  timestamp: string
}

/** The mission's provider-session context snapshot changed (null = unknown / fresh session).
 *  Shape: `ContextUsageSnapshot` in server/modules/missions/runtime/mission-context-usage.ts. */
interface AgentContextUsageMessage {
  type: 'agent_context_usage'
  conversationId: string
  contextUsage: {
    provider: string
    model: string | null
    usedTokens: number | null
    windowTokens: number | null
    percent: number | null
    source: 'response' | 'session-file'
    measuredAt: string
    compacted?: boolean
  } | null
  timestamp: string
}

/**
 * A mission's consumption by agent changed (`missionUsage` summary: totals, the
 * main agent's window, the running sub-agents and the top others). At most one
 * per mission per second.
 */
interface AgentUsageMessage {
  type: 'agent_usage'
  conversationId: string
  usage: MissionUsage
  timestamp: string
}

/** The agent's turn finished; `fullText` is all that it said, and `messageId` the message with the last of it. */
interface AgentDoneMessage {
  type: 'agent_done'
  conversationId: string
  fullText: string
  messageId?: string
  timestamp: string
}

/** The agent's turn failed (spawn error / non-zero exit / busy). */
interface AgentErrorMessage {
  type: 'agent_error'
  conversationId: string
  /** The words of its provider, clean, in one line. */
  error: string
  /** Why, as a `turn-end` row says it. */
  code?: string
  provider?: string
  /** The conversation has a row that tells it (`turn-end`). */
  stored?: true
  /** The conversation has a card that tells it: a usage limit, or a wait for the network. */
  card?: true
  timestamp: string
}

/** The agent invoked a tool. Without `workId`, it is still writing the call. */
interface AgentToolMessage extends AgentTurnPart {
  type: 'agent_tool'
  conversationId: string
  /** The line of work it is part of (the id of its row), what kind of work it is, and the whole line now. */
  workId?: string
  do?: WorkKind
  work?: TurnWork
  tool: string
  /** Bounded JSON preview of the tool input (adapter `inputPreview`). */
  input?: string
  /** The whole input as JSON (≤ 48 000 chars, long strings clipped so it stays
   *  parseable) when it is longer than `input`: the transcript's expanded tool
   *  row and file-edit diff. Absent from older servers and for small inputs. */
  detail?: string
  /** `detail` had long string fields clipped. */
  detailTruncated?: boolean
  /** Provider tool-call id — correlates a later agent_tool_result. */
  toolId?: string
  timestamp: string
}

/** A tool call finished, with a bounded preview of its output. */
interface AgentToolResultMessage extends AgentTurnPart {
  type: 'agent_tool_result'
  conversationId: string
  workId: string
  do: WorkKind
  work: TurnWork
  toolId?: string
  output: string
  isError?: boolean
  timestamp: string
}

interface AgentContextRefMessage {
  kind: string
  id: string
  label: string
  token: string
  scope?: {
    projectId?: string | null
    projectName?: string | null
    repositoryId?: string | null
    repositoryName?: string | null
  }
  status?: string | null
  metadata?: Record<string, unknown>
}

/** A message sent mid-turn was queued; it runs after the current turn settles. */
interface AgentQueuedMessage {
  type: 'agent_queued'
  conversationId: string
  /** Client-generated correlation id (null when the sender didn't provide one). */
  queueId: string | null
  text: string
  contextRefs?: AgentContextRefMessage[]
  attachmentIds?: string[]
  deliveryMode?: 'queue' | 'steer'
  position: number
  /** The other computer, or the phone, the person sent it from. */
  byOrder?: string
  /** An assistant outside the app wrote it. */
  surface?: 'mcp'
  timestamp: string
}

/** A persisted input starts its turn (direct or drained from the queue). */
interface AgentDequeuedMessage {
  type: 'agent_dequeued' | 'agent_input_started'
  conversationId: string
  queueId: string | null
  text: string
  contextRefs?: AgentContextRefMessage[]
  attachmentIds?: string[]
  messageId?: string
  deliveryReceipt?: 'sent' | 'received' | 'read'
  byOrder?: string
  timestamp: string
}

/** Input delivered into the current invocation; it does not end the turn. */
interface AgentSteeredMessage {
  type: 'agent_steered'
  conversationId: string
  queueId: string
  messageId: string
  deliveryStatus?: 'delivered' | 'interrupted'
  deliveryReceipt?: 'sent' | 'received' | 'read'
  text: string
  contextRefs?: AgentContextRefMessage[]
  attachmentIds?: string[]
  byOrder?: string
  timestamp: string
}

interface AgentInputReceiptMessage {
  type: 'agent_input_receipt'
  conversationId: string
  queueId: string
  messageId?: string
  receipt: 'received' | 'read'
  timestamp: string
}

/** The pending queue was discarded (abort or conversation deletion). */
interface AgentQueueClearedMessage {
  type: 'agent_queue_cleared'
  conversationId: string
  messages?: Array<AgentMessage & { delivery_status: 'delivered' | 'cancelled' | 'interrupted' }>
  timestamp: string
}

/** A queued (not yet dispatched) message was edited in place. */
interface AgentQueueEditedMessage {
  type: 'agent_queue_edited'
  conversationId: string
  queueId: string
  text: string
  /** `mcp`: an assistant outside the app worded it. Null: it did not. Absent: as it was. */
  surface?: 'mcp' | null
  deliveryMode?: 'queue' | 'steer'
  contextRefs?: AgentContextRefMessage[]
  timestamp: string
}

interface AgentQueueRemovedMessage {
  type: 'agent_queue_removed'
  conversationId: string
  queueId: string
  timestamp: string
}

/** An app-authored system row (e.g. the Back to Intent review card) was appended to a conversation. */
interface AgentSystemRowMessage {
  type: 'agent_system_row'
  conversationId: string
  messageId: string
  kind: string
  dedupeKey: string
  timestamp: string
  [field: string]: unknown
}

/** Inbound poll completed: N issues materialized into the local cache. */
interface JiraSyncedMessage {
  type: 'jira.synced'
  projectId: string
  upserted: number
  at: number
}

/** A poll or drain hit a non-fatal error (surfaced as a toast). */
interface JiraSyncErrorMessage {
  type: 'jira.sync_error'
  projectId: string
  reason: string
}

/** The project's token returned 401 — outbox paused, re-auth required. */
interface JiraAuthExpiredMessage {
  type: 'jira.auth_expired'
  projectId: string
  pending: number
}

/** Outbox state changed (drain/enqueue/dead-letter) — dashboards refetch. */
interface JiraOutboxChangedMessage {
  type: 'jira.outbox_changed'
  projectId: string
  pending: number
  dead: number
}

/** An outbound op was dead-lettered (workflow gap / required field / 403). */
interface JiraDegradedMessage {
  type: 'jira.degraded'
  projectId: string
  jiraKey: string | null
  reason: string
}

export interface FileSummaryUpdatedMessage {
  type: 'file.summary_updated'
  projectId: string
  repositoryId?: string
  path: string
  summaryAvailable: boolean
  stale: boolean
  generatedAt: string | null
}

export interface FileSummaryFailedMessage {
  type: 'file.summary_failed'
  projectId: string
  repositoryId?: string
  path: string
  reason: string
}

/** Construction story: an intervention's AI contribution paragraph was
 *  generated (or failed). Clients viewing that file refetch the story. */
export interface FileStoryUpdatedMessage {
  type: 'file.story_updated'
  projectId: string
  repositoryId?: string
  path: string
  provenanceId: number
  ok: boolean
  reason?: string
}

export interface FileSummarySkippedMessage {
  type: 'file.summary_skipped'
  projectId: string
  repositoryId?: string
  path: string
  reason: 'budget' | 'per-job-cap' | 'ttl' | 'not-found'
}

interface SpendingInvalidatedMessage {
  type: 'spending.invalidated'
  projectId: string
}

// ─── Mobile companion (app-level, no projectId — desktop UI only) ─────────────
// These never reach a phone (the gateway WS bridge drops unknown types); they
// drive the live desktop pairing UI over the existing /ws.

interface MobileDevicePairedMessage {
  type: 'mobile.device_paired'
  deviceId: string
  name: string
  timestamp: string
}

interface MobileDeviceRevokedMessage {
  type: 'mobile.device_revoked'
  deviceId: string
  timestamp: string
}

/** A paired device's project grant changed (Settings ▸ Mobile or the MCP). */
interface MobileDeviceUpdatedMessage {
  type: 'mobile.device_updated'
  deviceId: string
  timestamp: string
}

interface MobileGatewayStateMessage {
  type: 'mobile.gateway_state'
  running: boolean
  port: number
  timestamp: string
}

/** The pairing by code moved on (Settings ▸ Mobile shows the code, then who asks to pair). */
interface MobilePairCodeMessage {
  type: 'mobile.pair_code'
  state: import('./mobile/mobile-pair-code').PairCodeState
  timestamp: string
}
