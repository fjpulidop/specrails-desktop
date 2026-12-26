import { z } from 'zod'
import { pairedName, pairedPhone, quotedName } from '../core/cloud'
import { defineTool, type PreviewInput, type V2CallContext } from '../core/registry'
import { F, WRITE_FIELDS, optionsOf } from '../core/views'
import { V2ToolError, result, type ResultMeta } from '../core/envelope'
import { pageOf } from '../core/cursor'
import { formatRef, parseRef } from '../core/refs'
import { untrusted, neutralize } from '../core/untrusted'
import { shortHash } from '../core/canonical'
import { asRecord } from '../core/text'
import { apiCall, McpApiError } from '../../tools/types'
import { backgroundTool, flowBackgroundException } from '../../tools/background'
import { getProjectRepositories } from '../../../project-repositories'
import { GIT_DIAGNOSTIC_ACTIONS, isGitDiagnosticAction } from '../../../git-diagnostics'
import { WEBHOOK_EVENTS, type ProjectRow } from '../../../desktop-db'

/**
 * `specrails_integrations`: Jira, plugins (and the app-global Headroom
 * proxy), Code Explorer reads, read-only git/GitHub, webhooks, the app's own
 * tests and the mobile gateway status. Thin over the existing routes
 * (`jira-router.ts`, `plugins-router.ts`, `global-plugins-router.ts`,
 * `code-explorer-router.ts`, `project-router-git.ts`,
 * `desktop-router-webhooks.ts`, `mobile-admin-router.ts`): the server owns
 * validation, secrets, sync and every WebSocket event. Secrets (Jira token,
 * webhook secret) are write-only: accepted in `values`, never echoed.
 */

type Row = Record<string, unknown>
const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const str = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined
const num = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined
const enc = encodeURIComponent
const SECRET_KEYS = new Set(['token', 'secret', 'password'])

const valuesOf = (args: Row): Row => asRecord(args.values)
const opOf = (args: Row, fallback: string): string => str(optionsOf(args).op) ?? fallback
/** Body fields from `values`, only the listed keys, never undefined. */
const pick = (source: Row, keys: readonly string[]): Row => Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]))
const hostOf = (url: unknown): string => { try { return new URL(String(url)).host } catch { return String(url ?? '') } }
/** A user-facing copy of `values` with secrets reduced to a flag (previews, summaries). */
const redacted = (values: Row): Row => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, SECRET_KEYS.has(key) ? Boolean(value) : value]))

const projectBase = (ctx: V2CallContext, args: Row): { row: ProjectRow; base: string } => {
  const row = ctx.v2.project(args)
  return { row, base: `/projects/${enc(row.id)}` }
}

/** `id` as a bare id or a ref of one of `kinds` (ref wins). */
function idOf(args: Row, kinds: readonly string[], field: 'id' | 'ref' = 'id'): string | undefined {
  for (const value of [args[field], args.ref, args.id]) {
    const parsed = parseRef(value)
    if (parsed && kinds.includes(parsed.kind)) return parsed.id
  }
  return str(args[field]) ?? str(args.id)
}

function writeMeta(summary: string, extra: ResultMeta = {}): ResultMeta {
  return { summary, ...extra }
}

// ── Jira ────────────────────────────────────────────────────────────────────

const JIRA_CREDENTIALS = ['baseUrl', 'accountEmail', 'token'] as const
const JIRA_CONNECT = [...JIRA_CREDENTIALS, 'jiraProjectKey', 'statusMap', 'discardStatus'] as const
const JIRA_UPDATE = ['enabled', 'statusMap', 'discardStatus'] as const

interface JiraState { connected: boolean; connection: Row; outbox: Row }

async function jiraState(ctx: V2CallContext, base: string): Promise<JiraState> {
  const out = asRecord(await apiCall(ctx, 'GET', `${base}/jira/connection`))
  return { connected: out.connected === true, connection: asRecord(out.connection), outbox: asRecord(out.outbox) }
}

const jiraVersion = (state: JiraState) => shortHash({ c: state.connected, k: state.connection.jiraProjectKey, e: state.connection.enabled, u: state.connection.updatedAt })

/** Spec id of a Jira-backed spec: `spec:<project>/<id>` ref or a bare local id. */
function specIdOf(args: Row): number {
  const raw = idOf(args, ['spec'])
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id <= 0) throw new V2ToolError('invalid_input', 'Pass the spec as ref (spec:<project>/<id>) or its local numeric id.')
  return id
}

function jiraConnectionView(state: JiraState): Row {
  const c = state.connection
  return state.connected
    ? { connected: true, host: hostOf(c.baseUrl), baseUrl: c.baseUrl, deployment: c.deployment, key: c.jiraProjectKey, enabled: c.enabled, hasToken: c.hasToken, accountEmail: c.accountEmail, statusMap: c.statusMap, discardStatus: c.discardStatus, lastSyncAt: c.highWaterMs ? new Date(Number(c.highWaterMs)).toISOString() : null, outbox: state.outbox }
    : { connected: false }
}

// ── Plugins and Headroom ────────────────────────────────────────────────────

const HEADROOM = 'headroom'
const isHeadroom = (id: unknown) => typeof id === 'string' && id.trim().toLowerCase() === HEADROOM
/** Tapflow (iOS Simulator / Android emulator streaming): app-global like Headroom. */
const TAPFLOW = 'tapflow'
const isTapflow = (id: unknown) => typeof id === 'string' && id.trim().toLowerCase() === TAPFLOW
const pluginName = (args: Row) => idOf(args, ['plugin']) ?? ''
const providerQuery = (args: Row) => {
  const provider = str(optionsOf(args).provider)
  return { provider, query: provider ? `?provider=${enc(provider)}` : '', body: provider ? { provider } : undefined }
}
const headroomProvider = (ctx: V2CallContext, args: Row): string => {
  const provider = str(optionsOf(args).provider)
  if (provider !== 'claude' && provider !== 'codex') throw new V2ToolError('invalid_input', ctx.v2.t('integrations.error.headroom_provider'))
  return provider
}

function pluginItem(raw: unknown): Row {
  const p = asRecord(raw)
  // A global plugin may report a structured status (Tapflow: { phase, version, issue }).
  const structured = p.status && typeof p.status === 'object' ? asRecord(p.status) : null
  const status = structured ? (structured.phase ?? (structured.installed ? 'installed' : 'available')) : p.status ?? (p.installed ? 'installed' : 'available')
  return { ref: formatRef('plugin', String(p.name ?? p.id ?? '')), name: p.name ?? p.id, title: p.displayName ?? p.title ?? p.name, status, version: p.version ?? p.installedVersion ?? structured?.version ?? null, health: p.health ?? structured?.issue ?? null, drift: p.drift ?? p.updateAvailable ?? null }
}

async function pluginRow(ctx: V2CallContext, args: Row): Promise<Row> {
  if (isHeadroom(pluginName(args))) return asRecord(await apiCall(ctx, 'GET', '/global-plugins/headroom'))
  if (isTapflow(pluginName(args))) return asRecord(asRecord(await apiCall(ctx, 'GET', '/global-plugins/tapflow')).status)
  const { base } = projectBase(ctx, args)
  const list = asArray(asRecord(await apiCall(ctx, 'GET', `${base}/plugins${providerQuery(args).query}`)).plugins)
  const found = list.map(asRecord).find((p) => p.name === pluginName(args))
  if (!found) throw new V2ToolError('not_found', `No plugin "${pluginName(args)}". List them with plugins_list.`)
  return found
}

