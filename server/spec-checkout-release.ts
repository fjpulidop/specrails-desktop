/**
 * What is in the checkouts of a Spec, and taking them off the disk, once it is over (see
 * modules/harness/runtime/checkout-release) or when the person took back the start that cut them (see
 * modules/harness/runtime/taken-back): what that asks of git and of the processes running there, for one project.
 */
import fs from 'fs'
import path from 'path'
import { defaultGitRunner, removeWorktree, type GitRunner } from './worktree-manager'
import { getProjectRepositories, type RepositoryProject } from './project-repositories'
import { canonicalPath, withRepoLock } from './repo-lock'
import { setAsideUncommitted } from './spec-chain-host'
import { isolatedWorktreesRoot } from './modules/delivery/runtime/isolated-worktree'
import { checkoutExclusions } from './modules/harness/runtime/spec-workspace'
import type { DbInstance } from './db'
import type { AgentAuditService } from './modules/audit'
import type { CheckoutReleasePorts } from './modules/harness/runtime/checkout-release'
import type { BuilderActs } from './modules/harness/runtime/left-apart'
import type { Commits, TakenBackPorts } from './modules/harness/runtime/taken-back'
import type { UndoPorts } from './modules/harness/runtime/undo-service'
import { runPortLeases } from './modules/terminals/runtime/run-port-leases'
import { getTerminalManager } from './modules/terminals/runtime/terminal-manager'
import { reapWorktreeLeftovers } from './modules/terminals/runtime/worktree-process-reaper'
import { buildFlowId } from './modules/harness/runtime/build-turns'
import { stopBackgroundProcessesForFlow } from './transient-children'

/** The paths `git status --porcelain -z` names, as they are on the disk: the new one of a rename, which the old one follows. */
export function porcelainPaths(output: string): string[] {
  const entries = output.split('\0'), paths: string[] = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!
    if (entry.length < 4) continue
    paths.push(entry.slice(3).replace(/\/+$/, ''))
    if (/[RC]/.test(entry.slice(0, 2))) index++
  }
  return paths
}

/** What a checkout holds besides what Specrails put there (and keeps out of every commit). */
export async function checkoutLeftovers(git: GitRunner, checkout: { path: string; excludes?: string[] }): Promise<string[]> {
  const status = await git.run(['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'], checkout.path)
  if (status.code !== 0) throw new Error(`The state of ${checkout.path} could not be read: ${status.stderr.trim()}`)
  const ours = checkoutExclusions(checkout)
  return porcelainPaths(status.stdout).filter(entry => !ours.some(excluded => entry === excluded || entry.startsWith(`${excluded}/`)))
}

type Checkout = Parameters<TakenBackPorts['commits']>[0]
const FIELDS = '%x09'
/** More commits than these are not looked at one by one: a command has a length. */
const MAX_STOOD_ON = 500
/** What was committed in a checkout since a moment, or put away there in a stash, wherever it is now: git keeps where it went through in a log of its own. */
export async function checkoutCommits(git: GitRunner, { path: cwd, branch, baseSha }: Pick<Checkout, 'path' | 'branch' | 'baseSha'>, since: string): Promise<Commits> {
  const ask = async (...args: string[]): Promise<string[]> => {
    const answer = await git.run(args, cwd)
    if (answer.code !== 0) throw new Error(`What was committed in ${cwd} could not be read: ${answer.stderr.trim()}`)
    return answer.stdout.split('\n').filter(Boolean)
  }
  const count = async (...args: string[]): Promise<number> => Number((await ask('rev-list', '--count', ...args))[0])
  const start = Math.floor(Date.parse(since) / 1000), momentOf = (entry: string): number => Number(/@\{(\d+)\}$/.exec(entry)?.[1] ?? 0)
  const [ofItsBranch, [head], log, stashes] = await Promise.all([
    count(`refs/heads/${branch}`, '--not', baseSha),
    ask('rev-parse', 'HEAD'),
    ask('log', '-g', '--date=unix', `--format=%H${FIELDS}%gd${FIELDS}%gs`, 'HEAD', '--').then(lines => lines.map(line => line.split('\t'))),
    ask('stash', 'list', '--date=unix', `--format=%gd${FIELDS}%P${FIELDS}%gs`).then(lines => lines.map(line => line.split('\t'))),
  ])
  const steps = log.filter(([, at]) => momentOf(at!) >= start), stoodOn = [...new Set([head!, ...steps.map(([sha]) => sha!)])].filter(sha => sha !== baseSha)
  if (stoodOn.length > MAX_STOOD_ON) return { made: true, loose: true }
  // On another branch it is not lost with the checkout, and it was made here all the same. What Specrails set aside itself is nobody's work of now.
  const made = stoodOn.length > 0 && await count(`--max-age=${start}`, ...stoodOn, '--not', baseSha, '--remotes', `--glob=refs/heads/${branch}-set-aside-*`) > 0
  const loose = stoodOn.length > 0 && await count(...stoodOn, '--not', baseSha, '--branches', '--remotes') > 0
  // Every checkout of a repository shows the same stashes: one says the branch it was made on, or only the commit when there was none.
  const branches = new Set([branch, ...steps.flatMap(([, , what]) => /^checkout: moving from (\S+) to (\S+)$/.exec(what ?? '')?.slice(1) ?? [])]), commits = new Set([baseSha, ...log.map(([sha]) => sha!)])
  const stashed = stashes.some(([at, parents, what]) => { const on = /^(?:WIP on|On) (.+?): /.exec(what ?? '')?.[1]; return momentOf(at!) >= start && !!on && (on === '(no branch)' ? commits.has(parents!.split(' ')[0]!) : branches.has(on)) })
  return { made: ofItsBranch > 0 || made || loose || stashed, loose }
}

