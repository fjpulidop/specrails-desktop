/**
 * What is scheduled as the screen of a phone shows it (`specrails_specs(schedule)`, `options.view: "mobile"`), and what its sheet
 * offers (`"mobile_new"`): the words of the page, already put together, so that a phone has none of its own.
 */
import type { PlanLeft, Scheduled, ScheduleChoices } from '../../../modules/schedule'
import { amountOf, joinList, percentOf } from '../../../modules/schedule/words/put-together'
import { firstLack, holdWords, lackWords } from '../../../modules/schedule/words/said'
import { planWords } from '../../../modules/schedule/words/told'
import { dateOf, hourOf, isTonight, phrase, sentence, soon } from '../../../modules/schedule/words/when'
import type { DecisionStateInput, OfferDraft } from './decision-state'
import { addUp, countsWords, lastNightOf, listName, projectSchedule, refOfWhat, rowLine, scheduleRef, type GroupView, type ItemView, type Outcome, type Reading } from './schedule'
import type { Translate } from './lang'
import type { Row } from './text'

/** The mark of a row, by the names of the app (`RunState`). */
type Mark = 'queued' | 'working' | 'paused' | 'blocked' | 'review' | 'done' | 'stopped' | 'needs-input'
type SpecOfRow = ItemView['specs'][number]
type Say = Reading['words']['s']
const MARK_OF: Partial<Record<SpecOfRow['standing'], Mark>> = { saved: 'queued', queued: 'queued', stopped: 'blocked', delivered: 'review', merged: 'done', gone: 'stopped' }
const CHAIN_MARK = { ready: 'queued', working: 'working', checks: 'working', stopped: 'blocked', held: 'paused', done: 'review' } as const
function specSaid({ standing, waitsFor }: SpecOfRow, s: Say): { mark: Mark; label: string } {
  const mark = MARK_OF[standing] ?? (standing.startsWith('paused') ? 'paused' : 'working')
  return { mark, label: standing === 'saved' ? waitsFor ? s('chain.waitsFor', { id: waitsFor }) : s('state.waiting') : standing === 'merged' || standing === 'gone' ? s(`state.${standing}`) : s(`standing.${standing}`) }
}
/** As the page says it (`itemSaid`). `isFull`: every place of the computer is taken. */
export function itemSaid(item: ItemView, group: GroupView | null, s: Say, isFull: boolean): { mark: Mark; label: string } {
  if (item.state === 'waiting') {
    if (item.lacks.some(({ person }) => person)) return { mark: 'needs-input', label: s('state.needsYou') }
    if (!item.lookedAt) return { mark: 'queued', label: s('state.checking') }
    if (item.lacks.length) return { mark: 'queued', label: s('state.waiting') }
    return { mark: 'queued', label: group?.moment === 'ahead' ? s('state.ready') : isFull && (!group?.hold || group.hold.code === 'slow') ? s('standing.queued') : s('state.waiting') }
  }
  if (item.state === 'launching') return { mark: 'queued', label: s('state.starting') }
  if (item.state === 'missed') return { mark: 'stopped', label: s('state.missed') }
  if (item.waits) return { mark: 'needs-input', label: s('state.waitsForYou') }
  if (item.heldAt) return { mark: 'queued', label: s('state.waiting') }
  const held = item.chain && item.specs.find(({ standing }) => standing.startsWith('paused'))
  if (held) return specSaid(held, s)
  return item.chain ? { mark: CHAIN_MARK[item.chain.standing], label: s(`chain.standing.${item.chain.standing}`) } : specSaid(item.specs[0]!, s)
}
/** What has to be looked at before it is merged: the first one only. */
const NOTES = ['noPullRequest', 'findings', 'conflict', 'checksFail', 'unreviewed', 'checksRun'] as const
function deliveryOf({ chain, specs: [spec], specs }: ItemView, s: Say): string {
  if (chain) return !chain.pullRequest || chain.standing === 'working' ? '' : chain.mergeable ? s('fact.mergeable') : s('fact.chainMerge', { count: specs.length })
  const note = NOTES.find(code => spec?.notes?.includes(code))
  return note ? s(`fact.${note}`, { base: 'main' }) : spec?.mergeable ? s('fact.mergeable') : ''
}
/** A chain by how many it has; a Spec by what it has to come to. */
const sizeOf = (item: ItemView, isToBegin: boolean, s: Say): string => {
  const left = item.specs.filter(({ standing }) => !['delivered', 'watching-ci', 'merged', 'gone'].includes(standing)).length
  return !item.chain ? '' : isToBegin ? s('fact.inChain', { count: left }) : s('chain.progress', { done: item.chain.done, total: item.specs.length })
}

