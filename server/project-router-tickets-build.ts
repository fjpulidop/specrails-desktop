// Building a Spec. Starting it is the person's choice; the rest is what the agent
// asks Specrails for while it works (the tools of `specrails_mission`), so what
// these routes write is recorded as the agent's.
//
// Three answers: 200 done; 409/404 refused, with the reason; 502 a failure of
// Specrails itself, which is never to be worked around.

import fs from 'fs'
import path from 'path'
import type { Request, Response } from 'express'
import { GIT, NOT_NOW } from './delivery-failure'
import { syncWorktreeEnvFiles } from './worktree-env-files'
import { SpecRecordError, type SpecMode, type SpecRecord } from './modules/specs/domain/spec-record'
import { aboutToStart } from './modules/harness/runtime/about-to-start'
import { shownIntent, specsOfMission, summaryOf } from './modules/harness/runtime/intent-shown'
import { SpecNotFoundError, buildOfConversation, type SpecSummary } from './modules/specs/runtime/spec-records'
import { readSpecRecord } from './modules/specs/runtime/spec-record-store'
import { amendByAgent, decide, leaveRemarks, markFilledIn, proofsToRun, prove, specState, verifiedCommands, verify, type BuildEnv } from './modules/harness/runtime/build-service'
import { amendmentInputs, decisionInputs, deliveryAnswer, leftInputs, proofInputs, refusedProofs } from './modules/harness/runtime/build-input'
import { deliveryAnswered, tellHowItEnds } from './modules/harness/runtime/unheard-delivery'
import { deliveryEnded, type DeliveryAnswer } from './modules/harness/domain/delivery-answer'
import { coreVerification } from './modules/harness/runtime/core-verification'
import { specStateEffects } from './spec-state-effects'
import { HarnessFailure, type Needs } from './modules/harness/runtime/harness-failure'
import { intentUnread } from './modules/harness/runtime/intent-service'
import { DEFAULT_WAIT_MS, endHeard, endOfJob, isDelivering, specJobs, runningJob, startOrJoin } from './modules/harness/runtime/running-jobs'
import { stopByHand } from './modules/harness/runtime/stop-build'
import { hadInFront, yesOn } from './modules/harness/runtime/kept-agreements'
import { isUndoable } from './modules/harness/runtime/undo-service'
import { measureBaselineInBackground, repositoriesToBuildIn, startBuild, type BuildStartDeps } from './modules/harness/runtime/start-build'
import { bringDeliveredBranch } from './modules/harness/runtime/delivered-branch'
import { sharedDelivery, storeDeliverySummary, takeBackInChain } from './modules/harness/runtime/chain-build'
import { adoptChainOf, chainEngineOf, chainOf, chainStartRefusal, chainView } from './modules/harness/runtime/chain-service'
import { deliver, stop, takeBackDelivery, type DeliverDeps, type DeliverOptions } from './modules/harness/runtime/deliver-service'
import { reviewAhead, reviewSpec, type ReviewDeps, type ReviewerChoice } from './modules/harness/runtime/review-service'
import { getHarnessConversationFacts, getHarnessSessionHost, getHarnessGaps } from './modules/harness/runtime/harness-hosts'
import { checkoutsInUse, readStoredVerification, workExclusions } from './modules/harness/runtime/spec-workspace'
import { archivedRails } from './modules/harness/runtime/rail-archive'
import { onRail, railRows, railStanding, railStandingThere, railWait, specUsage, waitsFor } from './modules/harness/runtime/rail-view'
import { unreachable } from './modules/harness/runtime/rail-ports'
import type { DbInstance } from './db'
import { railCapacity } from './rail-places'
import { putAwayWhenDone } from './continued-mission'
import { aboutAmending, missionsOf, onlyIfTheyStop, theirWords, whyNotTheirYes } from './person-words'
import { specModelCallRecorder } from './spec-model-calls'
import { noteDelivery, noteHarnessOutcome, railLog, readRailState, resetRailState, tryAgain } from './modules/harness/runtime/rail-supervisor'
import { loadSpec } from './modules/specs/runtime/spec-records'
import { commitWorktreeAndVerify, defaultGitRunner, removeWorktree, worktreePath } from './worktree-manager'
import { readPrLifecycle } from './modules/delivery/runtime/pr-ci/pr-ci-status'
import { defaultExec, publishDraftPr, pushBranch } from './modules/delivery/runtime/pr-publisher'
import { prMergePorts } from './modules/delivery/runtime/pr-merge/pr-merge'
import { pullRequestRepositories } from './modules/delivery/runtime/pr-repository'
import { mergeSpec, openSpecPullRequest, resolveSpec, specMergeView, type MergeResult, type ResolvePorts } from './modules/harness/runtime/spec-merge'
import { PROVIDER_DEFAULT_MODEL } from './modules/specs/runtime/spec-models'
import { verificationForAgent, type CheckCommand } from './modules/harness/domain/verification'
import { LIVE_START_TEXT } from './modules/harness/domain/instructions'
import type { NotBuildable } from './modules/harness/domain/intent-answer'
import { isolatedRepositoryTarget, prepareIsolatedWorktree } from './modules/delivery/runtime/isolated-worktree'
import { createAgentConversation, getAgentConversation, lastSaidByAgent } from './modules/agents/runtime/agent-store'
import { whereToSee, type AppUrls } from './modules/terminals/runtime/app-urls'
import { deliveryWaiting, withDelivery } from './modules/harness/runtime/delivery-waiting'
import { listBackgroundProcesses } from './transient-children'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { endMissionPlan } from './modules/missions/runtime/mission-plan'
import { answersFrom, personSaid, personWroteSince, toldBefore } from './modules/missions/runtime/person-messages'
import { readWithoutCommits } from './project-git'
import { getProjectRepositories, type RepositoryProject } from './project-repositories'
import { getProjectSettings } from './db'
import { hasOrigin, resolveIntegrationBranch } from './integration-branch'
import { branchMergePorts, openPort } from './spec-branch-merge'
import { isProviderUsable } from './provider-selection'
import { withRepoLock } from './repo-lock'
import { freeBranchName, setAsideUncommitted } from './spec-chain-host'
import { builderActs, checkoutLeftovers, checkoutLooks } from './spec-checkout-release'
import { cleanEngine, type ChainEngine } from './modules/specs/domain/spec-chain'
import { ownershipOf } from './modules/cloud-profiles/runtime/binding'
import { runnableProjectChecks } from './modules/agent-runtime/runtime/agent-runtime-settings'
import { acceptCommands, commandsToAccept, type CommandToAccept } from './modules/harness/runtime/launch-commands'
import { createProjectCommands } from './modules/accepted-commands/runtime/project-commands'
import { projectHomeDir } from './install-config-path'
import { attachmentManager } from './attachment-manager'
import { specFiles } from './modules/harness/runtime/spec-files'
import { answerHarnessFailure, requireParsedTicketIdParam } from './project-router-tickets-shared'
import type { LocalTicket, SpecChainUpdatedMessage, SpecRecordUpdatedMessage, TicketUpdatedMessage } from './types'
import type { ProjectRoutesDeps } from './project-router-helpers'
import type { SpecChange } from './modules/specs/runtime/spec-records'
import type { ChangeAuthor } from './modules/specs/domain/spec-history'
import { callerOf, changeAuthor, onlyPerson, onlyPersonHere } from './caller'
import { codexToolLimitMs } from './mcp/connect/codex-tool-limit'

/** What a call needs to answer before the one asking stops waiting for it. */
const ANSWER_MARGIN_MS = 15_000

