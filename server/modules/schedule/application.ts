/**
 * The schedule at work: it runs a round, does what a person asks and answers what everybody else has to know. It has no clock, no
 * table and no Spec of its own.
 *
 * Whatever is going to be launched is written before it is asked for, and nothing is asked for again without reading first whether it
 * began. That is all there is to «never twice»: neither closing in the middle nor an answer that never comes needs anything else.
 */
import { buildWith, goOn, newRow, reorder, restore, whatItComesTo, type Act, type Change, type Chosen, type Outcome } from './domain/changes'
import { forPerson, type WaitingOfSchedule } from './domain/for-person'
import { localTime } from './domain/hours'
import { aboutToBegin, isNearOrOn, isPast, keepAwakeFor, planSpentOf, whatItSays, type Say } from './domain/limits'
import type { Moment } from './domain/moment'
import { isAbout, quietAt, told, toTell, type Quiet, type Telling } from './domain/night'
import { answered, changedIn, round, upToNow, type Answer } from './domain/pass'
import { inHours, type Said } from './domain/plan-said'
import { ScheduleError, iso, keyOf, looked, type Schedule, type ScheduledEngine, type ScheduleGroup, type ScheduleItem } from './domain/schedule'
import { choicesOf, groupView, groupViews, itemView, lackView, marksOf, type Choices, type GroupView, type ItemView, type LackView, type Mark } from './domain/view'
import type { Awake, LastChosen, ListChange, OwnLimits, PlanLeft, SchedulePorts } from './ports'

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE
/** With no answer in this long, whether it began is read as if this program had just started, and a look is as one that failed. A chain whose next Spec has not begun by then, as without an answer of the cloud, leaves its place to the others. */
const NO_ANSWER = 10 * MINUTE
/** How long a list is kept once its hour limit has passed. */
const KEPT = 30 * DAY
/** Nobody waits for it, and what it was about is already written: what goes wrong is noted, and the next round does it. */
const aside = (work: Promise<unknown>): void => { void work.catch(error => console.error('[schedule] left for the next round:', error)) }

/** Everything there is to show of the schedule. */
export interface ScheduleView {
  at: string
  timeZone: string
  places: { running: number; most: number }
  awake: Awake
  groups: GroupView[]
  /** Built alone and launched by hand: at work, or ended in the last day. */
  byHand: ItemView[]
  last: LastChosen | null
  /** When what works alone makes no sound: now, or next. */
  quiet: Quiet | null
  /** What is to be told and nobody has been able to tell yet. */
  tell: Telling[]
}
/** What can be given an hour, and what the dialog says of money before anybody chooses. */
export interface ScheduleChoices extends Choices {
  estimate: { perSpecUsd: number } | null
  /** The agents that do not say what they cost. */
  silent: string[]
  dailyLimit: boolean
  /** What is left now of the plan of each agent that has one. Of the others nothing can be left free: only an amount limits them. */
  plans: PlanLeft[]
  /** The agents that are paid by what they use. */
  paid: string[]
}

