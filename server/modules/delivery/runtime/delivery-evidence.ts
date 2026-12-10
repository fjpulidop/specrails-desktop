/**
 * Deterministic settle-time evidence harvest for the review packet
 * (nontech-review-experience Wave 1). Reads three sources with zero model
 * calls: the `VERIFICATION: PASS/FAIL` sentinel from the run's persisted
 * stream (the rail-merge-orchestrator regex precedent), a bounded tail of the
 * verify step's output, and the reviewer's `confidence-score.json` written
 * into either the worktree's `openspec/changes/<name>/` or the Codex reviewer
 * agent-memory path. Harvest NEVER throws and never blocks settle: every missing or
 * malformed source degrades to an absent value on the evidence record, so the
 * packet can always state honestly what it does and does not know.
 */
import fs from 'fs'
import path from 'path'
import type { EventRow } from '../../../types'
import type { DefinitionRunProbe } from '../../loops/runtime/loop-definition-recovery'
import { FACTORY_REVISION_LOOP_ID } from '../../loops/runtime/loop-factory'
import { parseVerificationSentinel, type SentinelVerdict } from '../../execution/runtime/verification-sentinel'
export { parseVerificationSentinel, type SentinelVerdict } from '../../execution/runtime/verification-sentinel'
import { parseReviewBriefRecord, reviewBriefFromReviewerOutput, REVIEW_BRIEF_FILE, type DeliveryReviewBriefRecord } from './review-brief'
import { baselineCapabilities, readBaseline, readSpecTrace, type DeliveryBaseline, type DeliveryBaselineCost, type DeliverySpecTrace } from './run-records'

/** Bounded tail of the verify step's raw output persisted per unit. */
export const VERIFY_TAIL_CAP = 4096
/** Raw confidence-score.json payloads are capped before persistence. */
export const CONFIDENCE_RAW_CAP = 8192

/** Normalized view of a reviewer confidence-score.json. Fields the schema does
 * not carry (or that fail to parse) stay null/empty — never invented. */
export interface DeliveryConfidenceScore {
  /** The openspec change dir the file was found under (null = unknown). */
  changeName: string | null
  overall: number | null
  /** Per-aspect numeric scores, tolerant of either `aspects` or `scores`. */
  aspects: Record<string, number>
  flags: string[]
  /** Original parsed JSON (size-capped at read time) for forward compat. */
  raw: unknown
}

/** A verification command the RUNTIME HOST executed (core-host, programmatic
 *  agent runtime): exit code + bounded output, recorded by the host itself — a
 *  measurement, not the agent's claim. */
export interface DeliveryRuntimeCommand {
  label: string
  outcome: string
  exitCode: number | null
  durationMs: number | null
  required: boolean
  /** True when the host ran it (origin contains 'host'). */
  hostRun: boolean
  /** Bounded stdout/stderr tail (raw). */
  outputTail: string | null
  /** The repository the host ran it in (Core's receipt), when the run had several. */
  repositoryId?: string
  /** The command and its arguments as run (bounded), when the label is a name, not the command. */
  commandLine?: string
}

/** One acceptance check the runtime recorded (host-run or reviewer static). */
export interface DeliveryRuntimeCheck {
  name: string
  status: string
  required: boolean
  hostRun: boolean
  evidence: string[]
  scope: string | null
  limitations: string | null
}

export interface DeliveryRuntimeReview {
  approved: boolean | null
  score: number | null
  aspects: Record<string, number>
  issues: string[]
  summary: string | null
}

/** Intent -> Spec coverage report (Core `derive-change`, `derivation.json`),
 *  measured by Core from git, never by the model. Bounded at read time. */
export interface DeliveryDerivation {
  change: string | null
  /** Changed files in scope and how many design.md's blast radius names. */
  files: number
  explained: number
  unexplainedFiles: string[]
  /** Unexplained files beyond the stored list (Core's own cap plus ours). */
  unexplainedOmitted: number
  /** The deriver's own confidence (AI-reported). */
  confidence: 'high' | 'medium' | 'low' | null
  requirementsAdded: number
  requirementsModified: number
  tasks: number
  /** Conversation turns the summary carried (0 = derived from the diff alone). */
  transcriptTurnsUsed: number
}

/** One reviewer finding's anchor in the change (repository-relative path, 1-based lines). */
export interface DeliveryFindingLocation { finding: number; path: string; line?: number; endLine?: number }

/** Evidence read from the programmatic runtime's pipeline dir
 *  (`<workspace>/.specrails/pipeline/<runId>/`). Absent for legacy loops. */
export interface DeliveryRuntimeEvidence {
  /** Preserve branch verdicts without inventing an aggregate confidence score. */
  scopedReviews?: Array<{ nodePath: string; scopeId: string; attemptId: string; review: DeliveryRuntimeReview }>
  commands: DeliveryRuntimeCommand[]
  checks: DeliveryRuntimeCheck[]
  findings: string[]
  /** Where reviewer findings apply (Core contract 5.9 `acceptance.findingLocations`); `finding` indexes `findings`. Absent when Core named none. */
  findingLocations?: DeliveryFindingLocation[]
  review: DeliveryRuntimeReview | null
  /** Intent -> Spec derivation coverage (absent for every other loop). */
  derivation?: DeliveryDerivation | null
  /** Where Core wrote derivation.json, when the inline copy was unavailable. */
  derivationPath?: string | null
}

export interface DeliveryUnitEvidence {
  ticketId: number
  runId: string | null
  /** Programmatic-runtime evidence (null/absent when the run used a legacy loop). */
  runtime?: DeliveryRuntimeEvidence | null
  /** Frozen host selection, retained for later evidence healing. */
  reviewerStepId?: string
  sentinel: SentinelVerdict
  /** Trailing free text after a FAIL sentinel (single line, bounded). */
  sentinelDetail: string | null
  /** Bounded tail of the verify step's output (raw text, never summarized). */
  verifyTail: string | null
  confidence: DeliveryConfidenceScore | null
  /** The reviewer's risk brief record (Core `reviewBrief: 1`). Absent when the
   *  active Core does not announce the capability or no verdict recorded one —
   *  older evidence rows therefore stay byte-identical. */
  reviewBrief?: DeliveryReviewBriefRecord
  /** Requirement traceability report (Core `specTrace: 1`). Absent without the
   *  capability or before the first passing verification. */
  specTrace?: DeliverySpecTrace
  /** Baseline-on-touch record (Core `baselineOnTouch: 1`). Absent without the
   *  capability or when the setting was off for the run. */
  baseline?: DeliveryBaseline
  /** The delivered OpenSpec proposal's own account of the change (`## Why`, `## What Changes`),
   *  harvested from the run checkout. Agent-authored and reviewed, never a host measurement. */
  changeSummary?: DeliveryChangeSummary
}

