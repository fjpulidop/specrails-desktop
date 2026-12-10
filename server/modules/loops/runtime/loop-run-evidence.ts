/**
 * What a settled loop run's result rests on.
 *
 * A run may reach a success through a shortcut: a check that passed only on a re-run, a
 * verification receipt carried across the archive instead of a second suite run, a delivery the
 * person accepted with review findings still open, an end without local verification, a
 * structured reply that had to be re-emitted. Each one is a RELAXATION. This module reads them
 * from Core's own run result (the completion and the committed node outputs), records them on
 * the attempt, and states in one line how strong the evidence behind a delivery is.
 *
 * - `loop_runs.evidence_flags` holds the relaxations the store knows (`LOOP_RUN_EVIDENCE_FLAGS`).
 * - One `loop_evidence` event per settlement holds every flag and its detail (which commands,
 *   which findings, the carry mode and its comparison). Readers take the latest.
 *
 * Nothing here is inferred from text: a flag exists because Core or the recipe's end said so.
 * A success without any flag is the only clean delivery. Metric definitions:
 * docs/internals/loop-scorecard.md.
 */
import type { DbInstance } from '../../../db'
import { FLOW_DROPPED_CHECK_FLAG, FLOW_DROPPED_CHECK_NODE, FLOW_OPEN_FINDINGS_END, FLOW_QUESTIONS } from './loop-flow-spec-recipe'
import { DECISION_OPTIONS, IMPLEMENT_FLAKY_PASS_NODES, IMPLEMENT_OPEN_FINDINGS_END } from './loop-implement-recipe'
import { recordReceiptCarryOutcome } from './receipt-carry-policy'
import { LOOP_RUN_EVIDENCE_FLAGS, loopRunEndedThrough, parseLoopRunEvidenceFlags, readLoopRunLastNode, setLoopRunEvidenceFlags, type LoopRunEvidenceFlag } from './loop-runs-store'

export const RUN_EVIDENCE_EVENT = 'loop_evidence'
export const RUN_EVIDENCE_VERSION = 1

/**
 * The success ends a built-in recipe reaches when the person chose to deliver with review
 * findings still open (their answer to the "correction budget spent" question): Implement's and
 * Intent → Spec's. A custom loop that offers the same choice passes its own end ids.
 */
export const ACCEPTED_WITH_FINDINGS_ENDS: readonly string[] = [IMPLEMENT_OPEN_FINDINGS_END, FLOW_OPEN_FINDINGS_END]

/**
 * The option ids of that choice in the built-in recipes. Every surface that can answer for the
 * person (the MCP tools) asks for an explicit confirmation before sending one: delivering with
 * open findings is the person's act, never an agent's.
 */
export const DELIVER_WITH_FINDINGS_OPTIONS: readonly string[] = [DECISION_OPTIONS.deliver, FLOW_QUESTIONS.budget.deliver]

/**
 * Steps a recipe passes through only after a check passed on a re-run of the unchanged candidate
 * (Implement's `record-flaky-pass` nodes): a run that stepped through one carries `flaky_pass`
 * even when its node outputs cannot be read back.
 */
export const FLAKY_PASS_NODES: readonly string[] = IMPLEMENT_FLAKY_PASS_NODES

/**
 * Steps a recipe passes through only after the person dropped a check the run's own plan proposed
 * (Intent → Spec's `use-configured`): the change was then gated by the configured checks alone, so a
 * run that stepped through one carries `dropped_check`.
 */
export const DROPPED_CHECK_NODES: readonly string[] = [FLOW_DROPPED_CHECK_NODE]

/** Relaxations the `evidence_flags` column does not hold; they live in the `loop_evidence` event. */
export const EXTRA_RUN_EVIDENCE_FLAGS = [FLOW_DROPPED_CHECK_FLAG, 'structured_reemit', 'evidence_unread'] as const
export type RunEvidenceFlag = LoopRunEvidenceFlag | typeof EXTRA_RUN_EVIDENCE_FLAGS[number]
/** Every relaxation, in the order they are reported. */
export const RUN_EVIDENCE_FLAGS: readonly RunEvidenceFlag[] = [...LOOP_RUN_EVIDENCE_FLAGS, ...EXTRA_RUN_EVIDENCE_FLAGS]

const FLAKY_CAP = 20
const FINDING_CAP = 20
const NODE_CAP = 10

