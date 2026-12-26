/**
 * Which rows of a conversation are drawn as they are, from `from` to the last one. A short conversation paints its newest
 * rows first and the ones before them a few at a time, so that no frame of its opening is long; in a long one they are in
 * a virtual list. What grows and what is read most is always outside that list, so its height is never a guess. Pure.
 */
export interface DrawnRows {
  from: number
  isVirtual: boolean
}

/** Longer than this, only what is near what is seen is drawn. */
export const VIRTUAL_AFTER_ROWS = 250
/** What the first paint draws, and what each moment after it adds: this many rows, or fewer when they are long. */
const FIRST_ROWS = 24
const MORE_ROWS = 48
const CHARS_AT_ONCE = 16_000
/** After this many outside the virtual list, all but the last ones go into it. */
const MOST_ROWS = 160
const KEPT_ROWS = 40

/** How long each row is, in characters. */
export type RowLength = (index: number) => number

/** The rows before `to` that can be drawn together. */
function above(to: number, rows: number, lengthOf: RowLength): number {
  let from = to
  for (let chars = 0; from > 0 && to - from < rows && chars < CHARS_AT_ONCE; chars += lengthOf(from)) from--
  return from
}

/** `left`: how it was, for one that opens in the middle where it was left; null at its end. Its place is right only with the same heights above it. */
export function openRows(count: number, left: DrawnRows | null, lengthOf: RowLength): DrawnRows {
  if (left?.isVirtual) return { from: Math.min(left.from, count), isVirtual: true }
  if (left) return { from: 0, isVirtual: false }
  return { from: above(count, FIRST_ROWS, lengthOf), isVirtual: count > VIRTUAL_AFTER_ROWS }
}

/** The next ones of a conversation that is not all there yet. */
export function moreRows({ from }: DrawnRows, lengthOf: RowLength): DrawnRows {
  return { from: above(from, MORE_ROWS, lengthOf), isVirtual: false }
}

/** As it grows. Rows change their place only when they are far above what is seen, which is the end. */
export function growRows(rows: DrawnRows, count: number, isAtEnd: boolean): DrawnRows {
  const isLong = rows.isVirtual ? count - rows.from > MOST_ROWS : count > VIRTUAL_AFTER_ROWS
  return isAtEnd && isLong ? { from: count - KEPT_ROWS, isVirtual: true } : rows
}