/** Who reviews: what the project set for its reviewer, else the provider and model of the conversation that builds, else the project's provider. */
export function readReviewer(projectHome: string, conversation: { provider: string; model: string | null; reasoning_effort?: string | null } | undefined, projectProvider: string | undefined): ReviewerChoice {
  try {
    const chosen = JSON.parse(fs.readFileSync(path.join(projectHome, 'spec-reviewer.json'), 'utf8')) as { driver?: unknown; model?: unknown; effort?: unknown }
    if (typeof chosen.driver === 'string' && chosen.driver && typeof chosen.model === 'string' && chosen.model) return { driver: chosen.driver, model: chosen.model, ...(typeof chosen.effort === 'string' && chosen.effort ? { effort: chosen.effort } : {}) }
  } catch { /* no reviewer set for the project */ }
  const driver = conversation?.provider ?? projectProvider ?? 'claude'
  return { driver, model: conversation?.model ?? PROVIDER_DEFAULT_MODEL[driver] ?? 'sonnet', ...(conversation?.reasoning_effort ? { effort: conversation.reasoning_effort } : {}) }
}

/** The project's own checks and setup commands, as its settings hold them: every well-formed one. Absent or unreadable: none, and Core falls back to each repository's standard check. */
export function readProjectChecks(project: { slug: string; path: string }): { checks: CheckCommand[]; setup: CheckCommand[] } {
  const { verification, setup } = runnableProjectChecks(project)
  return { checks: verification, setup }
}

/** What building a Spec of this project needs: where it is kept, and how its checks are run. */
export function buildEnvOf({ project, db }: { project: { id: string; slug: string; path: string; provider?: string }; db: DbInstance }, ticketStorePath: string, desktopDb: Parameters<typeof specModelCallRecorder>[0], onStateMoved?: BuildEnv['onStateMoved']): BuildEnv {
  const projectHome = projectHomeDir(project.slug)
  return { projectHome, ticketStorePath, verification: coreVerification, projectChecks: () => readProjectChecks(project), commands: createProjectCommands({ db, project: () => project, projectHome }), noteModelCall: specModelCallRecorder(desktopDb, project.id), chainEngine: chainEngineFrom(desktopDb, project), filesOf: record => specFiles(projectHome, record, (conversationId, id) => attachmentManager.getAgentFilePath(conversationId, id)), repositories: () => buildableRepositoriesOf(project), leftovers: checkout => checkoutLeftovers(defaultGitRunner, checkout), ownership: ownershipOf(project.id), ...(onStateMoved ? { onStateMoved } : {}) }
}
/** The same, for the project a request is about. */
export const envOfRequest = ({ ctx, ticketPath, registry }: ProjectRoutesDeps, req: Request): BuildEnv => buildEnvOf(ctx(req), ticketPath(req), registry.desktopDb, specStateEffects(ctx(req)))

/** What a Spec's screen shows of the project's repositories: their ids and names, when there are several a Spec can be built in. */
export function repositoriesToShow(project: Parameters<typeof getProjectRepositories>[0]): { repositories?: Array<{ id: string; name: string }> } {
  const buildable = buildableRepositoriesOf(project)
  return buildable.length > 1 ? { repositories: buildable.map(({ id, name }) => ({ id, name })) } : {}
}

/**
 * The repositories it would be built in where nobody has committed anything, while it can still be started: a build
 * branches from a commit. `hasFiles`: what is in the folder would be left out of a first commit made from here.
 */
async function withoutCommits(project: Parameters<typeof getProjectRepositories>[0], record: SpecRecord): Promise<{ noCommits?: Array<{ id: string; name: string; hasFiles: boolean }> }> {
  if (record.state !== 'intent' && record.state !== 'saved') return {}
  const all = getProjectRepositories(project).filter(({ kind }) => kind === 'git')
  const found = await Promise.all(repositoriesToBuildIn(record, all).map(async ({ id, name, path: folder }) => { const bare = await readWithoutCommits(folder); return bare ? [{ id, name, ...bare }] : [] }))
  return found.flat().length ? { noCommits: found.flat() } : {}
}

/** What only the person can put right before anything is built in the project. */
export async function whyNotBuildable(project: Parameters<typeof getProjectRepositories>[0], record: SpecRecord): Promise<NotBuildable | undefined> {
  if (!getProjectRepositories(project).some(({ kind }) => kind === 'git')) return 'no-git'
  return (await withoutCommits(project, record)).noCommits ? 'no-commits' : undefined
}

/** The repositories of a project a Spec can be built in: its Git ones (a context folder holds no work of its own). */
export function buildableRepositoriesOf(project: Parameters<typeof getProjectRepositories>[0]): Array<{ id: string; name: string; isPrimary: boolean }> {
  return getProjectRepositories(project).filter(repository => repository.kind === 'git').map(repository => ({ id: repository.id, name: repository.name, isPrimary: repository.isPrimary }))
}

/** The agent of a mission, as it is set now (its provider, model and effort). Nothing when the mission is gone. */
function engineOf(desktopDb: Parameters<typeof getAgentConversation>[0], conversationId: string | undefined): ChainEngine | undefined {
  const mission = conversationId ? getAgentConversation(desktopDb, conversationId) : undefined
  return mission?.provider ? { provider: mission.provider, ...(mission.model ? { model: mission.model } : {}), ...(mission.reasoning_effort ? { effort: mission.reasoning_effort } : {}) } : undefined
}

/** Who builds the Specs of a chain the person chose nobody for: the agent of the mission that planned it, else the project's own provider. */
export function chainEngineFrom(desktopDb: Parameters<typeof getAgentConversation>[0], project: { provider?: string }): NonNullable<BuildEnv['chainEngine']> {
  return conversationId => engineOf(desktopDb, conversationId) ?? (project.provider ? { provider: project.provider } : undefined)
}

/** The conversation that builds a Spec beside the one that defined it, both about the same thing: its number tells which is which. */
export const buildingTitle = ({ id, title }: Pick<SpecRecord, 'id' | 'title'>): string => `#${id} ${title}`.trim().slice(0, 200)

/**
 * Who builds a Spec: the agent of the first of `missions` that is not gone, else the one that builds its chain, else the
 * project's own provider. So a Spec whose mission cannot build it any more goes on with an agent like the one it had. The
 * project's too when that provider cannot be used on this computer.
 */
export function builderEngine(desktopDb: Parameters<typeof getAgentConversation>[0], env: BuildEnv, id: number, missions: Array<string | undefined>, project: { provider?: string }): ChainEngine {
  const chain = chainOf(env, id), own = { provider: project.provider ?? 'claude' }
  const engine = missions.reduce<ChainEngine | undefined>((found, mission) => found ?? engineOf(desktopDb, mission), undefined) ?? (chain ? chainEngineOf(env, chain) : undefined)
  return engine && isProviderUsable(engine.provider) ? engine : own
}

function checkoutOf(prepared: Awaited<ReturnType<typeof prepareIsolatedWorktree>>, branch: string): Awaited<ReturnType<BuildStartDeps['prepare']>> {
  const made = prepared.worktreeOwnership !== 'created' ? undefined : prepared.branchOwnership === 'created' ? 'checkout-and-branch' as const : 'checkout' as const
  return { worktreePath: prepared.worktreePath, branch, baseSha: prepared.baseSha, initialSha: prepared.initialSha, integrationBranch: prepared.integrationBranch, excludes: prepared.overlayExcludes, ...(made ? { made } : {}) }
}

/** Where the next checkout of a Spec goes: its own place, unless another one of it is still there, as one that waits to go (see taken-back). */
async function freePlace(project: Parameters<typeof isolatedRepositoryTarget>[0], id: number, repositoryId: string | undefined): Promise<string> {
  const { path: repoDir, worktreesRoot } = isolatedRepositoryTarget(project, repositoryId), root = fs.existsSync(worktreesRoot) ? fs.realpathSync.native(worktreesRoot) : worktreesRoot
  for (let turn = 1; ; turn++) {
    const runId = turn === 1 ? `spec-${id}` : `spec-${id}-${turn}`, folder = worktreePath(path.join(root, runId), id)
    if (fs.existsSync(folder)) continue
    // Git still counts with one whose folder somebody deleted, and would make no other there.
    await withRepoLock(repoDir, () => defaultGitRunner.run(['worktree', 'remove', '--force', folder], repoDir))
    return runId
  }
}