/** One check that failed and then passed on the same candidate. */
export interface RunEvidenceFlaky {
  nodePath: string
  /** The command and its arguments as run (bounded). */
  command: string
  repositoryId?: string
  /** `confirmation`: the plan was run again; `re-verify`: the fixer could not reproduce the failure. */
  scope?: string
  reason?: string
  candidateHash?: string
}

/** Core's receipt-carry facts for the run (capability `receiptCarry`). */
export interface RunEvidenceCarry {
  mode: 'trusted' | 'compare'
  /** The delivered candidate stands on a receipt carried across the archive (trusted mode, eligible). */
  carried: boolean
  /** Compare mode: what the full verification after the archive said about the carry decision. */
  comparison: 'agreed' | 'disagreed' | 'inconclusive' | null
  /** Whether the archive node judged the carry eligible, and why (its `carry.reason`); absent when its output was not read. */
  eligible?: boolean
  reason?: string
  /** Every command of the receipt, the ones a role proposed for this ticket included: it differs from ticket to ticket. */
  planHash?: string
  /** The project's own plan (configured checks only), when Core names it: what earned trust is bound to. */
  configuredPlanHash?: string
  receiptId?: string
  carriedFrom?: string
  candidateHash?: string
  changeCount?: number
  executedCommands?: number
  reusedCommands?: number
}

export interface RunEvidence {
  version: typeof RUN_EVIDENCE_VERSION
  /** The run's accepted outcome was a success: only then can it stand behind a delivery. */
  success: boolean
  /** The relaxations this result rests on, in `RUN_EVIDENCE_FLAGS` order. Empty on a clean success and on every non-success. */
  flags: RunEvidenceFlag[]
  /** Core's `completion.verified`; null when the run has no Core completion (legacy engine, a crash). */
  verified: boolean | null
  flaky: RunEvidenceFlaky[]
  carry: RunEvidenceCarry | null
  /** The review findings left open by the person's decision (bounded), and how many more there were. */
  openFindings: string[]
  openFindingsOmitted: number
  /** Nodes whose structured reply was re-emitted after an invalid one (Core `structuredReemit`). */
  reemitted: string[]
  /** `read`: the committed node outputs were read; `unavailable`: they were needed and could not be read; `not-read`: nothing in the run needed them. */
  outputs: 'read' | 'unavailable' | 'not-read'
  /** Integrated locally on a base that moved since the verification, only in files the delivery does not touch. A note, not a relaxation. */
  baseMovedMerge?: true
}

/** A committed scope of Core's full status (`DefinitionRunProbe.scopes`). */
export interface EvidenceScope { nodePath: string; kind: string; status: string; output?: unknown }

type Row = Record<string, unknown>
const record = (value: unknown): Row | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null
const text = (value: unknown, cap: number): string | undefined => typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ').slice(0, cap) : undefined
const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
const flagsOf = (value: unknown): string[] => Array.isArray(value) ? value.filter((flag): flag is string => typeof flag === 'string') : []
const ordered = (flags: Iterable<RunEvidenceFlag>): RunEvidenceFlag[] => { const set = new Set(flags); return RUN_EVIDENCE_FLAGS.filter(flag => set.has(flag)) }

export const emptyRunEvidence = (): RunEvidence => ({ version: RUN_EVIDENCE_VERSION, success: false, flags: [], verified: null, flaky: [], carry: null, openFindings: [], openFindingsOmitted: 0, reemitted: [], outputs: 'not-read' })

function flakyOf(scopes: readonly EvidenceScope[]): RunEvidenceFlaky[] {
  const out: RunEvidenceFlaky[] = []
  for (const scope of scopes) {
    const output = record(scope.output)
    // A baseline run on the unchanged checkout says nothing about the delivered change.
    if (scope.kind !== 'verify' || scope.status !== 'succeeded' || !output || output.baseline === true) continue
    const entries = Array.isArray(output.flaky) ? output.flaky : []
    if (!entries.length && !flagsOf(output.evidenceFlags).includes('flaky_pass')) continue
    if (!entries.length) out.push({ nodePath: scope.nodePath.slice(0, 200), command: '(not named by the run)' })
    for (const raw of entries) {
      const entry = record(raw)
      if (!entry) continue
      const args = Array.isArray(entry.args) ? entry.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 16) : []
      out.push({
        nodePath: scope.nodePath.slice(0, 200), command: [text(entry.command, 120) ?? '(unnamed command)', ...args].join(' ').slice(0, 200),
        ...(text(entry.repositoryId, 128) ? { repositoryId: text(entry.repositoryId, 128) } : {}),
        ...(entry.scope === 'confirmation' || entry.scope === 're-verify' ? { scope: entry.scope } : {}),
        ...(text(entry.reason, 300) ? { reason: text(entry.reason, 300) } : {}),
        ...(text(entry.candidateHash, 128) ? { candidateHash: text(entry.candidateHash, 128) } : {}),
      })
    }
  }
  return out.slice(0, FLAKY_CAP)
}

