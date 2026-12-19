import { isPluginWindowRoute, openPluginWindow } from './features/plugins/lib/plugin-windows'
import { startProjectMission, startWorkspaceMission } from './features/missions/lib/workspace-mission'
import { notifyError } from './lib/notify-error'
import { isLoopWindowRoute, openLoopWindow } from './features/loops/lib/loop-windows'
import { MotionConfig } from 'motion/react'
import { MissionWindowsProvider } from './features/missions/context/MissionWindowsContext'
import { isMissionWindowRoute } from './features/missions/lib/mission-windows'
import { MissionWindowBindings } from './features/missions/components/MissionWindowBindings'
import { MissionOpenRequests } from './features/missions/components/MissionOpenRequests'
import { MissionWindowSurface } from './features/missions/components/MissionWindowSurface'
import { MissionWindowError } from './features/missions/components/MissionWindowAction'
import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, lazy, Suspense }from 'react'
import { createPortal } from 'react-dom'
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Toaster } from 'sonner'
import { UndoProvider } from './hooks/useUndo'
import { Puzzle, Workflow, Eye } from 'lucide-react'
import { _registerRouteForcer } from './lib/route-memory'
import { OPEN_DOCS_EVENT, type DocsTarget, type OpenDocsDetail } from './lib/docs-events'
import { replayTour } from './lib/onboarding-events'
import { BUDGET_PANEL_PARAM, OPEN_APP_SETTINGS_EVENT, OPEN_BUDGET_PANEL_EVENT, OPEN_PROJECT_SETTINGS_EVENT, PROJECT_SETTINGS_SECTION_PARAM, PROJECT_SETTINGS_SETTING_PARAM, type AppSettingsSection, type OpenAppSettingsDetail, type OpenProjectSettingsDetail } from './lib/app-settings-events'
import { dispatchTerminalSettingsUpdated } from './features/settings/lib/terminal-settings-events'
import { Surface, useNativeWindowHandoff } from './components/ui/surface'
import { TooltipProvider } from './components/ui/tooltip'
import { isSpareSurfaceWindow, prewarmSurfaceWindow, replaySurfaceStorageWrites, surfaceWindowRoute } from './lib/native-surfaces'
import { useShowSurfaceToasts, useTrackSurfaceToasts } from './lib/surface-toasts'
import { listenSurfaceShellRequests } from './lib/surface-shell-requests'
import { SurfaceDocsHost } from './features/docs/components/SurfaceDocsHost'
import { useToastsUsableOverModals } from './lib/toasts-over-modals'
// The shell is static; its content chunk starts loading as soon as the route is known.
import { isAppSettingsSurfaceResult, preloadSurfaceWindowContent, SpareSurfaceWindowContent, SurfaceWindowContent } from './SurfaceWindowContent'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'
import { useKeyboardShortcuts, useCheatsheetState } from './hooks/useKeyboardShortcuts'
import { KeyboardShortcutsCheatsheet } from './components/KeyboardShortcutsCheatsheet'
import { TitleBar } from './components/TitleBar'
import { RailMark } from './components/brand/RailMark'
import { ThemeEffectLayer } from './features/settings/components/theme-effects/ThemeEffectLayer'

// The Board (Kanban mode's landing route) is lazy because Mission mode, the
// default, never renders it. When Kanban is the stored mode its chunk starts
// loading while the shell boots, so the first paint does not wait for it.
const loadDashboardPage = () => import('./features/dashboard/pages/DashboardPage')
if (readStoredUiMode() === 'kanban') void loadDashboardPage().catch(() => {})
const DashboardPage = lazy(loadDashboardPage)
// Settings (project route and app modal) load on first use.
const ProjectSettingsDialog = lazy(() => import('./features/settings/pages/SettingsPage').then(module => ({ default: module.ProjectSettingsDialog })))
const SettingsDialog = lazy(() => import('./features/settings/pages/GlobalSettingsPage'))


