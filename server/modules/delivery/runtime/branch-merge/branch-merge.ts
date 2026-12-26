/**
 * What a delivery left on a branch, in a repository that has nowhere to publish it: whether it can go into the
 * branch it started from, and taking it there when the person asks, as they would with `git merge`.
 *
 * What goes in is what was delivered, which is what was checked: commits that came to the branch later are not
 * brought in unsaid. Nothing is tried in the person's files. Git works out what comes of joining the two on its own
 * objects (`merge-tree`), and the base branch then only moves forward to that (`--ff-only`): Git does it whole or
 * not at all, and refuses rather than write over something nobody committed. A conflict is told, never left half done.
 */
import fs from 'fs'
import path from 'path'
import { withRepoLock } from '../../../../repo-lock'
import { shellQuote } from '../../../../util/shell-quote'
import type { GitRunner } from '../../../../worktree-manager'

export type BranchMergeState =
  | 'ready'
  /** Everything it has is in its base. */
  | 'merged'
  /** Its base changed the same lines since. */
  | 'conflict'
  /** Files it changes have changes that nobody committed. */
  | 'uncommitted'
  /** Something is halfway in the repository: a merge, a rebase. */
  | 'busy'
  /** The branch has moved since: what it has now is not what was delivered. */
  | 'undelivered'
  /** The branch, or its base, is not there any more. */
  | 'gone'
  /** Git did not say. */
  | 'unknown'

export interface BranchMergeability {
  repositoryId: string
  /** The name of the repository, as the project has it. */
  repository: string
  branch: string
  /** The branch it goes into. */
  base: string
  state: BranchMergeState
  /** What was delivered on it: the commit that goes in. */
  headSha: string | null
  /** What holds it back, when it is some files (bounded). */
  files: string[]
  /** What the person can type instead. Absent when there is nothing to bring in, or Git would refuse it to them too. */
  command?: string
}

export type BranchMergeOutcome = { merged: true } | { merged: false; reason: BranchMergeState | 'failed'; detail?: string }

/** A branch that a delivery stayed on, and where. `commits`: what was delivered, oldest first, with those of its other repositories among them. */
export interface DeliveredBranch { repositoryId: string; repository: string; path: string; branch: string; base: string; commits: readonly string[] }

const MAX_FILES = 12
const COMMIT = /^[0-9a-f]{40,64}$/
const split = (output: string): string[] => output.split('\0').filter(Boolean)
const said = ({ stdout, stderr, code }: { stdout: string; stderr: string; code: number | null }): string => (stderr.trim() || stdout.trim()).split('\n')[0]?.slice(0, 300) || `git ended with ${code}`

/** What has to be known to take it there. `checkout`: where its base is checked out, if it is. `tree`: what comes of joining them; none when the base only has to move forward. */
interface Look { view: BranchMergeability; onto: string; checkout?: string; tree?: string }

const has = async (git: GitRunner, repoDir: string, whole: string, part: string): Promise<boolean> => (await git.run(['merge-base', '--is-ancestor', part, whole], repoDir)).code === 0
/** Where the branch and its base are, which commit was delivered, and whether it is in the base already, brought in by whoever. */
async function headsOf(git: GitRunner, { path: repoDir, branch, base, commits }: DeliveredBranch): Promise<{ head: string | null; onto: string | null; delivered: string | null; isIn: boolean }> {
  const commitOf = async (ref: string): Promise<string | null> => { const answer = await git.run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoDir); return answer.code === 0 ? answer.stdout.trim() : null }
  const head = await commitOf(`refs/heads/${branch}`), onto = await commitOf(`refs/heads/${base}`), named = commits.filter(commit => COMMIT.test(commit))
  let delivered: string | null = null
  for (let index = named.length - 1; !delivered && index >= 0; index--) delivered = await commitOf(named[index]!)
  delivered ??= head
  return { head, onto, delivered, isIn: !!onto && !!delivered && await has(git, repoDir, onto, delivered) }
}

