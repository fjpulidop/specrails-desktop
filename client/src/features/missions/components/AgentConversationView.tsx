import { AgentMcpActionLine, parseMcpActionRow } from './AgentMcpActionLine'
import { MissionCommandProvider } from '../context/MissionCommandContext'
import { MissionSelectionMenu } from './MissionSelectionMenu'
import { PolicyDeniedNotice } from '../../../components/agent-policy/PolicyDeniedNotice'
import { parsePolicyDeniedRow } from '../../../components/agent-policy/policy-denial'
import { useMissionSplitViews, useMissionPaneLayoutId } from '../context/MissionSplitViewsContext'
import { useMissionWindows } from '../context/MissionWindowsContext'
import { isLocalEngineId } from '../../providers/lib/provider-capabilities'
import { MissionUsageLimitCard } from '../../provider-quota/components/MissionUsageLimitCard'
import { parseUsageLimitRow } from '../../provider-quota/lib/usage-limit-row'
import { readMissionScroll, saveMissionScroll, useMissionViewRevision } from '../lib/mission-view-state'
import { ArrowDown, ExternalLink } from 'lucide-react'
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, AnimatePresence } from 'motion/react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { MessagesSquare, ShieldAlert, PackageOpen } from 'lucide-react'
import { useAgentChat } from '../context/AgentChatContext'
import { useActiveLive, useActiveQueued, useIsStreaming, useLiveStore, useSettledTools, useSettledToolsRevision } from '../hooks/useAgentLive'
import { AgentToolCallList, AgentTurnToolsSummary } from './AgentToolCalls'
import { MissionVirtualTranscript, VIRTUALIZE_AFTER_ROWS } from './MissionVirtualTranscript'
import { useActiveTheme } from '../../settings/context/ThemeContext'
import { useSmoothStream } from '../../../hooks/useSmoothStream'
import { useAgentRefActions } from '../hooks/useAgentRefActions'
import { getAvailableProviders, listAgentAttachments, type AgentAttachment } from '../lib/agent-api'
import type { AgentRefTarget } from '../lib/agent-refs'
import { AgentActivityChip } from './AgentActivityChip'
import { AgentActivityLogModal } from './AgentActivityLogModal'
import { AgentMessage } from './AgentMessage'
import { MissionOpeningCard, isMissionOpening } from './MissionOpeningCard'
import { AgentQueuedMessage } from './AgentQueuedMessage'
import { AgentComposer } from './AgentComposer'
import { AgentRunStrip } from './AgentRunStrip'
import { AgentConversationHeader } from './AgentConversationHeader'
import { MissionTerminalTabs } from './MissionTerminalTabs'
import { AgentSessionSummaryCard, parseSessionSummaryRow } from './AgentSessionSummaryCard'
import { AgentMissionHealthLine, parseMissionHealthRow } from './AgentMissionHealthLine'
import { MissionNetworkWaitCard } from './MissionNetworkWaitCard'
import { latestLostRowIds, parseNetworkWaitRow } from '../lib/network-wait'
import { AgentSessionHandoffLine, parseSessionHandoffRow } from './AgentSessionHandoffLine'
import { AgentAutomaticTurn, automaticTurnKey } from './AgentAutomaticTurn'
import { AgentMobileTestsCard, parseMobileTestsRow } from './AgentMobileTestsCard'
import { AgentSubagentsCard } from './AgentSubagentsCard'
import { AgentBackgroundTurn, AgentDeferredChangeNotice, AgentSessionNotices, AgentTurnOriginLabel } from './AgentSessionIndicators'
import { useMissionSession, useMissionSessions } from '../context/MissionSessionsContext'
import { placeUnanchoredSubagents, subagentsForTurn, unanchoredSubagents } from '../lib/mission-sessions'
import { composerDrafts, writeComposerDraft } from '../lib/agent-composer-drafts'
import { extractAgentOptions } from './agent-options'
import { promoteAgentProtocolFences } from './agent-fence-promotion'
import type { AgentSubagent } from '../lib/agent-api'
import { useMissionConversationMode } from '../context/MissionExtensionsContext'
import { useNewSinceAway } from '../hooks/useNewSinceAway'
import { NewSinceAwayDivider } from './NewSinceAwayDivider'
import { isUnstartedMission } from '../lib/mission-unstarted'
import { MissionHome } from './MissionHome'
import { notifyError } from '../../../lib/notify-error'
import { parseTimestampMs } from '../../../lib/relative-time'

// Foreign/unparseable system rows are skipped (never render raw JSON); warn
// once per row id so a corrupt row doesn't spam on every re-render.
const warnedSystemRows = new Set<string>()
/** A second pick of the same option within this window is the same answer (a double tap). */
const REPEATED_PICK_MS = 10_000

/**
 * Shared inner conversation UI — banners + sticky-scroll message list + streaming
 * + composer — consumed by BOTH the floating `AgentChatPanel` (variant='floating')
 * and the inline `AgentModeSurface` (variant='inline'). Window chrome
 * (drag/resize/maximize) stays in the panel wrapper. Context-driven.
 */
// System rows that are records rather than cards: recognised, rendered as
// nothing, and deliberately NOT warned about. Kept in sync with
// server/modules/missions/runtime/agent-spec-framing.ts SPEC_FRAMING_MARKER_KIND.
// `mission-plan`: the agent's plan of work, shown in the composer's Plan pill (MissionPlanPill), not inline.
const SILENT_SYSTEM_ROW_KINDS = new Set(['spec-framing.committed', 'mission-plan'])

