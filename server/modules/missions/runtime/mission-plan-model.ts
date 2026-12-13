/**
 * The mission plan's pure model (v2): steps with stable ids, several steps in
 * progress at once, `blocked` and `review`, the helpers (sub-agents and
 * delegated steps) linked to each step and the Specrails overlay that combines
 * the agent's statuses with those live facts. No I/O: mission-plan.ts keeps
 * the state per mission and publishes it.
 *
 * Stack- and provider-neutral: every source (Claude's task list or TodoWrite,
 * Codex's update_plan, `specrails_mission plan`) normalizes to the same model,
 * and a step marker in a helper's description (`[step 3]`, `[paso 3]`,
 * `[<id>]`) is parsed in any language.
 */

/** What the agent itself may say about a step. */
export type AgentStepStatus = 'pending' | 'in_progress' | 'completed' | 'blocked'
/** The effective status: the agent's, or what Specrails sees (`review`: its helpers finished, the agent has not verified it yet). */
export type PlanStepStatus = AgentStepStatus | 'review'
export const PLAN_STEP_STATUSES: readonly PlanStepStatus[] = ['pending', 'in_progress', 'review', 'blocked', 'completed']

/** A step as the agent wrote it. `id` is always set on a published plan (stable across rewordings). */
export interface PlanStep { id?: string; content: string; status: PlanStepStatus }
export interface MissionPlan { title: string | null; steps: PlanStep[] }

/** A helper as the plan sees it: a sub-agent or a delegated step, linked to one step. */
export type HelperKind = 'subagent' | 'step'
export type HelperState = 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'
export interface HelperLink {
  kind: HelperKind
  id: string
  /** The plan step it works on (a step id). */
  stepId: string
  /** Short label: the sub-agent's description without its marker, or the delegated step's text. */
  label: string
  state: HelperState
  /** How it was linked: a marker in its description, the delegated step's `step`, or the single step in progress at launch. */
  via: 'marker' | 'step' | 'in-progress'
  startedAt: string
  endedAt: string | null
  /** The delegated step's ref (`step:<project>/<id>`), when known. */
  ref?: string
}

/** A helper on a published step (the row and MCP carry it; the Plan pill shows it as a chip). */
export interface StepHelper { kind: HelperKind; id: string; label: string; state: HelperState; at?: string; ref?: string }
/** A step as published: the effective status, the agent's own when it differs, its helpers. */
export interface EffectiveStep { id: string; content: string; status: PlanStepStatus; agentStatus?: PlanStepStatus; helpers?: StepHelper[] }

const MAX_STEPS = 40
const MAX_STEP_CHARS = 240
const MAX_TITLE_CHARS = 120
const MAX_ID_CHARS = 64
/** Helpers kept per step on the row: every live one, then the newest finished ones. */
const MAX_HELPERS_PER_STEP = 6
const LABEL_CHARS = 48

const STATUS: Record<string, PlanStepStatus> = {
  pending: 'pending', todo: 'pending', not_started: 'pending',
  in_progress: 'in_progress', 'in-progress': 'in_progress', inprogress: 'in_progress', active: 'in_progress', running: 'in_progress',
  completed: 'completed', done: 'completed', complete: 'completed',
  blocked: 'blocked', stuck: 'blocked',
  review: 'review',
}

export const clipText = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/** A status from any source spelling, or null when unknown. */
export function planStatus(value: unknown): PlanStepStatus | null {
  return typeof value === 'string' ? STATUS[value.trim().toLowerCase().replace(/\s+/g, '_')] ?? null : null
}

/** A usable step id (letters, digits, `_.:-`; agent-chosen or derived), or undefined. */
export function stepId(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const id = String(value).trim()
  return id && id.length <= MAX_ID_CHARS && /^[\p{L}\p{N}][\p{L}\p{N}_.:-]*$/u.test(id) ? id : undefined
}

/** A plan from loose input (`steps` of `{ id?, content|step|text|subject, status }` or strings), or null when it holds no step. */
export function normalizePlan(input: { title?: unknown; steps?: unknown }): MissionPlan | null {
  const steps = (Array.isArray(input.steps) ? input.steps : []).flatMap((raw): PlanStep[] => {
    const step = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    const text = step ? [step.content, step.step, step.text, step.subject].find((value) => typeof value === 'string' && value.trim()) as string | undefined : typeof raw === 'string' ? raw : undefined
    if (!text?.trim()) return []
    const id = step ? stepId(step.id) : undefined
    return [{ ...(id ? { id } : {}), content: clipText(text, MAX_STEP_CHARS), status: planStatus(step?.status ?? 'pending') ?? 'pending' }]
  }).slice(0, MAX_STEPS)
  if (!steps.length) return null
  const title = typeof input.title === 'string' && input.title.trim() ? clipText(input.title, MAX_TITLE_CHARS) : null
  return { title, steps }
}

