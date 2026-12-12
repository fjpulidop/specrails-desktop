import { useEffect, useState, useCallback } from 'react'
import { API_ORIGIN } from '../../../lib/origin'

export type Platform = 'darwin' | 'win32' | 'linux'

export interface SetupPrerequisite {
  /** node/npm/npx/git/gh for tools; the adapter id for provider CLIs. */
  key: string
  /** 'tool' (node/npm/npx/git/gh/uv) vs a registered AI CLI provider. */
  kind?: 'tool' | 'provider'
  label: string
  command: string
  required: boolean
  installed: boolean
  /** True when `installed` AND `<command> --version` exits 0. Server adds this in the broken-symlink fix. */
  executable?: boolean
  version?: string
  /** Absolute path returned by `which`, when found. Optional — server may omit. */
  resolvedPath?: string
  /** Raw spawn failure detail when `installed && !executable`. */
  executionError?: string
  minVersion?: string
  meetsMinimum: boolean
  installUrl: string
  installHint: string
  /** True when this tool is provided by the bundled runtime (desktop mode only). */
  bundled?: true
  /** Desktop mode: 'corrupted-bundle' when the bundled binary fails --version probe. */
  error?: 'corrupted-bundle'
  /** gh only: whether `gh auth token` found a credential (offline check). */
  authenticated?: boolean
}

export interface SetupPrerequisitesStatus {
  ok: boolean
  platform: Platform
  prerequisites: SetupPrerequisite[]
  missingRequired: SetupPrerequisite[]
}

interface UsePrerequisitesResult {
  status: SetupPrerequisitesStatus | null
  /** True while there is no status yet, or while an explicit recheck runs. */
  isLoading: boolean
  error: Error | null
  /** Probe again now (after installing a tool). The last status stays shown meanwhile. */
  recheck: () => Promise<void>
}

export interface UsePrerequisitesOptions {
  /**
   * Whether the surface that shows the prerequisites is open. Only an open one
   * reads them (and re-reads on window focus): each read may make the server
   * probe ~16 tools. Default true.
   */
  enabled?: boolean
}

const CACHE_TTL_MS = 60_000

interface CacheState {
  data: SetupPrerequisitesStatus | null
  fetchedAt: number
  inFlight: Promise<SetupPrerequisitesStatus> | null
  error: Error | null
}

const cache: CacheState = {
  data: null,
  fetchedAt: 0,
  inFlight: null,
  error: null,
}

const subscribers = new Set<() => void>()

function notifySubscribers(): void {
  subscribers.forEach((fn) => {
    try { fn() } catch { /* ignore */ }
  })
}

function isFresh(): boolean {
  return cache.data !== null && Date.now() - cache.fetchedAt < CACHE_TTL_MS
}

/**
 * Read the status. `refresh` asks the server to probe again and wait (its own
 * answer is otherwise its last probe, refreshed in the background). A read in
 * flight is shared; a refresh is never folded into a plain read.
 */
async function fetchPrerequisites(options: { signal?: AbortSignal; refresh?: boolean } = {}): Promise<SetupPrerequisitesStatus> {
  const { signal, refresh = false } = options
  if (cache.inFlight && !refresh) return cache.inFlight

  // Only the read still registered as in flight clears the slot (a recheck may have replaced it).
  let promise: Promise<SetupPrerequisitesStatus> | null = null
  const release = () => { if (cache.inFlight === promise) cache.inFlight = null }
  promise = (async () => {
    const res = await fetch(`${API_ORIGIN}/api/setup-prerequisites${refresh ? '?refresh=1' : ''}`, { signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json() as Partial<SetupPrerequisitesStatus>
    if (typeof data?.ok !== 'boolean' || !Array.isArray(data?.prerequisites) || !Array.isArray(data?.missingRequired)) {
      throw new Error('Malformed prerequisites response')
    }
    cache.data = data as SetupPrerequisitesStatus
    cache.fetchedAt = Date.now()
    cache.error = null
    release()
    notifySubscribers()
    return cache.data
  })().catch((err) => {
    release()
    if (signal?.aborted) {
      // Aborted — don't store as error; another subscriber might still be pending.
      throw err
    }
    // The last status stays shown; the error says the latest read failed.
    cache.error = err instanceof Error ? err : new Error(String(err))
    notifySubscribers()
    throw cache.error
  })

  cache.inFlight = promise
  return promise
}

let focusListenerInstalled = false

function ensureFocusListener(): void {
  if (focusListenerInstalled) return
  if (typeof window === 'undefined') return
  window.addEventListener('focus', () => {
    // Only an open Add Project / builder surface reads again. A status that
    // reports something missing is probed again (the person may have just
    // installed it); a complete one is only re-read when old.
    if (subscribers.size === 0) return
    const missing = cache.data !== null && !cache.data.ok
    if (!missing && isFresh()) return
    void fetchPrerequisites({ refresh: missing }).catch(() => { /* surfaced via subscribers */ })
  })
  focusListenerInstalled = true
}

/** Test-only: reset module state. Not exported through the package surface. */
export function __resetPrerequisitesCacheForTest(): void {
  cache.data = null
  cache.fetchedAt = 0
  cache.inFlight = null
  cache.error = null
  subscribers.clear()
}

export function usePrerequisites({ enabled = true }: UsePrerequisitesOptions = {}): UsePrerequisitesResult {
  const [, forceRender] = useState(0)
  const [isLoading, setIsLoading] = useState(() => enabled && !isFresh())
  const [error, setError] = useState<Error | null>(cache.error)

  useEffect(() => {
    if (!enabled) return
    ensureFocusListener()

    const subscription = () => {
      forceRender((n) => n + 1)
      setError(cache.error)
      setIsLoading(false)
    }
    subscribers.add(subscription)

    const controller = new AbortController()

    if (!isFresh() && !cache.inFlight) {
      // An old status stays shown while the new one loads.
      setIsLoading(cache.data === null)
      fetchPrerequisites({ signal: controller.signal })
        .catch((err) => {
          if (controller.signal.aborted) return
          setError(err instanceof Error ? err : new Error(String(err)))
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoading(false)
        })
    } else if (cache.inFlight) {
      cache.inFlight
        .catch(() => { /* error reflected via subscribers */ })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoading(false)
        })
    } else {
      setIsLoading(false)
    }

    return () => {
      controller.abort()
      subscribers.delete(subscription)
    }
  }, [enabled])

  const recheck = useCallback(async () => {
    setIsLoading(true)
    try {
      await fetchPrerequisites({ refresh: true })
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)))
    } finally {
      setIsLoading(false)
    }
  }, [])

  return {
    status: cache.data,
    isLoading,
    error,
    recheck,
  }
}
