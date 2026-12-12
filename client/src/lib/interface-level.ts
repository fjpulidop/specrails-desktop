import { requestJson } from './api-response'
import { API_ORIGIN } from './origin'

/**
 * Progressive disclosure (client model): which Specrails concepts a newcomer
 * sees first, as the server resolves them (`GET /api/interface`,
 * `server/modules/disclosure`). The rule lives on the server; this file only
 * reads its answer, defensively, and caches it for the next first paint.
 *
 * Unknown (not loaded, unreadable, older server) always means "show
 * everything, no hints": nothing is ever hidden from someone because a read
 * failed.
 */

export const DISCLOSURE_CONCEPTS = ['board', 'specs', 'rails', 'intent', 'loops'] as const
export type DisclosureConcept = (typeof DISCLOSURE_CONCEPTS)[number]

/** The "coming from Claude Code / Codex" hints, each shown once. */
export const CONCEPT_HINT_IDS = ['mission', 'intent', 'spec', 'rail', 'loop'] as const
export type ConceptHintId = (typeof CONCEPT_HINT_IDS)[number]

export type InterfaceLevel = 'auto' | 'full'

export interface InterfaceState {
  level: InterfaceLevel
  levelSource: 'default' | 'app'
  baseline: 'new' | 'existing'
  effective: 'guided' | 'full'
  concepts: Record<DisclosureConcept, boolean>
  revealed: DisclosureConcept[]
  hintsSeen: ConceptHintId[]
}

export interface InterfacePatch {
  level?: InterfaceLevel
  reveal?: DisclosureConcept[]
  seeHints?: ConceptHintId[]
  hintsSeen?: ConceptHintId[]
}

const pick = <T extends string>(allowed: readonly T[], raw: unknown): T[] =>
  Array.isArray(raw) ? allowed.filter((value) => raw.includes(value)) : []

/** A wire record (GET/PATCH answer, `desktop.interface` broadcast), or null when it is not one. */
export function readInterfaceState(raw: unknown): InterfaceState | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (value.effective !== 'guided' && value.effective !== 'full') return null
  const concepts = (value.concepts && typeof value.concepts === 'object' ? value.concepts : {}) as Record<string, unknown>
  const full = value.effective === 'full'
  return {
    level: value.level === 'full' ? 'full' : 'auto',
    levelSource: value.levelSource === 'app' ? 'app' : 'default',
    baseline: value.baseline === 'existing' ? 'existing' : 'new',
    effective: value.effective,
    // Anything the record does not say shows: a missing key never hides.
    concepts: Object.fromEntries(DISCLOSURE_CONCEPTS.map((concept) => [concept, full || concepts[concept] !== false])) as Record<DisclosureConcept, boolean>,
    revealed: pick(DISCLOSURE_CONCEPTS, value.revealed),
    hintsSeen: pick(CONCEPT_HINT_IDS, value.hintsSeen),
  }
}

/** Concepts the sidebars hide while guided (Intent has no chrome of its own: the agent offers it in the chat). */
export const GATED_CONCEPTS: readonly DisclosureConcept[] = ['board', 'specs', 'rails', 'loops']

/** Something is still hidden: the quiet "Show everything" link has a reason to be there. */
export function hasHiddenConcepts(state: InterfaceState | null): boolean {
  return !!state && state.effective === 'guided' && GATED_CONCEPTS.some((concept) => !state.concepts[concept])
}

export function isConceptVisible(state: InterfaceState | null, concept: DisclosureConcept): boolean {
  return !state || state.effective === 'full' || state.concepts[concept]
}

/** A hint shows only once the state is known, and only if it was never shown. */
export function isHintPending(state: InterfaceState | null, id: ConceptHintId): boolean {
  return !!state && !state.hintsSeen.includes(id)
}

/** The state after a patch, applied locally while the server answers. */
export function applyInterfacePatch(state: InterfaceState, patch: InterfacePatch): InterfaceState {
  const revealed = DISCLOSURE_CONCEPTS.filter((concept) => state.revealed.includes(concept) || patch.reveal?.includes(concept))
  const seen = patch.hintsSeen ?? state.hintsSeen
  const hintsSeen = CONCEPT_HINT_IDS.filter((id) => seen.includes(id) || patch.seeHints?.includes(id))
  const level = patch.level ?? state.level
  const concepts = { ...state.concepts }
  for (const concept of patch.reveal ?? []) concepts[concept] = true
  // A revealed spec or rail brings the Board along (the server rule).
  if (concepts.specs || concepts.rails) concepts.board = true
  if (level === 'full') for (const concept of DISCLOSURE_CONCEPTS) concepts[concept] = true
  const effective = level === 'full' || state.baseline === 'existing' ? 'full' : 'guided'
  return { ...state, level, levelSource: patch.level ? 'app' : state.levelSource, effective, concepts, revealed, hintsSeen }
}

// ─── Wire ────────────────────────────────────────────────────────────────────

const url = (): string => `${API_ORIGIN}/api/interface`

export async function fetchInterfaceState(signal?: AbortSignal): Promise<InterfaceState | null> {
  return readInterfaceState(await requestJson<unknown>(url(), { signal }))
}

export async function patchInterfaceState(patch: InterfacePatch): Promise<InterfaceState | null> {
  return readInterfaceState(await requestJson<unknown>(url(), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }))
}

// ─── Last known state, for the next first paint ──────────────────────────────

export const INTERFACE_CACHE_KEY = 'specrails-desktop:interface'

export function readCachedInterfaceState(): InterfaceState | null {
  try {
    const raw = localStorage.getItem(INTERFACE_CACHE_KEY)
    return raw ? readInterfaceState(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function writeCachedInterfaceState(state: InterfaceState): void {
  try { localStorage.setItem(INTERFACE_CACHE_KEY, JSON.stringify(state)) } catch { /* private window / blocked storage */ }
}
