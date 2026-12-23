/**
 * The independent review of a Spec's work: an agent of its own, with fresh eyes and
 * read-only, judges the work against the Spec. Specrails measures the change, hands
 * it over as a file, runs the reviewer and writes its findings into the Spec, where
 * a later session takes them up instead of starting again.
 */
import { execFileSync } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { SpecRecordError, applyReview, nextReview, openFindings, type ReviewRound } from '../../specs/domain/spec-record'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { changeSpec, loadSpec, specRules, type SpecChange } from '../../specs/runtime/spec-records'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import type { DriverDescriptor, ProjectionOp } from '../../agent-sessions'
import { parseReview, reviewSystemPrompt, reviewUserPrompt, type ReviewMaterial } from '../domain/reviewer'
import { readOnlyPolicy, runAgentOnce, type AgentSessionHost } from './agent-run'
import { coreWorkspace, type BuildEnv } from './build-service'
import { changesBetween, effectiveBase, measureChange } from './change-measure'
import { HarnessFailure } from './harness-failure'
import { checkoutExclusions, checkoutsInUse, readStoredVerification } from './spec-workspace'
import { SPECRAILS } from '../../specs/domain/spec-history'

const DIFF_FILE_LIMIT = 2 * 1024 * 1024

export interface ReviewerChoice { driver: string; model: string; effort?: string }
export interface ReviewDeps {
  host: AgentSessionHost
  /** The session host scope of the project. */
  scope: string
  reviewer: ReviewerChoice
  onOps?: (ops: ProjectionOp[]) => void
  /** Injectable for tests: the diff of a checkout against a commit, as text. */
  diff?: (repoPath: string, baseSha: string, tree: string) => string
}
interface ReviewOutcome { change: SpecChange; round: ReviewRound; /** New findings of a check round that were left out: not about what changed. */ dropped: number; usage?: unknown }

/** `bases`: the commit each repository's work was measured from (see effectiveBase); a round without them used the checkout's start. */
interface RoundFile { round: number; trees: Record<string, string>; bases?: Record<string, string> }
const roundsDir = (env: BuildEnv, id: number): string => path.join(specRecordDir(env.projectHome, id), 'reviews')
function readRound(env: BuildEnv, id: number, round: number): RoundFile | undefined {
  try { return JSON.parse(fs.readFileSync(path.join(roundsDir(env, id), String(round), 'round.json'), 'utf8')) as RoundFile } catch { return undefined }
}
/**
 * Whether the work is now measured from another base than the last review read it from: the branch took
 * its base branch in since (to clear a conflict). That review read other work, whatever the content.
 */
export function baseMovedSinceReview(env: BuildEnv, id: number, reviews: number = loadSpec(env, id).record.reviews.length): boolean {
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace || reviews === 0) return false
  const last = readRound(env, id, reviews)
  if (!last) return false
  return workspace.repositories.some(repository => (last.bases?.[repository.id] ?? repository.baseSha) !== effectiveBase(repository))
}

