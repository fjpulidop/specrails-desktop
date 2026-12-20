/**
 * Spec intent (OpenSpec change `intent-mode`).
 *
 * The intent says WHAT problem a spec solves, WHY and within WHICH limits,
 * never HOW: problem, outcome (with an optional "We believe … we will know
 * when …" hypothesis), success signals, who/what it affects, constraints and
 * open questions. There is deliberately no solution section.
 *
 * Pure rules for the optional top-level ticket field `intent`: validation and
 * bounds, tolerant normalization on read, the canonical Markdown form
 * (`intent.md` in the delivered OpenSpec change) and its tolerant parser, the
 * block every launch door prepends to the description an agent receives, and
 * the deterministic merge of open-question answers at Intent settlement.
 * Zero imports (the architecture test pins domain files to none). The client
 * copy lives at client/src/features/specs/lib/spec-intent.ts and MUST stay
 * byte-identical (a parity test guards it).
 */

export const INTENT_TEXT_MAX_CHARS = 2000
const INTENT_ITEM_MAX_CHARS = 300
const INTENT_ANSWER_MAX_CHARS = 1000
export const INTENT_LIST_MAX_ITEMS = 20

interface SpecIntentQuestion {
  question: string
  /** Absent while the question is open. */
  answer?: string
}

export interface SpecIntent {
  /** The problem worth solving, in the person's words. */
  problem: string
  /** The outcome sought once it is solved. */
  outcome: string
  /** Optional: "We believe X will produce Y; we will know when Z". */
  hypothesis?: string
  /** "How we will know": observable signals that the outcome happened. */
  successSignals: string[]
  /** Who and what the problem and its solution touch. */
  affects: string[]
  /** Limits any solution must respect. */
  constraints: string[]
  /** What nobody knows yet; agents investigate, settlement may answer. */
  openQuestions: SpecIntentQuestion[]
}

type SpecIntentValidation =
  | { ok: true; intent: SpecIntent | null }
  | { ok: false; error: string }

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return Array.from(text).slice(0, max).join('').trim()
}

function cleanItem(value: unknown, max = INTENT_ITEM_MAX_CHARS): string {
  if (typeof value !== 'string') return ''
  return cleanText(value.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '').replace(/\s+/g, ' '), max)
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const raw of value) {
    const item = cleanItem(raw)
    if (item && !out.includes(item)) out.push(item)
    if (out.length >= INTENT_LIST_MAX_ITEMS) break
  }
  return out
}

function cleanQuestions(value: unknown): SpecIntentQuestion[] {
  if (!Array.isArray(value)) return []
  const out: SpecIntentQuestion[] = []
  for (const raw of value) {
    const entry = typeof raw === 'string' ? { question: raw } : raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    if (!entry) continue
    const question = cleanItem(entry.question)
    if (!question || out.some((item) => item.question === question)) continue
    const answer = cleanText(entry.answer, INTENT_ANSWER_MAX_CHARS)
    out.push(answer ? { question, answer } : { question })
    if (out.length >= INTENT_LIST_MAX_ITEMS) break
  }
  return out
}

/**
 * Tolerant normalization used on read and before validation: never throws,
 * never invents. Returns null when the value cannot be an intent (no problem
 * or no outcome).
 */
export function normalizeSpecIntent(value: unknown): SpecIntent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const problem = cleanText(raw.problem, INTENT_TEXT_MAX_CHARS)
  const outcome = cleanText(raw.outcome, INTENT_TEXT_MAX_CHARS)
  if (!problem || !outcome) return null
  const hypothesis = cleanText(raw.hypothesis, INTENT_TEXT_MAX_CHARS)
  return {
    problem,
    outcome,
    ...(hypothesis ? { hypothesis } : {}),
    successSignals: cleanList(raw.successSignals),
    affects: cleanList(raw.affects),
    constraints: cleanList(raw.constraints),
    openQuestions: cleanQuestions(raw.openQuestions),
  }
}

/**
 * Validate a caller-supplied intent (HTTP, MCP, the intent-draft fence).
 * `null` clears the field. The error names the missing section.
 */
export function validateSpecIntent(value: unknown): SpecIntentValidation {
  if (value === null) return { ok: true, intent: null }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'intent must be an object' }
  const raw = value as Record<string, unknown>
  for (const key of ['successSignals', 'affects', 'constraints', 'openQuestions'] as const) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) return { ok: false, error: `intent.${key} must be an array` }
  }
  if (!cleanText(raw.problem, INTENT_TEXT_MAX_CHARS)) return { ok: false, error: 'intent.problem is required' }
  if (!cleanText(raw.outcome, INTENT_TEXT_MAX_CHARS)) return { ok: false, error: 'intent.outcome is required' }
  return { ok: true, intent: normalizeSpecIntent(value)! }
}

