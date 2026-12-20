/**
 * The supervisor's lines of the tour's rail, in the words the rails list uses
 * (`specPanel` log codes): the Spec is built alone, its criteria proven one by
 * one, then delivered.
 */

export interface TourLogLine {
  /** Monotonic id for React keys. */
  id: number
  /** Timestamp rendered in muted foreground (HH:MM). */
  timestamp: string
  /** Leading marker: check for a criterion proven or the delivery, arrow for a step. */
  marker: '✓' | '→'
  /** Main text, rendered in the default foreground. */
  text: string
  /** Criteria proven once this line shows. */
  proven: number
}

export const TOUR_CRITERIA_TOTAL = 3

export const TOUR_LOG_LINES: readonly TourLogLine[] = [
  { id: 1, timestamp: '17:16', marker: '→', text: 'Started building, alone.', proven: 0 },
  { id: 2, timestamp: '17:21', marker: '✓', text: 'Proven: a refresh token rotates on every use', proven: 1 },
  { id: 3, timestamp: '17:26', marker: '→', text: 'Continued after a check failed: 2 tests fixed', proven: 1 },
  { id: 4, timestamp: '17:31', marker: '✓', text: 'Proven: an expired access token is refused with 401', proven: 2 },
  { id: 5, timestamp: '17:34', marker: '✓', text: 'Proven: the session cookie rotates on sign-in', proven: 3 },
  { id: 6, timestamp: '17:39', marker: '✓', text: 'Delivered · pull request #214 · $1.86', proven: 3 },
]

/** Milliseconds between each line appearing during the tail beat. */
export const TOUR_LOG_LINE_INTERVAL_MS = 900
