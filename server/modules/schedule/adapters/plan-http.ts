import { Router, type Request, type Response } from 'express'
import { callerOf, onlyPerson } from '../../../caller'
import type { ScheduleService } from '../application'
import type { Act } from '../domain/changes'
import type { Said } from '../domain/plan-said'
import { parseSchedulePlan, schedulePlanBlocks } from '../domain/schedule-plan'
import { refuse } from './http'

export interface SchedulePlanDeps {
  schedule: Pick<ScheduleService, 'preview' | 'act'>
  /** The message, when it is of that conversation, with its fences as they should have been written. */
  message(conversationId: string, messageId: string): { role: string; content: string; intents: ReadonlyArray<{ kind: string; proposalIndex: number }> } | null
  /** The project that a ref names, or the one of the mission. */
  projectOf(name: string | null, conversationId: string): string | null
  /** Keeps what was decided, so that the card says it whatever becomes of the list later. */
  recordAccepted(messageId: string, proposalIndex: number, config: { groupId: string; startsAt: string }): void
  now(): number
}

/**
 * `/conversations/:id/messages/:messageId/schedule-plan/{preview,apply}`: what the agent of a mission proposes to leave for an hour. It is
 * read from the message that is saved, never from what is sent, and only the person accepts it. `apply` takes `seen`, as every change of the schedule.
 */
export function createSchedulePlanRouter({ schedule, message, projectOf, recordAccepted, now }: SchedulePlanDeps): Router {
  const router = Router(), PATH = '/conversations/:id/messages/:messageId/schedule-plan'
  function planIn(req: Request, res: Response): { act: Act & { said: Said }; reason: string | null; index: number; decided: boolean } | null {
    const no = (status: number, code: string, error: string): null => { res.status(status).json({ code, error }); return null }
    const index = (req.body as { proposalIndex?: unknown } | undefined)?.proposalIndex, conversationId = String(req.params.id)
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return no(400, 'invalid', 'proposalIndex is a whole number from 0.')
    const found = message(conversationId, String(req.params.messageId)), blocks = found?.role === 'assistant' ? schedulePlanBlocks(found.content) : []
    if (!found || index >= blocks.length) return no(404, 'not-found', 'This message proposes no such thing.')
    const plan = parseSchedulePlan(blocks[index])
    if (!plan) return no(422, 'invalid-plan', 'The proposal cannot be read.')
    const items = plan.specs.map(({ project, what }) => ({ projectId: projectOf(project, conversationId), what })), { said, spendUsd, keepFree, reason } = plan
    if (items.some(({ projectId }) => projectId === null)) return no(422, 'invalid-plan', 'The proposal names a project that is not here.')
    return {
      act: { do: 'add', items: items as Array<{ projectId: string; what: (typeof items)[number]['what'] }>, by: callerOf(req).kind === 'mcp' ? 'mcp' : 'app', said, ...(spendUsd === undefined ? {} : { spendUsd }), ...(keepFree === undefined ? {} : { keepFree }) },
      reason, index, decided: found.intents.some(({ kind, proposalIndex }) => kind === 'schedule-plan' && proposalIndex === index),
    }
  }
  router.post(`${PATH}/preview`, onlyPerson, (req, res) => {
    const plan = planIn(req, res)
    if (!plan) return
    try { res.json({ reason: plan.reason, decided: plan.decided, outcome: schedule.preview(plan.act) }) } catch (error) { refuse(res, error) }
  })
  router.post(`${PATH}/apply`, onlyPerson, async (req, res) => {
    const plan = planIn(req, res), { seen } = (req.body ?? {}) as { seen?: unknown }
    if (!plan) return
    if (plan.decided) { res.status(409).json({ code: 'already-decided', error: 'This was decided before.' }); return }
    try {
      const { groupId, startsAt } = await schedule.act(plan.act, typeof seen === 'string' ? { seen } : {})
      // What goes with a list that is at work begins now, and not at the hour of that list, that has gone by.
      const config = { groupId, startsAt: new Date(Math.max(Date.parse(startsAt), now())).toISOString() }
      recordAccepted(String(req.params.messageId), plan.index, config)
      res.json(config)
    } catch (error) { refuse(res, error) }
  })
  return router
}
