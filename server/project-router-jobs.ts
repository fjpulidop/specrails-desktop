import { runQuestionFrom, runQuestionFromStatus } from './shared/run-question'
// Domain routes extracted from project-router.ts (jobs).
// Registered on the shared router by createProjectRouter — behaviour-preserving.
import { isRuntimeContinuationActive, cancelRuntimeContinuation, activeRuntimeContinuationIds } from './modules/agent-runtime/runtime/agent-runtime-controls-router'
import { Request, Response } from 'express'
import { newId as uuidv4 } from './ids'
import {
  getJob, getJobEvents, purgeJobs, deleteJob, getProjectActivity, getStats, getPipelineJobs, getJobsWithTelemetry, hasJobTelemetry,
  JobRecoveryPendingError
} from './db'
import {
  ClaudeNotFoundError,
  InvalidJobDependencyError,
  JobNotFoundError,
  JobAlreadyTerminalError
} from './modules/execution/runtime/queue-manager'
import { isInteractiveJobsEnabled } from './feature-flags'
import type { JobPriority } from './types'
import { VALID_PRIORITIES } from './types'
import { computeJobPhaseBreakdown } from './modules/execution/runtime/job-phase-breakdown'
import { getAdapter } from './providers'
import { getPhaseStates } from './hooks'
import { isSpecsSmashKillSwitchActive } from './modules/conversations/runtime/explore-smash'
import {
  claimIdempotentJob,
  findIdempotentJob,
  fingerprintJobSpawn,
  JobSpawnIdempotencyConflictError,
  JobSpawnIdempotencyReplayError,
} from './modules/execution/runtime/job-spawn-idempotency'
import {
  getModelsForProvider, isValidModelForProvider,
  type SpecProvider
} from './modules/specs/runtime/spec-models'
import { resolveProvider, validateRequestedProvider } from './provider-selection'
import type { JobRow } from './types'
import type { DbInstance } from './db'
import { getProjectSettings } from './db'
import type { ProjectContext } from './project-registry'
import { mobileTestRunView } from './modules/tapflow'
import { projectEnvFileSecretValues, redactEnvValues } from './worktree-env-files'
import { getLoopRun } from './modules/loops/runtime/loop-runs-store'
import { readRunAttempts } from './modules/loops/runtime/run-attempts'
import { getProjectMetrics } from './modules/accounting/runtime/metrics'
import { getQueuedJobForListing, listUnifiedJobs } from './modules/execution/runtime/job-listing'
import {
  extractTicketIdsFromCommand,
  readStore,
  resolveTicketsFromCommand,
  resolveTicketStoragePath,
} from './modules/specs/runtime/ticket-store'
import { registerBackgroundProcessRoutes } from './project-router-background-processes'
import { registerMissionResourceRoutes } from './project-router-mission-resources'
import { createAgentAuditService } from './modules/audit'
import { readChainResolution, readJobDiagnosis, readFailureAnalysis, writeFailureAnalysis, type StoredFailureAnalysis } from './modules/recovery/adapters/sqlite'
import { analysisLanguage, evidenceHash, failureAnalysisPrompt, failureEvidence, parseFailureAnalysis, resolutionKindsFor, type FailureEvidence } from './modules/recovery'
import { createFileSummaryGenerator } from './modules/code/runtime/file-summary-generator'
import type { GenerateOutput } from './modules/code/runtime/file-summary-manager'
import { recordInvocation } from './modules/accounting/runtime/ai-invocations'
import { registerAgentAuditHttp } from './modules/audit/adapters/http'
import { createSqliteAgentActionStore } from './modules/audit/adapters/sqlite'
import {
  type ProjectRoutesDeps, resolveDefaultSpecModel
} from './project-router-helpers'
import { readLimitPause } from './modules/loops/runtime/loop-limit-pauses'
import { readRunHolds, runHoldSources, runPauseControl } from './modules/loops/runtime/loop-run-hold'

