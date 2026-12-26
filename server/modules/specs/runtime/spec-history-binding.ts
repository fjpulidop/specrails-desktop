/**
 * Where what changes a Spec finds its history. The cards of a project are known by the file they are in, which may be
 * another one after the project is set up again: it is asked each time. A store nobody bound (a test, a project that is
 * not open) has no history, and is changed as always.
 */
import path from 'path'
import type { SpecHistory } from './spec-history'

const bound = new Set<{ ticketStorePath: () => string; history: SpecHistory }>()

/** While the project is open. Answers how to undo it. */
export function bindSpecHistory(ticketStorePath: () => string, history: SpecHistory): () => void {
  const binding = { ticketStorePath, history }
  bound.add(binding)
  return () => { bound.delete(binding) }
}
export function specHistoryOf(ticketStorePath: string): SpecHistory | undefined {
  const wanted = path.resolve(ticketStorePath)
  for (const binding of bound) {
    try { if (path.resolve(binding.ticketStorePath()) === wanted) return binding.history } catch { /* a project that cannot be read has no board to look for */ }
  }
  return undefined
}
/** The change is done: that it could not be told is no reason to say that it was not. */
export function tellHistory(ticketStorePath: string, tell: (history: SpecHistory) => void): void {
  const history = specHistoryOf(ticketStorePath)
  if (!history) return
  try { tell(history) } catch (error) { console.error('[specs] a change could not be written in the history:', error) }
}
