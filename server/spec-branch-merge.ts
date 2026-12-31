/**
 * What a Spec delivered on a branch of this computer, in a repository of the project that has no remote: where that
 * repository is and which branch it goes into, for whoever reads it, merges it (see modules/harness/runtime/spec-merge)
 * or looks whether it is in already (see modules/harness/runtime/rail-supervisor).
 */
import { resolveIntegrationBranch } from './integration-branch'
import { getProjectRepositories, type RepositoryProject } from './project-repositories'
import { defaultGitRunner, type GitRunner } from './worktree-manager'
import { isBranchIn, mergeBranch, readBranchMerge, type DeliveredBranch } from './modules/delivery/runtime/branch-merge/branch-merge'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { stayedBranches, type MergePorts, type StayedBranch } from './modules/harness/runtime/spec-merge'
import { defaultExec, openDeliveredPr } from './modules/delivery/runtime/pr-publisher'
import type { SpecRecord } from './modules/specs/domain/spec-record'

async function locate(project: RepositoryProject, git: GitRunner, { repositoryId, branch, base, commits }: StayedBranch): Promise<DeliveredBranch> {
  const repository = getProjectRepositories(project).find(({ id }) => id === repositoryId)
  if (!repository) throw new Error(`The repository of ${branch} is no longer part of the project.`)
  const { name, path, integrationBranch } = repository
  return { repositoryId, repository: name, path, branch, commits, base: base ?? (await resolveIntegrationBranch(git, { repoDir: path, projectSetting: integrationBranch })).branch }
}

export function branchMergePorts(project: RepositoryProject, git: GitRunner = defaultGitRunner): NonNullable<MergePorts['branches']> {
  return {
    read: async stayed => {
      try { return await readBranchMerge(git, await locate(project, git, stayed)) } catch { return { repositoryId: stayed.repositoryId, repository: '', branch: stayed.branch, base: stayed.base ?? '', state: 'unknown', headSha: null, files: [] } }
    },
    merge: async stayed => mergeBranch(git, await locate(project, git, stayed)),
  }
}

/** Opens the pull request of a branch that a delivery left on the remote of a repository of the project. */
export function openPort(project: RepositoryProject, git: GitRunner = defaultGitRunner, exec = defaultExec): NonNullable<MergePorts['open']> {
  return async part => {
    const { path, branch, base, commits } = await locate(project, git, part)
    return openDeliveredPr(exec, { repoDir: path, branch, baseBranch: base, commits, title: part.title, body: part.body })
  }
}

/** Whether each branch that a Spec left here is in the one it goes into, brought in from the app or by hand. */
export function branchStandings(project: RepositoryProject, env: Pick<BuildEnv, 'projectHome'>, record: SpecRecord, git: GitRunner = defaultGitRunner): Promise<Array<'merged' | 'open' | 'unknown'>> {
  return Promise.all(stayedBranches(env, record).map(async stayed => {
    try { return await isBranchIn(git, await locate(project, git, stayed)) ? 'merged' as const : 'open' as const } catch { return 'unknown' as const }
  }))
}
