/**
 * Whether something could be built now, asked for real: its agent, its repositories, its commands and the place it needs. For what the
 * person leaves for an hour, for what they launch by hand, and for what another of their computers or their phone asks of this one.
 */
import { randomBytes } from 'crypto'
import fs from 'fs'
import { getProjectSettings } from './db'
import { passingDeliveryFailure } from './delivery-failure'
import { fetchOrigin, hasOrigin, resolveIntegrationBranch } from './integration-branch'
import { getProjectRepositories } from './project-repositories'
import type { ProjectContext } from './project-registry'
import { getDetectionSnapshot } from './provider-detection'
import { getAdapter, hasAdapter } from './providers'
import { providerName } from './providers/names'
import { passingFailure, type PassingFailure } from './turn-failure'
import type { defaultGitRunner } from './worktree-manager'
import { createFileSummaryGenerator } from './modules/code/runtime/file-summary-generator'
import { isCredentialFailure, type Exec } from './modules/delivery/runtime/pr-publisher'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { chainRecords, loadChain } from './modules/harness/runtime/chain-service'
import { commandsToAccept } from './modules/harness/runtime/launch-commands'
import type { ConversationFactsReader } from './modules/harness/runtime/rail-view'
import type { FoundLack, Scheduled } from './modules/schedule/domain/schedule'
import { memberFinished } from './modules/specs/domain/spec-chain'
import { pendingAmendments, repositoriesToName, type SpecRecord } from './modules/specs/domain/spec-record'
import { loadSpec, specRules } from './modules/specs/runtime/spec-records'

type Git = typeof defaultGitRunner
type Repository = ReturnType<typeof getProjectRepositories>[number]
export interface RepositoryLack { code: 'repository' | 'no_access' | 'fetch' | 'base_branch'; repository?: string; branch?: string }

/** What is built here has to start from what the other computers have: each repository is there, it was brought up to date, and the branch it starts from is in it. The first thing that is missing. */
export async function repositoryLack(git: Git, { path, name, isPrimary, integrationBranch }: Repository, projectBranch: string | null | undefined): Promise<RepositoryLack | null> {
  if (!fs.existsSync(path)) return { code: 'repository', repository: name }
  // One that is only on this computer starts from what is here, as its checkout and its delivery do.
  const isShared = await hasOrigin(git, path), fetched = isShared ? await fetchOrigin(git, path) : { ok: true as const }
  if (!fetched.ok) return { code: passingDeliveryFailure(fetched.error ?? '') === 'signin' ? 'no_access' : 'fetch', repository: name }
  const { branch } = await resolveIntegrationBranch(git, { repoDir: path, projectSetting: integrationBranch ?? (isPrimary ? projectBranch ?? undefined : undefined) })
  const isThere = (await git.run(['rev-parse', '--verify', '--quiet', `refs/${isShared ? 'remotes/origin' : 'heads'}/${branch}`], path)).code === 0
  return isThere ? null : { code: 'base_branch', repository: name, branch }
}

