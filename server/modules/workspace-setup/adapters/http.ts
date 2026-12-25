import { Router, type Request, type Response } from 'express'
import type { WorkspaceApplied, WorkspaceSetup } from '../application'
import { parseWorkspacePlan, type PlanSelection, type WorkspacePlan } from '../domain'
import { WorkspaceSetupError } from '../ports'

export interface PlanMessage {
  role: string
  content: string
  /** Decisions already taken on cards of this message. */
  intents: ReadonlyArray<{ kind: string; proposalIndex: number }>
}

interface WorkspacePlanRouterDeps {
  setup: WorkspaceSetup
  /** The message when it belongs to the conversation, else null. */
  message: (conversationId: string, messageId: string) => PlanMessage | null
  /** The ```workspace-plan JSON bodies of a message, in order (the agent's fence tolerance applied). */
  planBlocks: (content: string) => unknown[]
  /** Persists the accepted decision; false when the card was already decided. */
  recordAccepted: (messageId: string, proposalIndex: number, config: Record<string, unknown>) => boolean
  /** The mission goes on in the project that was set up: it is pinned to it and its agent is told, in a turn of the app's own. */
  goOn: (conversationId: string, turnKey: string, applied: WorkspaceApplied) => { queueId: string; queued: boolean }
}

function selectionOf(body: Record<string, unknown>): PlanSelection {
  const include = Array.isArray(body.include) ? body.include.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0) : undefined
  const destinations: Record<string, string> = {}
  if (body.destinations && typeof body.destinations === 'object' && !Array.isArray(body.destinations)) {
    for (const [key, value] of Object.entries(body.destinations as Record<string, unknown>)) {
      if (/^\d{1,2}$/.test(key) && typeof value === 'string' && value.trim().length <= 1024) destinations[key] = value.trim()
    }
  }
  return { ...(include ? { include } : {}), destinations, ...(typeof body.projectName === 'string' ? { projectName: body.projectName } : {}) }
}

function cloneIdsOf(body: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  if (body.cloneIds && typeof body.cloneIds === 'object' && !Array.isArray(body.cloneIds)) {
    for (const [key, value] of Object.entries(body.cloneIds as Record<string, unknown>)) {
      if (/^\d{1,2}$/.test(key) && typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value)) out[key] = value
    }
  }
  return out
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof WorkspaceSetupError) {
    res.status(error.status).json({ error: error.code, message: error.message })
    return
  }
  res.status(500).json({ error: 'workspace_setup_failed', message: (error as Error)?.message ?? 'Workspace setup failed.' })
}

/**
 * `/conversations/:id/messages/:messageId/workspace-plan/{preview,apply}`.
 * The plan is always read back from the stored agent message (never trusted
 * from the body); the body carries only the person's choices on the card.
 */
export function createWorkspacePlanRouter(deps: WorkspacePlanRouterDeps): Router {
  const router = Router()

  function planFor(req: Request, res: Response): { plan: WorkspacePlan; proposalIndex: number; decided: boolean } | null {
    const body = (req.body ?? {}) as Record<string, unknown>
    const proposalIndex = body.proposalIndex
    if (typeof proposalIndex !== 'number' || !Number.isInteger(proposalIndex) || proposalIndex < 0) {
      res.status(400).json({ error: 'invalid_input', message: 'proposalIndex must be a non-negative integer' })
      return null
    }
    const message = deps.message(String(req.params.id), String(req.params.messageId))
    if (!message || message.role !== 'assistant') {
      res.status(404).json({ error: 'not_found', message: 'Unknown message' })
      return null
    }
    const block = deps.planBlocks(message.content)[proposalIndex]
    if (block === undefined) {
      res.status(404).json({ error: 'not_found', message: 'This message has no such workspace plan' })
      return null
    }
    const parsed = parseWorkspacePlan(block)
    if (!parsed.ok) {
      res.status(422).json({ error: 'invalid_plan', message: parsed.error })
      return null
    }
    const decided = message.intents.some((intent) => intent.kind === 'workspace-plan' && intent.proposalIndex === proposalIndex)
    return { plan: parsed.plan, proposalIndex, decided }
  }

  router.post('/conversations/:id/messages/:messageId/workspace-plan/preview', async (req, res) => {
    const found = planFor(req, res)
    if (!found) return
    try {
      res.json({ reason: found.plan.reason, decided: found.decided, preview: await deps.setup.preview(found.plan, selectionOf(req.body ?? {})) })
    } catch (error) { sendError(res, error) }
  })

  router.post('/conversations/:id/messages/:messageId/workspace-plan/apply', async (req, res) => {
    const found = planFor(req, res)
    if (!found) return
    if (found.decided) { res.status(409).json({ error: 'already_decided', message: 'This plan was already decided.' }); return }
    const body = (req.body ?? {}) as Record<string, unknown>
    try {
      const applied = await deps.setup.apply(found.plan, selectionOf(body), cloneIdsOf(body))
      const config = { projectId: applied.projectId, projectName: applied.projectName, created: applied.created, specId: applied.specId, repositories: applied.repositories }
      // Recorded only after success; a concurrent second apply finds its own work already there, records nothing new and tells the agent nothing.
      const messageId = String(req.params.messageId), first = deps.recordAccepted(messageId, found.proposalIndex, config)
      res.json({ applied, turn: first ? deps.goOn(String(req.params.id), `workspace:${messageId}:${found.proposalIndex}`, applied) : null })
    } catch (error) { sendError(res, error) }
  })

  return router
}
