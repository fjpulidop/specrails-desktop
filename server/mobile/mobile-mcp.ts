import { Router, type Request, type Response } from 'express'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { DbInstance } from '../db'
import { getAllowedProjects } from './mobile-devices'
import type { MobileAuthedRequest } from './mobile-auth'
import { redact } from './mobile-redact'
import { parseRef, REF_KINDS } from '../mcp/v2/core/refs'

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
  // Review a delivery (packet, changes, file diff, merge preview, CI) and decide it.
  specrails_deliveries: new Set(['list', 'get', 'decide']),
  // Missions: find and read them (the conversation screen: get/list with
  // options.view "mobile"), start one, talk to it (send, stop the reply, edit,
  // steer or drop a queued message), decide their cards, organize them (rename,
  // favorite, archive, trash/restore), attach photos and files, continue after
  // a usage limit or a lost connection (network_wait), ask aside, watch subagents
  // and drive their Intent. Never purge (permanent) from the phone.
  specrails_missions: new Set([
    'list', 'search', 'get', 'card_decide',
    'create', 'send', 'abort', 'queue_edit', 'queue_remove', 'queue_steer',
    'update', 'archive', 'unarchive', 'delete', 'restore', 'trash', 'branch',
    'attach', 'attachments', 'limit_continue', 'network_wait', 'ask', 'subagents', 'subagents_stop',
    'intent_list', 'intent_get', 'intent_pause', 'intent_resume', 'intent_hand_off', 'intent_return',
    'intent_relaunch', 'intent_discard', 'intent_close', 'intent_diff', 'intent_cost', 'cost', 'usage',
    // Explore (a project chat that drafts a spec): start it, talk, stop a reply.
    'chat_create', 'chat_send', 'chat_abort',
  ]),
  // The "Needs you" inbox: read it, answer a question, approve or reject, snooze
  // and mark done (shared with Desktop). Never `act`: it re-dispatches an offer
  // in process, past this list; the phone runs each offer's own call instead.
  specrails_inbox: new Set(['list', 'open', 'answer', 'approve', 'reject', 'snooze', 'done']),
  // A milestone chain the inbox brings up: read it, resume it, turn its
  // auto-advance on or off, cancel it. Launching a milestone and the rest of
  // the blueprint stay on Desktop.
  specrails_blueprint: new Set(['chain_get', 'chain_resume', 'chain_auto_advance', 'chain_cancel']),
  // "Today": what needs the person, what runs, what landed; app-wide glance.
  specrails_overview: new Set(['app', 'live']),
  // Spend, subscription meters, provider limits, cost forecasts, budget caps.
  specrails_insights: new Set(['spend', 'usage', 'quota', 'forecast', 'preflight', 'budget_get', 'budget_set']),
  // Runs: history (loop runs included), one run's story and why a failed one
  // stopped; the queue (read, pause, resume); launching a rail or specs (with
  // the cost preview) and stopping a run or a rail; what the inbox offers a
  // held or failed run (resume, past a usage limit, continue or start over);
  // pausing a run, a word for its agent mid-run (steer), and settling or
  // dismissing a finished runtime continuation.
  specrails_runs: new Set(['list', 'get', 'diagnose', 'queue', 'launch', 'stop', 'resume', 'limit', 'remedy', 'pause', 'steer', 'settle', 'dismiss', 'launch_all']),
  // The backlog, a spec's full text, adding one (AI request, as written, or an
  // Explore draft), editing it, moving it to the trash (restorable on
  // Desktop) and attaching a photo to it; notes for its next launch
  // (addenda: add, rewrite, dismiss, reopen). Never purge or delete a note.
  // `record`: the Spec of a card, as the person handles it on Desktop (its
  // Intent, saving it, building it live or on a rail with its rules, what waits
  // for them, delivering) and the project's Specs and rails at a glance.
  specrails_specs: new Set(['list', 'get', 'search', 'create', 'update', 'delete', 'restore', 'attach', 'trash', 'addendum_add', 'addendum_update', 'addendum_dismiss', 'addendum_reopen', 'record']),
  // The projects this device may see (a limited device gets its own only) and a project's repositories.
  specrails_projects: new Set(['list', 'get', 'repositories']),
  // A project's rails: read them, add one, rename it, assign specs, engine, profile.
  specrails_rails: new Set(['list', 'create', 'rename', 'configure']),
  // Models (and a project's Add Spec model) and a project's agent profiles.
  specrails_providers: new Set(['models', 'profiles_list']),
  // The loop library, for the rail Loop picker; the Code explorer (read only).
  specrails_integrations: new Set(['loops_list', 'code_tree', 'code_find', 'code_read']),
  // A project's settings (its Settings screen): read and change them, one
  // project at a time; app-wide settings stay on Desktop (see below).
  specrails_settings: new Set(['get', 'set']),
  // A mission's apps and processes (op list, logs, kill), always named by
  // options.mission (see mobileArgumentRefusal); terminals stay on Desktop.
  // After a Desktop restart: the interrupted missions and paused runs
  // (continuity list), resuming or dismissing them (resume, settle).
  specrails_system: new Set(['background', 'continuity']),
}

