/**
 * How a conversation becomes the building of a Spec. A conversation has two phases:
 * while a Spec is defined its agent only reads; once the person starts the build,
 * its turns run in a session of their own with the Spec's checkout as directory and
 * the permissions to write in it. That session stays the conversation's while the
 * Spec has its checkout, stopped included: whoever asks is answered by the builder.
 *
 * Missions learn this through the same port Intent mode used: for a conversation
 * that is building a Spec, the port answers with where and how its turns run.
 */
import fs from 'fs'
import path from 'path'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { buildOfConversation, specRules, watchSpec } from '../../specs/runtime/spec-records'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import { FLOW_SESSION_BOUNDARY, type IntentTurn, type IntentTurnContext } from '../../missions/runtime/flow-turn-context'
import { BUILD_INSTRUCTIONS, GOES_ON_TEXT, criteriaNews, modeInstructions, specBriefing, type BriefingFacts, type BuilderStanding } from '../domain/instructions'
import type { BuildEnv } from './build-service'
import { pageDriverFor } from '../../browser/runtime/page-driver'
import { withRunPortEnv } from '../../terminals/runtime/run-port-leases'
import { seenToWork } from '../domain/verification'
import { filesThere } from './files-there'
import { foundSince } from './found-since'
import { settledInPlan } from './plan-settled'
import { checkoutsInUse, readStoredVerification, type SpecWorkspace } from './spec-workspace'

interface BuildTurnDeps {
  /** The project a conversation is pinned to, if any. */
  conversationProject: (conversationId: string) => string | null
  envFor: (projectId: string) => BuildEnv | null
  /** Runs before a build turn (the person's own setup in the checkout, for instance). Never throws into a turn. */
  prepareTurn?: (input: { conversationId: string; projectId: string; turn: IntentTurn }) => void
  /** Tells the agent of a conversation something it reads at its next step. False when it is not at work, or could not be told. */
  tellNow?: (conversationId: string, text: string) => Promise<boolean>
}

/**
 * What a build session was already told, which session it is and whose: the conversation that builds the Spec.
 * A state that names none (or no state at all) was left by a version that kept none: that session belongs to
 * the conversation the Spec has now, and goes on under the name it was opened with. `goesOn`: that conversation
 * defined the Spec and nobody has built it yet, so its agent can go on with what it already read. `told`: the amendments
 * it knows of. A state without them was left by a version that told nobody of one.
 */
interface TurnState { generation: number; conversationId?: string; briefed?: boolean; modeTold?: string; goesOn?: boolean; told?: string[] }
const stateFile = (env: Pick<BuildEnv, 'projectHome'>, id: number): string => path.join(specRecordDir(env.projectHome, id), 'build-session.json')
function readState(env: Pick<BuildEnv, 'projectHome'>, id: number): TurnState {
  try { const value = JSON.parse(fs.readFileSync(stateFile(env, id), 'utf8')) as TurnState; return { generation: Number.isInteger(value.generation) ? value.generation : 0, ...(typeof value.conversationId === 'string' && value.conversationId ? { conversationId: value.conversationId } : {}), ...(value.briefed ? { briefed: true } : {}), ...(value.modeTold ? { modeTold: value.modeTold } : {}), ...(value.goesOn === true ? { goesOn: true } : {}), ...(Array.isArray(value.told) ? { told: value.told.map(String) } : {}) } } catch { return { generation: 0 } }
}
function writeState(env: Pick<BuildEnv, 'projectHome'>, id: number, state: TurnState): void {
  fs.mkdirSync(path.dirname(stateFile(env, id)), { recursive: true, mode: 0o700 })
  fs.writeFileSync(stateFile(env, id), JSON.stringify(state) + '\n', { mode: 0o600 })
}

/** The session `conversationId` builds a Spec in: never the one of another conversation. */
function stateOf(env: BuildEnv, id: number, conversationId: string): TurnState {
  const state = readState(env, id)
  return !state.conversationId || state.conversationId === conversationId ? state : { generation: state.generation + 1, conversationId }
}

/** The Spec changed where the agent could not see it: its next turn is told it again whole. */
export function briefAgain(env: Pick<BuildEnv, 'projectHome'>, id: number): void {
  const { generation, conversationId } = readState(env, id)
  writeState(env, id, { generation, ...(conversationId ? { conversationId } : {}) })
}

export const buildFlowId = (record: Pick<SpecRecord, 'id'>): string => `spec-${record.id}`
/**
 * The Core session a Spec is built in. Two projects have a Spec with the same number, one Spec can pass from a
 * conversation to another and a conversation from a project to another: the name says all three, so no session is
 * ever taken for another one in the whole app.
 */
