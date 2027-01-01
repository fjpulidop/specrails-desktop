import { addUp, countsWords, lastNightOf, listName, readingOf, scheduleRef, viewOf } from '../core/schedule'
import { defineTool, type V2CallContext } from '../core/registry'
import { F, resolveFields } from '../core/views'
import { asRecord, rowsOf, type Row } from '../core/text'
import { result } from '../core/envelope'
import { formatRef, type Ref } from '../core/refs'
import { specStatusWord } from '../core/lang'
import { untrusted } from '../core/untrusted'
import { statusFromChain, statusFromRail } from '../core/status-map'
import { atRest } from '../core/spec-rail'
import { collectBoard } from '../core/board'
import { heldWhy, stoppedWhy } from '../core/decision-sources'
import type { SpecProgress } from '../../../modules/specs/domain/spec-progress'
import { cloudOf, cloudPointers, elsewhereHold, profileField, stepLine, type CloudProject } from '../core/cloud'
import { apiCall, McpApiError } from '../../tools/types'
import { getProjectRepositories } from '../../../project-repositories'
import type { ProviderQuotaView } from '../../../modules/provider-quota/domain'
import { applyInboxDismissals } from '../../../mobile/mobile-inbox'
import { compareUrgency, inboxElsewhere, inboxItemState, inboxRefOf, itemScope, leanItem, readInbox, titleOf, ITEM_UNTRUSTED, LEAN_UNTRUSTED } from './inbox'

/**
 * `specrails_overview`: "what is going on" in one call, from the app's own
 * read models: the inbox (what waits for the person), the Specs being built
 * with nobody present in each project (its rails), provider quota and running
 * mission turns. Decision-ready state is projected only for the few items shown.
 */

const record = asRecord

const SOURCE_TIMEOUT_MS = 8_000
/** Needs-you items an app summary shows; `counts.needsYou` says how many wait in all. */
const NEEDS_YOU_SUMMARY = 3
const LIST = { summary: 5, detail: 15 } as const
/** Projects whose rails the app glance reads (the most recently used). */
const RAIL_PROJECTS = 12

type Read<T> = { ok: true; value: T } | { ok: false; error: string; disabled?: boolean }

async function read<T>(ctx: V2CallContext, path: string, optional404 = false): Promise<Read<T>> {
  try {
    return { ok: true, value: await apiCall(ctx, 'GET', path, undefined, { timeoutMs: SOURCE_TIMEOUT_MS }) as T }
  } catch (err) {
    if (ctx.signal?.aborted) throw err
    if (err instanceof McpApiError) return { ok: false, error: `HTTP ${err.status}`, disabled: optional404 && err.status === 404 }
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 120) : 'failed' }
  }
}

// ── Rails and chains ────────────────────────────────────────────────────────

const told = (ctx: V2CallContext, { reasonKey, params }: ReturnType<typeof stoppedWhy>): string => ctx.v2.t(reasonKey, params)
const minutes = (ms: unknown): number | null => typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms / 60_000) : null
const usd = (amount: number): number => Math.round(amount * 100) / 100

/**
 * A Spec on a rail, as a line: where it stands and what it is at rest for, the step its agent is on, how far its proofs are,
 * time and spend against its limit; and the other computer that has it, if any, with how it goes there.
 */
