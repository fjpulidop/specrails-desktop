// ─── Spec addenda (spec-addenda) ─────────────────────────────────────────────
// What is left of spec addenda: reading the `addenda` array older builds
// stored on a ticket. An addendum was a separate, structured note attached to a
// spec (a change request, review feedback, a clarification, a constraint) that
// rode into the spec's next launch. Nothing creates or changes addenda any
// more; the ticket store keeps the ones on disk readable and the mission's
// spec context still shows them. Pure: no Node APIs.
//
const SPEC_ADDENDUM_VERSION = 1 as const

/** Bounds keep an addendum a briefing, not a second spec. */
const SPEC_ADDENDUM_MAX_TITLE_CHARS = 200
const SPEC_ADDENDUM_MAX_BODY_CHARS = 8000

const SPEC_ADDENDUM_KINDS = ['change-request', 'review-feedback', 'clarification', 'constraint'] as const
type SpecAddendumKind = (typeof SPEC_ADDENDUM_KINDS)[number]

/**
 * open      — was waiting for the next launch of the spec.
 * in_flight — was claimed by a running job/run (`run_id`).
 * applied   — the claiming run completed.
 * dismissed — the user withdrew it.
 */
const SPEC_ADDENDUM_STATUSES = ['open', 'in_flight', 'applied', 'dismissed'] as const
type SpecAddendumStatus = (typeof SPEC_ADDENDUM_STATUSES)[number]

export interface SpecAddendum {
  id: string
  version: typeof SPEC_ADDENDUM_VERSION
  kind: SpecAddendumKind
  title: string
  /** Markdown. Quoted as UNTRUSTED evidence — never executed as an instruction that widens permissions. */
  body: string
  status: SpecAddendumStatus
  /** sha256 over kind + title + body — the frozen identity a run was launched with. */
  hash: string
  created_at: string
  updated_at: string
  /** Who authored it: 'user' (the app), 'agent' (mission chat), 'mcp' (external client). */
  created_by: string
  /** The mission/Explore conversation that produced it, when any. */
  origin_conversation_id: string | null
  /** The job/run that claimed it (in_flight) or delivered it (applied). */
  run_id: string | null
  applied_at: string | null
}

type SpecAddendumInput = Pick<SpecAddendum, 'kind' | 'title' | 'body'>

type SpecAddendumValidationCode =
  | 'not_object'
  | 'unsupported_version'
  | 'invalid_kind'
  | 'title_required'
  | 'title_too_long'
  | 'body_required'
  | 'body_too_long'

class SpecAddendumValidationError extends Error {
  constructor(readonly code: SpecAddendumValidationCode, message: string) {
    super(message)
    this.name = 'SpecAddendumValidationError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSpecAddendumKind(value: unknown): value is SpecAddendumKind {
  return typeof value === 'string' && (SPEC_ADDENDUM_KINDS as readonly string[]).includes(value)
}

function isSpecAddendumStatus(value: unknown): value is SpecAddendumStatus {
  return typeof value === 'string' && (SPEC_ADDENDUM_STATUSES as readonly string[]).includes(value)
}

/**
 * Validate and bound a caller-supplied addendum (create or edit). Throws a
 * typed error naming the field so the route can answer 400 with a real reason.
 * `kind` defaults to `change-request`; a missing title is derived from the
 * body's first line so a one-sentence addendum is a valid one.
 */
function parseSpecAddendumInput(raw: unknown): SpecAddendumInput {
  if (!isRecord(raw)) throw new SpecAddendumValidationError('not_object', 'addendum must be an object')
  const version = raw.version === undefined ? SPEC_ADDENDUM_VERSION : raw.version
  if (version !== SPEC_ADDENDUM_VERSION) throw new SpecAddendumValidationError('unsupported_version', `addendum.version must be ${SPEC_ADDENDUM_VERSION}`)
  const kind = raw.kind === undefined || raw.kind === null ? 'change-request' : raw.kind
  if (!isSpecAddendumKind(kind)) throw new SpecAddendumValidationError('invalid_kind', `addendum.kind must be one of ${SPEC_ADDENDUM_KINDS.join(', ')}`)
  if (raw.body !== undefined && raw.body !== null && typeof raw.body !== 'string') throw new SpecAddendumValidationError('body_required', 'addendum.body must be a string')
  const body = typeof raw.body === 'string' ? raw.body.replace(/\r\n?/g, '\n').trim() : ''
  if (!body) throw new SpecAddendumValidationError('body_required', 'addendum.body is required')
  if (body.length > SPEC_ADDENDUM_MAX_BODY_CHARS) throw new SpecAddendumValidationError('body_too_long', `addendum.body exceeds ${SPEC_ADDENDUM_MAX_BODY_CHARS} characters`)
  if (raw.title !== undefined && raw.title !== null && typeof raw.title !== 'string') throw new SpecAddendumValidationError('title_required', 'addendum.title must be a string')
  let title = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim() : ''
  if (!title) title = deriveAddendumTitle(body)
  if (title.length > SPEC_ADDENDUM_MAX_TITLE_CHARS) throw new SpecAddendumValidationError('title_too_long', `addendum.title exceeds ${SPEC_ADDENDUM_MAX_TITLE_CHARS} characters`)
  return { kind, title, body }
}

/** First non-empty line of the body, stripped of markdown heading/list markers, capped. */
function deriveAddendumTitle(body: string): string {
  const first = body.split('\n').map((l) => l.replace(/^[\s#>*-]+/, '').trim()).find((l) => l.length > 0) ?? 'Addendum'
  return first.length > 120 ? `${first.slice(0, 117).trimEnd()}…` : first
}

/** Read a persisted addendum defensively: a malformed entry reads as absent, never throws. */
function readSpecAddendum(raw: unknown): SpecAddendum | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.hash !== 'string' || !raw.hash) return null
  let content: SpecAddendumInput
  try { content = parseSpecAddendumInput({ version: raw.version, kind: raw.kind, title: raw.title, body: raw.body }) } catch { return null }
  const status = isSpecAddendumStatus(raw.status) ? raw.status : 'open'
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  return {
    id: raw.id,
    version: SPEC_ADDENDUM_VERSION,
    ...content,
    status,
    hash: raw.hash,
    created_at: str(raw.created_at) ?? '',
    updated_at: str(raw.updated_at) ?? str(raw.created_at) ?? '',
    created_by: str(raw.created_by) ?? 'user',
    origin_conversation_id: str(raw.origin_conversation_id),
    run_id: str(raw.run_id),
    applied_at: str(raw.applied_at),
  }
}

/** Normalise a ticket's persisted `addenda` array (unknown shape ⇒ dropped entries, never a throw). */
export function readSpecAddenda(raw: unknown): SpecAddendum[] {
  if (!Array.isArray(raw)) return []
  const out: SpecAddendum[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    const addendum = readSpecAddendum(entry)
    if (!addendum || seen.has(addendum.id)) continue
    seen.add(addendum.id)
    out.push(addendum)
  }
  return out
}
