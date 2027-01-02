import { Router, type Request, type Response } from 'express'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { DbInstance } from '../db'
import { getAllowedProjects } from './mobile-devices'
import type { MobileAuthedRequest } from './mobile-auth'
import { forPhone } from './mobile-redact'
import { parseRef, REF_KINDS } from '../mcp/v2/core/refs'
import { readSchedule } from '../modules/schedule/adapters/store'

/**
 * The phone drives Specrails through the MCP v2 surface, in process
 * (`POST /v1/mcp/:tool`): the same decision state, offers, version guards,
 * permission tiers, bound confirmations and localized text an MCP client gets.
 * A feature the phone gains here is, by construction, controllable over MCP.
 *
 * Only the tool actions listed in `MOBILE_MCP_ACTIONS` are reachable. An action
 * whose MCP policy asks for confirmation answers `confirmation_required` with a
 * preview and a confirmToken bound to this device; the phone shows the preview
 * and resends with `confirm`. Missions-wide reach (several projects, global
 * refs) needs a device with every project granted; a limited device reaches
 * only calls that name one of its projects (see `projectsOfCall`).
 */

/** A repository-relative path (no root, drive, `..`, `.`, empty segment or control characters). */
export function relativeCodePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096
    && !/^[\\/]|^[A-Za-z]:|[\x00-\x1f\\]/.test(value)
    && !value.split('/').some(part => part === '..' || part === '.' || part === '')
}

/** Tool → actions a paired phone may call. Everything else answers 403 `action_not_allowed_for_companion`. */
export const MOBILE_MCP_ACTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  // Missions: find and read them (the conversation screen: get/list with
  // options.view "mobile"), start one, talk to it (send, stop the reply, edit,
  // steer or drop a queued message), decide their cards, organize them (rename,
  // favorite, archive, trash/restore), attach photos and files, continue after
  // a usage limit or a lost connection (network_wait), ask aside, watch
  // subagents, read what a mission cost. Never purge (permanent) from the phone.
  specrails_missions: new Set([
    'list', 'search', 'get', 'card_decide',
    'create', 'send', 'abort', 'queue_edit', 'queue_remove', 'queue_steer',
    'update', 'archive', 'unarchive', 'delete', 'restore', 'trash', 'branch',
    'attach', 'attachments', 'limit_continue', 'network_wait', 'ask', 'subagents', 'subagents_stop', 'cost', 'usage',
  ]),
  // The "Needs you" inbox: read it, open an item (its Spec, chain or mission
  // and what the person can do), snooze and mark done (shared with Desktop).
  // Never `act`: it re-dispatches an offer in process, past this list; the
  // phone runs each offer's own call instead.
  specrails_inbox: new Set(['list', 'open', 'snooze', 'done']),
  // "Today": what needs the person, what is being built, what landed.
  specrails_overview: new Set(['app', 'project']),
  // Spend, subscription meters, provider limits, the spend limits.
  specrails_insights: new Set(['spend', 'usage', 'quota', 'limits', 'limits_set']),
  // The cards, a card's text, adding one, editing it, moving it to the trash
  // (restorable on Desktop) and attaching a photo to it. `record`: the Spec of
  // a card, as the person handles it on Desktop (its Intent, saving it,
  // building it live or alone on a rail with its rules, what waits for them,
  // delivering, chains) and the project's Specs, rails and chains at a glance.
  // `schedule`: what starts by itself at an hour, of every project that this device sees (`ofThoseItSees`).
  specrails_specs: new Set(['list', 'get', 'search', 'create', 'update', 'delete', 'restore', 'attach', 'trash', 'record', 'schedule']),
  // The projects this device may see (a limited device gets its own only) and a project's repositories.
  // `profiles`: how the cloud profiles stand, bringing them up to date, and going on here with a Spec
  // that another computer builds or a mission that it has (see MOBILE_CLOUD_OPS).
  specrails_projects: new Set(['list', 'get', 'repositories', 'profiles']),
  // A provider's models.
  specrails_providers: new Set(['models']),
  // The Code explorer (read only) and the first commit of a
  // repository that has none, empty: without one nothing can be built in it (noCommits in the state of a Spec).
  specrails_integrations: new Set(['code_tree', 'code_find', 'code_read', 'git_initial_commit']),
  // A project's settings (its Settings screen): read and change them, one
  // project at a time; app-wide settings stay on Desktop (see below).
  specrails_settings: new Set(['get', 'set']),
  // A mission's apps and processes (op list, logs, kill), always named by
  // options.mission (see mobileArgumentRefusal); terminals stay on Desktop.
  // After a Desktop restart: the interrupted missions (continuity list),
  // resuming or dismissing them (resume, settle).
  specrails_system: new Set(['background', 'continuity']),
}