// ─── Stable ids ──────────────────────────────────────────────────────────────

/** Text as compared: lower case, accents and punctuation gone, spaces collapsed. */
export function normalizeStepText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function bigrams(text: string): Map<string, number> {
  const compact = text.replace(/\s+/g, ' ')
  const grams = new Map<string, number>()
  for (let i = 0; i < compact.length - 1; i++) {
    const gram = compact.slice(i, i + 2)
    grams.set(gram, (grams.get(gram) ?? 0) + 1)
  }
  return grams
}

function dice<T>(a: Map<T, number>, b: Map<T, number>): number {
  let total = 0; let shared = 0
  for (const count of a.values()) total += count
  for (const count of b.values()) total += count
  if (!total) return 0
  for (const [key, count] of a) shared += Math.min(count, b.get(key) ?? 0)
  return (2 * shared) / total
}

const words = (text: string) => {
  const counts = new Map<string, number>()
  for (const word of text.split(' ')) if (word.length > 2) counts.set(word, (counts.get(word) ?? 0) + 1)
  return counts
}

/** How alike two step texts are, 0–1 (words and character pairs, so it works without spaces too). */
export function stepSimilarity(a: string, b: string): number {
  const left = normalizeStepText(a); const right = normalizeStepText(b)
  if (!left || !right) return 0
  if (left === right) return 1
  return Math.max(dice(words(left), words(right)), dice(bigrams(left), bigrams(right)))
}

/** A reworded step keeps its id when it is at least this alike (position helps a little). */
const SAME_STEP_SCORE = 0.55
const POSITION_WEIGHT = 0.15

/**
 * Ids for the steps of `next`, stable against `previous`: the agent's own id,
 * else the same text, else the most similar unmatched step (normalized text
 * plus position), else a new id (`s<n>`, never reused within the plan).
 */
export function assignStepIds(previous: ReadonlyArray<{ id?: string; content: string }>, next: ReadonlyArray<{ id?: string; content: string }>, counter: number): { ids: string[]; counter: number } {
  const ids: Array<string | undefined> = next.map(() => undefined)
  const used = new Set<string>()
  const prior = previous.filter((step): step is { id: string; content: string } => !!step.id)
  const taken = new Set<string>()
  // 1. The agent's own ids (a duplicate falls through to matching).
  next.forEach((step, index) => {
    if (step.id && !used.has(step.id)) { ids[index] = step.id; used.add(step.id); taken.add(step.id) }
  })
  // 2. The same text.
  next.forEach((step, index) => {
    if (ids[index]) return
    const key = normalizeStepText(step.content)
    const match = prior.find((candidate) => !taken.has(candidate.id) && !used.has(candidate.id) && normalizeStepText(candidate.content) === key)
    if (match) { ids[index] = match.id; used.add(match.id); taken.add(match.id) }
  })
  // 3. A rewording: the best similar pair first.
  const span = Math.max(previous.length, next.length, 1)
  const pairs: Array<{ index: number; id: string; score: number }> = []
  next.forEach((step, index) => {
    if (ids[index]) return
    prior.forEach((candidate) => {
      if (taken.has(candidate.id) || used.has(candidate.id)) return
      const similarity = stepSimilarity(step.content, candidate.content)
      if (similarity < 0.3) return
      const position = previous.indexOf(candidate)
      pairs.push({ index, id: candidate.id, score: similarity + POSITION_WEIGHT * (1 - Math.abs(position - index) / span) })
    })
  })
  pairs.sort((a, b) => b.score - a.score)
  for (const pair of pairs) {
    if (pair.score < SAME_STEP_SCORE || ids[pair.index] || used.has(pair.id)) continue
    ids[pair.index] = pair.id; used.add(pair.id); taken.add(pair.id)
  }
  // 4. New steps: a fresh derived id.
  let n = counter
  for (const step of prior) {
    const numeric = /^s(\d+)$/.exec(step.id)
    if (numeric) n = Math.max(n, Number(numeric[1]))
  }
  const result = ids.map((id) => {
    if (id) return id
    let fresh = `s${++n}`
    while (used.has(fresh)) fresh = `s${++n}`
    used.add(fresh)
    return fresh
  })
  return { ids: result, counter: n }
}

// ─── Step markers and references ─────────────────────────────────────────────

