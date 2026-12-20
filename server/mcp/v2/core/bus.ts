/**
 * Bounded waits on the app's event bus (the WebSocket frames the GUI gets).
 * Subscribe BEFORE triggering the work, so a fast frame is never missed.
 */
import { type Row } from './text'


/** `options.waitMs` clamped to [0, max]; the default when absent or not a number. */
export function waitMsOf(options: Row, fallback: number, max: number): number {
  const raw = options.waitMs
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return Math.min(fallback, max)
  return Math.max(0, Math.min(Math.floor(raw), max))
}
