import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, type ReactNode } from 'react'
import {
  THEMES,
  DEFAULT_THEME_PREFERENCE,
  LEGACY_THEME_ID_MAP,
  THEME_LOCAL_STORAGE_KEY,
  isGraphite,
  isThemeId,
  resolveTheme,
  type ThemeId,
  type ThemePreference,
  type ThemeDescriptor,
} from '../lib/themes'
import { getActiveTheme } from '../lib/theme-palette'
import { getDesktopToken } from '../../../lib/auth'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'

/**
 * Build headers including the app auth token. Defense-in-depth: the global
 * fetch interceptor in `lib/auth.ts` also attaches X-Desktop-Token to /api/*
 * requests, but explicit attachment here means theme switches work even if
 * the interceptor has not yet been installed (e.g. very early in boot, or
 * in test environments that bypass `installFetchInterceptor`).
 */
function authedHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra }
  const token = getDesktopToken()
  if (token) headers['X-Desktop-Token'] = token
  return headers
}

interface ThemeContextValue {
  /** Current active theme descriptor — re-renders consumers on change. */
  theme: ThemeDescriptor
  /** Theme on screen. */
  themeId: ThemeId
  /** What the person chose: a theme, or `system` (Graphite following the OS appearance). */
  preference: ThemePreference
  /** Switch theme: updates DOM, localStorage, and persists to server. */
  setTheme: (next: ThemePreference) => Promise<void>
  /** True while a switch is in flight (server PATCH pending). */
  isUpdating: boolean
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function normalizePreference(value: unknown): ThemePreference | null {
  if (value === 'system' || isThemeId(value)) return value
  if (typeof value === 'string') return LEGACY_THEME_ID_MAP[value] ?? null
  return null
}

const SYSTEM_LIGHT = '(prefers-color-scheme: light)'

function systemIsLight(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(SYSTEM_LIGHT).matches === true
}

function readStorage(): string | null {
  if (typeof localStorage === 'undefined') return null
  try { return localStorage.getItem(THEME_LOCAL_STORAGE_KEY) } catch { return null }
}

function readBootPreference(): ThemePreference {
  if (typeof document === 'undefined') return DEFAULT_THEME_PREFERENCE
  const stored = readStorage()
  if (stored === 'system') return 'system'
  const attr = document.documentElement.dataset.theme
  const attrTheme = normalizePreference(attr)
  if (attrTheme) {
    // Nothing chosen yet: the boot script painted Graphite after the system.
    if (stored === null && attrTheme !== 'system' && isGraphite(attrTheme)) return 'system'
    if (attrTheme !== attr) {
      applyPreference(attrTheme)
      persistToLocalStorage(attrTheme)
    }
    return attrTheme
  }
  const storedTheme = normalizePreference(stored)
  if (!storedTheme) return DEFAULT_THEME_PREFERENCE
  if (storedTheme !== stored) {
    applyPreference(storedTheme)
    persistToLocalStorage(storedTheme)
  }
  return storedTheme
}

function applyPreference(preference: ThemePreference): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const next = resolveTheme(preference, systemIsLight())
  if (root.dataset.theme === next) return
  // One cut: no control eases its colours on its own clock (globals.css).
  root.dataset.themeSwitching = ''
  root.dataset.theme = next
  window.setTimeout(() => { delete root.dataset.themeSwitching }, 60)
}

function persistToLocalStorage(preference: ThemePreference): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.setItem(THEME_LOCAL_STORAGE_KEY, preference) } catch { /* ignore */ }
}

interface ThemeProviderProps {
  children: ReactNode
  /**
   * Test seam: override fetch/PATCH targets. Defaults to real `/api/theme`.
   */
  endpoint?: string
}

