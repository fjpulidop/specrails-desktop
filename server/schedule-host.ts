/**
 * The schedule with the Specs, the rails and the clock of this computer: the ports of `server/modules/schedule` filled with what is
 * there. It decides nothing.
 *
 * A draft: how a moment is read, what the rails and the chains ask, and the door are whole. What a person is offered, what a chain
 * and the pull request of a Spec show, what each Spec may take itself and how this computer is kept awake are only named.
 */
import { randomUUID } from 'crypto'
import type { DbInstance } from './db'
import { listAdapters } from './providers'
import { providerName } from './providers/names'
import { railPlaces } from './rail-places'
import { createSchedule, type ScheduleService, type SchedulePorts } from './modules/schedule'
import { createScheduleStore } from './modules/schedule/adapters/store'
import type { Gap, Moment, Row, Spent } from './modules/schedule/domain/moment'
import { iso, isHeld, keyOf, type Lack, type Scheduled, type ScheduledEngine } from './modules/schedule/domain/schedule'
import type { Now, SpecNow, Standing } from './modules/schedule/domain/seen'
import { estimateOf } from './modules/schedule/domain/limits'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { chainRecords } from './modules/harness/runtime/chain-service'
import { lookedAfter, readRailState, workedHere, type RailPorts, type RailState } from './modules/harness/runtime/rail-supervisor'
import { railStanding, railWaitRow } from './modules/harness/runtime/rail-view'
import { chainOfSpec, chainStep, memberFinished } from './modules/specs/domain/spec-chain'
import type { SpecRecord } from './modules/specs/domain/spec-record'
import { listSpecChains, listSpecRecords, readSpecChain, readSpecRecord } from './modules/specs/runtime/spec-record-store'
import { buildsHere } from './modules/specs/runtime/spec-records'
import { readStore } from './modules/specs/runtime/ticket-store'

export interface ScheduleHostDeps {
  db: DbInstance
  /** Every project there is, with nothing of the ones that are still being opened. */
  projects(): Array<{ id: string; name: string; env: BuildEnv | null }>
  isOpen(): boolean
  rails: Pick<RailPorts, 'conversation' | 'delivering'>
  awake: { isSettled(): boolean; gaps(): readonly Gap[] }
  quotaResumeAt(provider: string): string | null
  /** The limit of the day of a project, or of the app, when it is used up: when it is back. */
  dayLimit(projectId: string): { until: string } | null
  mission(conversationId: string): { provider: string; model: string | null } | null
  /** Who builds what has no mission yet: the one of its chain, or of its project. */
  builder(projectId: string, what: Scheduled): { provider: string; model: string | null }
  /** The last time that a Spec was started on this computer, by its history. */
  lastStarted(projectId: string, spec: number): SpecNow['started']
  door: SchedulePorts['door']
  look: SchedulePorts['look']
  changed: SchedulePorts['changed']
}

/** An agent as the person reads it, and what they type to sign in to it. */
const agentOf = (id: string): { name: string; signIn?: string } => { const signIn = listAdapters().find(adapter => adapter.id === id)?.signInCommand; return { name: providerName(id), ...(signIn ? { signIn } : {}) } }

