import { Router, type Request, type Response } from 'express'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { DbInstance } from '../db'
import { getAllowedProjects } from './mobile-devices'
import type { MobileAuthedRequest } from './mobile-auth'
import { redact } from './mobile-redact'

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
 * refs) needs a device with every project granted, as `/v1` missions do.
 */

/** Tool → actions a paired phone may call. Everything else answers 403 `action_not_allowed_for_companion`. */
export const MOBILE_MCP_ACTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  // Review a delivery (packet, changes, file diff, merge preview, CI) and decide it.
  specrails_deliveries: new Set(['list', 'get', 'decide']),
  // Missions: find and read them, decide their cards, organize them (rename,
  // favorite, archive, trash/restore), attach photos and files, continue after
  // a usage limit, ask aside, watch subagents and drive their Intent. Never
  // purge (permanent) from the phone.
  specrails_missions: new Set([
    'list', 'search', 'get', 'card_decide',
    'update', 'archive', 'unarchive', 'delete', 'restore', 'trash',
    'attach', 'attachments', 'limit_continue', 'ask', 'subagents', 'subagents_stop',
    'intent_list', 'intent_get', 'intent_pause', 'intent_resume', 'intent_hand_off', 'intent_return',
    'intent_relaunch', 'intent_discard', 'intent_close', 'intent_diff', 'intent_cost',
  ]),
  // Inbox rows the companion's own /v1/inbox actions do not cover.
  specrails_inbox: new Set(['open', 'approve', 'reject']),
  // "Today": what needs the person, what runs, what landed; app-wide glance.
  specrails_overview: new Set(['app', 'live']),
  // Spend, subscription meters, provider limits, cost forecasts, budget caps.
  specrails_insights: new Set(['spend', 'usage', 'quota', 'forecast', 'preflight', 'budget_get', 'budget_set']),
  // Runs: history (loop runs included), one run's story and why a failed one stopped.
  specrails_runs: new Set(['list', 'get', 'diagnose']),
  // A spec's full text, editing it, and attaching a photo to it.
  specrails_specs: new Set(['get', 'update', 'attach']),
  // A project's settings (its Settings screen): read and change them, one
  // project at a time; app-wide settings stay on Desktop (see below).
  specrails_settings: new Set(['get', 'set']),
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
  if (action === 'attach') {
    const options = args.options && typeof args.options === 'object' ? args.options as Record<string, unknown> : {}
    if (typeof options.base64 !== 'string' || !options.base64) return 'Send the file itself (options.base64); a phone cannot name a path on Desktop.'
    if (typeof options.file !== 'string' || !/^[^/\\]{1,200}$/.test(options.file) || options.file.startsWith('~') || options.file === '..') return 'options.file is the file name only.'
  }
  return null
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
    if (getAllowedProjects(deps.db, device.id) !== null) {
      res.status(403).json({ error: 'all_projects_required', detail: 'This device is limited to some projects; Desktop decisions from the phone need every project granted.' })
      return
    }
    const call = deps.call()
    if (!call) { res.status(503).json({ error: 'mcp_unavailable' }); return }
    // `lang` is the phone's app language (the envelope's text is localized to it).
    const { lang, ...rest } = body
    const args: Record<string, unknown> = { ...rest, ...(typeof lang === 'string' && LANGS.has(lang) ? { lang } : {}) }
    try {
      const envelope = envelopeOf(await call(device.id, tool, args))
      const out = redact(envelope, { keepRelativePaths: true })
      // `untrusted` holds JSON pointers into the envelope (`/data/items/0/title`), not file paths.
      if (Array.isArray(envelope.untrusted)) out.untrusted = envelope.untrusted.filter((p): p is string => typeof p === 'string' && JSON_POINTER_RE.test(p))
      res.json(out)
    } catch {
      res.status(502).json({ error: 'mcp_call_failed' })
    }
  })
  return router
}