export interface DeliveryChangeSummary { change: string; why: string | null; whatChanges: string | null }

/** A human-only project rule (`.specrails/rules.json`, Core `rulesInventory: 1`). */
export interface DeliveryHumanRule { text: string; source: string | null }

export interface DeliverySettleEvidence {
  schemaVersion: 1
  /** ok = every source attempted cleanly (absence is NOT an error);
   *  partial = at least one source errored; failed = nothing could be read. */
  harvest: 'ok' | 'partial' | 'failed'
  harvestedAt: string
  units: DeliveryUnitEvidence[]
  /** "Needs human eyes": the project's human-only rules frozen at settle
   *  (absent without the rules inventory capability or an inventory). */
  humanRules?: DeliveryHumanRule[]
}

export interface EvidenceHarvestUnit {
  /** Retained Core full status, obtained before worktree release. */
  definitionStatus?: DefinitionRunProbe
  /** Explicit reviewer node for workflows without an implementation piece. */
  reviewerStepId?: string

  ticketId: number
  runId: string | null
  worktreePath: string | null
  /** The loop this unit ran. `factory:revision` opts into the strict freshness
   *  gate below; everything else keeps the legacy last-writer-wins read. */
  loopId?: string | null
  /** The programmatic runtime's pipeline dir for this run
   *  (`<workspace>/.specrails/pipeline/<runId>`), when the caller knows it. */
  runtimeDir?: string | null
  /** Where Core's phase-3 run records live when `runtimeDir` is not given
   *  (recovered settlements); defaults to `runtimeDir`. */
  recordsDir?: string | null
}

export interface EvidenceHarvestIO {
  /** Persisted run stream (events table rows, seq ASC). */
  readEvents: (runId: string) => EventRow[]
  /** Injectable fs seams for tests. */
  readFile?: (filePath: string) => string
  listDir?: (dirPath: string) => string[]
  fileExists?: (filePath: string) => boolean
  /** Modification time in ms — the freshness seam for revision evidence. */
  fileMtimeMs?: (filePath: string) => number
  now?: () => Date
  /** True only when the active Core announces `reviewBrief: 1`. Without it the
   *  brief is never read and the evidence record is exactly as before. */
  reviewBrief?: boolean
  /** Core `specTrace: 1`: read `spec-trace.json` per unit. */
  specTrace?: boolean
  /** Core `baselineOnTouch: 1`: read `baseline.json` per unit. */
  baselineOnTouch?: boolean
  /** Baseline spend of a run (efficiencySummary.baseline), when known. */
  baselineCost?: (runId: string) => DeliveryBaselineCost | null
  /** Human-only project rules to freeze into the evidence (Core `rulesInventory: 1`). */
  humanRules?: DeliveryHumanRule[] | null
}

interface ParsedStep {
  index: number | null
  nodeId: string | null
  /** Present only on payloads written after the ms-precision boundary landed. */
  startedAtMs: number | null
}

function parseLoopStepPayload(payload: string): ParsedStep | null {
  try {
    const parsed = JSON.parse(payload) as { index?: unknown; nodeId?: unknown; startedAtMs?: unknown }
    return {
      index: typeof parsed.index === 'number' ? parsed.index : null,
      nodeId: typeof parsed.nodeId === 'string' ? parsed.nodeId : null,
      startedAtMs:
        typeof parsed.startedAtMs === 'number' && Number.isFinite(parsed.startedAtMs)
          ? parsed.startedAtMs
          : null,
    }
  } catch {
    return null
  }
}

/** Extract human-readable text from one persisted event row. Assistant rows
 * hold the raw provider JSONL line; log rows hold plain text. Everything else
 * contributes nothing (structured/loop events are boundaries, not output). */
function eventText(event: EventRow): string {
  if (event.event_type === 'log') {
    // LoopRunManager persists the visible transcript as { line }, including
    // Codex/Gemini output. Decode it before matching line-based verdicts and
    // collecting the review excerpt; legacy plain-text rows still work.
    try {
      const value = JSON.parse(event.payload) as { line?: unknown } | null
      if (value && typeof value.line === 'string') return value.line
    } catch { /* legacy plain-text log */ }
    return event.payload
  }
  if (event.event_type !== 'assistant') return ''
  try {
    const frame = JSON.parse(event.payload) as {
      message?: { content?: Array<{ type?: string; text?: string }> }
    }
    const blocks = frame.message?.content
    if (!Array.isArray(blocks)) return ''
    return blocks
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text as string)
      .join('\n')
  } catch {
    return ''
  }
}

/**
 * The steps that stand in for `verify` in a run that has none, in order: a run forked at the
 * verification after the archive (a base refresh), and an Intent → Spec run that archived on a
 * carried receipt (no `verify`; its evidence is the `check` before the archive). Without them the
 * excerpt and the verdict would be read from the whole stream, where an agent's own words count.
 */
const VERIFY_STEP_FALLBACKS = [['verify-archive', 'verify-configured'], ['check', 'check-configured']] as const

function verifyStepIds(events: readonly EventRow[]): ReadonlySet<string> {
  const stepped = new Set<string>()
  for (const event of events) {
    const nodeId = event.event_type === 'loop_step' ? parseLoopStepPayload(event.payload)?.nodeId : null
    if (nodeId) stepped.add(nodeId)
  }
  if (!stepped.has('verify')) {
    const [afterArchive, beforeArchive] = VERIFY_STEP_FALLBACKS
    if (afterArchive.some((id) => stepped.has(id))) return new Set(afterArchive)
    if (stepped.has('archive-carried') && beforeArchive.some((id) => stepped.has(id))) return new Set(beforeArchive)
  }
  return new Set(['verify'])
}

