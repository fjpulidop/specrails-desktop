/**
 * What another computer of the person asks of the schedule of this one (`modules/cloud-profiles/domain/schedule-there.ts`): through the same
 * routes as the window here, of the projects that the two have. It names nothing of any other, and is told of none.
 */
import { gzipSync } from 'zlib'
import { createInternalApi, type InternalApi } from './internal-api'
import { kindOf, projectsOf, type ScheduleAsk, type ScheduleSaid } from './modules/cloud-profiles/domain/schedule-there'
import type { ScheduleView } from './modules/schedule'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const no = (status: number, code: string, error: string): ScheduleSaid => ({ status, answer: { code, error } })
const NOT_ITS = no(403, 'not-shared', 'The two computers do not share that project.')
const enc = encodeURIComponent

/** `most`: bytes, packed. Of the nights that are over the last ones go first, and the oldest stay behind when not all of them fit. */
export function viewThatFits(view: ScheduleView, most: number): ScheduleView {
  const fits = (one: ScheduleView): boolean => gzipSync(JSON.stringify(one)).length <= most
  if (fits(view)) return view
  const over = view.groups.filter(({ moment }) => moment === 'over').sort((a, b) => b.startsAt.localeCompare(a.startsAt)).map(({ id }) => id)
  for (let kept = Math.floor(over.length / 2); ; kept = Math.floor(kept / 2)) {
    const left = new Set(over.slice(kept)), less = { ...view, groups: view.groups.filter(({ id }) => !left.has(id)) }
    if (kept === 0 || fits(less)) return less
  }
}

/** `device`: the computer that asks. `shared`: the projects that it has too, by the id that they have here. */
export async function answerScheduleFromAfar(api: InternalApi, shared: readonly string[], { method, path, query, body = {} }: ScheduleAsk, most: number): Promise<ScheduleSaid> {
  const only = new Set(shared), kind = kindOf({ method, path }), projects = `projects=${shared.map(enc).join(',')}`
  if (!kind) return no(404, 'invalid', 'The schedule is not asked for that.')
  if (projectsOf({ method, path, query, body }).some(id => !only.has(id))) return NOT_ITS
  const view = async (): Promise<ScheduleView> => {
    const { ok, status, body: said } = await api.call('GET', `/schedule?${projects}`)
    if (!ok) throw new Error(`The schedule answers ${status}.`)
    return viewThatFits(said as ScheduleView, most)
  }
  if (method === 'GET' && !path) return { status: 200, answer: await view() }
  if (method === 'GET') { const { status, body: answer } = await api.call('GET', `/schedule${path}?${path === '/look' ? new URLSearchParams(query) : projects}`); return { status, answer } }

  // What it names has to be something that it is told of.
  const groups = (await view()).groups, groupId = /^\/groups\/([\w-]+)/.exec(path)?.[1] ?? body.groupId, ids = Array.isArray(body.ids) ? body.ids : []
  const group = groups.find(({ id }) => id === groupId), known = new Set(groups.flatMap(({ items }) => items.map(({ id }) => id)))
  if (groupId !== undefined && groupId !== null && !group) return no(404, 'unknown-group', 'There is no such list.')
  // What was taken off is in no list any more: its route looks for it among the same projects.
  const isUndone = path === '/items/restore'
  if (!isUndone && ids.some(id => !known.has(String(id)))) return no(404, 'unknown-item', 'There is no such row.')

  /** Asked for, and what it comes to without what is of another project. */
  const asked = async (...call: Parameters<InternalApi['call']>): Promise<ScheduleSaid> => {
    const { ok, status, body: answer } = await api.call(...call)
    if (!ok || !isObject(answer)) return { status, answer }
    // A change that answers with everything as it is then: it goes in `view`, as of any other.
    if (Array.isArray(answer.groups)) return { status, answer: {} }
    return { status, answer: Object.fromEntries(Object.entries(answer).map(([name, value]) => [name, ['goes', 'not', 'already'].includes(name) && Array.isArray(value) ? value.filter(one => isObject(one) && only.has(String(one.projectId))) : value])) }
  }
  const does = (): Promise<ScheduleSaid> => {
    if (path === '/retry') return asked('POST', `/projects/${enc(String(body.projectId))}/tickets/${enc(String(body.spec))}/build/retry`, {})
    // Of the settings of this computer, these two and no other.
    if (path === '/settings') return asked('PUT', '/settings', { ...(body.keepAwake === 'runs' ? { keepAwake: 'runs' } : {}), ...(typeof body.railCapacity === 'number' ? { railCapacity: body.railCapacity } : {}) })
    return asked(method, `/schedule${path}${isUndone ? `?${projects}` : ''}`, body)
  }
  // The order of a list is of everything in it: what is of other projects goes after what was ordered, as it was.
  if (Array.isArray(body.order)) {
    const order = body.order, all = (await api.call('GET', '/schedule')).body as ScheduleView, own = all.groups.find(({ id }) => id === groupId)?.items ?? []
    body = { ...body, order: [...order, ...own.filter(({ id, project, state }) => state === 'waiting' && !only.has(project.id) && !order.includes(id)).map(({ id }) => id)] }
  }
  const said = await does()
  return kind === 'read' || said.status >= 400 ? said : { status: said.status, answer: path === '/settings' ? {} : said.answer, view: await view() }
}
/** As the host of the orders asks for it. */
export const scheduleFromAfar = (port: number) => (device: string, shared: readonly string[], ask: ScheduleAsk, most: number): Promise<ScheduleSaid> =>
  answerScheduleFromAfar(createInternalApi({ port, caller: { kind: 'order', device } }), shared, ask, most)
