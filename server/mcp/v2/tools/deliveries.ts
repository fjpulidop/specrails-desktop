import { z } from 'zod'
import type { DbInstance } from '../../../db'
import type { ProjectRow } from '../../../desktop-db'
import { getActivePrDeliveryByRail, getPrDelivery, listActivePrDeliveries, listTerminalPrDeliveries, readSpecSnapshot, toPrDeliverySnapshot, type PrDeliverySnapshot, type RailPrDeliveryRow } from '../../../modules/delivery/runtime/rail-pr-store'
import { getRail } from '../../../modules/delivery/runtime/rails-store'
import { revisionLaunchTicketIds } from '../../../modules/delivery/runtime/rail-delivery-revision'
import { listRepositoryDeliveries } from '../../../modules/delivery/runtime/multi-repo-execution'
import { PR_CI_LOOP_ID } from '../../../modules/delivery/runtime/pr-ci/pr-ci-target'
import { resolveAcceptCapability, type AcceptTarget } from '../../../modules/execution/runtime/accept-ladder'
import { apiCall, McpApiError } from '../../tools/types'
import type { McpTier } from '../../mcp-tiers'
import { shortHash } from '../core/canonical'
import { decodeCursor, encodeCursor, pageOf } from '../core/cursor'
import type { ConfirmClass, DecisionState } from '../core/decision-state'
import { V2ToolError, oneLine, result } from '../core/envelope'
import { choicesFromState, type ChoicePoint } from '../core/choices'
import { formatRef, parseRef, type Ref } from '../core/refs'
import { defineTool, type PreviewInput, type V2CallContext } from '../core/registry'
import { statusFromDelivery } from '../core/status-map'
import { clip, clipDeep, present } from '../core/text'
import { neutralize, reveal, untrusted } from '../core/untrusted'
import { F, WRITE_FIELDS, optionsOf, resolveFields } from '../core/views'
import { projectDeliveryState, type DeliveryStateFacts, type MergePreviewSummary } from '../projectors/delivery-state'

export const DELIVERY_DECISIONS = [
  'create_pr', 'publish', 'merge_local', 'discard', 'dismiss', 'poll_merge', 'reopen', 'acknowledge_no_changes',
  'recover_and_retry', 'request_changes', 'checkout', 'ci_fix', 'refresh_on_base', 'resolve_conflicts', 'local_restore', 'local_bring_back', 'local_discard_branch',
  'approve',
] as const
export type DeliveryDecision = (typeof DELIVERY_DECISIONS)[number]

/**
 * Tier and confirmation class of each decision (§6 of the design).
 * - `approve` is the review packet's one "Accept" verb: it resolves to
 *   `create_pr` or `merge_local` (accept-ladder.ts) and is confirmed like the stricter of the two.
 * - `refresh_on_base` runs the conflict resolver (an AI step) and a re-verification run, so it is costly.
 * - `resolve_conflicts` is the review packet's conflict recovery for a local review: an agent resolves the
 *   conflicts with the current base in the delivery's own worktree and the result is verified (costly).
 */
export const DECISION_POLICY: Record<DeliveryDecision, { tier: McpTier; confirm: ConfirmClass | null }> = {
  create_pr: { tier: 'destructive', confirm: 'external' },
  publish: { tier: 'destructive', confirm: 'external' },
  reopen: { tier: 'destructive', confirm: 'external' },
  merge_local: { tier: 'destructive', confirm: 'irreversible' },
  discard: { tier: 'destructive', confirm: 'irreversible' },
  local_discard_branch: { tier: 'destructive', confirm: 'irreversible' },
  approve: { tier: 'destructive', confirm: 'irreversible' },
  dismiss: { tier: 'write', confirm: null },
  poll_merge: { tier: 'write', confirm: null },
  acknowledge_no_changes: { tier: 'write', confirm: null },
  checkout: { tier: 'write', confirm: null },
  local_restore: { tier: 'write', confirm: null },
  local_bring_back: { tier: 'write', confirm: null },
  refresh_on_base: { tier: 'ai-spawn', confirm: 'costly' },
  resolve_conflicts: { tier: 'ai-spawn', confirm: 'costly' },
  recover_and_retry: { tier: 'ai-spawn', confirm: 'costly' },
  request_changes: { tier: 'ai-spawn', confirm: 'costly' },
  ci_fix: { tier: 'ai-spawn', confirm: 'costly' },
}

const policyOf = (args: Record<string, unknown>) => DECISION_POLICY[args.decision as DeliveryDecision] ?? { tier: 'destructive' as const, confirm: 'irreversible' as const }

const FIELDS = ['packet', 'changes', 'file_diff', 'merge_preview', 'ci', 'local_changes', 'recovery'] as const
type Section = (typeof FIELDS)[number]

/** Decisions served by POST /rails/pr-decision (decision-policy.ts `PR_DECISION_ACTIONS`). */
const PR_DECISION: Partial<Record<DeliveryDecision, string>> = {
  create_pr: 'create-pr', publish: 'publish', merge_local: 'merge-local', discard: 'discard', dismiss: 'dismiss',
  poll_merge: 'poll-merge', reopen: 'reopen', acknowledge_no_changes: 'acknowledge-no-changes', recover_and_retry: 'recover-and-retry',
}
const LOCAL_CHANGES: Partial<Record<DeliveryDecision, string>> = { local_restore: 'restore', local_bring_back: 'bring-back', local_discard_branch: 'discard-branch' }
/** Decisions that start work and answer before it ends (an agent resolves or revises, a run verifies or fixes CI). */
const STARTS_WORK: ReadonlySet<DeliveryDecision> = new Set(['resolve_conflicts', 'refresh_on_base', 'request_changes', 'ci_fix', 'recover_and_retry'])
/** Git/GitHub work that can take minutes (push, PR creation, merge, resolver + verification). */
const LONG: ReadonlySet<DeliveryDecision> = new Set(['create_pr', 'publish', 'reopen', 'merge_local', 'discard', 'refresh_on_base', 'recover_and_retry'])
/** Decisions the person is next for (inbox-worthy). */
const OPEN: ReadonlySet<string> = new Set(['on_review', 'pr_draft', 'pr_ready', 'pr_failed', 'no_changes', 'implementation_failed', 'pr_closed'])

const TERMINAL_HISTORY_CAP = 500
const DIFF_PAGE_LINES = 300
const DIFF_PAGE_CHARS = 12_000
const DIFF_LINE_CHARS = 400
const FILES_DEFAULT = 50

// ── Small helpers ───────────────────────────────────────────────────────────

const str = (value: unknown): string | null => typeof value === 'string' && value ? value : null
/** A file of the OpenSpec record a delivery carries (its change folder, archived change or updated specs). */
const isSpecRecord = (path: unknown) => typeof path === 'string' && /^openspec\//.test(path)
const asRow = (value: unknown): Record<string, any> => value && typeof value === 'object' ? value as Record<string, any> : {}

const projectBase = (project: ProjectRow) => `/projects/${encodeURIComponent(project.id)}`

function projectDb(ctx: V2CallContext, project: ProjectRow): DbInstance {
  const db = ctx.registry.getContext(project.id)?.db
  if (!db) throw new V2ToolError('provider_unavailable', ctx.v2.t('deliveries.error.not_loaded', { project: project.name }), { retryable: true })
  return db
}

/** Short-lived machine probes (not project data): what Accept does per repository path, and CI-loop availability. */
const PROBE_TTL_MS = 60_000
const acceptCache = new Map<string, { at: number; target: AcceptTarget }>()
let ciAvailability: { at: number; value: boolean } | null = null

