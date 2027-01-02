/**
 * App-owned "deliver a mutating loop's result as a DRAFT PR" primitive.
 *
 * This is the single sanctioned path for a loop's work to leave the machine:
 * push the (already-committed) ticket/integration branch and open a **draft**
 * pull request against the designated integration branch. specrails never
 * merges and never opens a non-draft PR — the human owns the merge.
 *
 * Degradation ladder (a loop must NEVER fail because a PR could not be opened):
 *   pr-created  → branch pushed AND `gh pr create --draft` succeeded.
 *   pushed      → branch pushed but the PR could not be created (no `gh`, not
 *                 authenticated, insufficient remote perms). The user can open
 *                 the PR by hand from the pushed branch.
 *   local-only  → the branch could not be pushed (no remote / no network /
 *                 auth). The work is still safe as a local branch.
 *
 * Pure over an injectable `Exec` so it is unit-tested without git/gh or a network.
 */
import { execFile } from 'child_process'
import { gitInvocationEnv, isGitCommand } from '../../../util/git-invocation'
import { assertGitAllowed } from '../../../git-guardrails'
import { passingDeliveryFailure } from '../../../delivery-failure'
import { treeKillSafe, windowsSpawnEnv } from '../../../util/win-spawn'
import { isOnGithub } from './pr-repository'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
  /** It was ended because its time ran out. */
  timedOut?: true
}

/** `whileMoving`: how long it may take is not known (a push), so its time runs only while it says nothing. */
export interface ExecOptions { whileMoving?: boolean; /** Instead of the one that every command has. */ timeoutMs?: number }

/** Injectable command executor (git / gh). Default shells out to the binary. */
export interface Exec {
  run(cmd: string, args: string[], cwd: string, options?: ExecOptions): Promise<ExecResult>
}

export const PR_COMMAND_TIMEOUT_MS = 120_000
/** A repository may have a hook that runs its tests before each push: that takes longer than any network. */
const PUSH_HOOK_TIMEOUT_MS = 20 * 60_000

export function createBoundedExec(timeoutMs = PR_COMMAND_TIMEOUT_MS): Exec {
  return {
    run(cmd, args, cwd, { whileMoving = false, timeoutMs: ofThis = timeoutMs } = {}) {
      const boundedTimeoutMs = Math.max(1, Math.floor(ofThis))
      return new Promise<ExecResult>((resolve) => {
      // `windowsSpawnEnv()` backfills SystemRoot / ComSpec / USERPROFILE, which a
      // GUI-launched / pkg-stripped Windows sidecar can lack — without them the
      // `git`/`gh` child (and the `sh -c` the `!gh …` credential helper runs) can
      // fail to start. NOT `gitExecEnv()`: that hardened env disables credentials
      // (GIT_ASKPASS=echo / GIT_TERMINAL_PROMPT=0), which the push must keep. No-op
      // on POSIX (returns process.env), so mac/Linux behaviour is byte-identical.
      const plainEnv = isGitCommand(cmd) ? gitInvocationEnv(windowsSpawnEnv(), args) : windowsSpawnEnv()
      // Neither Git nor Git LFS says how far a push is unless a terminal looks at it, or it is asked to.
      const env = whileMoving ? { ...plainEnv, GIT_LFS_FORCE_PROGRESS: '1' } : plainEnv
      const saidArgs = whileMoving ? args.flatMap((arg, at) => at === args.indexOf('push') ? [arg, '--progress'] : [arg]) : args
      // These commands can run while holding the per-repository mutation lock.
      // A wedged credential helper/network child must be reaped before the lock
      // can be released; otherwise every later launch/decision/checkout hangs
      // behind it forever. Two minutes is deliberately generous for gh, and for a
      // push that has stopped: one that advances takes what its size needs.
      let timedOut = false
      const child = execFile(cmd, saidArgs, {
        cwd,
        env,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      }, (err, stdout, stderr) => {
        clearTimeout(timer)
        const code = err && typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : err ? 1 : 0
        // Cut by us: it was waiting for a network that does not answer, or for a password that nobody types.
        const errorText = timedOut ? `${cmd} ${args[0] ?? ''} did not answer in ${Math.round(boundedTimeoutMs / 1000)} seconds` : err ? err.message : ''
        resolve({
          code,
          stdout: stdout?.toString() ?? '',
          stderr: timedOut ? `${stderr?.toString() ?? ''}\n${errorText}`.trim() : stderr?.toString() || errorText,
          ...(timedOut ? { timedOut } : {}),
        })
      })
      // With its children: on Windows the one that talks to the remote outlives `git`, and would go on pushing.
      const end = (): void => {
        timedOut = true
        if (child.pid) treeKillSafe(child.pid, 'SIGTERM', () => { child.kill('SIGTERM') })
      }
      let timer = setTimeout(end, boundedTimeoutMs)
      if (whileMoving) {
        const moved = (): void => { if (timedOut) return; clearTimeout(timer); timer = setTimeout(end, boundedTimeoutMs) }
        child.stdout?.on('data', moved)
        child.stderr?.on('data', moved)
      }
      })
    },
  }
}

