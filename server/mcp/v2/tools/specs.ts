import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { defineTool, type V2CallContext, type PreviewInput } from '../core/registry'
import { F, WRITE_FIELDS, optionsOf, resolveFields } from '../core/views'
import { asRecord, clip } from '../core/text'
import { V2ToolError, result, type ResultMeta } from '../core/envelope'
import { decodeCursor, encodeCursor, pageOf } from '../core/cursor'
import { formatRef, parseRef, type Ref } from '../core/refs'
import { statusFromSpec, statusFromSpecState } from '../core/status-map'
import { specStatusWord } from '../core/lang'
import { untrusted, neutralize } from '../core/untrusted'
import { approxTokens } from '../core/size-guard'
import { shortHash } from '../core/canonical'
import type { DecisionStateInput, OfferDraft } from '../core/decision-state'
import { projectElsewhere, projectStopped } from '../core/decision-sources'
import { cloudOf, cloudPointers, elsewhereHold, profileField, type CloudProject, type Elsewhere } from '../core/cloud'
import { apiCall, mcpCaller } from '../../tools/types'
import { refusedFile } from '../../../modules/agent-policy'
import { internalHeaders } from '../../../internal-api'
import type { ProjectRow } from '../../../desktop-db'
import { specRecordActions } from './spec-records'

/**
 * `specrails_specs`: the Specs of a project. The cards (list, search, get,
 * create, edit, trash, attachments) are thin over the ticket routes
 * (`project-router-tickets-*.ts`); a card's Spec itself (its Intent, criteria,
 * rules, building, delivering, chains) goes through `record`
 * (spec-records.ts). The server owns validation, the trash, Jira write-back and
 * every WebSocket event.
 *
 * Refs: `spec:<project>/<id>`; attachments `attachment:<project>/<specId>:<attachmentId>`.
 */

type Row = Record<string, unknown>
/** `bulk_update {trash: true}` on more specs than this asks first (class risky). */
const BULK_TRASH_CONFIRM_ABOVE = 20
const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []

const DETAIL_SECTIONS = ['criteria', 'attachments', 'files', 'spend'] as const
const STATUSES = ['draft', 'todo', 'in_progress', 'on_review', 'done', 'cancelled'] as const
/** The board's `active` tab. */
const ACTIVE_STATUSES = ['draft', 'todo', 'in_progress', 'on_review']
const LIST_BUDGET_TOKENS = 1_250
const DETAIL_BUDGET_TOKENS = 8_500
const EXCERPT_CHARS = 600
const ATTACH_MAX_BYTES = 5 * 1024 * 1024

/** Patch keys the single-spec PATCH route takes, by v2 name → route name. */
const UPDATE_KEYS: Record<string, string> = {
  title: 'title', body: 'description', description: 'description', status: 'status', priority: 'priority', labels: 'labels',
  assignee: 'assignee', prerequisites: 'prerequisites', metadata: 'metadata', criteria: 'acceptanceCriteria',
  acceptanceCriteria: 'acceptanceCriteria', summary: 'short_summary', shortSummary: 'short_summary', intent: 'intent',
  nonGoals: 'nonGoals', repositoryIds: 'repositoryIds',
}
/** Patch keys the bulk route takes. */
const BULK_KEYS = new Set(['status', 'priority', 'labels', 'addLabels', 'removeLabels', 'assignee'])
/** Patch keys that are their own operation (update and bulk_update). */
const OP_KEYS = new Set(['trash', 'restore', 'mergeInto', 'reorder', 'order'])

// ── Small helpers ───────────────────────────────────────────────────────────

const base = (row: ProjectRow) => `/projects/${encodeURIComponent(row.id)}`
const specRef = (row: ProjectRow, id: number | string) => formatRef('spec', id, row.slug)


/**
 * Where a Spec came from, in words an agent can use. `hub` is the stored value of anything made in
 * Specrails itself (a persisted wire value shared with Core): a mission's Intent, or the app.
 */
export function sourceName(ticket: Record<string, unknown>): unknown {
  if (ticket.source !== 'hub') return ticket.source
  return typeof ticket.origin_conversation_id === 'string' && ticket.origin_conversation_id ? 'mission' : 'app'
}
function specIdOf(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw new V2ToolError('invalid_input', `"${raw}" is not a spec id. Spec refs look like spec:<project>/42.`)
  return id
}

/** The spec of `args.ref` (a ref, or a bare id scoped by project). */
function specTarget(ctx: V2CallContext, args: Row): { row: ProjectRow; id: number; ref: Ref } {
  const target = ctx.v2.target(args, 'spec')
  return { row: target.project!, id: specIdOf(target.id), ref: target.ref }
}

/** The specs of `args.refs` (all in one project). */
function specTargets(ctx: V2CallContext, args: Row): { row: ProjectRow; ids: number[]; refs: Ref[] } {
  const refs = asArray(args.refs).map((value) => typeof value === 'number' ? String(value) : value)
  if (!refs.length) throw new V2ToolError('invalid_input', 'refs must list at least one spec.')
  if (refs.length > 200) throw new V2ToolError('invalid_input', 'At most 200 specs per call.')
  const targets = refs.map((ref) => ctx.v2.target({ ...args, ref }, 'spec'))
  const row = targets[0].project!
  if (targets.some((target) => target.project!.id !== row.id)) throw new V2ToolError('invalid_input', 'refs must belong to one project.')
  const ids = [...new Set(targets.map((target) => specIdOf(target.id)))]
  return { row, ids, refs: ids.map((id) => specRef(row, id)) }
}