function rememberAccept(path: string, target: AcceptTarget): void {
  acceptCache.set(path, { at: Date.now(), target })
  if (acceptCache.size > 200) acceptCache.delete(acceptCache.keys().next().value as string)
}

async function acceptTargetFor(path: string): Promise<AcceptTarget | null> {
  const cached = acceptCache.get(path)
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.target
  try {
    const capability = await resolveAcceptCapability({ repoDir: path })
    rememberAccept(path, capability.target)
    return capability.target
  } catch { return null }
}

async function ciAvailable(ctx: V2CallContext, project: ProjectRow): Promise<boolean> {
  if (ciAvailability && Date.now() - ciAvailability.at < PROBE_TTL_MS) return ciAvailability.value
  try {
    const body = await apiCall(ctx, 'GET', `${projectBase(project)}/rails/pr-ci-availability`) as { available?: unknown }
    ciAvailability = { at: Date.now(), value: body?.available === true }
  } catch { return false }
  return ciAvailability.value
}

/** Test-only: forget the machine probes. */
export function __resetDeliveryProbes(): void {
  acceptCache.clear()
  ciAvailability = null
}

interface MergePreviewRow { deliveryId: string; status: MergePreviewSummary['status']; conflictFiles?: string[]; conflictFileCount: number; baseAdvancedBy: number | null; siblings?: unknown[]; baseRef?: string; reason?: string | null }

/** Merge previews of the project's pending deliveries (read-only Git, cached by commit sha server-side). */
async function mergePreviews(ctx: V2CallContext, project: ProjectRow, deliveryId?: string): Promise<Map<string, MergePreviewRow>> {
  try {
    const query = deliveryId ? `?deliveryId=${encodeURIComponent(deliveryId)}` : ''
    const body = await apiCall(ctx, 'GET', `${projectBase(project)}/rails/merge-preview${query}`) as { previews?: MergePreviewRow[] }
    return new Map((body?.previews ?? []).map((preview) => [preview.deliveryId, preview]))
  } catch { return new Map() }
}

interface BaseDriftRow { repositoryId: string | null; drift: { baseBranch: string; baseCommit: string; deliveryCommit: string; commits: number | null; baseFileCount: number; overlappingFiles: string[]; overlapCount: number; overlap: boolean } }

/** The repositories whose integration branch moved since the delivery was verified; only an `overlap` one stops a local merge (none for a delivery that is not awaiting a local merge). */
async function baseDrift(ctx: V2CallContext, project: ProjectRow, row: RailPrDeliveryRow): Promise<BaseDriftRow[]> {
  if (row.decision !== 'on_review' || row.pr_url) return []
  try {
    const body = await apiCall(ctx, 'GET', `${projectBase(project)}/rails/base-drift?deliveryId=${encodeURIComponent(row.id)}`) as { repositories?: BaseDriftRow[] }
    return (Array.isArray(body?.repositories) ? body.repositories : []).filter((entry) => entry?.drift && typeof entry.drift.baseBranch === 'string')
  } catch { return [] }
}

/** The refusal of a merge on a moved base: why, and the two ways on (in `state.offers`). */
function baseMoved(ctx: V2CallContext, state: DecisionState, base: string): V2ToolError {
  return new V2ToolError('held', ctx.v2.t('deliveries.error.base_moved', { base }), { state, reason: 'base_moved' })
}

const mergesUnverified = (args: Record<string, unknown>): boolean => optionsOf(args).mergeUnverified === true

const summaryOf = (preview: MergePreviewRow | undefined): MergePreviewSummary | null => preview
  ? { status: preview.status, conflictFileCount: preview.conflictFileCount, siblingConflictCount: preview.siblings?.length ?? 0, baseAdvancedBy: preview.baseAdvancedBy }
  : null

// ── Loading a delivery and its decision state ───────────────────────────────

interface Loaded {
  project: ProjectRow
  db: DbInstance
  row: RailPrDeliveryRow
  snap: PrDeliverySnapshot
  ref: Ref
  /** One repository of a multi-repository delivery (a child ref or `options.repositoryId`). */
  repositoryId: string | null
}

function loadDelivery(ctx: V2CallContext, args: Record<string, unknown>): Loaded {
  const target = ctx.v2.target(args, 'delivery')
  const project = target.project!
  const db = projectDb(ctx, project)
  let row = getPrDelivery(db, target.id)
  const notFound = () => new V2ToolError('not_found', ctx.v2.t('deliveries.error.not_found', { ref: target.ref }), {
    next: [{ tool: 'specrails_deliveries', args: { action: 'list', project: project.slug }, why: 'Deliveries of this project.' }],
  })
  if (!row) throw notFound()
  let repositoryId = str(optionsOf(args).repositoryId)
  if (row.parent_delivery_id) {
    repositoryId = repositoryId ?? row.repository_id ?? null
    row = getPrDelivery(db, row.parent_delivery_id)
    if (!row) throw notFound()
  }
  return { project, db, row, snap: toPrDeliverySnapshot(row), ref: formatRef('delivery', row.id, project.slug), repositoryId }
}

interface FactsHints {
  /** Whether the base moved since the verification; read when absent (a list page passes false: one Git read per delivery is too many). */
  baseMoved?: boolean
  previews?: Map<string, MergePreviewRow>
  accept?: AcceptTarget | null
}

async function factsOf(ctx: V2CallContext, l: Pick<Loaded, 'project' | 'db' | 'row' | 'snap'>, hints: FactsHints = {}): Promise<DeliveryStateFacts> {
  const { row, snap, db, project } = l
  const active = getActivePrDeliveryByRail(db, row.rail_index)?.id === row.id
  let railTicketIds: number[] = []
  // The launch route's own rule: a delivery that released its rail is revised on its frozen spec set.
  try { railTicketIds = revisionLaunchTicketIds(getRail(db, row.rail_index).ticketIds, active ? snap : null, row.id) } catch { /* no rail: no revision */ }
  const prOpen = (row.decision === 'pr_draft' || row.decision === 'pr_ready')
  const ci = prOpen && await ciAvailable(ctx, project)
    ? { ...row, operation: row.operation ?? null, repositories: row.execution_manifest ? listRepositoryDeliveries(db, row.id) : null }
    : null
  const previews = hints.previews ?? (OPEN.has(row.decision) ? await mergePreviews(ctx, project, row.id) : new Map())
  return {
    snap,
    active,
    railTicketIds,
    ci,
    mergePreview: summaryOf(previews.get(row.id)),
    accept: hints.accept !== undefined ? hints.accept : await acceptTargetFor(project.path),
    since: row.on_review_at ?? row.updated_at ?? null,
    baseMoved: hints.baseMoved ?? (await baseDrift(ctx, project, row)).some((entry) => entry.drift.overlap),
  }
}

async function stateOf(ctx: V2CallContext, l: Loaded, hints: FactsHints = {}, cost?: DecisionState['cost']): Promise<DecisionState> {
  const input = projectDeliveryState(l.ref, await factsOf(ctx, l, hints))
  return ctx.v2.state(cost ? { ...input, cost } : input)
}

const DECISION_LABEL_KEY = (decision: string) =>
  ['request_changes', 'checkout', 'refresh_on_base', 'resolve_conflicts', 'local_restore', 'local_bring_back', 'local_discard_branch', 'approve'].includes(decision)
    ? `deliveries.offer.${decision}` : `core.offer.delivery.${decision}`

function titleOf(row: RailPrDeliveryRow): string {
  const specs = readSpecSnapshot(row.spec_snapshot) ?? []
  const first = specs.find((spec) => spec.title)?.title
  const ids = (() => { try { return (JSON.parse(row.ticket_ids) as number[]) } catch { return [] } })()
  const base = first ?? (ids.length ? `Spec #${ids[0]}` : row.loop_name)
  return neutralize(ids.length > 1 ? `${base} (+${ids.length - 1})` : base)
}

