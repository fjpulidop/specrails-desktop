/**
 * What taking a finished Spec's checkout off the disk asks of git and of the processes
 * running there, for one project (see modules/harness/runtime/checkout-release).
 */
import { defaultGitRunner, removeWorktree, type GitRunner } from './worktree-manager'
import { getProjectRepositories, type RepositoryProject } from './project-repositories'
import { setAsideUncommitted } from './spec-chain-host'
import { checkoutExclusions } from './modules/harness/runtime/spec-workspace'
import type { DbInstance } from './db'
import type { AgentAuditService } from './modules/audit'
import type { CheckoutReleasePorts } from './modules/harness/runtime/checkout-release'
import type { BuilderActs } from './modules/harness/runtime/left-apart'
import type { UndoPorts } from './modules/harness/runtime/undo-service'
import { runPortLeases } from './modules/terminals/runtime/run-port-leases'
import { reapWorktreeLeftovers } from './modules/terminals/runtime/worktree-process-reaper'
import { buildFlowId } from './modules/harness/runtime/build-turns'
import { stopBackgroundProcessesForFlow } from './transient-children'

/** The paths `git status --porcelain` names: the new one of a rename, unquoted. */
export function porcelainPaths(output: string): string[] {
  const paths: string[] = []
  for (const line of output.split('\n')) {
    if (line.length < 4) continue
    let entry = line.slice(3)
    const arrow = entry.indexOf(' -> ')
    if (arrow >= 0) entry = entry.slice(arrow + 4)
    if (entry.startsWith('"') && entry.endsWith('"')) entry = entry.slice(1, -1).replace(/\\(["\\])/g, '$1')
    paths.push(entry.replace(/\/+$/, ''))
  }
  return paths
}

/** What a checkout holds besides what Specrails put there (and keeps out of every commit). */
export async function checkoutLeftovers(git: GitRunner, checkout: { path: string; excludes?: string[] }): Promise<string[]> {
  const status = await git.run(['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], checkout.path)
  if (status.code !== 0) throw new Error(`The state of ${checkout.path} could not be read: ${status.stderr.trim()}`)
  const ours = checkoutExclusions(checkout)
  return porcelainPaths(status.stdout).filter(entry => !ours.some(excluded => entry === excluded || entry.startsWith(`${excluded}/`)))
}

/** What tells whether anything was done in the checkouts of a Spec since they were cut. */
export const checkoutLooks = (audit: { service: Pick<AgentAuditService, 'mayHaveWritten'> } | undefined, git: GitRunner = defaultGitRunner): Pick<UndoPorts, 'head' | 'leftovers' | 'did'> => ({
  head: async ({ path }) => { const head = await git.run(['rev-parse', 'HEAD'], path); return head.code === 0 ? head.stdout.trim() : null },
  leftovers: checkout => checkoutLeftovers(git, checkout),
  did: ({ conversationId }, since) => conversationId && audit ? audit.service.mayHaveWritten(conversationId).filter(act => act.at >= since).map(act => act.what) : [],
})

/** What is known of the agent that builds a Spec, from what it did and from its turns (see modules/harness/runtime/left-apart). */
export function builderActs(audit: { service: Pick<AgentAuditService, 'mayHaveWritten'> } | undefined, desktopDb: DbInstance, conversationId: string | undefined): BuilderActs | undefined {
  if (!audit || !conversationId) return undefined
  const ended = desktopDb.prepare("SELECT finished_at AS at FROM agent_invocations WHERE conversation_id = ? AND surface IN ('agent-chat', 'flow') AND finished_at > ? ORDER BY finished_at")
  return {
    did: since => { const acts = audit.service.mayHaveWritten(conversationId); return acts.length ? acts.filter(act => act.at >= since) : undefined },
    turnsEnded: since => (ended.all(conversationId, since) as Array<{ at: string }>).map(turn => turn.at),
  }
}

export function checkoutReleasePorts(project: RepositoryProject & { id: string }, git: GitRunner = defaultGitRunner): CheckoutReleasePorts {
  return {
    setAside: (checkout, label) => setAsideUncommitted(git, checkout, label, 'Its Spec was over, and its checkout was taken off the disk.'),
    leftovers: checkout => checkoutLeftovers(git, checkout),
    stopProcesses: async (specId, paths) => {
      await stopBackgroundProcessesForFlow(buildFlowId({ id: specId }), project.id)
      await reapWorktreeLeftovers({ worktreePaths: paths, reason: 'spec-checkout-released', projectId: project.id })
      for (const each of paths) runPortLeases.release(each)
    },
    remove: async checkout => {
      const repository = getProjectRepositories(project).find(item => item.id === checkout.id)
      if (!repository) throw new Error(`The repository ${checkout.name} is no longer part of the project.`)
      // Set aside and checked just before: what is left is only what Specrails itself put there.
      await removeWorktree(git, { repoDir: repository.path, worktreePath: checkout.path, branch: checkout.branch, deleteBranch: false, force: true })
    },
    now: () => new Date(),
    log: message => console.warn(`[checkout-release] ${message}`),
  }
}
