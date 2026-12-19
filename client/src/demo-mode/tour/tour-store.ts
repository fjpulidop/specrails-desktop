/**
 * Lightweight external store for tour state. Consumed by TourOverlay via
 * useSyncExternalStore. No external deps.
 */

import { TOUR_LOG_LINES, type TourLogLine } from '../fixtures/tour-log'

interface TourState {
  /** Current beat id (from timeline.ts). `null` before first beat. */
  currentBeatId: string | null
  /** Cursor x/y in viewport coordinates. */
  cursorX: number
  cursorY: number
  /** Click pulse animation trigger — increments per click. */
  clickPulse: number
  /** Cursor visible? (hidden during reduced-motion). */
  cursorVisible: boolean
  /** The tour's conversation is open. */
  missionOpen: boolean
  /** Text typed into the conversation's composer so far. */
  typedText: string
  /** The person's message was sent (it shows in the conversation). */
  messageSent: boolean
  /** The agent wrote the Intent down: the Spec panel shows it. */
  specProposed: boolean
  /** The person saved it as a Spec. */
  specSaved: boolean
  /**
   * Where the moving card is. `'hidden'`: the REAL 9999 card in Specs is what
   * the viewer sees. `'at-specs'`: the overlay pops in over it. `'at-rails'`:
   * it glides to the rails and becomes a rail row.
   */
  dragOverlayStage: 'hidden' | 'at-specs' | 'at-rails'
  /** Supervisor lines shown on the tour's rail row. */
  logLines: TourLogLine[]
  /** Paused (debug / window.__specrailsTour.pause). */
  paused: boolean
}

const INITIAL_STATE: TourState = {
  currentBeatId: null,
  cursorX: 0,
  cursorY: 0,
  clickPulse: 0,
  cursorVisible: false,
  missionOpen: false,
  typedText: '',
  messageSent: false,
  specProposed: false,
  specSaved: false,
  dragOverlayStage: 'hidden',
  logLines: [],
  paused: false,
}

class TourStore {
  private state: TourState = INITIAL_STATE
  private listeners = new Set<() => void>()

  getState = (): TourState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit() {
    for (const l of this.listeners) l()
  }

  update = (patch: Partial<TourState>) => {
    this.state = { ...this.state, ...patch }
    this.emit()
  }

  /** Reset all visual flags (end of the loop). Keeps paused and cursorVisible. */
  softReset = () => {
    this.state = {
      ...this.state,
      currentBeatId: null,
      missionOpen: false,
      typedText: '',
      messageSent: false,
      specProposed: false,
      specSaved: false,
      dragOverlayStage: 'hidden',
      logLines: [],
    }
    this.emit()
  }

  appendLogLine = (): boolean => {
    const next = TOUR_LOG_LINES[this.state.logLines.length]
    if (!next) return false
    this.update({ logLines: [...this.state.logLines, next] })
    return true
  }

  pause = () => this.update({ paused: true })
  resume = () => this.update({ paused: false })
}

export const tourStore = new TourStore()