// Lazy-loaded pages — never visible at initial render
const JobDetailPage = lazy(() => import('./features/jobs/pages/JobDetailPage'))
const ReviewPacketPage = lazy(() => import('./features/delivery/pages/ReviewPacketPage'))
const JobsPage = lazy(() => import('./features/jobs/pages/JobsPage'))
const AnalyticsPage = lazy(() => import('./features/analytics/pages/AnalyticsPage'))
const ActivityFeedPage = lazy(() => import('./features/analytics/pages/ActivityFeedPage'))
const AgentsPage = lazy(() => import('./features/agents/pages/AgentsPage'))
const CodePage = lazy(() => import('./features/code/pages/CodePage'))
const IntegrationsPage = lazy(() => import('./features/integrations/pages/IntegrationsPage'))
const PluginsPage = lazy(() => import('./features/plugins/pages/PluginsPage'))
const DesktopAnalyticsPage = lazy(() => import('./features/analytics/pages/DesktopAnalyticsPage'))
const DocsPage = lazy(() => import('./features/docs/pages/DocsPage'))
const DocsDialog = lazy(() => import('./features/docs/components/DocsDialog'))
const LoopWindowSurface = lazy(() => import('./features/loops/components/LoopWindowSurface').then(module => ({ default: module.LoopWindowSurface })))
const LoopsPage = lazy(() => import('./features/loops/pages/LoopsPage'))
const LoopBuilderPage = lazy(() => import('./features/loops/pages/LoopBuilderPage'))
const LiveBoardDialog = lazy(() => import('./features/live-board/components/LiveBoardDialog'))
const ReportProblemDialog = lazy(() => import('./features/diagnostics/components/ReportProblemDialog'))
import { ProjectLayout } from './components/ProjectLayout'
import { ProjectErrorBoundary } from './features/projects/components/ProjectErrorBoundary'
import { WelcomeScreen } from './components/WelcomeScreen'
import { useMountOnOpen } from './hooks/useMountOnOpen'
import { GuidedTour } from './features/onboarding/components/GuidedTour'
import { SampleGuide } from './features/onboarding/components/SampleGuide'
import { ArcSidebar } from './components/ArcSidebar'
import { ServerRecoveryBanner } from './features/diagnostics/components/ServerRecoveryBanner'
import { ProjectRightSidebar } from './components/ProjectRightSidebar'
import { AddProjectDialog } from './features/projects/components/AddProjectDialog'
import { SidebarPinProvider, useSidebarPin } from './context/SidebarPinContext'
import { UiModeProvider } from './context/UiModeContext'
import { InterfaceLevelProvider, useInterfaceLevel } from './context/InterfaceLevelContext'
import { readStoredUiMode } from './lib/ui-mode-storage'
import { CommandPalette } from './components/CommandPalette'
import { SharedWebSocketProvider } from './hooks/useSharedWebSocket'
import { DesktopProvider, useDesktop, projectProviders } from './hooks/useDesktop'
import { SpecGenTrackerProvider } from './features/specs/hooks/useSpecGenTracker'
import { ContractRefineTrackerProvider } from './features/specs/hooks/useContractRefineTracker'
import { SmashTrackerProvider } from './features/specs/context/SmashTrackerContext'
import { useOsNotifications } from './hooks/useOsNotifications'
import { useAttentionReturn } from './hooks/useAttentionReturn'
import { useMissionReplyNotifications } from './features/missions/hooks/useMissionReplyNotifications'
import { useDesktopUpdateNotifier } from './hooks/useDesktopUpdateNotifier'
import { useDesktopUpdateRemote } from './hooks/useDesktopUpdateRemote'
import { useTrayLabels } from './hooks/useTrayLabels'
import { useSuppressNativeContextMenu } from './hooks/useSuppressNativeContextMenu'
import { WS_URL } from './lib/ws-url'
import { hasRightSidebar, isGlobalRoute } from './lib/sidebar-layout'
import { TerminalsProvider, useTerminals, useProjectTerminals } from './features/terminals/context/TerminalsContext'
import { usePipeline } from './features/jobs/hooks/usePipeline'
import { BottomPanel } from './features/terminals/components/terminal/BottomPanel'
import { StatusBar } from './components/StatusBar'
import { TerminalPanelStatusToggle } from './components/TerminalPanelStatusToggle'
import { useUiMode } from './context/UiModeContext'
import { AgentWorkspaceProvider, useAgentWorkspace } from './features/missions/context/AgentWorkspaceContext'
import { AgentWorkspaceSidebar } from './features/missions/components/AgentWorkspaceSidebar'
import { AgentModeSurface } from './features/missions/components/AgentModeSurface'
import { AgentBrowserCaptureHost } from './features/missions/components/AgentBrowserCaptureHost'
import { RailMetricsProvider } from './features/rails/context/RailMetricsContext'
import { RailPrDecisionProvider } from './features/delivery/context/RailPrDecisionContext'
import { MinimizedChatsProvider, } from './features/missions/context/MinimizedChatsContext'
import { FLOW_MISSION_EXTENSIONS, IntentMissionsBridge } from './features/intent/components/IntentMissionsBridge'
import { MissionExtensionsProvider, composeMissionExtensions } from './features/missions/context/MissionExtensionsContext'
import { SPEC_MISSION_EXTENSIONS } from './features/specs/components/SpecMissionRuns'
import { useSpecNotifications } from './features/specs/hooks/useSpecNotifications'
import { AgentChatProvider, useAgentChat } from './features/missions/context/AgentChatContext'
import { BackgroundProcessesProvider } from './features/background/context/BackgroundProcessesContext'
import { TicketDetailModalProvider } from './features/specs/context/TicketDetailModalContext'
import { WebViewModalProvider } from './features/browser/context/WebViewModalContext'
import { useCompareUrlSync } from './features/jobs/hooks/useCompareUrlSync'
import { useMilestoneNotifications } from './features/builder/hooks/useMilestoneNotifications'
import { dropLegacySequentialPlans } from './features/builder/lib/milestone-launch'
import { useA11yPrefs } from './lib/a11y-prefs'
import { LiveAnnouncer } from './components/LiveAnnouncer'
import { ThemeProvider, useTheme } from './features/settings/context/ThemeContext'
import { LanguageProvider } from './features/settings/context/LanguageContext'
import { FEATURE_AGENTS_SECTION, FEATURE_CODE_EXPLORER, FEATURE_TERMINAL_PANEL, FEATURE_LOOPS_SECTION, FEATURE_AGENT_CHAT, FEATURE_REVIEW_PACKET } from './lib/feature-flags'
import { getGlobalRouteModeTransition, type GlobalModalSurface } from './lib/global-route-mode-transition'
import { PlaceHistoryProvider, usePlaceHistory } from './hooks/usePlaceHistory'
import { InboxProvider, useInbox } from './features/inbox/context/InboxContext'
import { ResumeAfterRestartDialog } from './features/continuity/components/ResumeAfterRestartDialog'
import { InboxDialog } from './features/inbox/components/InboxDialog'
import { LiveBoardProvider, useLiveBoard } from './features/live-board/context/LiveBoardContext'
import { usePlaceParam } from './hooks/usePlaceParam'
import { useMissionPlaceSync } from './features/missions/hooks/useMissionPlaceSync'
import { JOB_PARAM, MISSION_PARAM, OVERLAY_PARAM, PLACE_PUSH_STATE, PROJECT_PARAM, REVIEW_PARAM, jobIdFromPath, type OverlayKind } from './lib/places'
import { SPECRAILS_TOAST_CLASS_NAMES } from './lib/toast-class-names'
import { onOpenShellTool, type ShellTool } from './lib/shell-tool-events'
import { ProviderQuotaBridge } from './features/provider-quota/components/ProviderQuotaBridge'

/** The Spec of a conversation first, then Intent's own runs: one stable value for the app's lifetime. */
const MISSION_EXTENSIONS = composeMissionExtensions(SPEC_MISSION_EXTENSIONS, FLOW_MISSION_EXTENSIONS)

const STATUSBAR_HEIGHT_PX = 36

/**
 * Standard dialog header for the full-screen global surfaces (Loops, Plugins,
 * Review packet) shown over a mission: icon + DialogTitle + the visible close
 * button that `DialogHeader` renders, with a screen-reader description.
 */
function GlobalSurfaceDialogHeader({ surface }: { surface: GlobalModalSurface }) {
  const { t } = useTranslation('nav')
  const title = surface === 'loops' ? t('arcSidebar.loops') : surface === 'review' ? t('arcSidebar.review') : t('arcSidebar.plugins')
  const description = surface === 'loops'
    ? t('globalSurfaceModal.loopsDescription')
    : surface === 'review'
      ? t('globalSurfaceModal.reviewDescription')
      : t('globalSurfaceModal.pluginsDescription')
  const Icon = surface === 'loops' ? Workflow : surface === 'review' ? Eye : Puzzle
  return (
    <DialogHeader icon={<Icon />}>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription className="sr-only">{description}</DialogDescription>
    </DialogHeader>
  )
}

// ─── Per-project route memory (in-memory only — resets on app restart) ───────

// Paths that should never be remembered as a project's "last visited" —
// re-entering a project should never land on a config/admin surface.
const ROUTE_MEMORY_EXCLUDE = new Set<string>(['/settings', '/settings/', '/loops', '/plugins'])

// Global (cross-project) routes must never be saved or restored as a project's
// "last visited" surface — they aren't project-scoped, so persisting one would
// e.g. restore the global Loops page when switching back to a project instead
// of that project's dashboard. Covers exact excludes + the /loops and /docs
// route trees (e.g. the loop builder at /loops/:id/edit).
function isNonProjectRoute(path: string): boolean {
  return ROUTE_MEMORY_EXCLUDE.has(path) || path.startsWith('/loops') || path.startsWith('/plugins') || path.startsWith('/docs')
}

// One-time cleanup of legacy persisted route memory so users upgrading from a
// version that wrote to localStorage don't keep their stale "last visited" routes.
const LEGACY_ROUTE_MEMORY_KEY = 'specrails-desktop:routeMemory'
try { localStorage.removeItem(LEGACY_ROUTE_MEMORY_KEY) } catch { /* ignore */ }

// A page reload (dev refresh, webview reload) keeps the current surface; only a
// genuine cold start resets to Dashboard. Navigation timing tells them apart.
const RESTORED_BY_RELOAD = (() => {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    return nav?.type === 'reload'
  } catch {
    return false
  }
})()