function specRefs(project: ProjectRow, snap: PrDeliverySnapshot): Ref[] {
  return snap.ticketIds.map((id) => formatRef('spec', id, project.slug))
}

function refsOf(l: Pick<Loaded, 'project' | 'snap' | 'ref'>): Record<string, Ref> {
  const refs: Record<string, Ref> = { delivery: l.ref }
  for (const id of l.snap.ticketIds.slice(0, 10)) refs[`spec.${id}`] = formatRef('spec', id, l.project.slug)
  for (const id of l.snap.runIds.slice(0, 10)) refs[`run.${id}`] = formatRef('run', id, l.project.slug)
  return refs
}

// ── list ────────────────────────────────────────────────────────────────────

interface Candidate { project: ProjectRow; db: DbInstance; row: RailPrDeliveryRow }

function listFilter(args: Record<string, unknown>) {
  const filter = args.filter && typeof args.filter === 'object' && !Array.isArray(args.filter) ? args.filter as Record<string, unknown> : {}
  const decisions = Array.isArray(filter.decision) ? filter.decision.filter((d): d is string => typeof d === 'string')
    : typeof filter.decision === 'string' ? [filter.decision] : []
  const specRaw = filter.spec
  const parsedSpec = typeof specRaw === 'string' ? parseRef(specRaw) : null
  const spec = typeof specRaw === 'number' ? specRaw
    : parsedSpec?.kind === 'spec' ? Number(parsedSpec.id)
      : typeof specRaw === 'string' && /^#?\d+$/.test(specRaw) ? Number(specRaw.replace('#', '')) : null
  const since = typeof filter.since === 'string' && !Number.isNaN(Date.parse(filter.since)) ? new Date(filter.since).toISOString() : null
  const pending = filter.pending === true
  return { decisions, spec, since, pending, key: shortHash({ decisions, spec, since, pending }) }
}

function rank(row: RailPrDeliveryRow): number {
  if (OPEN.has(row.decision)) return 0
  if (row.decision === 'building') return 1
  return 2
}

async function listDeliveries(ctx: V2CallContext, args: Record<string, unknown>) {
  const scoped = present(args.project) || !!ctx.requestProjectId || !!ctx.sessionState?.activeProjectId
  const projects: Array<{ project: ProjectRow; db: DbInstance }> = scoped
    ? (() => { const project = ctx.v2.project(args); return [{ project, db: projectDb(ctx, project) }] })()
    : ctx.registry.listContexts().filter((c) => c.db).map((c) => ({ project: ctx.v2.projects().find((row) => row.id === c.project.id) ?? c.project as unknown as ProjectRow, db: c.db }))
  const filter = listFilter(args)
  const candidates: Candidate[] = []
  for (const { project, db } of projects) {
    const rows = [...listActivePrDeliveries(db), ...(filter.pending ? [] : listTerminalPrDeliveries(db).slice(0, TERMINAL_HISTORY_CAP))]
    for (const row of rows) {
      if (filter.pending && !OPEN.has(row.decision)) continue
      if (filter.decisions.length && !filter.decisions.includes(row.decision) && !filter.decisions.includes(statusFromDelivery(row.decision))) continue
      if (filter.since && (row.updated_at ?? '') < filter.since) continue
      if (filter.spec !== null) {
        let ids: unknown[] = []
        try { ids = JSON.parse(row.ticket_ids) as unknown[] } catch { /* none */ }
        if (!ids.includes(filter.spec)) continue
      }
      candidates.push({ project, db, row })
    }
  }
  candidates.sort((a, b) => rank(a.row) - rank(b.row) || (b.row.updated_at ?? '').localeCompare(a.row.updated_at ?? ''))
  const pending = candidates.filter((c) => OPEN.has(c.row.decision)).length
  const { items, page, base } = pageOf(candidates, { cursor: args.cursor, limit: args.limit, key: filter.key, defaultLimit: 25 })

  // One merge-preview read and one accept probe per project on the page.
  const previews = new Map<string, Map<string, MergePreviewRow>>()
  for (const c of items) {
    if (!previews.has(c.project.id)) previews.set(c.project.id, items.some((i) => i.project.id === c.project.id && OPEN.has(i.row.decision)) ? await mergePreviews(ctx, c.project) : new Map())
  }
  const out = []
  for (const c of items) {
    const snap = toPrDeliverySnapshot(c.row)
    const loaded: Loaded = { project: c.project, db: c.db, row: c.row, snap, ref: formatRef('delivery', c.row.id, c.project.slug), repositoryId: null }
    const terminal = rank(c.row) === 2
    const state = await stateOf(ctx, loaded, { previews: previews.get(c.project.id), baseMoved: false, ...(terminal ? { accept: null } : {}) })
    out.push({
      ref: loaded.ref,
      title: titleOf(c.row),
      specs: specRefs(c.project, snap),
      decision: c.row.decision,
      status: state.status,
      label: state.label,
      needsYou: OPEN.has(c.row.decision) && state.offers.length > 0,
      ...(state.recommended ? { recommended: state.recommended } : {}),
      offers: state.offers.map((offer) => offer.id),
      ...(snap.prUrl ? { prUrl: snap.prUrl } : {}),
      ...(snap.riskSummary ? { risks: { high: snap.riskSummary.highCount, medium: snap.riskSummary.mediumCount } } : {}),
      ...(c.row.implementation_outcome ? { outcome: c.row.implementation_outcome } : {}),
      createdAt: c.row.created_at,
      updatedAt: c.row.updated_at,
      version: state.version,
    })
  }
  return result({ items: out }, {
    summary: candidates.length ? ctx.v2.t('deliveries.summary.list', { count: candidates.length, pending }) : ctx.v2.t('deliveries.summary.list_empty'),
    page, pageBase: base,
    untrusted: untrusted('/data/items/*/title'),
  })
}

// ── get ─────────────────────────────────────────────────────────────────────

interface PacketResponse { packet?: Record<string, any>; acceptCapability?: { target?: AcceptTarget } }

async function readPacket(ctx: V2CallContext, l: Loaded): Promise<PacketResponse | null> {
  const query = l.repositoryId ? `?repositoryId=${encodeURIComponent(l.repositoryId)}` : ''
  try {
    return await apiCall(ctx, 'GET', `${projectBase(l.project)}/rails/pr-deliveries/${encodeURIComponent(l.row.id)}/packet${query}`) as PacketResponse
  } catch (err) {
    if (err instanceof McpApiError && (err.status === 404 || err.status >= 500)) return null
    throw err
  }
}

const EVIDENCE_LEVELS = new Set(['full', 'qualified', 'stacked', 'unverified'])
const evidenceFlags = (value: unknown): string[] => (Array.isArray(value) ? value : []).filter((flag): flag is string => typeof flag === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(flag)).slice(0, 8)

/** The packet's evidence strength in one line; null when the delivery's runs recorded none. */
function evidenceSummary(strength: Record<string, any> | null | undefined) {
  if (!strength || typeof strength !== 'object' || !EVIDENCE_LEVELS.has(strength.level)) return null
  return { level: strength.level as string, statement: clip(typeof strength.statement === 'string' ? strength.statement : null, 700), relaxations: evidenceFlags(strength.relaxations), stacked: strength.stacked === true, ...(strength.baseMovedMerge === true ? { baseMovedMerge: true } : {}) }
}

