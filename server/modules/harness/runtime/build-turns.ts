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
import { buildOfConversation, specRules } from '../../specs/runtime/spec-records'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import { FLOW_SESSION_BOUNDARY, type IntentTurn, type IntentTurnContext } from '../../missions/runtime/flow-turn-context'
import { BUILD_INSTRUCTIONS, modeInstructions, specBriefing, type BuilderStanding } from '../domain/instructions'
import type { BuildEnv } from './build-service'
import { checkoutsInUse } from './spec-workspace'

interface BuildTurnDeps {
  /** The project a conversation is pinned to, if any. */
  conversationProject: (conversationId: string) => string | null
  envFor: (projectId: string) => BuildEnv | null
  /** Runs before a build turn (the person's own setup in the checkout, for instance). Never throws into a turn. */
  prepareTurn?: (input: { conversationId: string; projectId: string; turn: IntentTurn }) => void
}

/** What a build session was already told, and which session it is. */
interface TurnState { generation: number; briefed?: boolean; modeTold?: string }
const stateFile = (env: BuildEnv, id: number): string => path.join(specRecordDir(env.projectHome, id), 'build-session.json')
function readState(env: BuildEnv, id: number): TurnState {
  try { const value = JSON.parse(fs.readFileSync(stateFile(env, id), 'utf8')) as TurnState; return { generation: Number.isInteger(value.generation) ? value.generation : 0, ...(value.briefed ? { briefed: true } : {}), ...(value.modeTold ? { modeTold: value.modeTold } : {}) } } catch { return { generation: 0 } }
}
function writeState(env: BuildEnv, id: number, state: TurnState): void {
  fs.mkdirSync(path.dirname(stateFile(env, id)), { recursive: true, mode: 0o700 })
  fs.writeFileSync(stateFile(env, id), JSON.stringify(state) + '\n', { mode: 0o600 })
}

/** The Spec changed where the agent could not see it: its next turn is told it again whole. */
export function briefAgain(env: BuildEnv, id: number): void {
  const { generation } = readState(env, id)
  writeState(env, id, { generation })
}

export const buildFlowId = (record: Pick<SpecRecord, 'id'>): string => `spec-${record.id}`
/**
 * A Spec that has a checkout and a builder: being built, delivered (its checks may still
 * fail), or stopped. The builder of a stopped Spec keeps answering in its own session,
 * because it is the one that knows the work; it is told to change nothing until the
 * build starts again.
 */
const building = (record: SpecRecord | undefined): record is SpecRecord => !!record && (record.state === 'building' || record.state === 'delivered' || record.state === 'stopped')
const standingOf = (record: SpecRecord): BuilderStanding => record.state === 'stopped' ? 'stopped' : record.mode ?? 'live'

export function createBuildTurnContext(deps: BuildTurnDeps): IntentTurnContext {
  const found = (conversationId: string): { env: BuildEnv; projectId: string; record: SpecRecord } | null => {
    const projectId = deps.conversationProject(conversationId)
    const env = projectId ? deps.envFor(projectId) : null
    if (!projectId || !env) return null
    const record = buildOfConversation(env, conversationId)
    // Another computer builds it: this conversation only reads, as before the build, and its tools say who has it.
    return building(record) && !env.ownership?.elsewhere({ spec: record.id }) ? { env, projectId, record } : null
  }
  const turnOf = (conversationId: string): IntentTurn | null => {
    const spec = found(conversationId)
    if (!spec) return null
    const workspace = checkoutsInUse(spec.env.projectHome, spec.record.id)
    if (!workspace) return null
    const state = readState(spec.env, spec.record.id)
    const mode = standingOf(spec.record)
    // The Spec itself rides the first turn; how to behave with the person, alone or stopped, whenever that changes.
    const briefing = [state.briefed ? '' : specBriefing(spec.record, specRules(spec.env, spec.record).rules), state.modeTold === mode ? '' : modeInstructions(mode)].filter(Boolean).join('\n\n')
    const first = workspace.repositories[0]!
    const turn: IntentTurn = { flowId: buildFlowId(spec.record), cwd: first.path, branch: first.branch, coreSessionId: `flow:${buildFlowId(spec.record)}${state.generation ? `:${state.generation}` : ''}`, systemPrompt: BUILD_INSTRUCTIONS, policy: FLOW_SESSION_BOUNDARY,
      ...(briefing ? { briefing } : {}), ...(mode === 'alone' ? { alone: true } : {}), ...(workspace.repositories.length > 1 ? { worktrees: workspace.repositories.map(repository => ({ name: repository.name, path: repository.path })) } : {}) }
    if (deps.prepareTurn) { try { deps.prepareTurn({ conversationId, projectId: spec.projectId, turn }) } catch (error) { console.warn(`[harness] could not prepare the build turn of ${conversationId}: ${(error as Error).message}`) } }
    return turn
  }
  return {
    forConversation: turnOf,
    async briefingDelivered(conversationId) {
      const spec = found(conversationId)
      if (!spec) return
      writeState(spec.env, spec.record.id, { ...readState(spec.env, spec.record.id), briefed: true, modeTold: standingOf(spec.record) })
    },
    /** The session cannot serve this turn any more (closed, or another provider): the next one is a new session, told the Spec again. */
    async renewSession(conversationId) {
      const spec = found(conversationId)
      if (!spec) return null
      const state = readState(spec.env, spec.record.id)
      writeState(spec.env, spec.record.id, { generation: state.generation + 1 })
      return turnOf(conversationId)
    },
  }
}
