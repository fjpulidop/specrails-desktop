/**
 * Demo entry point — replaces main.tsx for the static demo build.
 *
 * Boots the real app with no backend:
 * - Patches window.fetch: a scene's in-memory server (`world/`), static fixtures otherwise
 * - Mocks WebSocket: what the scene does reaches the screens as the server's own messages
 * - Skips token-based auth entirely
 * - Listens for postMessage from parent (specrails-web DesktopShowcase) for navigation
 */

// First: it sets what the app's modules read while they load.
import { demoScene } from './boot'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import '../globals.css'
import App from '../App'
import { installDemoFetchInterceptor } from './demo-api'
import i18n, { initI18n } from '../lib/i18n'
import { requestOpenMission } from '../lib/mission-events'
import { onBroadcast } from './world/live'
import { demoServer } from './world/demo-server'
import { missionWorld } from './world/mission-world'
import { projectWorld } from './world/project-world'
import { shareSession } from './session-bridge'
import { welcomePhone } from './phone-bridge'

// ─── 1. Install demo fetch interceptor ──────────────────────────────────────

installDemoFetchInterceptor()

// ─── 2. Mock WebSocket ──────────────────────────────────────────────────────

class MockWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  readyState = MockWebSocket.CONNECTING
  url: string
  protocol = ''
  extensions = ''
  bufferedAmount = 0
  binaryType: BinaryType = 'blob'

  onopen: ((ev: Event) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null

  private _listeners: Map<string, Set<EventListenerOrEventListenerObject>> = new Map()
  private _unsubscribe: () => void

  constructor(url: string | URL, _protocols?: string | string[]) {
    this.url = typeof url === 'string' ? url : url.href

    // Simulate async open + init message
    setTimeout(() => {
      this.readyState = MockWebSocket.OPEN
      const openEvent = new Event('open')
      this.onopen?.(openEvent)
      this._dispatch('open', openEvent)

      // Send a 'desktop.projects' message so DesktopProvider auto-selects the demo
      // project. Without this, activeProjectId stays null and the Board's hooks
      // never fire, which is why the Specs column appeared empty.
      const desktopMsg = {
        type: 'desktop.projects',
        projects: projectWorld.list(),
      }
      const desktopEvent = new MessageEvent('message', { data: JSON.stringify(desktopMsg) })
      this.onmessage?.(desktopEvent)
      this._dispatch('message', desktopEvent)
    }, 50)
    this._unsubscribe = onBroadcast(message => {
      if (this.readyState !== MockWebSocket.OPEN) return
      const event = new MessageEvent('message', { data: JSON.stringify(message) })
      this.onmessage?.(event)
      this._dispatch('message', event)
    })
  }

  send(_data: string | ArrayBuffer | Blob | ArrayBufferView) {
    // no-op in demo
  }

  close(_code?: number, _reason?: string) {
    this.readyState = MockWebSocket.CLOSED
    this._unsubscribe()
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set())
    this._listeners.get(type)!.add(listener)
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this._listeners.get(type)?.delete(listener)
  }

  dispatchEvent(_event: Event): boolean {
    return true
  }

  private _dispatch(type: string, event: Event) {
    this._listeners.get(type)?.forEach((fn) => {
      if (typeof fn === 'function') fn(event)
      else fn.handleEvent(event)
    })
  }
}

// Replace the global WebSocket constructor
;(window as unknown as Record<string, unknown>).WebSocket = MockWebSocket

// ─── 3. PostMessage listener for parent navigation ──────────────────────────

// The parent DesktopShowcase component sends { type: 'navigate', route: '/analytics' }
// via postMessage. We listen and use the React Router navigate function.
// Since we can't call useNavigate outside React, we store a setter that
// the NavigationBridge component will register.

let _navigateFn: ((path: string) => void) | null = null

function setDemoNavigate(fn: (path: string) => void) {
  _navigateFn = fn
}

window.addEventListener('message', (event: MessageEvent) => {
  const data = event.data as { type?: string; route?: string } | null
  if (data?.type === 'navigate' && typeof data.route === 'string') {
    _navigateFn?.(data.route)
  }
})

// ─── 4. Navigation bridge component ────────────────────────────────────────

import { useNavigate } from 'react-router-dom'
import { useEffect } from 'react'

function NavigationBridge() {
  const navigate = useNavigate()
  useEffect(() => {
    setDemoNavigate((path) => navigate(path))
    return () => { _navigateFn = null }
  }, [navigate])
  return null
}

// ─── 5. Mount ───────────────────────────────────────────────────────────────

// The tour brings page-wide styles (it hides chrome and blocks the pointer): a scene never loads them.
const loadTour = async () => { await import('./tour/tour.css'); return import('./tour') }
// The router keeps its place in memory: the page around the demo has its own history and address.
const mounted = Promise.all([demoScene ? null : loadTour(), initI18n()]).then(([tour]) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <MemoryRouter>
        <NavigationBridge />
        <App />
        {tour && <tour.TourOverlay />}
        {tour && <tour.TourCursor />}
      </MemoryRouter>
    </StrictMode>,
  )
  return tour
})

/** The scene is on screen: the page around the demo can uncover it. */
const ready = (): void => {
  window.parent.postMessage({ type: 'specrails-demo:ready', scene: demoScene?.id }, '*')
  shareSession()
  if (demoScene?.phone) welcomePhone()
}
const until = (reached: () => boolean, then: () => void): void => {
  const timer = window.setInterval(() => { if (reached()) { window.clearInterval(timer); then() } }, 120)
}
/** Opens the scene where it starts, as the app itself would be asked to, once it is there to answer. */
function openScene({ opens, route }: NonNullable<typeof demoScene>): void {
  if (opens) until(() => missionWorld.wasRead(opens) || (requestOpenMission(opens), false), ready)
  // A page of a project exists once the app has its projects.
  else until(() => demoServer.asked && _navigateFn !== null, () => { if (route) _navigateFn?.(route); window.requestAnimationFrame(ready) })
}

// A page that plays the scene by itself finds each thing by its label, in whatever language the app is in.
Object.assign(window, { specrailsDemo: { t: (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars) } })

if (demoScene) {
  void mounted.then(() => openScene(demoScene!))
} else {
  // Start the scripted tour after the React tree has had a beat to hydrate.
  // requestIdleCallback lets layout settle before the orchestrator starts
  // resolving selectors.
  type IdleCallback = (cb: () => void, opts?: { timeout?: number }) => number
  const ric: IdleCallback =
    ((window as unknown as { requestIdleCallback?: IdleCallback })
      .requestIdleCallback ??
      ((cb: () => void) => window.setTimeout(cb, 400))) as IdleCallback

  void mounted.then(tour => ric(() => tour?.startTour(), { timeout: 1500 }))
}