export function registerJobsRoutes(deps: ProjectRoutesDeps): void {
  const { router, ctx, ticketPath } = deps
  // ─── Queue / Spawn routes ────────────────────────────────────────────────────

  router.post('/:projectId/spawn', (req: Request, res: Response) => {
    const {
      command,
      priority,
      dependsOnJobId,
      pipelineId,
      profileName,
      aiEngine,
      model,
      rerunOfJobId,
    } = req.body ?? {}
    if (
      rerunOfJobId !== undefined
      && (typeof rerunOfJobId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(rerunOfJobId))
    ) {
      res.status(400).json({ error: 'rerunOfJobId must be 1-128 URL-safe characters' })
      return
    }

    const c = ctx(req)
    const rerunSource = typeof rerunOfJobId === 'string'
      ? getJob(c.db, rerunOfJobId)
      : undefined
    if (typeof rerunOfJobId === 'string' && !rerunSource) {
      res.status(404).json({ error: 'Rerun source job not found' })
      return
    }
    if (
      rerunSource
      && rerunSource.status !== 'completed'
      && rerunSource.status !== 'failed'
    ) {
      res.status(409).json({ error: 'Only completed or failed jobs can be rerun' })
      return
    }

    // A rerun is server-owned: never trust duplicated command/provider/model/
    // profile metadata from the client. The exact command retains ticket
    // identity, while the persisted job + profile snapshot retain execution
    // identity. Jobs do not persist reasoning effort or launch-surface origin,
    // so this route deliberately does not manufacture either value.
    const effectiveCommand = rerunSource?.command ?? command
    const effectiveAiEngine = rerunSource?.provider ?? (rerunSource ? undefined : aiEngine)
    const requestedModel = rerunSource?.model ?? (rerunSource ? undefined : model)
    const requestedProfileName = rerunSource
      ? (rerunSource.profile_name ?? null)
      : profileName
    if (!effectiveCommand || typeof effectiveCommand !== 'string' || !effectiveCommand.trim()) {
      res.status(400).json({ error: 'command is required' })
      return
    }
    if (priority !== undefined && !VALID_PRIORITIES.has(priority)) {
      res.status(400).json({ error: 'priority must be one of: low, normal, high, critical' })
      return
    }
    if (
      dependsOnJobId !== undefined &&
      (typeof dependsOnJobId !== 'string' || !dependsOnJobId.trim())
    ) {
      res.status(400).json({ error: 'dependsOnJobId must be a non-empty string' })
      return
    }
    const normalizedDependsOnJobId = typeof dependsOnJobId === 'string'
      ? dependsOnJobId.trim()
      : undefined
    // profileName accepts: undefined (default resolution), null (force legacy), string (explicit)
    const normalizedProfileName: string | null | undefined =
      requestedProfileName === null ? null
        : typeof requestedProfileName === 'string' && requestedProfileName.trim() ? requestedProfileName.trim()
          : undefined
    const idempotencyKey = req.get('Idempotency-Key')
    if (idempotencyKey !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
      res.status(400).json({ error: 'Idempotency-Key must be 1-128 URL-safe characters' })
      return
    }
    // aiEngine: optional per-job provider override; must be installed on the
    // project. Omitting it runs on the project's primary provider.
    const engineCheck = validateRequestedProvider(c.project, effectiveAiEngine)
    if (!engineCheck.ok) {
      res.status(400).json({ error: engineCheck.error })
      return
    }
    let normalizedModel: string | undefined
    if (requestedModel !== undefined && requestedModel !== null) {
      if (
        typeof requestedModel !== 'string'
        || !isValidModelForProvider(requestedModel, engineCheck.provider as SpecProvider)
      ) {
        // Some older non-alias providers persisted the provider-reported full
        // model ID rather than the launch alias. Preserve their historical
        // rerun behaviour (provider default) while failing closed for adapters
        // that advertise exact custom aliases such as Kimi.
        if (
          rerunSource
          && getAdapter(engineCheck.provider).capabilities.customModelAliases !== true
        ) {
          normalizedModel = undefined
        } else {
          res.status(400).json({
            error: `model is not valid for provider "${engineCheck.provider}"`,
            allowed: getModelsForProvider(engineCheck.provider as SpecProvider),
          })
          return
        }
      } else {
        normalizedModel = requestedModel
      }
    }
    try {
      const normalizedPriority = (priority as JobPriority) ?? 'normal'
      const spawnFingerprint = idempotencyKey ? fingerprintJobSpawn({
        command: effectiveCommand,
        priority: normalizedPriority,
        dependsOnJobId: normalizedDependsOnJobId ?? null,
        pipelineId: pipelineId || null,
        profileName: normalizedProfileName === undefined ? '__project_default__' : normalizedProfileName,
        provider: effectiveAiEngine ? engineCheck.provider : null,
        model: normalizedModel ?? null,
        rerunOfJobId: rerunOfJobId ?? null,
      }) : null
      if (idempotencyKey && spawnFingerprint) {
        const existingJobId = findIdempotentJob(c.db, idempotencyKey, spawnFingerprint)
        if (existingJobId) {
          res.status(202).json({ jobId: existingJobId, position: null, idempotentReplay: true })
          return
        }
      }

      // Preassign the id and commit queued_jobs + the idempotency claim in
      // QueueManager's ONE outer transaction. QueueManager broadcasts/drains
      // only after that commit, so a crash can expose neither an unclaimed job
      // nor a ledger entry whose job was never admitted.
      const preparedJobId = idempotencyKey ? uuidv4() : null
      const enqueueOptions = {
        dependsOnJobId: normalizedDependsOnJobId,
        pipelineId: pipelineId || undefined,
        ...(normalizedProfileName !== undefined
          ? { profileName: normalizedProfileName }
          : {}),
        provider: effectiveAiEngine ? engineCheck.provider : undefined,
        ...(normalizedModel ? { model: normalizedModel } : {}),
      }
      const job = idempotencyKey && spawnFingerprint && preparedJobId
        ? c.queueManager.enqueue(effectiveCommand, normalizedPriority, enqueueOptions, {
            jobId: preparedJobId,
            commit: (db) => claimIdempotentJob(
              db,
              idempotencyKey,
              spawnFingerprint,
              preparedJobId,
            ),
          })
        : c.queueManager.enqueue(effectiveCommand, normalizedPriority, enqueueOptions)
      const position = job.queuePosition ?? 0
      res.status(202).json({ jobId: job.id, position })
    } catch (err) {
      if (err instanceof ClaudeNotFoundError) {
        res.status(400).json({ error: err.message })
      } else if (err instanceof InvalidJobDependencyError) {
        res.status(409).json({ error: err.message })
      } else if (err instanceof JobSpawnIdempotencyReplayError) {
        res.status(202).json({ jobId: err.jobId, position: null, idempotentReplay: true })
      } else if (err instanceof JobSpawnIdempotencyConflictError) {
        res.status(409).json({ error: err.message })
      } else {
        console.error('[project-router] spawn error:', err)
        res.status(500).json({ error: 'Internal server error' })
      }
    }
  })

  // ─── Pipeline routes ──────────────────────────────────────────────────────────
  // NOTE: Ad-hoc pipeline creation removed — use rails (templates) instead.
  // The GET route remains for viewing existing pipeline status.

  router.get('/:projectId/pipelines/:pipelineId', (req: Request, res: Response) => {
    const { db } = ctx(req)
    const pipelineId = req.params.pipelineId as string
    const jobs = getPipelineJobs(db, pipelineId)
    if (jobs.length === 0) {
      res.status(404).json({ error: 'Pipeline not found' })
      return
    }
    const allCompleted = jobs.every(j => j.status === 'completed')
    const anyFailed = jobs.some(j => ['failed', 'skipped', 'canceled', 'zombie_terminated'].includes(j.status))
    const status = allCompleted ? 'completed' : anyFailed ? 'failed' : 'running'
    res.json({ pipelineId, status, jobs })
  })

  router.get('/:projectId/state', (req: Request, res: Response) => {
    const { queueManager, project } = ctx(req)
    res.json({
      projectName: project.name,
      projectId: project.id,
      phases: getPhaseStates(project.id),
      busy: queueManager.getActiveJobId() !== null,
      currentJobId: queueManager.getActiveJobId(),
      featureFlags: {
        smash: !isSpecsSmashKillSwitchActive(),
      },
    })
  })

  registerBackgroundProcessRoutes(deps)
  registerMissionResourceRoutes(deps)

  // Returns the resolved default model for Add Spec + the full provider
  // allow-list so the modal can render its picker without maintaining its
  // own copy of the model lists. Source of truth is `server/modules/specs/runtime/spec-models.ts`.
  router.get('/:projectId/default-spec-model', (req: Request, res: Response) => {
    const { project } = ctx(req)
    // Multi-provider: an optional ?provider= query selects which engine's models
    // to return. It must be one the project actually has installed; an invalid
    // or omitted value falls back to the project's primary provider. The
    // response also lists every installed provider so the Add Spec modal can
    // render its AI Engine selector without a second round-trip.
    const provider = resolveProvider(project, typeof req.query.provider === 'string' ? req.query.provider : undefined) as SpecProvider
    const model = resolveDefaultSpecModel({ projectPath: project.path, slug: project.slug, provider })
    const allowed = getModelsForProvider(provider)
    const adapter = getAdapter(provider)
    res.json({
      model,
      provider,
      allowed,
      providers: project.providers,
      customModelAliases: adapter.capabilities.customModelAliases === true,
    })
  })

  // Cancellation is idempotent and intentionally separate from history
  // deletion. A stale UI request that races with natural completion must never
  // erase the just-finished job and its telemetry.
  router.post('/:projectId/jobs/:id/cancel', (req: Request, res: Response) => {
    const id = req.params.id as string
    const c = ctx(req)
    if (cancelRuntimeContinuation(c, id)) { res.json({ ok: true, status: 'canceling' }); return }
    // A loop run is backed by a job row but is NOT a QueueManager job — it is
    // driven by the LoopRunManager. Cancel it through the engine (which settles
    // it 'stopped' → finishJob('canceled') + releases the rail's tickets).
    if (c.railLoopRuns?.has(id)) {
      c.loopRunManager?.cancel(id)
      res.json({ ok: true, status: 'canceling' })
      return
    }
    try {
      const result = c.queueManager.cancel(id)
      res.json({ ok: true, status: result })
    } catch (err) {
      if (err instanceof JobNotFoundError) {
        // STANDALONE loop runs (railIndex=null, POST /loop-runs) never enter
        // railLoopRuns, so they fall through to the queue and land here while
        // the loop is still executing — cancel through the engine instead of
        // 404ing with a live child (the mission-modal "cancel did nothing" bug).
        const loopRun = getLoopRun(c.db, id)
        if (loopRun) {
          if ((loopRun.status === 'running' || loopRun.status === 'paused') && c.loopRunManager) {
            c.loopRunManager.cancel(id)
            res.json({ ok: true, status: 'canceling' })
            return
          }
          if (loopRun.status === 'completed') {
            res.json({ ok: true, status: 'already_terminal' })
            return
          }
        }
        res.status(404).json({ error: 'Job not found' })
      } else if (err instanceof JobAlreadyTerminalError) {
        res.json({ ok: true, status: 'already_terminal' })
      } else {
        // Surface the real error (name/message/stack) so an unexpected cancel
        // failure — e.g. a Windows kill throw — is identifiable instead of being
        // masked as a bare "Internal server error".
        const e = err as Error
        console.error(`[jobs] cancel ${req.params.id} failed: ${e?.name}: ${e?.message}\n${e?.stack ?? ''}`)
        res.status(500).json({ error: 'Internal server error' })
      }
    }
  })

  // Explicit history deletion. Active work must be canceled through the
  // idempotent endpoint above and can only be deleted after it is terminal.
  router.delete('/:projectId/jobs/:id', (req: Request, res: Response) => {
    const id = req.params.id as string
    const c = ctx(req)
    const job = getJob(c.db, id)
    if (!job) {
      res.status(404).json({ error: 'Job not found' })
      return
    }
    if (job.status === 'running' || job.status === 'queued') {
      res.status(409).json({ error: 'Active jobs must be canceled before deletion' })
      return
    }
    try {
      deleteJob(c.db, id)
      res.json({ ok: true, status: 'deleted' })
    } catch (err) {
      if (err instanceof JobRecoveryPendingError) {
        res.status(409).json({ error: err.message, code: 'job_recovery_pending' })
        return
      }
      console.error(`[jobs] delete ${id} failed:`, err)
      res.status(500).json({ error: 'Failed to delete job' })
    }
  })

  // ─── Interactive jobs (manager-agnostic) ───────────────────────────────────
  // Send one more user prompt to a running interactive job (queued behind the
  // active turn — see InteractiveJobSession). The job row may be owned by
  // EITHER manager: QueueManager (rail/freestyle/spawned jobs) or
  // LoopRunManager (a loop run's job row, addressed by its ACTIVE step
  // session). Try the queue first, then the loop engine. 202 = accepted;
  // 409 = neither manager has an active interactive session for the id
  // (unknown / non-interactive / finalized / between loop steps).
router.post('/:projectId/jobs/:id/messages', (req: Request, res: Response) => {
const c = ctx(req)
const jobId = req.params.id as string
const loopPaused = c.loopRunManager?.isPaused?.(jobId) ?? false
// A budget_paused loop resumes through its turn door too (any text): still
// over budget ⇒ the shared daily_budget_exceeded 409 body.
if (loopPaused && c.loopRunManager?.budgetPause?.(jobId)) {
  const resumed = c.loopRunManager.resumeBudgetPause(jobId)
  if (resumed.status === 'over_budget') { res.status(409).json(resumed.rejection); return }
  if (resumed.status === 'resumed') { res.status(202).json({ ok: true }); return }
}
if (!isInteractiveJobsEnabled() && !loopPaused) {
res.status(403).json({ error: 'Interactive jobs are disabled on this server' })
return
}
    const { text, interruptId, approve, optionId, reject } = req.body ?? {}
    if (interruptId !== undefined && (typeof interruptId !== 'string' || !interruptId)) { res.status(400).json({ error: 'Invalid interruptId' }); return }
    if (approve !== undefined && typeof approve !== 'boolean') { res.status(400).json({ error: 'Invalid approval' }); return }
    // A structured answer (Core questionOptions): the chosen option, or a rejection whose text is the reason.
    if (optionId !== undefined && (typeof optionId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(optionId))) { res.status(400).json({ error: 'Invalid optionId' }); return }
    if (reject !== undefined && (reject !== true || approve === true)) { res.status(400).json({ error: 'Invalid rejection' }); return }
    // Not paused in this process (retained over a restart): the caller resumes the retained run instead.
    // An approval carries no text, so it must get here before the text check: it answered 400
    // "text is required", and the question card (which falls back to the retained resume on 409 only)
    // could not approve a run a restart had retained.
    if ((optionId !== undefined || reject !== undefined || approve === true) && !loopPaused) { res.status(409).json({ error: 'not_paused_here', detail: 'Resume the retained run with POST /loop-runs/:id/resume' }); return }
    if ((typeof text !== 'string' || !text.trim()) && !(loopPaused && approve === true)) {
      res.status(400).json({ error: 'text is required' })
      return
    }
const control = { ...(interruptId ? { interruptId } : {}), ...(approve !== undefined ? { approve } : {}), ...(optionId ? { optionId } : {}), ...(reject === true ? { reject: true } : {}) }
const accepted = loopPaused
  ? (c.loopRunManager?.sendInteractiveTurn(jobId, typeof text === 'string' ? text : '', control) ?? false)
  : c.queueManager.sendInteractiveTurn(jobId, text) || (c.loopRunManager?.sendInteractiveTurn(jobId, text) ?? false)
    if (!accepted) {
      res.status(409).json({ error: loopPaused ? 'Select a pending interrupt and provide its answer or explicit approval' : 'Job is not an active interactive session', ...(loopPaused ? { pendingInterrupts: c.loopRunManager?.pendingInterrupts?.(jobId) ?? [] } : {}) })
      return
    }
    res.status(202).json({ ok: true })
  })

  // Finalize a running interactive job: SIGTERM the resident child; the summed
  // token/cost totals + terminal status are stamped asynchronously when the
  // child closes (the client also learns the final state via the job.finalized
  // WS broadcast). On a QueueManager job this completes the JOB; on a loop
  // run's job it settles the ACTIVE STEP now — the loop advances with what the
  // step produced. 202 = finalize scheduled; 409 = not an active interactive job.
  router.post('/:projectId/jobs/:id/finalize', (req: Request, res: Response) => {
    if (!isInteractiveJobsEnabled()) {
      res.status(403).json({ error: 'Interactive jobs are disabled on this server' })
      return
    }
    const c = ctx(req)
    const jobId = req.params.id as string
    const scheduled = c.queueManager.finalizeInteractive(jobId)
      || (c.loopRunManager?.finalizeInteractive(jobId) ?? false)
    if (!scheduled) {
      res.status(409).json({ error: 'Job is not an active interactive session' })
      return
    }
    res.status(202).json({ ok: true, job: getJob(c.db, jobId) ?? null })
  })

  router.patch('/:projectId/jobs/:id/priority', (req: Request, res: Response) => {
    const { priority } = req.body ?? {}
    if (!priority || !VALID_PRIORITIES.has(priority)) {
      res.status(400).json({ error: 'priority must be one of: low, normal, high, critical' })
      return
    }
    try {
      ctx(req).queueManager.updatePriority(req.params.id as string, priority as JobPriority)
      res.json({ ok: true })
    } catch (err) {
      if (err instanceof JobNotFoundError) {
        res.status(404).json({ error: 'Job not found' })
      } else {
        res.status(400).json({ error: (err as Error).message })
      }
    }
  })

  router.post('/:projectId/queue/pause', (req: Request, res: Response) => {
    ctx(req).queueManager.pause()
    res.json({ ok: true, paused: true })
  })

  router.post('/:projectId/queue/resume', (req: Request, res: Response) => {
    ctx(req).queueManager.resume()
    res.json({ ok: true, paused: false })
  })

  router.put('/:projectId/queue/reorder', (req: Request, res: Response) => {
    const { jobIds } = req.body ?? {}
    if (!Array.isArray(jobIds)) {
      res.status(400).json({ error: 'jobIds must be an array' })
      return
    }
    try {
      ctx(req).queueManager.reorder(jobIds)
      res.json({ ok: true, queue: jobIds })
    } catch (err) {
      res.status(400).json({ error: (err as Error).message })
    }
  })

  router.get('/:projectId/queue', (req: Request, res: Response) => {
    const { queueManager } = ctx(req)
    res.json({
      jobs: queueManager.getJobs(),
      paused: queueManager.isPaused(),
      activeJobId: queueManager.getActiveJobId(),
    })
  })

  router.get('/:projectId/jobs', (req: Request, res: Response) => {
    // Clamp to [1, 200] (H-11): a negative limit is LIMIT -1 in SQLite, which
    // means UNLIMITED — without the lower bound `?limit=-1` dumps the whole table.
    const limit = Math.max(1, Math.min(parseInt(String(req.query.limit ?? '50'), 10) || 50, 200))
    const offset = Math.max(0, parseInt(String(req.query.offset ?? '0'), 10) || 0)
    const status = req.query.status as string | undefined
    const from = req.query.from as string | undefined
    const to = req.query.to as string | undefined
    const { db } = ctx(req)
    const attempts = req.query.attempts === 'all' ? 'all' as const : 'latest' as const
    const result = listUnifiedJobs(db, { limit, offset, status, from, to, attempts, activeRuntimeIds: activeRuntimeContinuationIds(ctx(req)) })
    // A continued run names its place in its chain ("attempt 3"); earlier attempts are folded into it.
    const chain = (() => { try { return readRunAttempts(db, result.jobs.map((job) => job.id)) } catch { return new Map() as ReturnType<typeof readRunAttempts> } })()

    // Annotate each job with hasTelemetry so the client can show the
    // Export diagnostic button without an extra round trip.
    const jobsWithTelemetry = getJobsWithTelemetry(db)
    // The first spec a job refers to names it in lists (palette, tables):
    // `#14` alone says nothing. Resolved best-effort; an unreadable store
    // never fails the listing.
    let store: ReturnType<typeof readStore> | null | undefined
    const specOf = (command: string): { ticketId: number; ticketTitle: string } | null => {
      const [id] = extractTicketIdsFromCommand(command)
      if (id === undefined) return null
      if (store === undefined) {
        try { store = readStore(ticketPath(req) ?? resolveTicketStoragePath(ctx(req).project.path)) } catch { store = null }
      }
      const title = store?.tickets[String(id)]?.title
      return title ? { ticketId: id, ticketTitle: title } : null
    }
    // A loop run that stopped without settling keeps its row running (ownership):
    // its hold says why it is not working, so no list shows it as running.
    const holds = (() => { try { return readRunHolds(db, result.jobs.filter((job) => job.status === 'running' && !isRuntimeContinuationActive(ctx(req), job.id)).map((job) => job.id), runHoldSources(ctx(req))) } catch { return new Map() as ReturnType<typeof readRunHolds> } })()
    const annotatedJobs = result.jobs.map((j) => ({
      ...j,
      ...(isRuntimeContinuationActive(ctx(req), j.id) ? { status: 'running', finished_at: null } : {}),
      ...(holds.get(j.id) ? { hold: holds.get(j.id) } : {}),
      hasTelemetry: jobsWithTelemetry.has(j.id),
      ...(specOf(j.command) ?? {}),
      ...(chain.get(j.id) ? { attempt: { number: chain.get(j.id)!.attempt, of: chain.get(j.id)!.attempts, firstRunId: chain.get(j.id)!.rootRunId } } : {}),
    }))

    res.json({ jobs: annotatedJobs, total: result.total })
  })

  // ─── CSV helper ──────────────────────────────────────────────────────────────
  const toCsv = (headers: string[], rows: Record<string, unknown>[]): string => {
    const escape = (v: unknown) => {
      const s = v == null ? '' : String(v)
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [headers.join(',')]
    for (const row of rows) {
      lines.push(headers.map(h => escape(row[h])).join(','))
    }
    return lines.join('\n')
  }

  // ─── Jobs export (must be before /:projectId/jobs/:id) ─────────────────────
  // Agent actions audit exports (JSONL/CSV): one run, or a project-wide window.
  registerAgentAuditHttp(router, (req) => {
    const context = ctx(req)
    return context.agentAudit?.service ?? createAgentAuditService({ store: createSqliteAgentActionStore(context.db) })
  })

  router.get('/:projectId/jobs/export', (req: Request, res: Response) => {
    const format = (req.query.format as string) || 'json'
    if (format !== 'json' && format !== 'csv') {
      res.status(400).json({ error: 'Invalid format. Must be json or csv' })
      return
    }
    const from = req.query.from as string | undefined
    const to = req.query.to as string | undefined
    const { db } = ctx(req)
    const conditions: string[] = []
    const params: unknown[] = []
    if (from) { conditions.push('started_at >= ?'); params.push(from) }
    if (to) { conditions.push('started_at <= ?'); params.push(to) }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const jobs = db
      .prepare(`SELECT * FROM jobs ${where} ORDER BY started_at DESC LIMIT 10000`)
      .all(...params) as JobRow[]
    if (format === 'csv') {
      const headers = ['id', 'command', 'status', 'started_at', 'finished_at', 'duration_ms', 'tokens_in', 'tokens_out', 'tokens_cache_read', 'total_cost_usd', 'model']
      const csv = toCsv(headers, jobs as unknown as Record<string, unknown>[])
      res.setHeader('Content-Type', 'text/csv')
      res.setHeader('Content-Disposition', 'attachment; filename="jobs-export.csv"')
      res.send(csv)
    } else {
      res.json({ jobs })
    }
  })

  // Per-phase cost/usage attribution, computed post-hoc from the persisted
  // raw stream events (claude Task/parent_tool_use_id envelope). Costs are
  // rate-card ESTIMATES and flagged as such; providers whose stream carries
  // no per-event usage (codex/gemini/kimi) return breakdown: null.
  router.get('/:projectId/jobs/:id/phase-breakdown', (req: Request, res: Response) => {
    const { db } = ctx(req)
    const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(req.params.id)
    if (!job) {
      res.status(404).json({ error: 'Job not found' })
      return
    }
    const events = db.prepare(
      "SELECT event_type, payload, timestamp FROM events WHERE job_id = ? AND event_type IN ('assistant', 'user') ORDER BY seq ASC"
    ).all(req.params.id) as Array<{ event_type: string; payload: string; timestamp: string | null }>
    const breakdown = computeJobPhaseBreakdown(events)
    res.json({ jobId: req.params.id, breakdown })
  })

  // Must be registered BEFORE /:projectId/jobs/:id, otherwise Express matches
  // the parameterized route first with id='compare' and this never runs (the
  // Job Comparison feature would always 404).
  router.get('/:projectId/jobs/compare', (req: Request, res: Response) => {
    const raw = req.query.jobIds as string | undefined
    if (!raw) {
      res.status(400).json({ error: 'jobIds query param required (comma-separated, exactly 2)' })
      return
    }
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean)
    if (ids.length !== 2) {
      res.status(400).json({ error: 'Exactly 2 jobIds are required' })
      return
    }
    const { db } = ctx(req)
    const rows = ids.map((id) => {
      const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as {
        id: string; command: string; status: string; started_at: string; finished_at: string | null
        duration_ms: number | null; tokens_in: number | null; tokens_out: number | null
        tokens_cache_read: number | null; total_cost_usd: number | null; model: string | null
      } | undefined
      if (!job) return null
      const phases = db.prepare(
        "SELECT phase FROM job_phases WHERE job_id = ? AND state = 'done' ORDER BY updated_at ASC"
      ).all(id) as Array<{ phase: string }>
      return {
        id: job.id,
        command: job.command,
        status: job.status,
        startedAt: job.started_at,
        finishedAt: job.finished_at,
        durationMs: job.duration_ms,
        tokensIn: job.tokens_in,
        tokensOut: job.tokens_out,
        tokensCacheRead: job.tokens_cache_read,
        totalCostUsd: job.total_cost_usd,
        model: job.model,
        phasesCompleted: phases.map((p) => p.phase),
      }
    })
    const missing = ids.filter((_, i) => rows[i] === null)
    if (missing.length > 0) {
      res.status(404).json({ error: `Jobs not found: ${missing.join(', ')}` })
      return
    }
    res.json({ jobs: rows })
  })

  router.get('/:projectId/jobs/:id', (req: Request, res: Response) => {
    const c = ctx(req)
    const { db, queueManager, project } = c
    const jobId = req.params.id as string
    const job = getJob(db, jobId)
    if (!job) {
      // Queued jobs have a durable admission timestamp but no execution start.
      // Prefer SQLite so repeated detail reads return the same enqueued_at;
      // retain the in-memory fallback only for non-project/test managers.
      const durableQueued = getQueuedJobForListing(db, jobId)
      const inMemory = queueManager.getJobs().find((j) => j.id === jobId)
      if (!durableQueued && !inMemory) { res.status(404).json({ error: 'Job not found' }); return }
      const synthetic = durableQueued ?? {
        id: inMemory!.id,
        command: inMemory!.command,
        started_at: null,
        enqueued_at: null,
        finished_at: inMemory!.finishedAt,
        status: inMemory!.status,
        exit_code: inMemory!.exitCode,
        queue_position: inMemory!.queuePosition,
        priority: inMemory!.priority,
        tokens_in: null,
        tokens_out: null,
        tokens_cache_read: null,
        tokens_cache_create: null,
        total_cost_usd: null,
        num_turns: null,
        model: null,
        duration_ms: null,
        duration_api_ms: null,
        session_id: null,
        depends_on_job_id: inMemory!.dependsOnJobId,
        pipeline_id: inMemory!.pipelineId,
        skip_reason: inMemory!.skipReason,
      }
      const phaseDefinitions = queueManager.phasesForCommand(synthetic.command)
      const tickets = resolveTicketsFromCommand(project.path, synthetic.command, ticketPath(req))
      // Queued ⇒ no resident session yet; the client refetches on the
      // queued→running flip to learn the real interactive surface state.
      res.json({
        job: { ...synthetic, hasTelemetry: false, tickets, interactiveSettleMode: null, interactiveAcceptingTurns: false },
        events: [],
        phaseDefinitions,
      })
      return
    }
    const events = getJobEvents(db, jobId)
    const phaseDefinitions = queueManager.phasesForCommand(job.command)
    const tickets = resolveTicketsFromCommand(project.path, job.command, ticketPath(req))
    // Interactive surface state (S3): the settle mode of the resident session
    // plus whether it is accepting turns RIGHT NOW. A QueueManager job's session
    // lives for the whole run; a loop run's ACTIVE ai-step owns it (absent
    // between steps / decider / shell nodes — POST /messages would 409 there).
    // A between-steps loop GET still reports 'auto' via its loop_runs row so the
    // composer can phrase the waiting state truthfully instead of guessing.
let interactiveSettleMode: 'finalize' | 'auto' | null = null
let interactiveAcceptingTurns = false
const loopRun = getLoopRun(db, jobId)
const loopPaused = loopRun?.status === 'paused' || (c.loopRunManager?.isPaused?.(jobId) ?? false)
const loopPauseReason = c.loopRunManager?.pausedReason?.(jobId) ?? null
const loopPauseBudget = c.loopRunManager?.budgetPause?.(jobId) ?? null
// provider-quota: a run waiting for a usage-limit reset (live pause, or retained over a restart).
const loopPauseLimit = c.loopRunManager?.limitPause?.(jobId) ?? (loopRun?.status === 'paused' ? readLimitPause(db, jobId) : null)
const pendingInterrupts = c.loopRunManager?.pendingInterrupts?.(jobId) ?? []
// The one question card every surface renders: the live pause first, else the retained Core status
// (a run paused across a restart). Only a run still paused asks anything.
const question = runQuestionFrom(pendingInterrupts) ?? (loopRun?.status === 'paused' && !loopPauseBudget && !loopPauseLimit ? runQuestionFromStatus(loopRun.runtime_status_json) : null)
if (job.status === 'running' && ((isInteractiveJobsEnabled() && job.interactive) || loopPaused)) {
const qmMode = queueManager.getInteractiveSettleMode?.(jobId) ?? null
const loopStepActive = c.loopRunManager?.isInteractiveJob?.(jobId) ?? false
interactiveAcceptingTurns = qmMode !== null || loopStepActive || loopPaused
interactiveSettleMode = qmMode ?? ((loopStepActive || loopPaused || loopRun) ? 'auto' : null)
}
const continuationActive = isRuntimeContinuationActive(c, jobId)
const hold = job.status === 'running' && !continuationActive ? (() => { try { return readRunHolds(db, [jobId], runHoldSources(c)).get(jobId) ?? null } catch { return null } })() : null
// The person's Pause / Resume of a Core definition run (null: Stop is the only control).
const pauseControl = job.status === 'running' ? runPauseControl(c, jobId, hold) : null
const annotated = { ...job, ...(continuationActive ? { status: 'running', finished_at: null } : {}), ...(hold ? { hold } : {}), ...(pauseControl ? { pauseControl } : {}), ...(loopRun?.held_ms ? { heldMs: loopRun.held_ms } : {}), hasTelemetry: hasJobTelemetry(db, jobId), tickets, interactiveSettleMode, interactiveAcceptingTurns, loopPaused: loopPaused || !!hold, loopPauseReason, ...(loopPauseBudget ? { loopPauseKind: 'budget_paused', loopPauseBudget: { scope: loopPauseBudget.scope, ...(loopPauseBudget.period ? { period: loopPauseBudget.period } : {}), budgetUsd: loopPauseBudget.budgetUsd, spentUsd: loopPauseBudget.spentUsd, resetsAt: loopPauseBudget.resetsAt, ...(loopPauseBudget.nextStep && typeof loopPauseBudget.remainingUsd === 'number' ? { nextStep: { label: loopPauseBudget.nextStep.label, usd: loopPauseBudget.nextStep.usd }, remainingUsd: loopPauseBudget.remainingUsd } : {}) } } : {}), ...(loopPauseLimit ? { loopPauseKind: 'limit_paused', loopPauseLimit } : {}), ...(hold?.kind === 'paused' && hold.byYou ? { loopPauseKind: 'user_paused' } : {}), pendingInterrupts, question, failureDiagnosis: (() => { try { return readJobDiagnosis(db, jobId, job.status) } catch { return null } })() }
    res.json({ job: annotated, events, phaseDefinitions })
  })

  // ─── Failure analysis: the AI reading of why a failed job stopped ─────────
  // docs/internals/api-reference.md#failure-analysis. Read-only for the job;
  // the call runs on the provider that ran it, one turn, no tools.
  // A mobile test whose build stopped (a missing signing file, the step limit): a host task ran it, no model.
  const buildStopped = (c: ProjectContext, jobId: string): boolean => {
    try { const run = mobileTestRunView(c, jobId); return Boolean(run && run.state === 'failed' && (run.signing || run.command)) } catch { return false }
  }
  const analysisRequest = (req: Request) => {
    const c = ctx(req)
    const job = getJob(c.db, String(req.params.id))
    if (!job || (job.status !== 'failed' && job.status !== 'canceled')) return null
    const language = analysisLanguage(req.query.language ?? req.body?.language)
    let diagnosis: { kind: string; detail: string | null } | null = null
    let record: ReturnType<typeof readJobDiagnosis> = null
    try { record = readJobDiagnosis(c.db, job.id, job.status); diagnosis = record ? { kind: record.kind, detail: record.detail } : null } catch { /* none */ }
    // What the app knows beyond the log: the tests behind the stop, the attempts so far, and the
    // resolution kinds this run can execute (the options the model may offer).
    let attempts: ReturnType<typeof readChainResolution> = null
    try { attempts = readChainResolution(c.db, job.id) } catch { attempts = null }
    const evidence = failureEvidence({
      job: { command: job.command, status: job.status, provider: job.provider ?? null, model: job.model ?? null },
      diagnosis,
      context: {
        failingTests: record?.failingTests ?? [], flakyTests: record?.flakyTests ?? [],
        attempts: attempts ? { count: attempts.attempts, costUsd: attempts.costUsd, repeated: attempts.repeated, times: attempts.times } : null,
        // A mobile test stopped in its build: no model ran, so none is offered.
        optionKinds: resolutionKindsFor(record, { modelFree: buildStopped(c, job.id) }),
      },
      events: getJobEvents(c.db, job.id),
      ...envValueRedactor(c),
    })
    return { c, job, language, evidence, inputHash: evidenceHash(evidence, language) }
  }
  const presentAnalysis = (stored: StoredFailureAnalysis, inputHash: string) => ({
    status: 'ready' as const, analysis: stored.analysis, provider: stored.provider, model: stored.model,
    createdAt: stored.createdAt, stale: stored.inputHash !== inputHash,
  })

  router.get('/:projectId/jobs/:id/failure-analysis', (req: Request, res: Response) => {
    const request = analysisRequest(req)
    if (!request) { res.status(404).json({ error: 'not_a_failed_job' }); return }
    const stored = readFailureAnalysis(request.c.db, request.job.id)
    res.json(stored && stored.language === request.language ? presentAnalysis(stored, request.inputHash) : { status: 'none' })
  })

  router.post('/:projectId/jobs/:id/failure-analysis', async (req: Request, res: Response) => {
    const request = analysisRequest(req)
    if (!request) { res.status(404).json({ error: 'not_a_failed_job' }); return }
    const { c, job, language, evidence, inputHash } = request
    const stored = readFailureAnalysis(c.db, job.id)
    if (stored && stored.language === language && stored.inputHash === inputHash && req.body?.force !== true) {
      res.json(presentAnalysis(stored, inputHash)); return
    }
    if (evidence.lines.length === 0) { res.status(422).json({ error: 'no_log' }); return }
    const inFlight = failureAnalysesInFlight.get(c.db) ?? new Map<string, Promise<StoredFailureAnalysis>>()
    failureAnalysesInFlight.set(c.db, inFlight)
    const key = `${job.id}:${inputHash}`
    let pending = inFlight.get(key)
    if (!pending) {
      pending = generateFailureAnalysis(c.db, c.project, job, language, evidence, inputHash)
        .finally(() => { inFlight.delete(key) })
      inFlight.set(key, pending)
    }
    try {
      res.json(presentAnalysis(await pending, inputHash))
    } catch (err) {
      if (err instanceof FailureAnalysisInterrupted) { res.status(503).json({ error: 'analysis_interrupted' }); return }
      res.status(502).json({ error: 'analysis_failed', detail: err instanceof Error ? err.message.slice(0, 400) : String(err) })
    }
  })

  router.delete('/:projectId/jobs', (req: Request, res: Response) => {
    try {
      const { from, to } = req.body ?? {}
      const deleted = purgeJobs(ctx(req).db, { from, to })
      res.json({ ok: true, deleted })
    } catch (err) {
      console.error('[project-router] purge error:', err)
      res.status(500).json({ error: 'Failed to purge jobs' })
    }
  })

  router.get('/:projectId/activity', (req: Request, res: Response) => {
    const limit = Math.min(
      Math.max(1, parseInt(String(req.query.limit ?? '50'), 10) || 50),
      100
    )
    const before = req.query.before as string | undefined
    res.json(getProjectActivity(ctx(req).db, { limit, before }))
  })

  router.get('/:projectId/stats', (req: Request, res: Response) => {
    res.json(getStats(ctx(req).db))
  })

  router.get('/:projectId/metrics', async (req: Request, res: Response) => {
    const { project, db } = ctx(req)
    try {
      res.json(await getProjectMetrics(project.path, db))
    } catch (err) {
      console.error('[project-router] metrics error:', err)
      res.status(500).json({ error: 'Failed to compute metrics' })
    }
  })

}

