/** The demo's server says no, as the real route would: a code, its words and a status. `needs`: what the person has to decide first. */
export class DemoRefusal extends Error {
  constructor(readonly code: string, message: string, readonly status = 409, readonly needs?: Record<string, unknown>) { super(message) }
}