export const defaultExec: Exec = createBoundedExec()

type PrPublishState = 'pr-created' | 'pushed' | 'local-only'

interface PrPublishResult {
  state: PrPublishState
  branch: string
  /** Present only when state === 'pr-created'. */
  prUrl?: string
  /** Draft lifecycle reported by an adopted existing PR, when available. */
  isDraft?: boolean
  /** Human/machine-readable reason for a degraded (pushed / local-only) outcome. */
  reason?: string
  /** See `PushBranchResult`. */
  isRefused?: true
}

interface PublishDraftPrInput {
  /** A git dir that shares the repo's object-store (the worktree or the base repo). */
  repoDir: string
  /** The already-committed branch carrying the work. */
  branch: string
  /** The designated integration branch the draft PR targets. */
  baseBranch: string
  title: string
  body: string
  /** Remote to push to (default `origin`). */
  remote?: string
  /** Immutable settled object to publish under `branch`. When present, the
   * branch ref may move without changing what this delivery pushes. */
  sourceSha?: string
}

interface PushBranchInput {
  /** A git dir that shares the repo's object-store (the worktree or the base repo). */
  repoDir: string
  /** The already-committed branch carrying the work. */
  branch: string
  /** Protected base branch: never push this branch as a delivery head. */
  baseBranch: string
  /** Remote to push to (default `origin`). */
  remote?: string
  /** Optional verified commit to publish. Existing-PR continuations pass the
   *  worktree HEAD here so a concurrent local ref move cannot make `pr_ready`
   *  describe a different commit than the one the run produced. */
  sourceSha?: string
}

type PushBranchResult =
  | { state: 'pushed'; branch: string }
  /** `isRefused`: the remote is there and takes this branch. What stopped it is of the repository (a hook of its own, a file too big), and pushing the same again changes nothing. */
  | { state: 'local-only'; branch: string; reason: string; isRefused?: true }

/** Extract the first PR URL gh prints (e.g. https://github.com/o/r/pull/12). */
export function parsePrUrl(stdout: string): string | undefined {
  const m = stdout.match(/https?:\/\/\S+\/pull\/\d+/)
  return m ? m[0] : undefined
}

interface ExistingPrCandidate {
  url?: unknown
  isDraft?: unknown
  headRefName?: unknown
  baseRefName?: unknown
  state?: unknown
}

/**
 * Recover an ambiguously-created PR by its exact remote identity. GitHub does
 * not allow a second open PR for the same head in the common case, but we still
 * require exactly one OPEN head/base match before adopting it: a fuzzy title or
 * ticket match would attach the delivery to someone else's review.
 */
async function findExactOpenPr(
  exec: Exec,
  input: Pick<PublishDraftPrInput, 'repoDir' | 'branch' | 'baseBranch'>,
): Promise<{ prUrl: string; isDraft?: boolean } | null> {
  const lookup = await exec.run(
    'gh',
    [
      'pr', 'list', '--state', 'open', '--head', input.branch, '--base', input.baseBranch,
      '--json', 'url,isDraft,headRefName,baseRefName,state',
    ],
    input.repoDir,
  )
  if (lookup.code !== 0) return null
  try {
    const parsed = JSON.parse(lookup.stdout) as unknown
    if (!Array.isArray(parsed)) return null
    const exact = (parsed as ExistingPrCandidate[]).filter((candidate) =>
      candidate.state === 'OPEN' &&
      candidate.headRefName === input.branch &&
      candidate.baseRefName === input.baseBranch &&
      typeof candidate.url === 'string' &&
      parsePrUrl(candidate.url) === candidate.url,
    )
    if (exact.length !== 1) return null
    return {
      prUrl: exact[0].url as string,
      ...(typeof exact[0].isDraft === 'boolean' ? { isDraft: exact[0].isDraft } : {}),
    }
  } catch {
    return null
  }
}

