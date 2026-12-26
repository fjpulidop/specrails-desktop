// The conversation itself: one list with what was said and done and what is still open of the turns that run, and under
// it what the agent is doing now and what waits its turn. It follows its end while it grows.
import { memo, startTransition, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, AnimatePresence, useIsPresent } from 'motion/react'
import { ArrowDown, MessagesSquare } from 'lucide-react'
import { PolicyDeniedNotice } from '../../../components/agent-policy/PolicyDeniedNotice'
import { parsePolicyDeniedRow } from '../../../components/agent-policy/policy-denial'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { parseTimestampMs } from '../../../lib/relative-time'
import { cn } from '../../../lib/utils'
import { MissionUsageLimitCard } from '../../provider-quota/components/MissionUsageLimitCard'
import { parseUsageLimitRow } from '../../provider-quota/lib/usage-limit-row'
import { isLocalEngineId } from '../../providers/lib/provider-capabilities'
import { useActiveTheme } from '../../settings/context/ThemeContext'
import { useAgentChat } from '../context/AgentChatContext'
import { useMissionSession, useMissionSessions } from '../context/MissionSessionsContext'
import { useActiveLive, useActiveQueued, useLiveStore, usePieceText } from '../hooks/useAgentLive'
import { useAgentRefActions } from '../hooks/useAgentRefActions'
import { useFocusToComposer } from '../hooks/useFocusToComposer'
import { useFollowEnd } from '../hooks/useFollowEnd'
import { useNewSinceAway } from '../hooks/useNewSinceAway'
import { getAvailableProviders, listAgentAttachments, type AgentAttachment, type AgentMessage as AgentMessageRow, type AgentSubagent } from '../lib/agent-api'
import { writeComposerDraft } from '../lib/agent-composer-drafts'
import type { AgentRefTarget } from '../lib/agent-refs'
import { growRows, moreRows, openRows, type DrawnRows } from '../lib/drawn-rows'
import { EMPTY_LIVE } from '../lib/live-store'
import { placeSubagents } from '../lib/mission-sessions'
import { readMissionRows, saveMissionRows } from '../lib/mission-view-state'
import { latestLostRowIds, parseNetworkWaitRow } from '../lib/network-wait'
import { isToRead, lastToRead, transcriptItems, type TranscriptItem } from '../lib/transcript-list'
import { turnRowOf } from '../lib/turn-work'
import { AgentAutomaticTurn, automaticTurnKey, isFromThePerson, isQueuedByThePerson } from './AgentAutomaticTurn'
import { AgentMcpActionLine, parseMcpActionRow } from './AgentMcpActionLine'
import { AgentMessage } from './AgentMessage'
import { AgentMissionHealthLine, parseMissionHealthRow } from './AgentMissionHealthLine'
import { AgentMobileTestsCard, parseMobileTestsRow } from './AgentMobileTestsCard'
import { AgentQueuedMessage } from './AgentQueuedMessage'
import { AgentSessionHandoffLine, parseSessionHandoffRow } from './AgentSessionHandoffLine'
import { AgentDeferredChangeNotice, AgentSessionNotices, AgentTurnOriginLabel } from './AgentSessionIndicators'
import { AgentSessionSummaryCard, parseSessionSummaryRow } from './AgentSessionSummaryCard'
import { AgentSubagentsCard, launchKey } from './AgentSubagentsCard'
import { MissionNetworkWaitCard } from './MissionNetworkWaitCard'
import { MissionOpeningCard, isMissionOpening } from './MissionOpeningCard'
import { MissionSelectionMenu } from './MissionSelectionMenu'
import { MissionStatusLine } from './MissionStatusLine'
import { MissionVirtualTranscript } from './MissionVirtualTranscript'
import { NewSinceAwayDivider } from './NewSinceAwayDivider'
import { TurnEndLine, TurnWorkLine } from './TurnLines'

const NO_ROWS: AgentMessageRow[] = []
const ALL_ROWS: DrawnRows = { from: 0, isVirtual: false }
/** Pieces of a turn are closer together than two turns, and the work closest to the words that it goes with. */
const GAP: Record<TranscriptItem['gap'], string | undefined> = { none: undefined, work: 'pt-1', piece: 'pt-3', turn: 'pt-5' }