/** An attachment ref (`attachment:<p>/<spec>:<id>`), or a spec ref plus `options.attachmentId`. */
function attachmentTarget(ctx: V2CallContext, args: Row): { row: ProjectRow; specId: number; childId: string; ref: Ref; specRef: Ref } {
  const parsed = parseRef(args.ref)
  if (parsed?.kind === 'attachment') {
    const target = ctx.v2.target(args, 'attachment')
    const colon = target.id.indexOf(':')
    if (colon <= 0) throw new V2ToolError('invalid_input', 'attachment refs look like attachment:<project>/<specId>:<id>.')
    const specId = specIdOf(target.id.slice(0, colon))
    return { row: target.project!, specId, childId: target.id.slice(colon + 1), ref: target.ref, specRef: specRef(target.project!, specId) }
  }
  const spec = specTarget(ctx, args)
  const childId = optionsOf(args).attachmentId
  if (typeof childId !== 'string' || !childId) throw new V2ToolError('invalid_input', 'Pass an attachment ref, or the spec ref plus options.attachmentId.')
  return { row: spec.row, specId: spec.id, childId, ref: formatRef('attachment', `${spec.id}:${childId}`, spec.row.slug), specRef: spec.ref }
}

const attachmentRef = (row: ProjectRow, specId: number, id: string) => formatRef('attachment', `${specId}:${id}`, row.slug)

const cloudProject = async (ctx: V2CallContext, row: ProjectRow): Promise<CloudProject> => (await cloudOf(ctx)).project(row.id)
/** The name of the other computer, wherever a state says it. */
const ELSEWHERE_STATE = ['/state/hold/reason', '/state/offers/*/effect'] as const

/** The state a write answers with. */
const freshState = async (ctx: V2CallContext, row: ProjectRow, ticket: Row, id: number) => {
  const [spec, cloud] = await Promise.all([readSpecSummary(ctx, row, id), cloudProject(ctx, row)])
  return ctx.v2.state(projectSpecState(row, ticket, spec, cloud.spec(id)))
}

async function readTicket(ctx: V2CallContext, row: ProjectRow, id: number): Promise<Row> {
  return asRecord(asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets/${id}`)).ticket)
}

/** The summary of a card's Spec (state, mode, stop, criteria, amendments), and whether it has a record yet. */
async function readSpecSummary(ctx: V2CallContext, row: ProjectRow, id: number): Promise<{ summary: Row; persisted: boolean } | null> {
  try {
    const body = asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets/${id}/record`))
    return { summary: asRecord(body.summary), persisted: body.persisted === true }
  } catch { return null }
}

const textOf = (value: unknown) => typeof value === 'string' ? value : ''
const minute = (iso: unknown) => typeof iso === 'string' ? iso.replace(/:\d\d(\.\d+)?Z$/, 'Z') : iso

/** Acceptance criteria bullets of the `## Acceptance Criteria` section. */
export function criteriaOf(description: string): string[] {
  const lines = description.split('\n')
  const start = lines.findIndex((line) => /^#{2,3}\s+acceptance criteria\s*$/i.test(line.trim()))
  if (start < 0) return []
  const out: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(line.trim())) break
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line)
    if (bullet) out.push(bullet[1].trim())
  }
  return out
}

/** The lean row every listing returns. */
function listItem(row: ProjectRow, ticket: Row, detail = false): Row {
  const labels = asArray(ticket.labels)
  return {
    ref: specRef(row, ticket.id as number),
    id: ticket.id,
    title: ticket.title,
    status: ticket.status,
    ...(ticket.priority ? { priority: ticket.priority } : {}),
    ...(asArray(ticket.repositoryIds).length ? { repositories: ticket.repositoryIds } : {}),
    ...(typeof ticket.source === 'string' && ticket.source !== 'local' ? { source: sourceName(ticket) } : {}),
    ...(labels.length ? { labels } : {}),
    updated: minute(ticket.updated_at),
    ...(detail ? {
      ...(ticket.short_summary ? { summary: ticket.short_summary } : {}),
      ...(ticket.jira_key ? { jira: ticket.jira_key } : {}),
      ...(typeof ticket.execution_order === 'number' ? { order: ticket.execution_order } : {}),
    } : {}),
  }
}

/** How many leading items fit a token budget (so the page cursor stays absolute). */
function fitting(items: readonly unknown[], budget: number): number {
  let used = 0
  for (let i = 0; i < items.length; i++) {
    used += approxTokens(JSON.stringify(items[i])) + 1
    if (used > budget) return Math.max(1, i)
  }
  return items.length
}

// ── Decision state (the Spec's own state) ────────────────────────────────────

/**
 * What a Spec can do next, from its record's state (spec-record.ts): an Intent
 * is checked by a fresh reader and saved; a saved Spec is built (alone here: a
 * live build starts from its mission); a stopped one is built again or
 * discarded; a delivered one is closed; a discarded one restored. Every offer
 * is a `record` call, where the harness's rules apply again. A card with no
 * record yet reads as an Intent; without a summary it falls back to the board.
 * One that another computer has (`there`) offers none of it: only taking it over.
 */
