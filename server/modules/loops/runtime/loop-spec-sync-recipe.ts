import { defaultLoopAgents } from './loop-agents'
import { CORE_NODE_KINDS, type CoreNodeKind, type LoopGraph, type LoopNode } from './loop-graph'
import { FLOW_DERIVATION_REPAIRS, FLOW_SUMMARY_FILE } from './loop-flow-spec-recipe'
import type { DelegatedRoleEngine } from './loop-delegated-step-recipe'

/**
 * Spec sync (`factory:spec-sync`): the living spec of an Intent session.
 *
 * Intent → Spec derives the OpenSpec change after the fact, from the whole diff. A spec sync
 * runs the SAME derivation (Core's `derive-change`, with `adopt`) while the session is still
 * building, apart from it: the delegation module snapshots the Intent worktree, runs this graph
 * on the snapshot and integrates the change back. Core records what every changed file held at
 * that snapshot, so the next sync, and then the hand-off, read only what moved since; when
 * nothing moved and the artifacts pass Core's checks, no model is asked.
 *
 *   init → derive (derive-change, adopt) ─pass→ trace (requirement-trace, static) → synced
 *             │fail → repair-guard (1 repair) → derive
 *             └ spent → sync-failed
 *
 * Nothing is verified or reviewed here: the hand-off still runs every check and its own
 * independent review. Never listed, never editable, never launched by hand: only the
 * delegation module starts it, for a step whose role is the scribe.
 *
 * Requires Core `deriveChange` and `deriveAdopt` (the content record is what makes a sync
 * worth its run); the trace node also needs `requirementTrace`.
 */
export const SPEC_SYNC_LOOP_ID = 'factory:spec-sync'
export const SPEC_SYNC_ENDS = { synced: 'synced', failed: 'sync-failed' } as const
const REQUIREMENT_TRACE_KIND = 'requirement-trace'

export function supportsSpecSync(capabilities?: Record<string, number>): boolean {
  return capabilities?.engineV2 === 1 && capabilities.workflowDefinitions === 1 && capabilities.deriveChange === 1 && capabilities.deriveAdopt === 1
}

export interface SpecSyncRecipeInput {
  /** The engine the derivation runs on (`provider: 'inherit'`: the mission's provider, model and effort). */
  engine: DelegatedRoleEngine
  capabilities?: Record<string, number>
}

export function specSyncGraph(input: SpecSyncRecipeInput): LoopGraph {
  const change = '{{run.changeId}}'
  const trace = input.capabilities?.requirementTrace === 1 && (CORE_NODE_KINDS as readonly string[]).includes(REQUIREMENT_TRACE_KIND)
  const agents = defaultLoopAgents()
  // Core's `deriver` engine role takes the architect's assignment: that is where the scribe's engine goes.
  if (input.engine.provider !== 'inherit') {
    agents.agents = { ...agents.agents, architect: { provider: input.engine.provider, ...(input.engine.model ? { model: input.engine.model } : {}), ...(input.engine.effort ? { effort: input.engine.effort } : {}) } as never }
  }
  const nodes: LoopNode[] = [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }]
  const edges: LoopGraph['edges'] = [{ id: 'e-start', source: 'start', target: 'init' }]
  const node = (id: string, label: string, kind: CoreNodeKind, params: Record<string, unknown>, outcomes: Record<string, string>, x = 0) => {
    nodes.push({ id, type: 'core', position: { x, y: nodes.length * 140 }, data: { kind, label, params } })
    for (const [outcome, target] of Object.entries(outcomes)) edges.push({ id: `e-${id}-${outcome}`, source: id, target, label: outcome })
  }
  const E = SPEC_SYNC_ENDS
  node('init', 'Initialize the sync', 'assign', { set: { derivationRepairs: 0 } }, { next: 'derive', failed: E.failed })
  node('derive', 'Bring the OpenSpec change up to date', 'derive-change', { change, summaryPath: FLOW_SUMMARY_FILE, adopt: true }, { pass: trace ? 'trace' : E.synced, fail: 'repair-guard' })
  node('repair-guard', 'Repair the derivation once', 'condition', { expr: `$vars.derivationRepairs < ${FLOW_DERIVATION_REPAIRS}` }, { true: 'repair-count', false: E.failed }, 360)
  node('repair-count', 'Count the derivation repair', 'assign', { increment: { derivationRepairs: 1 } }, { next: 'derive', failed: E.failed }, 360)
  // Which requirements a tagged test already claims: host-computed, no model. It reports; no outcome of it fails the sync.
  if (trace) node('trace', 'Trace requirements to tests', REQUIREMENT_TRACE_KIND as CoreNodeKind, { change }, { clean: E.synced, attention: E.synced, gaps: E.synced, incomplete: E.synced, failed: E.synced })
  nodes.push(
    { id: E.synced, type: 'end', position: { x: 0, y: nodes.length * 140 }, data: { outcome: 'success', requiresVerified: false, reason: 'The OpenSpec change describes the session\'s work as of this sync.' } },
    { id: E.failed, type: 'end', position: { x: 360, y: nodes.length * 140 }, data: { outcome: 'failure', reason: 'The OpenSpec change could not be brought up to date; the hand-off will derive it.' } },
  )
  return {
    nodes,
    edges,
    config: {
      maxIterations: 4,
      maxTransitions: 20,
      timeoutMinutes: 0,
      aiStepTimeoutMinutes: 0,
      change: 'new',
      journal: 'ledger-only',
      ticketScope: 'all',
      agents,
      deliveryRequiresVerified: false,
    },
  }
}

