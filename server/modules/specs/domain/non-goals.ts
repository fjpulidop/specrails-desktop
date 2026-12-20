/**
 * Ticket non-goals ("Out of scope", feedback-2026-10 task 3.2).
 *
 * Pure rules for the optional top-level ticket field `nonGoals: string[]`:
 * validation and bounds. Zero imports (the architecture test pins domain files
 * to none).
 *
 * The field is Desktop-owned and additive: the ticket store stays at schema
 * 1.5 because Core ignores unknown ticket fields.
 */

export const NON_GOALS_MAX_ITEMS = 20
export const NON_GOAL_MAX_CHARS = 300

/** One non-goal line without list markers, trimmed; null when empty. */
function cleanItem(raw: string): string | null {
  const text = raw.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, NON_GOAL_MAX_CHARS) : null
}

type NonGoalsValidation =
  | { ok: true; nonGoals: string[] }
  | { ok: false; error: string }

/**
 * Validate a caller-supplied `nonGoals` value (HTTP, MCP). `null` clears the
 * field (an empty list); strings are cleaned of list markers, blanks dropped,
 * duplicates collapsed, each item and the list capped.
 */
export function validateNonGoals(value: unknown): NonGoalsValidation {
  if (value === null) return { ok: true, nonGoals: [] }
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    return { ok: false, error: 'nonGoals must be an array of strings' }
  }
  return { ok: true, nonGoals: normalizeNonGoals(value) }
}

/** Tolerant normalization used on read: never throws, never invents. */
export function normalizeNonGoals(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const cleaned = cleanItem(item)
    if (cleaned && !out.includes(cleaned)) out.push(cleaned)
    if (out.length >= NON_GOALS_MAX_ITEMS) break
  }
  return out
}
