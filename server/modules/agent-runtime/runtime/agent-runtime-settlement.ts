import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { appendEvent, type DbInstance } from '../../../db'
import { checkCoreCompletion } from '../../../core-execution'
import { readCoreCompletion } from '../../../core-completion'
import { commitWorktreeAndVerify, defaultGitRunner } from '../../../worktree-manager'
import { claimPrDeliveryOperation, releasePrDeliveryOperation, transitionClaimedDecision, getPrDelivery, toPrDeliverySnapshot, toRailPrStateMessage, type RailPrDeliveryRow } from '../../delivery/runtime/rail-pr-store'
import { refreshRepositoryDeliveryGroup } from '../../delivery/runtime/multi-repo-execution'
import { formatConventionalSubject } from '../../delivery/runtime/pr-naming'
import { settleRunEvidence } from '../../loops/runtime/loop-run-evidence'
import type { WsMessage } from '../../../types'

/** Complete the host's local settlement after Core recovery. Never pushes or merges. */
export async function settleRuntimeContinuation(input: {
  db: DbInstance; projectId: string; runId: string; contextPath: string; cwd: string; env: NodeJS.ProcessEnv; broadcast?: (message: WsMessage) => void
}, dependencies: {
  verify: typeof checkCoreCompletion | ((contextPath: string, cwd: string, env: NodeJS.ProcessEnv, runId: string) => { valid: boolean; reason?: string })
  git: typeof defaultGitRunner | Pick<typeof defaultGitRunner, 'run'>
  commit: typeof commitWorktreeAndVerify | ((...args: Parameters<typeof commitWorktreeAndVerify>) => ReturnType<typeof commitWorktreeAndVerify>)
  evidence?: typeof settleRunEvidence
} = { verify: checkCoreCompletion, git: defaultGitRunner, commit: commitWorktreeAndVerify }): Promise<void> {
  const { db, runId } = input
  const verified = dependencies.verify(input.contextPath, input.cwd, input.env, runId)
  if (!verified.valid) throw new Error(verified.reason ?? 'Core completion is not verified')
  const frozen = JSON.parse(fs.readFileSync(input.contextPath, 'utf8')) as { runId: string; repositories: Array<{ path: string }> }
  if (frozen.runId !== runId) throw new Error('Runtime identity changed')
  const all = (db.prepare('SELECT * FROM rail_pr_deliveries').all() as RailPrDeliveryRow[]).filter(row => toPrDeliverySnapshot(row).runIds.includes(runId))
  const parents = new Set(all.map(row => row.parent_delivery_id).filter((id): id is string => !!id))
  const rows = all.filter(row => !parents.has(row.id) && row.decision === 'implementation_failed')
  if (all.some(row => parents.has(row.id) && ['discarded', 'superseded', 'merged', 'completed'].includes(row.decision))) throw new Error('Delivery is no longer available for recovery')
  const token = randomUUID(), claimed: RailPrDeliveryRow[] = []
  const updates: Array<{ row: RailPrDeliveryRow; branches: ReturnType<typeof toPrDeliverySnapshot>['branches'] }> = []
  // The first event this settlement appends; null until it has appended one.
  let firstSeq: number | null = null
  const gitText = async (args: string[], cwd: string) => {
    const result = await dependencies.git.run(args, cwd)
    if (result.code !== 0) throw new Error(`Cannot inspect recovered worktree: ${result.stderr}`)
    return result.stdout.trim()
  }
  try {
    // Claim the entire group before Git effects; a concurrent discard must win or lose atomically.
    db.transaction(() => {
      for (const row of all.filter(row => parents.has(row.id) || rows.includes(row))) {
        if (!claimPrDeliveryOperation(db, row.id, row.decision, 'recover-and-retry', token)) throw new Error('Delivery is busy; retry settlement after its current operation')
        claimed.push(row)
      }
    })()
    for (const row of rows) {
      if (row.pr_url) throw new Error('An existing PR requires explicit delivery recovery')
      if (!toPrDeliverySnapshot(row).branches.some(unit => unit.runId === runId)) throw new Error('Delivery has no branch recorded for this runtime')
      for (const unit of toPrDeliverySnapshot(row).branches.filter(unit => unit.runId === runId)) {
        if (!unit.worktreePath || !frozen.repositories.some(repo => repo.path === unit.worktreePath) || fs.realpathSync(unit.worktreePath) !== unit.worktreePath) throw new Error('Recovered worktree no longer matches the frozen runtime scope')
        if (await gitText(['branch', '--show-current'], unit.worktreePath) !== unit.branch) throw new Error('Recovered worktree branch changed')
      }
    }
    for (const row of rows) {
      const branches = toPrDeliverySnapshot(row).branches
      for (const unit of branches.filter(unit => unit.runId === runId)) {
        const subject = formatConventionalSubject({ type: 'chore', change: 'recover follow-up', ref: unit.ticketId > 0 ? String(unit.ticketId) : '' })
        const message = `${subject}\n\nRun: ${runId.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')}`
        const result = await dependencies.commit(dependencies.git, unit.worktreePath!, message, unit.overlayExcludes ?? [])
        if (!result.clean || result.error) throw new Error(result.error ?? 'Recovered worktree still contains uncommitted changes')
        const sha = await gitText(['rev-parse', 'HEAD'], unit.worktreePath!)
        if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new Error('Invalid recovered commit')
        Object.assign(unit, { succeeded: true, implementationOutcome: 'succeeded', deliveryOutcome: sha !== unit.initialSha ? 'ready' : 'no_changes', finalSha: sha, changed: sha !== unit.initialSha, failureCode: null })
      }
      updates.push({ row, branches })
    }
    const finalCheck = dependencies.verify(input.contextPath, input.cwd, input.env, runId)
    if (!finalCheck.valid) throw new Error(finalCheck.reason ?? 'Candidate changed during settlement')
    const core = await readCoreCompletion(input)
    db.transaction(() => {
      for (const { row, branches } of updates) {
        const ready = branches.every(unit => unit.succeeded)
        const noChanges = ready && branches.every(unit => unit.changed === false)
        if (!transitionClaimedDecision(db, row.id, row.decision, noChanges ? 'no_changes' : 'on_review', token, {
          branches, implementationOutcome: ready ? 'succeeded' : 'partially_succeeded', deliveryOutcome: noChanges ? 'no_changes' : 'ready',
          statusCode: noChanges ? 'no_changes' : ready ? 'ready_for_review' : 'partial_success', statusDetail: null,
          ...(branches.length === 1 ? { deliverySha: branches[0].finalSha } : {}),
        })) throw new Error('Delivery changed during runtime settlement')
        for (const unit of branches.filter(unit => unit.runId === runId)) db.prepare("UPDATE rail_worktrees SET merge_state = 'built', updated_at = datetime('now') WHERE run_id = ? AND worktree_path = ?").run(runId, unit.worktreePath)
      }
      for (const parentId of parents) refreshRepositoryDeliveryGroup(db, parentId)
      db.prepare("UPDATE jobs SET status = 'completed', exit_code = 0 WHERE id = ?").run(runId)
      db.prepare("UPDATE loop_runs SET status = 'completed', final_outcome = 'success' WHERE id = ?").run(runId)
      let seq = (db.prepare('SELECT COALESCE(MAX(seq), -1) + 1 AS seq FROM events WHERE job_id = ?').get(runId) as { seq: number }).seq
      firstSeq = seq
      const lastStep = db.prepare("SELECT payload FROM events WHERE job_id = ? AND event_type = 'loop_step' ORDER BY seq DESC LIMIT 1").get(runId) as { payload: string } | undefined
      const lastEnd = db.prepare("SELECT payload FROM events WHERE job_id = ? AND event_type = 'loop_step_end' ORDER BY seq DESC LIMIT 1").get(runId) as { payload: string } | undefined
      if (lastStep && lastEnd) {
        const step = JSON.parse(lastStep.payload), end = JSON.parse(lastEnd.payload)
        // Supersede only this implementation step, never an unrelated shell/decider failure.
        if (step.kind === 'ai-step' && step.template === '{{cmd:implement}}' && end.index === step.index && end.nodeId === step.nodeId && end.status === 'failed') {
          const job = db.prepare('SELECT duration_ms FROM jobs WHERE id = ?').get(runId) as { duration_ms: number | null }
          appendEvent(db, runId, seq++, { event_type: 'loop_step_end', source: 'stdout', payload: JSON.stringify({ index: step.index, nodeId: step.nodeId, status: 'ok', exitCode: 0, durationMs: job.duration_ms ?? end.durationMs, recovered: true }) })
        }
      }
      const oldCompletion = db.prepare("SELECT payload FROM events WHERE job_id = ? AND event_type = 'loop_completion' ORDER BY seq DESC LIMIT 1").get(runId) as { payload: string } | undefined
      let previous: Record<string, unknown> = {}
      try { previous = oldCompletion ? JSON.parse(oldCompletion.payload) : {} } catch { /* old event format */ }
      const usage = db.prepare('SELECT total_cost_usd,num_turns FROM jobs WHERE id = ?').get(runId) as { total_cost_usd: number | null; num_turns: number | null }
      appendEvent(db, runId, seq, { event_type: 'loop_completion', source: 'stdout', payload: JSON.stringify({ ...previous, version: 1, execution: 'success', core, turns: usage.num_turns, costUsd: usage.total_cost_usd, recovered: true }) })
      appendEvent(db, runId, seq + 1, { event_type: 'log', source: 'stdout', payload: JSON.stringify({ line: '[runtime] Recovery verified and local delivery prepared for review. The original failed attempt remains in history. No PR was published.' }) })
    })()
    // The run is a success from here on, so what that success rests on is read again now. The failed
    // settlement recorded none (flags qualify a success only): without this record the recovered
    // delivery would count as a clean one. Core's own completion decides: `verified` stands as a full
    // verification; anything else Core accepts here (`with-exceptions`), or a completion that cannot
    // be read back, is recorded as not verified on the delivered tree. A flag the attempt already
    // recorded stays, and so does a flaky pass the run stepped through. This path settles the
    // pipeline engine only (a definition run owns its own settlement), so there are no committed
    // node outputs to read and no probe is passed. The record is numbered after the events appended
    // above, which are committed by now. Never throws.
    await (dependencies.evidence ?? settleRunEvidence)(db, runId, {
      outcome: 'success',
      completion: { ok: true, verified: core?.completion.validation === 'verified', reasons: core?.completion.reasons ?? [] },
    })
  } finally { for (const row of claimed) releasePrDeliveryOperation(db, row.id, token) }
  for (const id of new Set([...updates.map(update => update.row.id), ...parents])) {
    const row = getPrDelivery(db, id)
    try { if (row) input.broadcast?.(toRailPrStateMessage(input.projectId, toPrDeliverySnapshot(row))) } catch { /* durable state remains authoritative */ }
  }
  // Exactly what this settlement appended, the evidence record included, in order.
  const events = firstSeq === null ? [] : db.prepare('SELECT seq,event_type,source,payload,timestamp FROM events WHERE job_id = ? AND seq >= ? ORDER BY seq ASC').all(runId, firstSeq) as Array<{ seq: number; event_type: string; source: string; payload: string; timestamp: string }>
  for (const event of events) {
    try { input.broadcast?.({ type: 'event', projectId: input.projectId, jobId: runId, ...event }) } catch { /* replay remains available */ }
  }
}