/**
 * Text of the LAST `verify` step in the run (loop_step nodeId === 'verify'
 * through its loop_step_end / next step / stream end; see VERIFY_STEP_FALLBACKS
 * for a run without that step). Runs without a verify
 * step boundary (non-loop jobs, legacy runs) fall back to the whole stream's
 * text — still raw output, just unscoped.
 */
export function extractVerifyStepText(
  events: readonly EventRow[],
): { text: string; scoped: boolean; startedAtMs: number | null; status: 'ok' | 'failed' | null } {
  const verifyIds = verifyStepIds(events)
  let start = -1
  let end = events.length
  let stepIndex: number | null = null
  let startedAtMs: number | null = null
  let status: 'ok' | 'failed' | null = null
  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    if (event.event_type === 'loop_step') {
      const step = parseLoopStepPayload(event.payload)
      if (step?.nodeId && verifyIds.has(step.nodeId)) {
        start = i
        stepIndex = step.index
        end = events.length
        // Legacy DB timestamps are second-precision SQLite text with no timezone.
        // They cannot prove artifact ordering within that second, so freshness
        // deliberately requires the high-resolution boundary in the payload.
        startedAtMs = step.startedAtMs
        status = null
      } else if (start >= 0 && i > start) {
        // A later non-verify step closes the previous verify range unless a
        // later verify step reopens it (loop iterations: last verify wins).
        if (end === events.length) end = i
      }
    } else if (
      start >= 0 && end === events.length && event.event_type === 'loop_step_end' &&
      stepIndex !== null && parseLoopStepPayload(event.payload)?.index === stepIndex
    ) {
      end = i
      try {
        const payload = JSON.parse(event.payload) as { status?: unknown }
        if (payload.status === 'ok' || payload.status === 'failed') status = payload.status
      } catch { /* missing/malformed completion is not successful evidence */ }
    }
  }
  const range = start >= 0 ? events.slice(start, end) : events
  const text = range.map(eventText).filter(Boolean).join('\n')
  return { text, scoped: start >= 0, startedAtMs, status }
}

function toNumberRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, number> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw
    else if (raw && typeof raw === 'object' && typeof (raw as { score?: unknown }).score === 'number') {
      out[key] = (raw as { score: number }).score
    }
  }
  return out
}

/** Tolerant parse of a confidence-score.json payload. Returns null only when
 * the payload is not a JSON object at all. */
export function parseConfidenceScore(rawJson: string, changeName: string | null): DeliveryConfidenceScore | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const obj = parsed as Record<string, unknown>
  // The DOCUMENTED schema says `overall`/`flags`; the reviewer Codex actually
  // installs writes `overall_score`/`issues[].note`. Accept both additively
  // rather than pick a winner — an unread score reads as "no reviewer score",
  // which is the one thing the packet must never say when one exists.
  const overall = [obj.overall, obj.overall_score].find(
    (candidate): candidate is number => typeof candidate === 'number' && Number.isFinite(candidate),
  )
  const explicitFlags = Array.isArray(obj.flags)
    ? obj.flags.filter((flag): flag is string => typeof flag === 'string')
    : []
  const issueFlags = Array.isArray(obj.issues)
    ? obj.issues.flatMap((issue) => {
        if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return []
        const note = (issue as { note?: unknown }).note
        return typeof note === 'string' && note.trim() ? [note.trim().slice(0, 512)] : []
      })
    : []
  return {
    changeName,
    overall: typeof overall === 'number' ? overall : null,
    aspects: toNumberRecord(obj.aspects ?? obj.scores),
    flags: [...new Set([...explicitFlags, ...issueFlags])].slice(0, 20),
    raw: rawJson.length > CONFIDENCE_RAW_CAP ? null : parsed,
  }
}

interface ScoreCandidate {
  filePath: string
  changeName: string | null
}

type EvidenceFsIO = Required<Pick<EvidenceHarvestIO, 'readFile' | 'listDir' | 'fileExists' | 'fileMtimeMs'>>

function listOpenSpecScoreCandidates(worktreePath: string, io: EvidenceFsIO): ScoreCandidate[] {
  const changesDir = path.join(worktreePath, 'openspec', 'changes')
  let dirs: string[]
  try {
    dirs = io.listDir(changesDir)
  } catch {
    return []
  }
  return [...dirs].sort().map((dir) => ({
    filePath: path.join(changesDir, dir, 'confidence-score.json'),
    changeName: dir,
  }))
}

/** The reviewer's OTHER landing site. The filename contract is exact on purpose:
 *  a looser match would let another ticket's review — or an unrelated memory
 *  file — be presented as this delivery's score. */
function listAgentMemoryScoreCandidates(
  worktreePath: string,
  ticketId: number,
  io: EvidenceFsIO,
): ScoreCandidate[] {
  const explanationsDir = path.join(worktreePath, '.specrails', 'agent-memory', 'explanations')
  let files: string[]
  try {
    files = io.listDir(explanationsDir)
  } catch {
    return []
  }
  const exactName = new RegExp(`^\\d{4}-\\d{2}-\\d{2}-reviewer-ticket-${ticketId}\\.confidence-score\\.json$`)
  return files
    .filter((file) => exactName.test(file))
    .sort()
    .map((file) => ({ filePath: path.join(explanationsDir, file), changeName: null }))
}

function readCandidate(candidate: ScoreCandidate, io: EvidenceFsIO): DeliveryConfidenceScore | null {
  try {
    if (!io.fileExists(candidate.filePath)) return null
    return parseConfidenceScore(io.readFile(candidate.filePath), candidate.changeName)
  } catch {
    return null
  }
}

/** Newest confidence-score.json under `<worktree>/openspec/changes/<name>/`.
 * A worktree hosts at most a handful of change dirs; when several carry a
 * score (unusual), the lexicographically last dir wins deterministically.
 *
 * `revision` switches on the strict gate: a Revision's reviewer evidence is
 * accepted ONLY when the artifact was written during the LATEST read-only verify
 * epoch. Without it, a fix followed by a reviewer that failed to write anything
 * would silently re-present the previous candidate's clean score as this one's. */
