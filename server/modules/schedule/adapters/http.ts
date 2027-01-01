import { Router, type Request, type Response } from 'express'
import { callerOf, onlyPerson } from '../../../caller'
import type { ScheduleService } from '../application'
import type { Act, Chosen, Plan } from '../domain/changes'
import { ScheduleError, type Scheduled, type ScheduledEngine, type ScheduledFrom, type ScheduleErrorCode } from '../domain/schedule'
import type { Said } from '../domain/plan-said'
import type { OwnLimits } from '../ports'

// ── What is sent ───────────────────────────────────────────────────────────────────────────

/** What was sent cannot be read. */
class Unreadable extends Error {}
const wrong = (name: string): never => { throw new Unreadable(`«${name}» cannot be read.`) }

type Body = Record<string, unknown>
const isBody = (value: unknown): value is Body => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, name: string): string => typeof value === 'string' && value && value.length <= 200 ? value : wrong(name)
const amount = (value: unknown, name: string): number | null => value === null || (typeof value === 'number' && Number.isFinite(value)) ? value : wrong(name)
/** More than a list may have, so that it is the schedule who says that they are too many. */
const listOf = <One>(value: unknown, name: string, read: (one: unknown, name: string) => One): One[] => Array.isArray(value) && value.length <= 200 ? value.map(one => read(one, name)) : wrong(name)
/** What is left out stays as it is. */
const maybe = <One>(value: unknown, name: string, read: (value: unknown, name: string) => One): One | undefined => value === undefined ? undefined : read(value, name)

function whatOf(value: unknown): Scheduled {
  const { spec, chain } = isBody(value) ? value : wrong('what')
  return typeof spec === 'number' && Number.isInteger(spec) && chain === undefined ? { spec } : spec === undefined ? { chain: text(chain, 'what') } : wrong('what')
}
const chosenOf = (value: unknown, name: string): Chosen => isBody(value) ? { projectId: text(value.projectId, 'projectId'), what: whatOf(value.what) } : wrong(name)
function engineOf(value: unknown, name: string): ScheduledEngine | null {
  if (value === null) return null
  const { provider, model, effort } = isBody(value) ? value : wrong(name)
  return { provider: text(provider, 'provider'), ...(model ? { model: text(model, 'model') } : {}), ...(effort ? { effort: text(effort, 'effort') } : {}) }
}
/** In an address: the one that is asked about, and who would build it if it is not the usual one. */
const aboutOf = ({ projectId, spec, chain, agent }: Body): [Chosen, ScheduledEngine | null] =>
  [chosenOf({ projectId, what: spec === undefined ? { chain } : { spec: Number(spec), chain } }, 'projectId'), agent === undefined ? null : { provider: text(agent, 'agent') }]
/** What each one may take itself. Its own rule takes nothing else. */
function limitsOf(value: unknown, name: string): OwnLimits {
  const { minutes, spendUsd } = isBody(value) ? value : wrong(name), limits = { minutes: amount(minutes, 'minutes'), spendUsd: amount(spendUsd, 'spendUsd') }
  if (Object.values(limits).some(limit => limit !== null && limit <= 0)) throw new ScheduleError('bad-limit', 'A limit is an amount above zero, or none.')
  return limits
}
const budgetOf = ({ budget }: Body): OwnLimits | undefined => maybe(budget ?? undefined, 'budget', limitsOf)
/** The hour in words (`tonight`, `23:30`), for whoever does not work it out. */
const saidOf = (value: unknown, name: string): Said => { const { at, until } = isBody(value) ? value : wrong(name); return { at: maybe(at, 'at', text), until: maybe(until, 'until', text) } }
function planOf({ said, groupId, startsAt, endsAt, timeZone, spendUsd, keepFree, awakeFromNow }: Body): Plan & { said?: Said } {
  if (groupId !== undefined && startsAt !== undefined) wrong('groupId')
  return {
    said: maybe(said, 'said', saidOf), groupId: maybe(groupId, 'groupId', text), startsAt: maybe(startsAt, 'startsAt', text), endsAt: maybe(endsAt, 'endsAt', text), timeZone: maybe(timeZone, 'timeZone', text), spendUsd: maybe(spendUsd, 'spendUsd', amount), keepFree: maybe(keepFree, 'keepFree', amount),
    awakeFromNow: maybe(awakeFromNow, 'awakeFromNow', value => typeof value === 'boolean' ? value : wrong('awakeFromNow')),
  }
}
const idsOf = ({ ids }: Body): string[] => listOf(ids, 'ids', text)
function actOf(kind: unknown, body: Body, by: ScheduledFrom): Act & { said?: Said } {
  switch (kind) {
    case 'add': return { do: kind, items: listOf(body.items, 'items', chosenOf), engine: maybe(body.engine, 'engine', engineOf), by, ...planOf(body) }
    case 'move': return { do: kind, ids: idsOf(body), by, ...planOf(body) }
    case 'change': { const { groupId, ...rest } = body; return { do: kind, ...planOf(rest), groupId: text(groupId, 'groupId') } }
    case 'launch': return { do: kind, ids: idsOf(body), by }
    case 'remove': return { do: kind, ids: idsOf(body) }
    default: return wrong('do')
  }
}
/** The person at the window, or their own assistant. */
const fromOf = (req: Request): ScheduledFrom => callerOf(req).kind === 'mcp' ? 'mcp' : 'app'

