/**
 * What the window of a computer, or an assistant on it, asks of the schedule of another one: the same routes as its own (`/api/schedule`),
 * from a closed list, with each project by the id that it has in the cloud. What a list lets begin is decided by the computer it is in.
 */
type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)

/** As an order names it. A computer of an earlier version has no such tool, and says so. */
export const SCHEDULE_THERE = 'specrails_schedule'
export type AskMethod = 'GET' | 'POST' | 'PATCH' | 'PUT'
export interface ScheduleAsk { method: AskMethod; /** After `/api/schedule`, without its query. */ path: string; query?: Record<string, string>; body?: Json }
/** What comes back. `answer`: of the route. `view`: how everything is there once it was done, so that nobody asks again. */
export interface ScheduleSaid { status: number; answer: unknown; view?: unknown }
/** What was given an hour there, by the id that its project has here. */
export interface ScheduledThere { projectId: string; what: { spec: number } | { chain: string } }

/** `read`: nothing changes. `change`: of the schedule, which only that computer has. `begins`: something starts to be built. */
type Kind = 'read' | 'change' | 'begins'
const ROUTES: ReadonlyArray<readonly [AskMethod, RegExp, Kind]> = [
  ['GET', /^$/, 'read'], ['GET', /^\/choices$/, 'read'], ['GET', /^\/look$/, 'read'], ['POST', /^\/preview$/, 'read'],
  ['POST', /^\/items(?:\/(?:move|remove|restore|look))?$/, 'change'], ['PATCH', /^\/items$/, 'change'], ['PATCH', /^\/groups\/[\w-]{1,100}$/, 'change'],
  ['POST', /^\/items\/launch$/, 'begins'], ['POST', /^\/groups\/[\w-]{1,100}\/go-on$/, 'begins'],
  // Two things of the computer that decide whether a night works, and one of a Spec: what its page has buttons for.
  ['PUT', /^\/settings$/, 'change'], ['POST', /^\/retry$/, 'begins'],
]
export const kindOf = ({ method, path }: Pick<ScheduleAsk, 'method' | 'path'>): Kind | null => ROUTES.find(([of, route]) => of === method && route.test(path))?.[2] ?? null

/** Null: it is none of these. What is inside is seen to by the routes themselves. */
export function readAsk(said: unknown): ScheduleAsk | null {
  const { method, path, query, body } = isObject(said) ? said : {}
  if (typeof method !== 'string' || typeof path !== 'string' || !kindOf({ method: method as AskMethod, path })) return null
  if ((query !== undefined && !(isObject(query) && Object.values(query).every(value => typeof value === 'string'))) || (body !== undefined && !isObject(body))) return null
  return { method: method as AskMethod, path, ...(query ? { query: query as Record<string, string> } : {}), ...(body ? { body } : {}) }
}

/** The projects that it names, each one once. */
export function projectsOf({ query, body }: ScheduleAsk): string[] {
  const items = Array.isArray(body?.items) ? body.items : []
  return [...new Set([query?.projectId, body?.projectId, ...items.map(item => isObject(item) ? item.projectId : undefined)].filter(id => typeof id === 'string'))]
}
/** The same said by another computer, where each project has another id. Only what names a project is touched: whatever a person wrote stays as it is. */
export function withProjects<Value>(value: Value, idOf: ReadonlyMap<string, string>): Value {
  const named = (id: unknown): unknown => typeof id === 'string' ? idOf.get(id) ?? id : id
  const walk = (one: unknown, isProject = false): unknown => Array.isArray(one) ? one.map(inner => walk(inner, isProject)) : !isObject(one) ? one
    : Object.fromEntries(Object.entries(one).map(([name, inner]) => [name, name === 'projectId' || (isProject && name === 'id') ? named(inner) : walk(inner, name === 'project' || name === 'projects')]))
  return walk(value) as Value
}