async function pluginOp(ctx: V2CallContext, args: Row, op: 'install' | 'uninstall' | 'activate' | 'deactivate' | 'update'): Promise<unknown> {
  const prerequisite = op === 'install' ? str(optionsOf(args).prerequisite) : null
  if (prerequisite) {
    // A plugin's missing prerequisite (its verify names it), installed like the plugin card's "Install uv".
    const { base } = projectBase(ctx, args)
    const out = await apiCall(ctx, 'POST', `${base}/plugins/_prerequisites/${enc(prerequisite)}/install`, {})
    return result(out, writeMeta(ctx.v2.t('integrations.summary.plugins_done', { id: prerequisite, op }), {}))
  }
  const id = pluginName(args)
  let out: unknown
  if (isHeadroom(id)) {
    if (op === 'activate' || op === 'deactivate') out = await apiCall(ctx, 'POST', `/global-plugins/headroom/${op}`, { provider: headroomProvider(ctx, args) })
    else if (op === 'update') {
      const port = num(optionsOf(args).port)
      if (port === undefined) throw new V2ToolError('invalid_input', 'Headroom update takes options.port (the relay port).')
      out = await apiCall(ctx, 'POST', '/global-plugins/headroom/port', { port })
    } else out = await apiCall(ctx, 'POST', `/global-plugins/headroom/${op}`, {})
  } else if (isTapflow(id)) {
    if (op === 'update') throw new V2ToolError('invalid_input', 'Tapflow is pinned to the version Specrails supports; there is nothing to update.')
    // Install opens Tapflow's interactive setup in a Specrails terminal: the person answers it there.
    out = await apiCall(ctx, 'POST', `/global-plugins/tapflow/${op}`, {})
  } else {
    const { base } = projectBase(ctx, args)
    const { query, body } = providerQuery(args)
    out = op === 'uninstall'
      ? await apiCall(ctx, 'DELETE', `${base}/plugins/${enc(id)}${query}`)
      : await apiCall(ctx, 'POST', `${base}/plugins/${enc(id)}/${op}`, body)
  }
  return result(out, writeMeta(ctx.v2.t('integrations.summary.plugins_done', { id, op }), { refs: { plugin: formatRef('plugin', id) } }))
}

// ── Code Explorer ───────────────────────────────────────────────────────────

/** Repository members from the live project context (it carries the memberships), else the row. */
function repositoriesOf(ctx: V2CallContext, row: ProjectRow) {
  let project: unknown = row
  try { project = ctx.registry.getContext(row.id)?.project ?? row } catch { /* row */ }
  return getProjectRepositories(project as Parameters<typeof getProjectRepositories>[0])
}

interface CodeScope {
  row: ProjectRow; base: string; repositoryId?: string; multi: boolean
  /** What says which repository a line found is of: nothing when there is no doubt, its name when no other has it. */
  whose: readonly string[]
}

/** The repository a call names: by its id, its ref or, when no other of the project has it, its name. */
function codeScope(ctx: V2CallContext, args: Row): CodeScope {
  const row = ctx.v2.project(args)
  const parsed = parseRef(args.repository)
  const asked = parsed?.kind === 'repository' ? parsed.id : str(args.repository)
  const members = repositoriesOf(ctx, row)
  const known = asked === undefined ? [] : members.filter((m) => m.id === asked)
  const named = asked === undefined || known.length ? known : members.filter((m) => m.name.toLowerCase() === asked.toLowerCase())
  if (asked !== undefined && named.length !== 1) {
    const choices = (named.length ? named : members).map((m) => ({ ref: formatRef('repository', m.id, row.slug), name: m.name }))
    throw named.length ? new V2ToolError('ambiguous', `Several repositories are named "${asked}": pass the ref of one.`, { choices }) : new V2ToolError('invalid_input', `Unknown repository "${asked}".`, { choices })
  }
  const repositoryId = named[0]?.id
  const base = `/projects/${enc(row.id)}${repositoryId ? `/repositories/${enc(repositoryId)}` : ''}`
  const names = new Set(members.map((m) => m.name.toLowerCase())), multi = members.length > 1
  return { row, base, ...(repositoryId ? { repositoryId } : {}), multi, whose: repositoryId || !multi ? [] : names.size === members.length ? ['repositoryName'] : ['repositoryId', 'repositoryName'] }
}

/** File reads in a multi-repository project need a repository; list the choices. */
function requireRepository(ctx: V2CallContext, scope: CodeScope): void {
  if (scope.multi && !scope.repositoryId) {
    const members = repositoriesOf(ctx, scope.row)
    throw new V2ToolError('ambiguous', 'This project has several repositories; pass repository.', { choices: members.map((m) => ({ ref: formatRef('repository', m.id, scope.row.slug), name: m.name })) })
  }
}

/** A file as it is listed, without what is already known of it: the repository, when it is the one that was asked for. */
function ofScope(entry: Row, scope: CodeScope): Row {
  if (!scope.repositoryId) return entry
  const { repositoryId: _repositoryId, repositoryName: _repositoryName, ...rest } = entry
  return rest
}

/** Why a search did not look at everything, by the kind of reason; the rest are files that could not be read. */
const CUT_BY: ReadonlyArray<[RegExp, string]> = [[/time-limit|cancelled/, 'time'], [/(entry|file|byte|output|repository)-limit/, 'size'], [/repository-unavailable/, 'repository']]
const LIKE_A_REGEX = /\.[*+]|\\[bBdDsSwW.()[\]{}]|^\^|\$$|\[[^\]]*\]|\(\?/

/** What a search found, in a line that says first when it did not look at everything, and why. */
function searchSummary(ctx: V2CallContext, query: string, regex: boolean, out: Row, count: number): string {
  const say = (key: string, params: Record<string, string | number> = {}) => ctx.v2.t(`integrations.${key}`, params)
  const parts = asArray(out.anyOf).map(String), shown = neutralize(parts.length ? parts.join(', ') : query)
  const reasons = asArray(out.truncationReasons).map(String).filter((reason) => reason !== 'match-limit')
  const total = typeof out.total === 'number' ? out.total : undefined
  const first = [...(regex && out.regex !== true ? [say('summary.code_search_not_regex')] : []), ...(parts.length ? [say('summary.code_search_any', { query: neutralize(query) })] : [])]
  if (reasons.length || (out.truncated === true && total === undefined)) {
    const why = reasons.length ? CUT_BY.find(([pattern]) => reasons.some((reason) => pattern.test(reason)))?.[1] ?? 'files' : 'size'
    return [say('summary.code_search_cut', { why: say(`search.${why}`), count, query: shown }), ...first].join(' ')
  }
  if (total !== undefined && total > count) return [...first, say('summary.code_search_more', { count, total, files: Number(out.files ?? 0), query: shown })].join(' ')
  if (!count) return [...first, say('summary.code_search_none', { query: shown }), ...(!regex && LIKE_A_REGEX.test(query) ? [say('summary.code_search_literal')] : [])].join(' ')
  return [...first, say('summary.code_search', { count, query: shown })].join(' ')
}

const qs = (entries: Record<string, unknown>): string => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(entries)) if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

/** Where the code is looked at: the folder as it is, or `build`, what a build starts from, which the folder may be behind. */
function lookedAt(args: Row): 'build' | undefined {
  const { at } = optionsOf(args)
  if (at === undefined || at === null || at === 'build') return at ?? undefined
  throw new V2ToolError('invalid_input', 'options.at can only be "build": the code as a build will have it. Leave it out to look at the folder.')
}

async function withFindHint<T>(path: string, run: () => Promise<T>, at?: 'build'): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof McpApiError && err.status === 404) {
      const name = path.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || path
      throw new V2ToolError('not_found', `No file ${path} ${at ? 'in what a build starts from' : 'at the project root'}. Paths are project-relative; locate it first.`, {
        next: [{ tool: 'specrails_integrations', args: { action: 'code_find', query: name, ...(at ? { options: { at } } : {}) }, why: 'Find the project-relative path.' }],
      })
    }
    throw err
  }
}

// ── Git (read-only, fixed commands) ─────────────────────────────────────────

async function gitDiagnostic(ctx: V2CallContext, args: Row, op: string): Promise<Row> {
  if (!isGitDiagnosticAction(op)) throw new V2ToolError('invalid_input', `Unknown git op "${op}". Allowed: ${GIT_DIAGNOSTIC_ACTIONS.join(', ')}.`)
  const scope = codeScope(ctx, args)
  requireRepository(ctx, scope)
  return asRecord(await apiCall(ctx, 'GET', `${scope.base}/git/diagnostic${qs({ action: op })}`))
}