async function look(git: GitRunner, target: DeliveredBranch): Promise<Look> {
  const { repositoryId, repository, path: repoDir, branch, base } = target, { head, onto, delivered, isIn } = await headsOf(git, target)
  const known = { repositoryId, repository, branch, base, headSha: delivered, files: [] as string[] }
  if (isIn) return { view: { ...known, state: 'merged' }, onto: onto! }
  if (!head || !onto || !delivered) return { view: { ...known, state: 'gone' }, onto: '' }

  const where = await git.run(['for-each-ref', '--format=%(worktreepath)', `refs/heads/${base}`], repoDir)
  const checkout = (where.code === 0 && where.stdout.trim()) || undefined, folder = shellQuote(checkout ?? repoDir)
  const command = `${checkout ? '' : `git -C ${folder} switch ${shellQuote(base)} && `}git -C ${folder} merge ${shellQuote(branch)}`
  const answer = (state: BranchMergeState, files: string[] = [], tree?: string): Look => ({
    view: { ...known, state, files: files.slice(0, MAX_FILES), ...(state === 'uncommitted' || state === 'busy' ? {} : { command }) },
    onto, ...(checkout ? { checkout } : {}), ...(tree ? { tree } : {}),
  })
  let tree: string | undefined
  if (!await has(git, repoDir, delivered, onto)) {
    const joined = await git.run(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', onto, delivered], repoDir), [made, ...conflicts] = split(joined.stdout)
    if (joined.code === 1 && made) return answer('conflict', conflicts)
    // A Git from before 2.38 does not know how: the command is still there.
    if (joined.code !== 0 || !made) return answer('unknown')
    tree = made
  }
  const [state, files]: [BranchMergeState, string[]] = checkout ? await inTheWay(git, checkout, onto, tree ?? delivered) : ['ready', []]
  return answer(state === 'ready' && head !== delivered ? 'undelivered' : state, files, tree)
}

/** What there is in the checkout of the base that Git would refuse to go on with: something halfway, or files that would change and nobody committed. */
async function inTheWay(git: GitRunner, checkout: string, onto: string, to: string): Promise<[BranchMergeState, string[]]> {
  const halfway = await Promise.all([git.run(['ls-files', '--unmerged', '-z'], checkout), git.run(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], checkout)])
  if (halfway.some(({ code, stdout }) => code === 0 && stdout)) return ['busy', []]
  const changed = await git.run(['diff', '--name-status', '--no-renames', '-z', onto, to], checkout), touched = await git.run(['diff', '--name-only', '--no-renames', '-z', 'HEAD'], checkout)
  if (changed.code !== 0 || touched.code !== 0) return ['unknown', []]
  const entries = split(changed.stdout), theirs = new Set(split(touched.stdout))
  // One that comes new and is already on the disk is a file that Git does not keep: ignored, or not added yet.
  const files = entries.flatMap((status, index) => index % 2 ? [] : [{ isNew: status === 'A', file: entries[index + 1]! }])
    .filter(({ isNew, file }) => theirs.has(file) || (isNew && fs.existsSync(path.join(checkout, file)))).map(({ file }) => file)
  return files.length ? ['uncommitted', files] : ['ready', []]
}

/** Whether what a delivery left on its branch is in its base. */
export const isBranchIn = async (git: GitRunner, target: DeliveredBranch): Promise<boolean> => (await headsOf(git, target)).isIn

/** Whether what a delivery left on its branch can go into its base now, and what holds it back when it cannot. */
export async function readBranchMerge(git: GitRunner, target: DeliveredBranch): Promise<BranchMergeability> {
  return (await look(git, target)).view
}

/** Takes it there, when nothing holds it back. */
export async function mergeBranch(git: GitRunner, target: DeliveredBranch): Promise<BranchMergeOutcome> {
  return withRepoLock(target.path, async () => {
    const { view, onto, checkout, tree } = await look(git, target)
    if (view.state === 'merged') return { merged: true }
    if (view.state !== 'ready') return { merged: false, reason: view.state }
    let to = view.headSha!
    if (tree) {
      const joined = await git.run(['commit-tree', tree, '-p', onto, '-p', to, '-m', `Merge branch '${target.branch}'`], target.path)
      if (joined.code !== 0) return { merged: false, reason: 'failed', detail: said(joined) }
      to = joined.stdout.trim()
    }
    // Checked out nowhere, it is moved by name: Git refuses while a rebase holds it.
    const moved = checkout ? await git.run(['merge', '--ff-only', '--no-overwrite-ignore', to], checkout) : await git.run(['branch', '--force', '--no-track', target.base, to], target.path)
    if (moved.code === 0) return { merged: true }
    // Somebody wrote, or committed, right then: nothing was touched, and looked at again it says what holds it.
    const { state } = checkout ? (await look(git, target)).view : { state: 'busy' as const }
    return { merged: false, reason: state === 'ready' || state === 'merged' ? 'failed' : state, detail: said(moved) }
  })
}
