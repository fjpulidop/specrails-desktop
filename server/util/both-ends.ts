/**
 * A long output in at most `max` characters, with how it began and how it ended: what a command ran and, at the end, what
 * went wrong. Of one that failed the end takes most of the room.
 */
export function bothEnds(text: string, max: number, hasFailed = false): string {
  if (text.length <= max) return text
  const cut = `\n… ${text.length - max} characters left out …\n`, room = Math.max(0, max - cut.length), end = Math.floor(room * (hasFailed ? 0.75 : 0.5))
  return `${text.slice(0, room - end)}${cut}${end ? text.slice(-end) : ''}`
}