function readConfidenceFromWorktree(
  worktreePath: string,
  io: EvidenceFsIO,
  revision?: { ticketId: number; verifyStartedAtMs: number | null },
): DeliveryConfidenceScore | null {
  const openSpecCandidates = listOpenSpecScoreCandidates(worktreePath, io)
  if (!revision) {
    let found: DeliveryConfidenceScore | null = null
    for (const candidate of openSpecCandidates) {
      const parsed = readCandidate(candidate, io)
      if (parsed) found = parsed
    }
    return found
  }
  // Fail closed: no high-resolution boundary ⇒ freshness is unprovable ⇒ no score.
  if (revision.verifyStartedAtMs === null) return null
  const candidates = [
    ...openSpecCandidates,
    ...listAgentMemoryScoreCandidates(worktreePath, revision.ticketId, io),
  ]
  let found: { score: DeliveryConfidenceScore; mtimeMs: number; filePath: string } | null = null
  for (const candidate of candidates) {
    try {
      if (!io.fileExists(candidate.filePath)) continue
      const mtimeMs = io.fileMtimeMs(candidate.filePath)
      if (!Number.isFinite(mtimeMs) || mtimeMs < revision.verifyStartedAtMs) continue
      const score = parseConfidenceScore(io.readFile(candidate.filePath), candidate.changeName)
      if (!score) continue
      if (
        found === null ||
        mtimeMs > found.mtimeMs ||
        (mtimeMs === found.mtimeMs && candidate.filePath > found.filePath)
      ) {
        found = { score, mtimeMs, filePath: candidate.filePath }
      }
    } catch {
      /* unreadable freshness/content = unavailable, never stale */
    }
  }
  return found?.score ?? null
}

/**
 * Harvest evidence for every unit of a settling delivery. Never throws; the
 * per-unit try/catch turns internal errors into `partial`/`failed` harvest
 * status while absence of a source stays `ok` (absence is honest data).
 */
const CHANGE_SUMMARY_SECTION_MAX = 2000

/** The body of the first `## <heading>` section (up to the next `## `), trimmed and bounded. */
function markdownSection(markdown: string, heading: RegExp): string | null {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((line) => /^##\s+/.test(line) && heading.test(line.replace(/^##\s+/, '')))
  if (start < 0) return null
  const end = lines.findIndex((line, index) => index > start && /^##\s+/.test(line))
  const body = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim()
  if (!body) return null
  return body.length > CHANGE_SUMMARY_SECTION_MAX ? `${body.slice(0, CHANGE_SUMMARY_SECTION_MAX - 1)}…` : body
}

/**
 * The run's own OpenSpec proposal: the newest `proposal.md` among the checkout's active and
 * archived changes (the checkout gives every older file its checkout time; the run writes its
 * proposal later). Without it the packet only had the spec's own text and said "No summary was
 * recorded" for most deliveries.
 */
export function readChangeSummary(worktreePath: string, io: Pick<EvidenceFsIO, 'readFile' | 'listDir' | 'fileExists' | 'fileMtimeMs'>): DeliveryChangeSummary | null {
  const changesDir = path.join(worktreePath, 'openspec', 'changes')
  const candidates: Array<{ change: string; file: string }> = []
  const list = (dir: string): string[] => { try { return io.listDir(dir) } catch { return [] } }
  for (const entry of list(changesDir)) {
    if (entry === 'archive') {
      for (const archived of list(path.join(changesDir, 'archive'))) candidates.push({ change: archived.replace(/^\d{4}-\d{2}-\d{2}-/, ''), file: path.join(changesDir, 'archive', archived, 'proposal.md') })
    } else {
      candidates.push({ change: entry, file: path.join(changesDir, entry, 'proposal.md') })
    }
  }
  let newest: { change: string; file: string; mtime: number } | null = null
  for (const candidate of candidates) {
    if (!io.fileExists(candidate.file)) continue
    const mtime = io.fileMtimeMs(candidate.file)
    if (!newest || mtime > newest.mtime) newest = { ...candidate, mtime }
  }
  if (!newest) return null
  const markdown = io.readFile(newest.file)
  const why = markdownSection(markdown, /^why\b/i)
  const whatChanges = markdownSection(markdown, /^what\s+changes\b/i)
  return why || whatChanges ? { change: newest.change, why, whatChanges } : null
}

export function harvestDeliveryEvidence(
  io: EvidenceHarvestIO,
  units: readonly EvidenceHarvestUnit[],
): DeliverySettleEvidence {
  const readFile = io.readFile ?? ((p: string) => fs.readFileSync(p, 'utf8'))
  const listDir = io.listDir ?? ((p: string) => fs.readdirSync(p))
  const fileExists = io.fileExists ?? ((p: string) => fs.existsSync(p))
  const fileMtimeMs = io.fileMtimeMs ?? ((p: string) => fs.statSync(p).mtimeMs)
  const fsIo: EvidenceFsIO = { readFile, listDir, fileExists, fileMtimeMs }
  let errored = 0
  const harvested: DeliveryUnitEvidence[] = units.map((unit) => {
    const evidence: DeliveryUnitEvidence = {
      ticketId: unit.ticketId,
      runId: unit.runId,
      ...(unit.reviewerStepId ? { reviewerStepId: unit.reviewerStepId } : {}),
      sentinel: 'absent',
      sentinelDetail: null,
      verifyTail: null,
      confidence: null,
    }
    let unitErrored = unit.definitionStatus?.status === 'unavailable'
    let verifyStartedAtMs: number | null = null
    try {
      if (unit.runId) {
        const events = io.readEvents(unit.runId)
        const { text, startedAtMs, scoped, status } = extractVerifyStepText(events)
        verifyStartedAtMs = startedAtMs
        if (text) {
          const sentinel = parseVerificationSentinel(text)
          // A PASS printed before a crash/cancel is not a completed
          // verification. Keep its raw excerpt but never advertise it as green.
          evidence.sentinel = sentinel.verdict === 'pass' && scoped && status !== 'ok'
            ? 'absent'
            : sentinel.verdict
          evidence.sentinelDetail = sentinel.detail
          evidence.verifyTail = text.slice(-VERIFY_TAIL_CAP)
        }
      }
    } catch {
      unitErrored = true
    }
    try {
      const summary = unit.worktreePath ? readChangeSummary(unit.worktreePath, fsIo) : null
      if (summary) evidence.changeSummary = summary
    } catch {
      // Best-effort narrative: a missing or unreadable proposal never marks the harvest errored.
    }
    try {
      if (unit.worktreePath) {
        evidence.confidence = readConfidenceFromWorktree(
          unit.worktreePath,
          fsIo,
          unit.loopId === FACTORY_REVISION_LOOP_ID
            ? { ticketId: unit.ticketId, verifyStartedAtMs }
            : undefined,
        )
      }
    } catch {
      unitErrored = true
    }
    try {
      if (unit.runId && (unit.definitionStatus || unit.runtimeDir)) {
        const runtime = unit.definitionStatus
          ? projectDefinitionRuntimeEvidence(unit.definitionStatus, unit.reviewerStepId)
          : readRuntimeEvidence(unit.runtimeDir!, unit.runId, fsIo)
        if (runtime && !runtime.derivation && runtime.derivationPath) {
          // Core keeps the full report next to the node's artifacts.
          const derivation = readDerivationFile(runtime.derivationPath, fsIo)
          if (derivation) { runtime.derivation = derivation; delete runtime.derivationPath }
        }
        if (unit.definitionStatus) evidence.runtime = runtime
        if (runtime) {
          evidence.runtime = runtime
          // The runtime reviewer's structured verdict IS the reviewer score for
          // this run (core-host never writes confidence-score.json). Only fill
          // the gap — a file-based score, when present, stays authoritative.
          if (!evidence.confidence && runtime.review && runtime.review.score !== null) {
            evidence.confidence = {
              changeName: null,
              overall: runtime.review.score,
              aspects: runtime.review.aspects,
              flags: runtime.review.issues,
              raw: null,
            }
          }
        }
      }
    } catch {
      unitErrored = true
    }
    if (io.reviewBrief) {
      try {
        const brief = readUnitReviewBrief(unit, evidence, fsIo)
        if (brief) evidence.reviewBrief = brief
      } catch {
        unitErrored = true
      }
    }
    const recordsDir = unit.recordsDir ?? unit.runtimeDir
    if (recordsDir && (io.specTrace || io.baselineOnTouch)) {
      try {
        const trace = io.specTrace ? readSpecTrace(recordsDir, fsIo) : null
        if (trace) evidence.specTrace = trace
        const baseline = io.baselineOnTouch ? readBaseline(recordsDir, fsIo) : null
        if (baseline) {
          baseline.capabilities = baselineCapabilities(trace)
          baseline.cost = unit.runId ? io.baselineCost?.(unit.runId) ?? null : null
          evidence.baseline = baseline
        }
      } catch {
        unitErrored = true
      }
    }
    if (unitErrored) errored++
    return evidence
  })
  return {
    schemaVersion: 1,
    harvest: units.length > 0 && errored === units.length ? 'failed' : errored > 0 ? 'partial' : 'ok',
    harvestedAt: (io.now?.() ?? new Date()).toISOString(),
    units: harvested,
    ...(io.humanRules?.length ? { humanRules: io.humanRules.slice(0, 100) } : {}),
  }
}

const RUNTIME_OUTPUT_TAIL_CAP = 1500
const RUNTIME_LIST_CAP = 12
const RUNTIME_TEXT_CAP = 600

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function str(v: unknown, cap = RUNTIME_TEXT_CAP): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, cap) : null
}
function strList(v: unknown, cap = RUNTIME_LIST_CAP): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, cap).map((x) => x.trim().slice(0, RUNTIME_TEXT_CAP)) : []
}
function readJson(fsIo: EvidenceFsIO, filePath: string): unknown {
  if (!fsIo.fileExists(filePath)) return null
  try { return JSON.parse(fsIo.readFile(filePath)) } catch { return null }
}