/** How the checkouts of a Spec are cut in this project. */
export function buildStartDeps(context: Parameters<typeof prepareIsolatedWorktree>[0]['ctx'], id: number, provider: string): BuildStartDeps {
  const elsewhere = ({ primary, repositoryId }: { primary: boolean; repositoryId: string }): string | undefined => primary ? undefined : repositoryId
  return {
    isThere: folder => fs.existsSync(folder),
    repositories: () => buildableRepositoriesOf(context.project),
    prepare: async input => {
      const prepared = await prepareIsolatedWorktree({ ctx: context, ticketId: id, provider, runId: await freePlace(context.project, id, elsewhere(input)), surface: 'none', repositoryId: elsewhere(input), ...(input.branch ? { branch: input.branch } : {}) })
      // Started before and with no checkout here: another computer may have delivered it, to a branch of this same name, and its push would be refused at the end of the build.
      const branch = input.branch || !readSpecRecord(projectHomeDir(context.project.slug), id)?.mode ? prepared.branch : await renameIfPublished(prepared.worktreePath, prepared.branch)
      return checkoutOf(prepared, branch)
    },
    release: async checkout => {
      const repository = checkout.made && getProjectRepositories(context.project).find(candidate => candidate.id === checkout.repositoryId)
      if (repository) await withRepoLock(repository.path, () => removeWorktree(defaultGitRunner, { repoDir: repository.path, worktreePath: checkout.worktreePath, branch: checkout.branch, deleteBranch: checkout.made === 'checkout-and-branch' }))
    },
    remount: async input => {
      const prepared = await prepareIsolatedWorktree({ ctx: context, ticketId: id, provider, runId: await freePlace(context.project, id, elsewhere(input)), surface: 'none', existingBranch: true, branch: input.branch, repositoryId: elsewhere(input) })
      return checkoutOf(prepared, prepared.branch)
    },
    bringDelivered: async input => {
      const repository = getProjectRepositories(context.project).find(candidate => candidate.id === input.repositoryId)
      if (!repository) return undefined
      return withRepoLock(repository.path, async () => {
        const integration = await resolveIntegrationBranch(defaultGitRunner, { repoDir: repository.path, projectSetting: repository.integrationBranch ?? (input.primary ? getProjectSettings(context.db).integrationBranch : undefined) })
        const brought = await bringDeliveredBranch({ git: defaultGitRunner, fetch: async repoDir => { const fetched = await defaultGitRunner.run(['fetch', 'origin'], repoDir); return fetched.code === 0 ? { ok: true } : { ok: false, error: fetched.stderr.trim() } }, setAside: (checkout, label) => setAsideUncommitted(defaultGitRunner, checkout, label, 'Another computer went on with the Spec it belonged to.'), freeBranchName: (repoDir, preferred) => freeBranchName(defaultGitRunner, repoDir, preferred) },
          { repoDir: repository.path, branch: input.branch, commits: input.commits, integrationBranch: integration.branch, label: `spec-${id}`, ...(input.checkout ? { checkout: input.checkout } : {}) })
        for (const branch of brought?.setAside ?? []) console.info(`[harness] spec ${id}: what this computer had of it before another one went on is in ${branch}`)
        return brought
      })
    },
    copyEnvFiles: async workspace => {
      const repositories = getProjectRepositories(context.project), enabled = getProjectSettings(context.db).worktreeEnvFiles
      for (const checkout of workspace.repositories) {
        const repository = repositories.find(candidate => candidate.id === checkout.id)
        if (repository) await syncWorktreeEnvFiles({ git: defaultGitRunner, repoDir: repository.path, worktreePath: checkout.path, enabled })
      }
    },
    leave: async ({ conversationId, flowId, coreSessionId }) => getAgentChatManager()?.leaveBuild(conversationId, { projectId: context.project.id, flowId, coreSessionId: coreSessionId(context.project.id) }),
  }
}

/** Gives a branch just cut a name the remote does not have, when it has this one. */
async function renameIfPublished(worktreePath: string, branch: string): Promise<string> {
  if ((await defaultGitRunner.run(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], worktreePath)).code !== 0) return branch
  const free = await freeBranchName(defaultGitRunner, worktreePath, branch)
  const renamed = await defaultGitRunner.run(['branch', '-m', branch, free], worktreePath)
  return renamed.code === 0 ? free : branch
}

/**
 * The answer to a merge the person asked for: the Specs it closed are announced first. 409 when GitHub
 * refused one of the pull requests, or Git one of the branches (the ones before it stay merged, and are listed).
 */
export function answerMerge(res: Response, result: MergeResult, announce: (change: SpecChange) => void): void {
  for (const change of result.changes) announce(change)
  const body = { merged: result.merged, queued: result.queued, closed: result.changes.map(change => change.record.id), merge: result.view }
  if (!result.refused) { res.json(body); return }
  const { url, reason, detail } = result.refused
  res.status(409).json({ error: reason === 'failed' ? 'merge-refused' : 'not-mergeable', detail: detail ? `${url}: ${detail}` : `${url}: ${reason}`, details: [reason], ...body })
}

const isPullRequestOf = pullRequestRepositories(defaultExec)
/** Whether a pull request is of one of the Git repositories of the project. */
export function pullRequestsOf(project: RepositoryProject): (prUrl: string) => Promise<boolean> {
  return prUrl => isPullRequestOf(getProjectRepositories(project).filter(({ kind }) => kind === 'git').map(({ path }) => path), prUrl)
}

/** Specrails says something to the agent of a mission: an automatic turn, queued behind the one that runs, and once for each key. */
export const tellMission = (conversationId: string, text: string, key: string): void => { void getAgentChatManager()?.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }) }

/**
 * Reading, merging and asking an agent to put a delivered pull request of the project right: GitHub through `gh`,
 * the agent through an automatic turn in its own conversation (queued behind a turn that runs). What stayed on a
 * branch of this computer, through Git.
 */
export function mergePortsFor(project: RepositoryProject, desktopDb: DbInstance): ResolvePorts {
  return {
    ...prMergePorts(defaultExec, project.path, pullRequestsOf(project)),
    branches: branchMergePorts(project),
    open: openPort(project),
    busy: conversationId => getAgentChatManager()?.isBusy(conversationId) ?? false,
    away: conversationId => unreachable(getAgentConversation(desktopDb, conversationId)) !== null,
    say: tellMission,
  }
}

/** Accepts what the person was shown of what a launch would run, and tells the windows what is different: the checks in use, and the Specs whose proof counts now. What is left to accept. */
export function acceptShownCommands({ project, broadcast }: Pick<ReturnType<ProjectRoutesDeps['ctx']>, 'project' | 'broadcast'>, env: BuildEnv, item: Parameters<typeof acceptCommands>[1], body: unknown): CommandToAccept[] {
  const { commands } = (body ?? {}) as { commands?: unknown }, asked = commandsToAccept(env, item), timestamp = new Date().toISOString()
  if (acceptCommands(env, item, Array.isArray(commands) ? commands.map(String) : [])) broadcast({ type: 'project.settings_changed', projectId: project.id, keys: ['checks'], timestamp })
  const left = commandsToAccept(env, item), waits = new Set(left.map(command => command.hash))
  // What those proofs show counts from now on.
  for (const id of new Set(asked.flatMap(({ spec, hash }) => spec !== undefined && !waits.has(hash) ? [spec] : []))) {
    const message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId: id, summary: summaryOf(env, loadSpec(env, id).record), timestamp }
    broadcast(message)
  }
  return left
}