/** What a spec sync left, read from the outputs of its run: the figures the session and the person see. */
export interface SpecHealth {
  change: string | null
  /** No model was asked: nothing had moved since the previous sync. */
  adopted: boolean
  files: { changed: number; explained: number; unexplained: string[] }
  /** Decisions the session recorded and the ones design.md does not account for yet. */
  decisions: { total: number; accounted: number; missing: Array<{ id: string; text: string }> }
  requirements: { added: number; modified: number; touched: number | null; tagged: number | null; untested: Array<{ id: string; name: string }>; unknownTags: number | null }
}

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null

/** The health a sync's `derive` and `trace` outputs describe; null when the run produced no derivation. Tolerant: a missing field is a missing figure. */
export function specHealthOf(outputs: { derive?: unknown; trace?: unknown }): SpecHealth | null {
  const derive = record(outputs.derive)
  const derivation = record(derive?.derivation)
  if (!derive || !derivation) return null
  const trace = record(outputs.trace)
  const requirements = record(trace?.requirements)
  const counts = record(trace?.counts)
  const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  const missing = (Array.isArray(derivation.unaccountedDecisions) ? derivation.unaccountedDecisions : []).flatMap((item) => {
    const entry = record(item)
    return entry && typeof entry.id === 'string' && typeof entry.text === 'string' ? [{ id: entry.id, text: entry.text }] : []
  })
  const untested = (Array.isArray(requirements?.untested) ? requirements!.untested as unknown[] : []).flatMap((item) => {
    const entry = record(item)
    return entry && typeof entry.id === 'string' ? [{ id: entry.id, name: typeof entry.name === 'string' ? entry.name : entry.id }] : []
  })
  const total = number(derivation.decisions) ?? 0
  return {
    change: typeof derive.change === 'string' ? derive.change : null,
    adopted: derive.adopted === true,
    files: { changed: number(derivation.files) ?? 0, explained: number(derivation.explained) ?? 0, unexplained: strings(derivation.unexplainedFiles).slice(0, 20) },
    decisions: { total, accounted: number(derivation.decisionsAccounted) ?? total - missing.length, missing: missing.slice(0, 20) },
    requirements: {
      added: number(derivation.requirementsAdded) ?? 0, modified: number(derivation.requirementsModified) ?? 0,
      touched: number(requirements?.touched), tagged: number(requirements?.tagged), untested: untested.slice(0, 20), unknownTags: number(counts?.unknownTagsChanged),
    },
  }
}

/** What the spec still misses, in one short line for the agent's turn note; null when nothing is missing. */
export function specHealthNote(health: SpecHealth): string | null {
  const parts: string[] = []
  if (health.requirements.untested.length) parts.push(`${health.requirements.untested.length} requirement${health.requirements.untested.length === 1 ? '' : 's'} with no tagged test (${health.requirements.untested.slice(0, 6).map((item) => item.id).join(', ')}${health.requirements.untested.length > 6 ? ', …' : ''})`)
  if (health.requirements.unknownTags) parts.push(`${health.requirements.unknownTags} test tag${health.requirements.unknownTags === 1 ? '' : 's'} naming no requirement`)
  if (health.decisions.missing.length) parts.push(`${health.decisions.missing.length} decision${health.decisions.missing.length === 1 ? '' : 's'} the spec does not record yet (${health.decisions.missing.slice(0, 6).map((item) => item.id).join(', ')})`)
  if (health.files.unexplained.length) parts.push(`${health.files.unexplained.length} changed file${health.files.unexplained.length === 1 ? '' : 's'} the spec does not explain`)
  return parts.length ? parts.join('; ') : null
}