export function projectSpecState(row: ProjectRow, ticket: Row, spec: { summary: Row; persisted: boolean } | null, there: Elsewhere | null = null): DecisionStateInput {
  const ref = specRef(row, ticket.id as number)
  const summary = spec?.summary ?? {}
  const state = typeof summary.state === 'string' ? summary.state : null
  const record = (op?: string, extra: Row = {}): OfferDraft['call'] => ({ tool: 'specrails_specs', args: { action: 'record', ref, ...(op ? { options: { op, ...extra } } : {}) } })
  const open: OfferDraft = { id: 'open', labelKey: 'core.offer.spec.open', call: record() }
  const versionFacts = { u: ticket.updated_at ?? null, s: state, a: asRecord(summary.amendments).pending ?? 0, m: asArray(summary.missing).length, ...(asRecord(summary.autoCheck).state ? { k: asRecord(summary.autoCheck).state } : {}) }
  if (there) return { ...projectElsewhere(ref, state ? statusFromSpecState(state) : statusFromSpec(String(ticket.status)), there), versionFacts: { ...versionFacts, e: there.id } }
  if (!state) return { status: statusFromSpec(String(ticket.status)), offers: [open], recommended: 'open', versionFacts }
  const stop = asRecord(summary.stop)
  if (state === 'stopped' && typeof stop.rule === 'string') {
    const projected = projectStopped(ref, { rule: stop.rule, reason: textOf(stop.reason) }, textOf(stop.at))
    return { ...projected, versionFacts }
  }
  const offers: OfferDraft[] = []
  let recommended: string | null = null
  switch (state) {
    case 'intent':
      if (asRecord(summary.autoCheck).state === 'running') { offers.push({ id: 'stop_auto_check', labelKey: 'specs.offer.stop_auto_check', call: record('stop_auto_check') }); break }
      offers.push({ id: 'check', labelKey: 'specs.offer.check', call: record('check') })
      if (!asArray(summary.missing).length) { offers.push({ id: 'save', labelKey: 'specs.offer.save', call: record('save') }); recommended = 'save' } else recommended = 'check'
      offers.push({ id: 'auto_check', labelKey: 'specs.offer.auto_check', call: record('auto_check') })
      break
    case 'saved':
      offers.push({ id: 'build.alone', labelKey: 'core.offer.spec.build_alone', call: record('start', { mode: 'alone' }) })
      offers.push({ id: 'discard', labelKey: 'core.offer.spec.discard', call: record('discard') })
      break
    case 'building':
      offers.push({ id: 'state', labelKey: 'specs.offer.state', call: record('state') })
      recommended = 'state'
      break
    case 'delivered':
      offers.push({ id: 'close', labelKey: 'specs.offer.close', call: record('close') })
      break
    case 'discarded':
      offers.push({ id: 'restore', labelKey: 'specs.offer.restore', call: record('restore') })
      break
  }
  offers.push(open)
  return { status: statusFromSpecState(state), offers, recommended: recommended ?? 'open', versionFacts }
}

// ── List / search / get ─────────────────────────────────────────────────────

function statusFilter(value: unknown): string | undefined {
  const list = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).map((s) => String(s).trim()).filter(Boolean)
  if (!list.length) return undefined
  const expanded = [...new Set(list.flatMap((status) => status === 'active' ? ACTIVE_STATUSES : status === 'all' ? [...STATUSES] : [status]))]
  const bad = expanded.filter((status) => !(STATUSES as readonly string[]).includes(status))
  if (bad.length) {
    const deleted = bad.some((status) => DELETED_WORD.test(status))
    throw new V2ToolError('invalid_input', `Unknown status ${bad.join(', ')}. Use ${[...STATUSES, 'active', 'all'].join(', ')}.${deleted ? ' Deleted specs are listed by specrails_specs(trash) and come back with specrails_specs(restore).' : ''}`,
      deleted ? { next: [{ tool: 'specrails_specs', args: { action: 'trash' }, why: 'Deleted specs.' }] } : {})
  }
  return expanded.join(',')
}

const csvOf = (value: unknown): string | undefined => {
  const list = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : typeof value === 'number' ? [value] : []).map((s) => String(s).trim()).filter(Boolean)
  return list.length ? list.join(',') : undefined
}

const DELETED_WORD = /^(trash|trashed|deleted|removed)$/i