/**
 * Mission conversations and a mission's processes reach past the project a
 * mission is pinned to (its agent sees more than that project): like the
 * phone's mission screens always were, they need a device with every project
 * granted. Reads of mission lists, cards and Intent stay project-scoped.
 */
function needsAllProjects(tool: string, action: string, args: Record<string, unknown>): boolean {
  const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
  if (tool === 'specrails_missions') return MISSION_CONVERSATION.has(action) || ((action === 'get' || action === 'list') && options.view === 'mobile')
  // How the profiles stand names every project and every computer; one Spec taken over is of its project only.
  if (tool === 'specrails_projects' && action === 'profiles') return options.op !== 'take_over'
  // Continuity resumes mission conversations across every project.
  return tool === 'specrails_system' && (action === 'background' || action === 'continuity')
}
const MISSION_CONVERSATION = new Set(['create', 'branch', 'send', 'abort', 'queue_edit', 'queue_remove', 'queue_steer'])
export const MISSION_ACCESS_REASON = 'Mission agents can access more than their pinned project. Missions require an all-projects device grant; your permitted Specs and Rails remain available.'

/**
 * The cloud profile ops a phone runs. Reading and syncing change nothing the
 * person decides, and `take_over` and `continue_mission` are offers of a Spec and
 * of a mission the phone already drives (the first always confirmed, the other
 * when its agent is working there). The rest belongs in front of a computer:
 * who gets in is told by comparing letters on two screens, the recovery code
 * goes to a file of that disk, a project is opened in one of its folders, and
 * what leaves this computer, or stops being kept, is read whole before a yes.
 */
const MOBILE_CLOUD_OPS = new Set(['list', 'sync', 'take_over', 'continue_mission'])

/** What is taken out of a Spec's history cannot be put back: it is done at a computer. Reading it and bringing a version back are not. */
const DESKTOP_HISTORY_OPS = new Set(['forget_version', 'clear_history'])

/** The background-process ops a phone runs (never start: a mission's agent starts its own). */
const MOBILE_BACKGROUND_OPS = new Set(['list', 'logs', 'kill'])

/**
 * App-wide reads a device limited to some projects may still make: catalogs
 * that hold no project's data (a provider's models). With a
 * project named they are checked like any other call.
 */
const MOBILE_CATALOG_READS: Readonly<Record<string, ReadonlySet<string>>> = {
  specrails_providers: new Set(['models']),
}

/**
 * The project settings sections a phone may read and change: the project's
 * own Settings, as Desktop shows them. App-wide sections (webhooks, MCP,
 * pairing, appearance…) and the terminal stay on Desktop. The commands it
 * writes in `verification` run on Desktop once they are accepted there.
 */
const MOBILE_PROJECT_SETTINGS = new Set([
  'agent_instructions', 'verification', 'subagents', 'branch', 'env', 'budget', 'telemetry', 'rules',
])

/**
 * Arguments a phone may not send even to an allowed action: MCP clients run on
 * the Desktop machine, a phone does not. `attach` reads a local path unless
 * the bytes come inline, so the phone must send `options.base64` with a plain
 * file name. Returns the refusal, or null when the call may go.
 */
