import type { Exec } from '../pr-publisher'
import { summarizeChecks } from '../pr-ci/pr-ci-status'

/**
 * Whether a pull request Specrails opened can be merged now, read from GitHub (`gh pr view`), and
 * merging it when the person asks. Specrails never merges on its own: the person presses the button
 * (the app, the phone, or an MCP client with the person's confirmation). What it merges is exactly
 * the head whose checks were read: anything pushed since, and GitHub refuses the merge.
 */
export type PrMergeState =
  /** It can be merged now (a draft is made ready first). */
  | 'ready'
  | 'checks-pending'
  | 'checks-failing'
  /** It no longer merges cleanly into its base. */
  | 'conflict'
  /** The repository asks for an approval first. */
  | 'needs-review'
  /** The repository asks for the branch to be brought up to date with its base first. */
  | 'behind'
  /** Another rule of the repository blocks it. */
  | 'blocked'
  /** GitHub is still working out whether it merges. */
  | 'checking'
  | 'merged'
  | 'closed'
  /** It is not of a repository of the project: nothing is asked about it, and nothing is done to it (`pr-repository.ts`). */
  | 'foreign'
  /** GitHub could not be asked. */
  | 'unknown'

export interface PrMergeability {
  url: string
  number: number | null
  state: PrMergeState
  draft: boolean
  headSha: string | null
  /** The branch it merges into. */
  base: string | null
  /** Names of its failing checks (bounded). */
  failing: string[]
}

export type PrMergeOutcome =
  | { merged: true }
  /** GitHub took it (a merge queue, a rule that merges once met) but has not merged it yet. */
  | { merged: false; queued: true }
  | { merged: false; queued?: false; reason: PrMergeState | 'moved' | 'failed'; detail?: string }

const VIEW_FIELDS = 'number,state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefOid,baseRefName,statusCheckRollup'

/** One of which nothing was read. */
const unread = (prUrl: string, state: 'unknown' | 'foreign'): PrMergeability => ({ url: prUrl, number: numberOf(prUrl), state, draft: false, headSha: null, base: null, failing: [] })

export async function readPrMergeability(exec: Exec, cwd: string, prUrl: string): Promise<PrMergeability> {
  const unknown = unread(prUrl, 'unknown')
  let view: Record<string, unknown>
  try {
    const result = await exec.run('gh', ['pr', 'view', prUrl, '--json', VIEW_FIELDS], cwd)
    if (result.code !== 0) return unknown
    view = JSON.parse(result.stdout) as Record<string, unknown>
  } catch { return unknown }
  const upper = (value: unknown): string => String(value ?? '').toUpperCase()
  const headSha = typeof view.headRefOid === 'string' && /^[0-9a-f]{40,64}$/i.test(view.headRefOid) ? view.headRefOid.toLowerCase() : null
  const read: PrMergeability = {
    url: prUrl, number: typeof view.number === 'number' ? view.number : unknown.number, state: 'unknown', draft: view.isDraft === true, headSha,
    base: typeof view.baseRefName === 'string' && view.baseRefName ? view.baseRefName : null,
    failing: [...new Set(summarizeChecks(view.statusCheckRollup).failures.map(failure => failure.name))].slice(0, 12),
  }
  return { ...read, state: mergeStateOf(view, upper) }
}

function mergeStateOf(view: Record<string, unknown>, upper: (value: unknown) => string): PrMergeState {
  const state = upper(view.state), mergeable = upper(view.mergeable), status = upper(view.mergeStateStatus), review = upper(view.reviewDecision)
  if (state === 'MERGED') return 'merged'
  if (state === 'CLOSED') return 'closed'
  if (mergeable === 'CONFLICTING' || status === 'DIRTY') return 'conflict'
  // Any failing check, required or not: the button promises green checks.
  const checks = summarizeChecks(view.statusCheckRollup)
  if (checks.failures.length) return 'checks-failing'
  if (checks.pending > 0) return 'checks-pending'
  if (review === 'REVIEW_REQUIRED' || review === 'CHANGES_REQUESTED') return 'needs-review'
  if (status === 'BEHIND') return 'behind'
  if (status === 'BLOCKED') return 'blocked'
  if (mergeable === 'UNKNOWN' || status === 'UNKNOWN' || !mergeable) return 'checking'
  // CLEAN, HAS_HOOKS, UNSTABLE without a failing check, or DRAFT (which hides the rest until it is ready).
  return 'ready'
}