/** Push a committed delivery branch, including the gh-credential retry used by
 *  draft PR creation. This is also used for follow-up commits on an existing PR:
 *  that path must update the same remote PR branch without trying to create a
 *  second PR. */
export async function pushBranch(exec: Exec, input: PushBranchInput): Promise<PushBranchResult> {
  const remote = input.remote ?? 'origin'
  const { repoDir, branch, baseBranch, sourceSha } = input

  if (sourceSha !== undefined && !/^[0-9a-f]{40,64}$/i.test(sourceSha)) {
    return { state: 'local-only', branch, reason: 'invalid verified source commit' }
  }
  // A raw commit refspec deliberately omits `-u`: git cannot configure branch
  // tracking from an object id, and an existing PR branch already has a remote.
  const pushArgs = sourceSha
    ? ['push', remote, `${sourceSha}:refs/heads/${branch}`]
    : ['push', '-u', remote, branch]
  assertGitAllowed('git', pushArgs, { protectedBranch: baseBranch })
  let push = await exec.run('git', pushArgs, repoDir, { whileMoving: true })
  let signedWith: string[] = []
  if (push.code !== 0 && !push.timedOut && isCredentialFailure(push)) {
    const withGh = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential']
    const retry = await exec.run('git', [...withGh, ...pushArgs], repoDir, { whileMoving: true })
    if (!isCredentialFailure(retry)) { push = retry; signedWith = withGh }
  }
  if (push.code === 0) return { state: 'pushed', branch }
  // Who says it, git or a hook of the repository that runs before each push? Asked without the hook, and sending nothing, the remote answers.
  const [, ...what] = pushArgs, isThere = (await exec.run('git', [...signedWith, 'push', '--dry-run', '--no-verify', ...what], repoDir)).code === 0
  if (isThere && push.timedOut) push = await exec.run('git', [...signedWith, ...pushArgs], repoDir, { whileMoving: true, timeoutMs: PUSH_HOOK_TIMEOUT_MS })
  if (push.code === 0) return { state: 'pushed', branch }
  return { state: 'local-only', branch, ...(isThere ? { reason: refusalFrom(push), isRefused: true } : { reason: reasonFrom(push) }) }
}

export async function publishDraftPr(exec: Exec, input: PublishDraftPrInput): Promise<PrPublishResult> {
  const remote = input.remote ?? 'origin'
  const { repoDir, branch, baseBranch } = input

  // 1. Push the branch (set upstream). Failure → local-only, never throw.
  //    Guardrail: never force-push, never push the integration branch itself.
  const pushed = await pushBranch(exec, { repoDir, branch, baseBranch, remote, sourceSha: input.sourceSha })
  if (pushed.state === 'local-only') return pushed

  return openDraftPr(exec, input)
}

/** Why a pull request was not opened: the tool is not on this computer, nobody is signed in to it, or something else, which GitHub says. */
export type NotOpenedWhy = 'no-tool' | 'signed-out' | 'refused'
export function whyNotOpened(reason: string | undefined): { why: NotOpenedWhy; detail?: string } {
  const said = (reason ?? '').trim()
  if (/\bENOENT\b|command not found|not recognized as an internal/i.test(said)) return { why: 'no-tool' }
  if (/gh auth login|not logged in|not authenticated|authentication|bad credentials|HTTP 401|GH_TOKEN/i.test(said)) return { why: 'signed-out' }
  return { why: 'refused', ...(said ? { detail: said.slice(0, 300) } : {}) }
}

/**
 * Opens the pull request of a delivery that is on its remote already, and nothing else: nothing is pushed.
 * One that the person opened by hand is taken, also when it is merged by now, as long as what it merged is
 * what was delivered (`commits`).
 */
export async function openDeliveredPr(exec: Exec, input: Omit<PublishDraftPrInput, 'remote' | 'sourceSha'> & { commits: readonly string[] }): Promise<PrPublishResult> {
  const opened = await openDraftPr(exec, input)
  if (opened.state === 'pr-created') return opened
  const merged = await findMergedPr(exec, input)
  return merged ? { state: 'pr-created', branch: input.branch, prUrl: merged } : opened
}