export function mobileArgumentRefusal(tool: string, action: string, args: Record<string, unknown>): string | null {
  if (tool === 'specrails_settings') {
    if (typeof args.project !== 'string' || !args.project.trim()) return 'Name the project: a phone changes a project\'s settings, not the app\'s.'
    const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
    // A read may name several; a write changes `section`, whatever else is listed beside it.
    const listed = action === 'get' && Array.isArray(options.sections) ? options.sections : null
    const sections = [...listed ?? [], ...(listed && args.section === undefined ? [] : [args.section])]
    if (!sections.length || sections.some((section) => typeof section !== 'string' || !MOBILE_PROJECT_SETTINGS.has(section))) {
      return `Project settings only (${[...MOBILE_PROJECT_SETTINGS].join(', ')}); the rest stays on Desktop.`
    }
  }
  if (tool === 'specrails_projects' && action === 'profiles') {
    const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
    if (!MOBILE_CLOUD_OPS.has(typeof options.op === 'string' ? options.op.trim() : options.op === undefined ? 'list' : '')) return `A phone reads the cloud profiles (${[...MOBILE_CLOUD_OPS].join(', ')}); signing in, computers, the recovery code and what goes in or out of a profile are decided on Desktop.`
  }
  if (tool === 'specrails_specs' && action === 'record') {
    const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
    if (typeof options.op === 'string' && DESKTOP_HISTORY_OPS.has(options.op.trim())) return 'A version is forgotten, and a history cleared, at one of the person\'s computers: it cannot be undone.'
  }
  if (tool === 'specrails_system' && action === 'background') {
    const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
    if (!MOBILE_BACKGROUND_OPS.has(typeof args.op === 'string' ? args.op : 'list')) return 'A phone lists a mission\'s processes, reads their logs and stops them; starting one is the mission\'s.'
    const ref = typeof options.mission === 'string' ? parseRef(options.mission) : null
    if (ref?.kind !== 'mission' || typeof args.project !== 'string' || !args.project.trim()) return 'Name the project and the mission (options.mission): a phone reaches a mission\'s own processes.'
  }
  if (action === 'attach') {
    const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
    if (typeof options.base64 !== 'string' || !options.base64) return 'Send the file itself (options.base64); a phone cannot name a path on Desktop.'
    if (typeof options.file !== 'string' || !/^[^/\\]{1,200}$/.test(options.file) || options.file.startsWith('~') || options.file === '..') return 'options.file is the file name only.'
  }
  return null
}

/**
 * The projects a call reaches, for a device limited to some projects: its
 * `project` (or `filter.project`), the project of every project-scoped ref it
 * names, the project a mission is pinned to and the project an inbox item
 * belongs to. Null when the call names no project at all (an app-wide read).
 * A selector that matches no project, or a Home mission, is `false`.
 */
function projectsOfCall(db: DbInstance, args: Record<string, unknown>): Set<string> | null | false {
  const projects = db.prepare('SELECT id, slug FROM projects').all() as Array<{ id: string; slug: string }>
  const byKey = new Map<string, string>()
  for (const p of projects) { byKey.set(p.id, p.id); byKey.set(p.slug, p.id); byKey.set(`project:${p.slug}`, p.id) }
  const out = new Set<string>()
  let unknown = false
  const project = (selector: string) => {
    const id = byKey.get(selector.trim())
    if (id) out.add(id)
    else unknown = true
  }
  const missionProject = db.prepare('SELECT pinned_project_id AS pid FROM agent_conversations WHERE id = ?')
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || value == null) return
    if (Array.isArray(value)) { for (const v of value.slice(0, 200)) visit(v, depth + 1); return }
    if (typeof value === 'object') { for (const v of Object.values(value as Record<string, unknown>)) visit(v, depth + 1); return }
    if (typeof value !== 'string') return
    const ref = parseRef(value)
    if (!ref) return
    if (REF_KINDS[ref.kind] === 'project' && ref.project) project(ref.project)
    else if (ref.kind === 'project') project(ref.id)
    else if (ref.kind === 'mission') {
      const row = missionProject.get(ref.id) as { pid: string | null } | undefined
      if (row?.pid) out.add(row.pid)
      else unknown = true
    } else if (ref.kind === 'inbox') project(ref.id.split(':')[0] ?? '')
  }
  if (typeof args.project === 'string' && args.project.trim()) project(args.project)
  const filter = args.filter && typeof args.filter === 'object' ? args.filter as Record<string, unknown> : null
  if (typeof filter?.project === 'string' && filter.project.trim() && filter.project !== 'home') project(filter.project)
  const { project: _p, filter: _f, ...rest } = args
  visit(rest, 0)
  if (unknown) return false
  return out.size ? out : null
}