/** The push of a delivery as it will be made, to a branch that is not there: nothing is sent, and no hook of the repository runs. */
async function pushLack(exec: Exec, git: Git, { path, name }: Repository): Promise<FoundLack | null> {
  if (!await hasOrigin(git, path)) return null
  const push = ['push', '--dry-run', '--no-verify', 'origin', `HEAD:refs/heads/specrails-check-${randomBytes(4).toString('hex')}`]
  let said = await exec.run('git', push, path)
  if (said.code !== 0 && !said.timedOut && isCredentialFailure(said)) {
    const withGh = await exec.run('git', ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', ...push], path)
    if (!isCredentialFailure(withGh)) said = withGh
  }
  if (said.code === 0) return null
  const passing = said.timedOut ? 'network' : passingDeliveryFailure(`${said.stderr}\n${said.stdout}`)
  return passing === 'network' || passing === 'provider' ? { code: 'fetch', repository: name } : { code: 'push', repository: name }
}

/** A checkout and what its checks install. With less than this nothing is begun. */
const ROOM_BYTES = 2 * 1024 ** 3
/** What one answer serves for: many are looked at together, and most of them share almost all. */
const KEPT_MS = 60_000
/** What is asked of an agent gives up then: its silence says nothing of it. */
const ASKED_MS = 60_000
const AT_ONCE = 4

export interface LaunchCheckDeps {
  context(projectId: string): Pick<ProjectContext, 'project' | 'db'> | undefined
  envOf(projectId: string): BuildEnv | null
  git: Git
  exec: Exec
  facts: ConversationFactsReader
  /** Who builds it: the agent chosen for it, else the one it would have. */
  engineOf(projectId: string, what: Scheduled): { provider: string; model: string | null }
  quotaResumeAt(provider: string): string | null
  /** Its project is of a profile that is shared, and its session is closed. */
  isSignedOut(projectId: string): boolean
  detection?: typeof getDetectionSnapshot
  /** One very small request to an agent, as a turn would make it. Rejects with what the agent said. */
  ask?(provider: string, model: string | null, cwd: string): Promise<void>
  room?(folder: string): Promise<number>
  now?(): number
}

async function askAgent(provider: string, model: string | null, cwd: string): Promise<void> {
  const say = createFileSummaryGenerator({ adapter: getAdapter(provider), cwd, timeoutMs: ASKED_MS, systemPrompt: () => 'Answer with the word OK and nothing else.', ...(model ? { model } : {}) })
  await say({ relPath: 'check', contents: 'OK?', language: 'en', truncated: false })
}
const roomIn = async (folder: string): Promise<number> => { const { bavail, bsize } = await fs.promises.statfs(folder); return bavail * bsize }

export function createLaunchCheck({ context, envOf, git, exec, facts, engineOf, quotaResumeAt, isSignedOut, detection = getDetectionSnapshot, ask = askAgent, room = roomIn, now = Date.now }: LaunchCheckDeps) {
  const kept = new Map<string, { at: number; answer: Promise<unknown> }>()
  let busy = 0
  const line: Array<() => void> = []
  /** At most a few at once; the rest wait for their turn. */
  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (busy >= AT_ONCE) await new Promise<void>(go => line.push(go)); else busy++
    try { return await work() } finally { const next = line.shift(); if (next) next(); else busy-- }
  }
  function once<T>(key: string, work: () => Promise<T>): Promise<T> {
    for (const [other, { at }] of kept) if (now() - at >= KEPT_MS) kept.delete(other)
    const had = kept.get(key)
    if (had) return had.answer as Promise<T>
    const answer = inTurn(work)
    kept.set(key, { at: now(), answer })
    return answer
  }

  const WHY: Readonly<Record<PassingFailure, FoundLack['code']>> = { quota: 'quota', network: 'network', provider: 'provider', signin: 'signin', engine: 'engine' }
  async function agentLack(provider: string, model: string | null, cwd: string, isByHand: boolean): Promise<FoundLack | null> {
    const detail = providerName(provider), found = (await detection()).providers as Record<string, { usable: boolean; authState?: string }>, signIn = hasAdapter(provider) ? getAdapter(provider).signInCommand : undefined
    const signedOut: FoundLack = { code: 'signin', detail, ...(signIn ? { command: signIn } : {}) }
    if (!hasAdapter(provider) || !found[provider]?.usable) return { code: 'agent', detail }
    if (found[provider]!.authState === 'unauthenticated') return signedOut
    if (isByHand) return null
    try { await once(`agent:${provider}/${model}`, () => ask(provider, model, cwd)); return null } catch (error) {
      const why = passingFailure({ error: error instanceof Error ? error.message : String(error) }), until = why === 'quota' ? quotaResumeAt(provider) : null
      // What it says and is none of these is no reason to leave the Spec for another night: its door has the last word.
      return why === 'signin' ? signedOut : why ? { code: WHY[why], detail, ...(until ? { until } : {}) } : null
    }
  }

  const isToBuild = ({ state }: SpecRecord): boolean => state === 'saved' || state === 'stopped'
  const recordsOf = (env: BuildEnv, what: Scheduled): SpecRecord[] => 'spec' in what ? [loadSpec(env, what.spec).record]
    : chainRecords(env, loadChain(env, what.chain)).filter(({ member }) => member.state !== 'discarded' && !memberFinished(member)).map(({ record }) => record)

  /** What a Spec may take itself and has taken already: its rail would stop it as soon as it looks at it. */
  function ownLimit(env: BuildEnv, record: SpecRecord): FoundLack | null {
    const { budget: { minutes, spendUsd } } = specRules(env, record).rules, read = record.conversationId ? facts(record.conversationId, record.savedAt ?? record.createdAt) : undefined
    if (!read) return null
    return minutes !== null && read.workedMs >= minutes * 60_000 ? { code: 'own_limit', minutes } : spendUsd !== null && read.spentUsd !== null && read.spentUsd >= spendUsd ? { code: 'own_limit', usd: spendUsd } : null
  }

  return async function look({ projectId, what, engine }: { projectId: string; what: Scheduled; engine?: { provider: string; model?: string | null } | null }, isByHand = false): Promise<FoundLack[]> {
    const here = context(projectId), env = envOf(projectId)
    if (!here || !env) return []
    const { project } = here, records = recordsOf(env, what).filter(isToBuild), all = getProjectRepositories(project), own = all.filter(({ kind }) => kind === 'git')
    const lacks: FoundLack[] = isSignedOut(projectId) ? [{ code: 'cloud' }] : []
    const { provider, model } = engine ? { provider: engine.provider, model: engine.model ?? null } : engineOf(projectId, what)
    if (!own.length) lacks.push({ code: 'repository' })
    else if (records.some(record => !record.repositoryIds?.length && repositoriesToName(own))) lacks.push({ code: 'no_repository' })
    const named = new Set(records.flatMap(({ repositoryIds }) => repositoryIds ?? [])), touched = own.filter(({ id }) => !named.size || named.has(id))
    const branch = getProjectSettings(here.db).integrationBranch
    const asked = await Promise.all([
      agentLack(provider, model, project.path, isByHand),
      once(`room:${env.projectHome}`, () => room(env.projectHome).catch(() => Infinity)).then((bytes): FoundLack | null => bytes < ROOM_BYTES ? { code: 'disk', bytes } : null),
      ...touched.map(async (repository): Promise<FoundLack | null> => {
        const missing = await once(`repository:${repository.path}`, () => repositoryLack(git, repository, branch))
        if (missing) return { code: missing.code, ...(missing.branch ? { detail: missing.branch } : {}), ...(missing.repository ? { repository: missing.repository } : {}) }
        return once(`push:${repository.path}`, () => pushLack(exec, git, repository))
      }),
    ])
    lacks.push(...asked.filter((lack): lack is FoundLack => !!lack))
    if (isByHand) return lacks
    const commands = records.length ? commandsToAccept(env, what).length : 0, limit = records.map(record => ownLimit(env, record)).find(Boolean)
    if (commands) lacks.push({ code: 'commands', count: commands })
    if (limit) lacks.push(limit)
    if (records.some(record => pendingAmendments(record).length)) lacks.push({ code: 'question' })
    else if (records.some(({ stop }) => stop?.rule === 'personOnly')) lacks.push({ code: 'question', only: true })
    return lacks
  }
}
export type LaunchCheck = ReturnType<typeof createLaunchCheck>
