/**
 * What the agent is doing now, in the word that the status line says: the truth of this moment, not the last tool that
 * was called (`statusAt`), each word for long enough to be read (`saysAt`). Pure: both also say when their answer changes
 * by the passing of time alone. The phone says the same, with the same cases (`__tests__/status-word-cases.json`).
 */
export type MissionStatus = 'sending' | 'thinking' | 'writing' | 'working' | 'stillThinking' | 'stillWorking' | 'retrying' | 'stopping'

export interface TurnNews {
  /** The person has pressed Stop and it has not ended yet. */
  isStopping: boolean
  /** The provider lost its connection and is trying again. */
  isRetrying: boolean
  /** A call runs, or is being written. */
  isCalling: boolean
  /** Text is coming out on the screen. */
  isComingOut: boolean
  /** When the message that begins the turn left, while nobody has said that it got there. */
  sentAt: number | null
  /** When the last call ended and when the last text came. */
  calledAt: number | null
  saidAt: number | null
  /** When the last news of the turn came, or when it began. */
  heardAt: number
}

export interface StatusNow { status: MissionStatus; until: number | null }
/** `since`: when it began to say it. */
export interface StatusSaid extends StatusNow { since: number }

/** What has not got there after this is told to be on its way: nobody is thinking about it yet. */
const ARRIVES_MS = 2_000
/** After a call it goes on working, and after a text writing: a model takes most of a second to begin what comes next. */
const LINGERS_MS = 1_000
/** With no news for this long, it says that it goes on. */
const QUIET_MS = 45_000
/** What a word takes to be read. */
const WORD_MS = 700
/** What the person has just asked for, or has to know at once. */
const AT_ONCE: ReadonlySet<MissionStatus> = new Set(['retrying', 'stopping'])

export function statusAt(news: TurnNews, now: number): StatusNow {
  if (news.isStopping) return { status: 'stopping', until: null }
  if (news.isRetrying) return { status: 'retrying', until: null }
  const arrivesBy = news.sentAt === null ? Infinity : news.sentAt + ARRIVES_MS
  if (now >= arrivesBy) return { status: 'sending', until: null }
  const worksUntil = news.calledAt === null ? 0 : news.calledAt + LINGERS_MS
  const writesUntil = news.saidAt === null ? 0 : news.saidAt + LINGERS_MS
  const quietFrom = news.heardAt + QUIET_MS
  const next = Math.min(...[arrivesBy, worksUntil, writesUntil, quietFrom].filter((at) => at > now))
  const until = next === Infinity ? null : next
  if (news.isCalling) return { status: now >= quietFrom ? 'stillWorking' : 'working', until }
  if (news.isComingOut || now < writesUntil) return { status: 'writing', until }
  if (now < worksUntil) return { status: 'working', until }
  return { status: now >= quietFrom ? 'stillThinking' : 'thinking', until }
}

/** What comes and goes before the word that is there (`before`) could be read is not said. */
export function saysAt(before: StatusSaid | null, { status, until }: StatusNow, now: number): StatusSaid {
  if (before?.status === status) return { ...before, until }
  const readAt = before ? before.since + WORD_MS : now
  if (!before || readAt <= now || AT_ONCE.has(status)) return { status, since: now, until }
  return { ...before, until: until === null ? readAt : Math.min(until, readAt) }
}