function railLine(ctx: V2CallContext, rail: Row, slug: string, detail: boolean, cloud: CloudProject): Row {
  const criteria = record(rail.criteria), limit = record(rail.limit), stop = record(rail.stop), there = cloud.spec(Number(rail.id)), all = rail.total ? record(rail.total) : rail, { said } = record(rail.wait)
  const ref = formatRef('spec', Number(rail.id), slug)
  return {
    ref,
    title: rail.title,
    standing: rail.standing,
    status: statusFromRail(String(rail.standing)),
    ...atRest(ctx, ref, rail),
    ...stepLine(rail.step as SpecProgress['step']),
    proven: `${Number(criteria.proven ?? 0)}/${Number(criteria.total ?? 0)}`,
    ...(typeof stop.rule === 'string' ? { stopped: { rule: stop.rule, reason: told(ctx, stoppedWhy({ rule: stop.rule, reason: String(stop.reason ?? ''), code: stop.code })) } } : {}),
    ...elsewhereHold(ctx, there),
    // What every computer that worked on it did; the limits count only what the one that has it did.
    ...(detail || there ? { workedMin: minutes(all.workedMs), ...(typeof all.spentUsd === 'number' ? { spentUsd: usd(all.spentUsd) } : {}) } : {}),
    ...(detail ? {
      ...(said ? { said } : {}),
      limit: { minutes: limit.minutes ?? null, spendUsd: limit.spendUsd ?? null, ...(rail.total ? { usedMin: minutes(rail.workedMs), ...(typeof rail.spentUsd === 'number' ? { usedUsd: usd(rail.spentUsd) } : {}) } : {}) },
      ...(typeof rail.conversationId === 'string' ? { mission: formatRef('mission', rail.conversationId) } : {}),
      ...(typeof rail.prUrl === 'string' ? { prUrl: rail.prUrl } : {}),
    } : {}),
  }
}

/** A chain waits for what the Spec it is on waits for. */
function chainLine(ctx: V2CallContext, chain: Row, slug: string, detail: boolean, cloud: CloudProject): Row {
  const members = rowsOf(chain.members), current = members.find(({ id }) => id === chain.current)
  return {
    ref: formatRef('chain', String(chain.id), slug), name: chain.name, standing: chain.standing,
    status: statusFromChain(String(chain.standing ?? ''), typeof chain.heldReason === 'string'),
    ...(current ? atRest(ctx, formatRef('spec', Number(current.id), slug), current) : {}),
    progress: `${Number(chain.done ?? 0)}/${Number(chain.total ?? members.length)}`,
    ...(typeof chain.current === 'number' ? { current: formatRef('spec', chain.current, slug) } : {}),
    ...(typeof chain.heldReason === 'string' ? { heldReason: told(ctx, heldWhy(chain.heldReason, chain.heldStart as Parameters<typeof heldWhy>[1])) } : {}),
    ...elsewhereHold(ctx, cloud.chain(String(chain.id))),
    ...(detail ? { specs: members.map((member) => ({ ref: formatRef('spec', Number(member.id), slug), title: member.title, state: member.state })) } : {}),
  }
}

/** One at rest is being built too: it goes on by itself, or once the person signs in. */
const isBuilding = ({ standing }: Row): boolean => standing !== 'stopped' && standing !== 'delivered'

// ── app ─────────────────────────────────────────────────────────────────────

type Mood = 'idle' | 'working' | 'needs_you'

/** What starts by itself next, and how last night went while it is the last thing that happened. Nothing when nothing is scheduled: no question is asked then. */
async function readSchedule(ctx: V2CallContext): Promise<{ data: Row; night: string | null; waits: boolean } | null> {
  const source = await read<Row>(ctx, '/schedule', true)
  if (!source.ok) return null
  const reading = readingOf(viewOf(source.value), ctx.v2.t, ctx.v2.lang, itemScope(ctx).slugOf), { view, words } = reading
  if (!Array.isArray(view.groups)) return null
  const next = [...view.groups].filter(({ moment }) => moment !== 'over').sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0], night = lastNightOf(view), counts = addUp(night), few = (all: Row): Row => Object.fromEntries(Object.entries(all).filter(([, count]) => count))
  if (!next && !night.length) return null
  return {
    data: { ...(next ? { next: { ref: scheduleRef(next.id), when: listName(next, words), counts: few({ ...next.counts }) } } : {}), ...(night.length ? { lastNight: { lists: night.map(({ id }) => scheduleRef(id)), counts: few({ ...counts }) } } : {}) },
    night: night.length ? words.s('summary.line', { when: words.s('notice.summary.night'), counts: countsWords(counts, null, words) }) : null, waits: night.some(({ items }) => items.some(({ waits, heldAt }) => waits || heldAt)),
  }
}

