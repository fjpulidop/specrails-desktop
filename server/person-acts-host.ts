/**
 * What the app gives to the acts of the person on a Spec (`agree-service.ts`, `undo-service.ts`) in one project: its
 * reader, its places for building alone, its missions, its windows and the git of its repositories. It holds nothing of
 * the request that asked for it, because a yes may go on long after that was answered.
 */
import { archiveAgentConversation, getAgentConversation } from './modules/agents/runtime/agent-store'
import { ownershipOf } from './modules/cloud-profiles/runtime/binding'
import { getProjectRepositories } from './project-repositories'
import type { AgreeHost } from './modules/harness/runtime/agree-service'
import { chainView, launchChainByPerson } from './modules/harness/runtime/chain-service'
import { readNow } from './modules/harness/runtime/intent-reading'
import { summaryOf } from './modules/harness/runtime/intent-shown'
import { commandsToAccept } from './modules/harness/runtime/launch-commands'
import { withTurn } from './modules/harness/runtime/start-build'
import type { UndoPorts } from './modules/harness/runtime/undo-service'
import { LIVE_START_TEXT } from './modules/harness/domain/instructions'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { personWroteSince } from './modules/missions/runtime/person-messages'
import type { SpecChain } from './modules/specs/domain/spec-chain'
import { loadSpec, type SpecChange } from './modules/specs/runtime/spec-records'
import { readStore } from './modules/specs/runtime/ticket-store'
import { intentReaderDeps } from './intent-reader-deps'
import { projectHomeDir } from './install-config-path'
import type { ProjectRegistry } from './project-registry'
import { buildStartDeps, liveStartKey, startSpecBuild, type BuildStarter } from './project-router-tickets-build'
import { announceSpec } from './project-router-tickets-shared'
import { railPlaces } from './rail-places'
import { withRepoLock } from './repo-lock'
import { setAsideUncommitted } from './spec-chain-host'
import { checkoutLooks, checkoutReleasePorts } from './spec-checkout-release'
import type { SpecChainUpdatedMessage, SpecRecordUpdatedMessage } from './types'
import { defaultGitRunner, removeWorktree } from './worktree-manager'

export type ActingFor = Pick<BuildStarter, 'context' | 'env' | 'desktopDb' | 'author'>

const now = (): string => new Date().toISOString()
/** The mission a Spec was defined in, also while its building has a conversation of its own. */
export const originOf = ({ ticketStorePath }: Pick<ActingFor['env'], 'ticketStorePath'>, id: number): string | null | undefined => readStore(ticketStorePath).tickets[String(id)]?.origin_conversation_id
/** Every window looks at that chain again. */
export function announceChain({ context: { broadcast, project }, env }: Pick<ActingFor, 'context' | 'env'>, chain: SpecChain): void {
  broadcast({ type: 'spec_chain_updated', projectId: project.id, chainId: chain.id, chain: chainView(env, chain), timestamp: now() } satisfies SpecChainUpdatedMessage)
}

export function agreeHostOf(acting: ActingFor, registry: Pick<ProjectRegistry, 'listContexts'>, loadChain: (id: string) => SpecChain): AgreeHost {
  const { context, env, desktopDb, author } = acting, { broadcast, project } = context
  const changed = (change: SpecChange): void => announceSpec(context, env, change)
  return {
    read: id => readNow(env, id, intentReaderDeps(desktopDb, project, loadSpec(env, id).record), changed),
    start: async (item, mode, engine) => {
      if ('spec' in item) return { record: (await startSpecBuild({ ...acting, announce: changed }, item.spec, { mode, engine, own: mode === 'alone' })).change.record }
      const launched = await withTurn(env, item, () => launchChainByPerson(author, env, item.chain, engine === undefined ? {} : { engine }))
      for (const change of launched.changes) changed(change)
      announceChain(acting, launched.chain)
      return { chain: launched.chain }
    },
    commands: item => commandsToAccept(env, item),
    place: () => railPlaces(desktopDb, registry.listContexts().map(({ project: { id, slug } }) => ({ projectHome: projectHomeDir(slug), ownership: ownershipOf(id) }))),
    limit: () => context.dailyBudgetRejection?.() ?? null,
    changed,
    moved: item => {
      if ('chain' in item) announceChain(acting, loadChain(item.chain))
      else broadcast({ type: 'spec_record_updated', projectId: project.id, ticketId: item.spec, summary: summaryOf(env, loadSpec(env, item.spec).record), timestamp: now() } satisfies SpecRecordUpdatedMessage)
    },
    tell: (conversationId, text, key) => { void getAgentChatManager()?.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }) },
  }
}

/** How often, and for how long, a turn that has to end first is looked at. */
const LOOK_MS = 300, LONGEST_TURN_MS = 60 * 60_000
async function idle(conversationId: string): Promise<void> {
  for (const until = Date.now() + LONGEST_TURN_MS; getAgentChatManager()?.isBusy(conversationId) && Date.now() < until;) await new Promise(resolve => { setTimeout(resolve, LOOK_MS).unref() })
}

export function undoPortsOf({ context, env, desktopDb }: Pick<ActingFor, 'context' | 'env' | 'desktopDb'>): UndoPorts {
  const { project, broadcast } = context, { stopProcesses } = checkoutReleasePorts(project)
  const isThere = (conversationId: string | undefined): conversationId is string => { const mission = conversationId ? getAgentConversation(desktopDb, conversationId) : undefined; return !!mission && !mission.elsewhere }
  const theyWroteIn = (conversationId: string): boolean => personWroteSince(desktopDb, conversationId, 0)
  return {
    projectId: project.id,
    ...checkoutLooks(context.agentAudit), stopProcesses,
    setAside: (checkout, label) => setAsideUncommitted(defaultGitRunner, checkout, label, 'The person took back the start of its build.'),
    remove: async ({ id, path, branch }) => {
      const repository = getProjectRepositories(project).find(candidate => candidate.id === id)
      if (repository) await withRepoLock(repository.path, () => removeWorktree(defaultGitRunner, { repoDir: repository.path, worktreePath: path, branch, deleteBranch: true, force: true }))
    },
    unqueue: (conversationId, id) => {
      const manager = getAgentChatManager()
      for (const { queueId } of manager?.pendingMessages(conversationId) ?? []) if (queueId.startsWith(liveStartKey(project.id, id))) manager!.removeQueued(conversationId, queueId)
    },
    leave: async session => { await buildStartDeps(context, 0, project.provider ?? 'claude').leave?.(session) },
    idle,
    missionOf: ({ id, conversationId }) => {
      const origin = originOf(env, id)
      return [origin, conversationId].find((mission): mission is string => isThere(mission ?? undefined) && (mission === origin || theyWroteIn(mission!)))
    },
    putAway: conversationId => {
      if (theyWroteIn(conversationId) || !archiveAgentConversation(desktopDb, conversationId)) return
      broadcast({ type: 'agent_conversation_changed', conversationId, timestamp: now() })
    },
    // Nobody is waiting for the agent of a rail: the supervisor pushes it by itself.
    goOn: ({ id, conversationId, mode }) => { if (mode === 'live' && conversationId) void getAgentChatManager()?.startAutomaticTurn(conversationId, LIVE_START_TEXT, { turnKey: `${liveStartKey(project.id, id)}${now()}`, label: 'Specrails' }) },
    changed: change => announceSpec(context, env, change),
    chainMoved: chain => announceChain({ context, env }, chain),
  }
}