async function findMergedPr(exec: Exec, { repoDir, branch, baseBranch, commits }: Pick<PublishDraftPrInput, 'repoDir' | 'branch' | 'baseBranch'> & { commits: readonly string[] }): Promise<string | null> {
  const lookup = await exec.run('gh', ['pr', 'list', '--state', 'merged', '--head', branch, '--base', baseBranch, '--json', 'url,headRefOid'], repoDir)
  if (lookup.code !== 0) return null
  try {
    const all = JSON.parse(lookup.stdout) as Array<{ url?: unknown; headRefOid?: unknown }>
    const url = all.find(({ headRefOid }) => commits.includes(String(headRefOid)))?.url
    return typeof url === 'string' && parsePrUrl(url) === url ? url : null
  } catch { return null }
}

/** Failure (no gh, not signed in, no permission) → `pushed` with the reason, never throws. */
async function openDraftPr(exec: Exec, input: PublishDraftPrInput): Promise<PrPublishResult> {
  const { repoDir, branch, baseBranch, remote = 'origin' } = input
  const pr = await exec.run(
    'gh',
    ['pr', 'create', '--draft', '--base', baseBranch, '--head', branch, '--title', input.title, '--body', input.body],
    repoDir,
  )
  const prUrl = pr.code === 0 ? parsePrUrl(pr.stdout) : undefined
  if (!prUrl) {
    // `gh pr create` can report success without a parseable URL, return an
    // "already exists" error on a retry, or fail after GitHub accepted the
    // request. Resolve every ambiguous outcome by exact head/base identity.
    const existing = await findExactOpenPr(exec, { repoDir, branch, baseBranch })
    if (existing) return { state: 'pr-created', branch, ...existing }
    const reason = pr.code === 0 ? 'pr-created-no-url' : reasonFrom(pr)
    // `gh` asks for a session of a repository that is somewhere else too, where signing in opens nothing: its branch is all there is to deliver.
    const isElsewhere = passingDeliveryFailure(reason) === 'signin' && !await isOnGithub(exec, repoDir, remote)
    return { state: 'pushed', branch, reason: isElsewhere ? 'the repository is not on GitHub' : reason }
  }
  return { state: 'pr-created', branch, prUrl }
}

/** What says why, first: what the remote refused, then which branch, then what Git itself says. */
const TELLING = [/^remote: *(error|fatal):/i, /^! \[/, /^fatal:/i, /^error:/i]
/** Said on the way, whatever came of it. */
const PASSING = /^(warning:|hint:|remote: *$|(remote: )?(enumerating|counting|compressing|writing|resolving|uploading|filtering)\b|to https?:|delta compression|total \d)/i

function reasonFrom(r: ExecResult): string {
  const lines = (r.stderr.trim() || r.stdout.trim()).split(/[\r\n]+/).map(line => line.trim()).filter(Boolean)
  // The server may greet first: the line that says that it passes is the one that counts.
  const telling = lines.find(line => passingDeliveryFailure(line)) ?? TELLING.map(kind => lines.find(line => kind.test(line))).find(Boolean) ?? lines.find(line => !PASSING.test(line))
  if (r.timedOut) return `it was ended because it stopped advancing${telling ?? lines.at(-1) ? ` (${telling ?? lines.at(-1)})` : ''}`
  return telling ?? lines[0] ?? `exit ${r.code}`
}
/** What a hook of the repository or its server said, from its end: where a run of tests says what fails. */
const refusalFrom = (r: ExecResult): string => r.timedOut ? `it did not advance in ${PUSH_HOOK_TIMEOUT_MS / 60_000} minutes (its own hook runs before each push).`
  : `${r.stdout}\n${r.stderr}`.trim().split('\n').filter(line => !line.startsWith('error: failed to push some refs')).slice(-20).join('\n').slice(-1500) || reasonFrom(r)

/**
 * True when a failed `git push` looks like an HTTPS credential/authentication
 * problem (as opposed to a rejected ref, missing remote, network, etc.) — the
 * only class worth retrying through gh's credential helper. Matches the
 * canonical git strings, including the "'credential-<helper>' is not a git
 * command" case that happens when the configured helper binary isn't on PATH.
 */
export function isCredentialFailure(r: ExecResult): boolean {
  const s = `${r.stderr}\n${r.stdout}`.toLowerCase()
  return (
    s.includes('could not read username') ||
    s.includes('could not read password') ||
    s.includes('authentication failed') ||
    s.includes('credential-') ||
    s.includes('terminal prompts disabled')
  )
}