const numberOf = (prUrl: string): number | null => { const match = /\/pull\/(\d+)/.exec(prUrl); return match ? Number(match[1]) : null }

/** `host/owner/repo` of a pull request URL (just `owner/repo` on github.com), or null. */
export function repositoryOf(prUrl: string): string | null {
  try {
    const url = new URL(prUrl)
    const [owner, repo, kind] = url.pathname.split('/').filter(Boolean)
    if (!owner || !repo || kind !== 'pull') return null
    return url.hostname === 'github.com' ? `${owner}/${repo}` : `${url.hostname}/${owner}/${repo}`
  } catch { return null }
}

/** How the repository lets a pull request in: a merge commit where it is allowed, else squash, else rebase. */
export async function mergeMethodOf(exec: Exec, cwd: string, prUrl: string): Promise<'--merge' | '--squash' | '--rebase'> {
  const repository = repositoryOf(prUrl)
  if (!repository) return '--merge'
  try {
    const result = await exec.run('gh', ['repo', 'view', repository, '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'], cwd)
    if (result.code !== 0) return '--merge'
    const allowed = JSON.parse(result.stdout) as Record<string, unknown>
    if (allowed.mergeCommitAllowed !== false) return '--merge'
    if (allowed.squashMergeAllowed === true) return '--squash'
    if (allowed.rebaseMergeAllowed === true) return '--rebase'
    return '--merge'
  } catch { return '--merge' }
}

const firstLine = (text: string): string => text.trim().split('\n').find(line => line.trim())?.trim().slice(0, 300) ?? ''

/**
 * Merge it, if it can be merged now and its head is still `expectedHead`. A draft is made ready first.
 * The branch is left as the repository says (GitHub deletes it when the repository asks it to).
 */
export async function mergePullRequest(exec: Exec, cwd: string, prUrl: string, expectedHead: string): Promise<PrMergeOutcome> {
  const now = await readPrMergeability(exec, cwd, prUrl)
  if (now.state === 'merged') return { merged: true }
  if (now.state !== 'ready') return { merged: false, reason: now.state }
  if (!now.headSha || now.headSha !== expectedHead.toLowerCase()) return { merged: false, reason: 'moved' }
  const method = await mergeMethodOf(exec, cwd, prUrl)
  if (now.draft) {
    const ready = await exec.run('gh', ['pr', 'ready', prUrl], cwd).catch((error: Error) => ({ code: 1, stdout: '', stderr: error.message }))
    if (ready.code !== 0) return { merged: false, reason: 'failed', detail: firstLine(ready.stderr || ready.stdout) || `gh exited ${ready.code}` }
  }
  const merged = await exec.run('gh', ['pr', 'merge', prUrl, method, '--match-head-commit', now.headSha], cwd).catch((error: Error) => ({ code: 1, stdout: '', stderr: error.message }))
  if (merged.code !== 0) return { merged: false, reason: 'failed', detail: firstLine(merged.stderr || merged.stdout) || `gh exited ${merged.code}` }
  const after = await readPrMergeability(exec, cwd, prUrl)
  if (after.state === 'merged') return { merged: true }
  // Accepted, not merged yet: a merge queue or a rule that merges it once met.
  return after.state === 'closed' ? { merged: false, reason: 'closed' } : { merged: false, queued: true }
}

/** Reading and merging through `gh`, from `cwd` (the project's checkout), those of the project's repositories (`isOurs`) and no other. */
export function prMergePorts(exec: Exec, cwd: string, isOurs: (prUrl: string) => Promise<boolean>): { read(prUrl: string): Promise<PrMergeability>; merge(prUrl: string, headSha: string): Promise<PrMergeOutcome> } {
  return {
    read: async prUrl => await isOurs(prUrl) ? readPrMergeability(exec, cwd, prUrl) : unread(prUrl, 'foreign'),
    merge: async (prUrl, headSha) => await isOurs(prUrl) ? mergePullRequest(exec, cwd, prUrl, headSha) : { merged: false, reason: 'foreign' },
  }
}
