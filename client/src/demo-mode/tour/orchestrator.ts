/**
 * Async beat runner. Iterates the timeline, mutates tourStore, and loops
 * forever unless prefers-reduced-motion is set.
 */

import { tourStore } from './tour-store'
import { findTourElement, type TourSelectorKey } from './selectors'
import { TOUR_TIMELINE, type Beat } from './timeline'
import { TOUR_LOG_LINES, TOUR_LOG_LINE_INTERVAL_MS } from '../fixtures/tour-log'
import { prefersReducedMotion } from '../../lib/a11y-prefs'
import { RAIL_ROW_OFFSET } from './selectors'

/** Stable sonner toast id — one per page, so loops replace instead of stack. */
const TOUR_TOAST_ID = 'tour-spec-saved'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// Wait through a single beat, honouring pause.
async function wait(durationMs: number) {
  const start = Date.now()
  let remaining = durationMs
  while (remaining > 0) {
    if (tourStore.getState().paused) {
      await sleep(100)
      continue
    }
    const chunk = Math.min(remaining, 100)
    await sleep(chunk)
    remaining = durationMs - (Date.now() - start)
  }
}

function targetCoords(key: TourSelectorKey): { x: number; y: number } | null {
  const el = findTourElement(key)
  if (!el) return null
  const rect = el.getBoundingClientRect()
  // Offset the cursor tip so it sits just inside the element's top-left quadrant.
  return { x: rect.left + rect.width * 0.35, y: rect.top + rect.height * 0.55 }
}

async function runBeat(beat: Beat) {
  tourStore.update({ currentBeatId: beat.id })

  switch (beat.kind) {
    case 'idle':
      await wait(beat.duration)
      return

    case 'moveTo': {
      const coords = targetCoords(beat.target) ?? fallbackCoord(beat.target)
      tourStore.update({ cursorX: coords.x, cursorY: coords.y })
      await wait(beat.duration)
      return
    }

    case 'click': {
      const coords = targetCoords(beat.target) ?? fallbackCoord(beat.target)
      tourStore.update({
        cursorX: coords.x,
        cursorY: coords.y,
        clickPulse: tourStore.getState().clickPulse + 1,
      })
      await wait(beat.duration)
      return
    }

    case 'type': {
      const fullText = beat.text
      const steps = Math.max(6, Math.floor(fullText.length / 2))
      const stepMs = Math.max(40, Math.floor(beat.duration / steps))
      tourStore.update({ typedText: '' })
      for (let i = 1; i <= steps; i++) {
        if (tourStore.getState().paused) {
          await sleep(100)
          i--
          continue
        }
        const cut = Math.ceil((fullText.length * i) / steps)
        tourStore.update({ typedText: fullText.slice(0, cut) })
        await sleep(stepMs)
      }
      tourStore.update({ typedText: fullText })
      return
    }

    case 'wait':
      await wait(beat.duration)
      return

    case 'action': {
      await runAction(beat.name, beat.duration)
      return
    }

    case 'fadeReset':
      // No more fade-to-black — just clear visual state in place so the
      // dashboard re-appears and the next loop starts on top of it.
      tourStore.softReset()
      document.body.classList.remove('tour-new-spec-visible')
      await wait(beat.duration)
      return
  }
}

/** The Board's route and Analytics: the tour moves the real router through the hash. */
function goTo(route: string): void {
  if (typeof window !== 'undefined') window.location.hash = route
}