function carryOf(completion: Row | null, scopes: readonly EvidenceScope[] | null): RunEvidenceCarry | null {
  const flags = flagsOf(completion?.evidenceFlags), detail = record(completion?.receiptCarry)
  const carried = flags.includes('carried_receipt') ? record(detail?.carried) ?? {} : null
  const compared = flags.find(flag => flag.startsWith('carry_compare_'))?.slice('carry_compare_'.length)
  const comparison = compared === 'agreed' || compared === 'disagreed' || compared === 'inconclusive' ? compared : null
  const compareDetail = comparison ? record(detail?.comparison) ?? {} : null
  // The archive node's own account of the carry decision: why a project is (not) eligible.
  let archive: Row | null = null
  for (const scope of scopes ?? []) {
    const carry = record(record(scope.output)?.carry)
    if (scope.kind === 'openspec-archive' && scope.status === 'succeeded' && carry && (carry.mode === 'trusted' || carry.mode === 'compare')) archive = carry
  }
  if (!carried && !comparison && !archive) return null
  const source = carried ?? compareDetail ?? {}
  return {
    mode: carried ? 'trusted' : comparison ? 'compare' : archive!.mode as 'trusted' | 'compare',
    carried: carried !== null, comparison,
    ...(archive && typeof archive.eligible === 'boolean' ? { eligible: archive.eligible } : {}),
    ...(text(archive?.reason, 80) ? { reason: text(archive?.reason, 80) } : {}),
    // Both records name the verification plan: a trusted carry must be tied to the plan the trust was earned on.
    ...(text(source.planHash, 128) ? { planHash: text(source.planHash, 128) } : {}),
    ...(text(source.configuredPlanHash, 128) ? { configuredPlanHash: text(source.configuredPlanHash, 128) } : {}),
    ...(text(source.receiptId, 128) ? { receiptId: text(source.receiptId, 128) } : {}),
    ...(text(carried?.carriedFrom ?? compareDetail?.carriedReceiptId, 128) ? { carriedFrom: text(carried?.carriedFrom ?? compareDetail?.carriedReceiptId, 128) } : {}),
    ...(text(source.candidateHash, 128) ? { candidateHash: text(source.candidateHash, 128) } : {}),
    ...(count(carried?.changeCount ?? archive?.changeCount) !== undefined ? { changeCount: count(carried?.changeCount ?? archive?.changeCount) } : {}),
    ...(count(compareDetail?.executedCommands) !== undefined ? { executedCommands: count(compareDetail?.executedCommands) } : {}),
    ...(count(compareDetail?.reusedCommands) !== undefined ? { reusedCommands: count(compareDetail?.reusedCommands) } : {}),
  }
}

/** The issues of every committed review that did not approve: what the person accepted as open. */
function openFindingsOf(scopes: readonly EvidenceScope[]): { findings: string[]; omitted: number } {
  const all: string[] = []
  for (const scope of scopes) {
    if (scope.kind !== 'role-turn' || scope.status !== 'succeeded') continue
    const output = record(scope.output), review = record(output?.structured) ?? output
    if (!review || typeof review.approved !== 'boolean' || !Array.isArray(review.issues)) continue
    for (const issue of review.issues) { const finding = text(issue, 300); if (finding && !all.includes(finding)) all.push(finding) }
  }
  return { findings: all.slice(0, FINDING_CAP), omitted: Math.max(0, all.length - FINDING_CAP) }
}

