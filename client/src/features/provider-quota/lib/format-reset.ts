/**
 * Reset times as people read them: a local clock time ("15:00", "Thu 09:00"
 * when not today) and a countdown ("in 3h 54m"). The countdown re-renders at
 * the next minute/hour boundary its label changes on, never every second.
 */
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function formatResetTime(iso: string, language: string, now = Date.now()): string {
  const at = new Date(iso)
  const sameDay = new Date(now).toDateString() === at.toDateString()
  const time = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(at)
  if (sameDay) return time
  const day = new Intl.DateTimeFormat(language, Math.abs(at.getTime() - now) < 6 * DAY ? { weekday: 'short' } : { month: 'short', day: 'numeric' }).format(at)
  return `${day} ${time}`
}