async function listSpecs(ctx: V2CallContext, args: Row): Promise<unknown> {
  const row = ctx.v2.project(args)
  const filter = asRecord(args.filter)
  // Asking the list for deleted specs (and nothing else) answers with the trash right away, not an error and a retry.
  const asked = (Array.isArray(filter.status) ? filter.status : typeof filter.status === 'string' ? filter.status.split(',') : []).map((s) => String(s).trim()).filter(Boolean)
  if (asked.length && asked.every((status) => DELETED_WORD.test(status))) return trashList(ctx, args)
  const options = optionsOf(args)
  const qs = new URLSearchParams()
  const status = statusFilter(filter.status)
  if (status) qs.set('status', status)
  const label = csvOf(filter.label ?? filter.labels)
  if (label) qs.set('label', label)
  const priority = csvOf(filter.priority)
  if (priority) qs.set('priority', priority)
  if (typeof filter.since === 'string' && filter.since) qs.set('since', filter.since)
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (query) qs.set('q', query)
  const sort = typeof options.sort === 'string' ? options.sort : undefined
  if (sort) {
    if (!['updated', 'priority', 'id', 'created'].includes(sort)) throw new V2ToolError('invalid_input', 'options.sort is updated, priority, id or created.')
    qs.set('sort', sort)
  }
  const key = shortHash({ p: row.id, q: qs.toString() })
  const cursor = decodeCursor(args.cursor, key)
  const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, Math.floor(args.limit)), 100) : 25
  const offset = cursor?.offset ?? 0
  qs.set('limit', String(limit))
  qs.set('offset', String(offset))
  const response = asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets?${qs.toString()}`))
  const tickets = asArray(response.tickets).map(asRecord)
  const detail = ctx.v2.view === 'detail', cloud = await cloudProject(ctx, row)
  const all = tickets.map((ticket) => ({ ...listItem(row, ticket, detail), ...elsewhereHold(ctx, cloud.spec(Number(ticket.id))) }))
  const kept = fitting(all, detail ? DETAIL_BUDGET_TOKENS : LIST_BUDGET_TOKENS)
  const items = all.slice(0, kept)
  const matched = typeof response.matched === 'number' ? response.matched : items.length
  const end = offset + items.length
  const more = end < matched
  const counts = asRecord(response.statusCounts)
  const countText = Object.entries(counts).map(([s, n]) => `${specStatusWord(ctx.v2.lang, s)} ${n}`).join(', ')
  const summary = matched === 0
    ? ctx.v2.t(query || Object.keys(filter).length ? 'specs.summary.list_none' : 'specs.summary.list_empty', { project: row.name })
    : ctx.v2.t('specs.summary.list', { shown: items.length, from: offset + 1, matched, total: response.total as number, counts: countText || '-' })
  return result({ items, ...(countText ? { statusCounts: counts } : {}), ...profileField(cloud.profile) }, {
    summary,
    page: { cursor: more ? encodeCursor({ offset: end, path: '/items', key }) : null, total: matched, truncated: more },
    pageBase: { offset, key },
    ...(response.cursorStale === true ? { warnings: [ctx.v2.t('specs.warning.cursor_stale')] } : {}),
    untrusted: untrusted('/data/items/*/title', '/data/items/*/summary', ...cloudPointers(cloud, '/data/items/*/hold/reason')),
  })
}

async function searchSpecs(ctx: V2CallContext, args: Row): Promise<unknown> {
  // Filters narrow a search through the list's text match; otherwise the ranked ⌘K search (title, summary, body, labels…).
  if (args.filter && Object.keys(asRecord(args.filter)).length) return listSpecs(ctx, args)
  const row = ctx.v2.project(args)
  const query = String(args.query).trim()
  if (query.length > 200 || /[\r\n]/.test(query)) throw new V2ToolError('invalid_input', 'query is one line of at most 200 characters.')
  const limit = typeof args.limit === 'number' ? Math.min(Math.max(1, Math.floor(args.limit)), 30) : 15
  const response = asRecord(await apiCall(ctx, 'GET', `${base(row)}/search/specs?q=${encodeURIComponent(query)}&limit=${limit}`))
  const items = asArray(response.results).map(asRecord).map((hit) => ({
    ref: specRef(row, hit.id as number), title: hit.title, status: hit.status, ...(hit.priority ? { priority: hit.priority } : {}),
    match: hit.field, ...(asRecord(hit.snippet).text ? { snippet: clip(neutralize(String(asRecord(hit.snippet).text)), 160) } : {}),
  }))
  return result({ items }, {
    summary: items.length ? ctx.v2.t('specs.summary.search', { count: items.length, query: clip(neutralize(query), 60) }) : ctx.v2.t('specs.summary.search_none', { query: clip(neutralize(query), 60) }),
    page: { cursor: null, total: items.length, truncated: false },
    untrusted: untrusted('/data/items/*/title', '/data/items/*/snippet'),
  })
}

async function getSpec(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { row, id, ref } = specTarget(ctx, args)
  const [ticket, spec, cloud] = await Promise.all([readTicket(ctx, row, id), readSpecSummary(ctx, row, id), cloudProject(ctx, row)])
  const description = textOf(ticket.description), there = cloud.spec(id)
  const state = ctx.v2.state(projectSpecState(row, ticket, spec, there))
  const criteria = criteriaOf(description)
  const sections = resolveFields(args, DETAIL_SECTIONS)
  const detail = ctx.v2.view === 'detail' || sections.length > 0
  const warnings: string[] = []
  const refs: Record<string, Ref> = { spec: ref }
  const data: Row = {
    ...listItem(row, ticket, true),
    ...(detail ? { body: description } : { excerpt: clip(description, EXCERPT_CHARS) }),
    criteria: detail && sections.includes('criteria') ? criteria : criteria.length,
    // The Spec itself (state, mode, criteria counts, amendments, the stop, the delivery): specrails_specs(record) reads it whole.
    ...(spec ? { spec: { ...spec.summary, persisted: spec.persisted } } : {}),
    ...(asArray(ticket.prerequisites).length ? { prerequisites: asArray(ticket.prerequisites).map((p) => specRef(row, p as number)) } : {}),
    ...(ticket.intent ? { intent: ticket.intent } : {}),
    ...(asArray(ticket.nonGoals).length ? { nonGoals: ticket.nonGoals } : {}),
    source: sourceName(ticket),
    created: minute(ticket.created_at),
    ...profileField(cloud.profile),
  }
  const untrustedPaths = [...cloudPointers(cloud, ...(there ? ELSEWHERE_STATE : [])), '/data/title', '/data/summary', '/data/excerpt', '/data/body', '/data/criteria', '/data/intent', '/data/nonGoals', '/data/spec/title', '/data/spec/stop/reason']
  const section = async (name: string, read: () => Promise<unknown>) => {
    try { data[name] = await read() } catch (err) { warnings.push(ctx.v2.t('specs.warning.section_failed', { section: name, error: err instanceof Error ? clip(err.message, 160) : String(err) })) }
  }
  if (sections.includes('attachments')) {
    await section('attachments', async () => asArray(asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets/${id}/attachments`)).attachments).map(asRecord).map((a) => ({
      ref: attachmentRef(row, id, String(a.id)), name: a.filename ?? a.name ?? a.originalName, type: a.mimeType ?? a.mimetype, size: a.size,
    })))
    untrustedPaths.push('/data/attachments/*/name')
  }
  if (sections.includes('files')) {
    await section('files', async () => {
      const repository = optionsOf(args).repository
      const prefix = typeof repository === 'string' && repository ? `${base(row)}/repositories/${encodeURIComponent(repository)}` : base(row)
      return apiCall(ctx, 'GET', `${prefix}/code/provenance?ticketId=${id}`)
    })
    untrustedPaths.push('/data/files')
  }
  if (sections.includes('spend')) await section('spend', () => apiCall(ctx, 'GET', `${base(row)}/tickets/${id}/spending-summary`))
  return result(data, {
    summary: ctx.v2.t('specs.summary.get', { ref, title: clip(neutralize(textOf(ticket.title)), 80), status: state.label }),
    refs,
    state,
    ...(warnings.length ? { warnings } : {}),
    untrusted: untrusted(...untrustedPaths),
  })
}