export interface RunEvidenceInput {
  /** The run's accepted outcome (`success`, `failed`, …). Flags qualify a success only. */
  outcome: string
  /** Core's completion (`runtime-result.completion`), as received. */
  completion?: unknown
  /** The committed scopes of Core's full status; null or absent when they were not read. */
  scopes?: readonly EvidenceScope[] | null
  /** True when the scopes were needed and could not be read. */
  outputsUnavailable?: boolean
  /** Did the run end through this node? (its own step events) */
  endedThrough?: (nodeId: string) => boolean
  /** Success ends that mean "delivered with open findings by the person's decision". Default: the built-in recipes'. */
  acceptedWithFindingsEnds?: readonly string[]
  /** Steps that mean "a check passed only on a re-run". Default: the built-in recipes'. */
  flakyPassNodes?: readonly string[]
  /** Steps that mean "the person dropped a proposed check". Default: the built-in recipes'. */
  droppedCheckNodes?: readonly string[]
}

/** Pure: the evidence of one settled run, from Core's result. */
export function extractRunEvidence(input: RunEvidenceInput): RunEvidence {
  const completion = record(input.completion), scopes = input.scopes ?? null
  const success = input.outcome === 'success'
  const evidence = emptyRunEvidence()
  evidence.success = success
  evidence.outputs = scopes ? 'read' : input.outputsUnavailable ? 'unavailable' : 'not-read'
  evidence.verified = completion && typeof completion.verified === 'boolean' ? completion.verified : null
  // A comparison is reported on failure ends too: the carry policy must see a disagreement.
  evidence.carry = carryOf(completion, scopes)
  if (!success) return evidence
  const flags = new Set<RunEvidenceFlag>()
  if (evidence.carry?.carried) flags.add('carried_receipt')
  if (evidence.verified === false) flags.add('unverified')
  // The recipe's own record of a flaky pass (a step it only takes then) stands without the outputs.
  const steppedFlaky = (input.flakyPassNodes ?? FLAKY_PASS_NODES).filter(node => input.endedThrough?.(node) === true)
  if (steppedFlaky.length) flags.add('flaky_pass')
  // The full verification plan did not pass on the delivered tree: a proposed check was left out by the person's decision.
  if ((input.droppedCheckNodes ?? DROPPED_CHECK_NODES).some(node => input.endedThrough?.(node) === true)) flags.add(FLOW_DROPPED_CHECK_FLAG)
  if (scopes) {
    evidence.flaky = flakyOf(scopes)
    if (evidence.flaky.length) flags.add('flaky_pass')
    evidence.reemitted = scopes.filter(scope => scope.kind === 'role-turn' && scope.status === 'succeeded' && flagsOf(record(scope.output)?.evidenceFlags).includes('structured_reemit')).map(scope => scope.nodePath.slice(0, 200)).slice(0, NODE_CAP)
    if (evidence.reemitted.length) flags.add('structured_reemit')
  } else if (input.outputsUnavailable) flags.add('evidence_unread')
  if (steppedFlaky.length && !evidence.flaky.length) evidence.flaky = steppedFlaky.slice(0, FLAKY_CAP).map(node => ({ nodePath: node.slice(0, 200), command: '(not named by the run)' }))
  const ends = input.acceptedWithFindingsEnds ?? ACCEPTED_WITH_FINDINGS_ENDS
  if (input.endedThrough && ends.some(end => input.endedThrough!(end))) {
    flags.add('accepted_with_open_findings')
    const open = openFindingsOf(scopes ?? [])
    evidence.openFindings = open.findings
    evidence.openFindingsOmitted = open.omitted
  }
  evidence.flags = ordered(flags)
  return evidence
}

const columnFlags = (flags: readonly RunEvidenceFlag[]): LoopRunEvidenceFlag[] => LOOP_RUN_EVIDENCE_FLAGS.filter(flag => flags.includes(flag))

/**
 * Record one run's evidence: the known relaxations are ADDED to `loop_runs.evidence_flags` (a
 * flag another writer recorded is kept) and the whole record is appended as a `loop_evidence`
 * event. A clean non-success with nothing to say writes nothing.
 */