/** A leading `[...]` in a helper's description: `[step 3]`, `[paso 3]`, `[#3]`, `[3]`, `[第3步]`, `[<id>]`. */
const MARKER = /^\s*\[\s*([^[\]\n]{1,64}?)\s*\]\s*[:\-–—]?\s*/u
const NUMBERED = /^(?:\p{L}[\p{L}\p{M}.]{0,15}[\s_-]*)?(?:n[º°o]\s*)?#?\s*(\d{1,3})(?:\s*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)?$/u

export interface StepMarker {
  /** The text inside the brackets (an id candidate). */
  raw: string
  /** The 1-based position it names, when it is a number. */
  position: number | null
  /** The description without the marker. */
  rest: string
}

/** The step marker at the start of a helper's description, case-insensitive and in any language, or null. */
export function parseStepMarker(text: string | null | undefined): StepMarker | null {
  const match = MARKER.exec(text ?? '')
  if (!match) return null
  const raw = match[1]!.trim()
  const numbered = NUMBERED.exec(raw)
  if (!numbered && !stepId(raw)) return null
  return { raw, position: numbered ? Number(numbered[1]) : null, rest: (text ?? '').slice(match[0].length).trim() }
}

const byId = (steps: ReadonlyArray<PlanStep>, id: string) => steps.find((step) => step.id?.toLowerCase() === id.toLowerCase()) ?? null

/** The step a marker names: a bare number is a position (the turn note numbers the steps), anything else an id first. */
export function resolveMarker(steps: ReadonlyArray<PlanStep>, marker: StepMarker): PlanStep | null {
  const at = marker.position !== null ? steps[marker.position - 1] ?? null : null
  return /^\d+$/.test(marker.raw) ? at ?? byId(steps, marker.raw) : byId(steps, marker.raw) ?? at
}

/**
 * The step a free reference names (a delegated step's `step`): a marker, an
 * id, a number (`3`, `step 3`), the same text, or the most similar text.
 */
export function resolveStepRef(steps: ReadonlyArray<PlanStep>, ref: string): PlanStep | null {
  const text = ref.trim()
  if (!text || !steps.length) return null
  const marker = parseStepMarker(text)
  if (marker) {
    const found = resolveMarker(steps, marker)
    if (found) return found
  }
  if (/^\d+$/.test(text)) return steps[Number(text) - 1] ?? byId(steps, text)
  const direct = byId(steps, text)
  if (direct) return direct
  const key = normalizeStepText(marker?.rest || text)
  const same = steps.find((step) => normalizeStepText(step.content) === key)
  if (same) return same
  const numbered = NUMBERED.exec(text)
  if (numbered) return steps[Number(numbered[1]) - 1] ?? null
  let best: PlanStep | null = null; let score = 0.5
  for (const step of steps) {
    const similarity = stepSimilarity(marker?.rest || text, step.content)
    if (similarity > score) { best = step; score = similarity }
  }
  return best
}

/** A helper's short label: its description without the marker. */
export function helperLabel(description: string): string {
  const marker = parseStepMarker(description)
  return clipText(marker ? marker.rest || description : description, LABEL_CHARS)
}

// ─── The overlay ─────────────────────────────────────────────────────────────

const live = (helper: Pick<HelperLink, 'state'>) => helper.state === 'running'
// A stuck delegated attempt is over too: a newer attempt that finished supersedes it.
const ended = (helper: Pick<HelperLink, 'state'>) => helper.state === 'done' || helper.state === 'failed' || helper.state === 'blocked'

/**
 * A step's effective status: the agent's `completed` always wins; a live helper
 * makes it `in_progress`; the latest delegated attempt stuck (conflicts,
 * failed, spend limit) makes it `blocked`; the agent's own `blocked` stays;
 * every helper finished makes it `review` (the agent verifies, then completes);
 * otherwise the agent's status. Cancelled helpers do not count.
 */
export function effectiveStatus(agentStatus: PlanStepStatus, helpers: ReadonlyArray<Pick<HelperLink, 'kind' | 'state' | 'startedAt'>>): PlanStepStatus {
  if (agentStatus === 'completed') return 'completed'
  const counted = helpers.filter((helper) => helper.state !== 'cancelled')
  if (counted.some(live)) return 'in_progress'
  const delegated = counted.filter((helper) => helper.kind === 'step').sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  if (delegated.at(-1)?.state === 'blocked') return 'blocked'
  if (agentStatus === 'blocked') return 'blocked'
  if (counted.length && counted.every(ended)) return 'review'
  return agentStatus === 'review' ? 'in_progress' : agentStatus
}