/** A row the transcript shows (system bookkeeping rows render as nothing). */
const showsAsRow = (row: { role: string; content: string }) => row.role !== 'system' || !isSilentSystemRow(row.content)

function isSilentSystemRow(content: string): boolean {
  if (!content.startsWith('{')) return false
  try {
    const parsed = JSON.parse(content) as { kind?: unknown }
    return typeof parsed?.kind === 'string' && SILENT_SYSTEM_ROW_KINDS.has(parsed.kind)
  } catch {
    return false
  }
}

export function AgentConversationView({ variant }: { variant: 'floating' | 'inline' }) {
  const { t } = useTranslation('agent')
  const { active, renameConversation } = useAgentChat()
  const windows = useMissionWindows()
  const revision = useMissionViewRevision(active?.id ?? '__new-mission__')
  const transfer = windows.transfers.find(item => item.conversationId === active?.id)
  if (active && !windows.current && transfer?.state === 'detached') return (
    <div className="flex h-full flex-col">
      {variant === 'inline' && <AgentConversationHeader />}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <ExternalLink className="h-8 w-8 text-accent-primary" />
        <p className="text-sm text-muted-foreground">{t('window.detached')}</p>
        <button type="button" onClick={() => { void windows.focus(active.id) }} className="rounded-md bg-accent-primary px-4 py-2 text-sm text-background hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50 focus-visible:ring-offset-1 focus-visible:ring-offset-background">{t('window.focus')}</button>
      </div>
    </div>
  )
  const frozen = !!active && !windows.isEditable(active.id)
  return <div className="relative flex h-full min-h-0 flex-col" inert={frozen || undefined} aria-busy={frozen || undefined}>
    <MissionCommandProvider target={active?.id && active.pinned_project_id ? { projectId: active.pinned_project_id, conversationId: active.id } : null}>
      <MissionTerminalTabs conversationId={variant === 'inline' ? active?.id ?? null : null} projectId={active?.pinned_project_id ?? null} missionName={active?.title} onRenameMission={(name) => {
        if (active) renameConversation(active.id, name).catch(() => notifyError(t('header.renameFailed')))
      }}>
        <AgentConversationContent key={`${active?.id ?? '__new-mission__'}:${revision}`} variant={variant} />
      </MissionTerminalTabs>
    </MissionCommandProvider>
  </div>
}

const NO_ROWS: AgentMessageRow[] = []
/** Rows mounted on the first paint of a long mission; the rest backfill in a transition. */
const INITIAL_ROWS = 24
/** Older rows skip layout and paint until scrolled near (content-visibility). */
const RECENT_ROWS_FULL_RENDER = 12
/** Rows that follow the in-flight flag; older ones never depend on it. */
const RECENT_STREAMING_AWARE_ROWS = 4

type AgentMessageRow = ReturnType<typeof useAgentChat>['messages'][number]
type AgentMessageProps = Parameters<typeof AgentMessage>[0]

/** Rows re-render only when their data changes: function props are stable by
 *  construction (see onPickOption) and arrays compare by content. */
function sameMessageProps(a: AgentMessageProps, b: AgentMessageProps): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof AgentMessageProps>
  for (const key of keys) {
    const x = a[key]
    const y = b[key]
    if (Object.is(x, y)) continue
    if (typeof x === 'function' && typeof y === 'function') continue
    if (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((item, index) => Object.is(item, y[index]))) continue
    return false
  }
  return true
}
const MemoAgentMessage = memo(AgentMessage, sameMessageProps)

/**
 * The in-flight turn: streamed text, the activity chip. The ONLY part of the
 * conversation that re-renders per streamed frame.
 */
function LiveTail({ tolerantFences, agentDescription, onOpenActivity, onGrew, committedLastId, renderedLastId }: {
  tolerantFences: boolean
  agentDescription: string | null
  onOpenActivity: () => void
  onGrew: () => void
  /** Newest row of the committed transcript (it already has the turn's final row). */
  committedLastId: string | undefined
  /** Newest row the deferred transcript has painted so far. */
  renderedLastId: string | undefined
}) {
  const live = useActiveLive()
  const store = useLiveStore()
  const anchors = useSettledToolsRevision()
  // Calls already shown above a steered segment's reply are not repeated here.
  const calls = useMemo(() => (store ? live.liveTools.filter((tool) => !store.isToolAnchored(tool.id)) : live.liveTools),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `anchors` re-reads the store's anchor set
    [live.liveTools, store, anchors])
  const smoothed = useSmoothStream(live.streamingText, live.isStreaming)
  const firstRun = useRef(true)
  const held = useRef('')
  const toolCount = live.liveTools.length
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return }
    onGrew()
  }, [onGrew, smoothed, toolCount])
  if (live.isStreaming) held.current = smoothed
  // Hand-off: the turn settled and its final row is committed, but the deferred
  // transcript has not painted it yet. Keep the last streamed text on screen
  // until that row exists, so the answer never blinks out for a frame (and the
  // height never dips). The tail leaves in the SAME commit the row arrives in.
  const settling = !live.isStreaming && held.current !== '' && committedLastId !== renderedLastId
  if (!live.isStreaming && !settling) {
    held.current = ''
    return null
  }
  if (settling) {
    return <div className="space-y-2" data-testid="agent-live-tail-settling"><AgentMessage role="assistant" content={held.current} streaming tolerantFences={tolerantFences} /></div>
  }
  return (
    <div className="space-y-2">
      <AgentToolCallList calls={calls} live />
      {smoothed && <AgentMessage role="assistant" content={smoothed} streaming tolerantFences={tolerantFences} />}
      <AgentActivityChip
        tool={toolCount ? live.liveTools[toolCount - 1].tool : null}
        agentDescription={agentDescription}
        onClick={onOpenActivity}
      />
    </div>
  )
}