export function recordRunEvidence(db: DbInstance, runId: string, evidence: RunEvidence, nextSeq?: () => number): void {
  const column = columnFlags(evidence.flags)
  if (column.length) {
    const stored = db.prepare('SELECT evidence_flags FROM loop_runs WHERE id = ?').get(runId) as { evidence_flags: string | null } | undefined
    if (stored) setLoopRunEvidenceFlags(db, runId, [...parseLoopRunEvidenceFlags(stored.evidence_flags), ...column])
  }
  if (!evidence.flags.length && !evidence.carry && evidence.verified === null) return
  // Best-effort like every run log write: a row without a backing job keeps its flags.
  try {
    // A live settlement numbers the record with the run's own allocator, so the lines it writes
    // after it (a change of the receipt-carry mode) never share its number.
    const seq = nextSeq ? nextSeq() : Number((db.prepare('SELECT COALESCE(MAX(seq), -1) + 1 AS seq FROM events WHERE job_id = ?').get(runId) as { seq: number }).seq)
    db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES (?, ?, ?, 'stdout', ?)").run(runId, seq, RUN_EVIDENCE_EVENT, JSON.stringify(evidence))
  } catch { /* events are advisory */ }
}

/** Parse a stored `loop_evidence` payload; null when it is not one. Only known values pass. */
export function parseRunEvidence(raw: unknown): RunEvidence | null {
  let value: unknown = raw
  if (typeof raw === 'string') { try { value = JSON.parse(raw) } catch { return null } }
  const stored = record(value)
  if (!stored || stored.version !== RUN_EVIDENCE_VERSION) return null
  const carry = record(stored.carry)
  const strings = (list: unknown, cap: number, length: number): string[] => (Array.isArray(list) ? list : []).map(item => text(item, length)).filter((item): item is string => item !== undefined).slice(0, cap)
  return {
    version: RUN_EVIDENCE_VERSION, success: stored.success === true,
    flags: ordered(flagsOf(stored.flags).filter((flag): flag is RunEvidenceFlag => (RUN_EVIDENCE_FLAGS as readonly string[]).includes(flag))),
    verified: typeof stored.verified === 'boolean' ? stored.verified : null,
    flaky: (Array.isArray(stored.flaky) ? stored.flaky : []).map(record).filter((entry): entry is Row => entry !== null && typeof entry.command === 'string' && typeof entry.nodePath === 'string').slice(0, FLAKY_CAP).map(entry => ({
      nodePath: String(entry.nodePath).slice(0, 200), command: String(entry.command).slice(0, 200),
      ...(text(entry.repositoryId, 128) ? { repositoryId: text(entry.repositoryId, 128) } : {}), ...(text(entry.scope, 20) ? { scope: text(entry.scope, 20) } : {}),
      ...(text(entry.reason, 300) ? { reason: text(entry.reason, 300) } : {}), ...(text(entry.candidateHash, 128) ? { candidateHash: text(entry.candidateHash, 128) } : {}),
    })),
    carry: carry && (carry.mode === 'trusted' || carry.mode === 'compare') ? {
      mode: carry.mode, carried: carry.carried === true,
      comparison: carry.comparison === 'agreed' || carry.comparison === 'disagreed' || carry.comparison === 'inconclusive' ? carry.comparison : null,
      ...(typeof carry.eligible === 'boolean' ? { eligible: carry.eligible } : {}),
      ...Object.fromEntries((['reason', 'planHash', 'configuredPlanHash', 'receiptId', 'carriedFrom', 'candidateHash'] as const).flatMap(key => text(carry[key], 128) ? [[key, text(carry[key], 128)]] : [])),
      ...Object.fromEntries((['changeCount', 'executedCommands', 'reusedCommands'] as const).flatMap(key => count(carry[key]) !== undefined ? [[key, count(carry[key])]] : [])),
    } : null,
    openFindings: strings(stored.openFindings, FINDING_CAP, 300), openFindingsOmitted: count(stored.openFindingsOmitted) ?? 0,
    reemitted: strings(stored.reemitted, NODE_CAP, 200),
    outputs: stored.outputs === 'read' || stored.outputs === 'unavailable' ? stored.outputs : 'not-read',
    ...(stored.baseMovedMerge === true ? { baseMovedMerge: true as const } : {}),
  }
}

/**
 * The evidence of one attempt: its latest `loop_evidence` record, with every flag the
 * `evidence_flags` column holds (a flag written by settlement itself, such as `unverified`,
 * is there even when no record was written). Null when the run does not exist.
 */