export function useProjectRouteMemory(activeProjectId: string | null) {
  const location = useLocation()
  const navigate = useNavigate()
  const places = usePlaceHistory()
  const placesRef = useRef(places)
  placesRef.current = places

  // Map of projectId → last visited path. In-memory only: deliberately not
  // persisted, so a cold start always lands on Dashboard ('/') for every
  // project, while in-session project switches still restore the last route.
  const routeMemory = useRef<Map<string, string>>(new Map())
  const prevProjectId = useRef<string | null>(null)
  const didColdStartReset = useRef(false)

  // Allow external code (e.g. SpecGenTracker "View" button) to force a route
  // for a project before the switch happens, so route memory restores it.
  useEffect(() => {
    _registerRouteForcer((projectId, route) => {
      routeMemory.current.set(projectId, route)
    })
  }, [])

  // Cold-start reset: on the very first mount, regardless of what URL the
  // browser/Tauri webview restored, force the user back to Dashboard. This
  // makes a closed-and-reopened app always start from a known surface.
  useEffect(() => {
    if (didColdStartReset.current) return
    didColdStartReset.current = true
    if (location.pathname !== '/' && !RESTORED_BY_RELOAD) {
      navigate('/', { replace: true })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    // The history entry we are on may belong to ANOTHER project (Back/Forward
    // just restored it, the project switch follows): its route is not the
    // outgoing project's route and must not be saved as such.
    const entryProject = placesRef.current?.getCurrentEntryProjectId() ?? null
    const entryIsOutgoing = !entryProject || entryProject === prevProjectId.current

    // Save the current route for the outgoing project — but never a global
    // (non-project) route like /loops or /docs, which would otherwise be
    // restored as that project's surface on the next switch.
    if (
      prevProjectId.current &&
      prevProjectId.current !== activeProjectId &&
      entryIsOutgoing &&
      !isNonProjectRoute(location.pathname)
    ) {
      routeMemory.current.set(prevProjectId.current, location.pathname)
    }

    // Restore route for the incoming project (defaults to Dashboard '/' when
    // no in-session memory exists, or when the remembered route is a global one).
    if (activeProjectId && activeProjectId !== prevProjectId.current) {
      const restoredByHistory = placesRef.current?.consumeProjectRestore(activeProjectId) ?? false
      if (!restoredByHistory) {
        const savedRoute = routeMemory.current.get(activeProjectId)
        const firstResolution = prevProjectId.current === null
        const keepReloadedRoute = RESTORED_BY_RELOAD && firstResolution && !savedRoute
        const targetRoute = savedRoute && !isNonProjectRoute(savedRoute)
          ? savedRoute
          : keepReloadedRoute ? location.pathname : '/'
        if (firstResolution) {
          if (location.pathname !== targetRoute) navigate(targetRoute, { replace: true })
        } else {
          // A project switch is a place: PUSH an entry carrying `?p=<project>`
          // (and the selected mission) so Back returns to the previous project.
          const params = new URLSearchParams()
          const mission = new URLSearchParams(location.search).get(MISSION_PARAM)
          if (mission) params.set(MISSION_PARAM, mission)
          params.set(PROJECT_PARAM, activeProjectId)
          navigate({ pathname: targetRoute, search: `?${params.toString()}` }, { state: { [PLACE_PUSH_STATE]: PROJECT_PARAM } })
        }
      }
    }

    prevProjectId.current = activeProjectId
  }, [activeProjectId, location.pathname, location.search, navigate])

  // Continuously update the in-memory map for the active project so a project
  // switch restores precisely the last surface the user was on.
  useEffect(() => {
    const entryProject = placesRef.current?.getCurrentEntryProjectId() ?? null
    if (entryProject && entryProject !== activeProjectId) return // a restored entry of another project
    if (activeProjectId && location.pathname !== '/' && !isNonProjectRoute(location.pathname)) {
      routeMemory.current.set(activeProjectId, location.pathname)
    }
  }, [activeProjectId, location.pathname])
}

// ─── Desktop app shell ────────────────────────────────────────────────────────────

function DesktopApp() {
  const { t } = useTranslation('common')
  const { projects, activeProjectId, isLoading, isSwitchingProject, setActiveProjectId, refreshProjects } = useDesktop()
  const { cycleLeftMode, cycleRightMode } = useSidebarPin()
  const navigate = useNavigate()
  const location = useLocation()
  const terminals = useTerminals()
  const agentChat = useAgentChat()
  const inbox = useInbox()
  const liveBoard = useLiveBoard()
  const liveBoardMounted = useMountOnOpen(!!liveBoard?.isOpen)
  const { uiMode, setUiMode } = useUiMode()

  // Two-way sync between split-view comparison state and ?compare=… URL params.
  useCompareUrlSync()
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<AppSettingsSection>('appearance')
  const [settingsSettingId, setSettingsSettingId] = useState<string | undefined>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsMounted = useMountOnOpen(settingsOpen)
  const [reportOpen, setReportOpen] = useState(false)
  const reportMounted = useMountOnOpen(reportOpen)
  // Pages inside features (e.g. the Agents upgrade banner) open a specific
  // app-settings section through a window event (see lib/app-settings-events).
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenAppSettingsDetail>).detail
      const section = detail?.section
      if (!section) return
      setSettingsSection(section)
      setSettingsSettingId(detail.settingId)
      setSettingsOpen(true)
    }
    window.addEventListener(OPEN_APP_SETTINGS_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_APP_SETTINGS_EVENT, onOpen)
  }, [])
  const [projectSettings, setProjectSettings] = useState<(OpenProjectSettingsDetail & { anchor?: string }) | null>(null)
  const closeProjectSettings = useCallback(() => setProjectSettings(null), [])
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenProjectSettingsDetail>).detail
      const target = detail?.projectId ?? activeProjectId
      if (!detail || !target || !projects.some(({ id }) => id === target)) return
      if (target !== activeProjectId) setActiveProjectId(target)
      setProjectSettings({ ...detail, projectId: target })
    }
    window.addEventListener(OPEN_PROJECT_SETTINGS_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PROJECT_SETTINGS_EVENT, onOpen)
  }, [activeProjectId, projects, setActiveProjectId])

  // "Raise cap" (inbox, launch forecast) lands on the project's Analytics Budget panel.
  useEffect(() => {
    // One frame later: the per-project route memory commits after the event and would overwrite an
    // immediate navigation (a cold load of /analytics?panel=budget otherwise ended on /).
    let frame = 0
    const onOpenBudget = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => navigate({ pathname: '/analytics', search: `?${BUDGET_PANEL_PARAM}=budget` }))
    }
    window.addEventListener(OPEN_BUDGET_PANEL_EVENT, onOpenBudget)
    return () => { cancelAnimationFrame(frame); window.removeEventListener(OPEN_BUDGET_PANEL_EVENT, onOpenBudget) }
  }, [navigate])
  // Full-page modals are PLACES: `?overlay=loops|plugins|docs|analytics` (and
  // `?review=<id>` / `?job=<id>`), pushed on open so Back closes them. Analytics
  // and Docs are URL-driven in both modes; Loops/Plugins/Review are modals only
  // in Mission mode (Board mode shows them as routes) so their open flags stay
  // state, kept in step with the URL below.
  const places = usePlaceHistory()
  const overlay = usePlaceParam(OVERLAY_PARAM)
  const reviewParam = usePlaceParam(REVIEW_PARAM)
  const jobParam = usePlaceParam(JOB_PARAM)
  const uiModeRef = useRef(uiMode)
  uiModeRef.current = uiMode
  const overlayValueRef = useRef(overlay.value)
  overlayValueRef.current = overlay.value
  const reviewValueRef = useRef(reviewParam.value)
  reviewValueRef.current = reviewParam.value
  const { open: openOverlay, close: closeOverlayParam } = overlay
  const { close: closeReviewParam } = reviewParam
  const closeOverlay = useCallback((kind: OverlayKind) => {
    if (overlayValueRef.current === kind) closeOverlayParam()
  }, [closeOverlayParam])
  const analyticsOpen = overlay.value === 'analytics'
  const setAnalyticsOpen = useCallback((open: boolean) => {
    if (open) openOverlay('analytics')
    else closeOverlay('analytics')
  }, [openOverlay, closeOverlay])
  const docsOpen = overlay.value === 'docs'
  const [loopsOpen, setLoopsOpen] = useState(false)
  const [loopBuilderId, setLoopBuilderId] = useState<string | null>(null)
  const [pluginsOpen, setPluginsOpen] = useState(false)
  const resetLoops = useCallback(() => { setLoopsOpen(false); setLoopBuilderId(null) }, [])
  const closeLoops = useCallback(() => {
    if (uiModeRef.current === 'agent' && overlayValueRef.current === 'loops') {
      setLoopBuilderId(null)
      closeOverlayParam()
    } else resetLoops()
  }, [closeOverlayParam, resetLoops])
  const closePlugins = useCallback(() => {
    if (uiModeRef.current === 'agent' && overlayValueRef.current === 'plugins') closeOverlayParam()
    else setPluginsOpen(false)
  }, [closeOverlayParam])
  // In the desktop app Loops and Plugins open in their own native windows
  // (loop_windows.rs) instead of these modals; the browser keeps the modals.
  const loopsInWindow = useNativeWindowHandoff({
    open: loopsOpen,
    openWindow: () => openLoopWindow(activeProjectId, loopBuilderId ?? undefined),
    onOpened: closeLoops,
  })
  const pluginsInWindow = useNativeWindowHandoff({ open: pluginsOpen, openWindow: openPluginWindow, onOpened: closePlugins })
  // Mission-mode review packet (a Board ROUTE elsewhere): the delivery id open as a modal.
  const [reviewDeliveryId, setReviewDeliveryId] = useState<string | null>(null)
  const closeReview = useCallback(() => {
    if (reviewValueRef.current) closeReviewParam()
    else setReviewDeliveryId(null)
  }, [closeReviewParam])
  // Stable onClose so memoised DocsDialog doesn't re-render every DesktopApp render.
  // A "Learn more" hint asks for the guide at a section (`lib/docs-events.ts`).
  // The target is not part of the place (`?overlay=docs` is); it is dropped on close.
  const [docsTarget, setDocsTarget] = useState<(DocsTarget & { nonce: number }) | null>(null)
  const docsNonceRef = useRef(0)
  const closeDocs = useCallback(() => {
    setDocsTarget(null)
    closeOverlay('docs')
  }, [closeOverlay])
  // Closed by Back/Forward or a place change: the next plain open must not replay it.
  useEffect(() => { if (!docsOpen) setDocsTarget(null) }, [docsOpen])
  useEffect(() => {
    const onOpenDocs = (event: Event) => {
      const target = (event as CustomEvent<OpenDocsDetail>).detail?.target ?? null
      setDocsTarget(target ? { ...target, nonce: ++docsNonceRef.current } : null)
      if (overlayValueRef.current !== 'docs') openOverlay('docs')
    }
    window.addEventListener(OPEN_DOCS_EVENT, onOpenDocs)
    return () => window.removeEventListener(OPEN_DOCS_EVENT, onOpenDocs)
  }, [openOverlay])

  // URL → modal flags, edge-triggered on the param changing (Back/Forward,
  // reload, an open that already wrote the URL). Opening never reads the flag
  // back, so the two sides cannot fight.
  const prevOverlayRef = useRef<string | null>(null)
  useEffect(() => {
    const value = overlay.value
    if (prevOverlayRef.current === value) return
    prevOverlayRef.current = value
    if (uiMode !== 'agent') return
    if (value === 'loops') { setPluginsOpen(false); setLoopsOpen(true) }
    else if (value === 'plugins') { resetLoops(); setPluginsOpen(true) }
    else { resetLoops(); setPluginsOpen(false) }
  }, [overlay.value, uiMode, resetLoops])
  const prevReviewRef = useRef<string | null>(null)
  useEffect(() => {
    const value = reviewParam.value
    if (prevReviewRef.current === value) return
    prevReviewRef.current = value
    setReviewDeliveryId(value)
  }, [reviewParam.value])

  // Restoring an entry in the OTHER mode's form: a place is never lost, but
  // Back/Forward must not flip the mode. Board mode shows jobs/loops/plugins as
  // routes; Mission mode shows `/jobs/:id` as the job modal.
  useEffect(() => {
    if (uiMode === 'kanban') {
      if (jobParam.value) navigate(`/jobs/${encodeURIComponent(jobParam.value)}`, { replace: true })
      else if (overlay.value === 'loops') navigate('/loops', { replace: true })
      else if (overlay.value === 'plugins') navigate('/plugins', { replace: true })
    } else {
      const id = jobIdFromPath(location.pathname)
      if (id) {
        const params = new URLSearchParams(location.search)
        params.set(JOB_PARAM, id)
        navigate({ pathname: '/', search: `?${params.toString()}` }, { replace: true })
      }
    }
  }, [uiMode, jobParam.value, overlay.value, location.pathname, location.search, navigate])
  const workspace = useAgentWorkspace()
  const workspaceRef = useRef(workspace)
  workspaceRef.current = workspace
  useEffect(() => {
    if (uiMode === 'agent' && jobParam.value && !workspaceRef.current.jobsPaneOpen) workspaceRef.current.openJobsPane()
  }, [uiMode, jobParam.value])

  // Progressive disclosure: opening a surface is a first use, so it keeps showing from then on.
  const disclosure = useInterfaceLevel()
  const { reveal } = disclosure
  useEffect(() => { if (uiMode === 'kanban') reveal('board') }, [uiMode, reveal])
  useEffect(() => { if (workspace.specsPaneOpen) reveal('specs') }, [workspace.specsPaneOpen, reveal])
  useEffect(() => { if (workspace.jobsPaneOpen) reveal('rails') }, [workspace.jobsPaneOpen, reveal])
  useEffect(() => {
    if (loopsOpen || overlay.value === 'loops' || location.pathname.startsWith('/loops')) reveal('loops')
  }, [loopsOpen, overlay.value, location.pathname, reveal])

  // Selected mission ⇄ ?mission=<id>.
  useMissionPlaceSync()
  // Remember which page each project was on
  useProjectRouteMemory(activeProjectId)
  // Bookmarks and old place-history entries still open their settings target.
  useEffect(() => {
    if (isLoading || (location.pathname !== '/settings' && location.pathname !== '/settings/')) return
    const params = new URLSearchParams(location.search)
    if (activeProjectId) {
      setProjectSettings({
        projectId: activeProjectId,
        section: params.get(PROJECT_SETTINGS_SECTION_PARAM) ?? 'general',
        settingId: params.get(PROJECT_SETTINGS_SETTING_PARAM) ?? undefined,
        anchor: location.hash.slice(1) || undefined,
      })
    }
    params.delete(PROJECT_SETTINGS_SECTION_PARAM)
    params.delete(PROJECT_SETTINGS_SETTING_PARAM)
    navigate({ pathname: '/', search: params.toString() }, { replace: true })
  }, [activeProjectId, isLoading, location.hash, location.pathname, location.search, navigate])

  // Push localized system-tray labels to the Rust host (no-op outside Tauri).
  useTrayLabels()

  // Keyboard shortcuts
  const { cheatsheetOpen, setCheatsheetOpen, openCheatsheet } = useCheatsheetState()
  const PROJECT_PAGES = [
    '/',
    '/jobs',
    '/analytics',
    ...(FEATURE_AGENTS_SECTION ? ['/agents'] : []),
    ...(FEATURE_CODE_EXPLORER ? ['/code'] : []),
    '/integrations',
    '/settings',
  ]
  useKeyboardShortcuts({
    onOpenCheatsheet: openCheatsheet,
    onToggleLeftSidebar: cycleLeftMode,
    onToggleRightSidebar: cycleRightMode,
    onToggleInbox: inbox?.toggleInbox,
    onToggleLiveBoard: liveBoard?.toggleBoard,
    onSwitchProject: (index) => {
      const project = projects[index - 1]
      if (project) setActiveProjectId(project.id)
    },
    onSwitchProjectPage: (index) => {
      const route = PROJECT_PAGES[index - 1]
      if (route) navigate(route)
    },
    onToggleTerminalPanel: FEATURE_TERMINAL_PANEL ? () => {
      if (!activeProjectId) return
      terminals.togglePanel(activeProjectId)
      const state = terminals.getState(activeProjectId)
      // After toggle, state.visibility reflects the NEW value (togglePanel is synchronous to state updater)
      // Focus the active terminal once the panel is opening.
      if (state.visibility !== 'hidden') terminals.focusActive(activeProjectId)
      else {
        // Ensure focus after next tick when panel is now open
        queueMicrotask(() => terminals.focusActive(activeProjectId))
      }
    } : undefined,
    // In Agent Mode the floating panel/bubble are suppressed — toggling would
    // invisibly mutate state (ensureActive clobbers the EMPTY compose screen).
    onToggleAgentChat: FEATURE_AGENT_CHAT && uiMode !== 'agent' ? () => agentChat.toggle() : undefined,
    onNavigateBack: places ? places.back : undefined,
    onNavigateForward: places ? places.forward : undefined,
  })

  // Job attention (completed / failed / stuck / provider limit) through the attention pipeline
  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects]
  )
  useOsNotifications({ setActiveProjectId, projectsById })
  // Specs: a rail that delivered or stopped, an amendment that waits for an answer.
  useSpecNotifications({ projectsById })
  // Attention (lib/attention): mission replies the person is not watching, and the
  // "N things need you" toast when the window comes back after notifications.
  useMissionReplyNotifications({ pathname: location.pathname })
  useAttentionReturn()
  // Milestone toasts (chunk launched / chain paused / delivered / complete) —
  // the server-owned chain replaced the browser-local sequencer; drop its
  // leftover plan key once (its runs settled server-side long ago).
  useMilestoneNotifications({ setActiveProjectId, projectsById })
  useEffect(() => { dropLegacySequentialPlans() }, [])

  const activeProject = projects.find((p) => p.id === activeProjectId)
  // Docs remains an in-place global route in both modes. Loops and Plugins are
  // board pages in Kanban mode and modal surfaces over the current mission.
  const onGlobalRoute = isGlobalRoute(location.pathname, uiMode)
  const showRightSidebar = hasRightSidebar({ uiMode, pathname: location.pathname, hasActiveProject: !!activeProject })

  useLayoutEffect(() => {
    const transition = getGlobalRouteModeTransition({
      uiMode,
      pathname: location.pathname,
      loopsOpen,
      pluginsOpen,
      reviewOpen: reviewDeliveryId,
    })
    if (!transition) return

    if (transition.kind === 'modalize') {
      // The route entry the user just pushed (/review/x, /loops, /plugins) is
      // rewritten in place to its modal form, so it stays ONE place in history.
      const modalUrl = (param: string, value: string) => {
        const params = new URLSearchParams(location.search)
        params.set(param, value)
        return { pathname: transition.backgroundPath, search: `?${params.toString()}` }
      }
      if (transition.surface === 'review') {
        // The review packet opens OVER the mission — the conversation the user
        // is in stays exactly where it is (no New Mission reset).
        if (transition.reviewDeliveryId) {
          setReviewDeliveryId(transition.reviewDeliveryId)
          navigate(modalUrl(REVIEW_PARAM, transition.reviewDeliveryId), { replace: true })
        } else if (location.pathname !== transition.backgroundPath) {
          navigate(transition.backgroundPath, { replace: true })
        }
        return
      }
      if (transition.surface === 'loops') {
        setPluginsOpen(false)
        setLoopsOpen(true)
        setLoopBuilderId(transition.loopBuilderId ?? null)
        navigate(modalUrl(OVERLAY_PARAM, 'loops'), { replace: true })
        return
      } else {
        resetLoops()
        setPluginsOpen(true)
      }
      navigate(modalUrl(OVERLAY_PARAM, 'plugins'), { replace: true })
      return
    }

    resetLoops()
    setPluginsOpen(false)
    setReviewDeliveryId(null)
    if (location.pathname !== transition.path) {
      navigate(transition.path, { replace: true })
    }
  }, [
    activeProjectId,
    location.pathname,
    navigate,
    resetLoops,
    loopsOpen,
    pluginsOpen,
    reviewDeliveryId,
    uiMode,
  ])

  // ─── Hoisted terminal panel (single instance, both modes) ───────────────────
  // BottomPanel lives here (not in ProjectLayout) so the terminal
  // survives when the center is the agent surface rather than a project route.
  // Exactly one BottomPanel/TerminalViewport is ever mounted → the terminal
  // single-adopter invariant holds.
  const { connectionStatus } = usePipeline()
  const panelState = useProjectTerminals(activeProjectId)
  const statusBarHeight = STATUSBAR_HEIGHT_PX
  const mainColRef = useRef<HTMLDivElement | null>(null)
  const [viewportHeight, setViewportHeight] = useState<number>(
    typeof window !== 'undefined' ? window.innerHeight : 820,
  )
  useLayoutEffect(() => {
    if (!FEATURE_TERMINAL_PANEL) return
    const el = mainColRef.current
    // On first mount the isLoading skeleton renders WITHOUT the mainColRef div —
    // re-run when loading flips so the observer attaches to the real column.
    if (!el) return
    // The column reserves the floating title bar's band as top padding.
    const update = () => setViewportHeight(el.clientHeight - (parseFloat(getComputedStyle(el).paddingTop) || 0))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isLoading])
  useEffect(() => {
    if (!FEATURE_TERMINAL_PANEL || !activeProjectId) return
    terminals.ensureProject(activeProjectId)
  }, [activeProjectId, terminals])
  // The title bar's app-level tools (it sits outside this shell): open them here.
  const openShellTool = useRef<(tool: ShellTool) => void>(() => {})
  openShellTool.current = (tool) => {
    if (tool === 'live-board') liveBoard?.openBoard()
    else if (tool === 'analytics') setAnalyticsOpen(true)
    else if (tool === 'docs') openOverlay('docs')
    else if (tool === 'companion') { setSettingsSection('mobile'); setSettingsOpen(true) }
    else { setSettingsSection('appearance'); setSettingsOpen(true) }
  }
  useEffect(() => onOpenShellTool(tool => openShellTool.current(tool)), [])

  if (isLoading) {
    return (
      <div className="flex h-full">
        <div className="w-11 border-r border-border bg-background flex-shrink-0" />
        <div className="flex-1 flex items-center justify-center" role="status" aria-live="polite">
          <p className="text-sm text-muted-foreground">{t('states.loading')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Skip link — first focusable element; jumps past the sidebar chrome. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100] focus:rounded focus:bg-popover focus:px-3 focus:py-2 focus:text-sm focus:text-foreground focus:shadow-lg"
      >
        {t('nav:skipToContent')}
      </a>

      {/* Arc-style collapsible sidebar */}
      <ArcSidebar
        onAddProject={() => setAddDialogOpen(true)}
        onOpenLoops={() => { if (uiMode === 'agent') openOverlay('loops'); else navigate('/loops') }}
        onOpenPlugins={() => { if (uiMode === 'agent') openOverlay('plugins'); else navigate('/plugins') }}
      />

      {/* Main area — navbar + content */}
      <div ref={mainColRef} className="shell-main-col surface-center flex flex-col flex-1 overflow-hidden">
        {/* Project switching progress bar */}
        {isSwitchingProject && (
          <div
            className="h-0.5 w-full bg-accent-primary/70 motion-safe:animate-pulse shrink-0"
            data-testid="project-switching-bar"
          />
        )}

        {/* Why the app just reconnected: the local server crashed and was relaunched. */}
        <ServerRecoveryBanner connectionStatus={connectionStatus} onReportProblem={() => setReportOpen(true)} />

        {/* Content */}
        <main
          id="main-content"
          tabIndex={-1}
          data-area={uiMode === 'agent' && !onGlobalRoute ? 'missions' : location.pathname === '/' ? 'specs' : location.pathname.startsWith('/code') ? 'files' : location.pathname.split('/')[1]}
          className="area-surface surface-center flex-1 overflow-hidden focus:outline-none"
        >
          {uiMode === 'agent' && !onGlobalRoute ? (
            // Agent Mode replaces the routed dashboard; Docs still falls through
            // to <Routes>; Loops and Plugins open modals with an optional window action.
            <AgentModeSurface />
          ) : (
            <Suspense fallback={<div className="flex-1 flex items-center justify-center" role="status" aria-label={t('states.loading')}><RailMark size={64} state="travel" /></div>}>
              <Routes>
                <Route path="/docs" element={<DocsPage />} />
                <Route path="/settings" element={null} />
                <Route path="/docs/:category/:slug" element={<DocsPage />} />
                {/* Loops — GLOBAL routes (cross-project), outside ProjectLayout.
                    In Mission mode these routes open a modal, preserving
                    the selected loop and the current mission. */}
                {FEATURE_LOOPS_SECTION && <Route path="/loops" element={<LoopsPage />} />}
                {FEATURE_LOOPS_SECTION && <Route path="/loops/:id/edit" element={<LoopBuilderPage />} />}
                <Route path="/plugins" element={<PluginsPage />} />
                {/* Project routes */}
                {projects.length === 0 ? (
                  <Route path="*" element={<WelcomeScreen onAddProject={() => setAddDialogOpen(true)} />} />
                ) : activeProject ? (
                  <Route element={
                    <ProjectErrorBoundary key={activeProject.id} projectName={activeProject.name}>
                      <ProjectLayout project={activeProject} />
                    </ProjectErrorBoundary>
                  }>
                    <Route path="/" element={<DashboardPage />} />
                    <Route path="/jobs" element={<JobsPage />} />
                    <Route path="/jobs/:id" element={<JobDetailPage />} />
              {FEATURE_REVIEW_PACKET && <Route path="/review/:prDeliveryId" element={<ReviewPacketPage />} />}
                    <Route path="/analytics" element={<AnalyticsPage />} />
                    <Route path="/activity" element={<ActivityFeedPage />} />
                    <Route path="/agents" element={<AgentsPage />} />
                    <Route path="/code" element={FEATURE_CODE_EXPLORER ? <CodePage /> : <Navigate to="/" replace />} />
                    <Route path="/integrations" element={<IntegrationsPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                ) : (
                  <Route path="*" element={<WelcomeScreen onAddProject={() => setAddDialogOpen(true)} />} />
                )}
              </Routes>
            </Suspense>
          )}
        </main>

        {/* Hoisted terminal panel — single instance shared by both modes; the
            status bar's toggle opens it in either mode. */}
        {FEATURE_TERMINAL_PANEL && activeProjectId && activeProject && (
          <BottomPanel
            projectId={activeProjectId}
            projectName={activeProject.name}
            provider={activeProject.provider}
            providers={projectProviders(activeProject)}
            state={panelState}
            viewportHeight={viewportHeight}
            statusBarHeight={statusBarHeight}
          />
        )}
        <ProviderQuotaBridge />
        <StatusBar
          connectionStatus={connectionStatus}
          rightSlot={<TerminalPanelStatusToggle enabled={FEATURE_TERMINAL_PANEL} projectId={activeProjectId} />}
        />
      </div>

      {/* The current mode's right sidebar stays mounted through Project Settings. */}
      {showRightSidebar && (uiMode === 'agent' ? <AgentWorkspaceSidebar /> : <ProjectRightSidebar />)}

      {/* New-project path (reskin): the chooser's New card puts the AGENT into
          builder mode (floating panel in board mode; mission surface + sidebar
          transform in Agent Mode) — no standalone overlay. */}
      <GuidedTour
        surface={uiMode === 'agent' ? (onGlobalRoute ? null : 'mission') : location.pathname === '/' && activeProject ? 'board' : null}
        hasProjects={projects.length > 0}
        boardShown={uiMode === 'kanban' || disclosure.isVisible('board')}
        guided={disclosure.state?.effective === 'guided'}
        onAddProject={() => setAddDialogOpen(true)}
        onOpenBoard={() => setUiMode('kanban')}
        onReplay={() => {
          if (location.pathname !== '/') navigate('/')
          if (uiMode === 'kanban' && !activeProject) setUiMode('agent')
        }}
      />
      <SampleGuide onAddProject={() => setAddDialogOpen(true)} />
      <AddProjectDialog open={addDialogOpen} onClose={() => setAddDialogOpen(false)} onOpenBuilder={() => agentChat.builderMode.enter()}
        onProjectCreated={async (projectId, idea) => { try { await startProjectMission(projectId, idea) } catch (err) { notifyError(t('agent:workspaceMission.startFailed'), { detail: (err as Error).message }) } }}
        onTalkInMission={() => { void startWorkspaceMission().catch((err) => notifyError(t('agent:workspaceMission.startFailed'), { detail: (err as Error).message, retry: () => void startWorkspaceMission() })) }} />
      {/* App settings: a native window in the desktop app, this modal in the browser. */}
      <Surface
        id="app-settings"
        open={settingsOpen}
        params={{ section: settingsSection, settingId: settingsSettingId, onboarding: '1' }}
        onClose={() => { setSettingsOpen(false); setSettingsSettingId(undefined) }}
        onResult={(result) => {
          // Shell requests ("Open budget") arrive through useSurfaceShellRequests.
          if (isAppSettingsSurfaceResult(result)) replayTour()
        }}
      >
        {settingsMounted && (
          <Suspense fallback={null}>
            <SettingsDialog initialSection={settingsSection} initialSettingId={settingsSettingId} open={settingsOpen} onClose={() => { setSettingsOpen(false); setSettingsSettingId(undefined) }} onOpenOnboarding={() => { setSettingsOpen(false); replayTour() }} />
          </Suspense>
        )}
      </Surface>

      {projectSettings && activeProject && projectSettings.projectId === activeProject.id && (
        <Surface
          id="project-settings"
          open
          params={{ projectId: activeProject.id, section: projectSettings.section, settingId: projectSettings.settingId, anchor: projectSettings.anchor }}
          onClose={() => {
            closeProjectSettings()
            // The window owns an isolated React tree. Refresh the opener after its edits.
            void refreshProjects()
            void agentChat.refreshConversations()
            dispatchTerminalSettingsUpdated({ mode: 'project', projectId: activeProject.id })
          }}
        >
          <Suspense fallback={null}>
            <ProjectSettingsDialog target={projectSettings} onClose={closeProjectSettings} />
          </Suspense>
        </Surface>
      )}

      {reportMounted && (
        <Suspense fallback={null}>
          <ReportProblemDialog open={reportOpen} onOpenChange={setReportOpen} />
        </Suspense>
      )}

      <Dialog open={analyticsOpen} onOpenChange={setAnalyticsOpen}>
        <DialogContent size="workspace" data-testid="analytics-modal">
          {/* The analytics page renders the standard header itself, so its
              visible heading is the DialogTitle (one string, no sr-only twin). */}
          <Suspense
            fallback={(
              <>
                <DialogHeader>
                  <DialogTitle>{t('analytics:desktop.title')}</DialogTitle>
                  <DialogDescription className="sr-only">{t('states.loading')}</DialogDescription>
                </DialogHeader>
                <DialogBody><p className="text-sm text-muted-foreground">{t('states.loading')}</p></DialogBody>
              </>
            )}
          >
            <DesktopAnalyticsPage inDialog />
          </Suspense>
        </DialogContent>
      </Dialog>


      <Dialog open={loopsOpen && !loopsInWindow} onOpenChange={open => { if (!open) closeLoops() }}>
        <DialogContent size="fullscreen" data-testid="loops-modal">
          <GlobalSurfaceDialogHeader surface="loops" />
          <DialogBody className="p-0 overflow-auto">
            <Suspense fallback={null}>
              {loopBuilderId ? <LoopBuilderPage loopId={loopBuilderId} onExit={() => setLoopBuilderId(null)} onWindowOpened={closeLoops} />
                : <LoopsPage onOpenBuilder={setLoopBuilderId} onWindowOpened={closeLoops} inDialog />}
            </Suspense>
          </DialogBody>
        </DialogContent>
      </Dialog>
      <Dialog open={pluginsOpen && !pluginsInWindow} onOpenChange={(open) => { if (!open) closePlugins() }}>
        <DialogContent size="fullscreen" data-testid="plugins-modal">
          <GlobalSurfaceDialogHeader surface="plugins" />
          <DialogBody className="p-0 overflow-auto">
            <Suspense fallback={null}><PluginsPage onWindowOpened={closePlugins} inDialog /></Suspense>
          </DialogBody>
        </DialogContent>
      </Dialog>

      {/* Mission-mode review packet: the same ReviewPacketPage, embedded over
          the mission (the Review buttons navigate to /review/:id, which Mission
          mode has no routed dashboard to render). */}
      {FEATURE_REVIEW_PACKET && (
        <Dialog open={reviewDeliveryId !== null} onOpenChange={(open) => { if (!open) closeReview() }}>
          <DialogContent size="fullscreen" data-testid="review-packet-modal">
            <GlobalSurfaceDialogHeader surface="review" />
            <DialogBody className="p-0 overflow-auto">
              <Suspense fallback={<div className="flex items-center justify-center h-40"><p className="text-sm text-muted-foreground">{t('states.loading')}</p></div>}>
                {reviewDeliveryId && <ReviewPacketPage prDeliveryId={reviewDeliveryId} onClose={closeReview} />}
              </Suspense>
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}



      <Suspense fallback={null}>
        <DocsDialog open={docsOpen} onClose={closeDocs} target={docsTarget} />
      </Suspense>
      {/* The live board (`?live=1`): every run of every project; loads on first open. */}
      {liveBoardMounted && <Suspense fallback={null}><LiveBoardDialog /></Suspense>}

      <CommandPalette
        onOpenSettings={() => { setSettingsSection('appearance'); setSettingsOpen(true) }}
        onOpenAnalytics={() => setAnalyticsOpen(true)}
        onOpenDocs={() => openOverlay('docs')}
      />
      <KeyboardShortcutsCheatsheet open={cheatsheetOpen} onOpenChange={setCheatsheetOpen} />
    </div>
  )
}

// ─── Terminals provider wrapper (reads active project from useDesktop) ───────────

function TerminalsProviderWithDesktop({ children }: { children: React.ReactNode }) {
  const { activeProjectId } = useDesktop()
  return <TerminalsProvider activeProjectId={activeProjectId}>{children}</TerminalsProvider>
}

// Rail execution metrics provider — app-level (above the routes) so live metrics
// persist across Dashboard ⇄ Jobs navigation. Reads the active project for the
// per-project WS filter + reset.
function RailMetricsProviderWithDesktop({ children }: { children: React.ReactNode }) {
  const { activeProjectId } = useDesktop()
  return <RailMetricsProvider activeProjectId={activeProjectId}>{children}</RailMetricsProvider>
}

// Ask-first PR decisions provider (safe-pr-review-flow) — app-level for the same
// reason as RailMetrics: the durable rail.pr_state snapshots must survive page
// navigation (a decision can arrive while the dashboard is unmounted).
function RailPrDecisionProviderWithDesktop({ children }: { children: React.ReactNode }) {
  const { activeProjectId } = useDesktop()
  return <RailPrDecisionProvider activeProjectId={activeProjectId}>{children}</RailPrDecisionProvider>
}

// ─── Themed Toaster — single global instance, glass-card chrome ──────────────
// Unified across the app so every toast looks the same and stacks together.
// `unstyled: true` strips sonner's defaults; classNames apply our glass-card
// look. Type-variant classes (success / error / warning / info / loading)
// add a subtle status-coloured left border so the type still reads at a
// glance without breaking visual harmony.

function ToastLoadingSpinner() {
  // Loading toasts use a rotating halo around the whole card (see globals.css
  // `[data-sonner-toast][data-type='loading']`) instead of an inline spinner.
  // Returning an empty span suppresses sonner's default pinwheel.
  return <span aria-hidden style={{ display: 'none' }} />
}

function ThemedToaster() {
  const { theme } = useTheme()
  const accent = theme.previewSwatches.accents[0]
  const success = theme.status.completed
  const danger = theme.status.failed
  const warning = theme.status.canceled
  const info = theme.status.running
  // Portal to <body>: sonner renders in place and #root establishes its own
  // stacking context (position:relative + z-index:0 in globals.css, needed by
  // the code-rain layer), so a toaster INSIDE #root can never paint above the
  // body-portalled modal layers (Radix dialogs z-50, JobDetailModal z-[65],
  // TicketDetailModal z-[68], browser-capture z-[80]) no matter its own
  // z-index. At body level its max z-index wins over every modal — toasts are
  // always on top (globals.css pins [data-sonner-toaster] above the toast
  // layer, LAYERS.toast). They stay bottom-right and stay usable over an open
  // modal (`useToastsUsableOverModals`).
  useToastsUsableOverModals()
  return createPortal(
    <Toaster
      position="bottom-right"
      className="specrails-toaster"
      theme={theme.scheme}
      gap={8}
      closeButton
      visibleToasts={6}
      icons={{ loading: <ToastLoadingSpinner /> }}
      style={{
        '--accent':                accent,
        '--toast-success-border': `color-mix(in srgb, ${success} 38%, transparent)`,
        '--toast-error-border':   `color-mix(in srgb, ${danger}  38%, transparent)`,
        '--toast-warning-border': `color-mix(in srgb, ${warning} 38%, transparent)`,
        '--toast-info-border':    `color-mix(in srgb, ${info}    38%, transparent)`,
      } as React.CSSProperties}
      toastOptions={{
        unstyled: true,
        classNames: SPECRAILS_TOAST_CLASS_NAMES,
      }}
    />,
    document.body,
  )
}

// ─── Root App ─────────────────────────────────────────────────────────────────

function MainDesktopUpdateNotifier() {
  useDesktopUpdateNotifier()
  useDesktopUpdateRemote()
  return null
}

/** Back/Forward place history for the main window (mission windows have their own fixed surface). */
function PlaceHistoryOwner({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return enabled ? <PlaceHistoryProvider>{children}</PlaceHistoryProvider> : <>{children}</>
}

/** The "Needs you" inbox exists in the main window only (it navigates the main window's places). */
function InboxOwner({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  // Main window only: the inbox and, once per launch, the "pick up where you
  // left off" offer for work the last restart interrupted.
  return enabled ? <InboxProvider>{children}<InboxDialog /><ResumeAfterRestartDialog /></InboxProvider> : <>{children}</>
}

/** A native surface window: the surface's own content, no app shell (docs/internals/native-window-surfaces.md). */
function SurfaceWindowRoutes({ children }: { children: React.ReactNode }) {
  return (
    <SharedWebSocketProvider url={WS_URL}><ThemeProvider><LanguageProvider>
      <DesktopProvider isolated><UiModeProvider initialMode="agent" persist={false}>
        <TooltipProvider delayDuration={400}>
          <div className="h-screen overflow-hidden bg-popover">
            {children}
            {/* This window's own toaster: a toast shows where the person acted (closing hands the live ones to the opener). */}
            <ThemedToaster />
            <SurfaceToastTracker />
            {/* "Learn more" opens the guide here: this window has no app shell to ask. */}
            <SurfaceDocsHost />
          </div>
        </TooltipProvider>
      </UiModeProvider></DesktopProvider>
    </LanguageProvider></ThemeProvider></SharedWebSocketProvider>
  )
}

function SurfaceToastTracker() {
  useTrackSurfaceToasts()
  return null
}

/** Preferences a surface window changes (theme, language, a11y) apply here live. */
function useSurfaceStorageReplay() {
  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void replaySurfaceStorageWrites().then(unlisten => { if (disposed) unlisten(); else stop = unlisten }).catch(() => {})
    return () => { disposed = true; stop?.() }
  }, [])
}

/** "Configure", "Open budget"… clicked in a surface window this window opened run here. */
function useSurfaceShellRequests() {
  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void listenSurfaceShellRequests().then(unlisten => { if (disposed) unlisten(); else stop = unlisten }).catch(() => {})
    return () => { disposed = true; stop?.() }
  }, [])
}

