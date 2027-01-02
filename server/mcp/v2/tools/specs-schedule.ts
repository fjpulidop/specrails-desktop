/**
 * `specrails_specs(schedule)`: the Specs and the chains that start by themselves at an hour, and how last night went. Thin over
 * `/api/schedule`, which decides who goes and who does not; here it is asked for, and said in the words of the page. With
 * `options.computer` it is the one of another computer of the person, by the same routes through Cloud.
 */
import { V2ToolError, result } from '../core/envelope'
import { api } from '../core/loopback'
import { CONTROL_OPTIONS, optionsOf } from '../core/views'
import { shortHash } from '../core/canonical'
import type { ChoicePoint } from '../core/choices'
import type { DecisionStateInput } from '../core/decision-state'
import type { PreviewInput, V2ActionDef, V2CallContext } from '../core/registry'
import type { Ref } from '../core/refs'
import { asRecord, type Row } from '../core/text'
import { untrusted } from '../core/untrusted'
import { McpApiError } from '../../tools/types'
import { cloudName } from '../core/cloud'
import { addUp, callThere, countsWords, lastNightOf, listLine, listName, nameOf, offersThere, projectSchedule, readingOf, refOfWhat, rowLine, scheduleRef, viewOf, type GroupView, type ItemView, type Outcome, type PlanLeft, type Reading } from '../core/schedule'
import { phoneCard, phonePage, phoneSheet, type Start } from '../core/schedule-phone'
import { computerNamed } from './cloud-profiles'
import { itemScope } from './inbox'
import type { Scheduled, ScheduleChoices, ScheduleView } from '../../../modules/schedule'
import { joinList, sentences } from '../../../modules/schedule/words/put-together'
import { lackWords } from '../../../modules/schedule/words/said'
import { doneWords, limitWords, toldWords } from '../../../modules/schedule/words/told'
import { isTonight, lasted, phrase, when } from '../../../modules/schedule/words/when'

const MOST = 50, SHOWN = 10, NAMED = 8
/** What each operation takes in `options`, besides itself. */
const TAKES = {
  add: ['at', 'until', 'spendUsd', 'keepFree', 'engine', 'each', 'keepAwake'], set: ['at', 'until', 'spendUsd', 'keepFree', 'keepAwake', 'engine', 'each'], move: ['at', 'until', 'spendUsd', 'keepFree'],
  order: [], remove: [], now: [], go_on: [], check: [],
  // Of another computer only: what its page has buttons for. Here each one has its own tool.
  retry: [], settings: ['awake', 'atOnce'],
} as const
type Op = keyof typeof TAKES
const opOf = (args: Row): Op | null => { const { op } = optionsOf(args); return typeof op === 'string' && Object.hasOwn(TAKES, op) ? op as Op : null }
const isWhole = (args: Row): boolean => args.refs === undefined && args.ref !== undefined

// ── What is asked for ───────────────────────────────────────────────────

