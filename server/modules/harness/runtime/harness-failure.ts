/**
 * Specrails itself failed: nothing the work or its author did. It is retried where
 * that makes sense and then raised as what it is, so it is never taken for a
 * refusal and nobody tries to work around it.
 */
export class HarnessFailure extends Error {
  constructor(message: string, readonly cause?: unknown) { super(message); this.name = 'HarnessFailure' }
}