/** The same with each relaxation's specifics (the commands, the findings) and the facts that are not relaxations. */
function evidenceDetail(strength: Record<string, any> | null | undefined) {
  const summary = evidenceSummary(strength)
  if (!summary) return null
  return {
    ...summary,
    lines: (Array.isArray(strength!.lines) ? strength!.lines : []).slice(0, 8).map((line: Record<string, any>) => ({ flag: evidenceFlags([line?.flag])[0] ?? null, text: clip(typeof line?.text === 'string' ? line.text : null, 400), ...(Array.isArray(line?.items) && line.items.length ? { items: clipDeep(line.items, 300, 8) } : {}) })),
    notes: clipDeep(Array.isArray(strength!.notes) ? strength!.notes : [], 200, 5),
  }
}

/** The proof lines a reviewer decides on: what changed, and what ran. */
const REVIEW_CHECKS = new Set(['filesChanged', 'testFilesChanged', 'noTestFilesChanged', 'hostCommandPassed', 'hostStaticCheckPassed', 'hostCommandFailed',
  'acceptanceCheckPassed', 'acceptanceCheckFailed', 'verificationPassed', 'verificationFailed', 'noVerificationReported'].map((code) => `proof.${code}`))

/** One packet line as a code and its values, without its family prefix. */
const reviewFact = (item: Record<string, any>) => ({ code: String(item.code).replace(/^(proof|watch)\./, ''), ...(item.values ? { values: clipDeep(item.values, 160) } : {}) })

/** The decision-ready review block every `get` carries (summary view). */
function reviewSummary(packet: Record<string, any> | null | undefined) {
  if (!packet) return null
  const look = packet.whatToLookAt ?? null
  const proof: Array<Record<string, any>> = Array.isArray(packet.proof) ? packet.proof : []
  const verification = proof.filter((item) => typeof item.code === 'string' && /^proof\.(verification|noVerification|testFiles|noTestFiles|filesChanged)/.test(item.code))
    .map((item) => item.values ? `${item.code.slice(6)} ${Object.values(item.values).join('/')}` : item.code.slice(6))
  return {
    headline: packet.headlineCode,
    variant: packet.variant,
    counts: { succeeded: packet.succeededCount, failed: packet.failedCount, total: packet.totalCount },
    whatChanged: (Array.isArray(packet.sections) ? packet.sections : []).slice(0, 5).map((section: Record<string, any>) => ({
      spec: section.ticketId, text: clip(section.whatChanged ?? section.solution ?? section.title ?? null, 300),
    })),
    verification,
    // The same facts as data, for a client that writes its own sentences (Companion), with the commands the host ran itself.
    checks: proof.filter((item) => typeof item.code === 'string' && REVIEW_CHECKS.has(item.code)).slice(0, 12).map(reviewFact),
    watch: (Array.isArray(packet.watchOut) ? packet.watchOut : []).slice(0, 6).map(reviewFact),
    risks: packet.riskSummary ? { high: packet.riskSummary.highCount, medium: packet.riskSummary.mediumCount, low: packet.riskSummary.lowCount, top: clipDeep(packet.riskSummary.top, 240) } : null,
    humanChecks: (look?.humanChecks?.length ?? 0) + (Array.isArray(packet.needsHumanEyes) ? packet.needsHumanEyes.length : 0),
    reviewNotesNotActedOn: look?.reviewNotes?.length ?? 0,
    watchOut: (Array.isArray(packet.watchOut) ? packet.watchOut : []).map((item: Record<string, any>) => item.code).slice(0, 6),
    // What the delivery rests on, on every read: the full verification, or the relaxations behind it (`stacked`: several at once).
    evidence: evidenceSummary(packet.evidenceStrength),
    confidence: packet.confidence?.overall ?? null,
    costUsd: packet.cost?.totalUsd ?? null,
    versions: Array.isArray(packet.versions) ? packet.versions.length : 1,
  }
}

function packetDetail(project: ProjectRow, packet: Record<string, any>) {
  const look = packet.whatToLookAt ?? {}
  const proofItem = (item: Record<string, any>) => ({ tier: item.tier, code: item.code, ...(item.values ? { values: item.values } : {}), ...(item.rawExcerpt ? { excerpt: clip(item.rawExcerpt, 600) } : {}) })
  return {
    sections: (packet.sections ?? []).slice(0, 10).map((s: Record<string, any>) => ({
      spec: formatRef('spec', s.ticketId, project.slug), title: s.title, problem: clip(s.problem, 800), solution: clip(s.solution, 800),
      whatChanged: clip(s.whatChanged, 1500), whyChanged: clip(s.whyChanged, 800), outcome: s.implementationOutcome, delivery: s.deliveryOutcome,
      ...(s.churn ? { churn: { files: s.churn.filesTouched, added: s.churn.addedLines, removed: s.churn.removedLines } } : {}),
    })),
    verification: (packet.proof ?? []).slice(0, 20).map(proofItem),
    watchOut: (packet.watchOut ?? []).slice(0, 10).map(proofItem),
    evidence: evidenceDetail(packet.evidenceStrength),
    risks: clipDeep(look.risks ?? [], 400, 15),
    humanChecks: [...(look.humanChecks ?? []), ...(packet.needsHumanEyes ?? [])].slice(0, 15).map((item: Record<string, any>) => clipDeep(item, 400)),
    reviewNotesNotActedOn: clipDeep(look.reviewNotes ?? [], 400, 15),
    untested: clipDeep(look.untested ?? [], 300, 10),
    behaviourChanges: clipDeep(look.behaviourChanges ?? [], 300, 10),
    invariantsTouched: clipDeep(look.invariantsTouched ?? [], 300, 10),
    divergences: clipDeep(look.divergences ?? [], 300, 10),
    confidence: packet.confidence ? { overall: packet.confidence.overall, aspects: packet.confidence.aspects, flags: clipDeep(packet.confidence.flags, 200, 8) } : null,
    requirements: packet.requirementsDemonstrated ?? null,
    followUpReport: clipDeep(packet.followUpReport, 300, 15),
    addendaReport: clipDeep(packet.specAddendaReport, 300, 15),
    drift: packet.driftNudges ?? [],
    cost: packet.cost,
    versions: (packet.versions ?? []).map((v: Record<string, any>) => ({
      ref: formatRef('delivery', v.prDeliveryId, project.slug), version: v.version, note: clip(v.revisionNote, 300), decision: v.decision, current: v.current,
    })),
  }
}

/** `options.source`: `delivery` (the assembled branch, default) or `ticket:<id>` (one spec's branch). */
const changesPath = (l: Loaded, args: Record<string, unknown>, file?: { path: string; full: boolean }) => {
  const query = new URLSearchParams()
  if (l.repositoryId) query.set('repositoryId', l.repositoryId)
  const source = str(optionsOf(args).source)
  if (source) query.set('source', source)
  if (file) { query.set('path', file.path); if (file.full) query.set('full', '1') }
  const qs = query.toString()
  return `${projectBase(l.project)}/rails/pr-deliveries/${encodeURIComponent(l.row.id)}/changes${file ? '/file' : ''}${qs ? `?${qs}` : ''}`
}