// ── Writes ──────────────────────────────────────────────────────────────────

function routePatch(patch: Row): Row {
  const out: Row = {}
  const unknown: string[] = []
  for (const [key, value] of Object.entries(patch)) {
    if (OP_KEYS.has(key) || key === 'addLabels' || key === 'removeLabels') continue
    const target = UPDATE_KEYS[key]
    if (!target) { unknown.push(key); continue }
    out[target] = value
  }
  if (unknown.length) throw new V2ToolError('invalid_input', `Unknown patch fields: ${unknown.join(', ')}. See specrails_system(help, describe: specrails_specs.update).`)
  return out
}

async function bulk(ctx: V2CallContext, row: ProjectRow, body: Row): Promise<Row> {
  return asRecord(await apiCall(ctx, 'POST', `${base(row)}/tickets/bulk`, body))
}

async function updateSpec(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { row, id, ref } = specTarget(ctx, args)
  const patch = asRecord(args.patch)
  if (patch.mergeInto !== undefined || patch.trash !== undefined || patch.restore !== undefined) throw new V2ToolError('invalid_input', 'update edits one spec; merge, trash and restore go through bulk_update, delete or restore.')
  if (patch.order !== undefined || patch.reorder !== undefined) throw new V2ToolError('invalid_input', 'Order specs with bulk_update(refs in order, patch: {reorder: true}).')
  const body = routePatch(patch)
  const bulkPatch: Row = {}
  for (const key of ['addLabels', 'removeLabels'] as const) if (patch[key] !== undefined) bulkPatch[key] = patch[key]
  if (!Object.keys(body).length && !Object.keys(bulkPatch).length) throw new V2ToolError('invalid_input', 'patch changes nothing.')
  const before = await readTicket(ctx, row, id)
  let ticket = before
  if (Object.keys(body).length) ticket = asRecord(asRecord(await apiCall(ctx, 'PATCH', `${base(row)}/tickets/${id}`, body)).ticket)
  if (Object.keys(bulkPatch).length) {
    const out = await bulk(ctx, row, { op: 'update', ids: [id], patch: bulkPatch })
    const changed = asArray(out.tickets).map(asRecord)[0]
    if (changed) ticket = changed
  }
  const previous: Row = {}
  for (const key of Object.keys(body)) {
    const field = key === 'acceptanceCriteria' ? 'description' : key
    previous[field === 'description' ? 'body' : field === 'short_summary' ? 'summary' : field] = before[field] ?? null
  }
  if (bulkPatch.addLabels || bulkPatch.removeLabels) previous.labels = before.labels
  const state = await freshState(ctx, row, ticket, id)
  return result({ ...listItem(row, ticket, true), undo: { tool: 'specrails_specs', args: { action: 'update', ref, patch: previous } } }, {
    summary: ctx.v2.t('specs.summary.updated', { ref, status: state.label }),
    refs: { spec: ref },
    state,
    untrusted: untrusted('/data/title', '/data/summary', '/data/undo/args/patch'),
  })
}

/** Resolves the `bulk_update` operation a patch asks for. */
function bulkOperation(patch: Row): 'update' | 'trash' | 'restore' | 'merge' | 'reorder' {
  const ops = [patch.trash === true && 'trash', patch.restore === true && 'restore', patch.mergeInto !== undefined && 'merge', (patch.reorder === true || patch.order === true) && 'reorder'].filter(Boolean) as string[]
  const fieldKeys = Object.keys(patch).filter((key) => !OP_KEYS.has(key))
  if (ops.length > 1 || (ops.length && fieldKeys.length)) throw new V2ToolError('invalid_input', 'One bulk operation per call: field edits, trash, restore, mergeInto or reorder.')
  return ops.length ? ops[0] as 'trash' : 'update'
}

async function bulkVersion(ctx: V2CallContext, row: ProjectRow, ids: number[]): Promise<{ version: string; tickets: Row[] }> {
  const response = asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets?ids=${ids.join(',')}&limit=200`))
  const tickets = asArray(response.tickets).map(asRecord)
  return { version: `b${shortHash(tickets.map((t) => [t.id, t.updated_at]).sort())}`, tickets }
}

async function bulkPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { row, ids, refs } = specTargets(ctx, args)
  const patch = asRecord(args.patch)
  if (patch.mergeInto === undefined) {
    // A dry run of a reversible bulk edit: what it touches, bound to the specs' current versions.
    const { version } = await bulkVersion(ctx, row, ids)
    return { effect: ctx.v2.t('specs.confirm.bulk', { count: ids.length }), refs, version }
  }
  const target = ctx.v2.target({ ...args, ref: patch.mergeInto }, 'spec')
  const targetId = specIdOf(target.id)
  const { version, tickets } = await bulkVersion(ctx, row, [targetId, ...ids])
  const titles = tickets.filter((t) => ids.includes(t.id as number)).map((t) => `#${t.id} ${clip(neutralize(textOf(t.title)), 40)}`).join('; ')
  return { effect: ctx.v2.t('specs.confirm.merge', { count: ids.length, target: specRef(row, targetId), titles }), refs: [specRef(row, targetId), ...refs], version }
}

