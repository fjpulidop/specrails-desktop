/**
 * Which rows of a conversation are drawn as they are, from `from` to the last one. The ones before it wait for a moment
 * in a short conversation, which paints its newest rows first; in a long one they are in a virtual list. What grows and
 * what is read most is always outside that list, so its height is never a guess. Pure.
 */
export interface DrawnRows {
  from: number
  isVirtual: boolean
}

/** Longer than this, only what is near what is seen is drawn. */
export const VIRTUAL_AFTER_ROWS = 250
/** What the first paint draws. */
const FIRST_ROWS = 24
/** After this many outside the virtual list, all but the last ones go into it. */
const MOST_ROWS = 160
const KEPT_ROWS = 40

/** `left`: how it was, for one that opens in the middle where it was left; null at its end. Its place is right only with the same heights above it. */
export function openRows(count: number, left: DrawnRows | null): DrawnRows {
  if (left?.isVirtual) return { from: Math.min(left.from, count), isVirtual: true }
  if (left) return { from: 0, isVirtual: false }
  return { from: Math.max(0, count - FIRST_ROWS), isVirtual: count > VIRTUAL_AFTER_ROWS }
}

/** As it grows. Rows change their place only when they are far above what is seen, which is the end. */
export function growRows(rows: DrawnRows, count: number, isAtEnd: boolean): DrawnRows {
  const isLong = rows.isVirtual ? count - rows.from > MOST_ROWS : count > VIRTUAL_AFTER_ROWS
  return isAtEnd && isLong ? { from: count - KEPT_ROWS, isVirtual: true } : rows
}