async function readChanges(ctx: V2CallContext, l: Loaded, args: Record<string, unknown>, paged: boolean) {
  // A delivery across several repositories: every repository's change, each file under its
  // repository's name (one repository with options.repositoryId or a child ref).
  const manifest = l.snap.executionManifest as { selectedRepositoryIds?: string[]; repositories?: Array<{ repositoryId: string; name: string }> } | null | undefined
  if (!l.repositoryId && (manifest?.selectedRepositoryIds?.length ?? 0) > 1) return readGroupChanges(ctx, l, args, paged, manifest!)
  const body = await apiCall(ctx, 'GET', changesPath(l, args)) as { changes?: Record<string, any> }
  const changes = body?.changes ?? {}
  if (!changes.available) return { data: { available: false, reason: changes.reason ?? null, annotations: clipDeep(changes.annotations ?? [], 400, 20) }, page: undefined }
  const files: Array<Record<string, any>> = changes.files ?? []
  const key = `changes:${l.row.id}`
  const { items, page } = pageOf(files, { cursor: paged ? args.cursor : undefined, limit: args.limit, key, defaultLimit: FILES_DEFAULT })
  return {
    data: {
      available: true, base: changes.base, head: changes.head, headSha: changes.headSha, totals: changes.totals, truncated: changes.truncated,
      files: items.map((f) => ({ path: f.path, ...(f.oldPath ? { oldPath: f.oldPath } : {}), status: f.status, add: f.additions, del: f.deletions, ...(f.binary ? { binary: true } : {}), ...(isSpecRecord(f.path) ? { specRecord: true } : {}) })),
      // OpenSpec's change folder and spec updates travel with every delivery on purpose (the project's record of
      // what changed and why); reviewers should not mistake them for stray files.
      ...(items.some((f) => isSpecRecord(f.path)) ? { specRecords: 'openspec/ files are the expected record of this change, not stray artifacts.' } : {}),
      annotations: clipDeep((changes.annotations ?? []).map((a: Record<string, any>) => ({ source: a.source, severity: a.severity, text: a.text, at: a.location ? `${a.location.path}${a.location.line ? `:${a.location.line}` : ''}` : null })), 400, 20),
    },
    page: { ...page, cursor: page.cursor ? encodeCursor({ offset: decodeCursor(page.cursor)!.offset, path: '/data/changes/files', key }) : null },
  }
}

async function readGroupChanges(ctx: V2CallContext, l: Loaded, args: Record<string, unknown>, paged: boolean, manifest: { selectedRepositoryIds?: string[]; repositories?: Array<{ repositoryId: string; name: string }> }) {
  const parts = await Promise.all((manifest.selectedRepositoryIds ?? []).map(async (repositoryId) => {
    const name = manifest.repositories?.find((repo) => repo.repositoryId === repositoryId)?.name ?? repositoryId
    const body = await apiCall(ctx, 'GET', changesPath({ ...l, repositoryId }, args)).catch(() => null) as { changes?: Record<string, any> } | null
    return { repositoryId, name, changes: body?.changes ?? { available: false, reason: 'unavailable' } }
  }))
  const files = parts.flatMap(({ name, changes }) => (changes.available ? changes.files ?? [] : []).map((f: Record<string, any>) => ({ ...f, path: `${name}/${f.path}`, ...(f.oldPath ? { oldPath: `${name}/${f.oldPath}` } : {}) })))
  const key = `changes:${l.row.id}:all`
  const { items, page } = pageOf(files, { cursor: paged ? args.cursor : undefined, limit: args.limit, key, defaultLimit: FILES_DEFAULT })
  const sum = (field: string) => parts.reduce((total, { changes }) => total + (changes.available ? Number(changes.totals?.[field] ?? 0) : 0), 0)
  return {
    data: {
      available: parts.some(({ changes }) => changes.available),
      totals: { files: files.length, additions: sum('additions'), deletions: sum('deletions') },
      repositories: parts.map(({ repositoryId, name, changes }) => ({ repositoryId, name, available: Boolean(changes.available), ...(changes.available ? { base: changes.base, head: changes.head, totals: changes.totals } : { reason: changes.reason ?? null }) })),
      files: items.map((f) => ({ path: f.path, ...(f.oldPath ? { oldPath: f.oldPath } : {}), status: f.status, add: f.additions, del: f.deletions, ...(f.binary ? { binary: true } : {}) })),
      note: 'Paths start with the repository name; options.repositoryId (or file_diff with it) opens one repository.',
    },
    page: { ...page, cursor: page.cursor ? encodeCursor({ offset: decodeCursor(page.cursor)!.offset, path: '/data/changes/files', key }) : null },
  }
}

interface DiffLine { type: 'context' | 'add' | 'delete'; text: string; oldNo: number | null; newNo: number | null; noNewline?: boolean }
interface DiffHunk { header: string; lines: DiffLine[] }

/**
 * One page of a file diff, by line: hunks are rendered as unified text (`+`,
 * `-`, ` ` prefixes), at most DIFF_PAGE_LINES lines / DIFF_PAGE_CHARS chars.
 * The server caps a diff at 4,000 lines unless asked for `full`; a page past
 * that cap asks for the full diff.
 */
/** Inline diffs budget: a review of a small change reads every file in the same call. */
const INLINE_DIFF_FILES = 4
const INLINE_DIFF_CHARS = 4_000

/**
 * The diffs of a small change's code files (not binaries, not the OpenSpec record), smallest first, while they fit
 * the budget. `diffsComplete` says whether every reviewable file is there; the rest stays one file_diff away.
 */
async function inlineDiffs(ctx: V2CallContext, l: Loaded, args: Record<string, unknown>, files: Array<Record<string, any>>) {
  const reviewable = files.filter((f) => !f.binary && !f.specRecord && typeof f.path === 'string')
  if (!reviewable.length) return null
  const ordered = [...reviewable].sort((a, b) => ((a.add ?? 0) + (a.del ?? 0)) - ((b.add ?? 0) + (b.del ?? 0))).slice(0, INLINE_DIFF_FILES)
  const fetched = await Promise.all(ordered.map(async (f) => {
    try {
      const diff = (await apiCall(ctx, 'GET', changesPath(l, args, { path: String(f.path), full: false })) as { diff?: Record<string, any> }).diff ?? {}
      if (diff.truncated) return null
      const text = (diff.hunks ?? []).map((hunk: DiffHunk) => [hunk.header, ...hunk.lines.map((line) => `${line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' '}${reveal(clip(line.text, DIFF_LINE_CHARS) ?? '')}`)].join('\n')).join('\n')
      return { path: String(f.path), diff: text }
    } catch { return null }
  }))
  const diffs: Array<{ path: string; diff: string }> = []
  let chars = 0
  for (const item of fetched) {
    if (!item || chars + item.diff.length > INLINE_DIFF_CHARS) continue
    diffs.push(item)
    chars += item.diff.length
  }
  if (!diffs.length) return null
  return { diffs, diffsComplete: diffs.length === reviewable.length }
}

async function readFileDiff(ctx: V2CallContext, l: Loaded, args: Record<string, unknown>) {
  // `options.path` is what agents reach for next to options.repositoryId; the field is `path`.
  const filePath = str(args.path) ?? str(optionsOf(args).path)
  if (!filePath) throw new V2ToolError('invalid_input', ctx.v2.t('deliveries.error.path_required'))
  const key = `diff:${shortHash({ id: l.row.id, path: filePath, repo: l.repositoryId })}`
  const offset = decodeCursor(args.cursor, key)?.offset ?? 0
  const fetchDiff = async (full: boolean) => (await apiCall(ctx, 'GET', changesPath(l, args, { path: filePath, full })) as { diff?: Record<string, any> }).diff ?? {}
  let diff = await fetchDiff(false)
  const count = (d: Record<string, any>) => (d.hunks ?? []).reduce((sum: number, h: DiffHunk) => sum + h.lines.length, 0)
  if (diff.truncated && offset + DIFF_PAGE_LINES > count(diff)) diff = await fetchDiff(true)
  const hunks: DiffHunk[] = diff.hunks ?? []
  const total = count(diff)
  const out: Array<{ header: string; text: string }> = []
  let index = 0, taken = 0, chars = 0
  for (const hunk of hunks) {
    const lines: string[] = []
    for (const line of hunk.lines) {
      if (index++ < offset) continue
      if (taken >= DIFF_PAGE_LINES || chars >= DIFF_PAGE_CHARS) break
      const prefix = line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' '
      const text = `${prefix}${reveal(clip(line.text, DIFF_LINE_CHARS) ?? '')}${line.noNewline ? ' ⏎̸' : ''}`
      lines.push(text)
      taken++
      chars += text.length + 1
    }
    if (lines.length) out.push({ header: hunk.header, text: lines.join('\n') })
    if (taken >= DIFF_PAGE_LINES || chars >= DIFF_PAGE_CHARS) break
  }
  const end = offset + taken
  const more = end < total || (diff.truncated === true && end >= total && taken > 0)
  return {
    data: {
      path: diff.path ?? filePath, ...(diff.oldPath ? { oldPath: diff.oldPath } : {}), status: diff.status, binary: diff.binary === true,
      lines: { from: total ? offset + 1 : 0, to: end, total: diff.totalLines ?? total }, hunks: out,
    },
    page: { cursor: more ? encodeCursor({ offset: end, path: '/data/file_diff/hunks', key }) : null, total: diff.totalLines ?? total, truncated: more },
  }
}