/** A fixed git/gh command's outcome; a non-zero exit is a normal answer (no remote, gh signed out). */
function commandView(out: Row): Row {
  const clip = (text: unknown) => typeof text === 'string' ? neutralize(text.length > 6000 ? `${text.slice(0, 6000)}…` : text) : text
  return { ok: out.ok !== false, exitCode: out.exitCode ?? out.code ?? null, stdout: clip(out.stdout), stderr: clip(out.stderr) }
}

async function gitCommand(ctx: V2CallContext, args: Row, op: string) {
  const view = commandView(await gitDiagnostic(ctx, args, op))
  return result(view, {
    summary: ctx.v2.t('integrations.summary.git_command', { op, outcome: view.ok ? ctx.v2.t('integrations.word.ok') : ctx.v2.t('integrations.word.failed') }),
    untrusted: untrusted('/data/stdout', '/data/stderr'),
  })
}

// ── Webhooks (app-global, /api/webhooks) ────────────────────────────────────

const WEBHOOK_FIELDS = ['url', 'secret', 'events', 'projectId', 'enabled'] as const
/** The events a webhook may subscribe to: a Spec's moves (the server's own list). */
function checkWebhookEvents(ctx: V2CallContext, values: Row): void {
  if (values.events === undefined) return
  const events = values.events
  const unknown = Array.isArray(events) ? events.filter((event) => !(WEBHOOK_EVENTS as readonly unknown[]).includes(event)) : [events]
  if (!Array.isArray(events) || !events.length || unknown.length) {
    throw new V2ToolError('invalid_input', ctx.v2.t('integrations.error.webhook_events', { events: WEBHOOK_EVENTS.join(', '), unknown: unknown.map(String).join(', ') || '—' }))
  }
}
async function webhookRow(ctx: V2CallContext, id: string): Promise<Row> {
  const list = asArray(asRecord(await apiCall(ctx, 'GET', '/webhooks')).webhooks).map(asRecord)
  const found = list.find((hook) => String(hook.id) === id)
  if (!found) throw new V2ToolError('not_found', ctx.v2.t('integrations.error.webhook_not_found', { id }))
  return found
}
// A URL receives the app's events from then on: creating a webhook or changing its URL is external.
const WEBHOOK_MUTATING: Record<string, { tier: 'write' | 'destructive'; confirm: 'irreversible' | 'external' | null | ((args: Row) => 'external' | null) }> = {
  create: { tier: 'write', confirm: 'external' },
  update: { tier: 'write', confirm: (args) => typeof valuesOf(args).url === 'string' ? 'external' : null },
  delete: { tier: 'destructive', confirm: 'irreversible' },
  test: { tier: 'write', confirm: 'external' },
}

async function webhookPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const op = opOf(args, 'list')
  const id = str(args.id) ?? ''
  const url = str(valuesOf(args).url)
  if (op === 'create' || op === 'update') checkWebhookEvents(ctx, valuesOf(args))
  if (op === 'create') return { effect: ctx.v2.t('integrations.confirm.webhooks_url', { url: hostOf(url) }), version: shortHash({ create: url }) }
  const hook = await webhookRow(ctx, id)
  return {
    effect: ctx.v2.t(op === 'delete' ? 'integrations.confirm.webhooks_delete' : op === 'update' ? 'integrations.confirm.webhooks_url' : 'integrations.confirm.webhooks_test', { url: hostOf(op === 'update' ? url : hook.url) }),
    version: shortHash({ id, url: hook.url, enabled: hook.enabled, events: hook.events }),
  }
}

// ── Mobile gateway (app-global, /api/mobile) ────────────────────────────────

/** `person`: never an agent of the app. `own`: only their own yes, in a dialog of the client: no token stands for it (`V2ActionDef.ownYes`). */
const MOBILE_MUTATING: Record<string, { tier: 'write' | 'destructive'; confirm: 'irreversible' | 'risky' | null; person?: true; own?: true }> = {
  enable: { tier: 'write', confirm: 'risky' },
  disable: { tier: 'write', confirm: null },
  revoke: { tier: 'destructive', confirm: 'irreversible' },
  // A new certificate revokes every paired device (each must pair again).
  rotate: { tier: 'destructive', confirm: 'irreversible' },
  // Which projects a paired device reaches (narrowing or widening it); the phone follows at once.
  scope: { tier: 'write', confirm: 'risky' },
  // Pairing with a short code: show it, then confirm the phone that typed it (it gets this Desktop's missions). Whoever writes to
  // a mission may do it from a phone that is lost: its agent would let in another one, which stays when that one is removed.
  pair: { tier: 'write', confirm: null, person: true },
  pair_approve: { tier: 'write', confirm: 'risky', person: true, own: true },
  pair_cancel: { tier: 'write', confirm: null },
}

/** Which op this is, and whether it may run at all. */
function mobileOp(ctx: V2CallContext, args: Row): string {
  const op = opOf(args, 'status')
  if (op === 'status') return op
  if (!Object.hasOwn(MOBILE_MUTATING, op)) throw new V2ToolError('invalid_input', 'options.op: status, enable, disable, revoke, rotate, scope, pair, pair_approve or pair_cancel.')
  if (MOBILE_MUTATING[op].person && ctx.firstPartyAgent === true) throw new V2ToolError('unauthorized', ctx.v2.t('integrations.error.mobile_person'))
  return op
}

async function mobileFacts(ctx: V2CallContext): Promise<{ status: Row; devices: unknown[]; pairing: Row }> {
  const [status, devices, pairing] = await Promise.all([
    apiCall(ctx, 'GET', '/mobile/status'),
    apiCall(ctx, 'GET', '/mobile/devices').catch(() => ({ devices: [] })),
    apiCall(ctx, 'GET', '/mobile/pair-code').catch(() => ({ status: 'idle' })),
  ])
  // The code on the person's screen is theirs to type: an agent of the app only sees how the pairing stands.
  const shown = ctx.firstPartyAgent === true ? { ...asRecord(pairing), code: null } : asRecord(pairing)
  return { status: asRecord(status), devices: asArray(asRecord(devices).devices ?? devices), pairing: shown }
}

async function mobilePreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const op = mobileOp(ctx, args)
  const { status, devices, pairing } = await mobileFacts(ctx)
  const id = str(args.id) ?? ''
  const device = asRecord(devices.map(asRecord).find((d) => String(d.id) === id))
  if (op === 'pair_approve') {
    const asking = asRecord(pairing.device)
    if (pairing.status !== 'confirm') throw new V2ToolError('conflict', 'No phone is waiting to be confirmed. options.op:pair shows a code for it to type.')
    return {
      effect: ctx.v2.t('integrations.confirm.mobile_pair_approve', { device: quotedName(str(asking.name) ?? '', '?'), check: String(asking.check ?? '') }),
      // Another phone, or another number, is another decision.
      version: shortHash({ pair: asking.name, check: asking.check }),
    }
  }
  return {
    effect: op === 'scope' ? `${neutralize(String(device.name ?? id)).slice(0, 80)}: ${Array.isArray(optionsOf(args).projects) && (optionsOf(args).projects as unknown[]).length ? (optionsOf(args).projects as unknown[]).map(String).join(', ') : 'every project'}.`
      : op === 'revoke' ? ctx.v2.t('integrations.confirm.mobile_revoke', { device: pairedName(ctx, pairedPhone({ ...device, id })) })
      : op === 'rotate' ? ctx.v2.t('integrations.confirm.mobile_rotate', { devices: devices.length })
        : ctx.v2.t('integrations.confirm.mobile_enable'),
    version: shortHash({ enabled: status.enabled === true, devices: devices.map((d) => asRecord(d).id) }),
  }
}

// ── The tool ────────────────────────────────────────────────────────────────


/**
 * While it builds its own Spec a mission agent already has write and execution
 * in that checkout: running the app's own tests there is always allowed,
 * like its dev servers (the background tool's own rule).
 * Never from arguments: the conversation comes from the capability.
 */
