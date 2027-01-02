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
import { getProjectRepositories } from '../../../project-repositories'
import { GIT_DIAGNOSTIC_ACTIONS, isGitDiagnosticAction } from '../../../git-diagnostics'
import { WEBHOOK_EVENTS, type ProjectRow } from '../../../desktop-db'

/**
 * `specrails_integrations`: Code Explorer reads, read-only git/GitHub, webhooks and the phone gateway. Thin over
 * the existing routes (`code-explorer-router.ts`, `project-router-git.ts`, `desktop-router-webhooks.ts`,
 * `mobile-admin-router.ts`): the server owns validation, secrets and every WebSocket event. The webhook secret is
 * write-only: accepted in `values`, never echoed.
 */

type Row = Record<string, unknown>
const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const str = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined
const num = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined
const enc = encodeURIComponent

const valuesOf = (args: Row): Row => asRecord(args.values)
const opOf = (args: Row, fallback: string): string => str(optionsOf(args).op) ?? fallback
/** Body fields from `values`, only the listed keys, never undefined. */
const pick = (source: Row, keys: readonly string[]): Row => Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]))
const hostOf = (url: unknown): string => { try { return new URL(String(url)).host } catch { return String(url ?? '') } }

function writeMeta(summary: string, extra: ResultMeta = {}): ResultMeta {
  return { summary, ...extra }
}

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
export const integrationsTool = defineTool({
  name: 'specrails_integrations',
  title: 'Integrations',
  description: 'code_* exploration, git_* (info, status, switch branch: git_checkout, initial commit), webhooks, the phone gateway (mobile).',
  owner: 'WP10',
  fields: {
    ...WRITE_FIELDS,
    repository: z.string().describe('Repository name or id (multi-repo projects)'),
    query: z.string(),
    path: z.string(),
    id: z.string().describe('Webhook or device id'),
    values: F.object(),
  },
  actions: {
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