/**
 * Read the programmatic runtime's durable evidence for one run:
 *  - `state.json` `verification.commands[]` (+ each command's evidence file
 *    under `verification/evidence/<id>.json` for exit code / duration / output)
 *  - `state.json` `acceptance.checks[]` / `acceptance.findings[]`
 *  - `agent-workflow/<runId>/checkpoint.json` `state.steps.reviewer.output`
 *    (`approved`, `score`, `aspects`, `issues`, `summary`)
 * Returns null when the dir carries no state.json (legacy loop run). Every
 * field is bounded; a malformed file degrades to an empty list, never a throw.
 */
export function readRuntimeEvidence(runtimeDir: string, runId: string, fsIo: EvidenceFsIO): DeliveryRuntimeEvidence | null {
  const state = readJson(fsIo, path.join(runtimeDir, 'state.json'))
  if (!isRecord(state)) return null
  const commands: DeliveryRuntimeCommand[] = []
  const verification = isRecord(state.verification) ? state.verification : null
  for (const raw of (Array.isArray(verification?.commands) ? verification.commands : []).slice(0, RUNTIME_LIST_CAP)) {
    if (!isRecord(raw)) continue
    const evidenceId = typeof raw.evidenceId === 'string' && /^[a-f0-9]{16,128}$/i.test(raw.evidenceId) ? raw.evidenceId : null
    const doc = evidenceId ? readJson(fsIo, path.join(runtimeDir, 'verification', 'evidence', `${evidenceId}.json`)) : null
    const document = isRecord(doc) && isRecord(doc.document) ? doc.document : null
    const stdout = str(document?.stdout, RUNTIME_OUTPUT_TAIL_CAP * 4) ?? ''
    const stderr = str(document?.stderr, RUNTIME_OUTPUT_TAIL_CAP * 4) ?? ''
    const combined = [stdout, stderr].filter(Boolean).join('\n').trim()
    const origin = strList(document?.origin)
    commands.push({
      label: str(raw.label, 200) ?? [str(raw.command, 80), ...strList(raw.args, 8)].filter(Boolean).join(' ') ?? 'command',
      outcome: str(raw.outcome, 40) ?? str(document?.status, 40) ?? 'unknown',
      exitCode: typeof document?.exitCode === 'number' && Number.isInteger(document.exitCode) ? document.exitCode : null,
      durationMs: typeof document?.durationMs === 'number' && Number.isFinite(document.durationMs) ? document.durationMs : null,
      required: document?.required !== false,
      hostRun: origin.includes('host'),
      outputTail: combined ? combined.slice(-RUNTIME_OUTPUT_TAIL_CAP) : null,
      ...(() => { const line = [str(raw.command, 200), ...strList(raw.args, 16)].filter(Boolean).join(' ').slice(0, 400); return line ? { commandLine: line } : {} })(),
    })
  }
  const acceptance = isRecord(state.acceptance) ? state.acceptance : null
  const checks: DeliveryRuntimeCheck[] = []
  for (const raw of (Array.isArray(acceptance?.checks) ? acceptance.checks : []).slice(0, RUNTIME_LIST_CAP)) {
    if (!isRecord(raw)) continue
    const name = str(raw.name, 200)
    if (!name) continue
    const evidence = strList(raw.evidence, 6)
    // A check backed by a verification receipt was executed by the host; the
    // rest are the reviewer's static assertions and stay AI-reported.
    const hostRun = evidence.some((line) => /verification receipt/i.test(line))
    checks.push({ name, status: str(raw.status, 40) ?? 'unknown', required: raw.required === true, hostRun, evidence, scope: str(raw.scope), limitations: str(raw.limitations) })
  }
  const findings = strList(acceptance?.findings, 6)
  const findingLocations = readFindingLocations(acceptance?.findings, acceptance?.findingLocations, 6)
  const checkpoint = readJson(fsIo, path.join(runtimeDir, 'agent-workflow', runId, 'checkpoint.json'))
  const steps = isRecord(checkpoint) && isRecord(checkpoint.state) && isRecord(checkpoint.state.steps) ? checkpoint.state.steps : null
  const reviewer = steps && isRecord(steps.reviewer) ? steps.reviewer : null
  const output = reviewer && isRecord(reviewer.output) ? reviewer.output : null
  const review = parseRuntimeReview(output)
  if (commands.length === 0 && checks.length === 0 && findings.length === 0 && !review) return null
  return { commands, checks, findings, ...(findingLocations.length ? { findingLocations } : {}), review }
}