export function createScheduleHost(deps: ScheduleHostDeps) {
  const { db } = deps, store = createScheduleStore(db)
  const spentBy = db.prepare("SELECT SUM(status = 'success') AS ended, COUNT(total_cost_usd) AS told, COALESCE(SUM(total_cost_usd), 0) AS usd, MAX(total_cost_usd_estimated) AS about, SUM(finished_at IS NULL) AS live FROM agent_invocations WHERE conversation_id = ? AND started_at >= ? AND started_at <= ?")

  function read(at: number): Moment {
    const when = iso(at), all = new Map(deps.projects().map(project => [project.id, project])), known = new Map<string, Now>(), boards = new Map<string, ReturnType<typeof readStore>['tickets']>()
    const open = [...all.values()].flatMap(({ id, env }) => env ? [{ projectId: id, env }] : [])
    const boardOf = (env: BuildEnv) => { const has = boards.get(env.ticketStorePath) ?? readStore(env.ticketStorePath).tickets; boards.set(env.ticketStorePath, has); return has }
    const isOnBoard = (env: BuildEnv, id: number): boolean => !!boardOf(env)[String(id)]
    const onHold = new Set(store.read().items.filter(isHeld).flatMap(({ projectId, specs }) => specs.map(({ id }) => `${projectId}/${id}`)))
    const factsOf = (record: SpecRecord) => record.conversationId ? deps.rails.conversation(record.conversationId, record.savedAt ?? record.createdAt) : undefined

    function standingOf(projectId: string, record: SpecRecord, rail: RailState | undefined): Standing {
      const { state, mode, id } = record
      if (state !== 'building' && state !== 'delivered') return state
      if (state === 'building' && mode !== 'alone') return 'live'
      // Launched again, what its rail still says is not so any more: it goes on in the next pass.
      if (rail?.waiting === 'hour') return onHold.has(`${projectId}/${id}`) ? 'paused-hour' : 'queued'
      return railStanding(record, rail, factsOf(record), deps.rails.delivering(projectId, id)) as Standing
    }
    function pauseOf(record: SpecRecord, rail: RailState | undefined, standing: Standing): SpecNow['pause'] {
      if (!standing.startsWith('paused-')) return undefined
      if (rail?.deliver) return { since: rail.deliver.since, toDeliver: true }
      // Its log says since when it waits: the lines `waiting-…` that end it are one wait.
      const facts = factsOf(record), since = railWaitRow(record, rail)?.row.since ?? facts?.wait?.since ?? facts?.own?.since ?? record.updatedAt
      if (standing === 'paused-hour' || standing === 'paused-limit') return { since }
      const { provider } = deps.mission(record.conversationId!) ?? { provider: '' }, { name, signIn } = agentOf(provider), until = standing === 'paused-quota' ? deps.quotaResumeAt(provider) : null
      return { since: facts?.wait?.since ?? since, agent: name, ...(until ? { until } : {}), ...(standing === 'paused-signin' && signIn ? { command: signIn } : {}) }
    }
    function specNow(projectId: string, env: BuildEnv, record: SpecRecord): SpecNow {
      const rail = readRailState(env, record.id), standing = standingOf(projectId, record, rail), started = deps.lastStarted(projectId, record.id), pause = pauseOf(record, rail, standing)
      return {
        id: record.id, title: record.title, standing, ...(started ? { started } : {}), ...(pause ? { pause } : {}),
        ...(record.stop ? { stop: { rule: record.stop.rule, reason: record.stop.reason, at: record.stop.at } } : {}), ...(record.delivery?.deliveredAt ? { deliveredAt: record.delivery.deliveredAt } : {}),
        ...(standing === 'live' && rail?.leftAt ? { comesBack: true as const } : {}),
      }
    }
    function look(projectId: string, what: Scheduled): Now {
      const project = all.get(projectId)
      if (!project) return { is: 'gone', why: 'project' }
      const { env } = project
      if (!env) return { is: 'unknown' }
      if ('spec' in what) {
        if (!isOnBoard(env, what.spec)) return { is: 'gone', why: 'deleted' }
        const computer = env.ownership?.elsewhere({ spec: what.spec }), record = readSpecRecord(env.projectHome, what.spec), chain = chainOfSpec(listSpecChains(env.projectHome), what.spec)
        if (computer) return { is: 'elsewhere', computer }
        return record ? { is: 'spec', spec: specNow(projectId, env, record), ...(chain && chain.state !== 'done' ? { chain: { id: chain.id, title: chain.name } } : {}) } : { is: 'unknown' }
      }
      const chain = readSpecChain(env.projectHome, what.chain), computer = env.ownership?.elsewhere({ chain: what.chain })
      if (!chain) return { is: 'gone', why: 'deleted' }
      if (computer) return { is: 'elsewhere', computer }
      const entries = chainRecords(env, chain).filter(({ member }) => member.state !== 'discarded'), current = entries.find(({ member }) => !memberFinished(member))
      return { is: 'chain', chain: { id: chain.id, title: chain.name, state: chain.state, changedAt: chain.updatedAt, ...(current ? { current: current.record.id } : {}), specs: entries.map(({ record }) => specNow(projectId, env, record)) } }
    }
    const now = ({ projectId, what }: Pick<Row, 'projectId' | 'what'>): Now => { const key = keyOf({ projectId, what }), has = known.get(key) ?? look(projectId, what); known.set(key, has); return has }

    /** The rails that this computer builds, as whoever supervises them counts them. */
    const building = () => open.flatMap(({ projectId, env }) => {
      const looked = lookedAfter(env)
      return listSpecRecords(env.projectHome).filter(record => record.mode === 'alone' && record.state === 'building' && !!record.conversationId && workedHere(env, record) && looked(record)).map(record => ({ projectId, record, rail: readRailState(env, record.id) }))
    })
    /** Who builds a row: the agent chosen for it, else the one of the mission of the Spec that comes next. */
    function engineOf({ projectId, what, engine }: Row): { provider: string; model: string | null } {
      if (engine) return { provider: engine.provider, model: engine.model ?? null }
      const env = all.get(projectId)?.env, is = now({ projectId, what }), next = 'spec' in what ? what.spec : is.is === 'chain' ? is.chain.current : undefined
      const conversationId = env && next !== undefined ? readSpecRecord(env.projectHome, next)?.conversationId : undefined
      return (conversationId ? deps.mission(conversationId) : null) ?? deps.builder(projectId, what)
    }
    /** What the rails that are trying wait for, by their agent and model. */
    function waits(): Map<string, Lack> {
      const found = new Map<string, Lack>()
      for (const { record, rail } of building()) {
        const mission = deps.mission(record.conversationId!), facts = factsOf(record)
        // An answer to another model ends the wait of the agent, and not a plan that is used up for this one: that is never of one Spec.
        const wait = facts?.wait ?? (facts?.own?.why === 'quota' ? facts.own : undefined)
        if (!mission || !wait || rail?.deliver || rail?.waiting === 'hour' || rail?.waiting === 'limit') continue
        const key = `${mission.provider}/${mission.model}`, { name, signIn } = agentOf(mission.provider)
        if (!found.has(key)) found.set(key, { code: wait.why, detail: name, since: wait.since, ...(wait.why === 'signin' && signIn ? { command: signIn } : {}) })
      }
      return found
    }
    let waiting: Map<string, Lack> | undefined
    return {
      at: when, isOpen: deps.isOpen(), isSettled: deps.awake.isSettled(), gaps: deps.awake.gaps(), now,
      lacks(row): Lack[] {
        const project = all.get(row.projectId)
        if (project && !project.env) return [{ code: 'opening', since: when }]
        if (!project) return []
        const { provider, model } = engineOf(row), day = deps.dayLimit(row.projectId), back = deps.quotaResumeAt(provider), wait = (waiting ??= waits()).get(`${provider}/${model}`)
        return [...(day ? [{ code: 'limit' as const, since: when, until: day.until }] : []), ...(back && Date.parse(back) > at ? [{ code: 'quota' as const, detail: providerName(provider), since: wait?.since ?? when, until: back }] : wait ? [wait] : [])]
      },
      spent(item): Spent[] {
        const env = all.get(item.projectId)?.env, ids = 'spec' in item.what ? [item.what.spec] : item.specs.map(({ id }) => id)
        return ids.flatMap(id => {
          const conversationId = env && readSpecRecord(env.projectHome, id)?.conversationId
          if (!conversationId) return []
          const { ended, told, usd, about, live } = spentBy.get(conversationId, item.launchedAt, item.endedAt ?? when) as { ended: number | null; told: number; usd: number; about: number | null; live: number | null }
          return [{ spec: id, usd: ended && !told ? null : usd, ...(live || about ? { isAbout: true as const } : {}) }]
        })
      },
      get places() {
        const { running, most } = railPlaces(db, open.map(({ env }) => env))
        // What it waited for is there again, and its rail has not been looked at since: it takes a place before anything that a list begins.
        const comesBack = ({ projectId, record, rail }: ReturnType<typeof building>[number]): boolean =>
          rail?.waiting === 'hour' ? !onHold.has(`${projectId}/${record.id}`) : !!rail?.waiting && rail.waiting !== 'limit' && !rail.deliver && factsOf(record)?.held === 'no'
        return { most, running, inLine: building().filter(one => one.rail?.waiting === 'queue' || comesBack(one)).length }
      },
      get goingOn() {
        return open.flatMap(({ projectId, env }) => listSpecChains(env.projectHome).filter(chain => chain.state === 'running' && buildsHere(env, { chain: chain.id }) && chainStep(chain, chainRecords(env, chain).map(({ member }) => member)).kind === 'start').map(({ id }) => ({ projectId, chain: id })))
      },
      get estimateUsd() {
        const costs = open.flatMap(({ env }) => listSpecRecords(env.projectHome).filter(({ mode, state, conversationId }) => mode === 'alone' && (state === 'delivered' || state === 'closed') && conversationId))
          .sort((a, b) => (b.delivery?.deliveredAt ?? '').localeCompare(a.delivery?.deliveredAt ?? '')).slice(0, 10)
          .flatMap(record => { const { told, usd } = spentBy.get(record.conversationId, record.savedAt ?? record.createdAt, when) as { told: number; usd: number }; return told ? [usd] : [] })
        return estimateOf(costs)
      },
    }
  }

  const envOf = (projectId: string): BuildEnv | null => deps.projects().find(({ id }) => id === projectId)?.env ?? null
  const ports: SchedulePorts = {
    now: Date.now, newId: randomUUID, store, read, door: deps.door, look: deps.look, changed: deps.changed,
    shows: {
      project: id => { const project = deps.projects().find(one => one.id === id); return project ? { name: project.name } : null },
      agent: ({ projectId, what, engine }) => providerName(engine?.provider ?? deps.builder(projectId, what).provider),
      spec: (projectId, id) => {
        const env = envOf(projectId), record = env && readSpecRecord(env.projectHome, id)
        return record ? { mission: record.conversationId ?? null, criteria: { proven: 0, total: record.criteria.length }, workedMs: record.conversationId ? deps.rails.conversation(record.conversationId, record.savedAt ?? record.createdAt)?.workedMs ?? 0 : 0 } : null
      },
      chain: () => ({}),
    },
    setOwnLimits: async () => {},
    byHand: since => deps.projects().flatMap(({ id: projectId, name, env }) => env ? listSpecRecords(env.projectHome).flatMap(record => {
      const started = record.mode === 'alone' ? deps.lastStarted(projectId, record.id) : undefined, rail = readRailState(env, record.id)
      if (!started?.isByHand || started.by || !readStore(env.ticketStorePath).tickets[String(record.id)]) return []
      const isOver = record.state !== 'building' && !(record.state === 'delivered' && !rail?.finished), endedAt = record.stop?.at ?? record.delivery?.deliveredAt ?? ''
      if (isOver && endedAt < since) return []
      const is = read(Date.now()).now({ projectId, what: { spec: record.id } })
      return is.is === 'spec' ? [{ projectId, projectName: name, spec: is.spec, engine: null as ScheduledEngine | null }] : []
    }) : []),
    offers: () => [],
    computer: () => ({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, awake: 'plugged', silent: [], dailyLimit: false, planAtDawn: false }),
  }
  const schedule: ScheduleService = createSchedule(ports)
  /** What the schedule says reads everything: once in each pass, for all the rails of it. */
  let said: ReturnType<ScheduleService['says']> | null = null
  return {
    schedule, store, read,
    tick(): Promise<void> { said = null; return schedule.tick() },
    holds: (projectId: string, id: number): 'hour' | 'limit' | null => (said ??= schedule.says()).holds(projectId, id),
    /** Asked anew each time: starting the one before it may have taken minutes. */
    mayStart: (projectId: string, chain: string): boolean => schedule.says().mayStartNext(projectId, chain),
  }
}
export type ScheduleHost = ReturnType<typeof createScheduleHost>
