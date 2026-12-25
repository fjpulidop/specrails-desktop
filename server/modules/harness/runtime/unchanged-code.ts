/**
 * What the project's checks say on the code the work started from. It is measured in the checkout as soon as there is
 * one, and what the builder writes meanwhile, some seconds later, spoils it. So a check that fails and of which nothing
 * is known there is measured then, in a copy of its own: a failure that was already there is never the work's.
 */
import fs from 'fs'
import path from 'path'
import { withRepoLock } from '../../../repo-lock'
import { checkoutWorkersArgs, defaultGitRunner, initializeWorktreeSubmodules, removeWorktree } from '../../../worktree-manager'
import { linkNodeModulesIntoWorktree } from '../../../worktree-node-modules'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import { runPortLeases } from '../../terminals/runtime/run-port-leases'
import { commandLine, measuredBefore, withMeasured, type CheckCommand, type VerificationResult } from '../domain/verification'
import type { BuildEnv, RunOptions } from './build-service'
import { effectiveBase } from './change-measure'
import { checkoutExclusions, readStoredVerification, storeVerification, type SpecWorkspace } from './spec-workspace'

type Checkout = SpecWorkspace['repositories'][number]

const takeAway = (folder: string): Promise<void> => fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)

/** Runs `work` in a copy of the code a checkout started from, with the dependencies and the environment files that one has, and takes the copy away. */
async function inUnchangedCopy<T>(checkout: Checkout, copy: string, work: () => Promise<T>): Promise<T> {
  const git = defaultGitRunner
  const drop = (): Promise<void> => withRepoLock(checkout.path, async () => {
    runPortLeases.release(copy)
    try { await removeWorktree(git, { repoDir: checkout.path, worktreePath: copy, branch: '', deleteBranch: false }) } catch { await takeAway(copy); await git.run(['worktree', 'prune'], checkout.path) }
  })
  try {
    // One may be left there from when the app was closed in the middle.
    if (fs.existsSync(copy)) await drop()
    await withRepoLock(checkout.path, async () => {
      const made = await git.run([...await checkoutWorkersArgs(git, checkout.path), 'worktree', 'add', '--detach', copy, effectiveBase(checkout)], checkout.path)
      if (made.code !== 0) throw new Error(made.stderr.trim() || `git worktree add ended with ${made.code}`)
      await initializeWorktreeSubmodules(git, checkout.path, copy)
    })
    linkNodeModulesIntoWorktree(checkout.path, copy)
    for (const file of checkoutExclusions(checkout)) {
      const from = path.join(checkout.path, file), to = path.join(copy, file)
      if (!fs.lstatSync(from, { throwIfNoEntry: false })?.isFile() || fs.existsSync(to)) continue
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to)
    }
    return await work()
  } finally { await drop() }
}

/** How a check is told from the others of a Spec. */
const nameOf = (check: Pick<CheckCommand, 'repositoryId' | 'command' | 'args' | 'cwd'>): string => [check.repositoryId, check.cwd ?? '.', commandLine(check)].join('\n')

/**
 * Measures there the checks of `result` that fail and of which nothing is known (`checks`: as they were asked for). True
 * when one of them fails there too: verified again, that failure is told from one of the work. What cannot be measured is
 * not tried twice, and stays the work's: the safe reading.
 */
export async function measureFailing(env: BuildEnv, id: number, workspace: SpecWorkspace, result: VerificationResult, checks: readonly CheckCommand[], options: RunOptions = {}): Promise<boolean> {
  const { baseline, measuredApart = [] } = readStoredVerification(env.projectHome, id)
  const failing = result.checks.filter(check => check.kind === 'check' && check.class === 'new' && (check.exitCode ?? 0) > 0 && !measuredBefore(baseline, check) && !measuredApart.includes(nameOf(check)))
    .map(({ repositoryId, command, args, cwd }) => checks.find(check => nameOf(check) === nameOf({ repositoryId, command, args, cwd })) ?? { repositoryId, command, args, cwd })
  let alreadyThere = false
  for (const checkout of workspace.repositories) {
    const own = failing.filter(({ repositoryId }) => repositoryId === checkout.id), setup = env.projectChecks().setup.filter(({ repositoryId }) => repositoryId === checkout.id)
    if (!own.length) continue
    options.onProgress?.(`Nothing is known of ${own.map(check => `\`${commandLine(check)}\``).join(', ')} on the code this work started from: running ${own.length === 1 ? 'it' : 'them'} there, in a copy of its own, to tell a failure that was already there.`)
    const folder = path.join(specRecordDir(env.projectHome, id), 'unchanged'), copy = path.join(folder, checkout.id), exclude = checkoutExclusions(checkout)
    const facts = await inUnchangedCopy(checkout, copy, async () => (await env.verification.baseline({
      workspace: { id: `spec-${id}-unchanged`, stateRoot: path.join(folder, 'state'), repositories: [{ id: checkout.id, name: checkout.name, path: copy, baseSha: effectiveBase(checkout), ...(exclude.length ? { exclude } : {}) }] }, checks: own, ...(setup.length ? { setup } : {}),
    }, options)).facts).catch(error => {
      if (options.signal?.aborted) throw error
      console.warn(`[harness] the code spec ${id} started from could not be measured in ${checkout.name}:`, error instanceof Error ? error.message : error)
      return undefined
    })
    await takeAway(folder)
    const stored = readStoredVerification(env.projectHome, id)
    storeVerification(env.projectHome, id, { ...(facts ? { baseline: withMeasured(stored.baseline, facts) } : {}), measuredApart: [...stored.measuredApart ?? [], ...own.map(nameOf)] })
    alreadyThere ||= own.some(check => { const before = measuredBefore(facts, check); return before === 'preexisting' || before === 'flaky' })
  }
  return alreadyThere
}