async function readCi(ctx: V2CallContext, l: Loaded) {
  const available = await ciAvailable(ctx, l.project)
  try {
    const body = await apiCall(ctx, 'GET', `${projectBase(l.project)}/rails/pr-ci-status?deliveryId=${encodeURIComponent(l.row.id)}`) as { prs?: unknown[] }
    return { fixAvailable: available, prs: clipDeep(body?.prs ?? [], 300, 30) }
  } catch (err) {
    return { fixAvailable: available, prs: [], error: err instanceof Error ? clip(err.message, 200) : 'unavailable' }
  }
}

/** The review packet's conflict recovery: whether it can start (target) and the last attempt's phase. */
async function recoveryStatus(ctx: V2CallContext, l: Loaded): Promise<Record<string, any>> {
  return asRow(await apiCall(ctx, 'GET', `${projectBase(l.project)}/pr-deliveries/${encodeURIComponent(l.row.id)}/conflict-recovery`))
}

async function readRecovery(ctx: V2CallContext, l: Loaded) {
  try {
    const status = await recoveryStatus(ctx, l)
    const attempt = status.attempt && typeof status.attempt === 'object' ? status.attempt as Record<string, unknown> : null
    return {
      canStart: Boolean(status.target) && !(attempt && (attempt.phase === 'resolving' || attempt.phase === 'verifying')),
      conflictFiles: clipDeep(Array.isArray(status.conflictFiles) ? status.conflictFiles : [], 300, 50),
      attempt: attempt ? {
        phase: attempt.phase,
        ...(typeof attempt.verificationRunId === 'string' ? { run: formatRef('run', attempt.verificationRunId, l.project.slug) } : {}),
        unresolvedPaths: clipDeep(Array.isArray(attempt.unresolvedPaths) ? attempt.unresolvedPaths : [], 300, 50),
        ...(typeof attempt.failureReason === 'string' ? { failureReason: clip(attempt.failureReason, 400) } : {}),
      } : null,
    }
  } catch (err) {
    return { canStart: false, conflictFiles: [], attempt: null, error: err instanceof Error ? clip(err.message, 200) : 'unavailable' }
  }
}

async function getDelivery(ctx: V2CallContext, args: Record<string, unknown>) {
  const l = loadDelivery(ctx, args)
  const fields = new Set<Section>(resolveFields(args, FIELDS))
  if (str(args.path) ?? str(optionsOf(args).path)) fields.add('file_diff')
  const warnings: string[] = []
  const packetResponse = await readPacket(ctx, l)
  const packet = packetResponse?.packet ?? null
  if (!packet) warnings.push(ctx.v2.t('deliveries.warning.packet_unavailable'))
  const accept = packetResponse?.acceptCapability?.target
  if (accept) rememberAccept(l.project.path, accept)
  const previews = OPEN.has(l.row.decision) ? await mergePreviews(ctx, l.project, l.row.id) : new Map<string, MergePreviewRow>()
  const cost = typeof packet?.cost?.totalUsd === 'number' ? { spentUsd: packet.cost.totalUsd, estimated: packet.cost.estimated === true } : undefined
  const drift = await baseDrift(ctx, l.project, l.row)
  const state = await stateOf(ctx, l, { previews, baseMoved: drift.some((entry) => entry.drift.overlap), ...(accept ? { accept } : {}) }, cost)
  const { snap } = l
  const specs = readSpecSnapshot(l.row.spec_snapshot) ?? []
  const preview = previews.get(l.row.id)
  const data: Record<string, unknown> = {
    ref: l.ref,
    title: titleOf(l.row),
    specs: snap.ticketIds.map((id) => ({ ref: formatRef('spec', id, l.project.slug), title: specs.find((s) => s.ticketId === id)?.title ?? null })),
    decision: snap.decision,
    ...(snap.statusCode ? { statusCode: snap.statusCode } : {}),
    ...(snap.statusDetail ? { statusDetail: clip(snap.statusDetail, 400) } : {}),
    rail: snap.railIndex,
    loop: snap.loopName,
    base: snap.baseBranch,
    ...(snap.branch ? { branch: snap.branch } : {}),
    ...(snap.prUrl ? { prUrl: snap.prUrl, prState: snap.prState } : {}),
    ...(accept ? { accept } : {}),
    ...(l.row.revision_note ? { revisionNote: clip(l.row.revision_note, 400) } : {}),
    ...(l.repositoryId ? { repositoryId: l.repositoryId } : {}),
    ...(snap.executionManifest ? { repositories: (snap.repositoryDeliveries ?? []).map((r) => clipDeep({ id: r.repositoryId, decision: r.decision, prUrl: r.prUrl, branch: r.branch }, 200)) } : {}),
    review: reviewSummary(packet),
    mergePreview: summaryOf(preview),
    // The integration branch moved since the verification: with `overlap` (files this change touches too) a local merge is refused; without, it goes ahead with a note.
    ...(drift.length ? { baseMoved: drift.slice(0, 5).map((entry) => clipDeep({ ...(entry.repositoryId ? { repositoryId: entry.repositoryId } : {}), ...entry.drift }, 200, 10)) } : {}),
    updatedAt: snap.updatedAt,
  }
  let page
  if (fields.has('packet') && packet) data.packet = packetDetail(l.project, packet)
  if (fields.has('changes')) {
    const changes = await readChanges(ctx, l, args, !fields.has('file_diff'))
    data.changes = changes.data
    if (changes.page && !fields.has('file_diff')) page = changes.page
    // A small change comes with its diffs: reviewing it no longer takes one call per file.
    if (!fields.has('file_diff') && !args.cursor) {
      const diffs = await inlineDiffs(ctx, l, args, (changes.data as { files?: Array<Record<string, any>> }).files ?? [])
      if (diffs) Object.assign(data.changes as Record<string, unknown>, diffs)
    }
  }
  if (fields.has('file_diff')) {
    const diff = await readFileDiff(ctx, l, args)
    data.file_diff = diff.data
    page = diff.page
  }
  if (fields.has('merge_preview')) data.merge_preview = preview ? clipDeep(preview, 200, 30) : null
  if (fields.has('ci')) data.ci = await readCi(ctx, l)
  if (fields.has('local_changes')) data.local_changes = snap.localStash ? clipDeep(snap.localStash, 200, 50) : null
  if (fields.has('recovery')) data.recovery = await readRecovery(ctx, l)
  const recommended = state.offers.find((offer) => offer.id === state.recommended)
  return result(data, {
    summary: [
      ctx.v2.t('deliveries.summary.get', { title: data.title as string, status: state.label }),
      ...(recommended ? [ctx.v2.t('deliveries.summary.recommended', { offer: recommended.label })] : []),
    ].join(' '),
    refs: refsOf(l),
    state,
    ...(page ? { page } : {}),
    ...(warnings.length ? { warnings } : {}),
    untrusted: untrusted('/data/title', '/data/specs', '/data/statusDetail', '/data/revisionNote', '/data/review', '/data/packet',
      '/data/changes/files', '/data/changes/annotations', '/data/changes/diffs', '/data/file_diff/path', '/data/file_diff/oldPath', '/data/file_diff/hunks', '/data/ci', '/data/local_changes', '/data/merge_preview', '/data/baseMoved', '/data/recovery/conflictFiles', '/data/recovery/unresolvedPaths', '/data/recovery/failureReason'),
  })
}