const ofRow = (ref: string, id: string, options: Row): OfferDraft => ({ id, labelKey: `schedule.offer.${id}`, call: { tool: 'specrails_specs', args: { action: 'schedule', refs: [ref], options } } })
/** What can be done with a row from where it is. What has begun is handled where its Spec is. */
function offersOf(item: ItemView, ref: string): OfferDraft[] {
  const now = ofRow(ref, 'now', { op: 'now' }), remove = ofRow(ref, 'remove', { op: 'remove' })
  if (item.waits || item.heldAt) return [ofRow(ref, 'tonight', { op: 'move', at: 'tonight' }), now, ...(item.state === 'missed' ? [remove] : [])]
  return item.state === 'waiting' ? [...(item.lacks.length ? [ofRow(ref, 'check', { op: 'check' })] : []), now, remove] : []
}
type StateOf = (input: DecisionStateInput) => unknown
export interface PhoneWords { reading: Reading; t: Translate; state: StateOf }

function phoneRow(item: ItemView, group: GroupView | null, { reading, t, state }: PhoneWords): Row {
  const { words, slugOf, view: { places } } = reading, { s } = words, ref = refOfWhat(slugOf(item.project.id), item.what), { mark, label } = itemSaid(item, group, s, places.running >= places.most)
  const isToBegin = item.state !== 'launched', isReady = item.state === 'waiting' && group?.moment === 'ahead' && !item.lacks.length && !!item.lookedAt, lack = item.state === 'waiting' ? firstLack(item) : undefined
  const why = lack ? lackWords(lack, !!group && isTonight(words.clock, Date.parse(group.startsAt)), words, group?.endsAt) : rowLine(item, group, reading, t).why, pr = item.chain?.pullRequest ?? item.specs[0]?.pullRequest, offers = offersOf(item, ref)
  const line = [item.project.name, item.project.profile && s('fact.profile', { profile: item.project.profile }), sizeOf(item, isToBegin, s), isReady ? '' : label, isToBegin ? '' : deliveryOf(item, s)]
  return {
    ref, title: item.title, project: { id: item.project.id, name: item.project.name }, mark, line: line.filter(Boolean).join(' · '), ...(why ? { why, forYou: lack ? lack.person : true } : {}),
    specs: item.specs.map(({ id, title }) => ({ id, title })), ...(pr ? { pr } : {}), ...(item.specs[0]?.edited && isToBegin ? { note: s('fact.edited') } : {}),
    ...(offers.length ? { state: state({ status: mark === 'needs-input' ? 'needs_you' : mark === 'stopped' ? 'blocked' : 'queued', hold: null, offers, versionFacts: { id: item.id, s: item.state, g: group?.id } }) } : {}),
  }
}
/** «no empieza nada después de las 7:00 · deja libre un 20 % del plan» */
function whereOf(group: GroupView, { s, clock, language }: Reading['words']): string {
  const isOver = group.moment === 'over', free = group.keepFree === null || isOver ? '' : s('where.keepFree', { free: percentOf(group.keepFree, language) })
  const spend = group.spendUsd !== null && !isOver ? group.moment === 'ahead' ? s('where.spend', { amount: amountOf(group.spendUsd, language) }) : s('where.spent', { spent: amountOf(group.spentUsd, language), limit: amountOf(group.spendUsd, language) }) : ''
  const used = group.planSpent.map(({ agent, window, used: percent }) => s(`where.planSpent.${window === 'session' ? 'window' : window}`, { agent, used: percentOf(percent, language) }))
  return [isOver ? '' : s('where.until', { after: phrase(clock, 'after', Date.parse(group.endsAt)) }), free, ...used, spend].filter(Boolean).join(' · ')
}
function phoneList(group: GroupView, with_: PhoneWords): Row {
  const { words } = with_.reading, { s, clock } = words, projected = projectSchedule(group, words), isAhead = group.moment === 'ahead', where = sentence(whereOf(group, words), words.language)
  return {
    ref: scheduleRef(group.id), title: listName(group, words), moment: group.moment, aside: (isAhead && soon(clock, Date.parse(group.startsAt))) || '', counts: countsWords(group.counts, group, words), where,
    ...(group.hold ? { hold: { text: holdWords(group.hold, group, words), forYou: projected.status === 'needs_you' } } : {}), ...(group.others ? { others: s('others', { count: group.others }) } : {}),
    startsAt: group.startsAt, start: startOf({ ...group, at: group.startsAt }, words, with_.reading.view.timeZone), rows: group.items.map(item => phoneRow(item, group, with_)),
    ...(group.moment === 'over' ? {} : { state: with_.state({ status: projected.status, hold: projected.hold ?? null, offers: projected.offers, recommended: projected.recommended ?? null, versionFacts: { id: group.id, c: group.counts, h: group.hold?.code ?? null, e: group.endsAt } }) }),
  }
}
export function phonePage(with_: PhoneWords): Row {
  const { view, words } = with_.reading, { s } = words, { byHand, places, awake } = view, ahead = view.groups.filter(({ moment }) => moment !== 'over'), night = lastNightOf(view)
  const left = night.filter(({ items }) => items.some(({ waits, heldAt }) => waits || heldAt)), working = byHand.filter(({ specs }) => specs.some(({ standing }) => !['delivered', 'merged', 'gone'].includes(standing)))
  return {
    at: view.at, timeZone: view.timeZone,
    ...(ahead.length ? { awake: { text: s(`awake.${awake}`), isWrong: ['battery', 'cannot', 'off'].includes(awake) } } : {}),
    lists: ahead.map(group => phoneList(group, with_)),
    ...(working.length ? { now: { title: s('now.title'), aside: s('now.places', { count: places.most, running: places.running, most: places.most }), rows: working.map(item => phoneRow(item, null, with_)) } } : {}),
    ...(night.length ? { last: {
      title: s('notice.summary.night'), aside: countsWords(addUp(night), null, words), rows: night.flatMap(group => group.items.map(item => phoneRow(item, group, with_))),
      // Everything that a night left goes together, when there is more than one.
      ...(left.length === 1 ? { state: phoneList(left[0]!, with_).state ?? with_.state(overState(left[0]!, words)) } : {}),
    } } : {}),
    ...(!ahead.length && !working.length && !night.length ? { empty: { title: s('empty.title'), body: s('empty.body') } } : {}),
  }
}
const overState = (group: GroupView, words: Reading['words']): DecisionStateInput => {
  const { status, hold, offers, recommended } = projectSchedule(group, words)
  return { status, hold: hold ?? null, offers, recommended: recommended ?? null, versionFacts: { id: group.id, c: group.counts } }
}