export function readRunEvidence(db: DbInstance, runId: string): RunEvidence | null {
  let row: { evidence_flags: string | null; final_outcome: string | null } | undefined
  try { row = db.prepare('SELECT evidence_flags, final_outcome FROM loop_runs WHERE id = ?').get(runId) as typeof row } catch { return null }
  if (!row) return null
  let recorded: RunEvidence | null = null
  try {
    const event = db.prepare('SELECT payload FROM events WHERE job_id = ? AND event_type = ? ORDER BY id DESC LIMIT 1').get(runId, RUN_EVIDENCE_EVENT) as { payload: string } | undefined
    recorded = event ? parseRunEvidence(event.payload) : null
  } catch { /* events table missing (old project) */ }
  const evidence = recorded ?? emptyRunEvidence()
  evidence.success ||= row.final_outcome === 'success'
  evidence.flags = ordered([...evidence.flags, ...parseLoopRunEvidenceFlags(row.evidence_flags)])
  return evidence
}

/** Does the run's frozen graph ask Core for something only the node outputs report (a flaky confirmation)? */
export function runNeedsOutputEvidence(db: DbInstance, runId: string): boolean {
  try {
    // The frozen request holds the graph the run was launched with, nested graphs included: the
    // parameter is looked for wherever a node carries it.
    const row = db.prepare('SELECT run_request_json FROM loop_runs WHERE id = ?').get(runId) as { run_request_json: string | null } | undefined
    return /"flakyConfirm"\s*:\s*"auto"/.test(row?.run_request_json ?? '')
  } catch { return false }
}

export interface SettleRunEvidenceInput extends Pick<RunEvidenceInput, 'outcome' | 'completion' | 'acceptedWithFindingsEnds' | 'flakyPassNodes'> {
  /**
   * Reads the run's committed node outputs (Core `status` without `--compact`):
   * `probeDefinitionRun(ctx, runId, true)`. Called only when the run's result can depend on them.
   */
  probe?: (runId: string) => Promise<{ status: string; scopes?: readonly EvidenceScope[] }>
  /** Read the outputs even when the frozen graph does not ask for them (the launch sent `resilience.structuredReemit`). */
  readOutputs?: boolean
  /** The run's log: told when the project's receipt-carry mode moved because of this run. */
  log?: (line: string) => void
  /** The run's own event numbering (a live settlement); absent, the record is numbered after the last stored event. */
  nextSeq?: () => number
  now?: () => number
}

/**
 * The one call a settlement makes: extract the run's evidence from Core's result and record it.
 * Never throws: evidence that cannot be read is itself recorded (`evidence_unread`), so a
 * delivery is never counted clean on missing facts.
 */
export async function settleRunEvidence(db: DbInstance, runId: string, input: SettleRunEvidenceInput): Promise<RunEvidence> {
  try {
    const success = input.outcome === 'success'
    const ends = input.acceptedWithFindingsEnds ?? ACCEPTED_WITH_FINDINGS_ENDS, flakyNodes = input.flakyPassNodes ?? FLAKY_PASS_NODES
    // An `end` node closes as a step; the last started step covers a stream whose end was not recorded.
    const endedThrough = (nodeId: string): boolean => {
      try { return loopRunEndedThrough(db, runId, nodeId) || readLoopRunLastNode(db, runId) === nodeId } catch { return false }
    }
    const completion = record(input.completion)
    const carries = flagsOf(completion?.evidenceFlags).length > 0
    const wanted = input.probe !== undefined && completion !== null && (success
      ? input.readOutputs === true || carries || runNeedsOutputEvidence(db, runId) || ends.some(endedThrough) || flakyNodes.some(endedThrough)
      : carries)
    let scopes: readonly EvidenceScope[] | null = null, unavailable = false
    if (wanted) {
      try {
        const probe = await input.probe!(runId)
        if (probe.status !== 'unavailable' && Array.isArray(probe.scopes)) scopes = probe.scopes
        else unavailable = true
      } catch { unavailable = true }
    }
    const evidence = extractRunEvidence({ outcome: input.outcome, completion: input.completion, scopes, outputsUnavailable: unavailable, endedThrough, acceptedWithFindingsEnds: ends, flakyPassNodes: flakyNodes })
    recordRunEvidence(db, runId, evidence, input.nextSeq)
    if (evidence.carry) noteReceiptCarry(db, runId, input, evidence.carry)
    return evidence
  } catch (error) {
    console.error(`[loop] evidence settlement failed for ${runId}:`, error)
    return emptyRunEvidence()
  }
}