/** What tells whether anything was done in the checkouts of a Spec since they were cut. */
export const checkoutLooks = (audit: { service: Pick<AgentAuditService, 'mayHaveWritten'> } | undefined, git: GitRunner = defaultGitRunner): Pick<UndoPorts, 'commits' | 'leftovers' | 'did'> => ({
  commits: (checkout, since) => checkoutCommits(git, checkout, since),
  leftovers: checkout => checkoutLeftovers(git, checkout),
  did: ({ conversationId }, since) => conversationId && audit ? audit.service.mayHaveWritten(conversationId).filter(act => act.at >= since) : [],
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

export function checkoutReleasePorts(project: RepositoryProject & { id: string }, git: GitRunner = defaultGitRunner): Omit<CheckoutReleasePorts, 'deletedForGood'> & Pick<TakenBackPorts, 'stopProcesses'> {
  return {
    setAside: (checkout, label) => setAsideUncommitted(git, checkout, label, 'Its Spec was over, and its checkout was taken off the disk.'),
    leftovers: checkout => checkoutLeftovers(git, checkout),
    stopProcesses: async (specId, paths) => {
      if (specId !== undefined) await stopBackgroundProcessesForFlow(buildFlowId({ id: specId }), project.id)
      // Left there, it would be in a folder that is no more, and Windows removes none that a shell is in.
      getTerminalManager().endIdleIn(paths)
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

/** What a folder is now. One that is no checkout any more may be inside another repository, and git would answer for that one. */
async function standingOf(git: GitRunner, folder: string): Promise<'checkout' | 'remains' | 'gone'> {
  if (!fs.existsSync(folder)) return 'gone'
  const top = await git.run(['rev-parse', '--show-toplevel'], folder)
  return top.code === 0 && canonicalPath(top.stdout.trim()) === canonicalPath(folder) ? 'checkout' : 'remains'
}
/** Below where the checkouts of the project are cut: nothing else is ever deleted. */
const isOurs = ({ slug }: { slug: string }, folder: string): boolean => { const from = path.relative(canonicalPath(isolatedWorktreesRoot(slug)), canonicalPath(folder)); return !!from && !from.startsWith('..') && !path.isAbsolute(from) }
/** What taking off the disk the checkouts of a start that was taken back asks. */
export function takenBackPorts(project: RepositoryProject & { id: string; slug: string }, git: GitRunner = defaultGitRunner): TakenBackPorts {
  return {
    stopProcesses: checkoutReleasePorts(project, git).stopProcesses,
    setAside: (checkout, label) => setAsideUncommitted(git, checkout, label, 'The person took back the start of its build.'),
    leftovers: checkout => checkoutLeftovers(git, checkout),
    commits: (checkout, since) => checkoutCommits(git, checkout, since),
    standing: ({ path: folder }) => standingOf(git, folder),
    remove: async ({ id, name, path: folder, branch, baseSha }) => {
      const repository = getProjectRepositories(project).find(candidate => candidate.id === id)
      if (!repository) throw new Error(`The repository ${name} is no longer part of the project.`)
      await withRepoLock(repository.path, async () => {
        // Git forgets it also when it could not take all of it away: a file that was open, a folder nobody may write in.
        await removeWorktree(git, { repoDir: repository.path, worktreePath: folder, branch, deleteBranch: false, force: true }).catch(async error => { if (await standingOf(git, folder) === 'checkout') throw error })
        if (isOurs(project, folder)) await fs.promises.rm(folder, { recursive: true, force: true })
        // Its branch goes with it only while it is where it was cut: with a commit of its own, git refuses. Somebody may be looking at it in another checkout.
        const elsewhere = await git.run(['for-each-ref', '--format=%(worktreepath)', `refs/heads/${branch}`], repository.path)
        if (elsewhere.code !== 0 || elsewhere.stdout.trim()) return
        if ((await git.run(['update-ref', '-d', `refs/heads/${branch}`, baseSha], repository.path)).code === 0) await git.run(['config', '--local', '--remove-section', `branch.${branch}`], repository.path)
      })
    },
  }
}
