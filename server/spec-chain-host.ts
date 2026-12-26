// What a chain of Specs asks of git: the commit its shared checkout stands on, a free
// name for its branch, and moving aside what nobody delivered before the next Spec starts.
import { commitWorktreeAndVerify, type GitRunner } from './worktree-manager'
import { kebabTitle } from './modules/delivery/runtime/pr-naming'
import { checkoutExclusions } from './modules/harness/runtime/spec-workspace'
import { SPECRAILS_SIGNS } from './local-repository'

/** The commit a checkout stands on. */
export async function headOf(git: GitRunner, cwd: string): Promise<string> {
  const head = await git.run(['rev-parse', 'HEAD'], cwd)
  const sha = head.code === 0 ? head.stdout.trim() : ''
  if (!sha) throw new Error(`The commit ${cwd} stands on could not be read.`)
  return sha
}

const branchExists = async (git: GitRunner, cwd: string, name: string): Promise<boolean> =>
  (await git.run(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], cwd)).code === 0 || (await git.run(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`], cwd)).code === 0

/** `preferred`, or the first of `preferred-2`, `preferred-3`… that no branch has, here or at the remote as last fetched, and that is not in `used`. */
export async function freeBranchName(git: GitRunner, cwd: string, preferred: string, used: ReadonlySet<string> = new Set()): Promise<string> {
  for (let attempt = 1; attempt <= 50; attempt++) {
    const name = attempt === 1 ? preferred : `${preferred}-${attempt}`
    if (!used.has(name) && !(await branchExists(git, cwd, name))) return name
  }
  throw new Error(`No free branch name was found for ${preferred}.`)
}

/** The branch a chain's Specs share, named after the chain. */
export function chainBranchName(chain: { id: string; name: string }): string {
  return `feat/${kebabTitle(chain.name) || `chain-${chain.id.toLowerCase()}`}`
}

/** The same git, that signs with the name of Specrails where it does not know the person: what is put away has to be kept there too. */
async function signing(git: GitRunner, cwd: string): Promise<GitRunner> {
  for (const who of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
    if ((await git.run(['var', who], cwd)).code !== 0) return { run: (args, dir) => git.run(args[0] === 'commit' ? [...SPECRAILS_SIGNS, ...args] : args, dir) }
  }
  return git
}

/**
 * Moves what nobody committed in a checkout to a branch of its own and leaves the checkout
 * clean on the branch it was on. What Specrails itself put in the checkout stays where it
 * is and is never part of it. Answers the new branch, or nothing when there was nothing.
 */
export async function setAsideUncommitted(git: GitRunner, checkout: { path: string; branch: string; excludes?: string[] }, label: string, why = 'The Spec it belonged to stopped or was discarded before the next Spec of its chain started.'): Promise<string | undefined> {
  const status = await git.run(['status', '--porcelain', '--untracked-files=all'], checkout.path)
  if (status.code !== 0) throw new Error(`The state of ${checkout.path} could not be read: ${status.stderr.trim()}`)
  if (!status.stdout.trim()) return undefined
  const aside = await freeBranchName(git, checkout.path, `${checkout.branch}-set-aside-${label}`)
  const created = await git.run(['checkout', '-b', aside], checkout.path)
  if (created.code !== 0) throw new Error(`The branch ${aside} could not be created: ${created.stderr.trim()}`)
  let committed = false
  try {
    const result = await commitWorktreeAndVerify(await signing(git, checkout.path), checkout.path, `Set aside by Specrails: work nobody delivered\n\n${why}`, checkoutExclusions(checkout))
    if (result.error) throw new Error(`What nobody delivered in ${checkout.path} could not be set aside: ${result.error}`)
    committed = result.committed
  } finally {
    const back = await git.run(['checkout', checkout.branch], checkout.path)
    if (back.code !== 0) throw new Error(`${checkout.path} could not go back to ${checkout.branch}: ${back.stderr.trim()}`)
  }
  if (committed) return aside
  // Only what Specrails keeps out of every commit was there: nothing to keep.
  await git.run(['branch', '-D', aside], checkout.path)
  return undefined
}