/**
 * Mission conversations and a mission's processes reach past the project a
 * mission is pinned to (its agent sees more than that project): like the
 * phone's mission screens always were, they need a device with every project
 * granted. Reads of mission lists, cards and Intent stay project-scoped.
 */
export function needsAllProjects(tool: string, action: string, args: Record<string, unknown>): boolean {
  const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
  if (tool === 'specrails_missions') return MISSION_CONVERSATION.has(action) || ((action === 'get' || action === 'list') && options.view === 'mobile')
  // Continuity resumes mission conversations across every project.
  return tool === 'specrails_system' && (action === 'background' || action === 'continuity')
}
const MISSION_CONVERSATION = new Set(['create', 'branch', 'send', 'abort', 'queue_edit', 'queue_remove', 'queue_steer'])
export const MISSION_ACCESS_REASON = 'Mission agents can access more than their pinned project. Missions require an all-projects device grant; your permitted Specs and Rails remain available.'

/** The background-process ops a phone runs (never start: a mission's agent starts its own). */
const MOBILE_BACKGROUND_OPS = new Set(['list', 'logs', 'kill'])

/**
 * App-wide reads a device limited to some projects may still make: catalogs
 * that hold no project's data (the loop library, a provider's models). With a
 * project named they are checked like any other call.
 */
export const MOBILE_CATALOG_READS: Readonly<Record<string, ReadonlySet<string>>> = {
  specrails_integrations: new Set(['loops_list']),
  specrails_providers: new Set(['models']),
}

/**
 * The project settings sections a phone may read and change: the project's
 * own Settings, as Desktop shows them. App-wide sections (webhooks, MCP,
 * pairing, appearance…) and the terminal stay on Desktop.
 */
