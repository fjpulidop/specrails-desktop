/**
 * Building starts: the Spec gets one checkout per repository, cut from the project's
 * integration branch, and from then on it is built there, with the person (`live`) or
 * without (`alone`). Starting again on a Spec that already has its checkouts only
 * changes who is present: the work continues where it was.
 */
import { SpecRecordError, startBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { buildOfConversation, changeSpec, loadSpec, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { measureBaseline, type BuildEnv } from './build-service'
import { readSpecWorkspace, writeSpecWorkspace, type SpecWorkspace } from './spec-workspace'

export interface PreparedCheckout { worktreePath: string; branch: string; baseSha: string | null; initialSha: string | null; integrationBranch?: string; /** Paths the preparation itself wrote into the checkout. */ excludes?: string[] }
export interface BuildStartDeps {
  /** The project's repositories that can hold work. */
  repositories: () => Array<{ id: string; name: string; isPrimary: boolean }>
  /** Cuts a fresh checkout. `branch` makes the repositories of one Spec share a branch name. */
  prepare: (input: { repositoryId: string; primary: boolean; branch?: string }) => Promise<PreparedCheckout>
  /** Undoes a checkout this call created, when a later one fails. */
  release?: (checkout: PreparedCheckout & { repositoryId: string; primary: boolean }) => Promise<void>
}

/** `branch`: the name the fresh checkouts get, when it is not the Spec's own (a chain names the branch its Specs share). */
export async function startBuild(env: BuildEnv, id: number, mode: SpecMode, deps: BuildStartDeps, conversationId?: string, options: { branch?: string } = {}): Promise<{ change: SpecChange; workspace: SpecWorkspace; created: boolean }> {
  const { record } = loadSpec(env, id)
  if (record.state === 'intent') throw new SpecRecordError('not-saved', 'An Intent has to be saved as a Spec before it is built.')
  if (record.state === 'closed' || record.state === 'discarded') throw new SpecRecordError('invalid-state', `The Spec is ${record.state}.`)
  let workspace = readSpecWorkspace(env.projectHome, id)
  const created = !workspace
  if (!workspace) {
    const all = deps.repositories()
    const wanted = record.repositoryIds?.length ? record.repositoryIds.map(repositoryId => {
      const found = all.find(repository => repository.id === repositoryId)
      if (!found) throw new SpecRecordError('invalid-state', `The Spec names a repository this project does not have: ${repositoryId}.`)
      return found
    }) : all.filter(repository => repository.isPrimary)
    if (!wanted.length) throw new SpecRecordError('invalid-state', 'This project has no repository to build in.')
    const done: Array<PreparedCheckout & { repositoryId: string; primary: boolean; name: string }> = []
    try {
      for (const repository of wanted) {
        const branch = done[0]?.branch ?? options.branch
        const prepared = await deps.prepare({ repositoryId: repository.id, primary: repository.isPrimary, ...(branch ? { branch } : {}) })
        const baseSha = prepared.baseSha ?? prepared.initialSha
        if (!baseSha) throw new Error(`The commit ${repository.name} starts from could not be read.`)
        done.push({ ...prepared, baseSha, repositoryId: repository.id, primary: repository.isPrimary, name: repository.name })
      }
    } catch (error) {
      for (const checkout of done.reverse()) await deps.release?.(checkout).catch(() => undefined)
      throw error
    }
    workspace = { createdAt: env.now?.() ?? new Date().toISOString(), repositories: done.map(checkout => ({ id: checkout.repositoryId, name: checkout.name, path: checkout.worktreePath, baseSha: checkout.baseSha!, branch: checkout.branch, ...(checkout.integrationBranch ? { baseBranch: checkout.integrationBranch } : {}), ...(checkout.excludes?.length ? { excludes: checkout.excludes } : {}) })) }
    writeSpecWorkspace(env.projectHome, id, workspace)
  }
  const change = changeSpec(env, id, (current, at) => startBuilding(current, mode, at, conversationId))
  return { change, workspace, created }
}

/** Measures the baseline of a fresh checkout without making anybody wait for it. A failure costs only the comparison. */
export function measureBaselineInBackground(env: BuildEnv, id: number, onError: (error: unknown) => void = () => {}): Promise<void> {
  return measureBaseline(env, id).catch(onError)
}

/**
 * The person writes in a conversation whose Spec is being built alone: from now on they are
 * present, and the supervisor stops pushing. Starting it alone again hands it back.
 */
export function personJoined(env: SpecRecordsEnv, conversationId: string): SpecChange | undefined {
  const record = buildOfConversation(env, conversationId)
  if (!record || record.mode !== 'alone' || (record.state !== 'building' && record.state !== 'delivered')) return undefined
  return changeSpec(env, record.id, (current, at) => startBuilding(current, 'live', at))
}