/** Feed the project's receipt-carry policy with what this run measured; a failure here never touches the run. */
function noteReceiptCarry(db: DbInstance, runId: string, input: SettleRunEvidenceInput, carry: RunEvidenceCarry): void {
  try {
    const row = db.prepare('SELECT loop_id FROM loop_runs WHERE id = ?').get(runId) as { loop_id: string | null } | undefined
    if (!row?.loop_id) return
    const { transition, state } = recordReceiptCarryOutcome(db, { loopId: row.loop_id, runId, outcome: input.outcome, carry, at: new Date((input.now ?? Date.now)()).toISOString() })
    if (transition === 'promoted') input.log?.(`\nReceipt carry: ${state.settings.promoteAfter} deliveries in a row agreed with the full verification after the archive. This loop now skips that second suite run when only OpenSpec artifacts change; it is compared again every ${state.settings.sampleEvery} deliveries.`)
    if (transition === 'demoted') input.log?.('\nReceipt carry: the full verification after the archive disagreed with the carried receipt. This project is back to compare mode: the suite runs again after every archive.')
    if (transition === 'plan_changed') input.log?.('\nReceipt carry: the verification plan changed, so this loop earns its trust again from zero.')
  } catch (error) { console.error(`[loop] receipt-carry policy update failed for ${runId}:`, error) }
}

// ── Evidence strength ────────────────────────────────────────────────────────

export type EvidenceStrengthLevel = 'full' | 'qualified' | 'stacked' | 'unverified'

export interface EvidenceStrengthLine {
  flag: RunEvidenceFlag
  /** Stable machine key; a client owns localized copy. */
  code: string
  values: Record<string, string | number>
  /** The same statement in plain English. */
  text: string
  /** Bounded specifics: the commands, the findings, the nodes. */
  items?: string[]
}