// ── decide ──────────────────────────────────────────────────────────────────

interface DecisionContext { l: Loaded; state: DecisionState; decision: Exclude<DeliveryDecision, 'approve'>; accept: AcceptTarget | null }

/** The current state and the legal decision this call names (`approve` resolved); `held` when it is not legal now. */
async function decisionContext(ctx: V2CallContext, args: Record<string, unknown>): Promise<DecisionContext> {
  const l = loadDelivery(ctx, args)
  const requested = args.decision as DeliveryDecision
  if (!(DELIVERY_DECISIONS as readonly string[]).includes(requested)) {
    throw new V2ToolError('invalid_input', ctx.v2.t('deliveries.error.unknown_decision', { decision: String(requested), decisions: DELIVERY_DECISIONS.join(', ') }))
  }
  if (requested === 'request_changes' && !str(args.note)?.trim()) throw new V2ToolError('invalid_input', ctx.v2.t('deliveries.error.note_required'))
  const accept = await acceptTargetFor(l.project.path)
  const state = await stateOf(ctx, l, { accept })
  const has = (id: string) => state.offers.some((offer) => offer.id === `decide.${id}`)
  let decision: DecisionContext['decision']
  if (requested === 'approve') {
    const preferred = accept === 'create-pr' ? ['create_pr', 'merge_local'] as const : ['merge_local', 'create_pr'] as const
    const recommended = state.recommended?.replace(/^decide\./, '')
    decision = recommended === 'create_pr' || recommended === 'merge_local' ? recommended : preferred.find(has) ?? preferred[0]
  } else decision = requested
  if (!has(decision)) {
    throw new V2ToolError('held', ctx.v2.t('deliveries.error.not_allowed', {
      decision, status: state.label, offers: state.offers.map((offer) => offer.id.replace(/^decide\./, '')).join(', ') || '—',
    }), { state })
  }
  const expected = str(optionsOf(args).version)
  if (expected && expected !== state.version) {
    throw new V2ToolError('stale', ctx.v2.t('deliveries.error.stale_version'), { state, reason: 'stale' })
  }
  return { l, state, decision, accept }
}

async function forecast(ctx: V2CallContext, l: Loaded, decision: DeliveryDecision): Promise<[number, number] | null> {
  const loopId = decision === 'ci_fix' ? PR_CI_LOOP_ID : decision === 'refresh_on_base' ? null : l.row.loop_id
  if (!loopId) return null
  try {
    const body = await apiCall(ctx, 'GET', `${projectBase(l.project)}/launch-forecast?loopId=${encodeURIComponent(loopId)}`) as { cost?: { lowUsd?: number; highUsd?: number } | null }
    return typeof body?.cost?.lowUsd === 'number' && typeof body.cost.highUsd === 'number' ? [body.cost.lowUsd, body.cost.highUsd] : null
  } catch { return null }
}

/** A delivery as a menu: its legal decisions (recommended first); the person's own words ask for changes. */
async function decidePoint(ctx: V2CallContext, args: Record<string, unknown>): Promise<ChoicePoint | null> {
  const l = loadDelivery(ctx, args)
  const state = await stateOf(ctx, l)
  const changes = state.offers.find((offer) => offer.call.args.decision === 'request_changes')
  const choices = choicesFromState(state, (offer) => offer.call.tool === 'specrails_deliveries' && offer.call.args.action === 'decide' && offer !== changes)
  return {
    question: oneLine(`${titleOf(l.row)} — ${state.hold?.reason ?? state.label}`, 300), choices,
    ...(changes ? { other: { call: changes.call, field: 'note', title: ctx.v2.t('core.choose.other_changes') } } : {}),
  }
}

async function decidePreview(ctx: V2CallContext, args: Record<string, unknown>): Promise<PreviewInput> {
  const { l, state, decision } = await decisionContext(ctx, args)
  const unverified = decision === 'merge_local' && mergesUnverified(args)
  if (decision === 'merge_local' && !unverified) {
    const moved = (await baseDrift(ctx, l.project, l.row)).find((entry) => entry.drift.overlap && (!l.repositoryId || entry.repositoryId === l.repositoryId))
    if (moved) throw baseMoved(ctx, state, moved.drift.baseBranch)
  }
  const params = { title: titleOf(l.row), base: l.snap.baseBranch, branch: l.snap.branch ?? l.snap.units[0]?.branch ?? '—', pr: l.snap.prUrl ?? '—' }
  const effect = [
    ...(args.decision === 'approve' ? [ctx.v2.t('deliveries.effect.approve', { resolved: ctx.v2.t(DECISION_LABEL_KEY(decision)) })] : []),
    ctx.v2.t(`deliveries.effect.${decision}`, params),
    ...(unverified ? [ctx.v2.t('deliveries.effect.merge_unverified', params)] : []),
  ].join(' ')
  const confirm = DECISION_POLICY[decision].confirm
  return {
    effect, refs: [l.ref], version: state.version,
    ...(confirm === 'costly' || policyOf(args).confirm === 'costly' ? { cost: { forecastUsd: await forecast(ctx, l, decision), runs: 1 } } : {}),
  }
}

const OUTCOME_KEYS = ['ok', 'decision', 'prUrl', 'prState', 'merged', 'detail', 'branch', 'prDeliveryId', 'loopRunIds', 'loopRunId', 'runId', 'mergeSha', 'conflicts', 'localChanges', 'warnings', 'cleanupWarnings', 'reason', 'unverifiedMerge', 'baseMovedMerge']

function outcomeOf(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {}
  const record = body as Record<string, unknown>
  return clipDeep(Object.fromEntries(OUTCOME_KEYS.filter((key) => record[key] !== undefined && record[key] !== null).map((key) => [key, record[key]])), 400, 20) as Record<string, unknown>
}

