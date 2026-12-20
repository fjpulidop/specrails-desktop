import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentAttachment } from '../lib/agent-api'
import type { MissionWindowSnapshot } from '../lib/mission-windows'

/**
 * Coordinates the Agent-Mode "On workspace" tools (the Rails, Files, Analytics
 * and Specs side panes, and Browser capture) between the right
 * `AgentWorkspaceSidebar` (triggers) and the center `AgentModeSurface`
 * (renderers). Terminal is not tracked here: it is driven directly through
 * `TerminalsContext`. The Rails pane keeps the name `jobsPane` it has in the
 * saved window snapshots.
 */
interface AgentWorkspaceContextValue {
  codePaneOpen: boolean
  openCodePane: () => void
  closeCodePane: () => void
  toggleCodePane: () => void
  /** The Rails pane: the Specs the agent builds alone in this project. */
  jobsPaneOpen: boolean
  openJobsPane: () => void
  closeJobsPane: () => void
  toggleJobsPane: () => void
  analyticsPaneOpen: boolean
  openAnalyticsPane: () => void
  closeAnalyticsPane: () => void
  toggleAnalyticsPane: () => void
  /** The project's backlog (specs + status) listed beside the conversation. */
  specsPaneOpen: boolean
  openSpecsPane: () => void
  closeSpecsPane: () => void
  toggleSpecsPane: () => void
  browserOpen: boolean
  browserOwnerId: string | null
  browserUrl: string | null
  setBrowserUrl: (url: string) => void
  captureWorkspace: () => MissionWindowSnapshot['workspace']
  restoreWorkspace: (snapshot: MissionWindowSnapshot['workspace']) => void
  openBrowser: () => void
  closeBrowser: () => void
  /** Browser captures already uploaded as agent attachments, waiting for the
   *  composer to adopt them as chips (they ride the next manual send). */
  pendingCaptures: AgentAttachment[]
  queueCapture: (att: AgentAttachment) => void
  consumePendingCaptures: () => AgentAttachment[]
}

const AgentWorkspaceContext = createContext<AgentWorkspaceContextValue | null>(null)

