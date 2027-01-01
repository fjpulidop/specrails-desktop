import { createSchedule, type ScheduleService } from '../application'
import type { Gap, Moment, PlanUse } from '../domain/moment'
import type { Answer } from '../domain/pass'
import { iso, isHeld, type FoundLack, type Lack, type Schedule, type Scheduled, type ScheduleGroup, type ScheduleItem } from '../domain/schedule'
import { stageOf, type Now, type SpecNow, type Standing } from '../domain/seen'
import type { SpecShown } from '../domain/view'
import type { LastChosen, ListChange, SchedulePorts } from '../ports'

export const MINUTE = 60_000, HOUR = 60 * MINUTE, MADRID = 'Europe/Madrid'
/** The instants of one night in Madrid, that are easy to read: `at('23:30')` is of the 25th of December, and what is before noon, of the 26th. */
export const at = (time: string, day?: number): string => { const [hour] = time.split(':'); return iso(Date.parse(`2026-12-${day ?? (Number(hour) < 12 ? 26 : 25)}T${time.padStart(5, '0')}:00+01:00`)) }

interface FakeSpec {
  projectId: string
  id: number
  title: string
  standing: Standing
  /** How long it works, what it costs in all, and how it ends. */
  minutes: number
  usd: number
  ends: 'delivered' | 'checks' | { rule: string; reason: string }
  worked: number
  spent: Array<{ at: string; usd: number }>
  started?: SpecNow['started']
  stop?: SpecNow['stop']
  deliveredAt?: string
  pause?: SpecNow['pause']
  comesBack?: true
  agent: string
  mergeable?: true
  editedAt?: string
  /** It is delivered, and its rail says so only in its next round: until then its chain does not go past it. */
  isClosing?: true
}
interface FakeChain { projectId: string; id: string; title: string; state: 'draft' | 'running' | 'held' | 'done'; changedAt: string; specs: number[]; /** Its next one is being started since then. */ turnAt?: string }

/**
 * A computer with its projects, its Specs, its rails and its chains, as far as the schedule sees them, and a clock that only moves when
 * the test says so. Its rounds go in the order of the real ones: chains, schedule, rails.
 */
