import { useMissionPaneClose, useMissionPaneId, useMissionPaneLayoutId } from '../context/MissionSplitViewsContext'
import { MissionSplitLayout } from './MissionSplitLayout'
import { MissionPaneLayoutMenu } from './MissionPaneLayoutMenu'
import { SIDE_PANE_FIT } from '../lib/mission-side-pane'
import { useMissionWindows } from '../context/MissionWindowsContext'
import { useMissionViewRevision } from '../lib/mission-view-state'
import { Suspense, lazy, useEffect, type ReactNode } from 'react'
import { Compass, X } from 'lucide-react'
import { composerDrafts, composerReferenceDrafts, writeComposerDraft, NEW_MISSION_DRAFT_KEY } from '../lib/agent-composer-drafts'
import { useTranslation } from 'react-i18next'
import { motion } from 'motion/react'
import { useAgentChat } from '../context/AgentChatContext'
import { useAgentWorkspace } from '../context/AgentWorkspaceContext'
import { useDesktop } from '../../../hooks/useDesktop'
import { useActiveTheme } from '../../settings/context/ThemeContext'
import { Starfield } from '../../settings/components/theme-effects/Starfield'
import { AgentConversationView } from './AgentConversationView'
import { AgentComposer } from './AgentComposer'
import { MissionHomeHeader } from './MissionHomeHeader'
import { BuilderConversation } from '../../builder/components/project-builder/BuilderConversation'

const AgentModeCodePane = lazy(() =>
  import('./AgentModeCodePane').then((m) => ({ default: m.AgentModeCodePane })),
)
const AgentModeJobsPane = lazy(() =>
  import('./AgentModeJobsPane').then((m) => ({ default: m.AgentModeJobsPane })),
)
const AgentModeSpecsPane = lazy(() =>
  import('./AgentModeSpecsPane').then((m) => ({ default: m.AgentModeSpecsPane })),
)
const AgentModeAnalyticsPane = lazy(() =>
  import('./AgentModeAnalyticsPane').then((m) => ({ default: m.AgentModeAnalyticsPane })),
)
/**
 * The full-screen Agent-Mode center surface. EMPTY (no active conversation) is a
 * centered "Plan, Build" composer card with a soft accent glow; ACTIVE renders
 * the shared conversation view, optionally split with an inline Code pane. Never
 * calls `ensureActive` on mount, so the EMPTY state is reachable.
 */