/** One compact, honest statement of what a delivery rests on. */
export interface EvidenceStrength {
  level: EvidenceStrengthLevel
  code: string
  /** One sentence in plain English. */
  statement: string
  /** The relaxations behind the delivery; empty = the verification plan passed on the delivered tree. */
  relaxations: RunEvidenceFlag[]
  /** More than one relaxation: said prominently, and never counted as a clean delivery. */
  stacked: boolean
  lines: EvidenceStrengthLine[]
  /** Facts that are not relaxations (a carry comparison that agreed). */
  notes: string[]
  /** Integrated on a base that moved in other files (also said in `notes`): never lowers `level`. */
  baseMovedMerge?: true
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * The strength of the evidence behind one delivery, over the evidence of its runs. Only a run
 * that succeeded stands behind a delivery; a failed attempt is not part of it. Null when nothing
 * can be said: no successful run, or no relaxation and a successful run that recorded no
 * verification fact (an earlier build, the legacy engine). Nothing is claimed about those.
 */
export function evidenceStrength(runs: ReadonlyArray<RunEvidence | null | undefined>): EvidenceStrength | null {
  const known = runs.filter((run): run is RunEvidence => !!run && run.success)
  if (!known.length) return null
  const relaxations = ordered(known.flatMap(run => run.flags))
  const lines: EvidenceStrengthLine[] = []
  for (const flag of relaxations) {
    if (flag === 'flaky_pass') {
      const flaky = known.flatMap(run => run.flaky), commands = [...new Set(flaky.map(entry => entry.command))]
      const n = Math.max(1, commands.length)
      lines.push({ flag, code: 'evidence.flakyPass', values: { count: n }, text: `${plural(n, 'check', 'checks')} passed on a re-run after a failure (flaky)`, ...(commands.length ? { items: commands.slice(0, 8) } : {}) })
    } else if (flag === 'carried_receipt') {
      const carry = known.map(run => run.carry).find(item => item?.carried)
      const artifactOnly = carry?.reason === 'artifact_tree_only' || carry?.reason === 'unchanged'
      lines.push({ flag, code: 'evidence.carriedReceipt', values: { changes: carry?.changeCount ?? 0 },
        text: `the full verification passed before the archive; its receipt was carried to the delivered tree${artifactOnly || carry?.changeCount !== undefined ? ` (${carry?.reason === 'unchanged' ? 'no file changed' : 'only OpenSpec artifacts changed'}${carry?.changeCount !== undefined ? `, ${plural(carry.changeCount, 'file', 'files')}` : ''})` : ''}; the suite did not run again after the archive` })
    } else if (flag === 'accepted_with_open_findings') {
      const findings = [...new Set(known.flatMap(run => run.openFindings))], omitted = known.reduce((sum, run) => sum + run.openFindingsOmitted, 0)
      const n = findings.length + omitted
      lines.push({ flag, code: 'evidence.acceptedWithOpenFindings', values: { count: n },
        text: n > 0 ? `delivered by the person's decision with ${plural(n, 'review finding', 'review findings')} still open` : 'delivered by the person\'s decision with review findings still open', ...(findings.length ? { items: findings.slice(0, 8) } : {}) })
    } else if (flag === 'unverified') {
      lines.push({ flag, code: 'evidence.unverified', values: {}, text: 'not verified here on the delivered tree' })
    } else if (flag === 'unverified_merge') {
      lines.push({ flag, code: 'evidence.unverifiedMerge', values: {}, text: 'integrated by the person\'s decision into a base that had moved since the verification; the merged result was not verified' })
    } else if (flag === FLOW_DROPPED_CHECK_FLAG) {
      lines.push({ flag, code: 'evidence.droppedCheck', values: {}, text: 'a check the run\'s own plan proposed could not launch and was dropped by the person\'s decision; only the configured checks passed on the delivered tree' })
    } else if (flag === 'structured_reemit') {
      const nodes = [...new Set(known.flatMap(run => run.reemitted))]
      lines.push({ flag, code: 'evidence.structuredReemit', values: { count: Math.max(1, nodes.length) }, text: 'a role\'s reply was not in the required format and was re-emitted in it by a separate turn', ...(nodes.length ? { items: nodes.slice(0, 8) } : {}) })
    } else {
      lines.push({ flag, code: 'evidence.unread', values: {}, text: 'the run\'s check results could not be read back, so a pass on a re-run cannot be ruled out' })
    }
  }
  const notes: string[] = []
  const comparisons = known.map(run => run.carry).filter((carry): carry is RunEvidenceCarry => !!carry && carry.comparison !== null)
  for (const result of ['agreed', 'disagreed', 'inconclusive'] as const) {
    if (comparisons.some(carry => carry.comparison === result)) notes.push(`receipt carry was only compared: the full verification after the archive ${result === 'agreed' ? 'agreed with it' : result === 'disagreed' ? 'disagreed with it' : 'learnt nothing independent about it'}`)
  }
  const baseMoved = known.some(run => run.baseMovedMerge)
  if (baseMoved) notes.push('integrated on a base that had moved since the verification, only in files this change does not touch; the merged result was not verified')
  const extra = baseMoved ? { baseMovedMerge: true as const } : {}
  const sentence = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1) + '.'
  if (!relaxations.length) {
    // "Full" needs Core's receipt for the delivered candidate on every successful run; one that says nothing is not counted as verified.
    if (known.some(run => run.verified === false)) return { level: 'unverified', code: 'evidence.unverified', statement: 'Not verified here on the delivered tree.', relaxations: [], stacked: false, lines: [], notes, ...extra }
    if (known.some(run => run.verified === null)) return null
    return { level: 'full', code: 'evidence.full', statement: 'The verification plan passed on the delivered tree.', relaxations, stacked: false, lines, notes, ...extra }
  }
  if (relaxations.length === 1) {
    return { level: relaxations[0] === 'unverified' ? 'unverified' : 'qualified', code: lines[0]!.code, statement: sentence(lines[0]!.text), relaxations, stacked: false, lines, notes, ...extra }
  }
  return {
    level: 'stacked', code: 'evidence.stacked',
    statement: `This delivery rests on ${relaxations.length} relaxations at once: ${lines.map(line => line.text).join('; ')}. Read it as weaker evidence than any one of them alone.`,
    relaxations, stacked: true, lines, notes, ...extra,
  }
}

/** The evidence strength of a delivery's runs, read from the project database. */
export function readEvidenceStrength(db: DbInstance, runIds: readonly string[]): EvidenceStrength | null {
  return evidenceStrength(runIds.map(runId => readRunEvidence(db, runId)))
}