/**
 * Core's `acceptance.findingLocations` (contract 5.9), re-indexed onto the kept
 * findings and re-validated: an anchor is advisory, so a malformed one (or one
 * for a finding the cap dropped) disappears instead of failing the harvest.
 * Older Core never writes the field, so older runs read as unanchored.
 */
export function readFindingLocations(rawFindings: unknown, rawLocations: unknown, cap: number): DeliveryFindingLocation[] {
  if (!Array.isArray(rawFindings) || !Array.isArray(rawLocations)) return []
  const kept: number[] = []
  rawFindings.forEach((entry, index) => { if (typeof entry === 'string' && entry.trim() && kept.length < cap) kept.push(index) })
  const seen = new Set<number>()
  const out: DeliveryFindingLocation[] = []
  for (const raw of rawLocations) {
    if (!isRecord(raw)) continue
    const position = typeof raw.finding === 'number' ? kept.indexOf(raw.finding) : -1
    const filePath = typeof raw.path === 'string' ? raw.path.trim().replace(/\\/g, '/').replace(/^\.\//, '') : ''
    if (position < 0 || seen.has(position) || !filePath || filePath.length > 500 || filePath.startsWith('/') || /^[A-Za-z]:/.test(filePath) || filePath.includes('\0') || filePath.split('/').includes('..')) continue
    const line = typeof raw.line === 'number' && Number.isInteger(raw.line) && raw.line >= 1 ? raw.line : undefined
    const endLine = line !== undefined && typeof raw.endLine === 'number' && Number.isInteger(raw.endLine) && raw.endLine > line ? raw.endLine : undefined
    seen.add(position)
    out.push({ finding: position, path: filePath, ...(line !== undefined ? { line } : {}), ...(endLine !== undefined ? { endLine } : {}) })
  }
  return out
}

/** A reviewer verdict stays AI-reported; it cannot create host verification. */
function parseRuntimeReview(value: unknown): DeliveryRuntimeReview | null {
  const output = isRecord(value) ? value : null
  if (output && ('score' in output || 'approved' in output)) {
    const aspects: Record<string, number> = {}
    if (isRecord(output.aspects)) {
      for (const [k, v] of Object.entries(output.aspects).slice(0, RUNTIME_LIST_CAP)) if (typeof v === 'number' && Number.isFinite(v)) aspects[k] = v
    }
    const issues = Array.isArray(output.issues)
      ? output.issues.slice(0, 6).map((i) => (typeof i === 'string' ? i : isRecord(i) ? (str(i.message) ?? str(i.title) ?? str(i.description) ?? JSON.stringify(i).slice(0, RUNTIME_TEXT_CAP)) : null)).filter((x): x is string => !!x)
      : []
    return {
      approved: typeof output.approved === 'boolean' ? output.approved : null,
      score: typeof output.score === 'number' && Number.isFinite(output.score) ? output.score : null,
      aspects,
      issues,
      summary: str(output.summary, 1200),
    }
  }
  return null
}

/**
 * The reviewer's risk brief for one unit, in source order:
 *  1. `<pipelineDir>/<runId>/review-brief.json` (engine 1, rewritten at every verdict);
 *  2. the engine 2 reviewer output in the committed definition scopes
 *     (`implementation` → `review.brief`, reviewer step, reviewer role turn);
 *  3. `confidence-score.json` → `brief` (approved verdicts only).
 * Returns null when no source carries a brief record.
 */
function readUnitReviewBrief(unit: EvidenceHarvestUnit, evidence: DeliveryUnitEvidence, fsIo: EvidenceFsIO): DeliveryReviewBriefRecord | null {
  if (unit.runtimeDir) {
    const file = path.join(unit.runtimeDir, REVIEW_BRIEF_FILE)
    if (fsIo.fileExists(file)) return parseReviewBriefRecord(fsIo.readFile(file))
  }
  if (unit.definitionStatus) {
    const fromDefinition = definitionReviewBrief(unit.definitionStatus, unit.reviewerStepId)
    if (fromDefinition) return fromDefinition
  }
  const raw = evidence.confidence?.raw
  if (isRecord(raw) && raw.brief !== undefined) {
    const record = reviewBriefFromReviewerOutput({ ...raw, approved: true, score: evidence.confidence?.overall ?? null }, 'confidence-score')
    if (record) return record
  }
  return null
}

/** Latest reviewer brief found in committed definition scopes (null when none). */
export function definitionReviewBrief(status: DefinitionRunProbe, reviewerStepId?: string): DeliveryReviewBriefRecord | null {
  if (status.status === 'unavailable' || !status.scopes) return null
  let found: DeliveryReviewBriefRecord | null = null
  for (const scope of status.scopes) {
    if (!['succeeded', 'failed'].includes(scope.status) || !isRecord(scope.output)) continue
    const output = scope.output
    const reviewer = scope.kind === 'implementation' ? output.review
      : scope.kind === 'implementation-step' && output.phase === 'reviewer' ? output
      : reviewerStepId === scope.nodePath && scope.kind === 'role-turn' ? (output.structured ?? output) : null
    // Core review triage records the findings it kept out of the run next to the structured review.
    const record = reviewBriefFromReviewerOutput(reviewer, 'definition', scope.kind === 'role-turn' ? output.reviewNotes : undefined)
    if (record) found = record
  }
  return found
}

/** Pure projection of exact committed scopes; never read Core's private database. */
export function projectDefinitionRuntimeEvidence(status: DefinitionRunProbe, reviewerStepId?: string): DeliveryRuntimeEvidence | null {
  if (status.status === 'unavailable' || !status.scopes) return null
  const commands: DeliveryRuntimeCommand[] = []
  const scopedReviews: NonNullable<DeliveryRuntimeEvidence['scopedReviews']> = []
  let derivation: DeliveryDerivation | null = null
  let derivationPath: string | null = null
  for (const scope of status.scopes) {
    if (!['succeeded', 'failed'].includes(scope.status) || !scope.attemptId || !isRecord(scope.output)) continue
    const output = scope.output
    if ((scope.kind === 'verify' || scope.kind === 'implementation-step' && output.phase === 'verify') && typeof output.receiptId === 'string' && Array.isArray(output.commands)) {
      for (const raw of output.commands) {
        if (commands.length >= RUNTIME_LIST_CAP) break
        if (!isRecord(raw) || typeof raw.command !== 'string' || !Number.isInteger(raw.exitCode)) continue
        const exitCode = raw.exitCode as number
        // Core's verify output carries the argv, the measured duration and a
        // bounded output: a bare "node" with an unknown duration told the
        // reviewer nothing about what actually ran.
        const args = Array.isArray(raw.args) ? raw.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 16) : []
        const output = typeof raw.output === 'string' ? raw.output.trim() : ''
        commands.push({ label: [raw.command, ...args].join(' ').slice(0, 200), outcome: exitCode === 0 ? 'passed' : 'failed', exitCode,
          durationMs: typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs) && raw.durationMs >= 0 ? raw.durationMs : null,
          required: true, hostRun: true, outputTail: output ? output.slice(-RUNTIME_OUTPUT_TAIL_CAP) : null,
          ...(typeof raw.repositoryId === 'string' && raw.repositoryId ? { repositoryId: raw.repositoryId.slice(0, 128) } : {}) })
      }
    }
    if (scope.kind === 'derive-change') {
      // The latest derive attempt wins (a repair visit supersedes the rejected one).
      const parsed = parseDerivation(output.derivation)
      if (parsed) { derivation = parsed; derivationPath = null }
      else if (typeof output.derivationPath === 'string' && output.derivationPath.length < 4096) { derivation = null; derivationPath = output.derivationPath }
    }
    const review = scope.status !== 'succeeded' ? null : scope.kind === 'implementation' ? parseRuntimeReview(output.review)
      : scope.kind === 'implementation-step' && output.phase === 'reviewer' ? parseRuntimeReview(output)
      : reviewerStepId === scope.nodePath && scope.kind === 'role-turn' ? parseRuntimeReview(output.structured ?? output) : null
    if (review) scopedReviews.push({ nodePath: scope.nodePath, scopeId: scope.scopeId, attemptId: scope.attemptId, review })
  }
  // Multiple branch verdicts have no defined aggregate confidence score.
  // Keep that absence explicit instead of letting the last branch win.
  const review = scopedReviews.length === 1 ? scopedReviews[0].review : null
  const findings = scopedReviews.length > 1 ? ['Multiple scoped reviewer verdicts; no aggregate confidence score is defined.'] : []
  if (!commands.length && !review && !findings.length && !derivation && !derivationPath) return null
  return { commands, checks: [], findings, review, scopedReviews, ...(derivation ? { derivation } : {}), ...(derivationPath ? { derivationPath } : {}) }
}