/** In-flight analyses per project database: a second request rides the first. */
const failureAnalysesInFlight = new WeakMap<DbInstance, Map<string, Promise<StoredFailureAnalysis>>>()

/** The provider that ran the job, else the project's. A local engine has no CLI to ask. */
function analysisAdapter(job: JobRow, project: { provider?: string | null }) {
  for (const id of [job.provider, project.provider, 'claude']) {
    if (!id) continue
    try { return getAdapter(id) } catch { /* not a CLI provider */ }
  }
  return getAdapter('claude')
}

/** The analysis CLI was stopped by a signal (SIGTERM 143, SIGINT 130, SIGKILL 137), not by its own error. */
function isInterruptedAnalysis(err: unknown): boolean {
  return err instanceof Error && /exit code=(?:143|130|137)\b|exit code=null\b|generator aborted/.test(err.message)
}

class FailureAnalysisInterrupted extends Error {
  constructor() { super('analysis_interrupted') }
}

async function generateFailureAnalysis(
  db: DbInstance, project: { id: string; path: string; provider?: string | null }, job: JobRow,
  language: string, evidence: FailureEvidence, inputHash: string,
): Promise<StoredFailureAnalysis> {
  const adapter = analysisAdapter({ ...job, provider: getLoopRun(db, job.id)?.provider ?? job.provider }, project)
  // The model that ran the job: the account can run it, which a provider's
  // cheap default is not guaranteed to (Codex rejects mini models on ChatGPT plans).
  const run = getLoopRun(db, job.id) as { provider?: string | null; model?: string | null } | undefined
  const ranWith = { provider: run?.provider ?? job.provider, model: run?.model ?? job.model }
  const model = adapter.id === ranWith.provider && ranWith.model ? ranWith.model : undefined
  const generate = createFileSummaryGenerator({ adapter, cwd: project.path, ...(model ? { model } : {}), systemPrompt: () => failureAnalysisPrompt(language) })
  const startedAt = new Date().toISOString()
  const record = (status: 'success' | 'failed', out?: Partial<GenerateOutput>) => {
    try {
      recordInvocation(db, {
        id: uuidv4(), project_id: project.id, provider: out?.provider ?? adapter.id, surface: 'failure-analysis',
        surface_ref_id: job.id, status, started_at: startedAt, finished_at: new Date().toISOString(),
        model: out?.model, total_cost_usd: out?.costUsd ?? undefined, tokens_in: out?.tokensIn ?? undefined,
        tokens_out: out?.tokensOut ?? undefined, tokens_cache_read: out?.tokensCacheRead, tokens_cache_create: out?.tokensCacheCreate,
        duration_ms: out?.durationMs ?? 0, num_turns: 1, total_cost_usd_estimated: !!out?.costEstimated,
      })
    } catch (err) { console.error('[failure-analysis] recordInvocation failed:', err) }
  }
  let out: GenerateOutput
  const attempt = () => generate({ relPath: `job:${job.id}`, contents: JSON.stringify(evidence), truncated: evidence.truncated, language: 'en' })
  try {
    try {
      out = await attempt()
    } catch (err) {
      // Killed from outside (the app restarting, a dev server reload): one fresh try,
      // since nothing about the run or its log was wrong.
      if (!isInterruptedAnalysis(err)) throw err
      record('failed', (err as { partial?: Partial<GenerateOutput> }).partial)
      out = await attempt()
    }
  } catch (err) {
    record('failed', (err as { partial?: Partial<GenerateOutput> }).partial)
    if (isInterruptedAnalysis(err)) throw new FailureAnalysisInterrupted()
    throw err
  }
  record('success', out)
  const stored: StoredFailureAnalysis = {
    inputHash, language, provider: out.provider ?? adapter.id, model: out.model ?? null,
    analysis: parseFailureAnalysis(out.summary, evidence), createdAt: new Date().toISOString(),
  }
  writeFailureAnalysis(db, job.id, stored)
  return stored
}

/** Copied env values (setting `worktreeEnvFiles`) never reach the analysis provider. */
function envValueRedactor(c: ProjectContext): { redact?: (line: string) => string } {
  let values: string[] = []
  try { values = projectEnvFileSecretValues(c.project, getProjectSettings(c.db).worktreeEnvFiles) } catch { values = [] }
  return values.length ? { redact: (line: string) => redactEnvValues(line, values) } : {}
}
