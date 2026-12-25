/**
 * What the agent is doing now, in the word that the status line says: the truth of this moment, not the last tool that
 * was called. Pure: `statusAt` also says when its answer changes by the passing of time alone.
 */
export type MissionStatus = 'thinking' | 'writing' | 'working' | 'stillThinking' | 'stillWorking' | 'retrying' | 'stopping'

export interface TurnNews {
  /** The person has pressed Stop and it has not ended yet. */
  isStopping: boolean
  /** The provider lost its connection and is trying again. */
  isRetrying: boolean
  /** A call runs, or is being written. */
  isCalling: boolean
  /** Text is coming out on the screen. */
  isComingOut: boolean
  /** When the last call ended and when the last text came. */
  calledAt: number | null
  saidAt: number | null
  /** When the last news of the turn came, or when it began. */
  heardAt: number
}

/** After a call it is still working, and after a text still writing, unless this passes without another. */
const LINGER_MS = 500
/** With no news for this long, it says that it goes on. */
const QUIET_MS = 45_000

export function statusAt(news: TurnNews, now: number): { status: MissionStatus; until: number | null } {
  if (news.isStopping) return { status: 'stopping', until: null }
  if (news.isRetrying) return { status: 'retrying', until: null }
  const isRecent = (at: number | null): boolean => at !== null && now - at < LINGER_MS
  const isQuiet = now - news.heardAt >= QUIET_MS
  const later = [news.calledAt, news.saidAt].flatMap((at) => (at === null ? [] : [at + LINGER_MS]))
  const until = [...later, news.heardAt + QUIET_MS].filter((at) => at > now).sort((a, b) => a - b)[0] ?? null
  if (news.isCalling) return { status: isQuiet ? 'stillWorking' : 'working', until }
  if (news.isComingOut || isRecent(news.saidAt)) return { status: 'writing', until }
  if (isRecent(news.calledAt)) return { status: 'working', until }
  return { status: isQuiet ? 'stillThinking' : 'thinking', until }
}
