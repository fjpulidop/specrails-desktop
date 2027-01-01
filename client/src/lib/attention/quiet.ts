/**
 * The hours in which what works with nobody there makes no sound: the night that has something scheduled. Whoever reads the schedule
 * writes them here, and the attention center asks for them; what the person does themself sounds at any hour.
 */
export interface QuietHours { from: string; to: string }

let hours: QuietHours | null = null

export const quietHours = {
  set(next: QuietHours | null): void { hours = next },
  /** Until when it is quiet, while it is. */
  until(now = Date.now()): number | null {
    if (!hours) return null
    const from = Date.parse(hours.from), to = Date.parse(hours.to)
    return from <= now && now < to ? to : null
  },
}