export function createSchedule(ports: SchedulePorts) {
  const { store, shows, door, newId } = ports
  /** What was asked for in this same program and nobody has answered, since when. */
  const asking = new Map<string, number>(), looking = new Map<string, { since: number; over: Promise<void>; giveUp: () => void }>()
  let sent = new Map<string, string>()
  /** The chains whose next Spec is being started, since when. */
  let starting = new Map<string, number>()
  const moment = (): Moment => ports.read(ports.now())
  /** What there is, with what the clock has already decided: whoever looks first after a sleep finds the lists that ended in it closed. */
  function current(here = moment()): Schedule {
    const schedule = store.read()
    if (!here.isOpen || !schedule.groups.some(group => !group.closedAt && isPast(group, here.at))) return schedule
    save(changedIn(schedule, upToNow(schedule, here, new Set(asking.keys()))), here)
    return store.read()
  }

  const telling = (schedule: Schedule, here: Moment): Telling[] => toTell(schedule, since => handRows(ports, here, since), here, shows)

  /**
   * Tells what changed of the lists that somebody may be looking at, and that there is something new to tell of one. `ids`: the ones where
   * something was written, even if their figures are the same.
   */
  function announce(here: Moment, ids: readonly string[] = []): void {
    const schedule = store.read(), since = iso(Date.parse(here.at) - DAY), tell = telling(schedule, here), next = new Map<string, string>()
    const lists: ListChange[] = schedule.groups.flatMap(group => {
      const { id, endsAt } = group, isWritten = ids.includes(id), about = tell.filter(one => isAbout(one, group)).map(one => one.id)
      if (endsAt <= since && !isWritten && !about.length) return []
      const { moment: is, counts, hold } = groupView(schedule, group, here, shows), said = JSON.stringify([is, counts, hold?.code, hold?.detail, hold?.until?.slice(0, 16), about])
      next.set(id, said)
      return isWritten || sent.get(id) !== said ? [{ id, moment: is, counts, hold }] : []
    })
    sent = next
    if (lists.length) ports.changed(lists)
  }
  function save(change: { groups?: readonly ScheduleGroup[]; items?: readonly ScheduleItem[] }, here = moment()): void {
    if (!change.groups?.length && !change.items?.length) return
    store.save(change)
    announce(here, [...new Set([...(change.groups ?? []).map(({ id }) => id), ...(change.items ?? []).map(({ groupId }) => groupId)])])
  }
  const rowOf = (id: string): ScheduleItem | undefined => store.read().items.find(item => item.id === id)

  /** Looks at a row, once at a time. A look that fails, or that nobody answers, says nothing: whoever launches it looks at it again. */
  function lookAt(item: ScheduleItem): Promise<void> {
    const known = looking.get(item.id)
    if (known) return known.over
    let giveUp = (): void => {}
    const nobody = new Promise<null>(resolve => { giveUp = () => resolve(null) })
    const over = (async () => {
      const found = await Promise.race([nobody, ports.look(item).catch(error => { console.warn(`[schedule] ${item.id} was not looked at:`, error instanceof Error ? error.message : error); return null })])
      const row = rowOf(item.id)
      // What it waits with may be another by now: who builds it, or the chain it is in.
      if (row?.state === 'waiting' && JSON.stringify([row.what, row.engine]) === JSON.stringify([item.what, item.engine])) save({ items: [looked(row, iso(ports.now()), found ?? row.lacks)] })
    })().finally(() => looking.delete(item.id))
    looking.set(item.id, { since: ports.now(), over, giveUp })
    return over
  }

  async function launch(item: ScheduleItem): Promise<void> {
    asking.set(item.id, ports.now())
    const answer = await door.launch(item).catch((error): Answer => { console.warn(`[schedule] nobody answered whether ${item.id} began:`, error instanceof Error ? error.message : error); return { is: 'unknown' } })
    const row = rowOf(item.id)
    // It was asked for again since, after too long without an answer: that one says it.
    if (row?.launchingAt !== item.launchingAt) return
    asking.delete(item.id)
    if (row.state === 'launching') save({ items: [answered(row, answer, moment())] })
  }

  /** One round. What it moves is written when this returns; the promise is of what it asked for. */
  async function tick(): Promise<void> {
    const here = moment(), now = ports.now()
    for (const [id, since] of asking) if (now - since > NO_ANSWER) asking.delete(id)
    for (const { since, giveUp } of looking.values()) if (now - since > NO_ANSWER) giveUp()
    const schedule = store.read(), says = whatItSays(schedule, here), goOn = here.goingOn.filter(({ projectId, chain }) => says.mayStartNext(projectId, chain)).map(({ projectId, chain }) => keyOf({ projectId, what: { chain } }))
    starting = new Map(goOn.map(key => [key, starting.get(key) ?? now]))
    const next = round(schedule, here, new Set(asking.keys()), new Set(goOn.filter(key => now - starting.get(key)! <= NO_ANSWER)))
    save(next, here)
    if (here.isOpen) store.forget(iso(now - KEPT))
    if (store.read().groups.some(group => !group.closedAt && group.startsAt <= here.at)) save({ groups: planSpentOf(store.read(), here, ports.computer().plans, row => shows.agent(row)) }, here)
    announce(here)
    const looks = Promise.all(next.look.map(lookAt)).then(() => next.isTheirTurn ? tick() : undefined)
    await Promise.all([looks, ...(next.launch ? [launch(next.launch)] : [])])
  }

  const known = (here: Moment) => ({ moment: here, shows, newId })
  const keep = ({ startsAt, endsAt, timeZone, spendUsd, keepFree }: Pick<Outcome, 'startsAt' | 'endsAt' | 'timeZone' | 'spendUsd' | 'keepFree'>): void => {
    const clock = (at: string): string => { const { hour, minute } = localTime(Date.parse(at), timeZone); return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }
    store.keepLastChosen({ hour: clock(startsAt), endHour: clock(endsAt), spendUsd, keepFree })
  }
  /** The hour that is said in words, as it is now. */
  function spoken(act: Act & { said?: Said }, schedule: Schedule, here: Moment): Act {
    const { timeZone, paid } = ports.computer(), row = 'ids' in act ? schedule.items.find(({ id }) => id === act.ids[0]) : undefined
    const agents = act.do === 'add' ? act.items.map(one => shows.agent({ ...one, engine: act.engine ?? null })) : []
    return inHours(act, { at: Date.parse(here.at), timeZone, groups: schedule.groups, last: store.lastChosen(), agents, paid }, schedule.groups.find(({ id }) => id === row?.groupId))
  }
  /** What it comes to, on what there is now. With `seen`, only if it comes to the same that the person said yes to. */
  function agreed(said: Act & { said?: Said }, seen?: string): Change {
    const here = moment(), schedule = current(here), act = spoken(said, schedule, here), change = whatItComesTo(schedule, act, known(here))
    if (seen !== undefined && seen !== change.outcome.seen) throw new ScheduleError('changed', 'Somebody changed something in between.')
    return change
  }

  return {
    tick,
    preview: (act: Act & { said?: Said }): Outcome => agreed(act).outcome,
    /** Does it, and answers what it came to, with the list it is in. */
    async act(act: Act & { said?: Said }, { seen, ownLimits }: { seen?: string; ownLimits?: OwnLimits } = {}): Promise<Outcome & { groupId: string }> {
      // The limits of each Spec are written first: if they cannot be, nothing is given an hour.
      if (ownLimits) for (const { projectId, what } of agreed(act, seen).outcome.goes) await ports.setOwnLimits(projectId, what, ownLimits)
      const { outcome, groups, items, pastChecks } = agreed(act, seen)
      save({ groups, items })
      if ((act.do === 'add' || act.do === 'move' || act.do === 'change') && outcome.endsAt > iso(ports.now())) keep(outcome)
      for (const { projectId, spec } of pastChecks) door.goOnPastChecks(projectId, spec)
      if (act.do === 'launch') aside(tick())
      else aside(Promise.all(items.filter(({ state, lookedAt }) => state === 'waiting' && !lookedAt).map(lookAt)))
      return { ...outcome, groupId: outcome.groupId ?? groups[0]?.id ?? items[0]?.groupId ?? '' }
    },
    /** They have an hour on another computer of the person now: what waited here for its own does not begin twice. */
    takenThere(chosen: readonly Chosen[]): void {
      const taken = new Set(chosen.map(keyOf)), ids = store.read().items.filter(item => item.state === 'waiting' && taken.has(keyOf(item))).map(({ id }) => id)
      if (ids.length) save({ items: agreed({ do: 'remove', ids }).items })
    },
    /** `only`: of these projects, as `view`. What was taken off is in no list that whoever asks could have seen it in. */
    restore(ids: readonly string[], only?: ReadonlySet<string>): void {
      const all = current()
      save({ items: restore(only ? { ...all, items: all.items.filter(({ projectId }) => only.has(projectId)) } : all, ids, iso(ports.now())) })
    },
    reorder(groupId: string, order: readonly string[]): void { save({ items: reorder(current(), groupId, order) }) },
    async buildWith(ids: readonly string[], { engine, ownLimits }: { engine?: ScheduledEngine | null; ownLimits?: OwnLimits }): Promise<void> {
      const rows = buildWith(current(), ids, engine ?? null)
      if (ownLimits) for (const { projectId, what } of rows) await ports.setOwnLimits(projectId, what, ownLimits)
      if (engine === undefined) return
      save({ items: rows })
      aside(Promise.all(rows.filter(({ state }) => state === 'waiting').map(lookAt)))
    },
    goOn(groupId: string): void { save({ groups: [goOn(current(), groupId, iso(ports.now()))] }); aside(tick()) },
    /** Looks at them now, and answers once they have been. */
    async look(ids: readonly string[]): Promise<void> { await Promise.all(store.read().items.filter(({ id, state }) => ids.includes(id) && state === 'waiting').map(lookAt)) },
    /** What is missing for one that the person is about to launch by hand. Nothing is kept, and nothing waits for it: a look that fails says nothing. */
    async missingNow(chosen: Chosen, engine: ScheduledEngine | null): Promise<LackView[]> {
      const here = moment(), row = newRow('', chosen, here.now(chosen), engine, here.at, shows)
      const found = await ports.look(row, true).catch(error => { console.warn('[schedule] what is about to be launched was not looked at:', error instanceof Error ? error.message : error); return [] })
      return found.map(lack => lackView({ ...lack, since: here.at }))
    },
    told(ids: readonly string[]): void { save({ groups: told(store.read(), ids, iso(ports.now())) }) },

    /** `only`: the projects that whoever asks can see. Nothing of any other is told. */
    view(only?: ReadonlySet<string>): ScheduleView {
      const here = moment(), schedule = current(here), { timeZone, awake } = ports.computer(), hand = handRows(ports, here, iso(Date.parse(here.at) - DAY)).filter(({ projectId }) => !only || only.has(projectId))
      return {
        at: here.at, timeZone, places: { running: here.places.running, most: here.places.most }, awake, groups: groupViews(schedule, here, shows, only), byHand: hand.map(item => itemView(item, hand, here, shows)),
        last: store.lastChosen(), quiet: quietAt(schedule, here.at), tell: only ? [] : telling(schedule, here),
      }
    },
    choices(only?: ReadonlySet<string>): ScheduleChoices {
      const here = moment(), { silent, dailyLimit, plans, paid } = ports.computer()
      return { ...choicesOf(ports.offers().filter(({ projectId }) => !only || only.has(projectId)), current(here), here, shows), estimate: here.estimateUsd === null ? null : { perSpecUsd: here.estimateUsd }, silent, dailyLimit, plans, paid }
    },

    /** What of it waits for the person, and what has an hour. */
    forPerson(): { waiting: WaitingOfSchedule[]; marks: Mark[] } { const here = moment(), schedule = current(here); return { waiting: forPerson(groupViews(schedule, here, shows)), marks: marksOf(schedule, here.at) } },

    /** Asked before each turn of a rail and before each next Spec of a chain. */
    says(): Say { const here = moment(); return whatItSays(current(here), here) },
    /** The lists that need this computer awake now. */
    keepsAwake: (): string[] => keepAwakeFor(store.read(), iso(ports.now())).map(({ id }) => id),
    /** Something begins soon, or may still begin: nothing that stops this program is done by itself. */
    isNearOrOn: (): boolean => isNearOrOn(store.read(), iso(ports.now())),
    /** How many rows of those lists have not begun. */
    aboutToBegin: (): number => aboutToBegin(store.read(), iso(ports.now())),
    /** When what works alone makes no sound: now, or next. */
    quiet: (): Quiet | null => quietAt(store.read(), iso(ports.now())),
  }
}
export type ScheduleService = ReturnType<typeof createSchedule>

/** What works alone and no list launched, as rows of its own, so that it is shown and counted as the others. */
function handRows(ports: SchedulePorts, here: Moment, since: string): ScheduleItem[] {
  return ports.byHand(since).map(({ projectId, projectName, spec, engine }, position): ScheduleItem => {
    const launchedAt = spec.started?.at ?? here.at
    return {
      id: `hand:${projectId}/${spec.id}`, groupId: '', projectId, projectName, title: spec.title, what: { spec: spec.id }, position, engine, state: 'launched', reason: null, lacks: [], lookedAt: null, tries: 0, nextTryAt: null, addedAt: launchedAt,
      launchingAt: null, launchedAt, heldAt: null, endedAt: (spec.standing === 'stopped' ? spec.stop?.at : spec.deliveredAt) ?? null, specs: [{ id: spec.id, title: spec.title, standing: spec.standing }],
    }
  })
}