function defaultDiff(repoPath: string, baseSha: string, tree: string): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '--no-color', baseSha, tree], { cwd: repoPath, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

/**
 * Runs the review that comes next: the full one first, then at most two that only
 * check. Refused when no review is left; the person can ask for a new full one
 * (`full: true`). When the branch took its base in since the last round, that round
 * read other work: one more check reads this one, used up or not.
 */
export async function reviewSpec(env: BuildEnv, id: number, deps: ReviewDeps, options: { full?: boolean; signal?: AbortSignal } = {}): Promise<ReviewOutcome> {
  refuseElsewhere(env.ownership, { spec: id })
  const { record } = loadSpec(env, id)
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace) throw new SpecRecordError('not-building', 'This Spec is not being built yet: it has no checkout.')
  const planned = options.full ? 'full' : nextReview(record)
  const next = planned === 'exhausted' && baseMovedSinceReview(env, id, record.reviews.length) ? 'check' : planned
  if (next === 'exhausted') throw new SpecRecordError('invalid-state', 'The reviews of this Spec are used up: one full and two checks. Only the person can ask for a new full review.')
  const round = record.reviews.length + 1
  const directory = path.join(roundsDir(env, id), String(round))
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const previous = next === 'check' ? readRound(env, id, record.reviews.length) : undefined
  const trees: Record<string, string> = {}
  const bases: Record<string, string> = {}
  const changedSince: string[] = []
  const repositories: ReviewMaterial['repositories'] = []
  const touchedTests: string[] = []
  for (const repository of workspace.repositories) {
    const base = effectiveBase(repository)
    bases[repository.id] = base
    const measured = measureChange(repository.path, base, checkoutExclusions(repository))
    trees[repository.id] = measured.tree
    const prefix = workspace.repositories.length > 1 ? `${repository.id}/` : ''
    touchedTests.push(...measured.touchedTests.map(file => prefix + file))
    const earlier = previous?.trees[repository.id]
    const own = measured.files.map(file => file.replace(/ \((added|deleted)\)$/, ''))
    // What the branch took in from its base since the work started is not what the work changed since the last round.
    const fromBase = base === repository.baseSha ? new Set<string>() : new Set(changesBetween(repository.path, repository.baseSha, base).map(file => file.path))
    if (next === 'check') changedSince.push(...(earlier ? changesBetween(repository.path, earlier, measured.tree).map(file => file.path).filter(file => own.includes(file) || !fromBase.has(file)).map(file => prefix + file) : own.map(file => prefix + file)))
    const text = (deps.diff ?? defaultDiff)(repository.path, base, measured.tree)
    const diffFile = path.join(directory, `${repository.id}.diff`)
    fs.writeFileSync(diffFile, text.length > DIFF_FILE_LIMIT ? text.slice(0, DIFF_FILE_LIMIT) + '\n[The diff is longer than this file shows: read the changed files in the checkout for the rest.]\n' : text, { mode: 0o600 })
    repositories.push({ id: repository.id, name: repository.name, path: repository.path, baseSha: base, changedFiles: measured.files, ...(measured.truncated ? { truncated: true } : {}), diffFile })
  }
  const stored = readStoredVerification(env.projectHome, id)
  const material: ReviewMaterial = { record, rules: specRules(env, record).rules, kind: next, repositories, touchedTests, ...(stored.last ? { verification: stored.last } : {}),
    ...(next === 'check' ? { openFindings: openFindings(record), changedSinceLastReview: [...new Set(changedSince)] } : {}) }
  const candidateHash = await env.verification.identify(coreWorkspace(env, id, workspace, directory))
  const client = await deps.host.acquire(deps.scope).catch(error => { throw new HarnessFailure(`The agent session host is not available: ${error instanceof Error ? error.message : String(error)}`, error) })
  const driver = (client.initialize?.drivers ?? []).find((item: DriverDescriptor) => item.id === deps.reviewer.driver)
  let failure: unknown
  for (let attempt = 1; attempt <= 2; attempt++) {
    const startedAt = new Date()
    try {
      // A name of its own each time: Core never opens one again, and a round whose review failed or was cut is reviewed again.
      const answer = await runAgentOnce(deps.host, { scope: deps.scope, sessionId: `review:${id}:${round}:${randomUUID()}`, driver: deps.reviewer.driver, model: deps.reviewer.model, ...(deps.reviewer.effort ? { effort: deps.reviewer.effort } : {}),
        cwd: workspace.repositories[0]!.path, systemPrompt: reviewSystemPrompt(next), prompt: reviewUserPrompt(material), policy: readOnlyPolicy(driver), metadata: { surface: 'review', specId: id, round },
        ...(deps.onOps ? { onOps: deps.onOps } : {}), ...(options.signal ? { signal: options.signal } : {}) })
      const parsed = parseReview(answer.text, material)
      try {
        env.noteModelCall?.({ kind: 'reviewer', specId: id, ...(record.conversationId ? { conversationId: record.conversationId } : {}), provider: deps.reviewer.driver, model: answer.usage.model ?? deps.reviewer.model, startedAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(),
          tokensIn: answer.usage.inputTokens, tokensOut: answer.usage.outputTokens, tokensCacheRead: answer.usage.cacheReadTokens, tokensCacheCreate: answer.usage.cacheWriteTokens, costUsd: answer.usage.costUsd, costEstimated: answer.usage.costEstimated, ok: parsed !== null && parsed !== undefined })
      } catch { /* the accounts never stop a review */ }
      if (!parsed) { failure = new Error('The reviewer did not answer in the form it was asked for.'); continue }
      const change = changeSpec<ReviewRound>(SPECRAILS, env, id, (current, at) => { const applied = applyReview(current, { kind: next, candidateHash, summary: parsed.summary, findings: parsed.findings, closed: parsed.closed, reviewer: `${deps.reviewer.driver}/${deps.reviewer.model}` }, at); return { record: applied.record, value: applied.round } })
      fs.writeFileSync(path.join(directory, 'round.json'), JSON.stringify({ round, trees, bases } satisfies RoundFile, null, 2) + '\n', { mode: 0o600 })
      env.ownership?.publish()
      return { change, round: change.value!, dropped: parsed.dropped, usage: answer.usage }
    } catch (error) {
      // Cut from outside: not a reviewer to try again.
      if (options.signal?.aborted) throw options.signal.reason
      if (error instanceof SpecRecordError) throw error
      failure = error
    }
  }
  throw failure instanceof HarnessFailure ? failure : new HarnessFailure(`The review could not be done: ${failure instanceof Error ? failure.message : String(failure)}`, failure)
}
