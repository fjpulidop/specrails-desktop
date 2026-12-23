/**
 * What another computer delivered, brought here to go on from it: the branch its pull request
 * is on, as the remote has it. What this computer had there and the remote does not is never
 * lost: it stays in a branch of its own.
 */
import type { SpecWorkspace } from './spec-workspace'

type Checkout = SpecWorkspace['repositories'][number]
interface GitAnswer { code: number | null; stdout: string; stderr: string }
export interface DeliveredBranchPorts {
  git: { run(args: string[], cwd: string): Promise<GitAnswer> }
  /** Brings what the remote has now, not what it had a moment ago. */
  fetch(repoDir: string): Promise<{ ok: boolean; error?: string }>
  /** Moves what nobody committed in a checkout to a branch of its own; answers that branch, or nothing when there was nothing. */
  setAside(checkout: Checkout, label: string): Promise<string | undefined>
  /** `preferred`, or the first name like it that no branch has. */
  freeBranchName(repoDir: string, preferred: string): Promise<string>
}
export interface DeliveredBranchInput {
  repoDir: string
  /** The branch of the delivery, and the commits it delivered. */
  branch: string
  commits: string[]
  integrationBranch: string
  /** The checkout this computer already has for it: left on the branch, with what it holds. */
  checkout?: Checkout
  /** Names the branches that keep what was only here. */
  label: string
}

/** Answers the commit the work starts from and the branches that keep what was set aside; nothing when what was delivered is nowhere to be found. */
export async function bringDeliveredBranch(ports: DeliveredBranchPorts, input: DeliveredBranchInput): Promise<{ baseSha: string; setAside: string[] } | undefined> {
  const { repoDir, branch, checkout } = input
  const git = async (args: string[], cwd = repoDir): Promise<string> => {
    const answer = await ports.git.run(args, cwd)
    if (answer.code !== 0) throw new Error(`The branch ${branch} could not be brought here: ${answer.stderr.trim() || answer.stdout.trim()}`)
    return answer.stdout.trim()
  }
  const commitOf = async (ref: string): Promise<string | undefined> => { const answer = await ports.git.run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoDir); return answer.code === 0 ? answer.stdout.trim() : undefined }
  const has = async (whole: string, part: string): Promise<boolean> => (await ports.git.run(['merge-base', '--is-ancestor', part, whole], repoDir)).code === 0

  const fetched = await ports.fetch(repoDir), latest = input.commits.at(-1)
  const hasRemote = async (): Promise<boolean> => (await ports.git.run(['remote', 'get-url', 'origin'], repoDir)).code === 0
  // An older delivery is not what the other computer left: going on from it, the push would be refused at the end of the build.
  if (!fetched.ok && !(latest && await commitOf(latest)) && await hasRemote()) throw new Error(`The branch ${branch} could not be brought here: ${fetched.error || 'the remote cannot be reached'}`)
  const remote = await commitOf(`refs/remotes/origin/${branch}`), local = await commitOf(`refs/heads/${branch}`)
  if (!remote) {
    // Not published, or gone from the remote: it is still here when this computer delivered it itself.
    const here = local && (await Promise.all(input.commits.map(commitOf))).some(Boolean)
    if (!here) return undefined
  }
  const setAside: string[] = []
  const ahead = remote && !(local && await has(local, remote)) ? remote : undefined
  // Only a checkout that has to move is cleared: one that has it all goes on with what nobody committed in it.
  if (checkout && (ahead || checkout.branch !== branch)) { const moved = await ports.setAside(checkout, input.label); if (moved) setAside.push(moved) }
  if (ahead) {
    if (local && !await has(ahead, local)) {
      const kept = await ports.freeBranchName(repoDir, `${branch}-set-aside-${input.label}`)
      await git(['branch', kept, local])
      setAside.push(kept)
    }
    // `--keep` stops rather than drop anything the checkout still holds.
    if (checkout?.branch === branch) await git(['reset', '--keep', ahead], checkout.path)
    else await git(['branch', '--force', '--no-track', branch, ahead])
  }
  if (checkout && checkout.branch !== branch) await git(['checkout', branch], checkout.path)
  const base = await commitOf(`refs/remotes/origin/${input.integrationBranch}`) ?? await commitOf(input.integrationBranch)
  if (!base) throw new Error(`The branch ${input.integrationBranch}, which ${branch} starts from, could not be found.`)
  return { baseSha: await git(['merge-base', `refs/heads/${branch}`, base]), setAside }
}