const sessionName = (projectId: string, id: number, { conversationId, generation }: TurnState): string => `flow:${buildFlowId({ id })}${conversationId ? `:${conversationId}:${projectId}` : ''}${generation ? `:${generation}` : ''}`

/** The build session a conversation had for a Spec that another one builds from now on. */
export interface LeftBuildSession { conversationId: string; flowId: string; coreSessionId: (projectId: string) => string }
const sessionLeft = (id: number, conversationId: string, state: TurnState): LeftBuildSession => ({ conversationId, flowId: buildFlowId({ id }), coreSessionId: projectId => sessionName(projectId, id, state) })
/**
 * `builder` builds the Spec from now on (`before`: who did, `fresh`: in checkouts just made). The same conversation
 * goes on in the session it had; any other gets one of its own, which knows nothing of that one. Answers the session
 * that is left, for the caller to close: two agents never stay open on one checkout.
 */
export function passBuildSession(env: BuildEnv, id: number, builder: string | undefined, before: string | undefined, fresh: boolean): LeftBuildSession | undefined {
  const state = readState(env, id), known = fs.existsSync(stateFile(env, id)), owner = state.conversationId ?? before
  if (!builder || (builder === owner && !fresh)) return undefined
  writeState(env, id, { generation: known ? state.generation + 1 : 0, conversationId: builder, ...(builder === owner && (!known || state.goesOn) ? { goesOn: true } : {}) })
  // Never built here before: there is none.
  return owner && (known || !fresh) ? sessionLeft(id, owner, state) : undefined
}
/**
 * The start of a build was undone with nothing done in it: it is as if nobody had built the Spec, and who defined it can go
 * on again with what it read. Answers the session that is left, for the caller to close, with the turn that may run in it.
 */
export function undoBuildSession(env: Pick<BuildEnv, 'projectHome'>, id: number): LeftBuildSession | undefined {
  const state = readState(env, id), { generation, conversationId } = state
  if (!conversationId) return undefined
  writeState(env, id, { generation: generation + 1, conversationId, goesOn: true })
  return sessionLeft(id, conversationId, state)
}
/**
 * A Spec that has a checkout and a builder: being built, delivered (its checks may still
 * fail), or stopped. The builder of a stopped Spec keeps answering in its own session,
 * because it is the one that knows the work; it is told to change nothing until the
 * build starts again.
 */
const building = (record: SpecRecord | undefined): record is SpecRecord => !!record && (record.state === 'building' || record.state === 'delivered' || record.state === 'stopped')
const standingOf = (record: SpecRecord): BuilderStanding => record.state === 'stopped' ? 'stopped' : record.mode ?? 'live'

/** The amendments of a Spec that stand, or were refused. */
const settledIn = (record: SpecRecord): string[] => record.amendments.filter(item => item.state !== 'pending').map(item => item.id)

/** What only this computer can tell of a Spec it hands over: what became of what was found, and the files that go with it. */
function briefingFacts(env: BuildEnv, record: SpecRecord, workspace: SpecWorkspace): BriefingFacts {
  const told = <T>(read: () => T): T | undefined => { try { return read() } catch (error) { console.warn(`[harness] part of what spec ${record.id} hands over could not be read: ${(error as Error).message}`); return undefined } }
  const place = record.found && told(() => foundSince(record.found, workspace)), plan = told(() => settledInPlan(env, record.id)), files = told(() => env.filesOf?.(record))
  const worked = told(() => seenToWork(readStoredVerification(env.projectHome, record.id), record.found?.commands))
  const page = told(() => workspace.repositories.map(repository => pageDriverFor(repository.path)).find(Boolean))
  // Asked of what gives its shell its environment, so that what is said to be there is.
  const looks = told(() => !!withRunPortEnv({}, workspace.repositories[0]!.path).SPECRAILS_BROWSE)
  const several = workspace.repositories.length > 1, places = record.found?.places ?? []
  const there = workspace.repositories.flatMap(repository => { const files = told(() => filesThere(repository.path, places.filter(place => !several || place.repositoryId === repository.id).map(place => place.path))); return files ? [{ ...files, folders: files.folders.map(folder => `${several ? `${repository.name}, ` : ''}${folder}`) }] : [] })
  return { ...(there.length ? { there: { folders: there.flatMap(item => item.folders), count: there.reduce((total, item) => total + item.count, 0), isAll: there.every(item => item.isAll) } } : {}), ...(place ? { place } : {}), ...(plan?.length ? { plan } : {}), ...(files?.length ? { files } : {}), ...(worked?.length ? { worked } : {}), ...(page ? { page } : {}), ...(looks ? { looks } : {}) }
}