async function appOverview(ctx: V2CallContext) {
  const detail = ctx.v2.view === 'detail'
  const projects = [...ctx.v2.projects()].sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? '')).slice(0, RAIL_PROJECTS)
  const [quotaRead, turnsRead, spendRead, inbox, schedule, ...railReads] = await Promise.all([
    read<{ providers?: ProviderQuotaView[] }>(ctx, '/provider-quota'),
    read<{ turns?: Row[] }>(ctx, '/agent/active-turns', true),
    read<Row>(ctx, '/budget', true),
    readInbox(ctx).then((value) => ({ ok: true as const, value }), (err: unknown) => { if (ctx.signal?.aborted) throw err; return { ok: false as const, error: err instanceof Error ? err.message.slice(0, 120) : 'failed' } }),
    readSchedule(ctx),
    ...projects.map((project) => read<{ rails?: Row[] }>(ctx, `/projects/${encodeURIComponent(project.id)}/spec-rails`)),
  ])
  const warnings: string[] = []
  for (const [name, source] of [['provider-quota', quotaRead], ['active-turns', turnsRead], ['spend', spendRead], ['inbox', inbox]] as const) {
    if (!source.ok && !('disabled' in source && source.disabled)) warnings.push(`partial: ${name} unavailable (${source.error})`)
  }
  railReads.forEach((source, index) => { if (!source.ok) warnings.push(`partial: rails of ${projects[index].slug} unavailable (${source.error})`) })

  const scope = itemScope(ctx)
  const limit = detail ? LIST.detail : LIST.summary
  const attention = applyInboxDismissals(ctx.desktopDb, inbox.ok ? inbox.value.items : []).visible.sort(compareUrgency)
  // The summary names the most urgent few (and `next` acts on them); specrails_inbox(list) pages the rest.
  const shownItems = attention.slice(0, detail ? limit : NEEDS_YOU_SUMMARY)
  const cloud = await cloudOf(ctx), elsewhere = await inboxElsewhere(ctx, shownItems)
  const states = new Map(shownItems.map((item) => [item.id, inboxItemState(ctx, item, scope.slugOf(item.projectId), elsewhere(item))]))
  const needsYou = shownItems.map((item) => leanItem(item, scope.slugOf(item.projectId), states.get(item.id)!))

  const rails = railReads.flatMap((source, index) => source.ok ? rowsOf(source.value.rails).map((rail) => ({ rail, slug: projects[index].slug, projectId: projects[index].id })) : [])
  const building = rails.filter(({ rail }) => isBuilding(rail))
  const delivered = rails.filter(({ rail }) => rail.standing === 'delivered')
  const turns = turnsRead.ok ? rowsOf(turnsRead.value.turns) : []
  const mood: Mood = attention.length ? 'needs_you' : building.length || turns.length ? 'working' : 'idle'

  const limitsReached = attention.filter((item) => item.limit).map((item) => ({ item: inboxRefOf(item), scope: item.limit!.scope === 'desktop' ? 'app' : 'project', ...(item.limit!.scope === 'project' ? { project: scope.slugOf(item.projectId) } : {}), period: item.limit!.period, limitUsd: item.limit!.limitUsd, spentUsd: item.limit!.spentUsd, resetsAt: item.limit!.resetsAt }))
  const quota = (quotaRead.ok ? quotaRead.value.providers ?? [] : [])
    .filter((view) => view.level === 'warning' || view.level === 'critical' || view.level === 'rejected')
    .map((view) => ({ provider: view.providerId, level: view.level, ...(view.usedPercent !== null ? { usedPercent: Math.round(view.usedPercent) } : {}), ...(view.rejectedUntil ? { until: view.rejectedUntil } : view.rejectedIndefinitely ? { until: null } : {}) }))
  // Of all the person's computers, as the app shows it, and how much is of this one when it is not all.
  const costHere = spendRead.ok && typeof spendRead.value.costToday === 'number' ? spendRead.value.costToday : null
  const spentElsewhere = spendRead.ok ? spendRead.value.elsewhereToday as { costUsd?: number; hereBefore?: { costUsd?: number } } | undefined : undefined
  // Spent here too, before the project was added again: its ledger is not here any more.
  const costBefore = spentElsewhere?.hereBefore?.costUsd ?? 0, costOthers = (spentElsewhere?.costUsd ?? 0) - costBefore
  const costToday = costHere === null ? null : costHere + costBefore + costOthers

  // Recommended next actions: the domain's recommended offer (or the first) of the most urgent items, runnable as is.
  const next: Row[] = []
  for (const item of shownItems) {
    if (next.length >= 2) break
    const state = states.get(item.id)!
    const offer = state.offers.find((candidate) => candidate.id === state.recommended) ?? state.offers[0]
    if (!offer) continue
    next.push({ label: ctx.v2.t('overview.next.act', { label: offer.label, title: titleOf(ctx, item) }), call: { tool: 'specrails_inbox', args: { action: 'act', ref: inboxRefOf(item), offerId: offer.id } }, ...(offer.needs ? { needs: offer.needs } : {}), ...(offer.needsConfirm ? { confirm: true } : {}) })
  }
  if (attention.length > shownItems.length) next.push({ label: ctx.v2.t('overview.next.inbox'), call: { tool: 'specrails_inbox', args: { action: 'list' } } })
  const buildingRefs: Ref[] = building.slice(0, 10).map(({ rail, slug }) => formatRef('spec', Number(rail.id), slug))
  // Changes of two computers that collided, or a computer that asks to be let in: both are the person's to answer.
  const { conflicts, computers } = cloud.waiting
  if (conflicts || computers) next.push({ label: ctx.v2.t('overview.next.cloud'), call: { tool: 'specrails_projects', args: { action: 'profiles' } } })
  if (schedule?.waits) next.unshift({ label: ctx.v2.t('schedule.next.last_night'), call: { tool: 'specrails_specs', args: { action: 'schedule' } } })
  if (!attention.length && buildingRefs.length) next.push({ label: ctx.v2.t('overview.next.wait'), call: { tool: 'specrails_wait', args: { action: 'until', refs: buildingRefs, for: 'settled' } } })
  if (!next.length) next.push({ label: ctx.v2.t('overview.next.projects'), call: { tool: 'specrails_projects', args: { action: 'list' } } })

  const line = async ({ rail, slug, projectId }: (typeof rails)[number]): Promise<Row> => railLine(ctx, rail, slug, detail, await cloud.project(projectId))
  const data: Row = {
    mood,
    counts: { needsYou: attention.length, building: building.length, delivered: delivered.length, projects: ctx.v2.projects().length, missionsRunning: turns.length },
    needsYou,
    building: await Promise.all(building.slice(0, limit).map(line)),
    delivered: await Promise.all(delivered.slice(0, limit).map(line)),
    ...(conflicts || computers ? { cloud: { ...(conflicts ? { conflicts } : {}), ...(computers ? { computersToLetIn: computers } : {}) } } : {}),
    ...(schedule ? { schedule: schedule.data } : {}),
    spend: { todayUsd: costToday === null ? null : Math.round(costToday * 100) / 100, ...(costHere !== null && costOthers > 0 ? { todayHereUsd: Math.round((costHere + costBefore) * 100) / 100 } : {}), ...(limitsReached.length ? { limitsReached } : {}) },
    ...(quota.length ? { quota } : {}),
    ...(turns.length ? { missions: turns.slice(0, limit).map((turn) => formatRef('mission', String(turn.conversationId))) } : {}),
    next,
  }

  const t = ctx.v2.t
  const parts = [
    building.length ? t('overview.summary.building', { count: building.length }) : null,
    attention.length ? t('overview.summary.needs_you', { count: attention.length }) : null,
    delivered.length ? t('overview.summary.delivered', { count: delivered.length }) : null,
  ].filter(Boolean)
  const spend = costToday === null ? '' : t('overview.summary.spend', { usd: costToday.toFixed(2) })
  const top = attention[0]
  const summary = `${schedule?.night ? `${schedule.night} ` : ''}${t('overview.summary.app', { headline: parts.length ? parts.join(', ') : t('overview.mood.idle'), spend })}${top ? t('overview.summary.top', { title: titleOf(ctx, top), project: top.projectName }) : ''}`
  return result(data, {
    summary,
    ...(warnings.length ? { warnings } : {}),
    untrusted: untrusted(...(detail ? ITEM_UNTRUSTED : LEAN_UNTRUSTED).map((field) => `/data/needsYou/*/${field}`), '/data/building/*/title', '/data/building/*/step', '/data/building/*/stopped/reason', '/data/building/*/said', '/data/delivered/*/title', '/data/next/*/label', '/summary', ...(rails.some(({ projectId }) => cloud.profileOf(projectId)) ? ['/data/building/*/hold/reason', '/data/delivered/*/hold/reason'] : [])),
  })
}

