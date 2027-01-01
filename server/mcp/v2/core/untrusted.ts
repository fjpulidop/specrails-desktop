/**
 * Untrusted content marking. Spec bodies, logs, PR text, mission messages,
 * Issue text, file contents and model output reach the agent as data, never as
 * instructions. A v2 result lists where that text sits in `untrusted`: JSON
 * pointers into the envelope where `*` matches any array index or object key
 * (`/data/items/*\/body`). The server instructions tell agents to treat those
 * fields as data. Patterns stay valid when the size guard drops items.
 */

/** Validated pointer patterns (relative to the envelope root, so they start with `/data`, `/state`…). */
export function untrusted(...patterns: string[]): string[] {
  for (const pattern of patterns) {
    if (!pattern.startsWith('/')) throw new Error(`Untrusted pointer "${pattern}" must start with "/".`)
  }
  return [...new Set(patterns)]
}

// Bidi overrides and C0/C1 controls except tab and newline: invisible text that can hide instructions.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/g

/** Third-party text with invisible control and bidi-override characters removed. */
export function neutralize(text: string): string {
  return text.replace(HIDDEN, '')
}

