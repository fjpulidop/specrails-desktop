import i18n from './i18n'
import { isTauri } from './tauri-shell'

const OPENED_KEY = 'specrails-desktop:opened-build'
/** The page of another version has another name for its script. */
const BUILD = new URL(import.meta.url).pathname

/** Aborted when the desktop app says that the server does not start: from then on its own dialog explains it. */
export function hostGaveUp(): AbortSignal {
  const gaveUp = new AbortController()
  if (isTauri()) {
    void import('@tauri-apps/api/event')
      .then(({ listen }) => listen('specrails:backend-unavailable', () => gaveUp.abort()))
      .catch(() => { /* events unavailable: the shell opens when `initAuth` stops waiting */ })
  }
  return gaveUp.signal
}

/**
 * Says on the splash (client/index.html) what is happening while the server does not answer: almost at once the first time a
 * version opens where another one was, which is when it brings up to date what that one left, and otherwise only if it takes long.
 */
export function explainWait(answered: Promise<boolean>): void {
  let isFirst = false
  try { isFirst = localStorage.length > 0 && localStorage.getItem(OPENED_KEY) !== BUILD } catch { /* storage unavailable */ }
  const timer = setTimeout(() => {
    const words = document.createElement('p'), title = document.createElement('strong')
    words.className = 'specrails-splash__words'
    title.textContent = i18n.t('common:starting.title')
    words.append(title, i18n.t('common:starting.body'))
    document.getElementById('specrails-splash')?.append(words)
  }, isFirst ? 800 : 4000)
  void answered.then((isUp) => {
    clearTimeout(timer)
    if (isUp) try { localStorage.setItem(OPENED_KEY, BUILD) } catch { /* storage unavailable */ }
  })
}