async function bulkUpdate(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { row, ids } = specTargets(ctx, args)
  const patch = asRecord(args.patch)
  const items = optionsOf(args).items
  const op = Array.isArray(items) ? 'items' : bulkOperation(patch)
  const say = (key: string, out: Row, extra: Record<string, string | number> = {}) => ctx.v2.t(key, { changed: asArray(out.changed).length, skipped: asArray(out.skipped).length, ...extra })
  const skipped = (out: Row) => asArray(out.skipped).map(asRecord).map((s) => ({ ref: specRef(row, s.id as number), reason: s.reason }))
  const refList = (out: Row) => asArray(out.changed).map((id) => specRef(row, id as number))
  switch (op) {
    case 'items': {
      // An undo of an earlier bulk edit: a patch per spec, keyed by ref.
      const list = (items as unknown[]).map(asRecord).map((item) => ({ id: specIdOf(ctx.v2.target({ ...args, ref: item.ref }, 'spec').id), patch: asRecord(item.patch) }))
      const out = await bulk(ctx, row, { op: 'update', items: list })
      return result({ changed: refList(out), skipped: skipped(out) }, { summary: say('specs.summary.bulk.update', out) })
    }
    case 'update': {
      const bulkPatch: Row = {}
      for (const [key, value] of Object.entries(patch)) {
        if (!BULK_KEYS.has(key)) throw new V2ToolError('invalid_input', `bulk_update edits ${[...BULK_KEYS].join(', ')} (or trash, restore, mergeInto, reorder); "${key}" is per spec: use update.`)
        bulkPatch[key] = value
      }
      if (!Object.keys(bulkPatch).length) throw new V2ToolError('invalid_input', 'patch changes nothing.')
      const out = await bulk(ctx, row, { op: 'update', ids, patch: bulkPatch })
      const previous = asRecord(out.previous)
      const undoItems = Object.entries(previous).map(([id, prev]) => ({ ref: specRef(row, Number(id)), patch: prev }))
      return result({
        changed: refList(out), skipped: skipped(out),
        ...(undoItems.length ? { undo: { tool: 'specrails_specs', args: { action: 'bulk_update', refs: undoItems.map((i) => i.ref), patch: {}, options: { items: undoItems } } } } : {}),
      }, { summary: say('specs.summary.bulk.update', out) })
    }
    case 'trash': {
      const out = await bulk(ctx, row, { op: 'trash', ids })
      const changed = refList(out)
      return result({ changed, skipped: skipped(out), ...(changed.length ? { undo: { tool: 'specrails_specs', args: { action: 'bulk_update', refs: changed, patch: { restore: true } } } } : {}) },
        { summary: say('specs.summary.bulk.trash', out) })
    }
    case 'restore': {
      const out = await bulk(ctx, row, { op: 'restore', ids })
      return result({ changed: refList(out), skipped: skipped(out) }, { summary: say('specs.summary.bulk.restore', out) })
    }
    case 'merge': {
      const targetId = specIdOf(ctx.v2.target({ ...args, ref: patch.mergeInto }, 'spec').id)
      const out = await bulk(ctx, row, { op: 'merge', targetId, ids })
      const target = asRecord(out.target)
      return result({ target: listItem(row, target, true), merged: ids.map((id) => specRef(row, id)), skipped: skipped(out),
        undo: { tool: 'specrails_specs', args: { action: 'bulk_update', refs: ids.map((id) => specRef(row, id)), patch: { restore: true } } } },
      { summary: ctx.v2.t('specs.summary.bulk.merge', { count: ids.length, target: specRef(row, targetId) }), refs: { spec: specRef(row, targetId) }, untrusted: untrusted('/data/target/title', '/data/target/summary') })
    }
    case 'reorder': {
      const out = await bulk(ctx, row, { op: 'reorder', ids })
      return result({ order: ids.map((id) => specRef(row, id)), changed: refList(out), skipped: skipped(out) }, { summary: say('specs.summary.bulk.reorder', out) })
    }
  }
}

// ── Create ──────────────────────────────────────────────────────────────────

/**
 * A card from text: it reads as an Intent until its fields are complete, and
 * goes through the same fresh reader before it is saved (`record` check, save).
 * An Intent is usually defined in a mission's conversation instead.
 */
async function createSpec(ctx: V2CallContext, args: Row): Promise<unknown> {
  const row = ctx.v2.project(args)
  const options = optionsOf(args)
  const title = typeof args.title === 'string' && args.title.trim() ? args.title : clip(textOf(args.body).split('\n')[0], 120)
  const repositoryIds = options.repositoryIds ?? options.repositories
  const pass = (keys: readonly string[]) => Object.fromEntries(keys.filter((key) => options[key] !== undefined).map((key) => [key, options[key]]))
  const response = asRecord(await apiCall(ctx, 'POST', `${base(row)}/tickets`, {
    title, description: textOf(args.body), source: 'mcp', ...(repositoryIds === undefined ? {} : { repositoryIds }), ...pass(['labels', 'priority', 'status']),
  }))
  const ticket = asRecord(response.ticket)
  const ref = specRef(row, ticket.id as number)
  const state = await freshState(ctx, row, ticket, ticket.id as number)
  return result(listItem(row, ticket, true), { summary: ctx.v2.t('specs.summary.created', { ref }), refs: { spec: ref }, state, untrusted: untrusted('/data/title', '/data/summary') })
}

// ── Trash ───────────────────────────────────────────────────────────────────