/** The helpers a published step carries: every live one first, then the newest others, bounded. */
function stepHelpers(helpers: ReadonlyArray<HelperLink>): StepHelper[] {
  const sorted = [...helpers].filter((helper) => helper.state !== 'cancelled')
    .sort((a, b) => Number(live(b)) - Number(live(a)) || (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt))
  return sorted.slice(0, MAX_HELPERS_PER_STEP).map((helper) => ({
    kind: helper.kind, id: helper.id, label: helper.label, state: helper.state,
    ...(helper.endedAt ? { at: helper.endedAt } : {}), ...(helper.ref ? { ref: helper.ref } : {}),
  }))
}

/** The plan as the person and the agent see it: each step's effective status and its helpers. */
export function effectiveSteps(steps: ReadonlyArray<PlanStep & { id: string }>, helpers: ReadonlyArray<HelperLink>): EffectiveStep[] {
  return steps.map((step) => {
    const own = helpers.filter((helper) => helper.stepId === step.id)
    const status = effectiveStatus(step.status, own)
    const chips = stepHelpers(own)
    return { id: step.id, content: step.content, status, ...(status !== step.status ? { agentStatus: step.status } : {}), ...(chips.length ? { helpers: chips } : {}) }
  })
}

export const planDone = (steps: ReadonlyArray<{ status: PlanStepStatus }>) => steps.length > 0 && steps.every((step) => step.status === 'completed')

/**
 * The agent's new plan with ids continued from the open plan `previous`: the
 * same work keeps its ids; a new list of work (no id in common, or after the
 * previous was finished) starts over. `review` is the overlay's, never the
 * agent's: it reads as in progress.
 */
export function continuePlanIds(previous: { steps: ReadonlyArray<PlanStep & { id: string }>; counter: number }, plan: MissionPlan): { steps: Array<PlanStep & { id: string }>; counter: number; sameWork: boolean } {
  const open = previous.steps.length > 0 && !planDone(previous.steps)
  const assigned = assignStepIds(open ? previous.steps : [], plan.steps, open ? previous.counter : 0)
  const priorIds = new Set(open ? previous.steps.map((step) => step.id) : [])
  const sameWork = open && assigned.ids.some((id) => priorIds.has(id))
  const ids = sameWork ? assigned.ids : assignStepIds([], plan.steps, 0).ids
  return {
    steps: plan.steps.map((step, index) => ({ id: ids[index]!, content: step.content, status: step.status === 'review' ? 'in_progress' : step.status })),
    counter: sameWork ? assigned.counter : Math.max(0, ...ids.map((id) => Number(/^s(\d+)$/.exec(id)?.[1] ?? 0))),
    sameWork,
  }
}

/**
 * The step a sub-agent launched now works on: the step its description's
 * marker names (an unresolved marker links nothing); without a marker, the
 * single step in progress; otherwise none.
 */
export function launchLink(steps: ReadonlyArray<PlanStep>, description: string): { step: PlanStep & { id: string }; via: 'marker' | 'in-progress' } | null {
  const marker = parseStepMarker(description)
  if (marker) {
    const step = steps.length ? resolveMarker(steps, marker) : null
    return step?.id ? { step: step as PlanStep & { id: string }, via: 'marker' } : null
  }
  const inProgress = steps.filter((step) => step.status === 'in_progress')
  return inProgress.length === 1 && inProgress[0]!.id ? { step: inProgress[0] as PlanStep & { id: string }, via: 'in-progress' } : null
}

// ─── The turn note ───────────────────────────────────────────────────────────

const MARK: Record<PlanStepStatus, string> = { completed: 'x', in_progress: '>', review: '?', blocked: '!', pending: ' ' }

/**
 * The open plan as the turn note shows it (numbered, so a helper's marker can
 * name a step): the effective status and the live helpers per step. Short on
 * purpose: it rides every turn.
 */
export function planNote(steps: ReadonlyArray<EffectiveStep>): string {
  const lines = steps.map((step, index) => {
    const running = step.helpers?.filter((helper) => helper.state === 'running').length ?? 0
    const extra = running ? ` · ${running} helper${running > 1 ? 's' : ''} live`
      : step.status === 'review' ? ' · helpers done: verify'
        : step.status === 'blocked' && step.helpers?.some((helper) => helper.kind === 'step' && helper.state === 'blocked') ? ' · delegated step stuck' : ''
    return `${index + 1}. [${MARK[step.status]}] ${step.content}${extra}`
  })
  return `Open plan (the person sees it; > in progress, ? verify, ! blocked; helper descriptions start with [step N]):\n${lines.join('\n')}`
}
