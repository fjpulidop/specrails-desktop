// The hours of the dialog: a calendar day and an hour of the clock, in the zone of whoever chooses, and the instant they are.

const DAY = 86_400_000, QUARTER = 15 * 60_000
/** Without anything chosen before. */
export const FIRST_HOUR = '23:30', FIRST_END = '07:00', FIRST_SPEND = 20, FIRST_FREE = 20
const pad = (value: number): string => String(value).padStart(2, '0')
export const dayOf = (at: number): string => { const date = new Date(at); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
export const timeOf = (at: number): string => { const date = new Date(at); return `${pad(date.getHours())}:${pad(date.getMinutes())}` }
/** `new Date(year, month, day, hour, minute)`: an hour that a change of clocks skips moves forward, and of one that comes twice it is the first. */
export function instantOf(day: string, time: string): number {
  const [year, month, date] = day.split('-').map(Number), [hour, minute] = time.split(':').map(Number)
  return new Date(year!, month! - 1, date!, hour!, minute!).getTime()
}
export const daysFrom = (day: string, days: number): string => dayOf(instantOf(day, '12:00') + days * DAY)
/** The first time that the clock says an hour after an instant: an hour limit after its start, or an hour of today or of tomorrow. */
export function nextAt(after: number, time: string): number {
  const same = instantOf(dayOf(after), time)
  return same > after ? same : instantOf(daysFrom(dayOf(after), 1), time)
}
/** What begins «now», with time to change one's mind: a quarter of an hour of the clock, at least fifteen minutes away. */
export const nextQuarter = (now: number): number => Math.ceil((now + QUARTER) / QUARTER) * QUARTER
const minutesOf = (time: string): number => { const [hour, minute] = time.split(':').map(Number); return hour! * 60 + minute! }
/** What begins from eight in the evening until seven in the morning is of the night. The same limits as the server's (`hours.ts`: EVENING, MORNING). */
export const isOfNight = (time: string): boolean => minutesOf(time) >= 20 * 60 || minutesOf(time) < 7 * 60
/** What «tonight» is, by the morning it ends in: until dawn, the night that goes on; from then on, the next one. The same as the server's (`tonight`), and as what the words call it (`when.ts`). */
export const tonightAt = (now: number): string => (timeOf(now) < '06:00' ? dayOf(now) : daysFrom(dayOf(now), 1))
/** An hour of the night that ends in a morning: of the evening before it, or past midnight. */
export const ofNight = (night: string, time: string): number => instantOf(minutesOf(time) < 12 * 60 ? night : daysFrom(night, -1), time)
/** Until when something may begin while nobody says it: the morning for what is of the night, four hours by day, and never less (`defaultEnd`). `nightEnd`: the hour limit chosen for the last night. */
export function usualEnd(time: string, nightEnd: string): string {
  const later = (minutesOf(time) + 4 * 60) % (24 * 60), isShort = minutesOf(time) < 7 * 60 && later > minutesOf(nightEnd)
  return isOfNight(time) && !isShort ? nightEnd : `${pad(Math.floor(later / 60))}:${pad(later % 60)}`
}
