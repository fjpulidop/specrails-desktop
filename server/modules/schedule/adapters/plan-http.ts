import { Router, type Request, type Response } from 'express'
import { callerOf, onlyPerson } from '../../../caller'
import type { ScheduleService } from '../application'
import type { Act } from '../domain/changes'
import type { Said } from '../domain/plan-said'
import { parseSchedulePlan, schedulePlanBlocks } from '../domain/schedule-plan'
import { refuse } from './http'

/** Another computer of the person, whose schedule is asked from here. */
export interface PlanComputer {
  id: string
  name: string
  /** One of its routes, as they answer here; of one that did not answer, with why. */
  ask(path: '/preview' | '/items', body: Record<string, unknown>): Promise<{ status: number; answer: unknown }>
}
export interface SchedulePlanDeps {
  schedule: Pick<ScheduleService, 'preview' | 'act'>
  /** The message, when it is of that conversation, with its fences as they should have been written. */
  message(conversationId: string, messageId: string): { role: string; content: string; intents: ReadonlyArray<{ kind: string; proposalIndex: number }> } | null
  /** The project that a ref names, or the one of the mission. */
  projectOf(name: string | null, conversationId: string): string | null
  /** The computer that a proposal names: null, this one; undefined, none that there is, or more than one. */
  computerOf(name: string): PlanComputer | null | undefined
  /** Keeps what was decided, so that the card says it whatever becomes of the list later. */
  recordAccepted(messageId: string, proposalIndex: number, config: { groupId: string; startsAt: string; computer?: { id: string; name: string } }): void
  now(): number
}

/**
 * `/conversations/:id/messages/:messageId/schedule-plan/{preview,apply}`: what the agent of a mission proposes to leave for an hour. It is
 * read from the message that is saved, never from what is sent, and only the person accepts it. `apply` takes `seen`, as every change of the schedule.
 * What is proposed for another computer is asked of that one, and every answer, also the one that it did not come, says which (`computer`).
 */
export function createSchedulePlanRouter({ schedule, message, projectOf, computerOf, recordAccepted, now }: SchedulePlanDeps): Router {
  const router = Router(), PATH = '/conversations/:id/messages/:messageId/schedule-plan'
  function planIn(req: Request, res: Response): { act: Extract<Act, { do: 'add' }> & { said: Said }; reason: string | null; index: number; decided: boolean; computer: PlanComputer | null } | null {
    const no = (status: number, code: string, error: string): null => { res.status(status).json({ code, error }); return null }
    const index = (req.body as { proposalIndex?: unknown } | undefined)?.proposalIndex, conversationId = String(req.params.id)
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return no(400, 'invalid', 'proposalIndex is a whole number from 0.')
    const found = message(conversationId, String(req.params.messageId)), blocks = found?.role === 'assistant' ? schedulePlanBlocks(found.content) : []
    if (!found || index >= blocks.length) return no(404, 'not-found', 'This message proposes no such thing.')
    const plan = parseSchedulePlan(blocks[index])
    if (!plan) return no(422, 'invalid-plan', 'The proposal cannot be read.')
    const items = plan.specs.map(({ project, what }) => ({ projectId: projectOf(project, conversationId), what })), { said, spendUsd, keepFree, reason } = plan
    if (items.some(({ projectId }) => projectId === null)) return no(422, 'invalid-plan', 'The proposal names a project that is not here.')
    const computer = plan.computer === undefined ? null : computerOf(plan.computer)
    if (computer === undefined) return no(422, 'invalid-plan', 'The proposal names a computer that is not one of the person.')
    return {
      act: { do: 'add', items: items as Array<{ projectId: string; what: (typeof items)[number]['what'] }>, by: callerOf(req).kind === 'mcp' ? 'mcp' : 'app', said, ...(spendUsd === undefined ? {} : { spendUsd }), ...(keepFree === undefined ? {} : { keepFree }) },
      reason, index, computer, decided: found.intents.some(({ kind, proposalIndex }) => kind === 'schedule-plan' && proposalIndex === index),
    }
  }
  /** Asks another computer what would be done here with `act`. Null: it said no, and that is answered. */
  async function there<Answer>(res: Response, { id, name, ask }: PlanComputer, path: '/preview' | '/items', { do: act, by, ...body }: Extract<Act, { do: 'add' }>, seen?: unknown): Promise<Answer | null> {
    const { status, answer } = await ask(path, { ...body, ...(path === '/preview' ? { do: act } : {}), ...(typeof seen === 'string' ? { seen } : {}) })
    if (status < 400) return answer as Answer
    res.status(status).json({ ...(answer as object), computer: { id, name } })
    return null
  }
  const named = ({ computer }: { computer: PlanComputer | null }): { computer?: { id: string; name: string } } => computer ? { computer: { id: computer.id, name: computer.name } } : {}
  router.post(`${PATH}/preview`, onlyPerson, async (req, res) => {
    const plan = planIn(req, res)
    if (!plan) return
    try {
      const outcome = plan.computer ? await there(res, plan.computer, '/preview', plan.act) : schedule.preview(plan.act)
      if (outcome) res.json({ reason: plan.reason, decided: plan.decided, outcome, ...named(plan) })
    } catch (error) { refuse(res, error) }
  })
  router.post(`${PATH}/apply`, onlyPerson, async (req, res) => {
    const plan = planIn(req, res), { seen } = (req.body ?? {}) as { seen?: unknown }
    if (!plan) return
    if (plan.decided) { res.status(409).json({ code: 'already-decided', error: 'This was decided before.' }); return }
    try {
      const done = plan.computer ? await there<{ groupId: string; startsAt: string }>(res, plan.computer, '/items', plan.act, seen) : await schedule.act(plan.act, typeof seen === 'string' ? { seen } : {})
      if (!done) return
      const { groupId, startsAt } = done
      // What goes with a list that is at work begins now, and not at the hour of that list, that has gone by.
      const config = { groupId, startsAt: new Date(Math.max(Date.parse(startsAt), now())).toISOString(), ...named(plan) }
      recordAccepted(String(req.params.messageId), plan.index, config)
      res.json(config)
    } catch (error) { refuse(res, error) }
  })
  return router
}
