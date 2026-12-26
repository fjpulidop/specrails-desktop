/**
 * The mission chat context contract: what `useAgentChat()` returns, and the
 * safe no-op value used when a component renders outside the provider.
 */
import type { AgentConvLive, AgentQueuedItem } from '../../lib/live-store'
import type {
  AgentAttachment,
  ArchiveScope,
  AgentConversation,
  AgentContextReference,
  AgentMessage,
  MissionElsewhere,
} from '../../lib/agent-api'
import type { MissionAttentionKind } from '../../components/mission-run-strip'

export type AgentVisibility = 'hidden' | 'open' | 'minimized'

export interface AgentSendOptions {
  attachmentIds?: string[]
  /** What each of them is: the pictures have their place in the message from the first moment. */
  attachments?: AgentAttachment[]
  contextRefs?: AgentContextReference[]
  queueId?: string
  /** While its agent works. Without it, a mission of a project steers and any other queues. */
  deliveryMode?: 'queue' | 'steer' | 'interrupt'
  /** The message whose question it answers: it does not go when the mission has gone on since. */
  questionId?: string
  /** The agent runs a turn of its own: the send waits as a chip (or steers into it), never a new turn bubble. */
  agentBusy?: boolean
}
export interface AgentChatContextValue {
  visibility: AgentVisibility
  open: () => void
  /** Shows the floating panel on the mission `pick` selects, instead of the latest one. */
  openOn: (pick: () => Promise<void>) => void
  close: () => void
  minimize: () => void
  toggle: () => void

  conversations: AgentConversation[]
  active: AgentConversation | null
  messages: AgentMessage[]
  /** LIVE TURN STATE is not part of this context (a word must not re-render every
   *  consumer): read it through hooks/useAgentLive.ts. The fields below exist only
   *  so isolated tests can mock `useAgentChat()` with a flat shape; the real
   *  provider leaves them undefined. */
  /** @deprecated read `useIsStreaming()` */
  isStreaming?: boolean
  /** @deprecated read `useActiveQueued()` */
  queuedMessages?: AgentQueuedItem[]
  /** @deprecated read `useStreamingConversationIds()` */
  streamingConversationIds?: ReadonlySet<string>
  /** Conversations with assistant/system output that arrived out of view. */
  unreadConversationIds: ReadonlySet<string>
  /** Conversations with something waiting for the person (their Spec stopped, an
   *  amendment or a delivery to decide): the mission list's attention mark. */
  attentionConversationIds: ReadonlySet<string>
  /** Why each of those missions needs the person: a decision waits (wins) or something failed. */
  attentionKinds?: ReadonlyMap<string, MissionAttentionKind>
  /** @deprecated read `useQueuedCounts()` / `useIsConversationStreaming(id)` */
  liveByConversation?: ReadonlyMap<string, AgentConvLive>
  /** Mission IDs surfaced in the left sidebar's Favorite missions section. */
  favoriteConversationIds: ReadonlySet<string>

  mcpEnabled: boolean
  enablingMcp: boolean
  enableMcpServer: () => Promise<void>

  /** null = not yet checked; false = no AI provider CLI is installed. */
  providersReady: boolean | null