/** After startup, once the main window has settled: the spare window never competes with its first paint. */
const SURFACE_PREWARM_DELAY_MS = 3000

/**
 * The main window loads the spare surface window once it is idle after startup, so the first
 * Settings / Job detail / board window opens at once (the host keeps one ready after that).
 */
function useSurfaceWindowPrewarm(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => { void prewarmSurfaceWindow().catch(() => {}) }, SURFACE_PREWARM_DELAY_MS)
    return () => clearTimeout(timer)
  }, [enabled])
}

function AppRoutes() {
  const secondary = isMissionWindowRoute()
  const surface = surfaceWindowRoute()
  useSurfaceWindowPrewarm(!secondary && !surface && !isSpareSurfaceWindow() && !isLoopWindowRoute() && !isPluginWindowRoute())
  useSuppressNativeContextMenu()
  useSurfaceStorageReplay()
  useSurfaceShellRequests()
  useShowSurfaceToasts()
  if (surface) {
    void preloadSurfaceWindowContent(surface.id)
    return <SurfaceWindowRoutes><SurfaceWindowContent id={surface.id} params={surface.params} /></SurfaceWindowRoutes>
  }
  // The pre-loaded spare: the same shell, waiting for the surface the host gives it.
  if (isSpareSurfaceWindow()) return <SurfaceWindowRoutes><SpareSurfaceWindowContent /></SurfaceWindowRoutes>
  if (isLoopWindowRoute() || isPluginWindowRoute()) return (
    <SharedWebSocketProvider url={WS_URL}><ThemeProvider><LanguageProvider>
      <DesktopProvider isolated><UiModeProvider initialMode="agent" persist={false}>
        <div className="h-screen flex flex-col overflow-hidden">
          <TitleBar showSidebarToggles={false} />
          {/* The loop window shows the loop hint and records Loops as used, like the main window. */}
          <InterfaceLevelProvider>
            <Suspense fallback={null}>{isPluginWindowRoute() ? <div className="flex-1 min-h-0"><PluginsPage /></div> : <LoopWindowSurface />}</Suspense>
          </InterfaceLevelProvider>
          <ThemedToaster />
        </div>
      </UiModeProvider></DesktopProvider>
    </LanguageProvider></ThemeProvider></SharedWebSocketProvider>
  )

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        overflow: 'hidden',
      }}
    >
      {/* Main app content — fills remaining height below titlebar */}
      <div
        style={{
          flex: 1,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <SharedWebSocketProvider url={WS_URL}>
          <ThemeProvider>
            <LanguageProvider>
            {/* Theme-scoped decorative effects (for example, falling-character rain). Dispatcher
                renders the matching effect or nothing. See
                `components/theme-effects/ThemeEffectLayer.tsx`. */}
            <ThemeEffectLayer />
            <DesktopProvider isolated={secondary}>
              <UiModeProvider initialMode={secondary ? 'agent' : undefined} persist={!secondary}>
              <PlaceHistoryOwner enabled={!secondary}>
              {!secondary && <MainDesktopUpdateNotifier />}
              {/* Custom frameless titlebar inside DesktopProvider so it can read active project */}
              <UndoProvider>
              <SpecGenTrackerProvider>
                <ContractRefineTrackerProvider>
                <SmashTrackerProvider>
                <SidebarPinProvider>
                  <InboxOwner enabled={!secondary}>
                  <TitleBar showSidebarToggles={!secondary} overlay={!secondary} />
                  <TerminalsProviderWithDesktop>
                    <RailMetricsProviderWithDesktop>
                    <RailPrDecisionProviderWithDesktop>
                    <MinimizedChatsProvider>
                      {/* AgentWorkspaceProvider wraps AgentChatProvider so the
                          floating panel (rendered INSIDE AgentChatProvider's own
                          JSX, next to {children}) also sees the real workspace
                          context — its composer must adopt browser captures. */}
                      <AgentWorkspaceProvider>
                      <MissionWindowsProvider secondary={secondary}>
                      {/* Intent mode plugs into missions through their extension seam. */}
                      <IntentMissionsBridge>
                      {/* The Spec a conversation defines and builds leads the mission's run strip. */}
                      <MissionExtensionsProvider value={MISSION_EXTENSIONS}>
                      <AgentChatProvider>
                        <BackgroundProcessesProvider>
                        <TicketDetailModalProvider>
                          <WebViewModalProvider>
                            <MissionWindowBindings />
                            <MissionWindowError />
                            {secondary ? <MissionWindowSurface /> : <InterfaceLevelProvider><LiveBoardProvider><DesktopApp /></LiveBoardProvider></InterfaceLevelProvider>}
                            {!secondary && <MissionOpenRequests />}
                            <AgentBrowserCaptureHost />
                            <LiveAnnouncer />
                            <ThemedToaster />
                          </WebViewModalProvider>
                        </TicketDetailModalProvider>
                        </BackgroundProcessesProvider>
                      </AgentChatProvider>
                      </MissionExtensionsProvider>
                      </IntentMissionsBridge>
                      </MissionWindowsProvider>
                      </AgentWorkspaceProvider>
                    </MinimizedChatsProvider>
                    </RailPrDecisionProviderWithDesktop>
                    </RailMetricsProviderWithDesktop>
                  </TerminalsProviderWithDesktop>
                  </InboxOwner>
                </SidebarPinProvider>
                </SmashTrackerProvider>
                </ContractRefineTrackerProvider>
              </SpecGenTrackerProvider>
              </UndoProvider>
              </PlaceHistoryOwner>
              </UiModeProvider>
            </DesktopProvider>
            </LanguageProvider>
          </ThemeProvider>
        </SharedWebSocketProvider>
      </div>
    </div>
  )
}

export default function App() {
  // One reduced-motion policy for every `motion` component in the app: the
  // Settings override (system / reduce / full) combined with the OS value.
  const { motion } = useA11yPrefs()
  return (
    <MotionConfig reducedMotion={motion === 'reduce' ? 'always' : motion === 'full' ? 'never' : 'user'}>
      <AppRoutes />
    </MotionConfig>
  )
}