async function execute(ctx: V2CallContext, dc: DecisionContext, args: Record<string, unknown>): Promise<unknown> {
  const { l, decision } = dc
  const rails = `${projectBase(l.project)}/rails`
  const timeoutMs = LONG.has(decision) ? 600_000 : 120_000
  const origin = ctx.originConversationId ? { originConversationId: ctx.originConversationId } : {}
  const repository = l.repositoryId ? { repositoryId: l.repositoryId } : {}
  const prAction = PR_DECISION[decision]
  if (prAction) {
    // options.force: ship a repository before the ones it depends on (the group's launch order), after the person agreed.
    const force = (args.options as Record<string, unknown> | undefined)?.force === true ? { force: true } : {}
    return apiCall(ctx, 'POST', `${rails}/pr-decision`, { prDeliveryId: l.row.id, action: prAction, expectedDecision: l.row.decision, ...repository, ...force, ...(prAction === 'merge-local' && mergesUnverified(args) ? { mergeUnverified: true } : {}) }, { timeoutMs })
  }
  const local = LOCAL_CHANGES[decision]
  if (local) return apiCall(ctx, 'POST', `${rails}/pr-local-changes/${local}`, { prDeliveryId: l.row.id }, { timeoutMs })
  switch (decision) {
    case 'checkout':
      return apiCall(ctx, 'POST', `${rails}/pr-checkout`, { prDeliveryId: l.row.id, ...repository }, { timeoutMs })
    case 'request_changes':
      return apiCall(ctx, 'POST', `${rails}/${l.row.rail_index}/launch`, {
        revisionOfDeliveryId: l.row.id, revisionNote: str(args.note)!.trim(),
        ...(l.snap.executionManifest ? { repositoryIds: l.snap.executionManifest.selectedRepositoryIds } : {}), ...origin,
      }, { timeoutMs })
    case 'ci_fix':
      return apiCall(ctx, 'POST', `${rails}/${l.row.rail_index}/pr-ci`, { prDeliveryId: l.row.id, ...origin }, { timeoutMs })
    case 'refresh_on_base':
      return apiCall(ctx, 'POST', `${projectBase(l.project)}/pr-deliveries/${encodeURIComponent(l.row.id)}/refresh-on-base`, {}, { timeoutMs })
    case 'resolve_conflicts': {
      // The exact commits the packet showed: the server refuses if the delivery or the base moved since.
      const status = await recoveryStatus(ctx, l)
      const attempt = status.attempt as Record<string, unknown> | null
      if (attempt && (attempt.phase === 'resolving' || attempt.phase === 'verifying')) throw new V2ToolError('conflict', ctx.v2.t('deliveries.error.recovery_running'))
      if (!status.target) throw new V2ToolError('held', ctx.v2.t('deliveries.error.recovery_unavailable'), { state: dc.state })
      const started = asRow(await apiCall(ctx, 'POST', `${projectBase(l.project)}/pr-deliveries/${encodeURIComponent(l.row.id)}/conflict-recovery`, status.target, { timeoutMs }))
      return { ok: true, detail: ctx.v2.t('deliveries.summary.recovery_started'), ...(typeof started.verificationRunId === 'string' ? { runId: started.verificationRunId } : {}) }
    }
    default:
      throw new V2ToolError('invalid_input', ctx.v2.t('deliveries.error.unknown_decision', { decision, decisions: DELIVERY_DECISIONS.join(', ') }))
  }
}

async function decide(ctx: V2CallContext, args: Record<string, unknown>) {
  const dc = await decisionContext(ctx, args)
  let body: unknown
  try {
    body = await execute(ctx, dc, args)
  } catch (err) {
    if (err instanceof McpApiError && err.code === 'stale_decision') {
      const fresh = loadDelivery(ctx, args)
      throw new V2ToolError('stale', ctx.v2.t('deliveries.error.stale_decision'), { state: await stateOf(ctx, fresh), reason: 'stale' })
    }
    const refusal = err instanceof McpApiError ? asRow(err.data) : {}
    if (refusal.error === 'merge_local_blocked' && refusal.reason === 'base_moved') {
      throw baseMoved(ctx, await stateOf(ctx, loadDelivery(ctx, args), { baseMoved: true }), str(refusal.base) ?? '—')
    }
    throw err
  }
  const outcome = outcomeOf(body)
  const fresh = loadDelivery(ctx, { ...args, ref: dc.l.ref })
  const state = await stateOf(ctx, fresh)
  const refs = refsOf(fresh)
  const next = typeof outcome.prDeliveryId === 'string' && outcome.prDeliveryId !== fresh.row.id ? formatRef('delivery', outcome.prDeliveryId, fresh.project.slug) : null
  if (next) refs.next = next
  for (const runId of [...(Array.isArray(outcome.loopRunIds) ? outcome.loopRunIds : []), outcome.loopRunId, outcome.runId]) {
    if (typeof runId === 'string') refs[`run.${runId}`] = formatRef('run', runId, fresh.project.slug)
  }
  // A decision that starts work (an agent, a verification run): it began, it is not done. Say so, and what to wait on.
  const started = STARTS_WORK.has(dc.decision)
  // The delivery itself: it settles when the operation ends (its earlier runs already settled and would never fire).
  const follow = started ? { tool: 'specrails_wait', args: { action: 'until', refs: [fresh.ref], for: 'settled' } } : null
  return result({ ref: fresh.ref, decision: dc.decision, outcome, ...(next ? { next } : {}), ...(follow ? { follow } : {}) }, {
    summary: started
      ? ctx.v2.t('deliveries.summary.started', { decision: ctx.v2.t(DECISION_LABEL_KEY(dc.decision)), title: titleOf(fresh.row) })
      : ctx.v2.t('deliveries.summary.decided', { decision: ctx.v2.t(DECISION_LABEL_KEY(dc.decision)), title: titleOf(fresh.row), status: state.label }),
    refs, state,
    untrusted: untrusted('/data/outcome'),
  })
}

/** WP4. Deliveries (PR decisions, local integration, CI). */
export const deliveriesTool = defineTool({
  name: 'specrails_deliveries',
  title: 'Deliveries',
  description: 'Deliveries waiting for a decision first: review packet, changes, diffs, merge preview, CI; decide create_pr, merge_local, request_changes and more.',
  owner: 'WP4',
  alwaysLoad: true,
  fields: {
    ...WRITE_FIELDS,
    fields: F.fields(FIELDS),
    decision: z.enum(DELIVERY_DECISIONS),
    note: z.string().describe('request_changes: what to change'),
    path: z.string().describe('file_diff: file'),
    filter: F.filter.describe('list: decision[], spec, since, pending'),
  },
  actions: {
    list: { tier: 'read', doc: 'Deliveries, waiting for you first. filter: decision[] (decision or status), spec, since (ISO), pending.', handler: listDeliveries },
    pr_ci_offer: {
      tier: 'write', required: ['options.prUrl'],
      doc: 'Prepares the "Fix PR CI" card for any open pull request of the project (options.prUrl, the full URL); the person starts it on the card, nothing runs now. A Specrails delivery fixes its own CI with decide(ci_fix).',
      handler: async (ctx, args) => {
        const project = ctx.v2.project(args)
        const prUrl = String((args.options as Record<string, unknown> | undefined)?.prUrl ?? '').trim()
        if (!/^https?:\/\//.test(prUrl)) throw new V2ToolError('invalid_input', 'options.prUrl must be the full pull request URL.')
        const out = await apiCall(ctx, 'POST', `${projectBase(project)}/rails/pr-ci/admissions`, { prUrl, ...(ctx.originConversationId ? { originConversationId: ctx.originConversationId } : {}) }) as Record<string, unknown>
        return result(out, { summary: `Fix PR CI card prepared for ${prUrl}: the person starts it there.` })
      },
    },
    get: {
      tier: 'read', required: ['ref'], handler: getDelivery,
      doc: 'Review packet summary + state. detail fields: packet, changes (paged files; a small change inlines its diffs, diffsComplete), file_diff (path; paged lines), merge_preview, ci, local_changes, recovery (conflict recovery: canStart, attempt phase). options.repositoryId for one repository.',
    },
    decide: {
      tier: (args) => policyOf(args).tier, confirm: (args) => policyOf(args).confirm, required: ['ref', 'decision'],
      doc: 'Run a legal decision (state.offers). approve = the repository\'s Accept (create_pr or merge_local). request_changes needs note. No decision: the person picks. options.version guards against a changed delivery. A launch_order_blocked answer: merge the repositories it names first, or options.force (only after the person agreed) to ship out of order. merge_local answers base_moved when the base moved since the verification in files the delivery changes too: refresh_on_base verifies the merged result, or options.mergeUnverified (only after the person agreed) integrates it as it is.',
      choose: { fields: ['decision'], point: decidePoint },
      preview: decidePreview, handler: decide,
    },
  },
})
