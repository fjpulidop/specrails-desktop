/**
 * Conventional naming for the branch a Spec is built on. Pure string logic (no
 * git/db IO) so the whole matrix is unit-testable; callers thread ticket data
 * (title/labels/jira key) in and run the collision predicate against their own
 * branch listing.
 *
 * Branch convention:  `<type>/<ref>-<kebab-title>`   e.g. feat/SKILLS-101-add-dark-mode
 *
 * `<ref>` is the ticket's Jira key when Jira-linked (JIRA ALWAYS PREVAILS —
 * resolved by the caller from the authoritative `jira_links` row first, the
 * ticket's `jira_key` field second), else the local ticket number.
 *
 * `<type>` heuristic (labels checked before the title; first match wins):
 *   bug | bugfix | fix | hotfix            → fix
 *   chore | refactor | cleanup | clean-up  → chore
 *   docs | doc | documentation            → docs
 *   anything else                          → feat
 */
import { isValidBranchName } from '../../../integration-branch'

export interface TicketNamingInput {
  ticketId: number
  title?: string | null
  labels?: string[] | null
  /** Resolved Jira key (jira_links row wins over the ticket field), null when unlinked. */
  jiraKey?: string | null
}

type ChangeType = 'feat' | 'fix' | 'chore' | 'docs'

const TYPE_PATTERNS: Array<{ type: ChangeType; re: RegExp }> = [
  { type: 'fix', re: /(^|[^a-z0-9])(bug|bugfix|fix|fixes|fixed|hotfix)([^a-z0-9]|$)/i },
  { type: 'chore', re: /(^|[^a-z0-9])(chore|refactor|refactoring|cleanup|clean-up|maintenance)([^a-z0-9]|$)/i },
  { type: 'docs', re: /(^|[^a-z0-9])(docs|doc|documentation)([^a-z0-9]|$)/i },
]

/** The documented `<type>` heuristic: labels take precedence over the title. */
export function classifyChangeType(t: TicketNamingInput): ChangeType {
  const labels = (t.labels ?? []).filter((l): l is string => typeof l === 'string')
  for (const { type, re } of TYPE_PATTERNS) {
    if (labels.some((l) => re.test(l))) return type
  }
  const title = typeof t.title === 'string' ? t.title : ''
  for (const { type, re } of TYPE_PATTERNS) {
    if (re.test(title)) return type
  }
  return 'feat'
}

/**
 * Branch-safe form of the ref. Jira keys (`PROJ-123`) are already ref-safe;
 * anything unusual is folded to the safe subset, and an unusable key falls
 * back to the local ticket number.
 */
function refSlug(t: TicketNamingInput): string {
  const key = t.jiraKey?.trim()
  if (key) {
    const safe = key
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^[-.]+|[-.]+$/g, '')
    if (safe && !/\.lock$/i.test(safe)) return safe
  }
  return String(t.ticketId)
}

/** Branch slug budget: long enough for a title to read as a sentence (`feat/1-alta-sin-clave-de-api-proyecto-de-ejemplo`). */
const KEBAB_TITLE_MAX_LEN = 48

/**
 * ASCII-folded kebab of a ticket title: NFKD fold + strip diacritics, lowercase,
 * everything outside [a-z0-9] collapsed to single dashes, ~48 char cap, never a
 * leading/trailing dash. A capped slug is cut at a word boundary and never ends
 * on a one- or two-letter word (`-de`, `-a`, `-of`), so it reads as a phrase,
 * not a sentence stopped mid-way. Emoji/symbol-only titles fold to '' (caller omits).
 */
export function kebabTitle(raw: string | null | undefined, maxLen = KEBAB_TITLE_MAX_LEN): string {
  if (typeof raw !== 'string' || !raw) return ''
  const folded = raw
    .replace(/\u00df/g, 'ss') // no NFKD decomposition \u2014 fold explicitly
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
  let kebab = folded
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (kebab.length > maxLen) {
    kebab = kebab.slice(0, maxLen)
    // Prefer cutting at a word boundary when one exists in the tail.
    const lastDash = kebab.lastIndexOf('-')
    if (lastDash > maxLen / 2) kebab = kebab.slice(0, lastDash)
    kebab = kebab.replace(/-+$/g, '')
    // A cut slug should not stop on a function word: drop trailing 1–2 letter
    // tokens while a longer word remains before them.
    let trimmed = kebab.replace(/-[a-z]{1,2}$/, '')
    while (trimmed !== kebab && trimmed.length > maxLen / 2) {
      kebab = trimmed
      trimmed = kebab.replace(/-[a-z]{1,2}$/, '')
    }
  }
  return kebab
}

/**
 * Conventional per-unit branch name: `<type>/<ref>-<kebab-title>` (the kebab is
 * omitted when the title folds to nothing). Guaranteed to pass
 * `isValidBranchName` — a pathological input degrades to `<type>/<ticketId>`.
 */
export function ticketBranchName(t: TicketNamingInput): string {
  const type = classifyChangeType(t)
  const ref = refSlug(t)
  const kebab = kebabTitle(t.title)
  const name = kebab ? `${type}/${ref}-${kebab}` : `${type}/${ref}`
  return isValidBranchName(name) ? name : `${type}/${t.ticketId}`
}

interface CollisionOpts {
  /** Existence predicate against the caller's branch listing / ledger. */
  taken: (name: string) => boolean
  /** Names that can never be used (e.g. the integration branch). */
  reserved?: readonly string[]
  /** Bounded suffix attempts (default 20: preferred, -2 … -20). */
  maxAttempts?: number
}

/**
 * Bounded collision resolution: the preferred name, else `-2`, `-3`, … up to
 * `maxAttempts`. Reserved names (the integration branch) are NEVER returned.
 * `null` when exhausted — the caller picks its own fallback.
 */
export function resolveCollisionFreeName(preferred: string, opts: CollisionOpts): string | null {
  const reserved = new Set(opts.reserved ?? [])
  const max = Math.max(1, opts.maxAttempts ?? 20)
  for (let i = 1; i <= max; i++) {
    const name = i === 1 ? preferred : `${preferred}-${i}`
    if (reserved.has(name)) continue
    if (!opts.taken(name)) return name
  }
  return null
}