export function AgentWorkspaceProvider({ children }: { children: ReactNode }) {
  const [codePaneOpen, setCodePaneOpen] = useState(false)
  const [jobsPaneOpen, setJobsPaneOpen] = useState(false)
  const [analyticsPaneOpen, setAnalyticsPaneOpen] = useState(false)
  const [specsPaneOpen, setSpecsPaneOpen] = useState(false)
  const [browserOpen, setBrowserOpen] = useState(false)
  // Latest pane flags for the stable toggles (read synchronously, no stale closure).
  const codePaneOpenRef = useRef(codePaneOpen)
  codePaneOpenRef.current = codePaneOpen
  const jobsPaneOpenRef = useRef(jobsPaneOpen)
  jobsPaneOpenRef.current = jobsPaneOpen
  const analyticsPaneOpenRef = useRef(analyticsPaneOpen)
  analyticsPaneOpenRef.current = analyticsPaneOpen
  const specsPaneOpenRef = useRef(specsPaneOpen)
  specsPaneOpenRef.current = specsPaneOpen
  const [browserOwnerId, setBrowserOwnerId] = useState<string | null>(null)
  const [browserUrl, setBrowserUrl] = useState<string | null>(null)
  const [pendingCaptures, setPendingCaptures] = useState<AgentAttachment[]>([])

  // Rails / Files / Analytics / Specs are mutually exclusive side panes: opening or
  // toggling one ON closes the others so the conversation column keeps a
  // readable width (it holds a 360px floor) instead of being squeezed by a stack.
  const showOnlyPane = useCallback((pane: 'jobs' | 'code' | 'analytics' | 'specs') => {
    setJobsPaneOpen(pane === 'jobs')
    setCodePaneOpen(pane === 'code')
    setAnalyticsPaneOpen(pane === 'analytics')
    setSpecsPaneOpen(pane === 'specs')
  }, [])
  const openCodePane = useCallback(() => showOnlyPane('code'), [showOnlyPane])
  const closeCodePane = useCallback(() => setCodePaneOpen(false), [])
  const toggleCodePane = useCallback(() => {
    if (codePaneOpenRef.current) setCodePaneOpen(false)
    else showOnlyPane('code')
  }, [showOnlyPane])
  const openJobsPane = useCallback(() => showOnlyPane('jobs'), [showOnlyPane])
  const closeJobsPane = useCallback(() => setJobsPaneOpen(false), [])
  const toggleJobsPane = useCallback(() => {
    if (jobsPaneOpenRef.current) setJobsPaneOpen(false)
    else showOnlyPane('jobs')
  }, [showOnlyPane])
  const openAnalyticsPane = useCallback(() => showOnlyPane('analytics'), [showOnlyPane])
  const closeAnalyticsPane = useCallback(() => setAnalyticsPaneOpen(false), [])
  const toggleAnalyticsPane = useCallback(() => {
    if (analyticsPaneOpenRef.current) setAnalyticsPaneOpen(false)
    else showOnlyPane('analytics')
  }, [showOnlyPane])
  const openSpecsPane = useCallback(() => showOnlyPane('specs'), [showOnlyPane])
  const closeSpecsPane = useCallback(() => setSpecsPaneOpen(false), [])
  const toggleSpecsPane = useCallback(() => {
    if (specsPaneOpenRef.current) setSpecsPaneOpen(false)
    else showOnlyPane('specs')
  }, [showOnlyPane])
  const openBrowser = useCallback(() => { setBrowserOwnerId(crypto.randomUUID()); setBrowserOpen(true) }, [])
  const closeBrowser = useCallback(() => setBrowserOpen(false), [])
  // The queue ALSO lives in a ref: `consumePendingCaptures` must return the
  // pending items synchronously, and reading them inside a functional setState
  // updater is NOT reliable — React only runs the updater eagerly when the
  // hook's update queue is empty, otherwise it defers it and the consumer saw
  // `[]` (the captured screenshot silently never became a composer chip).
  const pendingCapturesRef = useRef<AgentAttachment[]>([])
  const queueCapture = useCallback((att: AgentAttachment) => {
    pendingCapturesRef.current = [...pendingCapturesRef.current, att]
    setPendingCaptures(pendingCapturesRef.current)
  }, [])
  const consumePendingCaptures = useCallback(() => {
    const taken = pendingCapturesRef.current
    if (taken.length) {
      pendingCapturesRef.current = []
      setPendingCaptures([])
    }
    return taken
  }, [])

  const restoreWorkspace = useCallback((snapshot: MissionWindowSnapshot['workspace']) => {
    // Panes are exclusive: a legacy snapshot with several open keeps the first
    // in the order jobs → code → analytics → specs.
    const jobs = snapshot.jobsPaneOpen
    const code = !jobs && snapshot.codePaneOpen
    const analytics = !jobs && !code && snapshot.analyticsPaneOpen
    setJobsPaneOpen(jobs)
    setCodePaneOpen(code)
    setAnalyticsPaneOpen(analytics)
    setSpecsPaneOpen(!jobs && !code && !analytics && snapshot.specsPaneOpen === true)
    setBrowserOwnerId(snapshot.browserOwnerId ?? null)
    setBrowserUrl(snapshot.browserUrl ?? null)
    setBrowserOpen(snapshot.browserOpen)
    pendingCapturesRef.current = snapshot.pendingCaptures
    setPendingCaptures(snapshot.pendingCaptures)
  }, [])
  const captureWorkspace = useCallback((): MissionWindowSnapshot['workspace'] => ({
    codePaneOpen, jobsPaneOpen, analyticsPaneOpen, specsPaneOpen, browserOpen, browserOwnerId, browserUrl,
    pendingCaptures: pendingCapturesRef.current,
  }), [codePaneOpen, jobsPaneOpen, analyticsPaneOpen, specsPaneOpen, browserOpen, browserOwnerId, browserUrl])

  const value = useMemo(
    () => ({
      codePaneOpen, openCodePane, closeCodePane, toggleCodePane,
      jobsPaneOpen, openJobsPane, closeJobsPane, toggleJobsPane,
      analyticsPaneOpen, openAnalyticsPane, closeAnalyticsPane, toggleAnalyticsPane,
      specsPaneOpen, openSpecsPane, closeSpecsPane, toggleSpecsPane,
      browserOpen, openBrowser, closeBrowser, browserOwnerId, browserUrl, setBrowserUrl, captureWorkspace, restoreWorkspace,
      pendingCaptures, queueCapture, consumePendingCaptures,
    }),
    [browserOwnerId, browserUrl, captureWorkspace, restoreWorkspace, codePaneOpen, openCodePane, closeCodePane, toggleCodePane, jobsPaneOpen, openJobsPane, closeJobsPane, toggleJobsPane, analyticsPaneOpen, openAnalyticsPane, closeAnalyticsPane, toggleAnalyticsPane, specsPaneOpen, openSpecsPane, closeSpecsPane, toggleSpecsPane, browserOpen, openBrowser, closeBrowser, pendingCaptures, queueCapture, consumePendingCaptures],
  )
  return <AgentWorkspaceContext.Provider value={value}>{children}</AgentWorkspaceContext.Provider>
}

const NOOP: AgentWorkspaceContextValue = {
  codePaneOpen: false,
  openCodePane: () => {},
  closeCodePane: () => {},
  toggleCodePane: () => {},
  jobsPaneOpen: false,
  openJobsPane: () => {},
  closeJobsPane: () => {},
  toggleJobsPane: () => {},
  analyticsPaneOpen: false,
  openAnalyticsPane: () => {},
  closeAnalyticsPane: () => {},
  toggleAnalyticsPane: () => {},
  specsPaneOpen: false,
  openSpecsPane: () => {},
  closeSpecsPane: () => {},
  toggleSpecsPane: () => {},
  browserOwnerId: null, browserUrl: null, setBrowserUrl: () => {},
  captureWorkspace: () => ({ codePaneOpen: false, jobsPaneOpen: false, analyticsPaneOpen: false, browserOpen: false, pendingCaptures: [] }),
  restoreWorkspace: () => {},
  browserOpen: false,
  openBrowser: () => {},
  closeBrowser: () => {},
  pendingCaptures: [],
  queueCapture: () => {},
  consumePendingCaptures: () => [],
}

export function useAgentWorkspace(): AgentWorkspaceContextValue {
  return useContext(AgentWorkspaceContext) ?? NOOP
}