export const MOBILE_PROJECT_SETTINGS = new Set([
  'general', 'agent_instructions', 'runtime', 'guardrails', 'verification', 'subagents',
  'branch', 'env', 'budget', 'telemetry', 'retention', 'rules',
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
    const sections = Array.isArray(options.sections) ? options.sections : [args.section]
    if (!sections.length || sections.some((section) => typeof section !== 'string' || !MOBILE_PROJECT_SETTINGS.has(section))) {
      return `Project settings only (${[...MOBILE_PROJECT_SETTINGS].join(', ')}); the rest stays on Desktop.`
    }
  }
  if (tool === 'specrails_runs' && action === 'launch') {
    // The phone launches a rail or specs (a loop on them included), never a raw command or a template.
    const target = args.target && typeof args.target === 'object' ? args.target as Record<string, unknown> : {}
    if (target.command !== undefined || target.template !== undefined) return 'Launch a rail or specs from the phone; commands and templates stay on Desktop.'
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
export function projectsOfCall(db: DbInstance, args: Record<string, unknown>): Set<string> | null | false {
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
const JSON_POINTER_RE = /^(\/[A-Za-z0-9_~-]*)+$/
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
export function sourceTextOf(envelope: Record<string, unknown>, body: Record<string, unknown>): string | null {
  if (envelope.ok !== true || !envelope.data || typeof envelope.data !== 'object') return null
  const data = envelope.data as Record<string, unknown>
  if (typeof data.content !== 'string' || !relativeCodePath(data.path) || data.path !== body.path) return null
  return data.content
}

export function createMobileMcpRouter(deps: MobileMcpDeps): Router {
  const router = Router()
  router.post('/mcp/:tool', async (req: Request, res: Response) => {
    const tool = typeof req.params.tool === 'string' ? req.params.tool : ''
    const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>
    const action = typeof body.action === 'string' ? body.action : ''
    if (!TOOL_RE.test(tool) || !MOBILE_MCP_ACTIONS[tool]?.has(action)) {
      res.status(403).json({ error: 'action_not_allowed_for_companion', detail: `${tool}(${action}) stays on Desktop.` })
      return
    }
    const refusal = mobileArgumentRefusal(tool, action, body)
    if (refusal) {
      res.status(400).json({ error: 'invalid_mobile_argument', detail: refusal })
      return
    }
    const device = (req as MobileAuthedRequest).mobileDevice!
    const allowed = getAllowedProjects(deps.db, device.id)
    if (allowed !== null && needsAllProjects(tool, action, body)) {
      res.status(403).json({ error: 'missions_unavailable', detail: MISSION_ACCESS_REASON })
      return
    }
    // A limited device lists projects like a full one; the answer keeps its own (below).
    const projectList = tool === 'specrails_projects' && action === 'list'
    // A limited device reads the inbox of its own projects (as /v1/inbox did): the list is narrowed to them.
    if (allowed !== null && tool === 'specrails_inbox' && action === 'list' && !namesProject(body)) {
      const existing = new Set((deps.db.prepare('SELECT id FROM projects').all() as Array<{ id: string }>).map((row) => row.id))
      body.filter = { ...(body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter) ? body.filter as Record<string, unknown> : {}), project: [...allowed].filter((id) => existing.has(id)) }
    }
    if (allowed !== null && !projectList && !inboxOfOwnProjects(body, tool, action, allowed)) {
      // A device limited to some projects reaches only those: every call names
      // its project (or a ref inside it); app-wide reads stay with full access.
      const reached = projectsOfCall(deps.db, body)
      // A catalog read naming no project holds nothing of a project to guard.
      if (reached === null && !MOBILE_CATALOG_READS[tool]?.has(action)) {
        res.status(403).json({ error: 'project_required', detail: 'This device is limited to some projects: name the project.' })
        return
      }
      if (reached === false || (reached !== null && [...reached].some((id) => !allowed.has(id)))) {
        res.status(403).json({ error: 'project_not_allowed', detail: 'This device may not reach that project.' })
        return
      }
    }
    const call = deps.call()
    if (!call) { res.status(503).json({ error: 'mcp_unavailable' }); return }
    // `lang` is the phone's app language (the envelope's text is localized to it).
    const { lang, ...rest } = body
    const args: Record<string, unknown> = { ...rest, ...(typeof lang === 'string' && LANGS.has(lang) ? { lang } : {}) }
    try {
      const envelope = envelopeOf(await call(device.id, tool, args))
      if (projectList && allowed !== null) onlyAllowedProjects(envelope, allowed)
      const source = tool === 'specrails_integrations' && action === 'code_read' ? sourceTextOf(envelope, body) : null
      const out = redact(envelope, { keepRelativePaths: true })
      // Source text reaches the phone verbatim (the path scrubber would rewrite `/a/b` inside code); its metadata is redacted.
      if (source !== null) (out.data as Record<string, unknown>).content = source
      // `untrusted` holds JSON pointers into the envelope (`/data/items/0/title`), not file paths.
      if (Array.isArray(envelope.untrusted)) out.untrusted = envelope.untrusted.filter((p): p is string => typeof p === 'string' && JSON_POINTER_RE.test(p))
      res.json(out)
    } catch {
      res.status(502).json({ error: 'mcp_call_failed' })
    }
  })
  return router
}
