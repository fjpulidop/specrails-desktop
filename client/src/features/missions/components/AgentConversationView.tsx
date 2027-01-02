import { MissionCommandProvider } from '../context/MissionCommandContext'
import { useMissionSplitViews, useMissionPaneLayoutId } from '../context/MissionSplitViewsContext'
import { useMissionWindows } from '../context/MissionWindowsContext'
import { isLocalEngineId } from '../../providers/lib/provider-capabilities'
import { useMissionViewRevision } from '../lib/mission-view-state'
import { ExternalLink, ShieldAlert } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, AnimatePresence } from 'motion/react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { useAgentChat } from '../context/AgentChatContext'
import { useIsStreaming, useLiveStore } from '../hooks/useAgentLive'
import { AgentComposer } from './AgentComposer'
import { AgentRunStrip } from './AgentRunStrip'
import { AgentConversationHeader } from './AgentConversationHeader'
import { MissionTerminalTabs } from './MissionTerminalTabs'
import { composerDrafts } from '../lib/agent-composer-drafts'
import { extractAgentOptions } from './agent-options'
import { promoteAgentProtocolFences } from './agent-fence-promotion'
import { useMissionConversationMode, useMissionExtensions } from '../context/MissionExtensionsContext'
import { lastToRead } from '../lib/transcript-list'
import { isAnsweredSince } from '../lib/mission-input'
import { isUnstartedMission } from '../lib/mission-unstarted'
import { MissionAnnouncements } from './MissionAnnouncements'
import { MissionHome } from './MissionHome'
import { MissionTranscript } from './MissionTranscript'
import { NoProviderNotice } from './NoProviderNotice'
import { notifyError } from '../../../lib/notify-error'

/** A second pick of the same option within this window is the same answer (a double tap). */
const REPEATED_PICK_MS = 10_000

/**
 * Shared inner conversation UI — banners + the conversation (MissionTranscript) +
 * composer — consumed by BOTH the floating `AgentChatPanel` (variant='floating')
 * and the inline `AgentModeSurface` (variant='inline'). Window chrome
 * (drag/resize/maximize) stays in the panel wrapper. Context-driven.
 */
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

function AgentConversationContent({ variant }: { variant: 'floating' | 'inline' }) {
  const composerLayoutId = useMissionPaneLayoutId()
  const split = useMissionSplitViews()
  const reduced = useReducedMotion()
  const { t } = useTranslation('agent')
  const {
    active, messages: committedMessages, mcpEnabled, enablingMcp, enableMcpServer, providersReady, send, setProvider,
  } = useAgentChat()
  // Another computer has it: it is read here, and nothing of it runs or is answered here.
  const elsewhere = !!active?.elsewhere
  const { ComposerNote } = useMissionExtensions()
  const wasHere = useRef(false)
  if (active && !elsewhere) wasHere.current = true
  const isStreaming = useIsStreaming() && !elsewhere
  const liveStore = useLiveStore()
  const home = variant === 'inline' && !!active && !elsewhere && isUnstartedMission(active, committedMessages.length, isStreaming)
  const continueWithProvider = useCallback(async (provider: string, prompt: string) => {
    // The new provider's fresh session is seeded with the persisted history as data (agent-context-resolver).
    await setProvider(provider)
    // Named like every continuation that the app words: nobody takes it for something the person said.
    await send(prompt, { queueId: `resume-${crypto.randomUUID()}` })
  }, [setProvider, send])
  const [queueEditRequest, setQueueEditRequest] = useState<{ conversationId: string; queueId: string; revision: number }>()
  const onEditQueued = useCallback((queueId: string) => {
    if (active) setQueueEditRequest((previous) => ({ conversationId: active.id, queueId, revision: (previous?.revision ?? 0) + 1 }))
  }, [active])

  // The mission extension's mode of this conversation (its Spec being built): surface attributes, steering while busy.
  const conversationMode = useMissionConversationMode(active?.id ?? null, active?.pinned_project_id ?? null), answeredAt = conversationMode?.answeredAt

  // Alt+1…9 answers the newest message's suggested replies (the numbered
  // chips) while the composer is empty — same gating as the chips themselves.
  const lastMessage = useMemo(() => lastToRead(committedMessages), [committedMessages])
  const pickableOptions = useMemo(() => {
    if (elsewhere || !lastMessage || lastMessage.source_message_id || lastMessage.role !== 'assistant' || isAnsweredSince(lastMessage, answeredAt)) return null
    const content = isLocalEngineId(active?.provider) ? promoteAgentProtocolFences(lastMessage.content) : lastMessage.content
    return extractAgentOptions(content).options ?? null
  }, [lastMessage, active?.provider, elsewhere, answeredAt])

  /** The agent runs a turn of its own. */
  const isOnItsOwn = (): boolean => !isStreaming && !!active && !!liveStore?.get(active.id)?.background

  // ⌥1–9 picks one of the agent's reply options when the composer is empty.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
      const options = pickableOptions
      // As the chips: not while its text is still coming out.
      const canPick = !!options && ((!isStreaming && !isOnItsOwn()) || !!conversationMode?.interruptWhileBusy) && liveStore?.textOf(lastMessage!.id) === undefined
      const draftEmpty = !active || !(composerDrafts.get(active.id) ?? '').trim()
      const option = canPick && draftEmpty ? options[Number(e.code.slice(5)) - 1] : undefined
      if (option === undefined) return
      e.preventDefault()
      e.stopPropagation()
      pickRef.current(option, lastMessage!.id)
    }
  }

  // One stable handler for every row (rows are memoised): reads the latest state.
  const pickRef = useRef<(option: string, questionId: string) => void>(() => {})
  // The same answer to the same question within seconds is one (the server dedupes too), unless it did not go.
  const lastPickRef = useRef<{ questionId: string; option: string; at: number } | null>(null)
  pickRef.current = (option, questionId) => {
    const now = Date.now()
    const last = lastPickRef.current
    if (last && last.option === option && last.questionId === questionId && now - last.at < REPEATED_PICK_MS) return
    const pick = lastPickRef.current = { questionId, option, at: now }
    const isOwnTurn = isOnItsOwn()
    // Busy in a mode that steers: the answer reaches the running turn at its next step (nothing is cut).
    const isSteering = (isStreaming || isOwnTurn) && conversationMode?.interruptWhileBusy
    void send(option, { questionId, ...(isSteering ? { deliveryMode: 'steer' } : {}), ...(isOwnTurn ? { agentBusy: true } : {}) })
      .then(({ accepted }) => { if (!accepted && lastPickRef.current === pick) lastPickRef.current = null })
  }
  const onPickOption = useCallback((option: string, questionId: string) => pickRef.current(option, questionId), [])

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
      <NoProviderNotice />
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
        <div className="relative flex min-h-0 flex-1 flex-col">
        {active?.forkSource && <p className="shrink-0 border-b border-border/40 px-4 py-2 text-xs text-muted-foreground" data-testid="mission-fork-origin">
          {t('selection.origin', { title: active.forkSource.title || t('untitled') })}
        </p>}
        <MissionTranscript inline={inline} elsewhere={elsewhere} answersWhileBusy={!!conversationMode?.interruptWhileBusy} answeredAt={answeredAt}
          onPickOption={onPickOption} onContinueWith={continueWithProvider} onEditQueued={onEditQueued} />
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
              <AgentRunStrip conversationId={active.id} projectId={active.pinned_project_id ?? null} inline={inline} />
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
              {active && ComposerNote && <ComposerNote conversationId={active.id} />}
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

      <MissionAnnouncements isElsewhere={elsewhere} />
    </div>
  )
}