/** A settled reply's tool calls (this session), folded into one line above it. */
function SettledTurnTools({ messageId }: { messageId: string }) {
  const calls = useSettledTools(messageId)
  return calls?.length ? <AgentTurnToolsSummary calls={calls} /> : null
}

/** The execution log: live tools while the turn runs, the finished turn's after it. */
function ActivityLog({ onClose }: { onClose: () => void }) {
  const live = useActiveLive()
  return <AgentActivityLogModal tools={live.liveTools.length > 0 ? live.liveTools : live.turnTools} streaming={live.isStreaming} onClose={onClose} />
}

function AgentConversationContent({ variant }: { variant: 'floating' | 'inline' }) {
  const composerLayoutId = useMissionPaneLayoutId()
  const split = useMissionSplitViews()
  const reduced = useReducedMotion()
  const { t } = useTranslation('agent')
  const {
    active, messages: committedMessages, mcpEnabled, enablingMcp, enableMcpServer, providersReady, send, setProvider,
  } = useAgentChat()
  // Live turn state is read through its own subscriptions (hooks/useAgentLive):
  // a streamed token re-renders the tail below, never this component.
  // Another computer has it: it is read here, and nothing of it runs or is answered here.
  const elsewhere = !!active?.elsewhere
  const wasHere = useRef(false)
  if (active && !elsewhere) wasHere.current = true
  const isStreaming = useIsStreaming() && !elsewhere
  const queuedMessages = useActiveQueued()
  // Opening a mission paints its header, composer and run strip first; the
  // transcript follows as an interruptible low-priority render (windowed to the
  // newest rows, then backfilled) so a long history never blocks the switch.
  const messages = useDeferredValue(committedMessages, NO_ROWS)
  const home = variant === 'inline' && !!active && !elsewhere && isUnstartedMission(active, committedMessages.length, isStreaming)
  // Where the agent started writing while the person was away: the "New" line.
  const newSinceAway = useNewSinceAway(active?.id, messages, showsAsRow)
  const latestAssistantId = useMemo(() => {
    for (let i = committedMessages.length - 1; i >= 0; i--) {
      if (committedMessages[i].role === 'assistant') return committedMessages[i].id
    }
    return null
  }, [committedMessages])
  // The network card is live on its outage's last `lost` row only.
  const latestLostIds = useMemo(() => latestLostRowIds(messages), [messages])
  // provider-quota: only the newest usage-limit card, with nothing the person sent after it, offers actions.
  const latestUsageLimitId = useMemo(() => {
    if (elsewhere) return null
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.role === 'user') return null
      if (m.role === 'system' && parseUsageLimitRow(m.content)) return m.id
    }
    return null
  }, [messages, elsewhere])
  const [installedProviders, setInstalledProviders] = useState<string[]>([])
  useEffect(() => {
    if (!latestUsageLimitId) return
    let cancelled = false
    void getAvailableProviders().then(({ installed }) => { if (!cancelled) setInstalledProviders(installed.filter((id) => !isLocalEngineId(id))) }).catch(() => {})
    return () => { cancelled = true }
  }, [latestUsageLimitId])
  const continueWithProvider = useCallback(async (provider: string, prompt: string) => {
    // The new provider's fresh session is seeded with the persisted history as data (agent-context-resolver).
    await setProvider(provider)
    await send(prompt)
  }, [setProvider, send])
  // Execution-log modal (opened from the activity chip). While streaming it
  // shows the LIVE turn's tools; after settle it keeps showing the finished
  // turn's activity (turnTools) so an open modal never blanks at agent_done.
  const [activityOpen, setActivityOpen] = useState(false)
  const [queueEditRequest, setQueueEditRequest] = useState<{ conversationId: string; queueId: string; revision: number }>()
  const scrollRef = useRef<HTMLDivElement>(null)

  // Spec reference chips resolve against the CONVERSATION's pinned project (it
  // may differ from the active one). Home/app-global missions have no pin, so
  // refs stay plain text there (a bare `#N` is only resolvable against a
  // concrete project).
  const { openRef } = useAgentRefActions()
  const refsProjectId = active?.pinned_project_id ?? null
  const [attachmentById, setAttachmentById] = useState<Map<string, AgentAttachment>>(new Map())
  const messageAttachmentIds = useMemo(() => {
    const ids = new Set<string>()
    for (const message of messages) {
      for (const id of message.attachment_ids ?? []) ids.add(id)
    }
    for (const message of queuedMessages) for (const id of message.attachmentIds ?? []) ids.add(id)
    return [...ids].sort()
  }, [messages, queuedMessages])
  const messageAttachmentKey = messageAttachmentIds.join('\0')
  useEffect(() => {
    const ids = messageAttachmentKey ? messageAttachmentKey.split('\0') : []
    if (!active?.id || ids.length === 0) {
      setAttachmentById(new Map())
      return
    }
    let cancelled = false
    const wanted = new Set(ids)
    listAgentAttachments(active.id)
      .then((attachments) => {
        if (cancelled) return
        setAttachmentById(new Map(attachments.filter((att) => wanted.has(att.id)).map((att) => [att.id, att])))
      })
      .catch(() => {
        if (!cancelled) setAttachmentById(new Map())
      })
    return () => {
      cancelled = true
    }
  }, [active?.id, messageAttachmentKey])
  const onOpenRef = useMemo(
    () =>
      refsProjectId
        ? (ref: AgentRefTarget) => { void openRef(refsProjectId, ref) }
        : undefined,
    [refsProjectId, openRef],
  )
  // Code Rain gets a themed empty-state title.
  const emptyTitle = useActiveTheme().id === 'code-rain' ? t('emptyTitleCodeRain') : t('emptyTitle')

  // Core sessions: sub-agents anchor under the message of the turn that launched
  // them; the rest (turn still in flight) render in the live area.
  const session = useMissionSession(active?.id)
  const { stopSubagents, dismissNotice } = useMissionSessions()
  const anchoredTurnIds = useMemo(() => new Set(messages.map((m) => m.core_turn_id).filter((id): id is string => !!id)), [messages])
  // Launches stay where they happened; only the in-flight turn's agents ride the live area.
  // Anchors are messages rendered as bubbles (system rows and briefings render elsewhere).
  const placement = useMemo(() => placeUnanchoredSubagents(
    unanchoredSubagents(session, anchoredTurnIds),
    messages.filter((m) => m.role !== 'system' && !automaticTurnKey(m)),
    isStreaming,
  ), [session, anchoredTurnIds, messages, isStreaming])
  const liveSubagentCards = placement.live
  const stopMissionAgents = async (ids?: string[]) => { if (active) await stopSubagents(active.id, ids) }
  const relaunchSubagent = (node: AgentSubagent) => {
    if (!active) return
    writeComposerDraft(active.id, t('subagents.relaunchDraft', { description: node.description }), [])
  }
  const subagentCard = (nodes: AgentSubagent[], key: string) => active && nodes.length > 0 ? (
    <AgentSubagentsCard key={key} conversationId={active.id} subagents={nodes} liveEvents={session?.liveEvents ?? {}} onStop={elsewhere ? undefined : stopMissionAgents} onRelaunch={elsewhere ? undefined : relaunchSubagent} />
  ) : null

  // Stick-to-bottom: only auto-scroll while the user is already near the bottom.
  const savedScroll = active ? readMissionScroll(active.id) : null
  const pinnedRef = useRef(savedScroll?.atBottom ?? true)
  // Rendered mirror of pinnedRef (scrolled up ⇒ the jump-to-latest pill can show)
  // and whether something arrived below the fold since the user scrolled away.
  const [detached, setDetached] = useState(!(savedScroll?.atBottom ?? true))
  // Windowed first paint: only the newest rows mount at once, the rest backfills
  // in a transition. A mission reopened mid-history needs the full height to
  // restore its scroll position, so it renders everything straight away.
  const [backfilled, setBackfilled] = useState(() => !(savedScroll?.atBottom ?? true))
  // Decided once, when the transcript first arrives: rows added later never hide older ones.
  const windowedRef = useRef<boolean | null>(null)
  if (windowedRef.current === null && messages.length > 0) windowedRef.current = messages.length > INITIAL_ROWS
  // A very long mission renders virtualised (only rows near the viewport mount),
  // and stays so once it crossed the line: no windowing or backfill there.
  const virtualRef = useRef(false)
  if (!virtualRef.current && messages.length > VIRTUALIZE_AFTER_ROWS) virtualRef.current = true
  const virtualized = virtualRef.current
  // The rows the virtual list holds: silent bookkeeping rows take no slot.
  const virtualIndex = useMemo(() => {
    if (!virtualized) return [] as number[]
    const index: number[] = []
    for (let i = 0; i < messages.length; i++) if (showsAsRow(messages[i])) index.push(i)
    return index
  }, [virtualized, messages])
  const windowed = !virtualized && windowedRef.current === true && !backfilled
  const windowStart = windowed ? messages.length - INITIAL_ROWS : 0
  const backfillAnchor = useRef<{ height: number; top: number } | null>(null)
  useEffect(() => {
    if (!windowed) return
    const frame = requestAnimationFrame(() => {
      const el = scrollRef.current
      backfillAnchor.current = el ? { height: el.scrollHeight, top: el.scrollTop } : null
      startTransition(() => setBackfilled(true))
    })
    return () => cancelAnimationFrame(frame)
  }, [windowed])
  // Older rows mount ABOVE the viewport: keep the distance to the bottom unchanged.
  useLayoutEffect(() => {
    const el = scrollRef.current
    const anchor = backfillAnchor.current
    if (!el || !anchor || !backfilled) return
    backfillAnchor.current = null
    el.scrollTop = anchor.top + (el.scrollHeight - anchor.height)
  }, [backfilled])
  // Decided once per opening: a mission reopened mid-history keeps every row
  // fully laid out. WebKit does not scroll-anchor around content-visibility rows
  // that are still estimated, so a restored pixel offset would land on the wrong row.
  const [skipContentVisibility] = useState(() => !!savedScroll && !savedScroll.atBottom)
  const [unseen, setUnseen] = useState(false)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && savedScroll) el.scrollTop = savedScroll.atBottom ? el.scrollHeight : savedScroll.top
    // Late layout (the run strip mounting, sub-agent cards, markdown images)
    // must not leave a mission that opened at the bottom a few pixels short.
    let frame = 0
    let observer: ResizeObserver | null = null
    let settle: ReturnType<typeof setTimeout> | null = null
    if (el && (savedScroll?.atBottom ?? true)) {
      const toBottom = (): void => { if (pinnedRef.current) el.scrollTop = el.scrollHeight }
      frame = requestAnimationFrame(toBottom)
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(toBottom)
        observer.observe(el)
        for (const child of Array.from(el.children)) observer.observe(child)
        settle = setTimeout(() => { observer?.disconnect(); observer = null }, 500)
      }
    }
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      if (settle) clearTimeout(settle)
      if (el && active) saveMissionScroll(active.id, { top: el.scrollTop, atBottom: pinnedRef.current })
    }
  }, [active?.id])
  // The transcript arrives after the first paint: a mission saved mid-history
  // restores its scroll position once its rows exist.
  const restoredRows = useRef(false)
  useLayoutEffect(() => {
    if (restoredRows.current || messages.length === 0) return
    restoredRows.current = true
    const el = scrollRef.current
    if (el && savedScroll && !savedScroll.atBottom) el.scrollTop = savedScroll.top
    else if (el && pinnedRef.current) el.scrollTop = el.scrollHeight
  }, [messages.length])
  const onMessagesScroll = () => {
    const el = scrollRef.current
    if (!el) return
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    setDetached(!pinnedRef.current)
    if (pinnedRef.current) setUnseen(false)
    if (active) saveMissionScroll(active.id, { top: el.scrollTop, atBottom: pinnedRef.current })
  }
  const contentMounted = useRef(false)
  // Something grew below the fold (a row, the streaming tail, a chip): follow it
  // when the person is at the bottom, else flag it on the jump pill.
  const onContentGrew = useCallback(() => {
    if (!contentMounted.current) {
      contentMounted.current = true
      if (!pinnedRef.current) return
    }
    if (!pinnedRef.current) {
      setUnseen(true)
      return
    }
    scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight, behavior: 'auto' })
  }, [])
  // What an agent says on another computer comes written, and its row goes on growing until the turn ends, whatever is noted after it.
  const lastSaid = messages.find(({ id }) => id === latestAssistantId)?.content
  // Before it is painted: the browser keeps in place what is being read, and that scroll of its own would be taken for the person's.
  useLayoutEffect(onContentGrew, [onContentGrew, messages.length, lastSaid, queuedMessages.length, liveSubagentCards.length, session?.notices.length])
  // The person's own new message (sent, or queued behind a running turn) always brings the thread
  // to the bottom, even when they had scrolled up to read: they must see what they just said.
  // What they wrote on another computer is not: it comes while they read, or right after they go on here.
  const ownRef = useRef<{ conversation?: string; last?: string | null; queued: number }>({ queued: 0 })
  const hereSince = useRef(0)
  const wasElsewhere = useRef(elsewhere)
  useEffect(() => {
    if (wasElsewhere.current && !elsewhere) hereSince.current = Date.now()
    wasElsewhere.current = elsewhere
  }, [elsewhere])
  useEffect(() => {
    const last = messages[messages.length - 1]
    const own = last?.role === 'user' && !elsewhere && !(parseTimestampMs(last.created_at) < hereSince.current) ? last.id : null
    const seen = ownRef.current
    const sameConversation = seen.conversation === active?.id
    ownRef.current = { conversation: active?.id, last: own ?? (sameConversation ? seen.last : null), queued: queuedMessages.length }
    if (!sameConversation) return
    if (!((own && own !== seen.last) || queuedMessages.length > seen.queued)) return
    const el = scrollRef.current
    if (!el) return
    pinnedRef.current = true
    setDetached(false)
    setUnseen(false)
    el.scrollTo?.({ top: el.scrollHeight, behavior: 'auto' })
    if (!el.scrollTo) el.scrollTop = el.scrollHeight
  }, [messages, queuedMessages.length, active?.id, elsewhere])
  const jumpToLatest = () => {
    const el = scrollRef.current
    if (!el) return
    pinnedRef.current = true
    setDetached(false)
    setUnseen(false)
    el.scrollTo?.({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' })
    if (!el.scrollTo) el.scrollTop = el.scrollHeight
  }
  const showJumpPill = detached && (isStreaming || unseen)

  // Screen readers hear the turn boundaries, never every streamed frame.
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const wasStreamingRef = useRef(isStreaming)
  useEffect(() => {
    const was = wasStreamingRef.current
    wasStreamingRef.current = isStreaming
    if (isStreaming && !was) setLiveAnnouncement(t('conversation.agentWorking'))
    else if (!isStreaming && was && committedMessages[committedMessages.length - 1]?.role === 'assistant') setLiveAnnouncement(t('conversation.agentReplied'))
  }, [isStreaming, committedMessages, t])

  // Alt+1…9 answers the newest message's suggested replies (the numbered
  // chips) while the composer is empty — same gating as the chips themselves.
  const lastMessage = messages[messages.length - 1]
  const pickableOptions = useMemo(() => {
    if (elsewhere || !lastMessage || lastMessage.source_message_id || lastMessage.role !== 'assistant') return null
    const content = isLocalEngineId(active?.provider) ? promoteAgentProtocolFences(lastMessage.content) : lastMessage.content
    return extractAgentOptions(content).options ?? null
  }, [lastMessage, active?.provider, elsewhere])

  // ⌥1–9 picks one of the agent's reply options when the composer is empty.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
      const options = pickableOptions
      const canPick = !!options && (!isStreaming || !!conversationMode?.interruptWhileBusy)
      const draftEmpty = !active || !(composerDrafts.get(active.id) ?? '').trim()
      const option = canPick && draftEmpty ? options[Number(e.code.slice(5)) - 1] : undefined
      if (option === undefined) return
      e.preventDefault()
      e.stopPropagation()
      pickRef.current(option)
    }
  }

  // The mission extension's mode of this conversation (its Spec being built): surface attributes, steering while busy.
  const conversationMode = useMissionConversationMode(active?.id ?? null, refsProjectId)
  // One stable handler for every row (rows are memoised): reads the latest state.
  const pickRef = useRef<(option: string) => void>(() => {})
  // The same option picked again within seconds is one answer (the server dedupes too).
  const lastPickRef = useRef<{ conversationId: string | null; option: string; at: number } | null>(null)
  pickRef.current = (option) => {
    const now = Date.now()
    const last = lastPickRef.current
    if (last && last.option === option && last.conversationId === (active?.id ?? null) && now - last.at < REPEATED_PICK_MS) return
    lastPickRef.current = { conversationId: active?.id ?? null, option, at: now }
    // Busy in a mode that steers: the answer reaches the running turn at its next step (nothing is cut).
    void send(option, isStreaming && conversationMode?.interruptWhileBusy ? { deliveryMode: 'steer' } : undefined)
  }
  const onPickOption = useCallback((option: string) => pickRef.current(option), [])

  // One transcript row (the plain and the virtualised list render the same rows).
  // `i` is the row's index in `messages`.
  const renderRow = (m: AgentMessageRow, i: number) => {
    const row = (() => {
      // `system` rows are app-authored records, not chat bubbles. Some render
      // as an inline card or line; others are pure bookkeeping and render as
      // nothing at all. Anything unrecognised (a new kind, or a card of a
      // mission from before Specs) is defensively skipped instead of leaking
      // raw JSON, with a one-shot warn so a NEW kind is noticed.
      if (m.role === 'system') {
        if (isSilentSystemRow(m.content)) return null
        // tapflow: a run of the app's own tests (XCTest, Gradle, Flutter, Jest).
        const mobileTests = parseMobileTestsRow(m.content)
        if (mobileTests) return <AgentMobileTestsCard key={m.id} row={mobileTests} />
        // An external MCP client's change (mission-journal): one event line.
        const mcpAction = parseMcpActionRow(m.content)
        if (mcpAction) return <AgentMcpActionLine key={m.id} row={mcpAction} />
        // The provider could not be reached: the card while the mission waits for the network.
        const networkLost = parseNetworkWaitRow(m.content)
        if (networkLost?.status === 'lost') return <MissionNetworkWaitCard key={m.id} row={networkLost} conversationId={m.conversation_id} latest={!elsewhere && latestLostIds.has(m.id)} />
        // The mission healed or continued on its own: one quiet line, only when it happened.
        const health = parseMissionHealthRow(m.content)
        if (health) return <AgentMissionHealthLine key={m.id} row={health} />
        // A tool call the in-turn agent policy blocked.
        const policyDenial = parsePolicyDeniedRow(m.content)
        if (policyDenial) return <PolicyDeniedNotice key={m.id} denial={policyDenial} className="my-1" />
        // Continued in a fresh session at a step boundary (automatic renewal): one quiet line.
        const sessionHandoff = parseSessionHandoffRow(m.content)
        if (sessionHandoff) return <AgentSessionHandoffLine key={m.id} row={sessionHandoff} />
        // Start fresh with a summary: what the new provider session knows.
        const sessionSummary = parseSessionSummaryRow(m.content)
        if (sessionSummary) return <AgentSessionSummaryCard key={m.id} row={sessionSummary} />
        // provider-quota: the turn stopped at the provider's usage limit.
        const usageLimit = parseUsageLimitRow(m.content)
        if (usageLimit) return <MissionUsageLimitCard key={m.id} row={usageLimit} conversationId={m.conversation_id} latest={m.id === latestUsageLimitId} installedProviders={installedProviders} onContinueWith={continueWithProvider} />
        if (!warnedSystemRows.has(m.id)) {
          warnedSystemRows.add(m.id)
          console.warn(`[agent-chat] skipping unrenderable system message ${m.id}`)
        }
        return null
      }
      // A turn Specrails sent on its own (the supervisor of a rail, a mission continuing
      // after an outage): a muted collapsible chip, never a bubble.
      if (automaticTurnKey(m)) return <AgentAutomaticTurn key={m.id} content={m.content} contextRefs={m.context_refs} />
      // Add project ▸ Talk it through in a mission: the app-written invitation is a welcome card.
      if (isMissionOpening(m)) return <MissionOpeningCard key={m.id} waiting={!elsewhere && i === messages.length - 1} />
      const turnSubagents = m.role === 'assistant' ? subagentsForTurn(session, m.core_turn_id) : []
      const continuation = m.role === 'assistant' && (m.turn_origin === 'subagent' || m.turn_origin === 'system') ? m.turn_origin : null
      return (
        <div key={m.id} className={!virtualized && !skipContentVisibility && i < messages.length - RECENT_ROWS_FULL_RENDER ? 'space-y-1 [content-visibility:auto] [contain-intrinsic-size:auto_120px]' : 'space-y-1'}>
        {continuation && <AgentTurnOriginLabel origin={continuation} />}
        {m.role === 'assistant' && <SettledTurnTools messageId={m.id} />}
        <MemoAgentMessage
          role={m.role}
          content={m.content}
          messageId={m.id}
          intents={m.intents ?? null}
          tolerantFences={isLocalEngineId(active?.provider)}
          createdAt={m.created_at}
          // Option chips are clickable only on the newest settled message: a
          // streaming turn suppresses them everywhere, except in a mode that
          // steers while busy, where a pick reaches the running turn.
          isLast={!elsewhere && (!isStreaming || !!conversationMode?.interruptWhileBusy) && i === messages.length - 1}
          isLatest={i === messages.length - 1}
          // Only the newest rows act on "a turn is in flight" (the cards of a message):
          // older rows keep a constant prop so a turn starting or ending does not
          // re-render (re-parse) the whole transcript.
          isStreaming={isStreaming && (i >= messages.length - RECENT_STREAMING_AWARE_ROWS || m.id === latestAssistantId)}
          onPickOption={onPickOption}
          refsProjectId={refsProjectId}
          onOpenRef={onOpenRef}
          contextRefs={m.context_refs}
          deliveryStatus={m.delivery_status}
          deliveryReceipt={m.delivery_receipt}
          viaMcp={m.surface === 'mcp'}
          sentFrom={m.by_order}
          conversationId={m.conversation_id}
          attachments={(m.attachment_ids ?? []).map((id) => attachmentById.get(id)).filter((att): att is AgentAttachment => !!att)}
          remoteFiles={m.remote_files}
          elsewhere={elsewhere}
        />
        {subagentCard(turnSubagents, `subagents:${m.id}`)}
        {(placement.afterMessage.get(m.id) ?? []).map((group, index) => subagentCard(group, `subagents:${m.id}:${index}`))}
        </div>
      )
    })()
    const newHere = m.id === newSinceAway
    if (row === null) return newHere ? <NewSinceAwayDivider key={`new:${m.id}`} /> : null
    // These IDs belong to client-only rows until the server supplies a
    // persisted message boundary (optimistic input, fallback tail or error).
    const selectionId = m.id.startsWith('local-') || m.id.startsWith('err-') ? undefined : m.id
    return <div key={m.id} data-mission-message={selectionId}>
      {newHere && <NewSinceAwayDivider />}
      {m.source_message_id && m.role !== 'user'
        ? <fieldset disabled className="min-w-0" aria-label={t('selection.inherited')}>{row}</fieldset>
        : row}
    </div>
  }

  const inline = variant === 'inline'
  // The inline surface caps the conversation column so it reads as a centered
  // thread on wide screens; the floating panel fills its own frame.
  // `overflow-clip`, not `overflow-hidden`: a hidden overflow is still a scroll
  // container, so focusing or revealing something inside the Spec panel scrolled
  // the whole column up and left a blank band under the composer.
  const threadClass = inline
    ? 'mx-auto flex w-full max-w-[992px] min-h-0 flex-1 flex-col overflow-clip'
    : 'flex min-h-0 flex-1 flex-col overflow-clip'

  return (
    <div className="flex h-full min-h-0 flex-col overflow-clip" onKeyDown={onKeyDown} data-mission-surface {...conversationMode?.attributes}>
      {providersReady === false && (
        <div className="flex items-start gap-2 border-b border-border/50 bg-accent-warning/10 px-3 py-2 text-xs text-foreground">
          <PackageOpen className="mt-0.5 h-4 w-4 shrink-0 text-accent-warning" />
          <div className="flex-1">
            <p className="font-medium">{t('noProvider.title')}</p>
            <p className="mt-0.5 text-muted-foreground">{t('noProvider.body')}</p>
          </div>
        </div>
      )}
      {providersReady !== false && !mcpEnabled && (
        <div className="flex items-center gap-2 border-b border-border/50 bg-accent-warning/10 px-3 py-2 text-xs text-foreground">
          <ShieldAlert className="h-4 w-4 shrink-0 text-accent-warning" />
          <span className="flex-1">{t('degraded.body')}</span>
          <button type="button" onClick={() => void enableMcpServer()} disabled={enablingMcp} className="rounded-md bg-accent-primary px-2 py-1 text-label text-background hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50 disabled:cursor-not-allowed disabled:opacity-60">
            {enablingMcp ? t('degraded.enabling') : t('degraded.enable')}
          </button>
        </div>
      )}

      {/* Agent-Mode conversation title bar: breadcrumb (project path / title) +
          ⋮ overflow menu (Rename, Copy …). Inline surface only — the floating
          panel carries its own header chrome. Self-hides when no active thread. */}
      {inline && active && <AgentConversationHeader />}

      <div className={threadClass}>
        {home ? (
          // A mission nobody has written in yet reads as the new-mission screen (one
          // piece, MissionHome): greeting for its project, the composer with its
          // project selector, the starters. The card morphs into the dock on send.
          <div className="relative flex min-h-0 flex-1 justify-center overflow-y-auto px-4" data-testid="mission-home-unstarted">
            <motion.div
              layoutId={composerLayoutId}
              transition={{ layout: { type: 'spring', stiffness: 350, damping: 34 } }}
              className="my-auto w-full max-w-[960px] py-4"
              data-agent-empty-composer
            >
              <MissionHome draftKey={active!.id} projectId={active!.pinned_project_id} />
            </motion.div>
          </div>
        ) : <>
        {/* Inline: the thread eases in once while the composer card morphs into
            place below — conversation switches keep it mounted (no re-fade). */}
        <div className="relative flex min-h-0 flex-1 flex-col">
        {active?.forkSource && <p className="shrink-0 border-b border-border/40 px-4 py-2 text-xs text-muted-foreground" data-testid="mission-fork-origin">
          {t('selection.origin', { title: active.forkSource.title || t('untitled') })}
        </p>}
        <MissionSelectionMenu>
        <motion.div
          ref={scrollRef}
          onScroll={onMessagesScroll}
          initial={inline ? { opacity: 0, y: 8 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          role="log"
          aria-label={t('conversation.ariaLabel')}
          // Virtualised rows mount while scrolling: those are not news, and neither is what is written on
          // another computer. The polite status says the turn boundaries.
          aria-live={virtualized || elsewhere ? 'off' : undefined}
          aria-relevant="additions"
          className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4"
        >
          {committedMessages.length === 0 && !isStreaming && (
            <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground">
              <MessagesSquare className="mb-2 h-8 w-8 text-accent-primary" />
              {elsewhere ? <p className="max-w-[280px] text-sm">{t('conversation.emptyElsewhere')}</p> : <>
              <p className="text-sm font-medium text-muted-foreground">{emptyTitle}</p>
              <p className="mt-1 max-w-[280px] text-xs">{t('emptyHint')}</p>
              </>}
            </div>
          )}
          {virtualized
            ? <MissionVirtualTranscript count={virtualIndex.length} rowKey={(index) => messages[virtualIndex[index]]?.id ?? `row-${index}`}
                renderRow={(index) => renderRow(messages[virtualIndex[index]], virtualIndex[index])} scrollRef={scrollRef} pinnedRef={pinnedRef} />
            : messages.slice(windowStart).map((m, offset) => renderRow(m, windowStart + offset))}
          <LiveTail
            tolerantFences={isLocalEngineId(active?.provider)}
            agentDescription={[...liveSubagentCards].reverse().find((node) => node.phase === 'running')?.description ?? null}
            onOpenActivity={() => setActivityOpen(true)}
            onGrew={onContentGrew}
            committedLastId={committedMessages[committedMessages.length - 1]?.id}
            renderedLastId={messages[messages.length - 1]?.id}
          />
          {subagentCard(liveSubagentCards, 'subagents:live')}
          {session?.backgroundTurn && !isStreaming && !elsewhere && <AgentBackgroundTurn turn={session.backgroundTurn} />}
          {active && !elsewhere && session && session.notices.length > 0 && (
            <AgentSessionNotices notices={session.notices} onDismiss={(noticeId) => dismissNotice(active.id, noticeId)} />
          )}
          {session?.deferredChanges && !elsewhere && (
            <AgentDeferredChangeNotice onApplyNow={() => stopMissionAgents()} />
          )}
          {/* Messages parked behind the in-flight turn — dimmed user-style chips
              pinned below the stream; each becomes a real bubble on dequeue. */}
          {queuedMessages.length > 0 && (
            <div className="space-y-2" data-testid="agent-queued-messages">
              {queuedMessages.map((q) => (
                <AgentQueuedMessage key={`${active?.id}:${q.queueId}`} item={q} conversationId={active?.id}
                  onEdit={(queueId) => { if (active) setQueueEditRequest((previous) => ({ conversationId: active.id, queueId, revision: (previous?.revision ?? 0) + 1 })) }}
                  attachments={(q.attachmentIds ?? []).map((id) => attachmentById.get(id)).filter((att): att is AgentAttachment => !!att)} />
              ))}
            </div>
          )}
        </motion.div>
        </MissionSelectionMenu>
        <div className="sr-only" role="status" aria-live="polite" data-testid="agent-conversation-live">{liveAnnouncement}</div>
        <AnimatePresence>
          {showJumpPill && (
            <motion.button
              key="jump-to-latest"
              type="button"
              onClick={jumpToLatest}
              data-testid="agent-jump-to-latest"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className="absolute bottom-2 left-1/2 z-10 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 text-label text-foreground shadow-md shadow-black/10 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden />
              {t('conversation.newMessages')}
            </motion.button>
          )}
        </AnimatePresence>
        </div>

        {/* The run strip: the ONE live view of what this mission builds (its
            Spec, its plan). Its panel opens the run's full card above it, over
            the conversation. */}
        <AnimatePresence initial={false}>
          {active && (
            <motion.div
              key="mission-run-strip"
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 6 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="shrink-0"
            >
              <AgentRunStrip conversationId={active.id} projectId={refsProjectId} inline={inline} />
            </motion.div>
          )}
        </AnimatePresence>

        {inline ? (
          // Docked composer card — same visual language as the EMPTY hero card
          // (a single flat surface) and the morph target
          // of its shared `layoutId`.
          <div className="shrink-0 px-4 pb-4">
            <motion.div
              layoutId={composerLayoutId}
              transition={{ layout: { type: 'spring', stiffness: 350, damping: 34 } }}
              className="relative mx-auto w-full max-w-[960px]"
              data-testid="agent-composer-dock"
            >
              <AgentComposer autoFocus={split.composerFocusId === active?.id} queueEditRequest={queueEditRequest} focusShortcut lost={elsewhere && wasHere.current} />
            </motion.div>
          </div>
        ) : (
          <div className="relative shrink-0 border-t border-border/50 bg-surface/30 p-3" data-testid="agent-composer-dock">
            {/* Kanban floating panel: the project selector lives in the panel
                HEADER (next to the Agent title), so the composer hides its own. */}
            <AgentComposer autoFocus={split.composerFocusId === active?.id} hideProjectSelector queueEditRequest={queueEditRequest} lost={elsewhere && wasHere.current} />
          </div>
        )}
        </>}
      </div>

      {/* Activity chip clicked: the turn's execution log (tool calls with
          input/output previews + copy affordances). Same z-[65] portal tier. */}
      {activityOpen && <ActivityLog onClose={() => setActivityOpen(false)} />}
    </div>
  )
}