function EmptyPaneClose() {
  const closePane = useMissionPaneClose()
  const paneId = useMissionPaneId()
  const { t } = useTranslation('agent')
  if (!closePane && !paneId) return null
  return <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
    <MissionPaneLayoutMenu />
    {closePane && <button type="button" aria-label={t('split.close')} title={t('split.close')} onClick={closePane} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-4 w-4" /></button>}
  </div>
}

/**
 * The empty state teaches the composer's three moves (reference, act, plan)
 * and its two shortcuts, in one quiet row under the card. A starter appends
 * its trigger to the new-mission draft and returns focus to the editor, so
 * `@` and `/` open their palette exactly as if typed.
 */
function AgentEmptyStarters() {
  const { t } = useTranslation('agent')
  const insert = (text: string, event: React.MouseEvent<HTMLButtonElement>): void => {
    const draft = composerDrafts.get(NEW_MISSION_DRAFT_KEY) ?? ''
    const next = `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${text}`
    writeComposerDraft(NEW_MISSION_DRAFT_KEY, next, composerReferenceDrafts.get(NEW_MISSION_DRAFT_KEY) ?? [])
    const scope = event.currentTarget.closest('[data-agent-empty-composer]')
    requestAnimationFrame(() => {
      const editor = scope?.querySelector<HTMLElement>('[data-mission-composer] [role="textbox"]')
      if (!editor) return
      editor.focus()
      const selection = editor.ownerDocument.getSelection()
      if (!selection) return
      const range = editor.ownerDocument.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
    })
  }
  const chip = 'u-enter inline-flex h-8 items-center gap-1.5 rounded-control border border-border/60 px-3 text-label text-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary'
  return (
    <div className="mt-3 flex flex-col items-center gap-2" data-testid="agent-empty-starters">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button" className={chip} style={{ animationDelay: '0ms' }} onClick={(e) => insert('@', e)}>
          <span aria-hidden className="font-mono text-accent-primary">@</span>{t('starter.reference')}
        </button>
        <button type="button" className={chip} style={{ animationDelay: '24ms' }} onClick={(e) => insert('/', e)}>
          <span aria-hidden className="font-mono text-accent-highlight">/</span>{t('starter.action')}
        </button>
        <button type="button" className={chip} style={{ animationDelay: '48ms' }} onClick={(e) => insert(t('starter.planSpec'), e)}>
          <Compass className="h-3 w-3 text-accent-intent" aria-hidden />{t('starter.plan')}
        </button>
      </div>
      <p className="text-center text-xs text-muted-foreground">{t('emptyLegend')}</p>
    </div>
  )
}

function ConversationLayout({ splitPane, children }: { splitPane: boolean; children: ReactNode }) {
  return splitPane ? <>{children}</> : <MissionSplitLayout>{children}</MissionSplitLayout>
}

export function AgentModeSurface({ splitPane = false }: { splitPane?: boolean } = {}) {
  const composerLayoutId = useMissionPaneLayoutId()
  const { active, refreshConversations, builderMode } = useAgentChat()
  const { codePaneOpen, jobsPaneOpen, analyticsPaneOpen, specsPaneOpen } = useAgentWorkspace()
  const { activeProjectId } = useDesktop()
  const windows = useMissionWindows()
  const revision = useMissionViewRevision(active?.id ?? '__new-mission__')
  const external = !windows.current && windows.transfers.some(item => item.conversationId === active?.id && item.state === 'detached')
  const activeTheme = useActiveTheme()
  const isGalaxy = activeTheme.id === 'galaxy'

  // Populate the sidebar conversation tree without opening the floating panel.
  useEffect(() => {
    void refreshConversations()
  }, [refreshConversations])

  // The inline Code pane can accompany BOTH the EMPTY composer and an ACTIVE
  // thread — it only needs an active project (its own store is per-conversation,
  // falling back to a Home key when no conversation is open yet).
  // At most one side pane at a time (the context keeps them exclusive; this
  // guards any stale combination in the order jobs → code → analytics → specs).
  const showJobs = jobsPaneOpen && !!activeProjectId && !external
  const showCode = !showJobs && codePaneOpen && !!activeProjectId && !external
  const showAnalytics = !showJobs && !showCode && analyticsPaneOpen && !!activeProjectId && !external
  const showSpecs = !showJobs && !showCode && !showAnalytics && specsPaneOpen && !!activeProjectId && !external

  return (
    <div data-agent-mode-surface className="@container/surface relative z-0 flex h-full w-full overflow-hidden surface-center">
      {isGalaxy && <Starfield />}
      <div data-area="missions" className="area-surface relative flex h-full min-w-[360px] flex-1 flex-col overflow-hidden">
        {/* Radial glow — always mounted so EMPTY⇄ACTIVE crossfades instead of popping. */}
        <motion.div
          aria-hidden
          className="accent-glow pointer-events-none absolute inset-0 z-0"
          animate={{ opacity: active === null ? 1 : 0 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          style={{
            background:
              'radial-gradient(60% 55% at 50% 45%, color-mix(in srgb, var(--color-accent-primary) 13%, transparent), transparent 70%)',
          }}
        />
        <ConversationLayout splitPane={splitPane}>
        {builderMode.active ? (
          // ── BUILDER MODE (reskin): a "new mission" in new-project mode — the
          // MISSION format (centered column, docked composer) with the halo on
          // the composer card itself. The workspace sidebar transforms into
          // the blueprint panel (D4).
          <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
            <BuilderConversation variant="inline" />
          </div>
        ) : active === null ? (
          // ── EMPTY: centered composer card. The card carries the shared
          // `layoutId`, so the first send morphs it down into the docked
          // composer of the conversation view (and New Mission morphs it back).
          <div className="relative z-10 flex h-full w-full justify-center overflow-y-auto px-4">
            <EmptyPaneClose />
            <motion.div
              layoutId={composerLayoutId}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.24,
                ease: [0.16, 1, 0.3, 1],
                layout: { type: 'spring', stiffness: 350, damping: 34 },
              }}
              className="my-auto w-full max-w-[960px] py-4"
              data-agent-empty-composer
            >
              <MissionHomeHeader />
              <AgentComposer autoFocus />
              <AgentEmptyStarters />
            </motion.div>
          </div>
        ) : (
          // ── ACTIVE: conversation thread ──
          <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
            <AgentConversationView variant="inline" />
          </div>
        )}
        </ConversationLayout>
      </div>

      {showJobs && (
        <Suspense fallback={<div className={`w-[480px] border-l border-border ${SIDE_PANE_FIT}`} />}>
          <AgentModeJobsPane projectId={activeProjectId!} />
        </Suspense>
      )}

      {showCode && (
        <Suspense fallback={<div className={`w-[520px] border-l border-border ${SIDE_PANE_FIT}`} />}>
          <AgentModeCodePane key={`${active?.id}:${revision}`} projectId={activeProjectId!} conversationId={active?.id ?? '__home__'} />
        </Suspense>
      )}

      {showAnalytics && (
        <Suspense fallback={<div className={`w-[560px] border-l border-border ${SIDE_PANE_FIT}`} />}>
          <AgentModeAnalyticsPane />
        </Suspense>
      )}

      {showSpecs && (
        <Suspense fallback={<div className={`w-[420px] border-l border-border ${SIDE_PANE_FIT}`} />}>
          <AgentModeSpecsPane key={activeProjectId!} projectId={activeProjectId!} draftKey={active?.id ?? NEW_MISSION_DRAFT_KEY} />
        </Suspense>
      )}

      {/* Browser capture mounts globally in AgentBrowserCaptureHost (App root)
          so the board-mode floating panel can open it too. */}
    </div>
  )
}
