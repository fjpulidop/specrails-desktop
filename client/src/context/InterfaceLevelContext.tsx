import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { SharedWebSocketContext } from '../hooks/useSharedWebSocket'
import {
  applyInterfacePatch, fetchInterfaceState, hasHiddenConcepts, isConceptVisible, isHintPending, patchInterfaceState,
  readCachedInterfaceState, readInterfaceState, writeCachedInterfaceState,
  type ConceptHintId, type DisclosureConcept, type InterfaceLevel, type InterfaceState,
} from '../lib/interface-level'

/**
 * Progressive disclosure in the main window: the interface level the server
 * resolved (`GET /api/interface`), the first-use flags a surface sets when it
 * opens, and the "coming from Claude Code / Codex" hints, each claimed once.
 *
 * Without the provider (other windows, isolated tests) everything shows and no
 * hint appears: the same as an unknown state.
 */
export interface InterfaceLevelValue {
  /** The last known state; null until known (everything shows meanwhile). */
  state: InterfaceState | null
  /** The server answered in this session: hints may be claimed. */
  fresh: boolean
  isVisible: (concept: DisclosureConcept) => boolean
  /** True once per hint and session when it was never shown; records it as seen. */
  claimHint: (id: ConceptHintId) => boolean
  /** A first use (the person opened the surface, the agent offered it). */
  reveal: (concept: DisclosureConcept) => void
  setLevel: (level: InterfaceLevel) => Promise<void>
  /** Shows every hint again. */
  resetHints: () => Promise<void>
}

const NOOP: InterfaceLevelValue = {
  state: null,
  fresh: false,
  isVisible: () => true,
  claimHint: () => false,
  reveal: () => {},
  setLevel: async () => {},
  resetHints: async () => {},
}

const InterfaceLevelContext = createContext<InterfaceLevelValue | null>(null)

/** What can make a hidden concept useful: re-read (debounced) only while something is hidden. */
const USAGE_EVENTS = new Set([
  'ticket_created', 'spec_gen_done', 'smash.completed', 'rail.updated', 'rail.job_started', 'job_started',
  'flow.state', 'loop.run_started', 'desktop.project_added', 'desktop.project_removed',
])
const USAGE_REFRESH_MS = 1500

export function InterfaceLevelProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<InterfaceState | null>(readCachedInterfaceState)
  const [fresh, setFresh] = useState(false)
  const stateRef = useRef(state)
  const freshRef = useRef(fresh)
  const claimed = useRef(new Set<ConceptHintId>())
  // First uses before the server answered wait for it (a surface opened during startup still counts).
  const queued = useRef(new Set<DisclosureConcept>())
  const revealRef = useRef<(concept: DisclosureConcept) => void>(() => {})

  const apply = useCallback((next: InterfaceState | null, fromServer = false) => {
    if (!next) return
    stateRef.current = next
    setState(next)
    writeCachedInterfaceState(next)
    if (!fromServer) return
    // Hints shown again elsewhere (Settings, MCP) may be claimed again in this session.
    for (const id of claimed.current) if (!next.hintsSeen.includes(id)) claimed.current.delete(id)
    if (freshRef.current) return
    freshRef.current = true
    setFresh(true)
    const waiting = [...queued.current]
    queued.current.clear()
    for (const concept of waiting) revealRef.current(concept)
  }, [])

  const refresh = useCallback(async () => {
    try { apply(await fetchInterfaceState(), true) } catch { /* keep the last known state; unknown shows everything */ }
  }, [apply])
  useEffect(() => { void refresh() }, [refresh])

  const ws = useContext(SharedWebSocketContext)
  const handlerId = `interface-level:${useId()}`
  const registerHandler = ws?.registerHandler
  const unregisterHandler = ws?.unregisterHandler
  useEffect(() => {
    if (!registerHandler || !unregisterHandler) return
    let timer: ReturnType<typeof setTimeout> | undefined
    registerHandler(handlerId, (message) => {
      const msg = message as { type?: unknown; state?: unknown } | null
      if (!msg || typeof msg.type !== 'string') return
      if (msg.type === 'desktop.interface') { apply(readInterfaceState(msg.state), true); return }
      if (!USAGE_EVENTS.has(msg.type) || !hasHiddenConcepts(stateRef.current)) return
      clearTimeout(timer)
      timer = setTimeout(() => { void refresh() }, USAGE_REFRESH_MS)
    })
    return () => { clearTimeout(timer); unregisterHandler(handlerId) }
  }, [registerHandler, unregisterHandler, handlerId, apply, refresh])

  const revealing = useRef(new Set<DisclosureConcept>())
  const reveal = useCallback((concept: DisclosureConcept) => {
    if (!freshRef.current) { queued.current.add(concept); return }
    const current = stateRef.current
    if (!current || current.effective === 'full' || current.revealed.includes(concept) || revealing.current.has(concept)) return
    revealing.current.add(concept)
    apply(applyInterfacePatch(current, { reveal: [concept] }))
    void patchInterfaceState({ reveal: [concept] })
      .then((next) => apply(next, true))
      .catch(() => { /* shown for this session; the next first use records it */ })
      .finally(() => revealing.current.delete(concept))
  }, [apply])
  revealRef.current = reveal

  const claimHint = useCallback((id: ConceptHintId) => {
    const current = stateRef.current
    if (!freshRef.current || !current || !isHintPending(current, id) || claimed.current.has(id)) return false
    claimed.current.add(id)
    apply(applyInterfacePatch(current, { seeHints: [id] }))
    void patchInterfaceState({ seeHints: [id] }).then((next) => apply(next, true)).catch(() => {})
    return true
  }, [apply])

  const setLevel = useCallback(async (level: InterfaceLevel) => {
    const before = stateRef.current
    if (before) apply(applyInterfacePatch(before, { level }))
    try {
      apply(await patchInterfaceState({ level }), true)
    } catch (error) {
      if (before) apply(before)
      throw error
    }
  }, [apply])

  const resetHints = useCallback(async () => {
    apply(await patchInterfaceState({ hintsSeen: [] }), true)
    claimed.current.clear()
  }, [apply])

  const value = useMemo<InterfaceLevelValue>(() => ({
    state,
    fresh,
    isVisible: (concept) => isConceptVisible(state, concept),
    claimHint,
    reveal,
    setLevel,
    resetHints,
  }), [state, fresh, claimHint, reveal, setLevel, resetHints])

  return <InterfaceLevelContext.Provider value={value}>{children}</InterfaceLevelContext.Provider>
}

export function useInterfaceLevel(): InterfaceLevelValue {
  return useContext(InterfaceLevelContext) ?? NOOP
}
