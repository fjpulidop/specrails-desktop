/**
 * Where a conversation that is followed goes when something comes or grows: to its end. Except for a text that comes
 * whole and does not fit: it is read from its first line, so it goes on only until that line is at the top, and there it
 * lets go. What comes bit by bit is read as it comes. The phone has the same rule, with the same cases
 * (`__tests__/followed-cases.json`). Pure.
 */
import { UNITS_PER_MS } from './reveal'

/** Faster than it is written out here. `tookMs`: from its first words to its last ones, as they arrived. */
export const cameWhole = (length: number, tookMs: number): boolean => length >= tookMs * UNITS_PER_MS

/** What is seen of a conversation, in pixels: from where, how tall the window is, and how long all of it is. */
export interface FollowedView { top: number; height: number; length: number }

/** From its first line to where the next thing begins, or to the end of the conversation if it is the last one. */
export interface TextPlace { top: number; bottom: number }

/** `whole`: the texts that have come whole while it was followed, in their order. What has gone by is not gone back to. */
export function followed(view: FollowedView, whole: readonly TextPlace[]): { top: number; isFollowing: boolean } {
  const end = Math.max(0, view.length - view.height)
  const text = whole.find(({ top, bottom }) => top >= view.top && top < end && bottom - top > view.height)
  return text ? { top: text.top, isFollowing: false } : { top: end, isFollowing: true }
}