/** What starting a build needs of the project it is in, besides who asks. `announce`: tells the windows of a change of the Spec. */
export interface BuildStarter { context: ReturnType<ProjectRoutesDeps['ctx']>; env: BuildEnv; desktopDb: DbInstance; author: ChangeAuthor; announce: (change: SpecChange) => void }

/**
 * The building of a saved Spec starts, or goes on: from the launch dialog, or because the person has just agreed to it.
 * `conversationId`: the mission asked for. `engine`, only alone: the agent chosen to build it. `own`: in a conversation
 * of its own, as each Spec of a chain has, and the mission that defined it is put away once nothing else waits in it.
 */
export async function startSpecBuild({ context, env, desktopDb, author, announce }: BuildStarter, id: number, { mode, conversationId: asked, engine: given, own }: { mode: SpecMode; conversationId?: string; engine?: unknown; own?: boolean }): ReturnType<typeof startBuild> {
  // A mission that is not here any more, that another computer still has once this one has the turn of the Spec, or that is archived, builds nothing here.
  // With nobody there to see that it cannot work, neither does one whose agent is not on this computer: it may have been brought from another one.
  const chosen = mode === 'alone' ? cleanEngine(given) : undefined
  const isHers = (mission: { provider: string; model: string | null; reasoning_effort?: string | null }): boolean => !chosen || (chosen.provider === mission.provider && (chosen.model ?? null) === (mission.model || null) && (chosen.effort ?? null) === (mission.reasoning_effort || null))
  const canBuild = (conversationId: string, unknown = false): boolean => { const mission = getAgentConversation(desktopDb, conversationId); return mission ? !unreachable(mission) && (mode === 'live' || (isProviderUsable(mission.provider) && isHers(mission))) : unknown }
  const last = loadSpec(env, id).record.conversationId
  let opened: string | undefined
  const engine = chosen ?? builderEngine(desktopDb, env, id, asked && canBuild(asked) ? [asked] : [last, asked], context.project)
  const started = await startBuild(author, env, id, mode, buildStartDeps(context, id, engine.provider), record => {
    if (!own) {
      if (asked && canBuild(asked, true)) return asked
      if (record.conversationId && canBuild(record.conversationId)) return undefined
    }
    // A Spec that no conversation defined (a card written by hand, one an MCP client created) is
    // built by an agent of its own: like each Spec of a chain, it gets a conversation, which the
    // person opens to follow it. Without one, nothing would ever push its rail. So is one whose
    // mission cannot build it any more, by an agent set as that one's was.
    const conversation = createAgentConversation(desktopDb, { provider: engine.provider, model: engine.model ?? null, reasoningEffort: engine.effort ?? null, pinnedProjectId: context.project.id, title: buildingTitle(record) })
    getAgentChatManager()?.notifyConversationCreated(conversation.id)
    return opened = conversation.id
  }, {
    // A Spec of a chain keeps the chain's order: only its first one to be built starts by itself.
    refuse: record => {
      const refusal = record.state === 'saved' ? chainStartRefusal(env, id) : null
      if (refusal) throw new SpecRecordError('in-chain', refusal)
      // What was left for an hour starts nothing that somebody has already started: from here on it is theirs.
      if (author.via === 'schedule' && record.state !== 'saved' && record.state !== 'stopped') throw new SpecRecordError('invalid-state', `The Spec is ${record.state}.`)
    },
  })
  // A launch, or a relaunch after a stop: the supervisor starts over with this Spec.
  resetRailState(env, id)
  announce(started.change)
  // Built without them, it goes on in the conversation that was opened for it: the mission it was defined in is over.
  if (mode === 'alone' && opened && started.from.state === 'saved') putAwayWhenDone({ desktopDb, env, broadcast: context.broadcast }, missionsOf(env, started.from).find(mission => mission), opened)
  // The first Spec of a chain not launched: the chain runs from here on, and its next Specs follow on the same branch.
  const adopted = started.from.state === 'saved' ? adoptChainOf(env, id) : undefined
  if (adopted) {
    const message: SpecChainUpdatedMessage = { type: 'spec_chain_updated', projectId: context.project.id, chainId: adopted.id, chain: chainView(env, adopted), timestamp: new Date().toISOString() }
    context.broadcast(message)
  }
  // What the checks say on the unchanged code, measured while the checkout is still fresh.
  if (started.created) void measureBaselineInBackground(context.project.id, env, id, error => console.warn(`[harness] baseline of spec ${id} was not measured:`, error instanceof Error ? error.message : error))
  // A live build starts with the agent at work: pressing "build it live" is the go-ahead, and nothing
  // else would tell the agent (a rail gets its start from the supervisor). Once per start, and to each
  // mission it passes to: the one that was at it has just been stopped.
  const builder = started.change.record.conversationId
  if (mode === 'live' && (started.from.state !== 'building' || started.from.conversationId !== builder) && started.change.record.state === 'building' && builder) {
    tellMission(builder, LIVE_START_TEXT, `${liveStartKey(context.project.id, id)}${started.change.record.updatedAt}`)
  }
  return started
}
/** The key under which a delivery of a Spec runs: a second one that is asked for joins it. */
export const deliveryKey = (projectId: string, id: number): string => `${specJobs(projectId, id)}deliver`

function reviewDeps({ context: { project }, env, desktopDb }: BuildStarter, id: number): ReviewDeps {
  const { conversationId } = loadSpec(env, id).record, host = getHarnessSessionHost()
  const reviewer = readReviewer(env.projectHome, conversationId ? getAgentConversation(desktopDb, conversationId) : undefined, (project as { provider?: string }).provider)
  const said = 'Agent sessions are not available, so the work cannot be reviewed.'
  if (!host) throw new HarnessFailure(said, undefined, { of: reviewer.driver, why: 'engine', said })
  return { host, scope: project.slug, reviewer }
}
function deliverDeps(starter: BuildStarter, id: number): DeliverDeps {
  const { context, env, desktopDb } = starter, agent = builderActs(context.agentAudit, desktopDb, loadSpec(env, id).record.conversationId)
  return {
    review: reviewDeps(starter, id),
    commit: (checkout, message) => commitWorktreeAndVerify(defaultGitRunner, checkout.path, message, workExclusions(checkout)),
    head: async checkout => { const head = await defaultGitRunner.run(['rev-parse', 'HEAD'], checkout.path); return head.code === 0 ? head.stdout.trim() : null },
    hasRemote: checkout => hasOrigin(defaultGitRunner, checkout.path),
    publish: (checkout, title, body) => publishDraftPr(defaultExec, { repoDir: checkout.path, branch: checkout.branch, baseBranch: checkout.baseBranch ?? 'main', title, body }),
    push: checkout => pushBranch(defaultExec, { repoDir: checkout.path, branch: checkout.branch, baseBranch: checkout.baseBranch ?? 'main' }),
    pullRequest: async (checkout, prUrl) => await isPullRequestOf([checkout.path], prUrl) ? readPrLifecycle(defaultExec, checkout.path, prUrl) : 'foreign',
    describe: async (checkout, prUrl, body) => { if (await isPullRequestOf([checkout.path], prUrl)) await defaultExec.run('gh', ['pr', 'edit', prUrl, '--body', body], checkout.path) },
    // A Spec of a chain goes to the chain's pull request, and leaves its part written for the next one.
    shared: record => sharedDelivery(env, record),
    keepSummary: summary => storeDeliverySummary(env, id, summary),
    // Their yes, passed on by the agent, is something they have written since they were asked, and it says yes.
    theirYes: (words, askedAt) => {
      const { conversationId } = loadSpec(env, id).record
      if (!conversationId) return {}
      const said = personSaid(desktopDb, conversationId, answersFrom(askedAt), words)
      const no = said ? whyNotTheirYes(desktopDb, said, words, 'deliver') : 'That is not something they wrote since they were asked: ask them and wait for their answer, or let them press Deliver.'
      return no ? { no } : { told: toldBefore(desktopDb, conversationId, said!) }
    },
    wroteSince: at => { const { conversationId } = loadSpec(env, id).record; return !!conversationId && personWroteSince(desktopDb, conversationId, Date.parse(at)) },
    ...(agent ? { agent } : {}),
  }
}
/** What was not there when a delivery needed it: the same can go out later. A refusal that begins with `cloud-` says nothing against the Spec, only that whose turn it is cannot be asked now. */
const neededBy = (error: unknown): Needs | undefined => error instanceof HarnessFailure ? error.needs : error instanceof SpecRecordError && error.code.startsWith('cloud-') ? { of: GIT, why: 'network', said: error.message } : undefined
/** The gate, as a work that goes on whoever waits for it: how it ends is noted for the supervisor, and told to whoever shows the Spec. */
const delivery = (starter: BuildStarter, id: number, options: Omit<DeliverOptions, 'onProgress' | 'signal'> = {}) => async (job: { progress: (line: string) => void; signal: AbortSignal }): Promise<DeliveryAnswer> => {
  const { context: { project, broadcast }, env, author, announce } = starter
  const note = (ended: Parameters<typeof noteDelivery>[2]): void => { try { noteDelivery(env, id, ended) } catch { /* the note is a convenience, never a reason to fail */ } }
  try {
    const ended = await deliver(author, env, id, deliverDeps(starter, id), { ...options, onProgress: job.progress, signal: job.signal })
    note(ended.delivered ? 'delivered' : 'refused')
    if (ended.delivered) {
      const { conversationId, savedAt, mode, later } = ended.change.record
      announce(ended.change)
      return deliveryAnswer(ended, conversationId ? endMissionPlan(conversationId, savedAt) : [], mode === 'alone' ? [] : later)
    }
    // What the gate found (a review round, proofs that passed) is already written: show it.
    try { const { record } = loadSpec(env, id), message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId: id, summary: summaryOf(env, record), timestamp: new Date().toISOString() }; broadcast(message) } catch { /* the answer below is what matters */ }
    return deliveryAnswer(ended)
  } catch (error) {
    if (!(error instanceof SpecNotFoundError)) note(neededBy(error) ?? (error instanceof SpecRecordError ? 'refused' : 'failed'))
    throw error
  }
}
/** Asks again for a delivery that could not go out, without a turn of its agent: Specrails, once what it waited for may be there. */
export function repeatDelivery(starter: BuildStarter, id: number): void { void startOrJoin(deliveryKey(starter.context.project.id, id), delivery(starter, id), 0).catch(() => undefined) }