async function trashList(ctx: V2CallContext, args: Row): Promise<unknown> {
  const row = ctx.v2.project(args)
  const response = asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets/trash`))
  const entries = asArray(response.items).map(asRecord).map((entry) => {
    const ticket = asRecord(entry.ticket)
    return { ref: specRef(row, ticket.id as number), title: ticket.title, status: ticket.status, deleted: minute(entry.deletedAt), purge: minute(entry.purgeAt) }
  })
  const page = pageOf(entries, { cursor: args.cursor, limit: args.limit, key: `trash:${row.id}` })
  return result({ items: page.items, retentionDays: response.retentionDays }, {
    pageBase: page.base,
    summary: ctx.v2.t(entries.length ? 'specs.summary.trash' : 'specs.summary.trash_empty', { count: entries.length, days: response.retentionDays as number }),
    page: page.page,
    untrusted: untrusted('/data/items/*/title'),
  })
}

function purgeTargets(ctx: V2CallContext, args: Row): { row: ProjectRow; ids: number[] } {
  if (args.refs !== undefined) { const t = specTargets(ctx, args); return { row: t.row, ids: t.ids } }
  const t = specTarget(ctx, args)
  return { row: t.row, ids: [t.id] }
}

async function purgePreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { row, ids } = purgeTargets(ctx, args)
  const response = asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets/trash`))
  const entries = asArray(response.items).map(asRecord).filter((entry) => ids.includes(asRecord(entry.ticket).id as number))
  const missing = ids.filter((id) => !entries.some((entry) => asRecord(entry.ticket).id === id))
  if (missing.length) throw new V2ToolError('not_found', ctx.v2.t('specs.error.not_in_trash', { refs: missing.map((id) => specRef(row, id)).join(', ') }))
  const titles = entries.map((entry) => `#${asRecord(entry.ticket).id} ${clip(neutralize(textOf(asRecord(entry.ticket).title)), 40)}`).join('; ')
  return {
    effect: ctx.v2.t('specs.confirm.purge', { count: ids.length, titles }),
    refs: ids.map((id) => specRef(row, id)),
    version: `t${shortHash(entries.map((entry) => [asRecord(entry.ticket).id, entry.deletedAt]).sort())}`,
  }
}

// ── Attachments ─────────────────────────────────────────────────────────────

async function attachmentPreview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const { row, specId, childId, ref } = attachmentTarget(ctx, args)
  const list = asArray(asRecord(await apiCall(ctx, 'GET', `${base(row)}/tickets/${specId}/attachments`)).attachments).map(asRecord)
  const hit = list.find((a) => String(a.id) === childId)
  if (!hit) throw new V2ToolError('not_found', ctx.v2.t('specs.error.attachment_unknown', { ref }))
  return { effect: ctx.v2.t('specs.confirm.detach', { ref, name: neutralize(String(hit.filename ?? hit.name ?? childId)) }), refs: [ref], version: `f${shortHash([hit.id, hit.size ?? null])}` }
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.csv': 'text/csv', '.html': 'text/html',
}

/** Uploads a local file (path) or inline base64 (≤ 5 MB) through the multipart attachment route. */
async function attachFile(ctx: V2CallContext, args: Row): Promise<unknown> {
  const { row, id, ref } = specTarget(ctx, args)
  const options = optionsOf(args)
  const file = String(options.file)
  let buffer: Buffer
  let name: string
  if (typeof options.base64 === 'string') {
    buffer = Buffer.from(options.base64, 'base64')
    name = path.basename(file)
  } else {
    const resolved = path.resolve(file.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'))
    const refused = ctx.firstPartyAgent === true ? refusedFile(resolved) : null
    if (refused) throw new V2ToolError('unauthorized', refused)
    const stat = await fs.promises.stat(resolved).catch(() => null)
    if (!stat?.isFile()) throw new V2ToolError('not_found', ctx.v2.t('specs.error.file_missing', { file }))
    if (stat.size > ATTACH_MAX_BYTES) throw new V2ToolError('invalid_input', ctx.v2.t('specs.error.file_too_large', { max: 5 }))
    buffer = await fs.promises.readFile(resolved)
    name = path.basename(resolved)
  }
  if (buffer.length > ATTACH_MAX_BYTES) throw new V2ToolError('invalid_input', ctx.v2.t('specs.error.file_too_large', { max: 5 }))
  const type = typeof options.mimeType === 'string' ? options.mimeType : MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(buffer)], { type }), name)
  const timeout = AbortSignal.timeout(60_000)
  const res = await fetch(`http://127.0.0.1:${ctx.desktopPort}/api${base(row)}/tickets/${id}/attachments`, {
    method: 'POST', headers: internalHeaders(mcpCaller(ctx)), body: form, signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
  })
  const body = asRecord(await res.json().catch(() => ({})))
  if (!res.ok) throw new V2ToolError(res.status === 404 ? 'not_found' : 'invalid_input', `Upload refused (${res.status}): ${textOf(body.error) || 'unknown error'}`)
  const attachment = asRecord(body.attachment)
  const fileRef = attachmentRef(row, id, String(attachment.id))
  return result({ ref: fileRef, spec: ref, name: attachment.filename ?? name, type: attachment.mimeType ?? type, size: attachment.size ?? buffer.length }, {
    summary: ctx.v2.t('specs.summary.attached', { name, spec: ref }),
    refs: { attachment: fileRef, spec: ref },
    untrusted: untrusted('/data/name'),
  })
}

// ── The tool ────────────────────────────────────────────────────────────────

const writeSummary = (ctx: V2CallContext, key: string, params: Record<string, string | number>, meta: ResultMeta = {}) => ({ summary: ctx.v2.t(key, params), ...meta })