export type MobileMcpCall = (deviceId: string, tool: string, args: Record<string, unknown>) => Promise<CallToolResult>

export interface MobileMcpDeps {
  db: DbInstance
  /** Null until the MCP manager is up (it boots after the gateway). */
  call: () => MobileMcpCall | null
}

const TOOL_RE = /^specrails_[a-z_]{1,40}$/
const LANGS = new Set(['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'])

/** The v2 envelope of a tool result (structuredContent), or a failure envelope. */
function envelopeOf(result: CallToolResult): Record<string, unknown> {
  const value = result.structuredContent
  if (value && typeof value === 'object') return value as Record<string, unknown>
  const text = result.content?.find((part) => part.type === 'text')
  return { v: 2, ok: false, summary: '', error: { code: 'internal', message: text && 'text' in text ? String(text.text).slice(0, 400) : 'The call failed.', retryable: false } }
}

/** A project list for a limited device: its own projects only (no default or clone from elsewhere). */
function onlyAllowedProjects(envelope: Record<string, unknown>, allowed: ReadonlySet<string>): void {
  const data = envelope.data && typeof envelope.data === 'object' ? envelope.data as Record<string, unknown> : null
  if (!data) return
  const items = Array.isArray(data.items) ? data.items.filter((item) => item && typeof item === 'object' && allowed.has(String((item as Record<string, unknown>).id))) : []
  data.items = items
  data.total = items.length
  delete data.cloning
  if (envelope.page && typeof envelope.page === 'object') envelope.page = { ...(envelope.page as Record<string, unknown>), total: items.length }
  delete envelope.refs
  envelope.summary = ''
}

/** Whether a call names a project itself (`project`, `projectId` or `filter.project`). */
function namesProject(body: Record<string, unknown>): boolean {
  const filter = body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter) ? body.filter as Record<string, unknown> : {}
  return [body.project, body.projectId, filter.project].some((value) => value !== undefined && value !== null && value !== '')
}

/** An inbox list narrowed to some of the device's own projects (`filter.project` as a list). */
function inboxOfOwnProjects(body: Record<string, unknown>, tool: string, action: string, allowed: ReadonlySet<string>): boolean {
  if (tool !== 'specrails_inbox' || action !== 'list' || body.project !== undefined || body.projectId !== undefined) return false
  const filter = body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter) ? body.filter as Record<string, unknown> : {}
  return Array.isArray(filter.project) && filter.project.every((id) => typeof id === 'string' && allowed.has(id))
}

/**
 * The source text of a `code_read` page, to hand the phone as Desktop read it.
 * Only for the file the phone asked for, by a repository-relative path, as
 * `relativeCodePath` guards it: anything else goes through the redactor whole.
 */
function sourceTextOf(envelope: Record<string, unknown>, body: Record<string, unknown>): string | null {
  if (envelope.ok !== true || !envelope.data || typeof envelope.data !== 'object') return null
  const data = envelope.data as Record<string, unknown>
  if (typeof data.content !== 'string' || !relativeCodePath(data.path) || data.path !== body.path) return null
  return data.content
}