/** What the key of the turn that starts a live build begins with. */
export const liveStartKey = (projectId: string, id: number): string => `spec-live-start:${projectId}:${id}:`

export function registerTicketBuildRoutes(deps: ProjectRoutesDeps): void {
  const { router, ctx, registry } = deps
  const envOf = (req: Request): BuildEnv => envOfRequest(deps, req)
  /** The supervisor counts failures of Specrails itself in a row; anything that works clears the count. */
  const outcome = (req: Request, id: number, failed: boolean): void => { try { noteHarnessOutcome(envOf(req), id, failed) } catch { /* the count is a convenience, never a reason to fail */ } }
  const fail = (res: Response, error: unknown, what: string, about?: { req: Request; id: number }): void => {
    if (error instanceof SpecNotFoundError) { res.status(404).json({ error: 'spec_not_found' }); return }
    if (about && !(error instanceof SpecRecordError)) outcome(about.req, about.id, true)
    if (error instanceof HarnessFailure) { answerHarnessFailure(res, error); return }
    if (error instanceof SpecRecordError) { res.status(error.code.startsWith('unknown') ? 404 : 409).json({ error: error.code, detail: error.message, ...(error.details ? { details: error.details } : {}) }); return }
    console.error(`[project-router] spec build ${what} error:`, error)
    res.status(502).json({ error: 'specrails_failure', detail: error instanceof Error ? error.message : String(error) })
  }
  const announce = (req: Request, change: SpecChange): void => {
    const { broadcast, ticketWatcher, project } = ctx(req)
    const timestamp = new Date().toISOString()
    if (change.cardChanged) {
      ticketWatcher.notifyDesktopWrite(change.revision)
      const card: TicketUpdatedMessage = { type: 'ticket_updated', ticket: change.ticket as unknown as LocalTicket, projectId: project.id, timestamp }
      broadcast(card)
    }
    const message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId: change.record.id, summary: summaryOf(envOf(req), change.record), timestamp }
    broadcast(message)
  }
  const text = (value: unknown): string => typeof value === 'string' ? value : ''
  const broadcastRecord = (req: Request, ticketId: number, summary: SpecSummary): void => {
    const { broadcast, project } = ctx(req)
    const message: SpecRecordUpdatedMessage = { type: 'spec_record_updated', projectId: project.id, ticketId, summary, timestamp: new Date().toISOString() }
    broadcast(message)
  }
  /** How long a call waits for its work: what it asks for, and less than whoever asks waits for an answer before it takes the call for lost. */
  const waitOf = (req: Request, value: unknown): number => {
    const asked = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : DEFAULT_WAIT_MS, caller = callerOf(req)
    const mission = caller.kind === 'agent' && caller.mission ? getAgentConversation(registry.desktopDb, caller.mission) : undefined
    return mission?.provider === 'codex' ? Math.min(asked, Math.max(0, codexToolLimitMs() - ANSWER_MARGIN_MS)) : asked
  }
  const jobKey = (req: Request, id: number, kind: string): string => `${specJobs(ctx(req).project.id, id)}${kind}`
  const delivering = (req: Request, id: number): boolean => isDelivering(ctx(req).project.id, id)
  /** Where they can see it, while it waits for their word: beside the question of delivering it goes the way to look at it. */
  const toSee = async (req: Request, env: BuildEnv, record: SpecRecord): Promise<{ seeAt?: AppUrls }> => {
    const mission = record.conversationId
    if (!mission || !deliveryWaiting(env, getHarnessConversationFacts(), record, delivering(req, record.id))) return {}
    const seeAt = await whereToSee(listBackgroundProcesses({ projectId: ctx(req).project.id, chatId: mission }), lastSaidByAgent(registry.desktopDb, mission, 5))
    return seeAt ? { seeAt } : {}
  }
  const starterOf = (req: Request, env = envOf(req)): BuildStarter => ({ context: ctx(req), env, desktopDb: registry.desktopDb, author: changeAuthor(req), announce: change => announce(req, change) })
  /** With nobody there the delivery goes out by itself later; with the person present it is theirs to say. */
  const notNow = (env: BuildEnv, id: number): string => NOT_NOW[(loadSpec(env, id).record.mode ?? 'live') === 'live' ? 'live' : 'alone']
  /** The mission whose agent asks for a delivery with the person present: the one that is told how it ended when its call is not there any more. */
  const askingMission = (req: Request, id: number): string | null => { const caller = callerOf(req); return caller.kind === 'agent' && (loadSpec(envOf(req), id).record.mode ?? 'live') === 'live' ? caller.mission : null }
  const tellAgent = (req: Request, id: number, mission: string, ended: Promise<DeliveryAnswer>): void => {
    const { id: projectId } = ctx(req).project, env = envOf(req), manager = getAgentChatManager()
    const isGoingOn = (): boolean => { try { return ['building', 'delivered'].includes(loadSpec(env, id).record.state) } catch { return false } }
    // Whoever stopped the build has nothing to tell its agent.
    const said = ended.then(deliveryEnded, error => `The delivery you asked for ended without a result: ${error instanceof Error ? error.message : String(error)} ${neededBy(error) ? NOT_NOW.live : 'Call deliver again once; if it ends the same way, tell the person.'}`).then(text => isGoingOn() ? text : undefined)
    tellHowItEnds(deliveryKey(ctx(req).project.id, id), said, { busy: () => manager?.isBusy(mission) ?? false, say: text => { endHeard(deliveryKey(ctx(req).project.id, id)); tellMission(mission, text, `spec-delivery:${projectId}:${id}:${Date.now()}`) } })
  }

  // GET /:projectId/conversations/:conversationId/spec: the Spec a conversation is defining, has saved or is building, and where its checkouts are; null when it has none, as most do.
  // `plan`: the plan that went with it to another one. `beside`: the other Intents it is defining. `build`: the one that it built last, when that is another: whoever builds goes on with it (its pull request's checks fail) while the next one is defined.
  router.get('/:projectId/conversations/:conversationId/spec', (req: Request, res: Response) => {
    const env = envOf(req), conversationId = String(req.params.conversationId), shown = specsOfMission(env, conversationId), build = buildOfConversation(env, conversationId)
    if (!shown) { res.json(null); return }
    const placeOf = ({ id }: { id: number }) => ({ id, repositories: (checkoutsInUse(env.projectHome, id)?.repositories ?? []).map(({ id: repository, name, path: folder }) => ({ id: repository, name, path: folder })) })
    res.json({ ...shown, ...placeOf(shown), ...(build && build.id !== shown.id ? { build: placeOf(build) } : {}) })
  })

  /** Why no rail of this project may work now: a spending limit of the project or of the app is used up. */
  const limitSpent = (req: Request): string | null => ctx(req).dailyBudgetRejection?.()?.detail ?? null

  // GET /:projectId/tickets/:id/build/commands: what building it here would run that was written elsewhere and is not accepted on this computer.
  router.get('/:projectId/tickets/:id/build/commands', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try { res.json({ commands: commandsToAccept(envOf(req), { spec: id }) }) } catch (error) { fail(res, error, 'read the commands of') }
  })
  // POST /:projectId/tickets/:id/build/commands/accept { commands: [hash…] }: the person accepts the ones they were shown. It answers with what is left.
  router.post('/:projectId/tickets/:id/build/commands/accept', onlyPersonHere, (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try { res.json({ commands: acceptShownCommands(ctx(req), envOf(req), { spec: id }, req.body) }) } catch (error) { fail(res, error, 'accept the commands of') }
  })

  // POST /:projectId/tickets/:id/build/start { mode: live | alone, conversationId?, engine? }: the person starts building, or goes on.
  // `engine` { provider, model?, effort? }, only alone: the agent they chose to build it, in a conversation of its own.
  router.post('/:projectId/tickets/:id/build/start', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { mode?: unknown; conversationId?: unknown; engine?: unknown }
    if (body.mode !== 'live' && body.mode !== 'alone') { res.status(400).json({ error: 'mode must be live or alone' }); return }
    // Nobody is there to watch the spend of a rail: one is not launched while a spending limit of the
    // project or of the app is used up. A live build goes on: the person is there.
    const spent = body.mode === 'alone' ? ctx(req).dailyBudgetRejection?.() : null
    if (spent) { res.status(409).json(spent); return }
    try {
      const env = envOf(req), asked = typeof body.conversationId === 'string' && body.conversationId ? body.conversationId : undefined
      const mode = body.mode, start = (): ReturnType<typeof startSpecBuild> => startSpecBuild(starterOf(req, env), id, { mode, ...(asked ? { conversationId: asked } : {}), engine: body.engine })
      const tell = (): void => { try { broadcastRecord(req, id, summaryOf(env, loadSpec(env, id).record)) } catch { /* its card is not there any more: the answer says so */ } }
      // Everywhere it is shown says that it is starting, for as long as its checkouts take.
      const started = await (loadSpec(env, id).record.state === 'saved' ? aboutToStart(env, { spec: id }, mode, () => { tell(); return start() }).finally(tell) : start())
      res.json({ record: started.change.record, summary: summaryOf(env, started.change.record), workspace: started.workspace, created: started.created })
    } catch (error) { fail(res, error, 'start') }
  })

  // GET /:projectId/tickets/:id/build/state: the Spec and what stands between it and a delivery.
  router.get('/:projectId/tickets/:id/build/state', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), read = await specState(env, id)
      const shown = shownIntent(env, read.record), state = shown === read.record ? read : { ...read, record: shown, summary: summaryOf(env, shown) }
      const summary = withDelivery(env, ctx(req).project.id, state.record, state.summary)
      const told = env.ownership?.told?.(id), usage = specUsage(state.record, getHarnessConversationFacts(), told), last = read.notKnown ? undefined : readStoredVerification(env.projectHome, id).last
      const rail = readRailState(env, id), isThere = told?.there !== undefined
      const standing = !onRail(state.record) ? undefined : isThere ? railStandingThere(state.record, rail, told!) : railStanding(state.record, rail, usage, delivering(req, id), !!limitSpent(req))
      const wait = !isThere && standing?.startsWith('paused-') ? railWait(rail, usage) : undefined
      res.json({ ...state, summary, supervisor: railLog(env, id, getHarnessGaps()), ...(usage ? { usage } : {}), ...(last ? { lastVerification: { ...verificationForAgent(last), at: last.completedAt, candidateHash: last.candidateHash } } : {}),
        ...(standing ? { standing } : {}), ...(wait ? { wait } : {}),
        // The person wrote to a rail: when nobody says anything for a while, it goes on by itself.
        ...(state.record.mode === 'live' && state.record.state === 'building' && rail?.leftAt ? { goesBack: true } : {}),
        delivering: isThere ? !!told!.there?.delivering : delivering(req, id),
        ...(told?.there === undefined ? { ...await toSee(req, env, state.record), ...await withoutCommits(ctx(req).project, state.record) } : {}),
        // An Intent: whether saving it will first put something in front of the fresh reader.
        ...(state.record.state === 'intent' ? { unread: intentUnread(state.record) } : {}), ...repositoriesToShow(ctx(req).project),
        // Whether the person can still take back their last gesture on it, and what stands of a yes that waited for it to be read:
        // what follows then, or why it holds no more, with the Intent as they had it when they gave it.
        ...(await isUndoable(env, state.record, checkoutLooks(ctx(req).agentAudit)) ? { undoable: true } : {}), ...yesOn(env, { spec: id }), ...(state.record.state === 'intent' ? { had: hadInFront(env, id) } : {}) })
    } catch (error) { fail(res, error, 'read') }
  })

  // GET /:projectId/spec-rails: the Specs being built with nobody present, one row each.
  router.get('/:projectId/spec-rails', (req: Request, res: Response) => {
    try {
      const spent = limitSpent(req)
      res.json({ rails: railRows(envOf(req), { facts: getHarnessConversationFacts(), delivering: id => delivering(req, id), limitSpent: () => spent }), capacity: railCapacity(registry.desktopDb), ...(spent ? { limitSpent: spent } : {}) })
    } catch (error) { fail(res, error, 'list the rails of') }
  })

  // GET /:projectId/spec-rails/archived: what is over, the newest first: chains and Specs built alone, completed or cancelled.
  router.get('/:projectId/spec-rails/archived', (req: Request, res: Response) => {
    try { res.json({ archived: archivedRails(envOf(req)) }) } catch (error) { fail(res, error, 'list the archived rails of') }
  })

  // POST /:projectId/tickets/:id/build/decisions { text, reason, criteria?, outsideSpec?, replaces?, beforePublishing?, words? }, or several: { decisions: [{ … }], words? }
  // `replaces`: the earlier ones that no longer hold. `beforePublishing`: something only the person can give was left empty. `words`: what they wrote asking for it, which makes it theirs.
  router.post('/:projectId/tickets/:id/build/decisions', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { decisions?: unknown; words?: unknown }
    try {
      const env = envOf(req), { record } = loadSpec(env, id)
      const said = body.words === undefined ? undefined : theirWords(registry.desktopDb, env, req, body.words, missionsOf(env, record), aboutAmending(env, record), 'change').said
      const decided = decide(env, id, decisionInputs(body), said)
      announce(req, decided)
      res.json(Array.isArray(body.decisions) ? { decisions: decided.decisions } : { decision: decided.decisions[0] })
    } catch (error) { fail(res, error, 'decide') }
  })

  // PUT /:projectId/tickets/:id/build/decisions/:decision/filled-in { filledIn }: the person says that what was left empty for them is filled in, or that it is not.
  router.put('/:projectId/tickets/:id/build/decisions/:decision/filled-in', onlyPerson, (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), change = markFilledIn(changeAuthor(req), env, id, String(req.params.decision), (req.body as { filledIn?: unknown } | undefined)?.filledIn !== false)
      announce(req, change)
      res.json({ record: change.record, summary: summaryOf(env, change.record) })
    } catch (error) { fail(res, error, 'fill in') }
  })

  // POST /:projectId/tickets/:id/build/amendments { change, criterionId?, text?, kind?, shown?, reason, words? }, or several, all or none: { amendments: [{ … }], reason?, words? }
  // `words`: what the person wrote asking for it. It is theirs then, and applies at once.
  router.post('/:projectId/tickets/:id/build/amendments', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { amendments?: unknown; words?: unknown }, asked = amendmentInputs(body)
    if (!asked) { res.status(400).json({ error: 'change must be added, changed or retired' }); return }
    try {
      const env = envOf(req), { record } = loadSpec(env, id)
      const said = body.words === undefined ? undefined : theirWords(registry.desktopDb, env, req, body.words, missionsOf(env, record), aboutAmending(env, record), 'change').said
      const amended = amendByAgent(env, id, asked, said), { amendments, record: { state, conversationId, criteria } } = amended
      announce(req, amended)
      res.json({ ...(Array.isArray(body.amendments) ? { amendments } : { amendment: amendments[0] }), criteria: criteria.filter(criterion => !criterion.retiredBy), spec: { state, ...(conversationId ? { conversationId } : {}) } })
    } catch (error) { fail(res, error, 'amend') }
  })

  // POST /:projectId/tickets/:id/build/proofs { criterionId, kind: test | evidence | note, command?, artifact?, note?, waitMs? }, or several: { proofs: [{ … }], waitMs? }
  // Several run together, and each stands by itself: the ones that pass are registered, and `refused` says why the others are not.
  router.post('/:projectId/tickets/:id/build/proofs', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { proofs?: unknown; waitMs?: unknown }, proofs = proofInputs(body)
    if (!proofs) { res.status(400).json({ error: 'kind must be test, evidence or note' }); return }
    try {
      const env = envOf(req)
      const answer = await startOrJoin(jobKey(req, id, `prove:${JSON.stringify(proofs)}`), job => prove(env, id, proofs, { onProgress: job.progress, signal: job.signal }), waitOf(req, body.waitMs), '')
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs, lastLine: answer.lastLine }); return }
      const { change, result, refused } = answer.value, verification = result ? { verification: verificationForAgent(result) } : {}
      if (change) announce(req, change)
      if (Array.isArray(body.proofs)) { res.json({ proven: proofs.map(proof => proof.criterionId).filter(criterion => !refused.some(item => item.criterionId === criterion)), refused: refusedProofs(refused), ...verification }); return }
      if (refused[0]) throw refused[0].error
      res.json({ proof: change?.record.proofs.find(proof => proof.criterionId === proofs[0]!.criterionId), ...verification })
    } catch (error) { fail(res, error, 'prove', { req, id }) }
  })

  // POST /:projectId/tickets/:id/build/verify { only?, waitMs? }: starts a verification, or joins the one running.
  router.post('/:projectId/tickets/:id/build/verify', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { only?: unknown; waitMs?: unknown }
    const only = Array.isArray(body.only) && body.only.length ? body.only.map(String) : undefined
    try {
      const env = envOf(req)
      const answer = await startOrJoin(jobKey(req, id, `verify:${only?.join(',') ?? 'all'}`), job => verify(env, id, only, { onProgress: job.progress, signal: job.signal }), waitOf(req, body.waitMs), '')
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs, lastLine: answer.lastLine }); return }
      outcome(req, id, false)
      if (answer.value.change) announce(req, answer.value.change)
      res.json({ verification: verificationForAgent(answer.value.result) })
    } catch (error) { fail(res, error, 'verify', { req, id }) }
  })

  // POST /:projectId/tickets/:id/build/review-ahead { proofs?, decisions?, left? }: the work is written, and whoever built it is about to try it. Its full review
  // starts meanwhile, with how each criterion will be shown. Answers at once { reading } (false: it is not the full review that comes next, or nothing is written yet) and the proofs that cannot stand.
  router.post('/:projectId/tickets/:id/build/review-ahead', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { proofs?: unknown; decisions?: unknown }, proofs = Array.isArray(body.proofs) ? proofInputs(body) : []
    if (!proofs) { res.status(400).json({ error: 'kind must be test, evidence or note' }); return }
    try {
      const env = envOf(req), dependencies = reviewDeps(starterOf(req, env), id)
      if (delivering(req, id)) throw new SpecRecordError('invalid-state', 'It is being delivered already, and reviewed with it.')
      if (Array.isArray(body.decisions) && body.decisions.length) announce(req, decide(env, id, decisionInputs(body)))
      const left = leftInputs(body)
      if (left.length) announce(req, leaveRemarks(env, id, left))
      const { candidate, own, refused } = proofsToRun(env, id, proofs)
      const answer = await startOrJoin(jobKey(req, id, 'review'), async job => { const reviewed = await reviewAhead(env, id, dependencies, candidate, verifiedCommands(env, candidate, own), job.signal); if (reviewed) announce(req, reviewed.change); return reviewed }, 0)
      res.status(202).json({ reading: answer.running || !!answer.value, refused: refusedProofs(refused) })
    } catch (error) { fail(res, error, 'review ahead') }
  })

  // POST /:projectId/tickets/:id/build/deliver { proofs?, decisions?, left?, byPerson?, personSaidYes?, words?, acceptOpenFindings?, acceptFindings?, waitMs? }: the gate. Starts a delivery, joins the one running, or tells whoever was waiting for it how it ended.
  // `proofs` and `decisions` are what the agent has not registered yet, and `left` the remarks of the review that it leaves, with why. `byPerson`, `acceptOpenFindings` and `acceptFindings` (the ids of the ones they saw) are the person's own word; the
  // agent's tool never sends any. `personSaidYes` is the agent's: with the person present, its first request stops once everything passes, it asks, and passes their yes on with
  // the `words` they wrote, which are looked for in their mission.
  router.post('/:projectId/tickets/:id/build/deliver', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    const body = (req.body ?? {}) as { proofs?: unknown; decisions?: unknown; acceptOpenFindings?: unknown; acceptFindings?: unknown; byPerson?: unknown; personSaidYes?: unknown; words?: unknown; waitMs?: unknown }, { waitMs, ...asked } = body
    const proofs = Array.isArray(body.proofs) ? proofInputs(body) : []
    if (!proofs) { res.status(400).json({ error: 'kind must be test, evidence or note' }); return }
    try {
      const env = envOf(req), key = deliveryKey(ctx(req).project.id, id), mission = askingMission(req, id)
      deliveryAnswered(key)
      // Written before anything else: a call that joins the delivery that is running brings its own.
      if (Array.isArray(body.decisions) && body.decisions.length) announce(req, decide(env, id, decisionInputs(body)))
      const left = leftInputs(body)
      if (left.length) announce(req, leaveRemarks(env, id, left))
      // Whoever shows the Spec is told how it ended, also when nobody is waiting for the answer any more.
      const reading = runningJob(jobKey(req, id, 'review'))?.promise
      const answer = await startOrJoin(key, delivery(starterOf(req, env), id, {
        ...(reading ? { reading } : {}), ...(proofs.length ? { proofs } : {}), ...(body.acceptOpenFindings === true ? { acceptOpenFindings: true } : {}), ...(Array.isArray(body.acceptFindings) ? { acceptFindings: body.acceptFindings.map(String) } : {}),
        ...(body.byPerson === true ? { byPerson: true } : {}), ...(body.personSaidYes === true ? { personSaidYes: true, words: text(body.words) } : {}),
      }), waitOf(req, waitMs), Object.keys(asked).length ? JSON.stringify(asked) : '')
      if (answer.running) {
        if (mission) tellAgent(req, id, mission, endOfJob(key) as Promise<DeliveryAnswer>)
        res.status(202).json({ running: true, elapsedMs: answer.elapsedMs, lastLine: answer.lastLine })
        return
      }
      // The call may have been cut on the agent's side while it waited: then nobody reads this.
      if (mission && (res.destroyed || getAgentChatManager()?.isBusy(mission) === false)) tellAgent(req, id, mission, Promise.resolve(answer.value))
      else deliveryAnswered(key)
      res.json(answer.value)
    } catch (error) {
      // What it needs is not there now: it is no failure of Specrails, and its agent is not told to stop. The person reads what is not there by its own code.
      if (neededBy(error) && callerOf(req).kind === 'agent') { res.status(409).json({ error: 'not-now', detail: (error as Error).message, details: [notNow(envOf(req), id)] }); return }
      fail(res, error, 'deliver')
    }
  })

  // POST /:projectId/tickets/:id/build/stop { reason, rule?, words? }: with the person there, only when they ask for it. A rail ends without a delivery because it needs what only a person has:
  // a key or an account (`personOnly`), or the person's leave to go past the machine rule (`machine`) or the bar (`keepTheBar`).
  router.post('/:projectId/tickets/:id/build/stop', (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req)
      const { rule: asked, words, reason } = (req.body ?? {}) as { rule?: unknown; words?: unknown; reason?: unknown }
      if ((loadSpec(env, id).record.mode ?? 'live') !== 'alone') {
        onlyIfTheyStop(registry.desktopDb, req, words)
        // The turn of its agent goes on: it has to tell them.
        const stopped = stopByHand(changeAuthor(req), env, ctx(req).project.id, id, () => {}, { rule: 'person', reason: text(reason) })
        announce(req, stopped)
        res.json({ stopped: true, stop: stopped.record.stop })
        return
      }
      const rule = asked === 'machine' || asked === 'keepTheBar' ? asked : 'personOnly'
      const change = stop(changeAuthor(req), env, id, { rule, reason: text(reason) })
      announce(req, change)
      res.json({ stopped: true, stop: change.record.stop })
    } catch (error) { fail(res, error, 'stop') }
  })

  // POST /:projectId/tickets/:id/build/stop-by-person: the person stops the build, live or alone. Its work stays in its checkout.
  // An agent never stops one this way: it says why it cannot go on (`/build/stop`).
  router.post('/:projectId/tickets/:id/build/stop-by-person', onlyPerson, (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const change = stopByHand(changeAuthor(req), envOf(req), ctx(req).project.id, id, conversationId => { getAgentChatManager()?.abort(conversationId) })
      announce(req, change)
      res.json({ record: change.record, summary: summaryOf(envOf(req), change.record) })
    } catch (error) { fail(res, error, 'stop') }
  })

  // POST /:projectId/tickets/:id/build/retry: the person says that what it waits for is there. Everything that waits for the same is tried at once.
  router.post('/:projectId/tickets/:id/build/retry', onlyPerson, (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), of = waitsFor(env, loadSpec(env, id).record, getHarnessConversationFacts())
      if (!of) throw new SpecRecordError('invalid-state', 'It waits for nothing that can be tried again.')
      tryAgain(of)
      res.json({ retrying: of })
    } catch (error) { fail(res, error, 'retry') }
  })

  // POST /:projectId/tickets/:id/build/review: the person asks for a new full review.
  router.post('/:projectId/tickets/:id/build/review', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), dependencies = reviewDeps(starterOf(req, env), id)
      const answer = await startOrJoin(jobKey(req, id, 'review'), job => reviewSpec(env, id, dependencies, { full: true, signal: job.signal }), waitOf(req, (req.body as { waitMs?: unknown } | undefined)?.waitMs), '')
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs }); return }
      announce(req, answer.value.change)
      res.json({ round: answer.value.round, findings: answer.value.change.record.findings.filter(finding => finding.state === 'open') })
    } catch (error) { fail(res, error, 'review') }
  })

  // GET /:projectId/tickets/:id/build/merge: whether what the Spec delivered can be merged now, read from GitHub, or from Git where there is no remote.
  router.get('/:projectId/tickets/:id/build/merge', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try { res.json({ merge: await specMergeView(envOf(req), id, mergePortsFor(ctx(req).project, registry.desktopDb)) }) } catch (error) { fail(res, error, 'merge state') }
  })

  // POST /:projectId/tickets/:id/build/merge: the person merges what the Spec delivered, once it can be merged.
  router.post('/:projectId/tickets/:id/build/merge', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), ports = mergePortsFor(ctx(req).project, registry.desktopDb)
      const answer = await startOrJoin(jobKey(req, id, 'merge'), () => mergeSpec(env, id, ports), waitOf(req, (req.body as { waitMs?: unknown } | undefined)?.waitMs))
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs }); return }
      answerMerge(res, answer.value, change => announce(req, change))
    } catch (error) { fail(res, error, 'merge') }
  })

  // POST /:projectId/tickets/:id/build/pull-request: the person has the pull request of the delivery opened, when it could not be. Nothing is delivered again. It answers the merge as it stands then.
  router.post('/:projectId/tickets/:id/build/pull-request', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), ports = mergePortsFor(ctx(req).project, registry.desktopDb)
      const answer = await startOrJoin(jobKey(req, id, 'pull-request'), () => openSpecPullRequest(env, id, ports), waitOf(req, (req.body as { waitMs?: unknown } | undefined)?.waitMs))
      if (answer.running) { res.status(202).json({ running: true, elapsedMs: answer.elapsedMs }); return }
      for (const change of answer.value.changes) announce(req, change)
      res.json({ merge: answer.value.view })
    } catch (error) { fail(res, error, 'open the pull request of') }
  })

  // POST /:projectId/tickets/:id/build/resolve: the person asks the Spec's agent to put right what holds the merge back
  // (a conflict, failing checks, a branch to bring up to date). It answers the merge as it stands, with the agent at it.
  router.post('/:projectId/tickets/:id/build/resolve', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const env = envOf(req), merge = await resolveSpec(env, ctx(req).project.id, id, mergePortsFor(ctx(req).project, registry.desktopDb))
      if (merge.resolving) broadcastRecord(req, merge.resolving.spec, summaryOf(env, loadSpec(env, merge.resolving.spec).record))
      res.json({ merge })
    } catch (error) { fail(res, error, 'resolve') }
  })

  // POST /:projectId/tickets/:id/build/take-back { reason }: the person takes a delivery back; its pull requests are closed.
  router.post('/:projectId/tickets/:id/build/take-back', async (req: Request, res: Response) => {
    const id = requireParsedTicketIdParam(req, res)
    if (id === null) return
    try {
      const change = await takeBackDelivery(changeAuthor(req), envOf(req), id, text((req.body as { reason?: unknown } | undefined)?.reason), {
        isOurs: pullRequestsOf(ctx(req).project),
        close: async prUrl => {
          const closed = await defaultExec.run('gh', ['pr', 'close', prUrl], ctx(req).project.path)
          if (closed.code !== 0) throw new Error((closed.stderr || closed.stdout).trim().split('\n')[0] || `gh exited ${closed.code}`)
        },
      }, takeBackInChain(envOf(req), id))
      announce(req, change)
      res.json({ record: change.record, summary: summaryOf(envOf(req), change.record) })
    } catch (error) { fail(res, error, 'take back') }
  })
}
