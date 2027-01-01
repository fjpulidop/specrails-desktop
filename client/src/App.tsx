import { isPluginWindowRoute, openPluginWindow } from './features/plugins/lib/plugin-windows'
import { startProjectMission, startWorkspaceMission } from './features/missions/lib/workspace-mission'
import { notifyError } from './lib/notify-error'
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
import { Puzzle } from 'lucide-react'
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
const AnalyticsPage = lazy(() => import('./features/analytics/pages/AnalyticsPage'))
const CodePage = lazy(() => import('./features/code/pages/CodePage'))
const IntegrationsPage = lazy(() => import('./features/integrations/pages/IntegrationsPage'))
const PluginsPage = lazy(() => import('./features/plugins/pages/PluginsPage'))
const DesktopAnalyticsPage = lazy(() => import('./features/analytics/pages/DesktopAnalyticsPage'))
const SchedulePage = lazy(() => import('./features/schedule/pages/SchedulePage'))
const DocsPage = lazy(() => import('./features/docs/pages/DocsPage'))
const DocsDialog = lazy(() => import('./features/docs/components/DocsDialog'))
const ReportProblemDialog = lazy(() => import('./features/diagnostics/components/ReportProblemDialog'))
import { ProjectLayout } from './components/ProjectLayout'
import { ErrorBoundary } from './components/ErrorBoundary'
import { WelcomeScreen } from './components/WelcomeScreen'
import { ProfileEmptyScreen } from './features/cloud-profiles/components/ProfileEmptyScreen'
import { useShownProjects } from './features/cloud-profiles/hooks/useShownProjects'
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
import { SharedWebSocketProvider, useSharedWebSocket } from './hooks/useSharedWebSocket'
import { DesktopProvider, useDesktop, projectProviders } from './hooks/useDesktop'
import { useAttentionReturn } from './hooks/useAttentionReturn'
import { useMissionReplyNotifications } from './features/missions/hooks/useMissionReplyNotifications'
import { useDesktopUpdateNotifier } from './hooks/useDesktopUpdateNotifier'
import { useDesktopUpdateRemote } from './hooks/useDesktopUpdateRemote'
import { useTrayLabels } from './hooks/useTrayLabels'
import { useSuppressNativeContextMenu } from './hooks/useSuppressNativeContextMenu'
import { WS_URL } from './lib/ws-url'
import { hasRightSidebar, isGlobalRoute } from './lib/sidebar-layout'
import { TerminalsProvider, useTerminals, useProjectTerminals } from './features/terminals/context/TerminalsContext'
import { BottomPanel } from './features/terminals/components/terminal/BottomPanel'
import { StatusBar } from './components/StatusBar'
import { terminalLivesInMission } from './lib/terminal-placement'
import { toggleMissionTerminal } from './features/missions/lib/mission-terminal-actions'
import { TerminalPanelStatusToggle } from './components/TerminalPanelStatusToggle'
import { useUiMode } from './context/UiModeContext'
import { AgentWorkspaceProvider, useAgentWorkspace } from './features/missions/context/AgentWorkspaceContext'
import { AgentWorkspaceSidebar } from './features/missions/components/AgentWorkspaceSidebar'
import { AgentModeSurface } from './features/missions/components/AgentModeSurface'
import { AgentBrowserCaptureHost } from './features/missions/components/AgentBrowserCaptureHost'
import { MissionExtensionsProvider } from './features/missions/context/MissionExtensionsContext'
import { KeptAgreements } from './features/specs/components/intent-card/KeptAgreements'
import { SPEC_MISSION_EXTENSIONS } from './features/specs/components/SpecMissionRuns'
import { MessageHint } from './features/schedule/components/MessageHint'
import { ScheduleFenceCard } from './features/schedule/components/ScheduleFenceCard'
import { useSpecNotifications } from './features/specs/hooks/useSpecNotifications'
import { AgentChatProvider, useAgentChat } from './features/missions/context/AgentChatContext'
import { BackgroundProcessesProvider } from './features/background/context/BackgroundProcessesContext'
import { TicketDetailModalProvider } from './features/specs/context/TicketDetailModalContext'
import { WebViewModalProvider } from './features/browser/context/WebViewModalContext'
import { useA11yPrefs } from './lib/a11y-prefs'
import { LiveAnnouncer } from './components/LiveAnnouncer'
import { ThemeProvider, useTheme } from './features/settings/context/ThemeContext'
import { LanguageProvider } from './features/settings/context/LanguageContext'
import { FEATURE_CODE_EXPLORER, FEATURE_TERMINAL_PANEL, FEATURE_AGENT_CHAT } from './lib/feature-flags'
import { getGlobalRouteModeTransition } from './lib/global-route-mode-transition'
import { PlaceHistoryProvider, usePlaceHistory } from './hooks/usePlaceHistory'
import { InboxProvider, useInbox } from './features/inbox/context/InboxContext'
import { ResumeAfterRestartDialog } from './features/continuity/components/ResumeAfterRestartDialog'
import { InboxDialog } from './features/inbox/components/InboxDialog'
import { usePlaceParam } from './hooks/usePlaceParam'
import { useMissionPlaceSync } from './features/missions/hooks/useMissionPlaceSync'
import { MISSION_PARAM, OVERLAY_PARAM, PLACE_PUSH_STATE, PROJECT_PARAM, type OverlayKind } from './lib/places'
import { SPECRAILS_TOAST_CLASS_NAMES } from './lib/toast-class-names'
import { onOpenShellTool, type ShellTool } from './lib/shell-tool-events'
import { ProviderQuotaBridge } from './features/provider-quota/components/ProviderQuotaBridge'
import { ScheduleBridge } from './features/schedule/components/ScheduleBridge'