// ── project ─────────────────────────────────────────────────────────────────

const SECTIONS = ['columns', 'rails', 'chains', 'git', 'sections'] as const

async function projectOverview(ctx: V2CallContext, args: Row) {
  const row = ctx.v2.project(args)
  const detail = ctx.v2.view === 'detail'
  const sections = resolveFields(args, SECTIONS)
  const board = await collectBoard(ctx, row, { perColumn: detail && sections.includes('columns') ? 5 : 0 })
  const cloud = await (await cloudOf(ctx)).project(row.id, board.chains)
  const slug = row.slug
  const warnings = Object.entries(board.sources).filter(([, status]) => status !== 'ok').map(([name, status]) => `partial: ${name} unavailable (${status})`)
  const data: Row = {
    project: formatRef('project', slug), ...profileField(cloud.profile),
    specs: { total: board.total, columns: Object.fromEntries(board.columns.filter((column) => column.count > 0).map((column) => [column.status, column.count])) },
    rails: board.rails.map((rail) => railLine(ctx, rail, slug, detail, cloud)),
    ...(board.capacity !== null ? { capacity: board.capacity } : {}),
    chains: board.chains.filter((chain) => chain.standing !== 'done').map((chain) => chainLine(ctx, chain, slug, detail, cloud)),
  }
  if (detail && sections.includes('columns')) {
    data.top = Object.fromEntries(board.columns.filter((column) => column.top.length).map((column) => [column.status, column.top.map((spec) => ({ ref: formatRef('spec', String(spec.id), slug), title: spec.title, ...(spec.priority ? { priority: spec.priority } : {}) }))]))
  }
  const t = ctx.v2.t
  const working = board.rails.filter(isBuilding).length
  const stopped = board.rails.filter((rail) => rail.standing === 'stopped').length
  return result(data, {
    summary: t('overview.summary.project', {
      name: row.name, specs: board.total,
      columns: board.columns.filter((column) => column.count > 0).map((column) => `${specStatusWord(ctx.v2.lang, column.status)} ${column.count}`).join(', ') || '—',
      rails: board.rails.length, working,
      stopped: stopped ? t('overview.summary.project_stopped', { count: stopped }) : '',
      chains: (data.chains as Row[]).length ? t('overview.summary.project_chains', { count: (data.chains as Row[]).length }) : '',
    }),
    refs: { project: formatRef('project', slug) },
    ...(warnings.length ? { warnings } : {}),
    untrusted: untrusted('/data/top/*/*/title', '/data/rails/*/title', '/data/rails/*/step', '/data/rails/*/stopped/reason', '/data/rails/*/said', '/data/chains/*/name', '/data/chains/*/heldReason', '/data/chains/*/specs/*/title', ...cloudPointers(cloud, '/data/rails/*/hold/reason', '/data/chains/*/hold/reason')),
  })
}