/** The page of a sketch, as it was drawn: it runs nothing and loads nothing, and the phone shows it in a closed frame. */
function sketchOf(envelope: Record<string, unknown>, body: Record<string, unknown>): string | null {
  if (envelope.ok !== true || !envelope.data || typeof envelope.data !== 'object') return null
  const { op } = (body.options && typeof body.options === 'object' ? body.options : {}) as Record<string, unknown>, { html } = envelope.data as Record<string, unknown>
  return op === 'sketch' && typeof html === 'string' ? html : null
}

/** A phone that makes a call: `allowed` null, every project. `shown`: the ones it knows of, when there are others in this computer that it does not. */
export interface CallingPhone { id: string; allowed: ReadonlySet<string> | null; shown?: ReadonlySet<string> }
const no = (status: number, error: string, detail?: string): { status: number; json: unknown } => ({ status, json: { error, ...(detail ? { detail } : {}) } })

/**
 * What is scheduled is of the computer, and of no project: one that does not see all of them is told what there is of its own, and names no other.
 * The hour and the limits of a list are of everything in it: a device that was given some projects does not change them for the rest.
 */
function ofThoseItSees(db: DbInstance, body: Record<string, unknown>, { allowed, shown }: CallingPhone): ReturnType<typeof no> | null {
  const sees = shown ?? allowed
  if (!sees) return null
  const { filter: _filter, ...rest } = body, reached = projectsOfCall(db, rest), { op } = (body.options && typeof body.options === 'object' ? body.options : {}) as Record<string, unknown>
  if (reached === false || [...reached ?? []].some(id => !sees.has(id))) return no(403, 'project_not_allowed', 'This device may not reach that project.')
  const list = typeof body.ref === 'string' ? parseRef(body.ref) : null
  if (allowed && list?.kind === 'schedule' && (op === 'go_on' || (op === 'set' && body.refs === undefined))
    && readSchedule(db).items.some(({ groupId, projectId, reason }) => groupId === list.id && reason?.code !== 'removed' && !allowed.has(projectId))) return no(403, 'project_not_allowed', 'That list also has Specs of projects that this device may not reach.')
  body.filter = { project: (db.prepare('SELECT id FROM projects').all() as Array<{ id: string }>).map(({ id }) => id).filter(id => sees.has(id)) }
  return null
}