// Foreign/unparseable system rows are skipped (never render raw JSON); warn
// once per row id so a corrupt row doesn't spam on every re-render.
const warnedSystemRows = new Set<string>()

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

/** Something that the agent says: the same element from its first word on. Only it is drawn again while its text comes out. */
const SaidPiece = memo(function SaidPiece({ content, ...props }: AgentMessageProps & { messageId: string }) {
  const growing = usePieceText(props.messageId)
  return <AgentMessage {...props} content={growing ?? content} streaming={growing !== undefined} />
}, sameMessageProps)

function ToEndButton({ newCount, onPress }: { newCount: number; onPress: () => void }) {
  const { t } = useTranslation('agent')
  const button = useRef<HTMLButtonElement>(null)
  useFocusToComposer(button, !useIsPresent())
  const name = newCount > 0 ? undefined : t('conversation.toEnd')
  return (
    <motion.button
      ref={button}
      type="button"
      onClick={onPress}
      data-testid="agent-jump-to-latest"
      aria-label={name}
      title={name}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
      className={cn('absolute bottom-2 right-4 z-10 inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-border/60 bg-card text-label text-foreground shadow-md shadow-black/10 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary', newCount > 0 ? 'px-3' : 'w-8')}
    >
      <ArrowDown className="h-3.5 w-3.5" aria-hidden />
      {newCount > 0 && t('conversation.newMessages', { count: newCount })}
    </motion.button>
  )
}

export interface MissionTranscriptProps {
  inline: boolean
  /** Another computer has it: it is read here, and nothing of it runs or is answered here. */
  elsewhere: boolean
  /** An answer reaches the turn that runs. */
  answersWhileBusy: boolean
  onPickOption: (option: string, messageId: string) => void
  onContinueWith: (provider: string, prompt: string) => Promise<void>
  onEditQueued: (queueId: string) => void
}