const DERIVATION_FILE_CAP = 512 * 1024
const DERIVATION_UNEXPLAINED_CAP = 200
const count = (value: unknown): number => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0

/** Parse Core's derivation report (inline node output or derivation.json). Null when it is not one. */
export function parseDerivation(value: unknown): DeliveryDerivation | null {
  if (!isRecord(value) || typeof value.files !== 'number' || typeof value.explained !== 'number') return null
  const listed = Array.isArray(value.unexplainedFiles) ? value.unexplainedFiles.filter((file): file is string => typeof file === 'string' && file.length > 0) : []
  const confidence = value.confidence === 'high' || value.confidence === 'medium' || value.confidence === 'low' ? value.confidence : null
  return {
    change: str(value.change, 128),
    files: count(value.files),
    explained: Math.min(count(value.explained), count(value.files)),
    unexplainedFiles: listed.slice(0, DERIVATION_UNEXPLAINED_CAP).map((file) => file.slice(0, 512)),
    unexplainedOmitted: Math.max(0, listed.length - DERIVATION_UNEXPLAINED_CAP) + count(value.unexplainedOmitted),
    confidence,
    requirementsAdded: count(value.requirementsAdded),
    requirementsModified: count(value.requirementsModified),
    tasks: count(value.tasks),
    transcriptTurnsUsed: count(value.transcriptTurnsUsed),
  }
}

