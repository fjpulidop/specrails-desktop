/**
 * What has to be in place before any module of the app loads: its language and its first screen
 * are read from localStorage at import time. `demo-entry.tsx` imports this file first.
 *
 * `?scene=` puts a scene on (`world/scenes`); without one, the scripted tour of the Board plays.
 * `?lang=` and `?theme=` pick the language and the theme, as the page around the demo shows them;
 * a `specrails-demo:theme` message changes the theme later without starting over.
 */
import { drawMacWindow } from './mac-window'
import { waitForVisitorToFocus } from './quiet-focus'
import { demoServer } from './world/demo-server'
import { sceneFor } from './world/scenes'

const PREFIX = 'specrails-desktop:'
const params = new URLSearchParams(window.location.search)
/** Graphite is what the app itself opens with. */
export const demoTheme = params.get('theme') ?? 'graphite'
const language = (params.get('lang') ?? 'en').slice(0, 2)
export const demoScene = sceneFor(params.get('scene'), language)

try {
  // Nothing of an earlier visit survives: the demo always opens the same way.
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key)
  localStorage.setItem(`${PREFIX}onboarding-dismissed`, 'true')
  localStorage.setItem(`${PREFIX}ui-language`, language)
  localStorage.setItem(`${PREFIX}ui-theme`, demoTheme)
  localStorage.setItem(`${PREFIX}uiMode`, demoScene?.mode ?? 'kanban')
} catch {
  // Private mode: the app starts with its defaults.
}

document.documentElement.dataset.theme = demoTheme
if (demoScene) drawMacWindow()
if (window.parent !== window) waitForVisitorToFocus()
if (demoScene) demoServer.open(demoScene)

window.addEventListener('message', (event: MessageEvent) => {
  const data = event.data as { type?: string; theme?: string } | null
  if (event.source !== window.parent || data?.type !== 'specrails-demo:theme' || typeof data.theme !== 'string') return
  // The app listens for a theme picked in another of its windows: this is one.
  window.dispatchEvent(new StorageEvent('storage', { key: `${PREFIX}ui-theme`, newValue: data.theme }))
})
