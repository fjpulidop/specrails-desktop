/**
 * What has to be in place before any module of the app loads: its language and its first screen
 * are read from localStorage at import time. `demo-entry.tsx` imports this file first.
 *
 * `?scene=` picks the scene (`world/scenes`), and `?mission=` one of its missions to open it on.
 * `?lang=` and `?theme=` pick the language and the theme, as the page around the demo shows them;
 * a `specrails-demo:theme` message changes the theme later without starting over.
 */
import { drawMacWindow } from './mac-window'
import { keepOwnStorage } from './own-storage'
import { waitForVisitorToFocus } from './quiet-focus'
import { refuseNotifications } from './quiet-notifications'
import { stayInside } from './stay-inside'
import { demoServer } from './world/demo-server'
import { openedOn } from './world/scene'
import { sceneFor } from './world/scenes'

const PREFIX = 'specrails-desktop:'
const params = new URLSearchParams(window.location.search)
/** Graphite is what the app itself opens with. */
export const demoTheme = params.get('theme') ?? 'graphite'
const language = (params.get('lang') ?? 'en').slice(0, 2)
export const demoScene = openedOn(sceneFor(params.get('scene'), language), params.get('mission'))

keepOwnStorage()
refuseNotifications()
localStorage.setItem(`${PREFIX}onboarding-dismissed`, 'true')
localStorage.setItem(`${PREFIX}ui-language`, language)
localStorage.setItem(`${PREFIX}ui-theme`, demoTheme)
localStorage.setItem(`${PREFIX}uiMode`, demoScene.mode)

document.documentElement.dataset.theme = demoTheme
drawMacWindow()
if (window.parent !== window) {
  stayInside()
  waitForVisitorToFocus()
}
demoServer.open(demoScene)

window.addEventListener('message', (event: MessageEvent) => {
  const data = event.data as { type?: string; theme?: string } | null
  if (event.source !== window.parent || data?.type !== 'specrails-demo:theme' || typeof data.theme !== 'string') return
  // The app listens for a theme picked in another of its windows: this is one.
  window.dispatchEvent(new StorageEvent('storage', { key: `${PREFIX}ui-theme`, newValue: data.theme }))
})