async function runAction(name: string, durationMs: number) {
  switch (name) {
    case 'openMission':
      tourStore.update({ missionOpen: true, typedText: '', messageSent: false, specProposed: false, specSaved: false })
      await wait(durationMs)
      return

    case 'sendMessage':
      tourStore.update({ messageSent: true })
      await wait(durationMs)
      return

    case 'agentProposesSpec':
      tourStore.update({ specProposed: true })
      await wait(durationMs)
      return

    case 'saveSpec':
      tourStore.update({ specSaved: true })
      // The real toast system, so it looks like a real save. Stable id: each loop replaces it.
      try {
        const sonner = await import('sonner')
        sonner.toast.success('Saved as a Spec', { id: TOUR_TOAST_ID, description: 'Add JWT auth with refresh tokens', duration: 2200 })
      } catch {
        // no-op — the toast is decorative
      }
      await wait(durationMs)
      return

    case 'closeMission':
      tourStore.update({ missionOpen: false })
      await wait(durationMs)
      return

    case 'spawnNewSpecCard':
      // Reveal the real "new spec" card (id 9999) inside the Specs column so
      // existing cards shift down to make room.
      document.body.classList.add('tour-new-spec-visible')
      await wait(durationMs)
      return

    case 'moveSpecToRails': {
      // Pop the overlay in AT the real 9999 card, then (two paints later) let
      // CSS carry it to the rails while the cursor travels with it.
      tourStore.update({ dragOverlayStage: 'at-specs' })
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
      const rails = document.querySelector('[data-tour="spec-rails"]') as HTMLElement | null
      if (rails) {
        const rect = rails.getBoundingClientRect()
        tourStore.update({ dragOverlayStage: 'at-rails', cursorX: rect.left + rect.width * 0.3, cursorY: rect.top + RAIL_ROW_OFFSET + 20 })
      } else {
        tourStore.update({ dragOverlayStage: 'at-rails' })
      }
      // The card leaves Specs as a real move would; tour.css animates the collapse.
      document.body.classList.remove('tour-new-spec-visible')
      await wait(durationMs)
      return
    }

    case 'appendLogLine': {
      // Tail every TOUR_LOG_LINE_INTERVAL_MS until the canonical set is exhausted.
      const total = TOUR_LOG_LINES.length
      const end = Date.now() + durationMs
      while (Date.now() < end && tourStore.getState().logLines.length < total) {
        if (tourStore.getState().paused) {
          await sleep(100)
          continue
        }
        tourStore.appendLogLine()
        await sleep(TOUR_LOG_LINE_INTERVAL_MS)
      }
      return
    }

    case 'openAnalytics':
      tourStore.update({ dragOverlayStage: 'hidden' })
      goTo('/analytics')
      await wait(durationMs)
      return

    case 'closeAnalytics':
      goTo('/')
      await wait(durationMs)
      return

    case 'resetAll':
      tourStore.softReset()
      // Clear the body class in case a loop aborted mid-beat and left it on.
      document.body.classList.remove('tour-new-spec-visible')
      try {
        const sonner = await import('sonner')
        sonner.toast.dismiss(TOUR_TOAST_ID)
      } catch {
        // no-op
      }
      await wait(durationMs)
      return
  }
}

/** Best-effort coordinates when the target element is not in the DOM yet. */
function fallbackCoord(key: TourSelectorKey): { x: number; y: number } {
  // Rough anchors tuned for the default desktop-demo layout. Used only on the
  // first frames before the real DOM has rendered. Once the element exists,
  // `targetCoords` takes over.
  const w = window.innerWidth
  const h = window.innerHeight
  switch (key) {
    case 'addSpecButton':
      return { x: w * 0.14, y: h * 0.18 }
    case 'missionComposer':
      return { x: w * 0.35, y: h * 0.75 }
    case 'missionSend':
      return { x: w * 0.55, y: h * 0.75 }
    case 'saveSpecButton':
    case 'buildAloneButton':
      return { x: w * 0.78, y: h * 0.7 }
    default:
      return { x: w / 2, y: h / 2 }
  }
}

async function runLoop() {
  // Hold 1s between iterations for a calmer rhythm.
  const INTER_LOOP_HOLD_MS = 1000

  while (true) {
    for (const beat of TOUR_TIMELINE) {
      await runBeat(beat)
    }
    await wait(INTER_LOOP_HOLD_MS)
  }
}

interface TourHandle {
  pause: () => void
  resume: () => void
}

let started = false

export function startTour(): TourHandle | null {
  if (started) return globalHandle
  started = true

  // Honour reduced motion: render idle state only.
  const reducedMotion =
    typeof window !== 'undefined' && prefersReducedMotion()
  if (reducedMotion) {
    tourStore.update({ cursorVisible: false })
    return null
  }

  tourStore.update({
    cursorVisible: true,
    cursorX: window.innerWidth - 80,
    cursorY: window.innerHeight - 80,
  })

  // Fire-and-forget. The loop rejects only if the browser crashes.
  runLoop().catch((err) => {
    console.error('[tour] loop crashed', err)
  })

  globalHandle = {
    pause: () => tourStore.pause(),
    resume: () => tourStore.resume(),
  }

  // Expose a debug hook for screenshots and marketing captures (spec: debug
  // pause hook requirement).
  ;(window as unknown as Record<string, unknown>).__specrailsTour = globalHandle

  return globalHandle
}

let globalHandle: TourHandle = {
  pause: () => tourStore.pause(),
  resume: () => tourStore.resume(),
}