  /** While a turn runs: `deliveryMode: 'steer'` reaches it at its next tool boundary (nothing is cut);
   *  `'interrupt'` (the person's explicit choice, in a mode that offers it) cuts it. Without one a busy
   *  send queues. `agentBusy`: the agent runs a turn of its own (the server queues or steers into it). */
  send: (text: string, opts?: AgentSendOptions) => Promise<{ accepted: boolean; conversationId?: string }>
  abort: () => Promise<void>
  /** Edit a still-queued message in place (composer ↑/↓ queue navigation).
   *  `'conflict'` = already dispatched — the caller keeps the text as a draft. */
  editQueuedMessage: (queueId: string, text: string) => Promise<'saved' | 'conflict'>
  steerQueuedMessage: (queueId: string) => Promise<'saved' | 'conflict'>
  removeQueuedMessage: (queueId: string) => Promise<'saved' | 'conflict'>
  /** True when a queued message already left the queue as a real turn
   *  (`agent_dequeued` seen) — distinguishes "dispatched" from "cleared". */
  wasQueueConsumed: (queueId: string) => boolean
  setProvider: (provider: string) => Promise<void>
  setModel: (model: string) => Promise<void>
  setPinnedProject: (projectId: string | null) => Promise<void>
  newConversation: (projectId?: string | null) => Promise<void>
  /** Reset to the EMPTY compose screen (active=null) with a draft pin — the next
   *  send creates a fresh conversation. This is the "+ New Agent" action. */
  startNewConversation: (projectId?: string | null) => void
  /** Materialise the EMPTY compose draft without sending a message. Used by
   *  uploads, which are stored against a real conversation id. */
  materializeDraftConversation: () => Promise<AgentConversation>
  /** Pinned project for the EMPTY compose screen (before a conversation exists). */
  draftPinnedProjectId: string | null
  /** Provider/model/effort for the EMPTY compose screen — the first send
   *  creates the conversation with these (the setters branch on `active === null`). */
  draftProvider: string
  draftModel: string | null
  draftEffort: string | null
  setEffort: (effort: string | null) => Promise<void>
  selectConversation: (id: string, options?: { windowRestore?: boolean; signal?: AbortSignal; placeRestore?: boolean }) => Promise<void>
  /** Warm a mission's snapshot (hover/focus intent) so opening it paints at once. */
  prefetchConversation?: (id: string) => void
  /** Mark that the next active-project change follows a mission selection (call before `setActiveProjectId`, in the same handler). */
  beginMissionSelection?: () => void
  archiveScope: ArchiveScope
  setArchiveScope: (scope: ArchiveScope) => void
  conversationsLoading: boolean
  conversationsError: string | null
  archiveConversation: (id: string) => Promise<void>
  unarchiveConversation: (id: string) => Promise<void>
  deleteConversation: (id: string) => Promise<void>
  /** Rename a conversation (optimistic; blank clears to auto-title). */
  renameConversation: (id: string, title: string) => Promise<void>
  /** Toggle the sidebar Favorite missions membership without changing project pinning. */
  toggleFavoriteConversation: (id: string) => void
  /** Refresh the conversation list WITHOUT opening the floating panel. Used on
   *  entering Agent Mode (open() would mount the now-suppressed panel). */
  refreshConversations: () => Promise<void>
  /** A run of the strip whose extension has no app-wide source waits for the
   *  person or not: it feeds the sidebar attention dot (keyed by the strip entry). */
  reportRunAttention?: (conversationId: string, runKey: string, needsPerson: boolean | MissionAttentionKind) => void
  /** This window knows who has a mission before it reads it again: it was continued here (`null`), or a
   *  write was refused because another computer has it. */
  setMissionPlace?: (conversationId: string, elsewhere: MissionElsewhere | null) => void
}

export const NOOP_AGENT_CHAT: AgentChatContextValue = {
  visibility: 'hidden',
  open: () => {}, openOn: () => {}, close: () => {}, minimize: () => {}, toggle: () => {},
  archiveScope: 'active', setArchiveScope: () => {}, conversationsLoading: false, conversationsError: null,
  conversations: [], active: null, messages: [], isStreaming: false,
  queuedMessages: [], streamingConversationIds: new Set<string>(),
  unreadConversationIds: new Set<string>(),
  attentionConversationIds: new Set<string>(),
  liveByConversation: new Map<string, AgentConvLive>(),
  favoriteConversationIds: new Set<string>(),
  mcpEnabled: true, enablingMcp: false, enableMcpServer: async () => {}, providersReady: true,
  send: async () => ({ accepted: false }), abort: async () => {},
  editQueuedMessage: async () => 'conflict', steerQueuedMessage: async () => 'conflict', removeQueuedMessage: async () => 'conflict', wasQueueConsumed: () => false,
  setProvider: async () => {}, setModel: async () => {}, setPinnedProject: async () => {},
  newConversation: async () => {}, startNewConversation: () => {}, materializeDraftConversation: async () => {
    throw new Error('AgentChatProvider is not mounted')
  }, draftPinnedProjectId: null,
  draftProvider: 'claude', draftModel: null,
  draftEffort: null, setEffort: async () => {},
  archiveConversation: async () => {}, unarchiveConversation: async () => {},
  selectConversation: async () => {}, deleteConversation: async () => {}, renameConversation: async () => {},
  toggleFavoriteConversation: () => {},
  refreshConversations: async () => {},
}