export function createBuildTurnContext(deps: BuildTurnDeps): IntentTurnContext {
  const found = (conversationId: string): { env: BuildEnv; projectId: string; record: SpecRecord } | null => {
    const projectId = deps.conversationProject(conversationId)
    const env = projectId ? deps.envFor(projectId) : null
    if (!projectId || !env) return null
    const record = buildOfConversation(env, conversationId)
    // Another computer builds it: this conversation only reads, as before the build, and its tools say who has it.
    return building(record) && !env.ownership?.elsewhere({ spec: record.id }) ? { env, projectId, record } : null
  }
  /** What changes in the criteria while the Spec is built reaches its agent at its next step; one that is not at work reads it in its next turn. */
  const followed = new Set<string>()
  const follow = (conversationId: string, { env, record }: { env: BuildEnv; record: SpecRecord }): void => {
    const key = `${env.projectHome}\n${record.id}\n${conversationId}`
    if (!deps.tellNow || followed.has(key)) return
    followed.add(key)
    let known = settledIn(record)
    const stop = watchSpec(env, record.id, changed => {
      const before = known, news = criteriaNews(changed.record, before)
      known = settledIn(changed.record)
      const fresh = known.filter(id => !before.includes(id))
      void (async () => {
        if (found(conversationId)?.record.id !== record.id) { followed.delete(key); stop(); return }
        if (!news) return
        const isTold = await deps.tellNow!(conversationId, news), state = stateOf(env, record.id, conversationId)
        writeState(env, record.id, { ...state, told: [...new Set([...state.told ?? before, ...(isTold ? fresh : [])])] })
      })().catch(error => console.warn(`[harness] what changed in spec ${record.id} was not told to who builds it: ${(error as Error).message}`))
    })
  }
  const turnOf = (conversationId: string): IntentTurn | null => {
    const spec = found(conversationId)
    if (!spec) return null
    const workspace = checkoutsInUse(spec.env.projectHome, spec.record.id)
    if (!workspace) return null
    const state = stateOf(spec.env, spec.record.id, conversationId)
    const mode = standingOf(spec.record)
    follow(conversationId, spec)
    // The Spec itself rides the first turn; what changed in its criteria since, and how to behave with the person, alone or stopped, whenever that changes.
    const facts = state.briefed ? {} : briefingFacts(spec.env, spec.record, workspace)
    const briefed = (more: BriefingFacts = {}): string => [!state.briefed ? specBriefing(spec.record, specRules(spec.env, spec.record).rules, { ...facts, ...more }) : state.told ? criteriaNews(spec.record, state.told) : '', state.modeTold === mode ? '' : modeInstructions(mode)].filter(Boolean).join('\n\n')
    const briefing = briefed()
    const first = workspace.repositories[0]!
    const turn: IntentTurn = { flowId: buildFlowId(spec.record), cwd: first.path, branch: first.branch, coreSessionId: sessionName(spec.projectId, spec.record.id, state), systemPrompt: BUILD_INSTRUCTIONS, policy: FLOW_SESSION_BOUNDARY,
      ...(briefing ? { briefing, told: settledIn(spec.record) } : {}), ...(state.goesOn && !state.briefed && mode === 'live' ? { goesOn: `${GOES_ON_TEXT}\n\n${briefed({ goesOn: true })}` } : {}), ...(mode === 'alone' ? { alone: true } : {}), ...(state.briefed ? {} : { isNew: true }), ...(workspace.repositories.length > 1 ? { worktrees: workspace.repositories.map(repository => ({ name: repository.name, path: repository.path })) } : {}) }
    if (deps.prepareTurn) { try { deps.prepareTurn({ conversationId, projectId: spec.projectId, turn }) } catch (error) { console.warn(`[harness] could not prepare the build turn of ${conversationId}: ${(error as Error).message}`) } }
    return turn
  }
  return {
    forConversation: turnOf,
    isAlone: conversationId => { const record = found(conversationId)?.record; return !!record && standingOf(record) === 'alone' },
    async briefingDelivered(conversationId, flowId, told) {
      const spec = found(conversationId)
      // The turn may have built another Spec of this conversation than the one it builds now.
      if (!spec || (flowId && flowId !== buildFlowId(spec.record))) return
      const { goesOn: _goesOn, ...state } = stateOf(spec.env, spec.record.id, conversationId)
      writeState(spec.env, spec.record.id, { ...state, briefed: true, modeTold: standingOf(spec.record), told: [...new Set([...state.told ?? [], ...told ?? settledIn(spec.record)])] })
    },
    /** The session cannot serve this turn any more (closed, or another provider): the next one is a new session, told the Spec again. */
    async renewSession(conversationId) {
      const spec = found(conversationId)
      if (!spec) return null
      writeState(spec.env, spec.record.id, { generation: stateOf(spec.env, spec.record.id, conversationId).generation + 1, conversationId })
      return turnOf(conversationId)
    },
  }
}