function buildsOwnSpec(ctx: V2CallContext, args: Row): boolean {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) return false
  try { return flowBackgroundException(ctx, { action: 'mobile_tests', projectId: projectBase(ctx, args).row.id }) } catch { return false }
}

export const integrationsTool = defineTool({
  name: 'specrails_integrations',
  title: 'Integrations',
  description: 'jira_* sync, plugins_* (incl. Headroom), code_* exploration, git_* (info, status, switch branch: git_checkout, initial commit), webhooks, the app\'s own tests (mobile_tests), the phone gateway (mobile).',
  owner: 'WP10',
  fields: {
    ...WRITE_FIELDS,
    repository: z.string().describe('Repository name or id (multi-repo projects)'),
    query: z.string(),
    path: z.string(),
    id: z.string().describe('Plugin, webhook, device or Jira outbox id'),
    values: F.object(),
  },
  actions: {
    // ── Jira (per project) ──
    jira_connection: {
      tier: 'read',
      doc: 'The project\'s Jira connection (token never returned), sync state and outbox counts. view:detail adds the connected project\'s statuses.',
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const state = await jiraState(ctx, base)
        const data = jiraConnectionView(state)
        if (state.connected && ctx.v2.view === 'detail') data.statuses = asRecord(await apiCall(ctx, 'GET', `${base}/jira/statuses`).catch(() => ({}))).statuses ?? null
        const mode = state.connection.enabled === false ? ctx.v2.t('integrations.word.paused') : ctx.v2.t('integrations.word.enabled')
        return result(data, {
          summary: state.connected
            ? ctx.v2.t('integrations.summary.jira_connected', { project: row.name, key: String(state.connection.jiraProjectKey), host: hostOf(state.connection.baseUrl), mode })
            : ctx.v2.t('integrations.summary.jira_disconnected', { project: row.name }),
          refs: { project: formatRef('project', row.slug) },
        })
      },
    },
    jira_test: {
      tier: 'read', required: ['values'],
      doc: 'Checks credentials without saving. values: baseUrl, accountEmail (Cloud), token (secret; never returned).',
      handler: async (ctx, args) => {
        const { base } = projectBase(ctx, args)
        const values = valuesOf(args)
        const host = hostOf(values.baseUrl)
        try {
          const out = asRecord(await apiCall(ctx, 'POST', `${base}/jira/test`, pick(values, JIRA_CREDENTIALS)))
          return result({ ok: true, ...pick(out, ['deployment', 'apiVersion', 'authScheme', 'user', 'displayName', 'serverTitle']) }, { summary: ctx.v2.t('integrations.summary.jira_test_ok', { host }) })
        } catch (err) {
          if (err instanceof McpApiError && (err.status === 400 || err.status === 401)) {
            const reason = String(asRecord(err.data).error ?? err.status)
            return result({ ok: false, status: err.status, reason }, { summary: ctx.v2.t('integrations.summary.jira_test_failed', { host, reason }) })
          }
          throw err
        }
      },
    },
    jira_discover: {
      tier: 'read',
      doc: 'options.kind: projects (default; values: credentials, query) or statuses (values: credentials + projectKey; without values, the connected project\'s statuses).',
      handler: async (ctx, args) => {
        const { base } = projectBase(ctx, args)
        const values = valuesOf(args)
        const kind = str(optionsOf(args).kind) === 'statuses' ? 'statuses' : 'projects'
        const out = asRecord(kind === 'statuses' && !values.token
          ? await apiCall(ctx, 'GET', `${base}/jira/statuses`)
          : await apiCall(ctx, 'POST', `${base}/jira/${kind === 'statuses' ? 'discover-statuses' : 'discover-projects'}`, {
            ...pick(values, JIRA_CREDENTIALS),
            ...(kind === 'projects' ? { query: str(args.query) ?? values.query } : { projectKey: values.projectKey }),
          }))
        const items = asArray(out[kind] ?? out.items ?? out.results)
        const page = pageOf(items, { cursor: args.cursor, limit: args.limit, key: `jira:${kind}`, defaultLimit: 50 })
        return result({ kind, items: page.items }, { summary: ctx.v2.t('integrations.summary.jira_discover', { count: items.length, kind }), page: page.page, untrusted: untrusted('/data/items/*/name', '/data/items/*/description') })
      },
    },
    jira_connect: {
      tier: 'write', confirm: 'external', required: ['values'],
      doc: 'With values.token: connect (baseUrl, accountEmail, token, jiraProjectKey, statusMap?, discardStatus?) and start the first sync. Without a token: update the saved connection (enabled, statusMap, discardStatus; enabled:false hands the backlog back to Specrails).',
      preview: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const state = await jiraState(ctx, base)
        const values = valuesOf(args)
        const effect = values.token
          ? ctx.v2.t('integrations.confirm.jira_connect', { project: row.name, key: String(values.jiraProjectKey ?? '?'), host: hostOf(values.baseUrl) })
          : ctx.v2.t('integrations.confirm.jira_update', { project: row.name, changes: Object.keys(pick(values, JIRA_UPDATE)).join(', ') || '—' })
        return { effect, version: jiraVersion(state) }
      },
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const values = valuesOf(args)
        if (values.token) {
          const out = await apiCall(ctx, 'POST', `${base}/jira/connect`, pick(values, JIRA_CONNECT))
          return result(redacted(asRecord(out)), writeMeta(ctx.v2.t('integrations.summary.jira_connect', { project: row.name })))
        }
        const state = await jiraState(ctx, base)
        if (!state.connected) throw new V2ToolError('invalid_input', ctx.v2.t('integrations.error.not_connected', { project: row.name }))
        const out = await apiCall(ctx, 'PATCH', `${base}/jira/connection`, pick(values, JIRA_UPDATE))
        return result(out, writeMeta(ctx.v2.t('integrations.summary.jira_update', { project: row.name })))
      },
    },
    jira_disconnect: {
      tier: 'destructive', confirm: 'irreversible',
      doc: 'Removes the connection and its token; the local backlog becomes writable again.',
      preview: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const state = await jiraState(ctx, base)
        if (!state.connected) throw new V2ToolError('invalid_input', ctx.v2.t('integrations.error.not_connected', { project: row.name }))
        return { effect: ctx.v2.t('integrations.confirm.jira_disconnect', { project: row.name, key: String(state.connection.jiraProjectKey) }), version: jiraVersion(state) }
      },
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const out = await apiCall(ctx, 'DELETE', `${base}/jira/connection`)
        return result(out, writeMeta(ctx.v2.t('integrations.summary.jira_disconnect_done', { project: row.name })))
      },
    },
    jira_sync: {
      tier: 'write',
      doc: 'Full re-fetch of the board (imports every issue as a spec). options.resume:true instead drains the outbox parked after a 401 (after jira_connect with a fresh token).',
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const resume = optionsOf(args).resume === true
        const out = await apiCall(ctx, 'POST', `${base}/jira/${resume ? 'resume' : 'sync'}`)
        return result(out ?? { ok: true }, writeMeta(ctx.v2.t(resume ? 'integrations.summary.jira_resume' : 'integrations.summary.jira_sync', { project: row.name })))
      },
    },
    jira_outbox: {
      tier: 'read',
      doc: 'Write-back operations to Jira. options.state: pending|inflight|done|dead (default all).',
      handler: async (ctx, args) => {
        const { base } = projectBase(ctx, args)
        const state = str(optionsOf(args).state)
        const out = asRecord(await apiCall(ctx, 'GET', `${base}/jira/outbox${qs({ state })}`))
        const ops = asArray(out.ops).map(asRecord).map((op) => ({ id: op.id, kind: op.opType, state: op.state, attempts: op.attempts ?? null, lastError: op.lastError ?? null, updatedAt: op.updatedAt ?? null }))
        const page = pageOf(ops, { cursor: args.cursor, limit: args.limit, key: `jira:outbox:${state ?? ''}` })
        const counts = asRecord(out.counts)
        return result({ items: page.items, counts }, {
          summary: ctx.v2.t('integrations.summary.jira_outbox', { count: ops.length, dead: Number(counts.dead ?? 0) }), page: page.page, untrusted: untrusted('/data/items/*/lastError'),
        })
      },
    },
    jira_retry: {
      tier: 'write', confirm: 'external', required: ['id'],
      doc: 'Re-queues a failed (dead) outbox operation by its id from jira_outbox.',
      preview: async (ctx, args) => {
        const { base } = projectBase(ctx, args)
        const ops = asArray(asRecord(await apiCall(ctx, 'GET', `${base}/jira/outbox`)).ops).map(asRecord)
        const op = ops.find((row) => String(row.id) === String(args.id))
        if (!op) throw new V2ToolError('not_found', `No outbox operation ${String(args.id)}.`)
        return { effect: ctx.v2.t('integrations.confirm.jira_retry', { id: String(op.id), kind: String(op.opType) }), version: shortHash({ id: op.id, state: op.state, attempts: op.attempts }) }
      },
      handler: async (ctx, args) => {
        const { base } = projectBase(ctx, args)
        const out = await apiCall(ctx, 'POST', `${base}/jira/outbox/${enc(String(args.id))}/retry`)
        return result(out, writeMeta(ctx.v2.t('integrations.summary.jira_retry', { id: String(args.id) })))
      },
    },
    jira_create_spec: {
      tier: 'write', confirm: 'external', required: ['values'],
      doc: 'Creates a real Jira issue and its local spec. values: title, description, labels, priority, issueType (default Task).',
      preview: async (ctx, args) => {
        if (!str(valuesOf(args).title)) throw new V2ToolError('invalid_input', 'jira_create_spec needs values.title.')
        const { row, base } = projectBase(ctx, args)
        const state = await jiraState(ctx, base)
        if (!state.connected) throw new V2ToolError('invalid_input', ctx.v2.t('integrations.error.not_connected', { project: row.name }))
        return { effect: ctx.v2.t('integrations.confirm.jira_create_spec', { title: neutralize(String(valuesOf(args).title)), key: String(state.connection.jiraProjectKey) }), version: jiraVersion(state) }
      },
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        if (!str(valuesOf(args).title)) throw new V2ToolError('invalid_input', 'jira_create_spec needs values.title.')
        const out = asRecord(await apiCall(ctx, 'POST', `${base}/jira/specs`, pick(valuesOf(args), ['title', 'description', 'labels', 'priority', 'issueType'])))
        const ref = formatRef('spec', Number(out.localId), row.slug)
        return result({ ref, jiraKey: out.jiraKey }, writeMeta(ctx.v2.t('integrations.summary.jira_create_spec', { key: String(out.jiraKey), ref }), { refs: { spec: ref } }))
      },
    },
    jira_transition: {
      tier: 'write', confirm: 'external',
      doc: 'Moves a Jira-backed spec\'s issue: options.status (a raw Jira status name), or options.discard:true (the configured discard status; options.comment adds a reason).',
      preview: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const id = specIdOf(args)
        const state = await jiraState(ctx, base)
        const status = optionsOf(args).discard === true ? String(state.connection.discardStatus ?? 'discard') : String(optionsOf(args).status ?? '?')
        return { effect: ctx.v2.t('integrations.confirm.jira_transition', { ref: formatRef('spec', id, row.slug), status }), refs: [formatRef('spec', id, row.slug)], version: jiraVersion(state) }
      },
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        const id = specIdOf(args)
        const options = optionsOf(args)
        const out = options.discard === true
          ? await apiCall(ctx, 'POST', `${base}/jira/specs/${id}/discard`, { comment: str(options.comment) })
          : await (async () => {
            const status = str(options.status)
            if (!status) throw new V2ToolError('invalid_input', 'Pass options.status (a Jira status name) or options.discard:true.')
            return apiCall(ctx, 'POST', `${base}/jira/specs/${id}/move-to-status`, { status })
          })()
        const ref = formatRef('spec', id, row.slug)
        return result(out ?? { ok: true }, writeMeta(ctx.v2.t('integrations.summary.jira_transition', { ref }), { refs: { spec: ref } }))
      },
    },
    jira_links: {
      tier: 'read',
      doc: 'The spec↔issue map. With ref/id (a spec): that issue\'s Jira fields and development panel.',
      handler: async (ctx, args) => {
        const { row, base } = projectBase(ctx, args)
        if (args.ref !== undefined || args.id !== undefined) {
          const id = specIdOf(args)
          const ref = formatRef('spec', id, row.slug)
          const details = asRecord(await apiCall(ctx, 'GET', `${base}/jira/specs/${id}/details`))
          return result({ ref, ...details }, {
            summary: ctx.v2.t('integrations.summary.jira_details', { ref, key: String(details.key ?? details.jiraKey ?? '?') }), refs: { spec: ref },
            untrusted: untrusted('/data/summary', '/data/description', '/data/comments', '/data/fields', '/data/development'),
          })
        }
        const links = asArray(asRecord(await apiCall(ctx, 'GET', `${base}/jira/links`)).links).map(asRecord)
          .map((link) => ({ spec: formatRef('spec', Number(link.localId), row.slug), jiraKey: link.jiraKey, state: link.state, status: link.statusName ?? link.status ?? null, tombstoned: link.tombstoned === true }))
        const page = pageOf(links, { cursor: args.cursor, limit: args.limit, key: 'jira:links' })
        return result({ items: page.items }, { summary: ctx.v2.t('integrations.summary.jira_links', { count: links.length }), page: page.page })
      },
    },
    // ── Plugins (per project) + Headroom (app-global, id "headroom") ──
    plugins_list: {
      tier: 'read',
      doc: 'Project plugins (status, version, drift) plus the app-global Headroom proxy. options.provider picks the AI provider registry.',
      handler: async (ctx, args) => {
        const global = asArray(asRecord(await apiCall(ctx, 'GET', '/global-plugins').catch(() => ({}))).plugins).map(pluginItem)
        let project: Row[] = []
        try {
          const { base } = projectBase(ctx, args)
          project = asArray(asRecord(await apiCall(ctx, 'GET', `${base}/plugins${providerQuery(args).query}`)).plugins).map(pluginItem)
        } catch (err) {
          if (!(err instanceof V2ToolError && err.code === 'ambiguous') || args.project !== undefined) throw err
        }
        const items: Row[] = [...global.map((item) => ({ ...item, scope: 'app' })), ...project.map((item) => ({ ...item, scope: 'project' }))]
        const installed = items.filter((item) => !['available', 'not_installed', 'uninstalled'].includes(String(item.status))).length
        const page = pageOf(items, { cursor: args.cursor, limit: args.limit, key: 'plugins' })
        return result({ items: page.items }, { summary: ctx.v2.t('integrations.summary.plugins_list', { installed, count: items.length }), page: page.page })
      },
    },
    plugins_preview: {
      tier: 'read', required: ['id'],
      doc: 'Dry-run install: the config diff and requirements (Headroom: its status).',
      handler: async (ctx, args) => {
        const id = pluginName(args)
        const out = isHeadroom(id) ? await apiCall(ctx, 'GET', '/global-plugins/headroom')
          : isTapflow(id) ? await apiCall(ctx, 'GET', '/global-plugins/tapflow')
          : await apiCall(ctx, 'GET', `${projectBase(ctx, args).base}/plugins/${enc(id)}/preview-install${providerQuery(args).query}`)
        return result(out, { summary: ctx.v2.t('integrations.summary.plugins_preview', { id }), refs: { plugin: formatRef('plugin', id) } })
      },
    },
    plugins_install: { tier: 'write', doc: 'Runs the installer + verify (long; plugin.install_progress events); options.prerequisite (e.g. uv) installs a prerequisite a plugin\'s verify reported missing instead. Headroom downloads the proxy. Tapflow opens its interactive setup in a Specrails terminal (the person answers it there; macOS on Apple Silicon only).', handler: (ctx, args) => pluginOp(ctx, args, 'install') },
    plugins_uninstall: {
      tier: 'destructive', confirm: 'irreversible', required: ['id'],
      doc: 'Reverts contributors and removes owned MCP servers, installed files and state.',
      preview: async (ctx, args) => {
        const plugin = await pluginRow(ctx, args)
        return { effect: ctx.v2.t('integrations.confirm.plugins_uninstall', { id: pluginName(args) }), refs: [formatRef('plugin', pluginName(args))], version: shortHash({ s: plugin.status ?? plugin.installed, v: plugin.version ?? plugin.installedVersion }) }
      },
      handler: (ctx, args) => pluginOp(ctx, args, 'uninstall'),
    },
    plugins_activate: { tier: 'write', required: ['id'], doc: 'Turns an installed plugin back on (Headroom: options.provider claude|codex; Tapflow starts its device service, then mission agents get its MCP).', handler: (ctx, args) => pluginOp(ctx, args, 'activate') },
    mobile_tests: {
      tier: 'write',
      tierException: (ctx, args) => buildsOwnSpec(ctx, args),
      doc: 'Runs the app\'s own tests and linters: XCTest on an iOS simulator, Gradle unit and instrumented (emulator) tests, flutter test, Jest. A mission agent runs them in the checkout of the Spec it builds, anyone else in the project. options.platforms ["ios"] | ["android"] | both (default: the app\'s), options.scope unit | lint | device (default: all; unit needs no device). Returns runId: read it with mobile_tests_status.',
      handler: async (ctx, args) => {
        const { row } = projectBase(ctx, args)
        const options = optionsOf(args)
        const platforms = asArray(options.platforms).filter((platform): platform is 'ios' | 'android' => platform === 'ios' || platform === 'android')
        const scope = options.scope === 'unit' || options.scope === 'lint' || options.scope === 'device' ? options.scope : null
        const out = asRecord(await backgroundTool().handler(ctx, { action: 'mobile_tests', projectId: row.id, ...(platforms.length ? { platforms } : {}), ...(scope ? { filter: { scope } } : {}) }))
        return result({ runId: out.runId, project: row.slug }, writeMeta(ctx.v2.t('integrations.summary.mobile_tests_started'), {}))
      },
    },
    mobile_tests_status: {
      tier: 'read',
      doc: 'A run of the app\'s tests (options.runId from mobile_tests): state running | passed | failed | error, and per suite its counts, duration and failures (test, message, file:line).',
      handler: async (ctx, args) => {
        const { row } = projectBase(ctx, args)
        const runId = str(optionsOf(args).runId)
        if (!runId) throw new V2ToolError('invalid_input', 'options.runId is required (from mobile_tests).')
        const { hint: _hint, ...out } = asRecord(await backgroundTool().handler(ctx, { action: 'mobile_status', projectId: row.id, runId }))
        const suites = asArray(out.suites).map(asRecord)
        const failed = suites.reduce((sum, suite) => sum + Number(suite.failed ?? 0), 0)
        const total = suites.reduce((sum, suite) => sum + Number(suite.total ?? 0), 0)
        return result(out, { summary: ctx.v2.t('integrations.summary.mobile_tests_status', { state: String(out.state), failed, total }), untrusted: untrusted('/data/suites', '/data/summary', '/data/detail') })
      },
    },
    plugins_deactivate: { tier: 'write', required: ['id'], doc: 'Turns a plugin off without uninstalling (Headroom: options.provider).', handler: (ctx, args) => pluginOp(ctx, args, 'deactivate') },
    plugins_update: { tier: 'write', required: ['id'], doc: 'Applies manifest drift (Headroom: options.port changes the relay port).', handler: (ctx, args) => pluginOp(ctx, args, 'update') },
    plugins_health: {
      tier: 'read',
      doc: 'On-demand verify of one installed plugin (id), or Headroom diagnostics (id: headroom).',
      handler: async (ctx, args) => {
        const id = pluginName(args) || HEADROOM
        const out = asRecord(isHeadroom(id) ? await apiCall(ctx, 'GET', '/global-plugins/headroom/diagnostics')
          : isTapflow(id) ? asRecord(await apiCall(ctx, 'GET', '/global-plugins/tapflow')).status
          : await apiCall(ctx, 'GET', `${projectBase(ctx, args).base}/plugins/${enc(id)}/health${providerQuery(args).query}`))
        const status = String(out.status ?? out.health ?? (out.ok === false ? 'failing' : 'ok'))
        return result(out, { summary: ctx.v2.t('integrations.summary.plugins_health', { id, status }), refs: { plugin: formatRef('plugin', id) }, untrusted: untrusted('/data/stderr', '/data/stdout', '/data/log') })
      },
    },
    // ── Code Explorer (read; summary regeneration is costly) ──
    code_tree: {
      tier: 'read',
      doc: 'The file tree, every file by default. path: one folder\'s own children, folders first ("." the root). options: filter (all|touched-by-ai: files earlier AI runs touched, history), at "build" (what a build starts from, which the folder may be behind), withProvenance, ticketId, jobId. Pages with cursor.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        const options = optionsOf(args)
        const dir = typeof options.dir === 'string' ? options.dir || '.' : str(args.path)
        const out = asRecord(await apiCall(ctx, 'GET', `${scope.base}/code/tree${qs({
          filter: dir !== undefined ? 'all' : str(options.filter), dir, at: lookedAt(args), withProvenance: options.withProvenance === true ? '1' : undefined, cursor: str(args.cursor),
          limit: typeof args.limit === 'number' ? args.limit : 100, ticketId: num(options.ticketId), jobId: str(options.jobId),
        })}`))
        const entries = asArray(out.entries).map((entry) => ofScope(asRecord(entry), scope)).map((entry) => options.withProvenance === true ? entry : { path: entry.path, kind: entry.kind, ...(entry.repositoryId ? { repositoryId: entry.repositoryId } : {}) })
        const cursor = str(out.nextCursor) ?? null
        return result({ items: entries, ...pick(out, ['at']), ...(typeof out.dir === 'string' ? { dir: out.dir, total: out.total } : {}) }, {
          summary: ctx.v2.t('integrations.summary.code_tree', { count: entries.length, more: cursor ? '+' : '' }),
          page: { cursor, truncated: Boolean(cursor) },
        })
      },
    },
    code_find: {
      tier: 'read', required: ['query'],
      doc: 'Locates files by name, path suffix or fragment (ranked project-relative paths). Searches every repository when repository is omitted. options.at "build": in what a build starts from, which the folder may be behind.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        const query = String(args.query).trim()
        const limit = Math.min(typeof args.limit === 'number' ? args.limit : 20, 50)
        const out = asRecord(scope.multi && !scope.repositoryId
          ? await apiCall(ctx, 'GET', `${scope.base}/code/discover${qs({ kind: 'find', q: query, limit, at: lookedAt(args) })}`)
          : await apiCall(ctx, 'GET', `${scope.base}/code/find${qs({ q: query, limit, at: lookedAt(args) })}`))
        const items = asArray(out.matches ?? out.items ?? out.results).map((item) => ofScope(asRecord(item), scope))
        return result({ items, truncated: out.truncated === true, ...pick(out, ['at']) }, { summary: ctx.v2.t('integrations.summary.code_find', { count: items.length, query: neutralize(query) }) })
      },
    },
    code_search: {
      tier: 'read', required: ['query'],
      doc: 'Source search, of a text as it is written (`a|b` finds lines with either) or, with options.regex: true, of a regular expression, over every file Git does not ignore, except names that begin with a dot, lock files and build folders. path narrows to a folder or a file; options.caseSensitive. options.at "build": in what a build starts from, which the folder may be behind. Searches every repository when repository is omitted. The summary says when it was cut, and why.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        const query = String(args.query), regex = optionsOf(args).regex === true
        const limit = Math.min(typeof args.limit === 'number' ? args.limit : 30, 100)
        const params = { q: query, limit, path: str(args.path), regex: regex ? 'true' : undefined, caseSensitive: optionsOf(args).caseSensitive === true ? 'true' : undefined, at: lookedAt(args) }
        const out = asRecord(scope.multi && !scope.repositoryId
          ? await apiCall(ctx, 'GET', `${scope.base}/code/discover${qs({ kind: 'search', ...params })}`)
          : await apiCall(ctx, 'GET', `${scope.base}/code/search${qs(params)}`))
        const found = asArray(out.matches ?? out.results ?? out.items).map((line) => ofScope(asRecord(line), scope))
        const items = ctx.v2.view === 'detail' ? found : found.map((line) => pick(line, [...scope.whose, 'path', 'lineNumber', 'snippet']))
        return result({ items, truncated: out.truncated === true, ...pick(out, ['at', 'total', 'files', 'anyOf']), ...(out.truncated === true ? pick(out, ['truncationReasons', 'repositories']) : {}) }, {
          summary: searchSummary(ctx, query, regex, out, items.length),
          untrusted: untrusted('/data/items/*/snippet'),
        })
      },
    },
    code_read: {
      tier: 'read', required: ['path'], maxTokens: 4000,
      doc: 'A bounded page of a file with its content hash. options: startLine (default 1), endLine (default start+199, ≤ 500 lines), startColumn (resume a split line), expectedHash (refuse a changed file), at "build" (as a build will have it: what it starts from, which the folder may be behind). Next page: nextLine.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const path = String(args.path)
        const options = optionsOf(args), at = lookedAt(args)
        const start = num(options.startLine) ?? 1
        const end = num(options.endLine) ?? start + 199
        if (end < start) throw new V2ToolError('invalid_input', 'options.endLine must be ≥ startLine.')
        const out = asRecord(await withFindHint(path, () => apiCall(ctx, 'GET', `${scope.base}/code/file${qs({ path, startLine: start, endLine: end, startColumn: num(options.startColumn), expectedHash: str(options.expectedHash), at })}`), at))
        const total = out.totalLines ?? out.lineCount ?? '?'
        // fileHash: what options.expectedHash takes back; startColumn: where a page that resumes a split line starts.
        const data = ofScope(pick(out, ['path', 'at', 'content', 'startLine', 'startColumn', 'endLine', 'totalLines', 'nextLine', 'nextColumn', 'fileHash', 'truncated', 'language', 'repositoryId']), scope)
        if (ctx.v2.view === 'detail') Object.assign(data, pick(out, ['summary', 'provenance']))
        return result(data, {
          summary: ctx.v2.t('integrations.summary.code_read', { path, start: Number(out.startLine ?? start), end: Number(out.endLine ?? end), total: String(total) }),
          untrusted: untrusted('/data/content', '/data/summary'),
        })
      },
    },
    code_summary: {
      tier: (args) => optionsOf(args).regenerate === true ? 'ai-spawn' : 'read',
      confirm: (args) => optionsOf(args).regenerate === true ? 'costly' : null,
      required: ['path'],
      doc: 'The stored plain-language summary of a file. options.regenerate:true asks the AI for a new one (async; within the monthly summaries limit; options.overrideBudget goes past it).',
      preview: (ctx, args) => ({ effect: ctx.v2.t('integrations.confirm.code_summary', { path: String(args.path) }), version: shortHash({ path: args.path }), cost: { forecastUsd: null, runs: 1 } }),
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const path = String(args.path)
        if (optionsOf(args).regenerate === true) {
          const out = await apiCall(ctx, 'POST', `${scope.base}/code/file/regenerate-summary${qs({ path })}`, { overrideBudget: optionsOf(args).overrideBudget === true })
          return result(out, writeMeta(ctx.v2.t('integrations.summary.code_summary_queued', { path })))
        }
        const out = await withFindHint(path, () => apiCall(ctx, 'GET', `${scope.base}/code/summary${qs({ path })}`))
        return result(out, { summary: ctx.v2.t('integrations.summary.code_summary', { path }), untrusted: untrusted('/data/summary', '/data/text') })
      },
    },
    code_story: {
      tier: 'read', required: ['path'],
      doc: 'The construction story of a file: the specs and runs that built it, oldest first.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const path = String(args.path)
        const out = asRecord(await withFindHint(path, () => apiCall(ctx, 'GET', `${scope.base}/code/file/story${qs({ path })}`)))
        const items = asArray(out.interventions ?? out.items ?? out.story)
        const page = pageOf(items, { cursor: args.cursor, limit: args.limit, key: `story:${path}` })
        return result({ path, items: page.items }, { summary: ctx.v2.t('integrations.summary.code_story', { count: items.length, path }), page: page.page, untrusted: untrusted('/data/items/*/contribution', '/data/items/*/title', '/data/items/*/summary') })
      },
    },
    code_activity: {
      tier: 'read',
      doc: 'Recent code changes made by runs in the project.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        const out = asRecord(await apiCall(ctx, 'GET', `${scope.base}/code/activity${qs({ limit: typeof args.limit === 'number' ? args.limit : 25 })}`))
        const items = asArray(out.activity ?? out.items ?? out.entries)
        return result({ items }, { summary: ctx.v2.t('integrations.summary.code_activity', { count: items.length }), untrusted: untrusted('/data/items/*/title') })
      },
    },
    code_provenance: {
      tier: 'read', required: ['path'],
      doc: 'Which specs and runs touched a file (options.ticketId / options.jobId narrow).',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const options = optionsOf(args)
        const out = asRecord(await apiCall(ctx, 'GET', `${scope.base}/code/provenance${qs({ path: String(args.path), ticketId: num(options.ticketId), jobId: str(options.jobId) })}`))
        const items = asArray(out.rows ?? out.provenance ?? out.items)
        const page = pageOf(items, { cursor: args.cursor, limit: args.limit, key: `prov:${String(args.path)}` })
        return result({ items: page.items }, { summary: ctx.v2.t('integrations.summary.code_provenance', { count: items.length }), page: page.page })
      },
    },
    code_diff: {
      tier: 'read', required: ['path'], maxTokens: 4000,
      doc: 'The stored unified diff a run (options.jobId) applied to path.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const path = String(args.path)
        const jobId = str(optionsOf(args).jobId)
        if (!jobId) throw new V2ToolError('invalid_input', 'code_diff needs options.jobId (the run that changed the file).')
        const out = await apiCall(ctx, 'GET', `${scope.base}/code/diff${qs({ jobId: jobId, path })}`)
        return result(out, { summary: ctx.v2.t('integrations.summary.code_diff', { path }), untrusted: untrusted('/data/diff', '/data/patch') })
      },
    },
    // ── Git and GitHub (read-only, fixed commands) ──
    git_info: {
      tier: 'read',
      doc: 'Branch, commit and local branches. options.op: remote | branch runs that fixed git command instead.',
      handler: async (ctx, args) => {
        const op = str(optionsOf(args).op)
        if (op) return gitCommand(ctx, args, op)
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const out = asRecord(await apiCall(ctx, 'GET', `${scope.base}/git`))
        return result(out, { summary: ctx.v2.t('integrations.summary.git_info', { project: scope.row.name, branch: String(out.branch ?? out.currentBranch ?? '?') }) })
      },
    },
    git_status: { tier: 'read', doc: 'git status --short --branch.', handler: (ctx, args) => gitCommand(ctx, args, 'status') },
    git_log: { tier: 'read', doc: 'The last 20 commits.', handler: (ctx, args) => gitCommand(ctx, args, 'log') },
    git_diff: { tier: 'read', doc: 'Uncommitted change summary (diffstat).', handler: (ctx, args) => gitCommand(ctx, args, 'diff') },
    git_pr: {
      tier: 'read',
      doc: 'options.number: that PR\'s verified URL. Without it: gh pr view of the current branch (state, checks, review).',
      handler: async (ctx, args) => {
        const number = num(optionsOf(args).number) ?? (Number.isSafeInteger(Number(args.id)) && Number(args.id) > 0 ? Number(args.id) : undefined)
        if (number === undefined) return gitCommand(ctx, args, 'gh_pr_view')
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const out = asRecord(await apiCall(ctx, 'GET', `${scope.base}/git/pull-requests/${number}`))
        return result(out, { summary: ctx.v2.t('integrations.summary.git_pr', { number, state: String(out.url ?? '?') }) })
      },
    },
    git_gh: {
      tier: 'read',
      doc: 'GitHub connectivity: the linked repository and gh sign-in. options.op: gh_repo | gh_auth | gh_pr_list runs just that.',
      handler: async (ctx, args) => {
        const op = str(optionsOf(args).op)
        if (op) return gitCommand(ctx, args, op)
        const [repo, auth] = await Promise.all([gitDiagnostic(ctx, args, 'gh_repo'), gitDiagnostic(ctx, args, 'gh_auth')])
        const repoView = commandView(repo)
        const authView = commandView(auth)
        const repoName = repoView.ok ? (String(repoView.stdout ?? '').match(/^name:\s*(\S+)/m)?.[1] ?? 'linked') : ctx.v2.t('integrations.word.no_repo')
        return result({ connected: repoView.ok && authView.ok, repo: repoView, auth: authView }, {
          summary: ctx.v2.t('integrations.summary.git_gh', { repo: repoName, auth: authView.ok ? ctx.v2.t('integrations.word.authenticated') : ctx.v2.t('integrations.word.not_authenticated') }),
          untrusted: untrusted('/data/repo/stdout', '/data/repo/stderr', '/data/auth/stdout', '/data/auth/stderr'),
        })
      },
    },
    // ── Git writes the window offers (branch picker, "Create initial commit") ──
    git_checkout: {
      tier: 'write', required: ['options.branch'],
      doc: 'Switches the checkout to a local branch (options.branch), as the branch picker does; refused when uncommitted changes block it. repository for one repository of a multi-repository project.',
      handler: async (ctx, args) => {
        const scope = codeScope(ctx, args)
        requireRepository(ctx, scope)
        const branch = str(optionsOf(args).branch)
        if (!branch) throw new V2ToolError('invalid_input', 'git_checkout needs options.branch.')
        const out = asRecord(await apiCall(ctx, 'POST', `${scope.base}/git/checkout`, { branch }))
        return result(out, { summary: ctx.v2.t('integrations.summary.git_checkout', { project: scope.row.name, branch: String(out.branch ?? out.currentBranch ?? branch) }) })
      },
    },
    git_initial_commit: {
      tier: 'write',
      doc: 'Creates an empty first commit in the primary repository, or in repository, when it has none (repository_has_no_commits; noCommits in the state of a Spec), so a build can branch from it. The files in the folder stay out of it, and of what is built until somebody commits them.',
      handler: async (ctx, args) => {
        const { row, base } = codeScope(ctx, args)
        const out = asRecord(await apiCall(ctx, 'POST', `${base}/git/initial-commit`, {}))
        return result(out, { summary: ctx.v2.t('integrations.summary.git_initial_commit', { project: row.name, sha: String(out.sha ?? '').slice(0, 8) }) })
      },
    },
    // ── Webhooks (app-global) ──
    webhooks: {
      tier: (args) => WEBHOOK_MUTATING[opOf(args, 'list')]?.tier ?? 'read',
      confirm: (args) => { const c = WEBHOOK_MUTATING[opOf(args, 'list')]?.confirm ?? null; return typeof c === 'function' ? c(args) : c },
      doc: `Outgoing webhooks that tell a Spec's moves. options.op: list (default; with the events offered) | create (values: url https, events, secret?, projectId?) | update (id, values: url, events, secret, enabled) | delete (id) | test (id; sends a ping). events: some of ${WEBHOOK_EVENTS.join(', ')}.`,
      preview: webhookPreview,
      handler: async (ctx, args) => {
        const op = opOf(args, 'list')
        const id = str(args.id)
        if (op === 'list') {
          const hooks = asArray(asRecord(await apiCall(ctx, 'GET', '/webhooks')).webhooks)
          const page = pageOf(hooks, { cursor: args.cursor, limit: args.limit, key: 'webhooks' })
          return result({ items: page.items, events: WEBHOOK_EVENTS }, { summary: ctx.v2.t('integrations.summary.webhooks_list', { count: hooks.length }), page: page.page })
        }
        if (!WEBHOOK_MUTATING[op]) throw new V2ToolError('invalid_input', 'options.op: list, create, update, delete or test.')
        if (op !== 'create' && !id) throw new V2ToolError('invalid_input', `options.op:${op} needs id.`)
        if (op === 'create' || op === 'update') checkWebhookEvents(ctx, valuesOf(args))
        const body = pick(valuesOf(args), WEBHOOK_FIELDS)
        const out = op === 'create' ? await apiCall(ctx, 'POST', '/webhooks', body)
          : op === 'update' ? await apiCall(ctx, 'PATCH', `/webhooks/${enc(id!)}`, body)
            : op === 'delete' ? await apiCall(ctx, 'DELETE', `/webhooks/${enc(id!)}`)
              : await apiCall(ctx, 'POST', `/webhooks/${enc(id!)}/test`)
        return result(out, writeMeta(op === 'test' ? ctx.v2.t('integrations.summary.webhooks_test', { id: id! }) : ctx.v2.t('integrations.summary.webhooks_done', { op })))
      },
    },
    // ── Phone gateway (canonical; specrails_settings(mobile) delegates here) ──
    mobile: {
      tier: (args) => MOBILE_MUTATING[opOf(args, 'status')]?.tier ?? 'read',
      confirm: (args) => MOBILE_MUTATING[opOf(args, 'status')]?.confirm ?? null,
      doc: 'Mobile gateway status and paired devices (each with allowedProjects: null = every project). options.op: status (default) | enable (opens a LAN listener; confirmed) | disable | revoke (id = device; it must pair again; one that is also in the cloud account is removed there apart, specrails_projects profiles op remove_computer) | rotate (new certificate; every device must pair again) | scope (id = device, options.projects: project refs, or null/[] for every project; missions and decisions from the phone need every project). Pairing: pair shows a short code (data.pairing.code) the person types in Companion; pairing.status "confirm" then names the phone and a 4-digit check its screen shows too: pair_approve asks the person in a dialog of the client (without one they do it in Settings > Mobile); pair_cancel declines. A mission agent cannot pair.',
      ownYes: (ctx, args) => MOBILE_MUTATING[opOf(args, 'status')]?.own ? ctx.v2.t('integrations.where.mobile') : null,
      preview: mobilePreview,
      handler: async (ctx, args) => {
        const op = mobileOp(ctx, args)
        if (op !== 'status') {
          const id = str(args.id)
          if ((op === 'revoke' || op === 'scope') && !id) throw new V2ToolError('invalid_input', `options.op:${op} needs id (the device).`)
          if (op === 'scope') {
            const raw = optionsOf(args).projects
            const projects = Array.isArray(raw) && raw.length ? raw.map((p) => ctx.v2.project({ project: p }).id) : null
            await apiCall(ctx, 'PATCH', `/mobile/devices/${enc(id!)}`, { allowedProjects: projects })
          } else if (op === 'pair') await apiCall(ctx, 'POST', '/mobile/pair-code/start')
          else if (op === 'pair_approve') await apiCall(ctx, 'POST', '/mobile/pair-code/approve')
          else if (op === 'pair_cancel') await apiCall(ctx, 'POST', '/mobile/pair-code/cancel')
          else if (op === 'revoke') await apiCall(ctx, 'DELETE', `/mobile/devices/${enc(id!)}`)
          else if (op === 'rotate') await apiCall(ctx, 'POST', '/mobile/cert/rotate')
          else await apiCall(ctx, 'POST', op === 'enable' ? '/mobile/enable' : '/mobile/disable')
        }
        const { status: s, devices: list, pairing } = await mobileFacts(ctx)
        const enabled = s.enabled === true || s.running === true || s.listening === true
        const summary = ctx.v2.t('integrations.summary.mobile', { state: enabled ? ctx.v2.t('integrations.word.enabled') : ctx.v2.t('integrations.word.disabled'), devices: list.length })
        return result({ ...s, devices: list, pairing }, { ...(op === 'status' ? { summary } : writeMeta(summary)), untrusted: untrusted('/data/devices/*/name', '/data/pairing/device/name') })
      },
    },
  },
})
