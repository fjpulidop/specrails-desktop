import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

/**
 * Each sidebar is either shown (docked: it takes its width from the content,
 * never floats over it) or hidden. The ids keep their historical names so the
 * stored values of earlier versions stay readable.
 */
export type SidebarMode = 'pinned-open' | 'pinned-collapsed'

const STORAGE_KEY_LEFT = 'specrails-desktop:sidebar-mode:left'
const STORAGE_KEY_RIGHT = 'specrails-desktop:sidebar-mode:right'
/** New users get the project/mission navigation shown; the right sidebar stays hidden. */
const DEFAULT_LEFT_MODE: SidebarMode = 'pinned-open'
const DEFAULT_RIGHT_MODE: SidebarMode = 'pinned-collapsed'

function readMode(key: string, fallback: SidebarMode): SidebarMode {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === 'pinned-open' || raw === 'pinned-collapsed') return raw
    // Earlier versions had a third, floating 'unpinned' mode: it reads as hidden.
    if (raw === 'unpinned') return 'pinned-collapsed'
  } catch {
    // localStorage unavailable (private mode, SSR, etc.) — fall through
  }
  return fallback
}

function writeMode(key: string, mode: SidebarMode): void {
  try {
    window.localStorage.setItem(key, mode)
  } catch {
    // best-effort: ignore quota / private-mode failures
  }
}

const toggle = (mode: SidebarMode): SidebarMode => (mode === 'pinned-open' ? 'pinned-collapsed' : 'pinned-open')

interface SidebarPinContextValue {
  leftMode: SidebarMode
  rightMode: SidebarMode
  setLeftMode: (mode: SidebarMode) => void
  setRightMode: (mode: SidebarMode) => void
  /** Show ↔ hide (title bar button, ⌘B, ⌘K). */
  cycleLeftMode: () => void
  /** Show ↔ hide (title bar button, ⌥⌘B, ⌘K). */
  cycleRightMode: () => void
}

const SidebarPinContext = createContext<SidebarPinContextValue>({
  leftMode: DEFAULT_LEFT_MODE,
  rightMode: DEFAULT_RIGHT_MODE,
  setLeftMode: () => {},
  setRightMode: () => {},
  cycleLeftMode: () => {},
  cycleRightMode: () => {},
})

export function SidebarPinProvider({ children }: { children: ReactNode }) {
  const [leftMode, setLeftModeState] = useState<SidebarMode>(() => readMode(STORAGE_KEY_LEFT, DEFAULT_LEFT_MODE))
  const [rightMode, setRightModeState] = useState<SidebarMode>(() => readMode(STORAGE_KEY_RIGHT, DEFAULT_RIGHT_MODE))

  useEffect(() => { writeMode(STORAGE_KEY_LEFT, leftMode) }, [leftMode])
  useEffect(() => { writeMode(STORAGE_KEY_RIGHT, rightMode) }, [rightMode])

  const setLeftMode = useCallback((mode: SidebarMode) => setLeftModeState(mode), [])
  const setRightMode = useCallback((mode: SidebarMode) => setRightModeState(mode), [])
  const cycleLeftMode = useCallback(() => setLeftModeState(toggle), [])
  const cycleRightMode = useCallback(() => setRightModeState(toggle), [])

  // Memoised so consumers only re-render when a mode changes (the setters are stable).
  const value = useMemo(
    () => ({ leftMode, rightMode, setLeftMode, setRightMode, cycleLeftMode, cycleRightMode }),
    [leftMode, rightMode, setLeftMode, setRightMode, cycleLeftMode, cycleRightMode],
  )

  return (
    <SidebarPinContext.Provider value={value}>
      {children}
    </SidebarPinContext.Provider>
  )
}

export function useSidebarPin() {
  return useContext(SidebarPinContext)
}
