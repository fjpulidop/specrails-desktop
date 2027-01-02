// How an hour, a day and a while are said. Every sentence of the page takes its hours from here, as whole phrases
// («a las 23:30», «antes de la 1:00»), because the article and the preposition depend on the hour and on the language.

/** A text of this feature by its key: of the window, or of what an assistant reads. Written as a method, so that one whose keys are checked serves too. */
export interface Texts { s(key: string, params?: Record<string, string | number | undefined>): string }
/** The instants are the server's; they are shown in the zone the person is in, and written as the computer writes them in that language. */
export interface Clock extends Texts { language: string; tag: string; timeZone: string; now: number }

/** `es-MX` writes 11:30 p. m. and `es-ES` 23:30: the computer's own tag for the language of the app, or the language alone. */
export const tagFor = (language: string, preferred: readonly string[]): string => preferred.find((tag) => tag.toLowerCase().split('-')[0] === language) ?? language

const DAY = 86_400_000
const formats = new Map<string, Intl.DateTimeFormat>()
function format(tag: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tag} ${JSON.stringify(options)}`
  const known = formats.get(key) ?? new Intl.DateTimeFormat(tag, options)
  formats.set(key, known)
  return known
}

export const hourOf = ({ tag, timeZone }: Pick<Clock, 'tag' | 'timeZone'>, at: number): string => format(tag, { hour: 'numeric', minute: '2-digit', timeZone }).format(at)
/** «la 1:00» and not «las 1:00»: Spanish, Portuguese and Italian say it so whatever the minutes, also at 1 p. m. on a clock of twelve hours. */
const isOne = ({ tag, timeZone }: Clock, at: number): boolean => Number(format(tag, { hour: 'numeric', minute: '2-digit', timeZone }).formatToParts(at).find(({ type }) => type === 'hour')?.value.replace(/\D/g, '')) === 1

export type HourPhrase = 'at' | 'the' | 'before' | 'by' | 'after' | 'until' | 'fromOn' | 'since' | 'rangeFrom' | 'rangeTo'
export const phrase = (clock: Clock, kind: HourPhrase, at: number): string => clock.s(`clock.${kind}${isOne(clock, at) ? 'One' : ''}`, { time: hourOf(clock, at) })
/** «de 23:10 a 7:30» */
export const range = (clock: Clock, from: number, to: number): string => `${phrase(clock, 'rangeFrom', from)} ${phrase(clock, 'rangeTo', to)}`

/** «17:30 aquí, 23:30 en Madrid»: only when it was chosen where the clocks say another hour at that moment. */
export function zones(clock: Clock, at: number, zone: string): string | null {
  const here = hourOf(clock, at), there = hourOf({ ...clock, timeZone: zone }, at)
  return here === there ? null : clock.s('clock.zones', { here, there, zone: zone.slice(zone.lastIndexOf('/') + 1).replace(/_/g, ' ') })
}

/** The calendar day and the hour of an instant, in the zone of the clock. */
function localOf({ timeZone }: Pick<Clock, 'timeZone'>, at: number): { day: number; hour: number } {
  const said = Object.fromEntries(format('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' }).formatToParts(at).map(({ type, value }) => [type, Number(value)]))
  return { day: Math.round(Date.UTC(said.year!, said.month! - 1, said.day!) / DAY), hour: said.hour! }
}
/** The same limits as the server's (`hours.ts`: EVENING and MORNING), one hour earlier in the morning: nobody calls 6:00 «esta noche». */
const EVENING = 20, DAWN = 6

type Day = 'today' | 'tonight' | 'tonightLate' | 'tomorrow' | 'yesterday' | 'lastNight' | 'lastNightLate'
/**
 * Until six it is still the night that began the evening before, as on the server (`tonight`, hours.ts): at 1:00 what began at 23:30 is
 * «esta noche», and the evening to come is «hoy», so that «esta noche» never names two nights on the same page.
 */
function dayOfClock(clock: Clock, at: number): Day | null {
  const it = localOf(clock, at), here = localOf(clock, clock.now), days = it.day - here.day
  const late = it.hour < DAWN, evening = it.hour >= EVENING, isSmallHours = here.hour < DAWN
  if (days === 0) return late ? (at < clock.now && !isSmallHours ? 'lastNightLate' : 'tonightLate') : evening && !isSmallHours ? 'tonight' : 'today'
  if (days === 1) return late && !isSmallHours ? 'tonightLate' : 'tomorrow'
  return days === -1 ? (!evening ? 'yesterday' : isSmallHours ? 'tonightLate' : 'lastNight') : null
}
/** «esta noche», «mañana», «anoche»…; null when it has no name of its own and its date is said. */
export const dayName = (clock: Clock, at: number): string | null => { const day = dayOfClock(clock, at); return day && clock.s(`day.${day}`) }
/** This evening and the small hours after it: what is said of «esta noche» goes with it. */
export const isTonight = (clock: Clock, at: number): boolean => { const day = dayOfClock(clock, at); return day === 'tonight' || day === 'tonightLate' }
/** «sábado, 26 de diciembre», or «sáb 26». For American English the system's tables give «26 Sat», which nobody writes: the day of the week goes first. */
export function dateOf({ tag, timeZone }: Clock, at: number, length: 'short' | 'long' = 'long'): string {
  if (length === 'long') return format(tag, { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(at)
  const short = format(tag, { weekday: 'short', day: 'numeric', timeZone })
  if (!tag.startsWith('en')) return short.format(at)
  const { weekday, day } = Object.fromEntries(short.formatToParts(at).map(({ type, value }) => [type, value]))
  return `${weekday} ${day}`
}

/** A heading: «Esta noche, 23:30», «sábado, 26 de diciembre, 22:00». */
export const heading = (clock: Clock, at: number): string => clock.s('day.withTime', { day: dayName(clock, at) ?? dateOf(clock, at), time: hourOf(clock, at) })
/** The name of an hour, for a button or a choice: «Esta noche, 23:30». One that has gone by is of a list at work, and only its day is said, because nothing begins then. */
export const headingOf = (clock: Clock, at: number): string => sentence(at <= clock.now ? dayName(clock, clock.now)! : heading(clock, at), clock.language)
/** Inside a sentence. `for`: after «para», where German and English leave their preposition out. */
export function when(clock: Clock, at: number, mode: 'on' | 'for' = 'on'): string {
  const day = dayName(clock, at), said = phrase(clock, 'at', at)
  return day ? clock.s('day.withAt', { day, at: said }) : clock.s(mode === 'on' ? 'day.onDateAt' : 'day.forDateAt', { date: dateOf(clock, at), at: said })
}
/** The left row: today's hour, «mañana», or the day. */
export function shortWhen(clock: Clock, at: number): string {
  const days = localOf(clock, at).day - localOf(clock, clock.now).day
  if (days <= 0 || isTonight(clock, at)) return hourOf(clock, at)
  return days === 1 ? clock.s('day.tomorrow') : dateOf(clock, at, 'short')
}
/** «dentro de 43 min», only in the last two hours: before, the hour says it better. */
export function soon(clock: Clock, at: number): string | null {
  const minutes = Math.ceil((at - clock.now) / 60_000)
  if (minutes > 120) return null
  if (minutes < 1) return clock.s('soon.now')
  const hours = Math.floor(minutes / 60), rest = minutes % 60
  return !hours ? clock.s('soon.minutes', { minutes }) : rest ? clock.s('soon.hoursMinutes', { hours, minutes: rest }) : clock.s('soon.hours', { hours })
}
/** «1 h 22 min» */
export function lasted({ s }: Pick<Clock, 's'>, ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000)), hours = Math.floor(minutes / 60), rest = minutes % 60
  return !hours ? s('time.minutes', { minutes }) : rest ? s('time.hoursMinutes', { hours, minutes: rest }) : s('time.hours', { hours })
}
/** A sentence that begins with «esta noche…» begins with a capital. Always over the whole sentence, never over the piece. */
export const sentence = (text: string, language: string): string => (text ? text[0]!.toLocaleUpperCase(language) + text.slice(1) : text)