// ── The sheet ───────────────────────────────────────────────────────────

/** What the agent of a mission proposes, as its card: what goes and when, and with what the sheet begins if they change it. */
export function phoneCard({ goes, not, startsAt, endsAt, timeZone, spendUsd, keepFree }: Outcome, { projects }: Pick<ScheduleChoices, 'projects'>, whyNot: (one: Outcome['not'][number]) => string, { words, slugOf, computer }: Reading): Row {
  const { s, clock, language } = words, isOneProject = new Set([...goes, ...not].map(({ projectId }) => projectId)).size < 2, known = projects.flatMap(({ id, items }) => items.map(item => ({ ref: refOfWhat(slugOf(id), item.what), ...item })))
  const until = Date.parse(endsAt), free = keepFree === null ? '' : s('where.keepFree', { free: percentOf(keepFree, language) }), spend = spendUsd === null ? '' : s('where.spend', { amount: amountOf(spendUsd, language) })
  return {
    count: goes.reduce((sum, { count }) => sum + count, 0),
    rows: goes.map(({ projectId, project, what, title, count, lacks }) => {
      const ref = refOfWhat(slugOf(projectId), what), choice = known.find(one => one.ref === ref), lack = lacks.find(({ person }) => person)
      const size = 'chain' in what ? [s('fact.inChain', { count }), joinList((choice?.specs ?? []).map(id => `#${id}`), language)].filter(Boolean).join(': ') : choice ? s('fact.criteria', { count: choice.criteria }) : ''
      return { ref, title, line: [isOneProject ? '' : project, size].filter(Boolean).join(' · '), ...('chain' in what ? { isChain: true } : {}), ...(lack ? { why: lackWords(lack, isTonight(clock, Date.parse(startsAt)), words, endsAt) } : {}) }
    }),
    ...(not.length ? { not: { title: s('proposal.notIn'), rows: not.map(one => ({ ref: refOfWhat(slugOf(one.projectId), one.what), title: one.title, line: sentence(whyNot(one), language) })) } } : {}),
    where: [computer, listName({ startsAt }, words), s('where.until', { after: phrase(clock, 'after', until) }), free, spend].filter(Boolean).join(' · '),
    start: startOf({ at: startsAt, startsAt, endsAt, keepFree, spendUsd }, words, timeZone),
  }
}