// ── What is answered ───────────────────────────────────────────────────────────────────────

const STATUS: Record<ScheduleErrorCode, number> = { 'bad-hour': 400, 'bad-end': 400, unreadable: 400, 'bad-zone': 400, 'bad-limit': 400, 'nothing-chosen': 400, 'too-many': 400, 'unknown-group': 404, 'unknown-item': 404, 'not-ready': 409, 'already-begun': 409, over: 409, changed: 409 }
/** Codes for whoever shows it: `error` is for a log, never for the person. */
export function refuse(res: Response, error: unknown): void {
  if (error instanceof ScheduleError) { res.status(STATUS[error.code]).json({ code: error.code, error: error.message, ...(error.about ? { about: error.about } : {}) }); return }
  if (error instanceof Unreadable) { res.status(400).json({ code: 'invalid', error: error.message }); return }
  console.error('[schedule] it could not be done:', error)
  res.status(500).json({ code: 'failed', error: error instanceof Error ? error.message : String(error) })
}

/**
 * `/api/schedule`. A change answers what came of it, so that nobody works out by themselves who goes and who does not; what needs no
 * such answer gives everything back as it is now. `seen`: what the person said yes to; if it comes to something else by now, nothing is done.
 *   GET   /[?projects=a,b]      everything there is to show, or what there is of those projects
 *   GET   /choices[?projects=]  what can be given an hour, and what not yet
 *   GET   /look?projectId&(spec|chain)[&agent]   what is missing for one that is about to be launched by hand
 *   POST  /preview              { do, … } what a change would come to. It changes nothing
 *   POST  /items                { startsAt, endsAt, timeZone, spendUsd (null: none), keepFree? (percent of the plan; null: none), awakeFromNow? | groupId, endsAt?, spendUsd?, keepFree?, items, engine?, budget?, seen? }
 *   PATCH /items                { ids, engine?, budget? } who builds them, and what each one may take
 *                               `said: { at?, until? }` instead of the hours: as words, with what was chosen last for what is not said
 *   POST  /items/move           { ids, seen?, … where to, as in /items }
 *   POST  /items/remove, /launch   { ids, seen? }
 *   POST  /items/restore[?projects=], /look    { ids }
 *   PATCH /groups/:id           { startsAt?, endsAt?, timeZone?, spendUsd?, keepFree?, awakeFromNow?, seen? }, or { order: ids }
 *   POST  /groups/:id/go-on     the next one, after two in a row stopped for the same
 *   POST  /told                 { ids } what the person has been told
 */
export function createScheduleRouter(schedule: ScheduleService): Router {
  const router = Router()
  const answers = (does: (body: Body, req: Request) => unknown) => async (req: Request, res: Response): Promise<void> => {
    try { const body = req.body ?? {}; res.json(await does(isBody(body) ? body : wrong('body'), req)) } catch (error) { refuse(res, error) }
  }
  const acts = (kind: Act['do']) => answers((body, req) => schedule.act(actOf(kind, body, fromOf(req)), { seen: maybe(body.seen, 'seen', text), ownLimits: kind === 'add' ? budgetOf(body) : undefined }))
  /** Does it, and answers with everything as it is then. */
  const then = (does: (body: Body, req: Request) => unknown) => answers(async (body, req) => { await does(body, req); return schedule.view() })
  const groupOf = (req: Request): string => String(req.params.id)

  const onlyOf = ({ query: { projects } }: Request): ReadonlySet<string> | undefined => typeof projects === 'string' ? new Set(projects.split(',')) : undefined
  router.get('/', answers((_, req) => schedule.view(onlyOf(req))))
  router.get('/choices', answers((_, req) => schedule.choices(onlyOf(req))))
  router.get('/look', answers(async (_, { query }) => ({ lacks: await schedule.missingNow(...aboutOf(query)) })))
  router.post('/preview', answers((body, req) => schedule.preview(actOf(body.do, body, fromOf(req)))))

  router.use(onlyPerson)
  router.post('/items', acts('add'))
  router.post('/items/move', acts('move'))
  router.post('/items/remove', acts('remove'))
  router.post('/items/launch', acts('launch'))
  router.patch('/items', then(body => schedule.buildWith(idsOf(body), { engine: maybe(body.engine, 'engine', engineOf), ownLimits: budgetOf(body) })))
  router.post('/items/restore', then((body, req) => schedule.restore(idsOf(body), onlyOf(req))))
  router.post('/items/look', then(body => schedule.look(idsOf(body))))
  router.patch('/groups/:id', (req, res) => {
    const { order, ...rest } = isBody(req.body) ? req.body : {}
    if (order !== undefined) return then(() => Object.keys(rest).length ? wrong('order') : schedule.reorder(groupOf(req), listOf(order, 'order', text)))(req, res)
    return answers(body => schedule.act(actOf('change', { ...body, groupId: groupOf(req) }, fromOf(req)), { seen: maybe(body.seen, 'seen', text) }))(req, res)
  })
  router.post('/groups/:id/go-on', then((_, req) => schedule.goOn(groupOf(req))))
  router.post('/told', then(body => schedule.told(idsOf(body))))
  return router
}