/** One call of a phone, as the door answers it: the only way in, for one that is connected directly and for one that comes through the cloud. */
export async function answerPhone(deps: MobileMcpDeps, phone: CallingPhone, tool: string, body: Record<string, unknown>): Promise<{ status: number; json: unknown }> {
  const { id: deviceId, allowed } = phone
  const action = typeof body.action === 'string' ? body.action : ''
  if (!TOOL_RE.test(tool) || !MOBILE_MCP_ACTIONS[tool]?.has(action)) {
    return no(403, 'action_not_allowed_for_companion', `${tool}(${action}) stays on Desktop.`)
  }
  const refusal = mobileArgumentRefusal(tool, action, body)
  if (refusal) {
    return no(400, 'invalid_mobile_argument', refusal)
  }
  if (allowed !== null && needsAllProjects(tool, action, body)) {
    return tool === 'specrails_projects' ? no(403, 'project_not_allowed', 'The cloud profiles name every project: this device is limited to some.') : no(403, 'missions_unavailable', MISSION_ACCESS_REASON)
  }
  // A limited device lists projects like a full one; the answer keeps its own (below).
  const projectList = tool === 'specrails_projects' && action === 'list'
  // A limited device reads the inbox of its own projects (as /v1/inbox did): the list is narrowed to them.
  if (allowed !== null && tool === 'specrails_inbox' && action === 'list' && !namesProject(body)) {
    const existing = new Set((deps.db.prepare('SELECT id FROM projects').all() as Array<{ id: string }>).map((row) => row.id))
    body.filter = { ...(body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter) ? body.filter as Record<string, unknown> : {}), project: [...allowed].filter((id) => existing.has(id)) }
  }
  const isSchedule = tool === 'specrails_specs' && action === 'schedule', notIts = isSchedule ? ofThoseItSees(deps.db, body, phone) : null
  if (notIts) return notIts
  if (allowed !== null && !projectList && !isSchedule && !inboxOfOwnProjects(body, tool, action, allowed)) {
    // A device limited to some projects reaches only those: every call names
    // its project (or a ref inside it); app-wide reads stay with full access.
    const reached = projectsOfCall(deps.db, body)
    // A catalog read naming no project holds nothing of a project to guard.
    if (reached === null && !MOBILE_CATALOG_READS[tool]?.has(action)) {
      return no(403, 'project_required', 'This device is limited to some projects: name the project.')
    }
    if (reached === false || (reached !== null && [...reached].some((id) => !allowed.has(id)))) {
      return no(403, 'project_not_allowed', 'This device may not reach that project.')
    }
  }
  const call = deps.call()
  if (!call) return no(503, 'mcp_unavailable')
  // `lang` is the phone's app language (the envelope's text is localized to it).
  const { lang, ...rest } = body
  const args: Record<string, unknown> = { ...rest, ...(typeof lang === 'string' && LANGS.has(lang) ? { lang } : {}) }
  try {
    const envelope = envelopeOf(await call(deviceId, tool, args))
    if (projectList && allowed !== null) onlyAllowedProjects(envelope, allowed)
    const source = tool === 'specrails_integrations' && action === 'code_read' ? sourceTextOf(envelope, body) : null
    const sketch = tool === 'specrails_specs' && action === 'record' ? sketchOf(envelope, body) : null
    const out = forPhone(envelope)
    // Source text reaches the phone verbatim (the path scrubber would rewrite `/a/b` inside code); its metadata is redacted.
    if (source !== null) (out.data as Record<string, unknown>).content = source
    if (sketch !== null) (out.data as Record<string, unknown>).html = sketch
    return { status: 200, json: out }
  } catch {
    return no(502, 'mcp_call_failed')
  }
}

/**
 * The same for one that comes through the cloud, which was let in on this computer as one with every project. It is there for one of them, the
 * one that the order is about: a call that reaches any other goes no further. What is scheduled is the exception, as it is of the computer: of
 * that it is told what there is of the projects that it has too (`shared`), and a card that proposes an hour may have Specs of any of them.
 */
export async function answerPhoneFromAfar(deps: MobileMcpDeps, deviceId: string, projectId: string, tool: string, body: Record<string, unknown>, shared: readonly string[] = [projectId]): Promise<{ status: number; json: unknown }> {
  if (tool === 'specrails_specs' && body.action === 'schedule') return answerPhone(deps, { id: `cloud:${deviceId}`, allowed: null, shown: new Set(shared) }, tool, body)
  const reached = projectsOfCall(deps.db, body), action = String(body.action ?? ''), its = action === 'card_decide' ? shared : [projectId]
  if (reached === false || (reached === null ? !MOBILE_CATALOG_READS[tool]?.has(action) : [...reached].some(id => !its.includes(id)))) return no(403, 'project_not_allowed', 'This call is not about that project.')
  return answerPhone(deps, { id: `cloud:${deviceId}`, allowed: null }, tool, body)
}

export function createMobileMcpRouter(deps: MobileMcpDeps): Router {
  const router = Router()
  router.post('/mcp/:tool', async (req: Request, res: Response) => {
    const { id } = (req as MobileAuthedRequest).mobileDevice!, body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>
    const { status, json } = await answerPhone(deps, { id, allowed: getAllowedProjects(deps.db, id) }, typeof req.params.tool === 'string' ? req.params.tool : '', body)
    res.status(status).json(json)
  })
  return router
}