/** An hour that can be chosen with one touch, with the limits that it brings. */
export interface Start { at: string; group?: GroupView; startsAt: string; endsAt: string; keepFree: number | null; spendUsd: number | null }
const SHARES = [10, 20, 30, 40, 50]
/** «23:30» of that clock, as `options.until` takes it. */
const typed = (at: string, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(at))
/** With what the sheet begins at that hour. */
const startOf = ({ at, startsAt, endsAt, keepFree, spendUsd }: Omit<Start, 'group'>, words: Reading['words'], timeZone: string): Row =>
  ({ at, label: listName({ startsAt }, words), until: typed(endsAt, timeZone), untilLabel: hourOf(words.clock, Date.parse(endsAt)), keepFree, spendUsd })
export function phoneSheet({ projects, notYet, plans, paid, estimate }: ScheduleChoices, starts: readonly Start[], whyNot: (one: ScheduleChoices['notYet'][number]) => string, { reading }: PhoneWords): Row {
  const { words, slugOf, view } = reading, { s, clock, language } = words, name = new Map(projects.map(one => [one.id, one.name])), refOf = (projectId: string, what: Scheduled) => refOfWhat(slugOf(projectId), what)
  const shares = [...new Set([...SHARES, ...starts.flatMap(({ keepFree }) => keepFree ?? [])])].sort((a, b) => a - b), agents = new Set(projects.flatMap(({ items }) => items.map(({ agent }) => agent))), from = Math.max(clock.now, Date.parse(starts[0]?.startsAt ?? view.at))
  const left = (share: number): string => planWords({ count: 2, keepFree: share, spendUsd: null, startsAt: from, plans: plans.filter((plan: PlanLeft) => agents.has(plan.agent)) }, words)
  return {
    timeZone: view.timeZone, today: new Intl.DateTimeFormat('en-CA', { timeZone: view.timeZone }).format(new Date(view.at)),
    ready: projects.flatMap(({ id, name: project, items }) => items.map(({ what, title, count, specs, criteria, agent, lacks }) => {
      const lack = lacks.find(({ person }) => person)
      return { ref: refOf(id, what), title, project: { id, name: project }, count, specs, line: [project, 'chain' in what ? s('fact.inChain', { count }) : s('fact.criteria', { count: criteria })].join(' · '), ...(agent ? { agent } : {}), ...(lack ? { why: lackWords(lack, false, words) } : {}) }
    })),
    notYet: notYet.map(one => ({ ref: refOf(one.projectId, one.what), title: one.title, line: [name.get(one.projectId), sentence(whyNot(one), language)].filter(Boolean).join(' · ') })),
    starts: starts.map(({ group, ...start }) => ({ ...startOf(start, words, view.timeZone), ...(group ? { ref: scheduleRef(group.id), aside: countsWords(group.counts, group, words) } : {}) })),
    days: Array.from({ length: 7 }, (_, day) => day * 86_400_000 + clock.now).map(at => ({ day: new Intl.DateTimeFormat('en-CA', { timeZone: view.timeZone }).format(new Date(at)), label: sentence(dateOf(clock, at), language) })),
    shares: [{ value: null, label: s('dialog.keepFreeNone') }, ...shares.map(value => ({ value, label: percentOf(value, language), text: left(value) }))],
    ...([...agents].every(agent => agent && paid.includes(agent)) && agents.size ? { isPaid: true } : {}), ...(estimate ? { perSpec: amountOf(estimate.perSpecUsd, language) } : {}), awake: s(`awake.${view.awake}`),
    empty: s('empty.noSpecs'),
  }
}