/** Read a derivation.json Core wrote (bounded; null when absent or invalid). */
export function readDerivationFile(file: string, fsIo: Pick<EvidenceFsIO, 'fileExists' | 'readFile'>): DeliveryDerivation | null {
  try {
    if (!fsIo.fileExists(file)) return null
    const raw = fsIo.readFile(file)
    if (raw.length > DERIVATION_FILE_CAP) return null
    return parseDerivation(JSON.parse(raw))
  } catch {
    return null
  }
}

/**
 * Heal a persisted settle evidence whose units predate the runtime harvest:
 * for every unit with a run id but no `runtime` field, read the pipeline dir
 * now. Returns the healed evidence when anything was added, else null (so the
 * caller neither rewrites the row nor re-broadcasts). Pure apart from `fsIo`.
 */
export function healRuntimeEvidence(
  evidence: DeliverySettleEvidence,
  pipelineDir: string,
  fsIo: Partial<EvidenceFsIO> = {},
  definitionStatuses: ReadonlyMap<string, DefinitionRunProbe> = new Map(),
  options: { reviewBrief?: boolean; refreshMissingReview?: boolean } = {},
): DeliverySettleEvidence | null {
  const io: EvidenceFsIO = {
    readFile: fsIo.readFile ?? ((p) => fs.readFileSync(p, 'utf8')),
    listDir: fsIo.listDir ?? ((p) => fs.readdirSync(p)),
    fileExists: fsIo.fileExists ?? ((p) => fs.existsSync(p)),
    fileMtimeMs: fsIo.fileMtimeMs ?? ((p) => fs.statSync(p).mtimeMs),
  }
  let changed = false
  const units = evidence.units.map((unit) => {
    const healed = healUnitRuntime(unit)
    if (!options.reviewBrief || !healed.runId || healed.reviewBrief) return healed
    // Deliveries settled before the brief harvest (or recovered without a
    // pipeline dir) pick the brief up once the Core that wrote it is active.
    let reviewBrief: DeliveryReviewBriefRecord | null = null
    try {
      reviewBrief = readUnitReviewBrief({
        ticketId: healed.ticketId, runId: healed.runId, worktreePath: null,
        runtimeDir: path.join(pipelineDir, healed.runId),
        definitionStatus: definitionStatuses.get(healed.runId), reviewerStepId: healed.reviewerStepId,
      }, healed, io)
    } catch { reviewBrief = null }
    if (!reviewBrief) return healed
    changed = true
    return { ...healed, reviewBrief }
  })
  return changed ? { ...evidence, units } : null

  function healUnitRuntime(unit: DeliveryUnitEvidence): DeliveryUnitEvidence {
    // `refreshMissingReview`: a unit harvested without the reviewer verdict
    // (e.g. the retained ledger was unreadable at settle) reads it again.
    const refresh = options.refreshMissingReview === true && !!unit.runtime && !unit.runtime.review
    if (!unit.runId || unit.runtime && !refresh) return unit
    const definition = definitionStatuses.get(unit.runId)
    if (definition?.status === 'unavailable' || !definition && unit.runtime !== undefined && !refresh) return unit
    let runtime: DeliveryRuntimeEvidence | null = null
    try { runtime = definition ? projectDefinitionRuntimeEvidence(definition, unit.reviewerStepId) : readRuntimeEvidence(path.join(pipelineDir, unit.runId), unit.runId, io) } catch { runtime = null }
    if (!runtime || refresh && !runtime.review) return unit
    changed = true
    const confidence = unit.confidence ?? (runtime.review && runtime.review.score !== null
      ? { changeName: null, overall: runtime.review.score, aspects: runtime.review.aspects, flags: runtime.review.issues, raw: null }
      : null)
    return { ...unit, runtime, confidence }
  }
}

/**
 * Whether the active Core announces the reviewer risk brief (`reviewBrief: 1`
 * from `runtime api`). Any failure reads as "not announced", so an older or
 * missing Core leaves settle evidence exactly as it was.
 */
export async function coreAnnouncesReviewBrief(): Promise<boolean> {
  try {
    const { loadCoreAgentRuntime } = await import('../../agent-runtime/runtime/agent-runtime-loader')
    return (await loadCoreAgentRuntime()).api?.capabilities?.reviewBrief === 1
  } catch {
    return false
  }
}

/**
 * The evidence of a multi-repository delivery as a whole: its group row records none,
 * each repository delivery records its own. One run reviews and verifies every
 * repository, so a unit is kept once per ticket and run (the first repository's,
 * which is the primary one in listing order); human rules are merged by text. Null
 * when no repository recorded evidence. The harvest is the weakest one recorded.
 */
export function groupSettleEvidence(children: ReadonlyArray<DeliverySettleEvidence | null>): DeliverySettleEvidence | null {
  const present = children.filter((item): item is DeliverySettleEvidence => item !== null)
  if (!present.length) return null
  const units: DeliveryUnitEvidence[] = [], seen = new Set<string>()
  for (const unit of present.flatMap((item) => item.units)) {
    const key = JSON.stringify([unit.ticketId, unit.runId ?? null])
    if (seen.has(key)) continue
    seen.add(key); units.push(unit)
  }
  const rank = { ok: 0, partial: 1, failed: 2 } as const
  const harvest = present.map((item) => item.harvest).reduce((worst, next) => (rank[next] > rank[worst] ? next : worst), 'ok' as DeliverySettleEvidence['harvest'])
  const rules = present.flatMap((item) => item.humanRules ?? [])
  const humanRules = rules.filter((rule, index) => rules.findIndex((other) => JSON.stringify(other) === JSON.stringify(rule)) === index)
  return { schemaVersion: 1, harvest, harvestedAt: present.map((item) => item.harvestedAt).sort().at(-1)!, units, ...(humanRules.length ? { humanRules } : {}) }
}

/** Parse a persisted settle_evidence column value (null-tolerant). */
export function readSettleEvidence(raw: string | null | undefined): DeliverySettleEvidence | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as DeliverySettleEvidence
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.units)) return null
    return parsed
  } catch {
    return null
  }
}
