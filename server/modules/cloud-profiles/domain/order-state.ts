/**
 * What becomes of something that was asked of another computer, whoever keeps it written down: Desktop (`runtime/order-sender.ts`) or a phone.
 *
 * Two speak of it. That computer, sealed, each time with a higher number: what it says counts, and once it says how it ended nothing
 * more does. And the server, which only knows whether it was taken: it is listened to while the computer has said nothing.
 */
import { ORDER_LIMITS, lifeOf, type Order, type OrderReply, type OrderSays } from './orders'

/**
 * - `sending`: the server has not said that it has it. `waiting`: nobody has taken it yet. Of one that came, it is being asked for.
 * - `running`: it is being carried out. Of one that came, it was written before beginning.
 * - `expired`: nobody took it in time. `unknown`: whoever carried it out was cut in the middle, or never said how it ended.
 */
export type OrderState = 'sending' | 'waiting' | 'running' | 'done' | 'refused' | 'failed' | 'unknown' | 'expired' | 'cancelled'
/** `replies`: the number of the last thing that computer said of it. 0: nothing yet. */
export interface Standing { state: OrderState; replies: number }
/** `reply` undefined: the one that was there stays. */
export interface Change { state: OrderState; reply?: OrderReply | null; replies?: number }

const MINUTE_MS = 60_000
/** The least that the server keeps one: with less left, it does not leave. */
export const LEAST_MS = MINUTE_MS
/** What was taken and never said how it ended is not said to go on. */
const SILENT_MS = 24 * 60 * MINUTE_MS
/** The last moment that a clock can say, and so the highest number that another computer can have seen. Above it there would soon be none left. */
const TOP_SEQ = 8.64e15
const ENDS: readonly OrderState[] = ['done', 'refused', 'failed']

/** The number of the next order, above every one before it, also with a clock that was put back. */
export const nextSeq = (last: number, now: number): number => Math.max(now, last + 1)
/** The last number that counts as given, after an answer: the computer that got it may have had a higher one. */
export const seqAfter = (last: number, { code, seq }: OrderReply): number => code === 'out_of_order' && seq !== undefined ? Math.max(last, Math.min(seq, TOP_SEQ)) : last
/** The order as it is sealed. `place`: the ids of the profile and the project in the cloud. */
export const orderOf = (says: OrderSays, place: { profile: string; project: string }, seq: number, at: number): Order => ({ v: 1, seq, at, expiresAt: at + lifeOf(says.kind), ...place, ...says }) as Order

/** That computer said how it ended. */
export const hasEnded = ({ state, replies }: Standing): boolean => replies > 0 && ENDS.includes(state)
/** What it says, for whoever asked. Too late there while it is still in time here is that the time of the two is not the same, which the person can put right. */
export const asOfHere = (reply: OrderReply, expiresAt: number, now: number): OrderReply => reply.code === 'expired' && now < expiresAt - ORDER_LIMITS.aheadMs ? { ...reply, code: 'clock' } : reply
/** Whoever reads how it ended is told that it is not known to have left, which is not that nobody was there. */
export const notSent = (state: 'failed' | 'expired', detail?: string): Change => ({ state, reply: { v: 1, state: 'failed', code: 'not_sent', ...(detail ? { detail } : {}) } })

/** What the server says that became of it. Once the computer has said something, all that it can tell is that nothing more will come. */
export function serverSays({ state, replies }: Standing, word: 'running' | 'cancelled' | 'refused', reply: OrderReply | null = null): Change | null {
  if (ENDS.includes(state)) return null
  const next = replies === 0 ? word : word === 'running' ? state : 'unknown'
  return next === state ? null : { state: next, reply: next === word ? reply : null }
}
/**
 * What the mailbox says of it. `said`: the sealed answer, opened. Null: there is one, and it is not of that computer about this order.
 * Undefined: there is none. `take back`: it was cancelled without knowing whether it had left, and it is there.
 */
export function afterHearing(row: Standing, { state, said }: { state: 'waiting' | 'taken' | 'answered' | 'cancelled'; said?: { n: number; reply: OrderReply | null } | null }): Change | 'take back' | null {
  if (hasEnded(row)) return null
  if (said?.reply && said.n > row.replies) return { state: said.reply.state, reply: said.reply, replies: said.n }
  if (state === 'cancelled') return serverSays(row, 'cancelled')
  if (row.state === 'cancelled' && state === 'waiting') return 'take back'
  if (said === undefined) {
    // It is all that whoever does not know this computer can say.
    if (state === 'answered') return serverSays(row, 'refused', { v: 1, state: 'refused', code: 'not_opened' })
    if (state === 'taken') return row.state === 'unknown' ? null : serverSays(row, 'running')
    return row.state === 'sending' ? { state: 'waiting' } : null
  }
  // The server says that nothing more will come, and what it gives is not of that computer, or not to be understood.
  return state === 'answered' && !(said && said.n <= row.replies) && row.state !== 'unknown' && !ENDS.includes(row.state) ? { state: 'unknown', reply: null } : null
}
/** What its time says of it, once the mailbox has been looked at: nobody took it, or it was taken so long ago that nobody will say anything of it. */
export function overdue({ state, at, expiresAt }: { state: OrderState; at: number; expiresAt: number }, now: number): Change | null {
  if (state === 'sending' && expiresAt < now) return notSent('expired')
  if (state === 'waiting' && expiresAt < now) return { state: 'expired', reply: null }
  return state === 'running' && at + SILENT_MS < now ? { state: 'unknown', reply: null } : null
}