const STATUSBAR_HEIGHT_PX = 36

/**
 * Standard dialog header of Plugins shown over a mission: icon + DialogTitle +
 * the visible close button that `DialogHeader` renders, with a screen-reader
 * description.
 */
function PluginsDialogHeader() {
  const { t } = useTranslation('nav')
  return (
    <DialogHeader icon={<Puzzle />}>
      <DialogTitle>{t('arcSidebar.plugins')}</DialogTitle>
      <DialogDescription className="sr-only">{t('globalSurfaceModal.pluginsDescription')}</DialogDescription>
    </DialogHeader>
  )
}

// ─── Per-project route memory (in-memory only — resets on app restart) ───────

// Paths that should never be remembered as a project's "last visited" —
// re-entering a project should never land on a config/admin surface.
const ROUTE_MEMORY_EXCLUDE = new Set<string>(['/settings', '/settings/', '/plugins'])

// Global (cross-project) routes must never be saved or restored as a project's
// "last visited" surface — they aren't project-scoped, so persisting one would
// e.g. restore the global Plugins page when switching back to a project instead
// of that project's dashboard. Covers exact excludes + the /plugins and /docs
// route trees.
function isNonProjectRoute(path: string): boolean {
  return ROUTE_MEMORY_EXCLUDE.has(path) || path.startsWith('/plugins') || path.startsWith('/docs') || path.startsWith('/schedule')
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
    // (non-project) route like /plugins or /docs, which would otherwise be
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
  const { projects: shownProjects } = useShownProjects()
  const { cycleLeftMode, cycleRightMode } = useSidebarPin()
  const navigate = useNavigate()
  const location = useLocation()
  const terminals = useTerminals()
  const agentChat = useAgentChat()
  const inbox = useInbox()
  const { uiMode, setUiMode } = useUiMode()

  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<AppSettingsSection>('appearance')
  const [settingsSettingId, setSettingsSettingId] = useState<string | undefined>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsMounted = useMountOnOpen(settingsOpen)
  const closeSettings = () => { setSettingsOpen(false); setSettingsSettingId(undefined) }
  const [reportOpen, setReportOpen] = useState(false)
  const reportMounted = useMountOnOpen(reportOpen)
  // Pages inside features open a specific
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
  // Full-page modals are PLACES: `?overlay=plugins|docs|analytics`, pushed on
  // open so Back closes them. Analytics and Docs are URL-driven in both modes;
  // Plugins is a modal only in Mission mode (Board mode shows it as a route) so
  // its open flag stays state, kept in step with the URL below.
  const places = usePlaceHistory()
  const overlay = usePlaceParam(OVERLAY_PARAM)
  const uiModeRef = useRef(uiMode)
  uiModeRef.current = uiMode
  const overlayValueRef = useRef(overlay.value)
  overlayValueRef.current = overlay.value
  const { open: openOverlay, close: closeOverlayParam } = overlay
  const closeOverlay = useCallback((kind: OverlayKind) => {
    if (overlayValueRef.current === kind) closeOverlayParam()
  }, [closeOverlayParam])
  const analyticsOpen = overlay.value === 'analytics'
  const setAnalyticsOpen = useCallback((open: boolean) => {
    if (open) openOverlay('analytics')
    else closeOverlay('analytics')
  }, [openOverlay, closeOverlay])
  const docsOpen = overlay.value === 'docs'
  const [pluginsOpen, setPluginsOpen] = useState(false)
  const closePlugins = useCallback(() => {
    if (uiModeRef.current === 'agent' && overlayValueRef.current === 'plugins') closeOverlayParam()
    else setPluginsOpen(false)
  }, [closeOverlayParam])
  // In the desktop app Plugins opens in its own native window instead of this
  // modal; the browser keeps the modal.
  const pluginsInWindow = useNativeWindowHandoff({ open: pluginsOpen, openWindow: openPluginWindow, onOpened: closePlugins })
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

  // URL → modal flag, edge-triggered on the param changing (Back/Forward,
  // reload, an open that already wrote the URL). Opening never reads the flag
  // back, so the two sides cannot fight.
  const prevOverlayRef = useRef<string | null>(null)
  useEffect(() => {
    const value = overlay.value
    if (prevOverlayRef.current === value) return
    prevOverlayRef.current = value
    if (uiMode !== 'agent') return
    setPluginsOpen(value === 'plugins')
  }, [overlay.value, uiMode])

  // Restoring an entry in the OTHER mode's form: a place is never lost, but
  // Back/Forward must not flip the mode. Board mode shows Plugins as a route.
  useEffect(() => {
    if (uiMode === 'kanban' && overlay.value === 'plugins') navigate('/plugins', { replace: true })
  }, [uiMode, overlay.value, navigate])
  const workspace = useAgentWorkspace()

  // Progressive disclosure: opening a surface is a first use, so it keeps showing from then on.
  const disclosure = useInterfaceLevel()
  const { reveal } = disclosure
  useEffect(() => { if (uiMode === 'kanban') reveal('board') }, [uiMode, reveal])
  useEffect(() => { if (workspace.specsPaneOpen) reveal('specs') }, [workspace.specsPaneOpen, reveal])
  useEffect(() => { if (workspace.jobsPaneOpen) reveal('rails') }, [workspace.jobsPaneOpen, reveal])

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
    '/analytics',
    ...(FEATURE_CODE_EXPLORER ? ['/code'] : []),
    '/integrations',
    '/settings',
  ]
  useKeyboardShortcuts({
    onOpenCheatsheet: openCheatsheet,
    onToggleLeftSidebar: cycleLeftMode,
    onToggleRightSidebar: cycleRightMode,
    onToggleInbox: inbox?.toggleInbox,
    onSwitchProject: (index) => {
      const project = shownProjects[index - 1]
      if (project) setActiveProjectId(project.id)
    },
    onSwitchProjectPage: (index) => {
      const route = PROJECT_PAGES[index - 1]
      if (route) navigate(route)
    },
    onToggleTerminalPanel: FEATURE_TERMINAL_PANEL ? () => {
      // Inside a mission the shortcut goes to its terminal tab, and back.
      const mission = agentChat.active
      if (mission && terminalLivesInMission({ uiMode, onGlobalRoute: isGlobalRoute(location.pathname, uiMode), hasActiveMission: true })) {
        if (mission.pinned_project_id) void toggleMissionTerminal(terminals, mission.id, mission.pinned_project_id)
        return
      }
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

  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects]
  )
  // Specs: a rail that delivered or stopped, an amendment that waits for an answer.
  useSpecNotifications({ projectsById })
  // Attention (lib/attention): mission replies the person is not watching, and the
  // "N things need you" toast when the window comes back after notifications.
  useMissionReplyNotifications({ pathname: location.pathname })
  useAttentionReturn()

  const activeProject = projects.find((p) => p.id === activeProjectId)
  // Docs remains an in-place global route in both modes. Plugins is a board
  // page in Kanban mode and a modal surface over the current mission.
  const onGlobalRoute = isGlobalRoute(location.pathname, uiMode)
  // Inside a mission the terminal is a tab of its column: no bottom panel or status-bar toggle there.
  const inMission = terminalLivesInMission({ uiMode, onGlobalRoute, hasActiveMission: !!agentChat.active })
  const showRightSidebar = hasRightSidebar({ uiMode, pathname: location.pathname, hasActiveProject: !!activeProject })

  useLayoutEffect(() => {
    const transition = getGlobalRouteModeTransition({ uiMode, pathname: location.pathname, pluginsOpen })
    if (!transition) return

    if (transition.kind === 'modalize') {
      // The route entry the user just pushed (/plugins) is rewritten in place
      // to its modal form, so it stays ONE place in history.
      const params = new URLSearchParams(location.search)
      params.set(OVERLAY_PARAM, 'plugins')
      setPluginsOpen(true)
      navigate({ pathname: transition.backgroundPath, search: `?${params.toString()}` }, { replace: true })
      return
    }

    setPluginsOpen(false)
    if (location.pathname !== transition.path) {
      navigate(transition.path, { replace: true })
    }
  }, [
    activeProjectId,
    location.pathname,
    location.search,
    navigate,
    pluginsOpen,
    uiMode,
  ])

  // ─── Hoisted terminal panel (single instance, both modes) ───────────────────
  // BottomPanel lives here (not in ProjectLayout) so the terminal
  // survives when the center is the agent surface rather than a project route.
  // Exactly one BottomPanel/TerminalViewport is ever mounted → the terminal
  // single-adopter invariant holds.
  const { connectionStatus } = useSharedWebSocket()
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
    if (tool === 'analytics') setAnalyticsOpen(true)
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
        onOpenPlugins={() => { if (uiMode === 'agent') openOverlay('plugins'); else navigate('/plugins') }}
        onOpenSchedule={() => navigate('/schedule')}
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
          <ErrorBoundary place={[uiMode, activeProjectId, location.pathname, location.search].join(' ')} projectName={uiMode === 'kanban' && !onGlobalRoute ? activeProject?.name : undefined}>
          {uiMode === 'agent' && !onGlobalRoute ? (
            // Agent Mode replaces the routed dashboard; Docs still falls through
            // to <Routes>; Plugins opens a modal with an optional window action.
            <AgentModeSurface />
          ) : (
            <Suspense fallback={<div className="flex-1 flex items-center justify-center" role="status" aria-label={t('states.loading')}><RailMark size={64} state="travel" /></div>}>
              <Routes>
                <Route path="/docs" element={<DocsPage />} />
                {/* Scheduled rails: a GLOBAL route in both modes; the person stays on it and leaves it to open missions. */}
                <Route path="/schedule" element={<SchedulePage />} />
                <Route path="/settings" element={null} />
                <Route path="/docs/:category/:slug" element={<DocsPage />} />
                {/* Plugins — a GLOBAL route (cross-project), outside ProjectLayout.
                    In Mission mode it opens a modal over the current mission. */}
                <Route path="/plugins" element={<PluginsPage />} />
                {/* Project routes */}
                {projects.length === 0 ? (
                  <Route path="*" element={<ProfileEmptyScreen otherwise={<WelcomeScreen onAddProject={() => setAddDialogOpen(true)} />} />} />
                ) : activeProject ? (
                  <Route element={<ProjectLayout key={activeProject.id} />}>
                    <Route path="/" element={<DashboardPage />} />
                    <Route path="/analytics" element={<AnalyticsPage />} />
                    <Route path="/code" element={FEATURE_CODE_EXPLORER ? <CodePage /> : <Navigate to="/" replace />} />
                    <Route path="/integrations" element={<IntegrationsPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                ) : (
                  <Route path="*" element={<ProfileEmptyScreen otherwise={<WelcomeScreen onAddProject={() => setAddDialogOpen(true)} />} />} />
                )}
              </Routes>
            </Suspense>
          )}
          </ErrorBoundary>
        </main>

        {/* Hoisted terminal panel — single instance shared by both modes; the
            status bar's toggle opens it in either mode. */}
        {FEATURE_TERMINAL_PANEL && !inMission && activeProjectId && activeProject && (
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
        <ScheduleBridge />
        <StatusBar
          connectionStatus={connectionStatus}
          rightSlot={<TerminalPanelStatusToggle enabled={FEATURE_TERMINAL_PANEL && !inMission} projectId={activeProjectId} />}
        />
      </div>

      {/* The current mode's right sidebar stays mounted through Project Settings. */}
      {showRightSidebar && (uiMode === 'agent' ? <AgentWorkspaceSidebar /> : <ProjectRightSidebar />)}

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
      <AddProjectDialog open={addDialogOpen} onClose={() => setAddDialogOpen(false)}
        onProjectCreated={async (projectId, idea) => { try { await startProjectMission(projectId, idea) } catch (err) { notifyError(t('agent:workspaceMission.startFailed'), { detail: (err as Error).message }) } }}
        onTalkInMission={() => { void startWorkspaceMission().catch((err) => notifyError(t('agent:workspaceMission.startFailed'), { detail: (err as Error).message, retry: () => void startWorkspaceMission() })) }} />
      {/* App settings: a native window in the desktop app, this modal in the browser. */}
      <Surface
        id="app-settings"
        open={settingsOpen}
        params={{ section: settingsSection, settingId: settingsSettingId, onboarding: '1' }}
        onClose={closeSettings}
        onResult={(result) => {
          // Shell requests ("Open budget") arrive through useSurfaceShellRequests.
          if (isAppSettingsSurfaceResult(result)) replayTour()
        }}
      >
        {settingsMounted && (
          <ErrorBoundary dialog={{ open: settingsOpen, onClose: closeSettings }}><Suspense fallback={null}>
            <SettingsDialog initialSection={settingsSection} initialSettingId={settingsSettingId} open={settingsOpen} onClose={closeSettings} onOpenOnboarding={() => { setSettingsOpen(false); replayTour() }} />
          </Suspense></ErrorBoundary>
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
          <ErrorBoundary dialog={{ open: true, onClose: closeProjectSettings }}><Suspense fallback={null}>
            <ProjectSettingsDialog target={projectSettings} onClose={closeProjectSettings} />
          </Suspense></ErrorBoundary>
        </Surface>
      )}

      {reportMounted && (
        <ErrorBoundary dialog={{ open: reportOpen, onClose: () => setReportOpen(false) }}><Suspense fallback={null}>
          <ReportProblemDialog open={reportOpen} onOpenChange={setReportOpen} />
        </Suspense></ErrorBoundary>
      )}

      <ErrorBoundary dialog={{ open: analyticsOpen, onClose: () => setAnalyticsOpen(false) }}>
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
      </ErrorBoundary>

      <ErrorBoundary dialog={{ open: pluginsOpen && !pluginsInWindow, onClose: closePlugins }}>
      <Dialog open={pluginsOpen && !pluginsInWindow} onOpenChange={(open) => { if (!open) closePlugins() }}>
        <DialogContent size="fullscreen" data-testid="plugins-modal">
          <PluginsDialogHeader />
          <DialogBody className="p-0 overflow-auto">
            <Suspense fallback={null}><PluginsPage onWindowOpened={closePlugins} inDialog /></Suspense>
          </DialogBody>
        </DialogContent>
      </Dialog>
      </ErrorBoundary>

      <ErrorBoundary dialog={{ open: docsOpen, onClose: closeDocs }}><Suspense fallback={null}>
        <DocsDialog open={docsOpen} onClose={closeDocs} target={docsTarget} />
      </Suspense></ErrorBoundary>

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
  // body-portalled modal layers (Radix dialogs z-50, TicketDetailModal z-[68],
  // browser-capture z-[80]) no matter its own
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
 * Settings window opens at once (the host keeps one ready after that).
 */
function useSurfaceWindowPrewarm(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => { void prewarmSurfaceWindow().catch(() => {}) }, SURFACE_PREWARM_DELAY_MS)
    return () => clearTimeout(timer)
  }, [enabled])
}

/** What builds on missions: the Specs they define and build, and what waits for an hour. */
const MISSION_EXTENSIONS = Object.freeze({ ...SPEC_MISSION_EXTENSIONS, fenceCards: Object.freeze({ 'schedule-plan': ScheduleFenceCard }), ComposerNote: MessageHint })

function AppRoutes() {
  const secondary = isMissionWindowRoute()
  const surface = surfaceWindowRoute()
  useSurfaceWindowPrewarm(!secondary && !surface && !isSpareSurfaceWindow() && !isPluginWindowRoute())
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
  if (isPluginWindowRoute()) return (
    <SharedWebSocketProvider url={WS_URL}><ThemeProvider><LanguageProvider>
      <DesktopProvider isolated><UiModeProvider initialMode="agent" persist={false}>
        <div className="h-screen flex flex-col overflow-hidden">
          <TitleBar showSidebarToggles={false} />
          <InterfaceLevelProvider>
            <Suspense fallback={null}><div className="flex-1 min-h-0"><PluginsPage /></div></Suspense>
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
                <SidebarPinProvider>
                  <InboxOwner enabled={!secondary}>
                  <TitleBar showSidebarToggles={!secondary} overlay={!secondary} />
                  <TerminalsProviderWithDesktop>
                      {/* AgentWorkspaceProvider wraps AgentChatProvider so the
                          floating panel (rendered INSIDE AgentChatProvider's own
                          JSX, next to {children}) also sees the real workspace
                          context — its composer must adopt browser captures. */}
                      <AgentWorkspaceProvider>
                      <MissionWindowsProvider secondary={secondary}>
                      {/* The Spec a conversation defines and builds leads the mission's run strip. */}
                      <MissionExtensionsProvider value={MISSION_EXTENSIONS}>
                      <AgentChatProvider>
                        <BackgroundProcessesProvider>
                        <TicketDetailModalProvider>
                          <WebViewModalProvider>
                            <MissionWindowBindings />
                            <MissionWindowError />
                            {secondary ? <MissionWindowSurface /> : <InterfaceLevelProvider><DesktopApp /></InterfaceLevelProvider>}
                            {!secondary && <MissionOpenRequests />}
                            <KeptAgreements />
                            <AgentBrowserCaptureHost />
                            <LiveAnnouncer />
                            <ThemedToaster />
                          </WebViewModalProvider>
                        </TicketDetailModalProvider>
                        </BackgroundProcessesProvider>
                      </AgentChatProvider>
                      </MissionExtensionsProvider>
                      </MissionWindowsProvider>
                      </AgentWorkspaceProvider>
                  </TerminalsProviderWithDesktop>
                  </InboxOwner>
                </SidebarPinProvider>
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
      {/* The last one: whatever fails outside the places that have their own, in any window. */}
      <div className="h-screen"><ErrorBoundary><AppRoutes /></ErrorBoundary></div>
    </MotionConfig>
  )
}
