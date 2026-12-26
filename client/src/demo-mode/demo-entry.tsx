/**
 * Demo entry point — replaces main.tsx for the static demo build.
 *
 * Boots the real app with no backend:
 * - Patches window.fetch: the scene's in-memory server (`world/`) answers
 * - Mocks WebSocket: what the scene does reaches the screens as the server's own messages
 * - Skips token-based auth entirely
 */

// First: it sets what the app's modules read while they load.
import { demoScene } from './boot'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import '../globals.css'
import App from '../App'
import { installDemoFetchInterceptor } from './demo-api'
import i18n, { initI18n } from '../lib/i18n'
import { requestOpenMission } from '../lib/mission-events'
import { onBroadcast } from './world/live'
import { demoServer } from './world/demo-server'
import { missionWorld } from './world/mission-world'
import { projectWorld } from './world/project-world'
import { tellOwnWordsAsNotes } from './own-words'
import { terminalWorld } from './world/terminal-world'
import { stayOnThisPage } from './other-pages'
import { noOtherPages } from './world/not-in-the-demo'
import { shareSession } from './session-bridge'
import { welcomePhone } from './phone-bridge'

// ─── 1. Install demo fetch interceptor ──────────────────────────────────────

installDemoFetchInterceptor()
tellOwnWordsAsNotes()
stayOnThisPage(() => { toast(noOtherPages(), { id: 'other-pages' }) })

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
  private _unsubscribe: () => void = () => undefined
  private _type: ((text: string) => void) | undefined

  constructor(url: string | URL, _protocols?: string | string[]) {
    this.url = typeof url === 'string' ? url : url.href
    // A terminal has a socket of its own; every other one hears what the app's server says.
    const terminal = /\/ws\/terminal\/([^/?]+)/.exec(this.url)?.[1]

    // Simulate async open + init message
    setTimeout(() => {
      if (this.readyState === MockWebSocket.CLOSED) return
      this.readyState = MockWebSocket.OPEN
      const openEvent = new Event('open')
      this.onopen?.(openEvent)
      this._dispatch('open', openEvent)
      if (terminal) {
        this._type = terminalWorld.attach(terminal, { write: bytes => this._hear(bytes.slice().buffer), ended: code => this._hear(JSON.stringify({ type: 'exit', code })) }).type
        return
      }

      // Send a 'desktop.projects' message so DesktopProvider auto-selects the demo
      // project. Without this, activeProjectId stays null and the Board's hooks
      // never fire, which is why the Specs column appeared empty.
      this._hear(JSON.stringify({ type: 'desktop.projects', projects: projectWorld.list() }))
    }, 50)
    if (!terminal) this._unsubscribe = onBroadcast(message => this._hear(JSON.stringify(message)))
  }

  /** What is typed in a terminal comes as bytes; nothing else the app says needs an answer. */
  send(data: string | ArrayBuffer | Blob | ArrayBufferView) {
    if (ArrayBuffer.isView(data)) this._type?.(new TextDecoder().decode(data))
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

  private _hear(data: string | ArrayBuffer) {
    if (this.readyState !== MockWebSocket.OPEN) return
    const event = new MessageEvent('message', { data })
    this.onmessage?.(event)
    this._dispatch('message', event)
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

let _navigateFn: ((path: string) => void) | null = null

// ─── 3. Navigation bridge component ────────────────────────────────────────

import { useNavigate } from 'react-router-dom'
import { useEffect } from 'react'

function NavigationBridge() {
  const navigate = useNavigate()
  useEffect(() => {
    _navigateFn = path => navigate(path)
    return () => { _navigateFn = null }
  }, [navigate])
  return null
}

// ─── 4. Mount ───────────────────────────────────────────────────────────────

// The router keeps its place in memory: the page around the demo has its own history and address.
const mounted = initI18n().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <MemoryRouter>
        <NavigationBridge />
        <App />
      </MemoryRouter>
    </StrictMode>,
  )
})

// Here the screens of the app come over the network, each when it is opened. One that does not come leaves the app empty: the page offers to start again.
window.addEventListener('vite:preloadError', () => window.parent.postMessage({ type: 'specrails-demo:lost' }, '*'))

/** The scene is on screen: the page around the demo can uncover it. */
const ready = (): void => {
  window.parent.postMessage({ type: 'specrails-demo:ready', scene: demoScene.id }, '*')
  shareSession()
  if (demoScene.phone) welcomePhone()
}
const until = (reached: () => boolean, then: () => void): void => {
  const timer = window.setInterval(() => { if (reached()) { window.clearInterval(timer); then() } }, 120)
}
/** The page says something: while its code comes, React keeps the one before it out of sight. */
const drawn = (): boolean => !!document.getElementById('main-content')?.innerText.trim()
/** Opens the scene where it starts, as the app itself would be asked to, once it is there to answer. */
function openScene({ opens, route }: typeof demoScene): void {
  if (opens) until(() => missionWorld.wasRead(opens) || (requestOpenMission(opens), false), ready)
  // A page of a project exists once the app has its projects.
  else until(() => demoServer.asked && _navigateFn !== null, () => { if (route) _navigateFn?.(route); until(drawn, ready) })
}

// A page that plays the scene by itself finds each thing by its label, in whatever language the app is in.
Object.assign(window, { specrailsDemo: { t: (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars) } })

void mounted.then(() => openScene(demoScene))
