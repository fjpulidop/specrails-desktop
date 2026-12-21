/** The demo's server says no, as the real route would: a code, its words and a status. */
export class DemoRefusal extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) { super(message) }
}