export function MissionTranscript({ inline, elsewhere, answersWhileBusy, onPickOption, onContinueWith, onEditQueued }: MissionTranscriptProps) {
  const { t } = useTranslation('agent')
  const isReduced = useReducedMotion()
  const { active, messages: committed } = useAgentChat()
  const id = active?.id
  const store = useLiveStore()
  const here = useActiveLive()
  const live = elsewhere ? EMPTY_LIVE : here
  const { turn, background, waiting, isStreaming, startedAt } = live
  const queued = useActiveQueued()
  useLayoutEffect(() => (store && id && !elsewhere ? store.watch(id) : undefined), [store, id, elsewhere])

  // Opening a mission paints its header, composer and run strip first: its rows come in an interruptible render, so a
  // long history never blocks the switch. Once they are there, nothing stands between a row and the list.
  const isShown = useRef(false)
  const late = useDeferredValue(isShown.current ? NO_ROWS : committed, NO_ROWS)
  const rows = isShown.current ? committed : late
  useLayoutEffect(() => { if (rows.length > 0) isShown.current = true }, [rows])
  const isOpening = rows.length === 0 && committed.length > 0
  const items = useMemo(
    () => (isOpening ? [] : transcriptItems(id ?? '', rows, { ...EMPTY_LIVE, turn, background, waiting, isStreaming, startedAt })),
    [isOpening, id, rows, turn, background, waiting, isStreaming, startedAt],
  )

  const { scrollRef, contentRef, follow, isFollowing, isAway, leftAt } = useFollowEnd(id, items)
  const [known, setKnown] = useState<DrawnRows | null>(null)
  const lengthOf = (index: number): number => items[index]?.row.content.length ?? 0
  const drawn = known ?? (items.length > 0 ? openRows(items.length, leftAt === null ? null : (id && readMissionRows(id)) || ALL_ROWS, lengthOf) : null)
  if (drawn !== known) setKnown(drawn)
  const { from, isVirtual } = drawn ?? ALL_ROWS
  const older = useMemo(() => items.slice(0, isVirtual ? from : 0), [items, isVirtual, from])
  const more = !isVirtual && from > 0 ? moreRows({ from, isVirtual }, lengthOf).from : null
  useEffect(() => {
    if (more === null) return
    const frame = requestAnimationFrame(() => startTransition(() => setKnown({ from: more, isVirtual: false })))
    return () => cancelAnimationFrame(frame)
  }, [more])
  useEffect(() => {
    if (drawn) setKnown(growRows(drawn, items.length, isFollowing))
  }, [drawn, items.length, isFollowing])
  // Older rows mount above what is seen: whoever has gone up already goes on seeing the same.
  const oldest = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const before = oldest.current
    oldest.current = contentRef.current?.firstElementChild as HTMLElement | null
    if (before?.isConnected && oldest.current && before !== oldest.current) follow.addedAbove(before.offsetTop - oldest.current.offsetTop)
  }, [drawn, follow, contentRef])
  useEffect(() => { if (id && drawn) saveMissionRows(id, drawn) }, [id, drawn])

  // What the person has just written, sent or queued behind a running turn, is seen even when they had gone up to read.
  // What they wrote on another computer is not (it comes while they read, or right after they go on here), nor what
  // Specrails says to the agent.
  const own = useRef<{ last: string | null; queued: number } | null>(null)
  const hereSince = useRef(0)
  const wasElsewhere = useRef(elsewhere)
  useLayoutEffect(() => {
    if (wasElsewhere.current && !elsewhere) hereSince.current = Date.now()
    wasElsewhere.current = elsewhere
  }, [elsewhere])
  const ownQueued = queued.filter(isQueuedByThePerson).length
  useLayoutEffect(() => {
    const last = rows[rows.length - 1]
    const isOwn = !!last && isFromThePerson(last) && !elsewhere && !(parseTimestampMs(last.created_at) < hereSince.current)
    const before = own.current
    own.current = { last: isOwn ? last.id : before?.last ?? null, queued: ownQueued }
    if (before && ((isOwn && last.id !== before.last) || ownQueued > before.queued)) follow.follow()
  }, [rows, ownQueued, elsewhere, follow])

  /** The last thing that was there while the end was followed: what comes after it is new for whoever has gone up. */
  const seen = useRef<string | null>(null)
  const newest = items[items.length - 1]?.key ?? null
  if (isFollowing || seen.current === null) seen.current = newest
  const newCount = isAway ? items.slice(items.findIndex(({ key }) => key === seen.current) + 1).filter(({ row }) => row.role !== 'user' && isToRead(row)).length : 0

  // Where the agent started writing while the person was away: the "New" line.
  const newSinceAway = useNewSinceAway(id, rows, isToRead)
  // The network card is live on its outage's last `lost` row only.
  const latestLostIds = useMemo(() => latestLostRowIds(rows), [rows])
  // What can be answered, and the agent's last message.
  const latest = useMemo(() => lastToRead(rows), [rows])
  const latestSaidId = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].role === 'assistant') return rows[i].id
    return null
  }, [rows])
  // provider-quota: only the newest usage-limit card, with nothing the person sent after it, offers actions.
  const latestUsageLimitId = useMemo(() => {
    if (elsewhere) return null
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].role === 'user') return null
      if (rows[i].role === 'system' && parseUsageLimitRow(rows[i].content)) return rows[i].id
    }
    return null
  }, [rows, elsewhere])
  const [installedProviders, setInstalledProviders] = useState<string[]>([])
  useEffect(() => {
    if (!latestUsageLimitId) return
    let cancelled = false
    void getAvailableProviders().then(({ installed }) => { if (!cancelled) setInstalledProviders(installed.filter((provider) => !isLocalEngineId(provider))) }).catch(() => {})
    return () => { cancelled = true }
  }, [latestUsageLimitId])

  // Spec reference chips resolve against the CONVERSATION's pinned project (it
  // may differ from the active one). Home/app-global missions have no pin, so
  // refs stay plain text there (a bare `#N` is only resolvable against a
  // concrete project).
  const { openRef } = useAgentRefActions()
  const refsProjectId = active?.pinned_project_id ?? null
  const onOpenRef = useMemo(() => (refsProjectId ? (ref: AgentRefTarget) => { void openRef(refsProjectId, ref) } : undefined), [refsProjectId, openRef])

  const [attachmentById, setAttachmentById] = useState<Map<string, AgentAttachment>>(new Map())
  const attachmentKey = useMemo(() => {
    const ids = new Set<string>()
    for (const { attachment_ids } of rows) for (const one of attachment_ids ?? []) ids.add(one)
    for (const { attachmentIds } of queued) for (const one of attachmentIds ?? []) ids.add(one)
    return [...ids].sort().join('\0')
  }, [rows, queued])
  useEffect(() => {
    if (!id || !attachmentKey) {
      setAttachmentById(new Map())
      return
    }
    let cancelled = false
    const wanted = new Set(attachmentKey.split('\0'))
    listAgentAttachments(id)
      .then((attachments) => { if (!cancelled) setAttachmentById(new Map(attachments.filter((one) => wanted.has(one.id)).map((one) => [one.id, one]))) })
      .catch(() => { if (!cancelled) setAttachmentById(new Map()) })
    return () => { cancelled = true }
  }, [id, attachmentKey])
  const attachmentsOf = (ids: readonly string[] | undefined): AgentAttachment[] => (ids ?? []).flatMap((one) => attachmentById.get(one) ?? [])

  // Sub-agents are drawn once, under what launched them; at the end while they work for the turn that runs.
  const session = useMissionSession(id)
  const { stopSubagents, dismissNotice } = useMissionSessions()
  const runningTurns = useMemo(() => new Set([turn?.id, background?.id].filter((one): one is string => !!one)), [turn?.id, background?.id])
  const placement = useMemo(() => placeSubagents(session, items.filter(({ row }) => !automaticTurnKey(row)), runningTurns), [session, items, runningTurns])
  const stopAgents = async (ids?: string[]) => { if (id) await stopSubagents(id, ids) }
  const relaunch = (node: AgentSubagent) => {
    if (id) writeComposerDraft(id, t('subagents.relaunchDraft', { description: node.description }), [])
  }
  const subagentCard = (nodes: AgentSubagent[]) => (
    <AgentSubagentsCard key={launchKey(id!, nodes)} conversationId={id!} subagents={nodes} liveEvents={session?.liveEvents ?? {}} onStop={elsewhere ? undefined : stopAgents} onRelaunch={elsewhere ? undefined : relaunch} />
  )

  // System rows are app-authored records, not chat bubbles: a card or a line each. Anything unrecognised (a new kind,
  // or a card of a mission from before Specs) is skipped instead of leaking raw JSON, with a one-shot warn so a NEW
  // kind is noticed.
  const systemRow = ({ key, row, isLive, isOpen }: TranscriptItem): ReactNode => {
    const line = turnRowOf(row)
    if (line?.kind === 'turn-work') {
      const hasAgentsCard = placement.launchedFrom.has(key)
      if (hasAgentsCard && line.calls === line.agents?.calls) return null
      return <TurnWorkLine id={row.id} conversationId={row.conversation_id} work={line} isLive={isLive || isOpen} hasAgentsCard={hasAgentsCard} />
    }
    if (line) return <TurnEndLine end={line} />
    // tapflow: a run of the app's own tests (XCTest, Gradle, Flutter, Jest).
    const mobileTests = parseMobileTestsRow(row.content)
    if (mobileTests) return <AgentMobileTestsCard row={mobileTests} />
    // An external MCP client's change (mission-journal): one event line.
    const mcpAction = parseMcpActionRow(row.content)
    if (mcpAction) return <AgentMcpActionLine row={mcpAction} />
    // The provider could not be reached: the card while the mission waits for the network.
    const networkLost = parseNetworkWaitRow(row.content)
    if (networkLost?.status === 'lost') return <MissionNetworkWaitCard row={networkLost} conversationId={row.conversation_id} latest={!elsewhere && latestLostIds.has(row.id)} />
    // The mission healed or continued on its own: one quiet line, only when it happened.
    const health = parseMissionHealthRow(row.content)
    if (health) return <AgentMissionHealthLine row={health} />
    // A tool call the in-turn agent policy blocked.
    const policyDenial = parsePolicyDeniedRow(row.content)
    if (policyDenial) return <PolicyDeniedNotice denial={policyDenial} className="my-1" />
    // Continued in a fresh session at a step boundary (automatic renewal): one quiet line.
    const sessionHandoff = parseSessionHandoffRow(row.content)
    if (sessionHandoff) return <AgentSessionHandoffLine row={sessionHandoff} />
    // Start fresh with a summary: what the new provider session knows.
    const sessionSummary = parseSessionSummaryRow(row.content)
    if (sessionSummary) return <AgentSessionSummaryCard row={sessionSummary} />
    // provider-quota: the turn stopped at the provider's usage limit.
    const usageLimit = parseUsageLimitRow(row.content)
    if (usageLimit) return <MissionUsageLimitCard row={usageLimit} conversationId={row.conversation_id} latest={row.id === latestUsageLimitId} installedProviders={installedProviders} onContinueWith={onContinueWith} />
    if (!warnedSystemRows.has(row.id)) {
      warnedSystemRows.add(row.id)
      console.warn(`[agent-chat] skipping unrenderable system message ${row.id}`)
    }
    return null
  }

  const messageRow = ({ row, begins, ends }: TranscriptItem, index: number): ReactNode => {
    // A turn Specrails sent on its own (the supervisor of a rail, a mission continuing
    // after an outage): a muted collapsible chip, never a bubble.
    if (automaticTurnKey(row)) return <AgentAutomaticTurn content={row.content} contextRefs={row.context_refs} />
    // Add project ▸ Talk it through in a mission: the app-written invitation is a welcome card.
    if (isMissionOpening(row)) return <MissionOpeningCard waiting={!elsewhere && index === items.length - 1} />
    const isSaid = row.role === 'assistant'
    const continuation = isSaid && begins && (row.turn_origin === 'subagent' || row.turn_origin === 'system') ? row.turn_origin : null
    const Message = isSaid ? SaidPiece : MemoAgentMessage
    return (
      <div className="space-y-1">
        {continuation && <AgentTurnOriginLabel origin={continuation} />}
        <Message
          role={row.role}
          content={row.content}
          messageId={row.id}
          intents={row.intents ?? null}
          tolerantFences={isLocalEngineId(active?.provider)}
          createdAt={row.created_at}
          hasFooter={!isSaid || ends}
          // What the agent asks is answered under the last thing said, when it works no more, not even on its own: it
          // may be about to ask something else. In a mode that steers while busy, also before: a pick reaches the running turn.
          isLast={!elsewhere && ((!isStreaming && !background) || answersWhileBusy) && row === latest}
          isLatest={row === latest}
          isStreaming={isStreaming && row.id === latestSaidId}
          onPickOption={onPickOption}
          refsProjectId={refsProjectId}
          onOpenRef={onOpenRef}
          contextRefs={row.context_refs}
          deliveryStatus={row.delivery_status}
          deliveryReceipt={row.delivery_receipt}
          viaMcp={row.surface === 'mcp'}
          sentFrom={row.by_order}
          conversationId={row.conversation_id}
          attachments={attachmentsOf(row.attachment_ids)}
          remoteFiles={row.remote_files}
          elsewhere={elsewhere}
        />
      </div>
    )
  }

  const renderItem = (item: TranscriptItem, index: number): ReactNode => {
    const { key, row, gap, isOpen } = item
    const content = row.role === 'system' ? systemRow(item) : messageRow(item, index)
    const isNewHere = row.id === newSinceAway
    const agents = placement.under.get(key)
    if (content === null && !isNewHere && !agents) return null
    // These ids are only of this window until the server has the row.
    const selectionId = isOpen || row.id.startsWith('local-') || row.id.startsWith('err-') ? undefined : row.id
    // The card stands in the place of a line that has nothing else to tell.
    return (
      <div key={key} data-row={key} data-mission-message={selectionId} className={GAP[content === null && gap === 'work' ? 'piece' : gap]}>
        {isNewHere && <NewSinceAwayDivider />}
        {row.source_message_id && row.role !== 'user' && !turnRowOf(row)
          ? <fieldset disabled className="min-w-0" aria-label={t('selection.inherited')}>{content}</fieldset>
          : content}
        {agents && <div className={content === null ? undefined : 'pt-3'}>{subagentCard(agents)}</div>}
      </div>
    )
  }

  const status = isOpening ? null : live.status
  const last = items[items.length - 1]
  // Code Rain gets a themed empty-state title.
  const emptyTitle = useActiveTheme().id === 'code-rain' ? t('emptyTitleCodeRain') : t('emptyTitle')

  return (
    <>
      <MissionSelectionMenu>
        <motion.div
          ref={scrollRef}
          // Inline: the thread eases in while the composer card morphs into place below.
          initial={inline ? { opacity: 0, y: 8 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          role="log"
          aria-label={t('conversation.ariaLabel')}
          // What is news is said apart, whole (MissionAnnouncements): here text grows and rows mount while scrolling.
          aria-live="off"
          tabIndex={0}
          // While the end is followed, the browser holds nothing else in its place.
          className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-primary/50', isFollowing && '[overflow-anchor:none]')}
        >
          {committed.length === 0 && items.length === 0 && !isStreaming && (
            <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground">
              <MessagesSquare className="mb-2 h-8 w-8 text-accent-primary" />
              {elsewhere ? <p className="max-w-[280px] text-sm">{t('conversation.emptyElsewhere')}</p> : <>
              <p className="text-sm font-medium text-muted-foreground">{emptyTitle}</p>
              <p className="mt-1 max-w-[280px] text-xs">{t('emptyHint')}</p>
              </>}
            </div>
          )}
          <div ref={contentRef}>
            {isVirtual && id ? <MissionVirtualTranscript key="older" conversationId={id} items={older} renderItem={renderItem} scrollRef={scrollRef} follow={follow} leftAt={leftAt} /> : null}
            {items.slice(from).map((item, offset) => renderItem(item, from + offset))}
            {id && placement.atEnd.map((nodes) => <div key={launchKey(id, nodes)} className="pt-3">{subagentCard(nodes)}</div>)}
            {/* Under the last thing said it stands where its time and actions will be, as tall as they are. */}
            {status && (
              <div className={last?.row.role === 'assistant' && placement.atEnd.length === 0 ? 'pt-1' : 'pt-3'}>
                <MissionStatusLine status={status} since={live.since} />
              </div>
            )}
            {id && !elsewhere && session && session.notices.length > 0 && (
              <div className="pt-5"><AgentSessionNotices notices={session.notices} onDismiss={(noticeId) => dismissNotice(id, noticeId)} /></div>
            )}
            {session?.deferredChanges && !elsewhere && <div className="pt-5"><AgentDeferredChangeNotice onApplyNow={() => stopAgents()} /></div>}
            {/* Messages parked behind the in-flight turn: dimmed user-style chips below what the agent does; each
                becomes a real bubble when its turn comes. What Specrails has for the agent waits as its own line. */}
            {queued.length > 0 && (
              <div className="space-y-2 pt-5" data-testid="agent-queued-messages">
                {queued.map((item) => isQueuedByThePerson(item)
                  ? <AgentQueuedMessage key={item.queueId} item={item} conversationId={id} onEdit={onEditQueued} attachments={attachmentsOf(item.attachmentIds)} />
                  : <div key={item.queueId} className="opacity-70"><AgentAutomaticTurn content={item.text} contextRefs={item.contextRefs} /></div>)}
              </div>
            )}
          </div>
        </motion.div>
      </MissionSelectionMenu>
      <AnimatePresence>
        {/* A way that is short and still is seen; the end of something that grows is not where it was. */}
        {isAway && <ToEndButton key="to-end" newCount={newCount} onPress={() => follow.follow(!isReduced && status === null)} />}
      </AnimatePresence>
    </>
  )
}
