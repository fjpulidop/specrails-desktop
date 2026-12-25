import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './globals.css'
import App from './App'
import { initAuth, installFetchInterceptor } from './lib/auth'
import { initI18n } from './lib/i18n'
import { explainWait, hostGaveUp } from './lib/splash'
import { applyA11yPrefs } from './lib/a11y-prefs'

async function bootstrap() {
  // Density / reduce-motion attributes on <html> before first paint.
  applyA11yPrefs()
  // Token and UI language are independent: load them together. The language
  // (persisted or OS-detected) still applies before the first paint, and the
  // splash says in it what is happening if the server takes long.
  const answered = initAuth(hostGaveUp())
  await Promise.all([answered, initI18n().then(() => explainWait(answered))])
  installFetchInterceptor()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>
  )

  // Fade out the instant HTML/CSS splash once React has hydrated the shell.
  // One more rAF so the first frame is painted before we start the transition.
  // A hidden window never runs animation frames, so a timer backstop drops the
  // splash there too (the shell is rendered either way; nothing waits on a route).
  const splash = document.getElementById('specrails-splash')
  if (splash) {
    let hidden = false
    const hide = () => {
      if (hidden) return
      hidden = true
      splash.classList.add('is-hidden')
      // Remove from DOM after the CSS transition completes (220ms).
      setTimeout(() => splash.remove(), 300)
    }
    requestAnimationFrame(() => requestAnimationFrame(hide))
    setTimeout(hide, 1000)
  }
}

bootstrap()