/** Specs: the cards of a project and, through `record`, the Spec of each. */
export const specsTool = defineTool({
  name: 'specrails_specs',
  title: 'Specs',
  description: 'Specs: list, get, search, create, edit, bulk edit, trash, attachments; record: a Spec\'s Intent, criteria, rules, building, delivering and chains.',
  owner: 'WP5',
  alwaysLoad: true,
  fields: {
    ...WRITE_FIELDS,
    fields: F.fields(DETAIL_SECTIONS),
    refs: F.refs.describe('bulk_update/purge: specs'),
    query: z.string(),
    title: z.string(),
    body: z.string(),
    patch: F.object().describe('Fields to change'),
    filter: F.filter.describe('list: status[], label, priority, since'),
  },
  actions: {
    ...specRecordActions(specTarget),
    list: {
      tier: 'read', handler: listSpecs,
      doc: 'Paged cards (default 25, max 100). filter: status (draft|todo|in_progress|on_review|done|cancelled|active|all; array or CSV), label (any of), priority, since (ISO); query = text; options.sort updated|priority|id|created. view detail adds summary, jira, order. Where each Spec stands: record with options.op summaries.',
    },
    get: {
      tier: 'read', required: ['ref'], handler: getSpec,
      doc: 'One card with its Spec\'s summary (spec: state intent|saved|building|stopped|delivered|closed|discarded, mode, criteria counts, amendments, the stop, the delivery) and its decision state. view detail (or fields) adds body and sections: criteria, attachments, files (options.repository), spend. The whole Spec: record.',
    },
    search: { tier: 'read', required: ['query'], handler: searchSpecs, doc: 'Ranked text search over title, summary, body, labels, comments (≤ 30). With filter it narrows list instead.' },
    create: {
      tier: 'write', oneOf: ['title', 'body'],
      doc: 'A card from text (title, body; options.labels, priority, repositoryIds). It reads as an Intent until its fields are complete: shape it with record (op edit, item), let a fresh reader check it (op check), then save it (op save). An Intent is usually defined in a mission instead.',
      handler: createSpec,
    },
    update: {
      tier: 'write', required: ['ref', 'patch'], handler: updateSpec,
      doc: 'patch: title, body, status, priority, labels, addLabels, removeLabels, assignee, prerequisites, criteria, summary, intent, nonGoals, repositoryIds, metadata. Returns an undo call. The Spec\'s own Intent and criteria change through record.',
    },
    bulk_update: {
      tier: 'write',
      // Merging cannot be undone; trashing many specs at once is restorable but always confirmed (risky).
      confirm: (args) => asRecord(args.patch).mergeInto !== undefined ? 'irreversible'
        : asRecord(args.patch).trash === true && Array.isArray(args.refs) && args.refs.length > BULK_TRASH_CONFIRM_ABOVE ? 'risky' : null,
      required: ['refs', 'patch'],
      doc: 'One operation on up to 200 specs. patch: status, priority, labels, addLabels, removeLabels, assignee; or {trash: true} (restorable; over 20 specs confirmed), {restore: true}, {mergeInto: ref} (folds bodies into the target, trashes the rest; confirmed), {reorder: true} (execution order = refs order). Returns skipped specs with reasons and an undo call.',
      preview: (ctx, args) => bulkPreview(ctx, args),
      handler: bulkUpdate,
    },
    delete: {
      tier: 'write', required: ['ref'], doc: 'Moves to trash (restore undoes it).',
      handler: async (ctx, args) => {
        const { row, id, ref } = specTarget(ctx, args)
        await apiCall(ctx, 'DELETE', `${base(row)}/tickets/${id}`)
        return result({ ref, trashed: true, undo: { tool: 'specrails_specs', args: { action: 'restore', ref } } }, writeSummary(ctx, 'specs.summary.deleted', { ref }, { refs: { spec: ref } }))
      },
    },
    restore: {
      tier: 'write', required: ['ref'],
      handler: async (ctx, args) => {
        const { row, id, ref } = specTarget(ctx, args)
        const response = asRecord(await apiCall(ctx, 'POST', `${base(row)}/tickets/${id}/restore`))
        const ticket = asRecord(response.ticket)
        return result(listItem(row, ticket, true), writeSummary(ctx, response.alreadyLive ? 'specs.summary.restore_live' : 'specs.summary.restored', { ref },
          { refs: { spec: ref }, state: await freshState(ctx, row, ticket, id), untrusted: untrusted('/data/title', '/data/summary') }))
      },
    },
    trash: { tier: 'read', handler: trashList, doc: 'Recently deleted specs (newest first, paged) and their purge dates.' },
    purge: {
      tier: 'destructive', confirm: 'irreversible', oneOf: ['ref', 'refs'], doc: 'Deletes trashed specs permanently (attachments too). Always confirmed.',
      preview: purgePreview,
      handler: async (ctx, args) => {
        const { row, ids } = purgeTargets(ctx, args)
        const out = asRecord(await apiCall(ctx, 'POST', `${base(row)}/tickets/bulk`, { op: 'purge', ids }))
        const changed = asArray(out.changed).map((id) => specRef(row, id as number))
        return result({ purged: changed, skipped: asArray(out.skipped).map(asRecord).map((s) => ({ ref: specRef(row, s.id as number), reason: s.reason })) },
          writeSummary(ctx, 'specs.summary.purged', { count: changed.length }))
      },
    },
    attach: {
      tier: 'write', required: ['ref', 'options.file'], doc: 'options.file = local path (≤ 5 MB), or a file name plus options.base64. options.mimeType.',
      handler: attachFile,
    },
    detach: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref'], doc: 'Deletes an attachment (ref attachment:<p>/<spec>:<id>).',
      preview: attachmentPreview,
      handler: async (ctx, args) => {
        const { row, specId, childId, ref } = attachmentTarget(ctx, args)
        await apiCall(ctx, 'DELETE', `${base(row)}/tickets/${specId}/attachments/${encodeURIComponent(childId)}`)
        return result({ ref, deleted: true }, writeSummary(ctx, 'specs.summary.detached', { ref }, { refs: { spec: specRef(row, specId) } }))
      },
    },
  },
})