export function ThemeProvider({ children, endpoint = '/api/theme' }: ThemeProviderProps) {
  const [preference, setPreference] = useState<ThemePreference>(() => readBootPreference())
  const [systemLight, setSystemLight] = useState(systemIsLight)
  const themeId = resolveTheme(preference, systemLight)
  const [isUpdating, setIsUpdating] = useState(false)
  const reconciledOnMount = useRef(false)
  const chosenHere = useRef(false)
  const mounted = useRef(true)

  // The server's choice is the one every window shows. A theme picked here while the
  // answer was on its way wins over it.
  const adoptServerChoice = useCallback(async (): Promise<void> => {
    chosenHere.current = false
    try {
      const res = await fetch(endpoint, { headers: authedHeaders() })
      if (!res.ok) return
      const data = (await res.json()) as { theme?: unknown }
      if (!mounted.current || chosenHere.current) return
      const serverPreference = normalizePreference(data.theme)
      if (!serverPreference) return
      applyPreference(serverPreference)
      setPreference(serverPreference)
      persistToLocalStorage(serverPreference)
    } catch {
      // Server unreachable — keep boot value. No throw, no toast: this is
      // a best-effort reconcile, not a blocking operation.
    }
  }, [endpoint])

  useEffect(() => {
    mounted.current = true
    if (!reconciledOnMount.current) {
      reconciledOnMount.current = true
      void adoptServerChoice()
    }
    return () => { mounted.current = false }
  }, [adoptServerChoice])

  // It was changed on another computer of the same person.
  useDesktopMessage('desktop.settings_changed', () => { void adoptServerChoice() })

  // Another window (a native Settings window, another tab) changed the theme:
  // adopt it without persisting again.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_LOCAL_STORAGE_KEY) return
      const next = normalizePreference(event.newValue)
      if (!next) return
      applyPreference(next)
      setPreference(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // The system switched between light and dark: follow it, live, unless a theme was chosen.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(SYSTEM_LIGHT)
    const onChange = () => {
      setSystemLight(query.matches)
      if (preference === 'system') applyPreference('system')
    }
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [preference])

  const setTheme = useCallback(async (next: ThemePreference): Promise<void> => {
    if (next === preference) return
    const previous = preference
    chosenHere.current = true

    // Optimistic apply: paint immediately, mirror to localStorage.
    applyPreference(next)
    persistToLocalStorage(next)
    setPreference(next)
    setIsUpdating(true)

    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: authedHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ theme: next }),
      })
      if (!res.ok) throw new Error(`server rejected theme: ${res.status}`)
    } catch (err) {
      // Revert on failure — restore previous theme everywhere.
      applyPreference(previous)
      persistToLocalStorage(previous)
      setPreference(previous)
      throw err
    } finally {
      setIsUpdating(false)
    }
  }, [preference, endpoint])

  // Memoise so the many useActiveTheme/useTheme consumers (charts, xterm, code
  // explorer, …) only re-render on an actual theme/isUpdating change.
  const value = useMemo<ThemeContextValue>(
    () => ({ theme: THEMES[themeId], themeId, preference, setTheme, isUpdating }),
    [themeId, preference, setTheme, isUpdating],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider')
  return ctx
}

/**
 * Non-throwing variant. Returns null when no `<ThemeProvider>` is mounted —
 * useful for low-level providers (e.g. TerminalsContext) that should still
 * render in tests that exercise them in isolation. Production renders mount
 * ThemeProvider above these consumers, so the null branch never hits at
 * runtime — only in unit tests.
 */
export function useThemeOptional(): ThemeContextValue | null {
  return useContext(ThemeContext)
}

/**
 * Read-only theme accessor with a graceful fallback. Always returns a
 * `ThemeDescriptor`:
 *  - Inside a `<ThemeProvider>`: returns the active context theme (and
 *    re-renders on theme change).
 *  - Outside any provider (unit tests, isolated previews): falls back to
 *    `getActiveTheme()` reading `document.documentElement.dataset.theme` —
 *    static, but correct for the boot frame.
 *
 * Use this in presentational components (charts, decorative UI) that
 * shouldn't crash when mounted without a provider in test fixtures.
 */
export function useActiveTheme(): ThemeDescriptor {
  const ctx = useContext(ThemeContext)
  if (ctx) return ctx.theme
  return getActiveTheme()
}