export function world({ now: start = at('18:00'), places = 2 }: { now?: string; places?: number } = {}) {
  let now = Date.parse(start), count = 0, groups = new Map<string, ScheduleGroup>(), items = new Map<string, ScheduleItem>(), last: LastChosen | null = null
  const specs = new Map<string, FakeSpec>(), chains = new Map<string, FakeChain>(), key = (projectId: string, id: number | string): string => `${projectId}/${id}`
  const w = {
    most: places, isOpen: true, gaps: [] as Gap[], estimateUsd: null as number | null, projects: new Set(['shop', 'booking']), elsewhere: new Map<string, string>(), opening: new Set<string>(),
    /** What is out of service now, by its agent (`Claude`), or for everybody (`*`). */
    waits: new Map<string, Lack>(),
    /** What is used of the plan of each agent. */
    plans: new Map<string, PlanUse['windows']>(),
    /** Minutes that a chain takes to start its next one, once its turn comes: its checkout has to be made ready. */
    chainsTake: 0,
    /** Why what is finished cannot go out now: for git, or for who reviews it. */
    noWayOut: null as 'network' | 'signin' | 'limit' | null,
    /** What a look finds missing in a row, by its Spec or its chain. */
    missing: new Map<string, FoundLack[]>(),
    /** Every time that something was started, whoever did it. */
    starts: [] as Array<{ spec: string; at: string; by: string }>, looks: [] as Array<{ row: string; at: string }>, sent: [] as ListChange[][], limits: [] as unknown[], pastChecks: [] as string[],
    /** What the door does the next times, instead of launching and saying so. */
    door: [] as Array<(item: ScheduleItem, launch: () => Answer) => Promise<Answer>>,
  }
  const clock = (): string => iso(now)
  /** As the real log of the computer: two minutes awake after a sleep, and none after Specrails is opened. */
  const isSettled = (): boolean => { const slept = w.gaps.filter(({ closed }) => !closed).at(-1); return !slept || now - Date.parse(slept.to) >= 2 * MINUTE }

  /** A rail says that its hour limit holds it until its next round, also once it was launched again. */
  const standingOf = ({ projectId, id, standing }: FakeSpec): Standing => standing === 'paused-hour' && !ports.store.read().items.some(item => isHeld(item) && item.projectId === projectId && item.specs.some(one => one.id === id)) ? 'queued' : standing
  const nowOf = (spec: FakeSpec): SpecNow => {
    const { id, title, started, stop, deliveredAt, pause, comesBack } = spec
    return { id, title, standing: standingOf(spec), ...(started ? { started } : {}), ...(stop ? { stop } : {}), ...(deliveredAt ? { deliveredAt } : {}), ...(pause ? { pause } : {}), ...(comesBack ? { comesBack } : {}) }
  }
  const chainOf = (projectId: string, id: number): FakeChain | undefined => [...chains.values()].find(chain => chain.projectId === projectId && chain.specs.includes(id))
  const isFinished = ({ standing }: FakeSpec): boolean => standing === 'delivered' || standing === 'merged' || standing === 'closed'
  const currentOf = (chain: FakeChain): FakeSpec | undefined => chain.specs.map(id => specs.get(key(chain.projectId, id))!).find(spec => spec && spec.standing !== 'discarded' && (spec.isClosing || !isFinished(spec)))
  function read(projectId: string, what: Scheduled): Now {
    if (!w.projects.has(projectId)) return { is: 'gone', why: 'project' }
    if (w.opening.has(projectId)) return { is: 'unknown' }
    const other = w.elsewhere.get(key(projectId, 'spec' in what ? what.spec : what.chain))
    if (other) return { is: 'elsewhere', computer: other }
    if ('spec' in what) {
      const spec = specs.get(key(projectId, what.spec)), chain = chainOf(projectId, what.spec)
      return spec ? { is: 'spec', spec: nowOf(spec), ...(chain && chain.state !== 'done' ? { chain: { id: chain.id, title: chain.title } } : {}) } : { is: 'gone', why: 'deleted' }
    }
    const chain = chains.get(key(projectId, what.chain))
    if (!chain) return { is: 'gone', why: 'deleted' }
    const { id, title, state, changedAt } = chain, current = currentOf(chain)
    return { is: 'chain', chain: { id, title, state, changedAt, ...(current ? { current: current.id } : {}), specs: chain.specs.map(one => specs.get(key(projectId, one))!).filter(spec => spec && spec.standing !== 'discarded').map(nowOf) } }
  }
  const agentOf = ({ projectId, what, engine }: Pick<ScheduleItem, 'projectId' | 'what' | 'engine'>): string => engine?.provider ?? ('spec' in what ? specs.get(key(projectId, what.spec))?.agent : specs.get(key(projectId, chains.get(key(projectId, what.chain))?.specs[0] ?? 0))?.agent) ?? 'Claude'
  const isAtWork = ({ standing }: FakeSpec): boolean => standing === 'working' || standing === 'delivering'
  const moment = (): Moment => ({
    at: clock(), isOpen: w.isOpen, isSettled: isSettled(), now: ({ projectId, what }) => read(projectId, what), estimateUsd: w.estimateUsd, gaps: w.gaps,
    lacks: row => [w.waits.get('*'), w.waits.get(agentOf(row)), w.opening.has(row.projectId) ? { code: 'opening' as const, since: clock() } : undefined].flatMap(lack => lack ? [lack] : []),
    plan: row => { const windows = w.plans.get(agentOf(row)); return windows ? { agent: agentOf(row), windows } : null },
    spent: item => ('spec' in item.what ? [item.what.spec] : chains.get(key(item.projectId, item.what.chain))?.specs ?? []).flatMap(id => {
      const spec = specs.get(key(item.projectId, id)), mine = spec?.spent.filter(one => one.at >= item.launchedAt! && (!item.endedAt || one.at <= item.endedAt)) ?? []
      return spec ? [{ spec: id, usd: spec.agent === 'Codex' && !mine.length ? null : mine.reduce((sum, { usd }) => sum + usd, 0) }] : []
    }),
    places: { most: w.most, running: [...specs.values()].filter(isAtWork).length, inLine: [...specs.values()].filter(({ standing }) => standing === 'queued').length },
    goingOn: [...chains.values()].filter(chain => chain.state === 'running' && stageOf(read(chain.projectId, { chain: chain.id })) === 'next').map(({ projectId, id }) => ({ projectId, chain: id })),
  })

  function begin(projectId: string, id: number, by: { by?: string; isByHand?: true }): void {
    const spec = specs.get(key(projectId, id))!, chain = chainOf(projectId, id)
    if (spec.standing !== 'saved' && spec.standing !== 'stopped') throw new Error(`#${id} is ${spec.standing}`)
    Object.assign(spec, { standing: 'queued', started: { at: clock(), ...by }, stop: undefined, deliveredAt: undefined, worked: 0 })
    if (chain && chain.state === 'draft') Object.assign(chain, { state: 'running', changedAt: clock() })
    w.starts.push({ spec: key(projectId, id), at: clock(), by: by.isByHand ? 'person' : by.by ? 'schedule' : 'chain' })
  }
  /** As the real door: a Spec that is saved or stopped, or what is left of a chain, and nothing else. */
  function launch(item: ScheduleItem): Answer {
    const { projectId, what } = item
    if ('spec' in what) {
      const spec = specs.get(key(projectId, what.spec))
      if (!spec || (spec.standing !== 'saved' && spec.standing !== 'stopped')) return { is: 'refused', why: 'It cannot be launched.' }
      begin(projectId, what.spec, { by: item.id })
      return { is: 'began' }
    }
    const chain = chains.get(key(projectId, what.chain))!, current = currentOf(chain)
    if (chain.state !== 'running') Object.assign(chain, { state: 'running', changedAt: clock() })
    if (current?.standing === 'stopped') begin(projectId, current.id, { by: item.id })
    return { is: 'began' }
  }
  const ports: SchedulePorts = {
    now: () => now, newId: () => `id${++count}`, read: () => moment(),
    store: {
      read: (): Schedule => ({ groups: [...groups.values()], items: [...items.values()] }),
      save({ groups: some = [], items: rows = [] }) {
        const next = new Map(items)
        for (const row of rows) next.set(row.id, structuredClone(row))
        const waiting = [...next.values()].filter(({ state }) => state === 'waiting' || state === 'launching').map(({ projectId, what }) => JSON.stringify([projectId, what]))
        if (new Set(waiting).size !== waiting.length) throw new Error('UNIQUE constraint failed')
        items = next
        for (const group of some) groups.set(group.id, structuredClone(group))
      },
      forget(before) { for (const { id, endsAt } of [...groups.values()]) if (endsAt < before) { groups.delete(id); items = new Map([...items].filter(([, { groupId }]) => groupId !== id)) } },
      lastChosen: () => last, keepLastChosen: next => { last = next },
    },
    shows: {
      project: id => w.projects.has(id) ? { name: id } : null, agent: agentOf, chain: () => ({}),
      spec: (projectId, id): SpecShown | null => { const spec = w.projects.has(projectId) ? specs.get(key(projectId, id)) : undefined; return spec ? { mission: `m${id}`, criteria: { proven: 0, total: 3 }, workedMs: spec.worked * MINUTE, ...(spec.mergeable ? { mergeable: true } : {}), ...(spec.editedAt ? { editedAt: spec.editedAt } : {}) } : null },
    },
    door: {
      launch: item => { const next = w.door.shift(); return next ? next(item, () => launch(item)) : Promise.resolve(launch(item)) },
      goOnPastChecks: (projectId, id) => { w.pastChecks.push(key(projectId, id)); specs.get(key(projectId, id))!.standing = 'delivered' },
    },
    look: async item => { const row = key(item.projectId, 'spec' in item.what ? item.what.spec : item.what.chain); w.looks.push({ row, at: clock() }); return w.missing.get(row) ?? [] },
    setOwnLimits: async (projectId, what, limits) => { w.limits.push({ projectId, what, limits }) },
    byHand: since => [...specs.values()].filter(({ started, standing, stop, deliveredAt }) => started && !started.by && started.isByHand && (isAtWork({ standing } as FakeSpec) || standing === 'queued' || standing.startsWith('paused-') || (stop?.at ?? deliveredAt ?? '') >= since)).map(spec => ({ projectId: spec.projectId, projectName: spec.projectId, spec: nowOf(spec), engine: null })),
    offers: () => [...[...specs.values()].filter(({ projectId, id }) => !chainOf(projectId, id)).map(({ projectId, id }) => ({ projectId, what: { spec: id } })), ...[...chains.values()].map(({ projectId, id }) => ({ projectId, what: { chain: id } }))].map(one => ({ ...one, criteria: 3, minutes: 240 })),
    computer: () => ({ timeZone: MADRID, awake: 'plugged', silent: [], dailyLimit: false, plans: [], paid: [] }),
    changed: lists => { w.sent.push([...lists]) },
  }
  let schedule: ScheduleService = createSchedule(ports)

  /** One round of the rails, some minutes after the last one. */
  function rails(minutes: number): void {
    const says = schedule.says()
    const goOut = (spec: FakeSpec): void => { Object.assign(spec, w.noWayOut ? { standing: `paused-${w.noWayOut}`, pause: { since: spec.pause?.since ?? clock(), toDeliver: true } } : { standing: spec.ends === 'checks' ? 'watching-ci' : 'delivered', deliveredAt: clock(), pause: undefined, ...(spec.ends === 'checks' ? {} : { isClosing: true }) }) }
    for (const spec of specs.values()) {
      spec.isClosing = undefined
      if (spec.pause?.toDeliver) { goOut(spec); continue }
      const pause = w.waits.get(spec.agent) ?? w.waits.get('*'), hold = says.holds(spec.projectId, spec.id)
      if (spec.standing === 'working') {
        const all = Math.max(1, spec.minutes), turn = Math.min(minutes, spec.minutes - spec.worked)
        spec.worked += turn
        spec.spent.push({ at: clock(), usd: spec.usd * turn / all })
        if (spec.worked >= spec.minutes) {
          if (typeof spec.ends === 'object') Object.assign(spec, { standing: 'stopped', stop: { ...spec.ends, at: clock() } })
          else goOut(spec)
          continue
        }
      }
      if (spec.standing !== 'working' && spec.standing !== 'queued' && !spec.standing.startsWith('paused-')) continue
      if (hold === 'plan') Object.assign(spec, { standing: 'paused-quota', pause: { since: spec.pause?.since ?? clock(), agent: spec.agent, isKept: true } })
      else if (hold) Object.assign(spec, { standing: `paused-${hold}`, pause: { since: spec.pause?.since ?? clock() } })
      else if (pause) Object.assign(spec, { standing: `paused-${pause.code}`, pause: { since: pause.since, ...(pause.code === 'limit' ? {} : { agent: spec.agent }), ...(pause.until ? { until: pause.until } : {}), ...(pause.command ? { command: pause.command } : {}) } })
      else if (spec.standing.startsWith('paused-')) Object.assign(spec, { standing: 'queued', pause: undefined })
    }
    for (const spec of [...specs.values()].filter(({ standing }) => standing === 'queued')) if ([...specs.values()].filter(isAtWork).length < w.most) spec.standing = 'working'
  }
  function chainsGoOn(): void {
    const says = schedule.says()
    for (const chain of chains.values()) {
      if (chain.state !== 'running') continue
      const current = currentOf(chain)
      if (!current) Object.assign(chain, { state: 'done', changedAt: clock() })
      else if (current.standing === 'saved' && says.mayStartNext(chain.projectId, chain.id)) {
        chain.turnAt ??= clock()
        if (now - Date.parse(chain.turnAt) >= w.chainsTake * MINUTE) { chain.turnAt = undefined; begin(chain.projectId, current.id, {}) }
      }
    }
  }

  const more = {
    clock, moment, store: ports.store, ports,
    get schedule() { return schedule },
    get items() { return [...items.values()] },
    get groups() { return [...groups.values()] },
    row: (spec: number | string): ScheduleItem => [...items.values()].filter(({ what }) => ('spec' in what ? what.spec : what.chain) === spec).at(-1)!,
    rows: (spec: number | string): ScheduleItem[] => [...items.values()].filter(({ what }) => ('spec' in what ? what.spec : what.chain) === spec),
    group: (id?: string) => schedule.view().groups.find(group => !id || group.id === id)!,
    spec: (id: number, projectId = 'shop'): FakeSpec => specs.get(key(projectId, id))!,
    chain: (id: string, projectId = 'shop'): FakeChain => chains.get(key(projectId, id))!,
    has(id: number, more: Partial<FakeSpec> = {}): void { const projectId = more.projectId ?? 'shop'; specs.set(key(projectId, id), { projectId, id, title: `Spec ${id}`, standing: 'saved', minutes: 60, usd: 2, ends: 'delivered', worked: 0, spent: [], agent: 'Claude', ...more }) },
    hasChain(id: string, members: number[], more: Partial<FakeChain> = {}): void { const projectId = more.projectId ?? 'shop'; chains.set(key(projectId, id), { projectId, id, title: `Chain ${id}`, state: 'draft', changedAt: start, specs: members, ...more }) },
    deletes(id: number, projectId = 'shop'): void { specs.delete(key(projectId, id)) },
    /** The person launches one by hand. */
    byHand(id: number, projectId = 'shop'): void { begin(projectId, id, { isByHand: true }) },
    /** Gives an hour to some Specs, or chains, as the dialog does. */
    leave: (what: Array<number | string>, { from = at('23:30'), to = at('7:00'), spendUsd = null as number | null, keepFree = undefined as number | null | undefined, engine = undefined as ScheduleItem['engine'] | undefined } = {}) =>
      schedule.act({ do: 'add', items: what.map(one => ({ projectId: 'shop', what: typeof one === 'number' ? { spec: one } : { chain: one } })), startsAt: from, endsAt: to, timeZone: MADRID, spendUsd, ...(keepFree === undefined ? {} : { keepFree }), ...(engine ? { engine } : {}) }),
    goTo(time: string): void { now = Date.parse(time) },
    /** One round of everything. */
    async round(minutes = 0): Promise<void> {
      // In the first minutes after a sleep only the schedule is asked, to close what is over.
      if (!isSettled()) { void schedule.tick(); await settle(); return }
      chainsGoOn(); void schedule.tick(); await settle(); rails(minutes)
    },
    /** Time goes by, with a round every few minutes. */
    async until(time: string, step = 5): Promise<void> {
      for (const to = Date.parse(time); now < to;) { const by = Math.min(step * MINUTE, to - now); now += by; await this.round(by / MINUTE) }
    },
    /** The computer sleeps until then, or Specrails is closed: nothing runs in between. */
    async sleeps(time: string, isClosed = false): Promise<void> {
      w.gaps.push({ from: clock(), to: time, ...(isClosed ? { closed: true } : {}) })
      now = Date.parse(time)
      if (isClosed) this.restart()
    },
    /** Specrails starts again: what is written stays, and what it was waiting for is lost. */
    restart(): void { schedule = createSchedule(ports) },
  }
  // Read each time: after a restart it is another one.
  return Object.defineProperties(w, Object.getOwnPropertyDescriptors(more)) as typeof w & typeof more
}
export type World = ReturnType<typeof world>
/** Lets what was asked for in the background end, unless nobody answers it. */
export const settle = (): Promise<void> => new Promise(resolve => { setImmediate(resolve) })