/** Changing it is the person's. The agent of a mission proposes it on a card, that they accept there. */
function opFor(ctx: V2CallContext, args: Row): Op {
  const op = opOf(args), t = ctx.v2.t
  if (!op) throw new V2ToolError('invalid_input', `options.op is one of ${Object.keys(TAKES).join(', ')}.`)
  if (ctx.firstPartyAgent === true && op !== 'check') throw new V2ToolError('unauthorized', t('schedule.error.card', { block: '```schedule-plan' }))
  const takes: readonly string[] = TAKES[op], odd = Object.keys(optionsOf(args)).find(name => name !== 'op' && name !== 'computer' && !takes.includes(name) && !(CONTROL_OPTIONS as readonly string[]).includes(name))
  // An amount with its name misspelt would be a night without a limit.
  if (odd) throw new V2ToolError('invalid_input', t('schedule.error.option', { said: odd, takes: takes.join(', ') || '–' }))
  return op
}
interface Named { projectId: string; what: Scheduled; ref: Ref }
function namedIn(ctx: V2CallContext, args: Row): Named[] {
  const refs = Array.isArray(args.refs) ? args.refs : []
  if (!refs.length) throw new V2ToolError('invalid_input', ctx.v2.t('schedule.error.which'))
  if (refs.length > MOST) throw new V2ToolError('invalid_input', ctx.v2.t('schedule.error.many', { max: MOST }))
  return refs.map(ref => {
    const target = ctx.v2.target({ project: args.project, ref: typeof ref === 'string' ? ref.replace(/^#/, '') : ref }, 'spec', ['spec', 'chain'])
    return { projectId: target.project!.id, what: target.kind === 'chain' ? { chain: target.id } : { spec: Number(target.id) }, ref: target.ref }
  })
}
const listIdOf = (ctx: V2CallContext, args: Row): string => ctx.v2.target({ ref: args.ref }, 'schedule', ['schedule']).id
const groupOf = (ctx: V2CallContext, { view }: Reading, id: string): GroupView => view.groups.find(group => group.id === id) ?? noList(ctx)
const noList = (ctx: V2CallContext): never => { throw new V2ToolError('not_found', ctx.v2.t('schedule.error.no_list'), { next: [{ tool: 'specrails_specs', args: { action: 'schedule' }, why: 'The lists there are.' }] }) }
const isIt = (item: ItemView, { projectId, what }: Named): boolean =>
  item.project.id === projectId && ('chain' in what ? 'chain' in item.what && item.what.chain === what.chain : item.specs.some(({ id }) => id === what.spec))
const isWaiting = ({ state, waits, heldAt }: ItemView): boolean => state === 'waiting' || !!waits || !!heldAt
/** The rows that are named: where they wait now, or where they did not start the last time. A list names all of its own that wait. */
function rowsFor(ctx: V2CallContext, args: Row, reading: Reading, pick: (item: ItemView) => boolean = isWaiting): ItemView[] {
  if (isWhole(args)) return groupOf(ctx, reading, listIdOf(ctx, args)).items.filter(pick)
  const named = namedIn(ctx, args), found = named.map(one => reading.view.groups.flatMap(({ items }) => items).find(item => isIt(item, one) && pick(item)))
  const without = named.filter((_, index) => !found[index])
  if (without.length) throw new V2ToolError('not_found', ctx.v2.t('schedule.error.not_in_list', { specs: without.map(({ ref }) => ref).join(', ') }))
  return [...new Set(found as ItemView[])]
}
/** The hours in words, as the schedule reads them, and the limits that were said. */
function planOf(args: Row): Row {
  const { at, until, spendUsd, keepFree, keepAwake } = optionsOf(args)
  return { ...(at !== undefined || until !== undefined ? { said: { ...(at === undefined ? {} : { at }), ...(until === undefined ? {} : { until }) } } : {}), ...(spendUsd === undefined ? {} : { spendUsd }), ...(keepFree === undefined ? {} : { keepFree }), ...(keepAwake === true ? { awakeFromNow: true } : {}) }
}
function buildOf(args: Row): Row {
  const { engine, each } = optionsOf(args), { minutes, spendUsd } = asRecord(each)
  if (each !== undefined && (minutes === undefined || spendUsd === undefined)) throw new V2ToolError('invalid_input', 'options.each takes minutes and spendUsd together; null is no limit.')
  return { ...(engine === undefined ? {} : { engine }), ...(each === undefined ? {} : { budget: { minutes, spendUsd } }) }
}

// ── Which computer ──────────────────────────────────────────────────────

/** Another computer of the person. `view`: its schedule as it was told in this call. */
interface There { id: string; name: string; view?: ScheduleView }
/** It looks at what is asked of it, does it and answers. */
const THERE = { timeoutMs: 150_000 }
/** The refusals that are of the way there, and not of the schedule, with their words (`schedule.there.*`). */
const NO_ANSWER = { 'there-off': 'off', 'there-older': 'older', earlier_version: 'older', 'there-silent': 'silent', 'there-refused': 'refused', not_compared: 'refused', offline: 'offline', 'not-shared': 'notShared' } as const
const text = (value: unknown): string | null => typeof value === 'string' && value ? value : null
const isElsewhere = (args: Row): boolean => { const { computer } = optionsOf(args); return computer !== undefined && computer !== null }
const places = new WeakMap<V2CallContext, Map<string, Promise<There | null>>>()
/** The one of `options.computer`, found once in a call. Null: this one. */
function thereOf(ctx: V2CallContext, args: Row): Promise<There | null> {
  if (!isElsewhere(args)) return Promise.resolve(null)
  const { computer } = optionsOf(args), known = places.get(ctx) ?? new Map<string, Promise<There | null>>(), key = JSON.stringify(computer), found = known.get(key) ?? computerNamed(ctx, computer)
  places.set(ctx, known.set(key, found))
  return found
}

// ── The schedule ────────────────────────────────────────────────────────

/** `filter.project`: only what there is of those projects, as for a phone that does not see the others. Undefined: all. */
function onlyOf(ctx: V2CallContext, args: Row): string[] | undefined {
  const { project } = asRecord(args.filter), named = project === undefined ? [] : Array.isArray(project) ? project : [project]
  if (project !== undefined && isElsewhere(args)) throw new V2ToolError('invalid_input', 'filter.project is for this computer; of another one, every project that both have is read.')
  return project === undefined ? undefined : named.map(name => ctx.v2.project({ project: name }).id)
}
const queryOf = (ctx: V2CallContext, args: Row): string => { const only = onlyOf(ctx, args); return only ? `?${new URLSearchParams({ projects: only.join(',') })}` : '' }
async function read(ctx: V2CallContext, args: Row): Promise<Reading> {
  const there = await thereOf(ctx, args), view = there?.view ?? viewOf(there ? await ask(ctx, args, 'GET', queryOf(ctx, args)) : await api(ctx, 'GET', `/schedule${queryOf(ctx, args)}`))
  if (there) there.view = view
  return readingOf(view, ctx.v2.t, ctx.v2.lang, itemScope(ctx).slugOf, there?.name)
}
const choicesOf = async (ctx: V2CallContext, args: Row): Promise<ScheduleChoices> => await ask(ctx, args, 'GET', `/choices${queryOf(ctx, args)}`) as unknown as ScheduleChoices
/** What a change comes to, without what is of a project that is not seen. */
function seenOf<Of extends Outcome>(ctx: V2CallContext, args: Row, outcome: Of): Of {
  const only = onlyOf(ctx, args), seen = <One extends { projectId: string }>(all: One[]): One[] => only ? all.filter(({ projectId }) => only.includes(projectId)) : all
  return { ...outcome, goes: seen(outcome.goes), not: seen(outcome.not), already: seen(outcome.already) }
}
/** The refusals of the schedule, in the words of the page. */
const ask = (ctx: V2CallContext, args: Row, method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, body?: unknown): Promise<Row> => inItsWords(ctx, args, async () => {
  const there = await thereOf(ctx, args)
  if (!there) return api(ctx, method, `/schedule${path}`, body)
  const { answer, view } = await api(ctx, method, `/cloud/computers/${encodeURIComponent(there.id)}/schedule${path}`, body, THERE)
  // What changes something brings how everything is there: nobody asks again. What it was before does not serve any more.
  if (method !== 'GET' && path !== '/preview') there.view = view ? viewOf(view) : undefined
  return asRecord(answer)
})
async function inItsWords(ctx: V2CallContext, args: Row, does: () => Promise<Row>): Promise<Row> {
  try { return await does() } catch (error) {
    const t = ctx.v2.t, from = error instanceof V2ToolError ? error.cause : error, { code, about, computer } = from instanceof McpApiError ? asRecord(from.data) : {}, { at, until } = optionsOf(args)
    const silent = NO_ANSWER[code as keyof typeof NO_ANSWER]
    if (silent) {
      const name = (await thereOf(ctx, args).catch(() => null))?.name ?? cloudName(text(asRecord(computer).name), ''), seen = { tool: 'specrails_specs', args: { action: 'schedule', options: { computer: name } }, why: t('schedule.there.silent', { computer: name }) }
      // Nobody here knows whether it was done: it is looked at before it is asked for again.
      throw new V2ToolError('conflict', t(`schedule.there.${silent}`, { computer: name }), { retryable: silent === 'off' || silent === 'offline', ...(silent === 'silent' ? { next: [seen] } : {}) })
    }
    switch (code) {
      case 'unreadable': throw new V2ToolError('invalid_input', t('schedule.error.when', { said: String(at === undefined ? until : at) }))
      case 'bad-hour': throw new V2ToolError('invalid_input', t('schedule.error.past'))
      case 'bad-end': throw new V2ToolError('invalid_input', `${t('schedule.dialog.limitBefore')} ${t('schedule.error.far')}`)
      case 'too-many': throw new V2ToolError('conflict', t('schedule.error.tooMany'))
      case 'already-begun': throw new V2ToolError('conflict', t('schedule.error.started'))
      case 'changed': throw new V2ToolError('stale', t('schedule.error.changed'))
      case 'over': case 'unknown-group': case 'unknown-item': return noList(ctx)
      case 'not-ready': {
        const scope = itemScope(ctx), which = (Array.isArray(about) ? about : []).map(one => { const { projectId, what, why } = asRecord(one); return `${refOfWhat(scope.slugOf(String(projectId)), what as Scheduled)} (${whyWords(ctx, String(why))})` })
        throw new V2ToolError('conflict', t('schedule.error.none', { specs: which.join(', ') }))
      }
      default: throw error
    }
  }
}
const whyWords = (ctx: V2CallContext, why: string, more: { when?: string; computer?: string } = {}): string => why === 'needsYou' ? ctx.v2.t('core.status.needs_you') : ctx.v2.t(`schedule.dialog.why.${why}`, { when: more.when ?? '', computer: more.computer ?? '' }).replace(/[:：]?\s*$/, '')

/** What a change comes to, asked of the same place that does it. */
async function comesTo(ctx: V2CallContext, args: Row, op: Op, reading: Reading): Promise<Outcome> {
  const { engine } = buildOf(args)
  const act = op === 'add' ? { items: namedIn(ctx, args).map(({ projectId, what }) => ({ projectId, what })), ...(args.ref === undefined ? {} : { groupId: listIdOf(ctx, args) }), ...(engine ? { engine } : {}), ...planOf(args) }
    : op === 'set' ? { groupId: listIdOf(ctx, args), ...planOf(args) } : { ids: rowsFor(ctx, args, reading).map(({ id }) => id), ...(op === 'move' ? planOf(args) : {}) }
  return seenOf(ctx, args, await ask(ctx, args, 'POST', '/preview', { do: { add: 'add', set: 'change', move: 'move', now: 'launch', remove: 'remove' }[op as 'add'], ...act }) as unknown as Outcome)
}

// ── The yes ─────────────────────────────────────────────────────────────

const countOf = (goes: Outcome['goes']): number => goes.reduce((sum, { count }) => sum + count, 0)
function few(names: string[], ctx: V2CallContext): string {
  return names.length > NAMED ? ctx.v2.t('cloud.notice.and_more', { names: names.slice(0, NAMED).join(', '), more: names.length - NAMED }) : joinList(names, ctx.v2.lang)
}
/** All that their yes means, in the words of the dialog: how many, when, which, until when, with how much, and what needs them or stays out. */
function effectOf(ctx: V2CallContext, args: Row, op: Op, outcome: Outcome, reading: Reading, plans: PlanLeft[]): string {
  const { words, view, slugOf } = reading, { s, clock, language } = words, t = ctx.v2.t, { goes, not, others } = outcome, count = countOf(goes), startsAt = Date.parse(outcome.startsAt), endsAt = Date.parse(outcome.endsAt)
  const isOneProject = new Set([...goes, ...not].map(({ projectId }) => projectId)).size < 2, names = goes.map(one => nameOf(one, slugOf, isOneProject)), which = names.length ? s(names.length === 1 ? 'confirm.which_one' : 'confirm.which', { specs: few(names, ctx) }) : ''
  const agents = new Set(goes.map(({ agent }) => agent)), limits = { endsAt, spendUsd: outcome.spendUsd, keepFree: outcome.keepFree, startsAt, plans: plans.filter(({ agent }) => !goes.length || agents.has(agent)) }
  const out = not.length ? s('confirm.not_in', { specs: few(not.map(one => `${nameOf(one, slugOf, isOneProject)} (${whyWords(ctx, one.why, { computer: one.detail, when: one.at ? when(clock, Date.parse(one.at)) : '' })})`), ctx) }) : ''
  if (op === 'remove') return sentences([which, s(outcome.running ? 'removeAll.bodyRunning' : 'removeAll.body')], language)
  if (op === 'now') {
    const first = rowsFor(ctx, args, reading)[0], from = view.groups.find(({ items }) => items.some(({ id }) => id === first?.id)), ahead = from && Date.parse(from.startsAt) > clock.now ? Date.parse(from.startsAt) : null, staying = not.filter(({ why }) => why === 'needsYou').length
    const atOnce = s('dialog.told.atOnce', { count: Math.min(view.places.most, goes.length) })
    return sentences([ahead ? s('launchNow.body', { count, atOnce, until: phrase(clock, 'until', ahead) }) : s('launchNow.bodyLate', { count, atOnce }), which, ...limitWords({ ...limits, startsAt: clock.now, count }, words), staying ? s('launchNow.notReady', { count: staying }) : ''], language)
  }
  if (op === 'set') return toldWords({ ...limits, count: Math.max(1, others), rows: Math.max(1, others), most: view.places.most }, words)
  const lacking = goes.filter(({ lacks }) => lacks.some(({ person }) => person)), { engine, each } = optionsOf(args), { minutes } = asRecord(each), agent = goes[0]?.agent
  const builds = engine && agent ? t('schedule.confirm.built_by', { agent }) : '', takes = each === undefined ? '' : typeof minutes === 'number' ? t('schedule.confirm.each_time', { time: lasted(clock, minutes * 60_000) }) : t('schedule.confirm.each_no_time')
  const needs = !lacking.length ? '' : lacking.length === 1
    ? s('confirm.needs_you_one', { spec: nameOf(lacking[0]!, slugOf, isOneProject), reason: lackWords(lacking[0]!.lacks.find(({ person }) => person)!, isTonight(clock, startsAt), words, outcome.endsAt) })
    : s('confirm.needs_you_other', { count: lacking.length, specs: few(lacking.map(one => nameOf(one, slugOf, isOneProject)), ctx) })
  return sentences([toldWords({ ...limits, count, rows: goes.length, others, most: view.places.most, which }, words), builds, takes, needs, out], language)
}
/** Nothing new would be done: no yes is asked for. */
async function preview(ctx: V2CallContext, args: Row): Promise<PreviewInput> {
  const op = opFor(ctx, args), reading = await read(ctx, args)
  if (op === 'go_on') {
    const group = groupOf(ctx, reading, listIdOf(ctx, args)), left = group.items.filter(isWaiting).length
    return { effect: sentences([ctx.v2.t('schedule.choice.go_on'), ...limitWords({ count: Math.max(1, left), endsAt: Date.parse(group.endsAt), spendUsd: group.spendUsd, keepFree: group.keepFree, startsAt: reading.words.clock.now }, reading.words)], ctx.v2.lang), whole: true, refs: [scheduleRef(group.id)], version: shortHash([group.id, group.hold, left]) }
  }
  // Together: each one asked of another computer takes its seconds.
  const [outcome, { plans }] = await Promise.all([comesTo(ctx, args, op, reading), op === 'remove' ? { plans: [] } : choicesOf(ctx, args)])
  const nothing = (op === 'set' && !outcome.letsMore) || ((op === 'add' || op === 'move') && !outcome.goes.length)
  return { effect: effectOf(ctx, args, op, outcome, reading, plans), whole: true, refs: outcome.goes.map(({ projectId, what }) => refOfWhat(reading.slugOf(projectId), what)), version: outcome.seen, ...(nothing ? { nothingToAsk: true } : {}) }
}

/** The same yes and the same answer for what the agent of a mission proposed on a card (`specrails_missions(card_decide)`). */
export async function whatItLeaves(ctx: V2CallContext, outcome: Outcome, args: Row = {}): Promise<{ effect: string; card: Row }> {
  const where = computerIn(args), [reading, choices] = await Promise.all([read(ctx, where), choicesOf(ctx, where)])
  return { effect: effectOf(ctx, args, 'add', outcome, reading, choices.plans), card: phoneCard(outcome, choices, one => reasonOf(ctx, reading.words, one), reading) }
}
/** What was proposed, changed by the person: as they would leave it themself. */
export const changedPlan = {
  preview: async (ctx: V2CallContext, args: Row): Promise<{ effect: string; card: Row; seen: string }> => { opFor(ctx, args); const outcome = await comesTo(ctx, args, 'add', await read(ctx, computerIn(args))); return { ...await whatItLeaves(ctx, outcome, args), seen: outcome.seen } },
  async apply(ctx: V2CallContext, args: Row): Promise<{ groupId: string; startsAt: string; goes: Outcome['goes']; computer?: { id: string; name: string } }> {
    opFor(ctx, args)
    const there = await thereOf(ctx, args), done = await ask(ctx, args, 'POST', '/items', { items: namedIn(ctx, args).map(({ projectId, what }) => ({ projectId, what })), ...planOf(args) }) as unknown as { groupId: string; startsAt: string; goes: Outcome['goes'] }
    return { ...done, ...(there ? { computer: { id: there.id, name: there.name } } : {}) }
  },
}
/** Once it is done, by the clock of the schedule, as what was asked. */
export const scheduledAs = async (ctx: V2CallContext, { goes }: Pick<Outcome, 'goes'>, startsAt: string, args: Row = {}): Promise<string> => doneWords(countOf(goes), Date.parse(startsAt), (await read(ctx, computerIn(args))).words)
export const schedulePlanCall = (ctx: V2CallContext, does: (waits: typeof THERE) => Promise<unknown>): Promise<Row> => inItsWords(ctx, {}, async () => asRecord(await does(THERE)))
/** Of a call, only in which computer it is. */
const computerIn = (args: Row): Row => isElsewhere(args) ? { options: { computer: optionsOf(args).computer } } : {}

/** Without an hour, the person picks: the lists that are ahead, tonight, tomorrow, or one they write. */
async function point(ctx: V2CallContext, args: Row): Promise<ChoicePoint | null> {
  const op = opOf(args)
  if ((op !== 'add' && op !== 'move') || args.ref !== undefined && op === 'add') return null
  opFor(ctx, args)
  const reading = await read(ctx, args), { words, view } = reading, ahead = view.groups.filter(({ moment }) => moment === 'ahead').slice(0, 2)
  const at = (said: string): { tool: string; args: Row } => ({ tool: 'specrails_specs', args: { ...args, options: { ...optionsOf(args), at: said } } })
  const choices = ahead.map(group => ({ id: group.id, label: listName(group, words), effect: countsWords(group.counts, group, words), call: at(group.startsAt) }))
  // What each word comes to is asked of the schedule, which is who reads it.
  for (const said of ['tonight', 'tomorrow']) {
    const outcome = await comesTo(ctx, { ...args, options: { ...optionsOf(args), at: said } }, op, reading)
    if (!choices.some(({ id }) => id === outcome.groupId)) choices.push({ id: said, label: listName(outcome, words), effect: '', call: at(said) })
  }
  return { question: words.s('ask.when'), choices: choices.map((choice, index) => ({ ...choice, effect: choice.effect || undefined, ...(index === 0 ? { recommended: true } : {}) })), other: { call: { tool: 'specrails_specs', args }, field: 'options.at', title: words.s('ask.when_other') } }
}

// ── Answers ─────────────────────────────────────────────────────────────

const UNTRUSTED = untrusted('/data/lists/*/items/*/title', '/data/lists/*/items/*/why', '/data/lists/*/items/*/needs/*/text', '/data/lists/*/items/*/specs/*/title', '/data/lastNight/lists/*/items/*/title', '/data/lastNight/lists/*/items/*/why', '/data/atWork/*/title', '/data/notIncluded/*/title', '/data/ready/*/title', '/data/notYet/*/title', '/data/list/items/*/title', '/data/list/items/*/why', '/data/list/items/*/needs/*/text', '/data/list/items/*/specs/*/title', '/summary')
const lineFor = (ctx: V2CallContext, group: GroupView, reading: Reading, most = SHOWN): Row => listLine(group, reading, ctx.v2.t, most)
const summaryOf = (group: GroupView, { words }: Reading): string => words.s('summary.line', { when: listName(group, words), counts: countsWords(group.counts, group, words) })

const reasonOf = (ctx: V2CallContext, { clock }: Reading['words'], { why, detail, at }: { why: string; detail?: string; at?: string }): string => whyWords(ctx, why, { computer: detail, when: at ? when(clock, Date.parse(at)) : '' })
const stateIn = (ctx: V2CallContext, reading: Reading) => (input: DecisionStateInput): unknown => ctx.v2.state({ ...input, offers: offersThere(reading, input.offers, ctx.v2.t) })
/** Which computer an answer is of, when it is another one. */
const inIt = ({ computer }: Reading): Row => computer ? { computer } : {}
/** The screen of the Companion, or what its sheet offers: the lists that are ahead, tonight and tomorrow, as the schedule itself reads those words. */
async function forPhone(ctx: V2CallContext, args: Row, reading: Reading, isPage: boolean): Promise<unknown> {
  const with_ = { reading, t: ctx.v2.t, state: stateIn(ctx, reading) }
  if (isPage) return result(phonePage(with_), { bounded: true, untrusted: untrusted('/data/lists/*/rows/*/title', '/data/lists/*/rows/*/why', '/data/now/rows/*/title', '/data/last/rows/*/title', '/data/last/rows/*/why') })
  const choices = await choicesOf(ctx, args), [first] = choices.projects.flatMap(({ id, items }) => items.map(({ what }) => refOfWhat(reading.slugOf(id), what)))
  const starts: Start[] = reading.view.groups.filter(({ moment }) => moment !== 'over').map(group => ({ at: group.startsAt, group, ...group }))
  if (first) for (const at of ['tonight', 'tomorrow']) {
    const outcome = await comesTo(ctx, { ...args, refs: [first], options: { op: 'add', at } }, 'add', reading)
    if (!starts.some(({ group }) => group?.id === outcome.groupId)) starts.push({ ...outcome, at })
  }
  return result(phoneSheet(choices, starts.sort((a, b) => a.startsAt.localeCompare(b.startsAt)), one => reasonOf(ctx, reading.words, one), with_), { bounded: true, untrusted: untrusted('/data/ready/*/title', '/data/notYet/*/title') })
}

async function readAll(ctx: V2CallContext, args: Row): Promise<unknown> {
  const reading = await read(ctx, args), { view, words, slugOf } = reading, t = ctx.v2.t, { view: shape } = optionsOf(args)
  if (shape === 'mobile' || shape === 'mobile_new') return forPhone(ctx, args, reading, shape === 'mobile')
  if (shape !== undefined) throw new V2ToolError('invalid_input', 'options.view is mobile or mobile_new.')
  if (args.ref !== undefined) {
    const group = groupOf(ctx, reading, listIdOf(ctx, args)), projected = projectSchedule(group, words)
    return result({ ...inIt(reading), list: { ...lineFor(ctx, group, reading, MOST), state: stateIn(ctx, reading)({ status: projected.status, hold: projected.hold ?? null, offers: projected.offers, recommended: projected.recommended ?? null, versionFacts: { id: group.id, c: group.counts, h: group.hold?.code ?? null, e: group.endsAt } }) } },
      { summary: summaryOf(group, reading), refs: { schedule: scheduleRef(group.id) }, untrusted: UNTRUSTED })
  }
  const lists = view.groups.filter(({ moment }) => moment !== 'over'), night = lastNightOf(view), old = view.groups.filter(group => group.moment === 'over' && !night.includes(group)), isDetail = ctx.v2.view === 'detail'
  const counts = addUp(night), choices = isDetail ? await choicesOf(ctx, args) : null, { awake } = view, isAwakeWrong = lists.length > 0 && ['battery', 'cannot', 'off'].includes(awake)
  const last = night.length ? words.s('summary.line', { when: words.s('notice.summary.night'), counts: countsWords(counts, null, words) }) : ''
  return result({
    ...inIt(reading), places: view.places, atWork: view.byHand.map(item => rowLine(item, null, reading, t)), lists: lists.map(group => lineFor(ctx, group, reading)),
    lastNight: night.length ? { counts: Object.fromEntries(Object.entries(counts).filter(([, count]) => count)), lists: night.map(group => lineFor(ctx, group, reading)) } : null,
    ...(choices ? {
      earlier: old.map(group => ({ ref: scheduleRef(group.id), when: listName(group, words), counts: countsWords(group.counts, group, words) })),
      ready: choices.projects.flatMap(({ id, items }) => items.map(({ what, title, count, agent }) => ({ ref: refOfWhat(slugOf(id), what), title, agent, ...(count > 1 ? { specs: count } : {}) }))),
      notYet: choices.notYet.map(one => ({ ref: refOfWhat(slugOf(one.projectId), one.what), title: one.title, why: one.why, text: reasonOf(ctx, words, one) })),
      plans: choices.plans,
    } : {}),
    ...(isAwakeWrong && awake === 'off' ? { next: [{ ...(reading.computer ? { tool: 'specrails_specs', args: { action: 'schedule', options: { op: 'settings', computer: reading.computer, awake: true } } } : { tool: 'specrails_settings', args: { action: 'set', section: 'app', values: { keepAwake: 'runs' } } }), why: words.s('awake.off') }] } : {}),
  }, {
    summary: sentences([last, ...lists.map(group => summaryOf(group, reading))], ctx.v2.lang) || words.s('summary.empty'), untrusted: UNTRUSTED,
    ...(isAwakeWrong ? { warnings: [words.s(`awake.${awake}`)] } : {}),
  })
}
const notIncluded = (ctx: V2CallContext, { not }: Outcome, { slugOf, words }: Reading): Row[] => not.map(one => ({ ref: refOfWhat(slugOf(one.projectId), one.what), title: one.title, why: one.why, text: reasonOf(ctx, words, one) }))

async function act(ctx: V2CallContext, args: Row): Promise<unknown> {
  const op = opFor(ctx, args), before = await read(ctx, args), { s } = before.words, t = ctx.v2.t
  /** The list as it is once it is done. */
  const done = async (groupId: string, summary: string, outcome?: Outcome, more: { next?: unknown[] } = {}): Promise<unknown> => {
    const after = await read(ctx, args), group = after.view.groups.find(({ id }) => id === groupId), out = outcome ? notIncluded(ctx, outcome, after) : [], other = out.filter(({ why }) => why === 'scheduled').map(({ ref }) => ref)
    const next = [...more.next ?? [], ...(op === 'add' && other.length ? [{ tool: 'specrails_specs', args: { action: 'schedule', refs: other, options: { op: 'move', at: optionsOf(args).at ?? group?.startsAt } }, why: t('schedule.offer.move') }] : [])].map(one => callThere(after, one as { tool: string; args: Row }))
    return result({ ...inIt(after), list: group ? lineFor(ctx, group, after) : null, ...(out.length ? { notIncluded: out } : {}), ...(next.length ? { next } : {}) }, { summary, ...(group ? { refs: { schedule: scheduleRef(group.id) } } : {}), untrusted: UNTRUSTED })
  }
  if (op === 'check') return check(ctx, args, before)
  if (op === 'settings' || op === 'retry') {
    if (!before.computer) throw new V2ToolError('invalid_input', `op "${op}" is for another computer (options.computer). Of this one: ${op === 'retry' ? 'specrails_specs(record), options.op "retry"' : 'specrails_settings(set), section "app"'}.`)
    if (op === 'retry') {
      for (const { projectId, what } of namedIn(ctx, args)) if ('spec' in what) await ask(ctx, args, 'POST', '/retry', { projectId, spec: what.spec })
      return result({ ...inIt(before) }, { summary: t('specs.summary.retrying') })
    }
    const { awake, atOnce } = optionsOf(args), change = { ...(awake === true ? { keepAwake: 'runs' } : {}), ...(atOnce === undefined ? {} : { railCapacity: atOnce }) }
    if (!Object.keys(change).length || (awake !== undefined && awake !== true)) throw new V2ToolError('invalid_input', t('schedule.error.option', { said: '–', takes: 'awake: true, atOnce' }))
    await ask(ctx, args, 'PUT', '/settings', change)
    const after = await read(ctx, args)
    return result({ ...inIt(after), places: after.view.places, awake: after.view.awake }, { summary: s('toast.saved') })
  }
  if (op === 'order') {
    const group = groupOf(ctx, before, listIdOf(ctx, args)), first = rowsFor(ctx, { ...args, ref: undefined }, before, item => item.state === 'waiting' && group.items.includes(item)).map(({ id }) => id), rest = group.items.filter(({ id, state }) => state === 'waiting' && !first.includes(id)).map(({ id }) => id)
    await ask(ctx, args, 'PATCH', `/groups/${encodeURIComponent(group.id)}`, { order: [...first, ...rest] })
    return done(group.id, s('summary.ordered'))
  }
  if (op === 'go_on') { const id = listIdOf(ctx, args); groupOf(ctx, before, id); await ask(ctx, args, 'POST', `/groups/${encodeURIComponent(id)}/go-on`); return done(id, s('toast.goesOn', { count: 2 })) }
  if (op === 'set' && !isWhole(args)) {
    const rows = rowsFor(ctx, args, before), build = buildOf(args)
    if (!Object.keys(build).length) throw new V2ToolError('invalid_input', t('schedule.error.option', { said: '–', takes: 'engine, each' }))
    await ask(ctx, args, 'PATCH', '/items', { ids: rows.map(({ id }) => id), ...build })
    return done(before.view.groups.find(({ items }) => items.includes(rows[0]!))?.id ?? '', s('toast.saved'))
  }
  if (op === 'set') {
    const group = groupOf(ctx, before, listIdOf(ctx, args)), plan = planOf(args)
    if (typeof plan.spendUsd === 'number' && plan.spendUsd > 0 && plan.spendUsd <= group.spentUsd) throw new V2ToolError('invalid_input', s('dialog.spendBelow', { spent: `${group.spentUsd.toFixed(2)} US$` }))
    await ask(ctx, args, 'PATCH', `/groups/${encodeURIComponent(group.id)}`, plan)
    return done(group.id, s('toast.saved'))
  }
  const ids = op === 'add' ? [] : rowsFor(ctx, args, before, op === 'remove' ? ({ state, waits }) => state === 'waiting' || !!waits && state === 'missed' : isWaiting).map(({ id }) => id)
  if (op !== 'add' && !ids.length) return noList(ctx)
  const body = op === 'add' ? { items: namedIn(ctx, args).map(({ projectId, what }) => ({ projectId, what })), ...(args.ref === undefined ? {} : { groupId: listIdOf(ctx, args) }), ...planOf(args), ...buildOf(args) } : { ids, ...(op === 'move' ? planOf(args) : {}) }
  const outcome = seenOf(ctx, args, await ask(ctx, args, 'POST', { add: '/items', move: '/items/move', remove: '/items/remove', now: '/items/launch' }[op as 'add'], body) as unknown as Outcome & { groupId: string }), count = countOf(outcome.goes), startsAt = Date.parse(outcome.startsAt)
  if (op === 'remove') {
    const refs = outcome.goes.map(({ projectId, what }) => refOfWhat(before.slugOf(projectId), what))
    return done(outcome.groupId, s('toast.removed', { count }), undefined, { next: [{ tool: 'specrails_specs', args: { action: 'schedule', ref: scheduleRef(outcome.groupId), refs, options: { op: 'add' } }, why: t('schedule.undo') }] })
  }
  const already = outcome.already.map(one => nameOf(one, before.slugOf, true))
  const said = !outcome.goes.length ? s('summary.already', { specs: few(already, ctx) }) : op === 'now' ? s('toast.launched', { count }) : op === 'move' && startsAt > before.words.clock.now ? s('summary.moved', { count, when: when(before.words.clock, startsAt) }) : doneWords(count, startsAt, before.words)
  return done(outcome.groupId, said, outcome)
}
/** Looks again now. Of one without an hour, what it lacks to be launched by hand. */
async function check(ctx: V2CallContext, args: Row, reading: Reading): Promise<unknown> {
  const named = isWhole(args) ? [] : namedIn(ctx, args), all = reading.view.groups.flatMap(({ items }) => items).filter(({ state }) => state === 'waiting')
  const rows = isWhole(args) ? rowsFor(ctx, args, reading, ({ state }) => state === 'waiting') : all.filter(item => named.some(one => isIt(item, one))), loose = named.filter(one => !rows.some(item => isIt(item, one)))
  if (rows.length) await ask(ctx, args, 'POST', '/items/look', { ids: rows.map(({ id }) => id) })
  const after = await read(ctx, args), seen = new Set(rows.map(({ id }) => id))
  const checked = after.view.groups.flatMap(group => group.items.filter(({ id }) => seen.has(id)).map(item => rowLine(item, group, after, ctx.v2.t)))
  for (const { projectId, what, ref } of loose) {
    const { lacks } = await ask(ctx, args, 'GET', `/look?${new URLSearchParams({ projectId, ...('spec' in what ? { spec: String(what.spec) } : what) })}`) as unknown as { lacks: ItemView['lacks'] }
    checked.push({ ref, needs: lacks.map(lack => ({ code: lack.code, person: lack.person, text: lack.code === 'fetch' ? after.words.s('note.fetch_now', { repository: lack.repository ?? lack.detail }) : lackWords(lack, false, after.words), ...(lack.command ? { command: lack.command } : {}) })) })
  }
  const missing = checked.filter(({ needs }) => Array.isArray(needs) && needs.some(need => asRecord(need).person === true)).length
  return result({ checked }, { summary: missing ? after.words.s('sum.needsYou', { count: missing }) : after.words.s('sum.ready', { count: checked.length }), untrusted: untrusted('/data/checked/*/title', '/data/checked/*/needs/*/text', '/data/checked/*/specs/*/title') })
}

const DOC = `Specs and chains that start by themselves at an hour, on this computer, or on another one of the person with options.computer (its name or id: in every read and every op, also with a ref schedule:<id> of it; each call is asked of it through Cloud and takes some seconds; it has to be on, with Specrails open; no filter.project), alone on a rail; of any project. No op: what works now, the lists ahead (what is ready, what needs the person) and how last night went; ref schedule:<id> reads one list whole; filter.project (one or several) only what is of those; view detail adds earlier nights, what can have an hour (ready) and what cannot yet and why (notYet). To change it pass options.op; changes are the person's, and the agent of a mission cannot make them here: it proposes them on a card. add (refs: specs and chains, in the order they start; options.at tonight|tomorrow|HH:MM|YYYY-MM-DDTHH:MM in the hour of the computer where they start, left out: the person picks; or ref, that list; options.until, nothing starts after it; options.keepFree, the percent of the person's plan that stays free, null for none; options.spendUsd, dollars all of them together, null for none; options.engine {provider, model?, effort?} and options.each {minutes, spendUsd}, for each of them; options.keepAwake true, for later than tomorrow; one that has an hour already keeps it: move changes it); set (ref: options.at, until, keepFree, spendUsd, keepAwake; or refs: options.engine, each); move (refs, or ref for all that waits in it; options.at); order (ref, refs: those go first); remove (refs, or ref for the whole list; the Specs stay saved); now (refs or ref: without waiting for the hour); go_on (ref, once two in a row stopped for the same reason); check (ref or refs: looks again at what was missing; of one without an hour, what is missing to launch it now); of another computer only, settings (options.awake true: it stays awake while something works or waits; options.atOnce: how many work at once) and retry (refs: Specs at work there that wait for their agent or the network are tried now). What is given an hour on another computer leaves the list that it had here. What is left out is what the person chose last. add, move, now, go_on, taking off a whole list and a set that lets more happen are always confirmed.`

/** Beside the others of `specrails_specs`. */
export const scheduleActions = (): { schedule: V2ActionDef } => ({
  schedule: {
    tier: args => { const op = opOf(args); return optionsOf(args).op === undefined ? 'read' : op === 'order' || op === 'remove' || op === 'check' || op === 'settings' ? 'write' : 'ai-spawn' },
    // One cheap Spec that starts while nobody looks is not a small thing: what lets something begin always has their yes.
    confirm: args => { const op = opOf(args); return op === 'add' || op === 'move' || op === 'now' || op === 'go_on' || ((op === 'remove' || op === 'set') && isWhole(args)) ? 'risky' : null },
    choose: { fields: ['options.at'], point }, preview,
    handler: (ctx, args) => optionsOf(args).op === undefined ? readAll(ctx, args) : act(ctx, args),
    doc: DOC,
  },
})
