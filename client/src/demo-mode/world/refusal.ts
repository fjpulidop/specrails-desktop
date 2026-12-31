/** The demo's server says no, as the real route would: a code, its words and a status. `more`: what else that route says of it. */
export class DemoRefusal extends Error {
  constructor(readonly code: string, message: string, readonly status = 409, readonly more: Record<string, unknown> = {}) { super(message) }
}