// ── context ─────────────────────────────────────────────────────────────────

/** A planning briefing of one project: who it is, its cards, what is being built and its git state. */
async function contextOverview(ctx: V2CallContext, args: Row) {
  const row = ctx.v2.project(args)
  const detail = ctx.v2.view === 'detail'
  const limit = detail ? 10 : 5
  const base = `/projects/${encodeURIComponent(row.id)}`
  const slug = row.slug
  const repositories = getProjectRepositories(row)
  const [board, backlog, git] = await Promise.all([
    collectBoard(ctx, row),
    read<Row>(ctx, `${base}/tickets?${new URLSearchParams({ limit: String(limit) }).toString()}`),
    read<Row>(ctx, `${base}/git`),
  ])
  const cloud = await (await cloudOf(ctx)).project(row.id, board.chains)
  const unavailable = [...Object.entries(board.sources).filter(([, status]) => status !== 'ok').map(([name]) => name), ...(!backlog.ok ? ['backlog'] : []), ...(!git.ok ? ['git'] : [])]
  const tickets = backlog.ok ? rowsOf(backlog.value.tickets) : []
  const gitState = git.ok ? git.value : {}
  const data: Row = {
    project: formatRef('project', slug), ...profileField(cloud.profile),
    providers: row.providers,
    repositories: repositories.slice(0, limit).map((repository) => ({ id: repository.id, name: repository.name, ...(repository.isPrimary ? { primary: true } : {}) })),
    backlog: {
      total: backlog.ok ? backlog.value.total ?? tickets.length : null, statusCounts: backlog.ok ? backlog.value.statusCounts ?? null : null,
      recent: tickets.slice(0, limit).map((spec) => ({ ref: formatRef('spec', String(spec.id), slug), title: spec.title, status: spec.status })),
    },
    rails: board.rails.map((rail) => railLine(ctx, rail, slug, detail, cloud)),
    chains: board.chains.filter((chain) => chain.standing !== 'done').map((chain) => chainLine(ctx, chain, slug, false, cloud)),
    git: { branch: gitState.branch ?? null, dirty: gitState.dirty ?? null, worktrees: Array.isArray(gitState.worktrees) ? gitState.worktrees.length : null },
    ...(unavailable.length ? { unavailable } : {}),
    consistency: 'Live reads are not one snapshot: recheck what matters before changing it; unavailable does not mean empty.',
  }
  return result(data, {
    summary: ctx.v2.t('overview.summary.context', { name: row.name, specs: Number(record(data.backlog).total ?? 0), rails: board.rails.length, branch: String(gitState.branch ?? '—'), dirty: gitState.dirty === true ? ctx.v2.t('overview.summary.context_dirty') : '' }),
    refs: { project: formatRef('project', slug) },
    untrusted: untrusted('/data/backlog/recent/*/title', '/data/rails/*/title', '/data/rails/*/step', '/data/rails/*/stopped/reason', '/data/rails/*/said', '/data/chains/*/name', '/data/chains/*/heldReason', ...cloudPointers(cloud, '/data/rails/*/hold/reason', '/data/chains/*/hold/reason')),
  })
}

export const overviewTool = defineTool({
  name: 'specrails_overview',
  title: 'Overview',
  description: 'Start here. app: what waits for the person, Specs being built, spend, quotas; project: board, rails, chains; context: briefing.',
  owner: 'WP2',
  readOnly: true,
  alwaysLoad: true,
  fields: { project: F.project, view: F.view, fields: F.fields([...SECTIONS]), lang: F.lang },
  actions: {
    app: { tier: 'read', doc: 'App-wide: mood, counts, the most urgent items with their offers, the Specs being built alone and the delivered ones, spend today and reached limits, quota warnings, next calls. detail: longer lists with time and spend against each limit.', handler: (ctx) => appOverview(ctx) },
    project: { tier: 'read', doc: 'One project: cards by status, its rails (each Spec built alone: standing, step of its plan, proofs, the rule that stopped it) and its chains. detail fields: columns (newest cards).', handler: (ctx, args) => projectOverview(ctx, args) },
    context: { tier: 'read', doc: 'Planning briefing of one project: providers, repositories, backlog counts and recent cards, rails, chains, git.', handler: (ctx, args) => contextOverview(ctx, args) },
  },
})
