import type { PassingFailure } from '../../../turn-failure'

export const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

/** What was not there when Specrails needed it, and passes: an engine or git (`of`), why, and what was said. */
export interface Needs { of: string; why: PassingFailure; said: string }
/**
 * Specrails itself failed: nothing the work or its author did. It is retried where
 * that makes sense and then raised as what it is, so it is never taken for a
 * refusal and nobody tries to work around it.
 */
export class HarnessFailure extends Error {
  /** `needs`: neither did Specrails fail. The same can be done later. */
  constructor(message: string, readonly cause?: unknown, readonly needs?: Needs) { super(message); this.name = 'HarnessFailure' }
}
