/**
 * Git worktree lifecycle for parallel-rail isolation. Each isolated ticket run
 * gets its own worktree on its own branch off the integration base, so
 * concurrent AI CLIs never collide on a shared working tree; the merge-manager
 * later integrates the branches back. The caller passes the conventional
 * branch name (`<type>/<ref>-<kebab-title>`, see pr-naming.ts); when absent
 * the legacy `sr/<slug>/ticket-<id>` fallback is used.
 *
 * All git I/O goes through an injectable `GitRunner` so the logic is unit-tested
 * without a real repository. Worktrees live under `$HOME` (never in the repo) and
 * share the repo's `.git`/object-store (the established `.claude/worktrees/**`
 * carve-out). The per-run workspace OVERLAY for relocated projects is assembled by
 * the caller (workspace-manager) — this module owns only the git worktree.
 */
import { execFile } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { windowsSpawnEnv } from './util/win-spawn'
import { gitInvocationEnv, gitSubcommand } from './util/git-invocation'
import { annotateIndexLockFailure, waitForIndexLockRelease } from './util/git-index-lock'

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

/** Injectable git executor. The default shells out to the system `git`. */
export interface GitRunner {
  run(args: string[], cwd: string): Promise<GitResult>
}

const GIT_RUNNER_TIMEOUT_MS = 120_000

export const defaultGitRunner: GitRunner = {
  async run(args, cwd) {
    // A status read waits (bounded) for a live index.lock so it sees the
    // settled index, not a half-staged commit; a lock failure gets an
    // actionable explanation. See util/git-index-lock.ts.
    if (gitSubcommand(args)?.name === 'status') await waitForIndexLockRelease(cwd)
    return annotateIndexLockFailure(await spawnGit(args, cwd), cwd)
  },
}

function spawnGit(args: string[], cwd: string): Promise<GitResult> {
  return new Promise<GitResult>((resolve) => {
    // SystemRoot/ComSpec backfill so worktree + PR-decision git ops don't fail
    // to start under a pkg-stripped Windows sidecar env. No-op on POSIX. Reads
    // skip Git's optional index locks (util/git-invocation.ts).
    const env = gitInvocationEnv(windowsSpawnEnv(), args)
    execFile('git', args, {
      cwd,
      env,
      timeout: GIT_RUNNER_TIMEOUT_MS,
      killSignal: 'SIGTERM',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout, stderr) => {
      const code = err && typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : err ? 1 : 0
      resolve({ code, stdout: stdout?.toString() ?? '', stderr: stderr?.toString() ?? '' })
    })
  })
}

/** True when `dir` is inside a git working tree. Worktree isolation is impossible
 *  without git, so the caller falls back to the shared cwd + tells the user. */
export async function isGitRepo(git: GitRunner, dir: string): Promise<boolean> {
  const r = await git.run(['rev-parse', '--is-inside-work-tree'], dir)
  return r.code === 0 && r.stdout.trim() === 'true'
}

/**
 * Whether a repo can be worktree-isolated:
 *  - `no-git`     → not a git working tree.
 *  - `no-commits` → a git repo with an UNBORN HEAD (no commits yet) — `git
 *    worktree add … HEAD` fails ("invalid reference: HEAD"), so isolation is
 *    impossible until there's an initial commit.
 *  - `ok`         → has a resolvable HEAD; safe to branch worktrees from it.
 */
export async function repoIsolationStatus(git: GitRunner, dir: string): Promise<'ok' | 'no-git' | 'no-commits'> {
  if (!(await isGitRepo(git, dir))) return 'no-git'
  const head = await git.run(['rev-parse', '--verify', '--quiet', 'HEAD'], dir)
  return head.code === 0 ? 'ok' : 'no-commits'
}

/** Legacy fallback branch name for a ticket's isolated run (used only when the
 *  caller does not pass a conventional preferred name — see pr-naming.ts). */
export function worktreeBranch(slug: string, ticketId: number): string {
  return `sr/${slug}/ticket-${ticketId}`
}

/** Absolute worktree path for a ticket (under the per-project $HOME area). */
export function worktreePath(worktreesRoot: string, ticketId: number): string {
  return path.join(worktreesRoot, `ticket-${ticketId}`)
}

export interface CreateWorktreeInput {
  repoDir: string
  worktreesRoot: string
  slug: string
  ticketId: number
  /** Base ref the worktree branches from (default the repo's current HEAD). */
  baseRef?: string
  /** Preferred branch name (conventional `<type>/<ref>-<kebab-title>` from
   *  pr-naming). Absent → legacy `sr/<slug>/ticket-<id>` fallback, so other
   *  callers keep their byte-identical behaviour. */
  branch?: string
  /** For active-PR continuation only: safely fast-forward an existing local
   *  branch/worktree from `baseRef` before the run starts. Never rewrites
   *  diverged or locally-ahead branches. */
  refreshFromBaseRef?: boolean
  /** A fresh launch owns a new mount and branch; prior attempts stay intact. */
  fresh?: boolean
  /** Exact delivered branch continuations may reuse a mount at another run path. */
  reuseBranchWorktree?: boolean
  /** Fresh branches only: adopt a checkout prepared ahead of time (see
   *  modules/delivery/runtime/worktree-preparation-pool.ts) instead of
   *  writing every file now. Any failure falls back to a plain `worktree add`. */
  claimPrepared?: ClaimPreparedCheckout
}

/** A detached, fully populated linked worktree prepared before it was needed.
 *  `discard` removes it (it never held anyone's work). */
export interface PreparedCheckout {
  path: string
  discard(): Promise<void>
}

export type ClaimPreparedCheckout = () => Promise<PreparedCheckout | null>

/** Parallel checkout fan-out for worktree population (Git ≥ 2.32 honours it,
 *  older Git ignores the unknown key). Measured on a 5k-file repository:
 *  `worktree add` 2.2–2.5 s sequential vs 1.0–1.2 s with 4 workers; 8 workers
 *  was not faster. */
const CHECKOUT_WORKERS = 4
const CHECKOUT_WORKERS_TTL_MS = 60_000
const checkoutWorkersCache = new Map<string, { at: number; args: Promise<string[]> }>()

/** `-c checkout.workers=4` unless the person configured `checkout.workers` at
 *  any scope for this repository (their value wins). Cached briefly per repo. */
export function checkoutWorkersArgs(git: GitRunner, repoDir: string, now: () => number = Date.now): Promise<string[]> {
  const key = canonicalWorktreePath(repoDir)
  const cached = checkoutWorkersCache.get(key)
  if (cached && now() - cached.at < CHECKOUT_WORKERS_TTL_MS) return cached.args
  const args = git.run(['config', '--get', 'checkout.workers'], repoDir)
    // Exit 1 = unset. Any other failure keeps Git's own default.
    .then((r) => (r.code === 1 ? ['-c', `checkout.workers=${CHECKOUT_WORKERS}`] : []))
    .catch(() => [])
  checkoutWorkersCache.set(key, { at: now(), args })
  return args
}

/** Test-only: forget cached `checkout.workers` probes. */
export function __resetCheckoutWorkersCache(): void {
  checkoutWorkersCache.clear()
}

/**
 * Turn a prepared checkout into the run's worktree: reset it to the exact
 * base (only the delta since preparation is written), move it to the run path
 * and create the branch with `git checkout --no-track -b`, which is also what
 * runs the person's `post-checkout` hook — exactly once, after the files exist,
 * as `worktree add` would (the preparation used `--no-checkout` + `reset`,
 * which run no hook). Returns false (and leaves nothing behind) when any step
 * fails, so the caller falls back to a plain `worktree add`.
 */
async function adoptPreparedCheckout(
  git: GitRunner,
  input: { repoDir: string; claimPrepared: ClaimPreparedCheckout },
  branch: string,
  wt: string,
  base: string,
): Promise<boolean> {
  let prepared: PreparedCheckout | null = null
  try {
    prepared = await input.claimPrepared()
  } catch {
    return false
  }
  if (!prepared) return false
  const target = await gitRun(git, ['rev-parse', '--verify', `${base}^{commit}`], input.repoDir)
  const targetSha = target.code === 0 ? target.stdout.trim() : ''
  if (!/^[0-9a-f]{40,64}$/i.test(targetSha)) {
    await prepared.discard().catch(() => {})
    return false
  }
  const head = await gitRun(git, ['rev-parse', '--verify', 'HEAD'], prepared.path)
  if (head.code !== 0 || head.stdout.trim() !== targetSha) {
    const workers = await checkoutWorkersArgs(git, input.repoDir)
    const reset = await gitRun(git, [...workers, 'reset', '--hard', '--quiet', targetSha], prepared.path)
    if (reset.code !== 0) {
      await prepared.discard().catch(() => {})
      return false
    }
  }
  try {
    await fs.promises.mkdir(path.dirname(wt), { recursive: true })
  } catch {
    await prepared.discard().catch(() => {})
    return false
  }
  const moved = await gitRun(git, ['worktree', 'move', prepared.path, wt], input.repoDir)
  if (moved.code !== 0) {
    await prepared.discard().catch(() => {})
    return false
  }
  const checkout = await gitRun(git, ['checkout', '--quiet', '--no-track', '-b', branch, targetSha], wt)
  if (checkout.code !== 0) {
    // The mount is ours and holds nothing yet; the branch may exist only if
    // checkout created it before failing (it never did when -b failed).
    await gitRun(git, ['worktree', 'remove', '--force', wt], input.repoDir)
    const created = await gitRun(git, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], input.repoDir)
    if (created.code === 0 && created.stdout.trim() === targetSha) {
      await gitRun(git, ['update-ref', '-d', `refs/heads/${branch}`, targetSha], input.repoDir)
    }
    return false
  }
  return true
}

export interface WorktreeHandle {
  branch: string
  worktreePath: string
  /** True only when this call mounted the linked worktree. A reused mount is
   *  borrowed state and must not be torn down by allocation rollback. */
  worktreeCreated?: boolean
  /** True only when this call created the branch ref. Existing/resumed/PR
   *  branches are borrowed and must never be deleted by allocation rollback. */
  branchCreated?: boolean
}

export const PR_NEVER_STAGE_PATHS = [
  '.claude/agent-memory',
  '.claude/agent-memory/**',
  '.claude/agent-memory/explanations',
  '.claude/agent-memory/explanations/**',
  '.codex/agent-memory',
  '.codex/agent-memory/**',
  '.codex/agent-memory/explanations',
  '.codex/agent-memory/explanations/**',
  '.gemini/agent-memory',
  '.gemini/agent-memory/**',
  '.gemini/agent-memory/explanations',
  '.gemini/agent-memory/explanations/**',
  '.kimi-code/agent-memory',
  '.kimi-code/agent-memory/**',
  '.kimi-code/agent-memory/explanations',
  '.kimi-code/agent-memory/explanations/**',
  // The relocated workspace root. The Revision gate harvests reviewer scores
  // from `.specrails/agent-memory/explanations/`, so that dir now materializes
  // inside the worktree — it is private evidence, never PR content.
  '.specrails/agent-memory',
  '.specrails/agent-memory/**',
  '.specrails/agent-memory/explanations',
  '.specrails/agent-memory/explanations/**',
  // Core's run state. Without a populated relocated workspace (an assembly that
  // has not finished or failed) the backlog root is the run checkout, so the
  // pipeline directory (run artifacts, the materialized runtime package with
  // its node_modules) and the engine store land inside the worktree. They are
  // never PR content.
  '.specrails/pipeline',
  '.specrails/pipeline/**',
  '.specrails/engine-store.sqlite',
  '.specrails/engine-store.sqlite-wal',
  '.specrails/engine-store.sqlite-shm',
  // The run browser tool's captures (screenshots, console, page text): review evidence, never PR content.
  '.specrails/browser-evidence',
  '.specrails/browser-evidence/**',
] as const

const PR_NEVER_STAGE_EXCLUDE_MARKER_BEGIN = '# specrails: never stage private agent artifacts'
const PR_NEVER_STAGE_EXCLUDE_MARKER_END = '# /specrails: never stage private agent artifacts'
// The rail overlay's manifest sits at every rail worktree root. Commits already exclude it
// literally, but untracked it showed in `git status`, and reviewers kept raising it as a human
// check ("confirm .sr-rail-overlay.json is host-owned and not committed").
const OVERLAY_MANIFEST_EXCLUDE = '/.sr-rail-overlay.json'
// Build and tool caches the run's own checks write (a React delivery committed the
// tsconfig.tsbuildinfo that `tsc -b` left behind). Ignored only while UNTRACKED: a repository
// that tracks one of these keeps committing its changes.
export const GENERATED_ARTIFACT_EXCLUDES = [
  '*.tsbuildinfo', '.DS_Store', '__pycache__/', '*.py[co]', '.pytest_cache/', '.mypy_cache/', '.ruff_cache/',
  '.swiftpm/', '/.build/', '.dart_tool/', '.gradle/', 'node_modules/', '/target/',
] as const
// The framework surface the overlay links into every worktree (Specrails' own commands, skills
// and agents). Commits already leave the overlay out; untracked it still showed in `git status`,
// so agents asked whether it would reach the pull request. Ignored only while untracked: a
// repository that installed Specrails in-repo and tracks these keeps them.
// No trailing slash: the overlay mounts these as SYMLINKS, and a `dir/` pattern matches only real
// directories, so a linked `.claude/skills/sr-implement` stayed visible and `git add -A` staged it.
export const FRAMEWORK_SURFACE_EXCLUDES = [
  '/.claude/commands/specrails', '/.claude/skills/sr-*', '/.claude/agents/sr-*',
  '/.codex/skills/sr-*', '/.agents/skills/sr-*', '/.gemini/commands/specrails', '/.kimi-code/skills/sr-*',
] as const
// The worktree's `.specrails` directory is where an agent keeps what is not the change: its hand-off
// note, screenshots, downloaded packages, caches, patches it tried. Its instructions call it private,
// and a delivery once carried seventeen such files into a pull request. Ignored only while UNTRACKED:
// a repository that tracks files under `.specrails` keeps committing their changes. No trailing
// slash: a relocated workspace mounts it as a symlink, which a `dir/` pattern does not match.
export const WORKTREE_SCRATCH_EXCLUDES = ['/.specrails'] as const
const PR_NEVER_STAGE_EXCLUDE_BLOCK = [
  PR_NEVER_STAGE_EXCLUDE_MARKER_BEGIN,
  ...PR_NEVER_STAGE_PATHS,
  OVERLAY_MANIFEST_EXCLUDE,
  ...FRAMEWORK_SURFACE_EXCLUDES,
  ...WORKTREE_SCRATCH_EXCLUDES,
  ...GENERATED_ARTIFACT_EXCLUDES,
  PR_NEVER_STAGE_EXCLUDE_MARKER_END,
].join('\n')

export async function ensurePrNeverStageExcludes(git: GitRunner, worktreePath: string): Promise<void> {
  const resolved = await git.run(['rev-parse', '--git-path', 'info/exclude'], worktreePath).catch(() => null)
  if (!resolved || resolved.code !== 0) return
  const rawPath = resolved.stdout.trim()
  if (!rawPath) return
  const excludePath = path.isAbsolute(rawPath) ? rawPath : path.join(worktreePath, rawPath)
  try {
    await fs.promises.mkdir(path.dirname(excludePath), { recursive: true })
    const current = await fs.promises.readFile(excludePath, 'utf8').catch(() => '')
    const blockRe = new RegExp(`\\n?${escapeRegExp(PR_NEVER_STAGE_EXCLUDE_MARKER_BEGIN)}[\\s\\S]*?${escapeRegExp(PR_NEVER_STAGE_EXCLUDE_MARKER_END)}\\n?`, 'g')
    const cleaned = current.replace(blockRe, '').replace(/\s+$/, '')
    const next = `${cleaned}${cleaned ? '\n\n' : ''}${PR_NEVER_STAGE_EXCLUDE_BLOCK}\n`
    if (next !== current) await fs.promises.writeFile(excludePath, next)
  } catch {
    // Best-effort only: commitWorktree still applies explicit pathspec excludes.
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function fastForwardExistingBranch(
  git: GitRunner,
  repoDir: string,
  branch: string,
  baseRef: string | undefined,
  mountedWorktreePath?: string,
): Promise<void> {
  if (!baseRef) return
  if (mountedWorktreePath) {
    const ancestor = await git.run(['merge-base', '--is-ancestor', 'HEAD', baseRef], mountedWorktreePath)
    if (ancestor.code !== 0) return
    await git.run(['merge', '--ff-only', baseRef], mountedWorktreePath).catch(() => {})
    return
  }

  const localRef = `refs/heads/${branch}`
  const ancestor = await git.run(['merge-base', '--is-ancestor', localRef, baseRef], repoDir)
  if (ancestor.code !== 0) return
  await git.run(['update-ref', localRef, baseRef], repoDir).catch(() => {})
}

/**
 * Create a fresh worktree+branch for a ticket. Idempotent-ish: an existing
 * branch or mount is resumed without rewriting it. Throws on git failure; only
 * callers creating fresh work may choose shared cwd. PR continuations must fail
 * closed because shared cwd cannot guarantee branch identity.
 */
function canonicalWorktreePath(value: string): string {
  try { return fs.realpathSync.native(value) } catch { return path.resolve(value) }
}

export async function createWorktree(git: GitRunner, input: CreateWorktreeInput): Promise<WorktreeHandle> {
  const branch = input.branch ?? worktreeBranch(input.slug, input.ticketId)
  const wt = worktreePath(input.worktreesRoot, input.ticketId)
  const base = input.baseRef ?? 'HEAD'

  // RESUME-AWARE (idempotency): a re-launched rail must pick up the partial work
  // from a prior stopped run, NEVER wipe it. So:
  //  1. worktree still checked out → reuse it as-is.
  //  2. branch exists (worktree was cleaned but its commits were kept) → re-check
  //     it out into a worktree (resume from the committed partial work).
  //  3. neither → create a fresh branch off base.
  const existing = await listWorktrees(git, input.repoDir)
  let mounted = existing.find((p) => canonicalWorktreePath(p) === canonicalWorktreePath(wt))
  if (input.reuseBranchWorktree) {
    // New allocations have run-specific paths. A continuation must find the
    // exact recorded branch, never borrow a ticket-keyed mount on another ref.
    mounted = undefined
    for (const candidate of existing) {
      const head = await git.run(['rev-parse', '--abbrev-ref', 'HEAD'], candidate)
      if (head.code === 0 && head.stdout.trim() === branch) { mounted = candidate; break }
    }
  }
  if (mounted) {
    if (input.fresh) throw new Error(`Fresh launch cannot reuse existing worktree ${mounted}`)
    // The still-mounted worktree may be checked out on a DIFFERENT branch than
    // the caller's preferred name (the path is keyed by ticketId only, so a
    // stale mount from a prior run of the same ticket collides here). The
    // handle MUST report the branch that will actually carry the run's commits
    // — reporting the caller's preferred name recorded a branch that never
    // existed, so the later `git push` had no ref and the PR delivery wedged
    // at local-only. Detached HEAD / a git failure falls back to the input.
    const head = await git.run(['rev-parse', '--abbrev-ref', 'HEAD'], mounted)
    const actual = head.code === 0 ? head.stdout.trim() : ''
    const actualBranch = actual && actual !== 'HEAD' ? actual : branch
    if (input.refreshFromBaseRef && actualBranch === branch) {
      await fastForwardExistingBranch(git, input.repoDir, branch, input.baseRef, mounted)
    }
    await ensurePrNeverStageExcludes(git, mounted)
    return { branch: actualBranch, worktreePath: mounted, worktreeCreated: false, branchCreated: false }
  }
  const hasBranch = (await git.run(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], input.repoDir)).code === 0
  if (hasBranch && input.fresh) throw new Error(`Fresh launch cannot reuse existing branch ${branch}`)
  if (hasBranch && input.refreshFromBaseRef) {
    await fastForwardExistingBranch(git, input.repoDir, branch, input.baseRef)
  }
  if (!hasBranch && input.claimPrepared && await adoptPreparedCheckout(git, { repoDir: input.repoDir, claimPrepared: input.claimPrepared }, branch, wt, base)) {
    await ensurePrNeverStageExcludes(git, wt)
    return { branch, worktreePath: wt, worktreeCreated: true, branchCreated: true }
  }
  const workers = await checkoutWorkersArgs(git, input.repoDir)
  const args = hasBranch
    ? [...workers, 'worktree', 'add', wt, branch]
    : [...workers, 'worktree', 'add', '-b', branch, wt, base]
  const res = await git.run(args, input.repoDir)
  if (res.code !== 0) {
    const reason = res.stderr.trim() || res.stdout.trim() || `exit ${res.code}`
    // `worktree add -b` creates the branch before it writes the checkout. A failed add (a full
    // disk, a permission error) must not leave that branch, the half-written directory or its
    // registration behind: each retry would otherwise mint another suffixed branch.
    await rollBackFailedWorktreeAdd(git, input.repoDir, wt, hasBranch ? null : branch)
    const full = /No space left on device|ENOSPC/i.test(reason)
    throw new Error(full
      ? `The disk that holds the run checkouts is full, so git could not create the worktree for ${branch} (${reason}). Free disk space there, then launch again.`
      : `git worktree add failed for ${branch}: ${reason}`)
  }
  await ensurePrNeverStageExcludes(git, wt)
  return { branch, worktreePath: wt, worktreeCreated: true, branchCreated: !hasBranch }
}

/** Best effort: undo what a failed `git worktree add` left (its new branch, directory and registration). */
async function rollBackFailedWorktreeAdd(git: GitRunner, repoDir: string, wt: string, createdBranch: string | null): Promise<void> {
  try { await fs.promises.rm(wt, { recursive: true, force: true }) } catch { /* nothing was written */ }
  await git.run(['worktree', 'prune'], repoDir).catch(() => undefined)
  if (createdBranch) await git.run(['branch', '-D', createdBranch], repoDir).catch(() => undefined)
}

/** A run checkout could not populate a submodule its base commit records. */
export class SubmoduleUnavailableError extends Error {
  readonly code = 'submodule_unavailable'
  constructor(readonly submodulePath: string, message: string) {
    super(message)
    this.name = 'SubmoduleUnavailableError'
  }
}

interface RecordedSubmodule { name: string; path: string; sha: string; url: string | null }

/** Submodules `.gitmodules` declares that the checkout's index records as gitlinks. */
async function recordedSubmodules(git: GitRunner, dir: string): Promise<RecordedSubmodule[]> {
  try { await fs.promises.access(path.join(dir, '.gitmodules')) } catch { return [] }
  const declared = await gitRun(git, ['config', '--file', '.gitmodules', '--null', '--get-regexp', '^submodule\\..*\\.path$'], dir)
  if (declared.code !== 0) return []
  const urls = await gitRun(git, ['config', '--file', '.gitmodules', '--null', '--get-regexp', '^submodule\\..*\\.url$'], dir)
  const entries = (stdout: string) => stdout.split('\0').filter(Boolean).map((entry) => {
    const newline = entry.indexOf('\n')
    return newline < 0 ? null : { key: entry.slice(0, newline), value: entry.slice(newline + 1) }
  }).filter((entry): entry is { key: string; value: string } => entry !== null)
  const urlByName = new Map(entries(urls.code === 0 ? urls.stdout : '').map(({ key, value }) => [key.slice('submodule.'.length, -'.url'.length), value]))
  const staged = await gitRun(git, ['ls-files', '--stage', '-z'], dir)
  const gitlinks = new Map<string, string>()
  for (const line of staged.stdout.split('\0')) {
    const match = /^160000 ([0-9a-f]{40,64}) \d+\t(.+)$/.exec(line)
    if (match) gitlinks.set(match[2]!, match[1]!)
  }
  const submodules: RecordedSubmodule[] = []
  for (const { key, value } of entries(declared.stdout)) {
    const name = key.slice('submodule.'.length, -'.path'.length)
    const sha = gitlinks.get(value)
    if (sha) submodules.push({ name, path: value, sha, url: urlByName.get(name) ?? null })
  }
  return submodules
}

async function isGitDirectory(candidate: string): Promise<boolean> {
  try {
    await fs.promises.access(path.join(candidate, 'HEAD'))
    return (await fs.promises.stat(path.join(candidate, 'objects'))).isDirectory()
  } catch { return false }
}

/**
 * Populate the submodules of a run checkout, recursively. `git worktree add` leaves them
 * empty, so a repository whose code or tests import from a submodule failed at baseline.
 *
 * Each submodule is cloned from the person's own checkout first (`<common git dir>/modules/
 * <name>`, local objects, no network) and only falls back to its configured or declared URL
 * when that copy is missing or lacks the recorded commit. Activation and the URL are passed
 * as command-line configuration, so nothing is written to the repository's shared config;
 * the clones live in this worktree's private git dir and are removed with it. A submodule
 * already populated in this checkout is left exactly as it is (a resumed run may have moved
 * it), and `submodule.<name>.update=none` is honoured by Git. When a submodule can be
 * populated neither way, a SubmoduleUnavailableError names it, both sources and Git's reason.
 */
export async function initializeWorktreeSubmodules(git: GitRunner, repoDir: string, worktreePath: string): Promise<void> {
  const common = await gitRun(git, ['rev-parse', '--path-format=absolute', '--git-common-dir'], repoDir)
  const modules = common.code === 0 && common.stdout.trim() ? path.join(common.stdout.trim(), 'modules') : null
  await initializeSubmodulesIn(git, repoDir, worktreePath, modules, '')
}

async function initializeSubmodulesIn(git: GitRunner, repoDir: string, dir: string, localModules: string | null, prefix: string): Promise<void> {
  for (const submodule of await recordedSubmodules(git, dir)) {
    const display = prefix + submodule.path
    const checkout = path.join(dir, submodule.path)
    const populated = await fs.promises.access(path.join(checkout, '.git')).then(() => true, () => false)
    const local = localModules ? path.join(localModules, ...submodule.name.split('/')) : null
    const localUsable = local !== null && !/[=\n]/.test(submodule.name) && await isGitDirectory(local)
    if (!populated) {
      const update = (overrides: string[]) => gitRun(git, ['-c', `submodule.${submodule.name}.active=true`, ...overrides, 'submodule', 'update', '--quiet', '--', submodule.path], dir)
      let result: GitResult | null = null
      if (localUsable) {
        result = await update(['-c', 'protocol.file.allow=always', '-c', `submodule.${submodule.name}.url=${local}`])
        // Git would reuse the failed clone (its origin is the local copy) instead of
        // cloning from the real URL: drop it from this worktree's private git dir.
        if (result.code !== 0) {
          await fs.promises.rm(path.join(checkout, '.git'), { force: true, recursive: true }).catch(() => {})
          const clone = await gitRun(git, ['rev-parse', '--path-format=absolute', '--git-path', `modules/${submodule.name}`], dir)
          const target = clone.code === 0 ? clone.stdout.trim() : ''
          // Never the person's own module store (the local copy itself).
          const own = path.relative(localModules!, target)
          if (target && (own.startsWith('..') || path.isAbsolute(own))) await fs.promises.rm(target, { force: true, recursive: true }).catch(() => {})
        }
      }
      if (!result || result.code !== 0) {
        const remote = await update([])
        if (remote.code !== 0) {
          const reason = (remote.stderr.trim() || remote.stdout.trim() || `exit ${remote.code}`).split('\n').filter(Boolean).slice(-3).join(' ')
          const sources = [localUsable ? `the local copy ${local}` : null, submodule.url ? `its URL ${submodule.url}` : null].filter(Boolean).join(' or ') || 'any source'
          throw new SubmoduleUnavailableError(display, `submodule_unavailable: The run checkout needs submodule ${display} at ${submodule.sha.slice(0, 12)}, but it could not be populated from ${sources}: ${reason}. Run "git submodule update --init --recursive" in ${repoDir} (or restore access to the submodule's remote), then launch again.`)
        }
      }
    }
    const nested = localUsable ? path.join(local!, 'modules') : null
    if (await fs.promises.access(path.join(checkout, '.gitmodules')).then(() => true, () => false)) {
      await initializeSubmodulesIn(git, repoDir, checkout, nested, `${display}/`)
    }
  }
}

export interface CommitWorktreeResult {
  /** `git add` accepted the deliverable pathspecs. */
  staged: boolean
  /** `git commit` created a commit. False is valid when there was nothing new. */
  committed: boolean
  /** No deliverable tracked/untracked changes remain after the commit attempt. */
  clean: boolean
  /** Porcelain status lines for deliverable paths still dirty after commit. */
  dirty: string[]
  /** Human-readable git failure, including index audit/reset failures. */
  error?: string
  /** Links to a place outside the checkout (an agent's or the person's own tooling) that were left out of the commit; absent when none. */
  skippedLinks?: string[]
}

function gitFailure(result: GitResult, fallback: string): string {
  return result.stderr.trim() || result.stdout.trim() || fallback
}

function thrownGitFailure(err: unknown): GitResult {
  return {
    code: 1,
    stdout: '',
    stderr: err instanceof Error ? err.message : String(err),
  }
}

async function gitRun(git: GitRunner, args: string[], cwd: string): Promise<GitResult> {
  try {
    return await git.run(args, cwd)
  } catch (err) {
    return thrownGitFailure(err)
  }
}

function commitPathspecs(excludePaths: string[]): string[] {
  return [
    '--', '.',
    ...PR_NEVER_STAGE_PATHSPEC_ROOTS.map((p) => `:(exclude)${p}`),
    // Overlay names originate in the workspace filesystem. Treat them as
    // literal top-level paths so glob/pathspec metacharacters cannot broaden
    // the never-commit surface.
    ...excludePaths.map((p) => `:(top,exclude,literal)${p}`),
  ]
}

const INDEX_AUDIT_ARGS = [
  'diff', '--cached', '--name-only', '--no-renames', '-z',
  '--diff-filter=ACDMRTUXB', '--',
] as const

const PR_NEVER_STAGE_ROOTS = [...new Set(
  PR_NEVER_STAGE_PATHS.map((entry) => entry.endsWith('/**') ? entry.slice(0, -3) : entry),
)]

function normalizedGitPath(value: string): string {
  return path.sep === '\\' ? value.replaceAll('\\', '/') : value
}

function isPathAtOrBelow(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}/`)
}

/**
 * Collapse a path list to its minimal roots — drop any entry that is at or
 * below another. Overlay-owned entries like `.claude/agent-memory` are
 * SYMLINKS (the overlay links shared memory in). A git pathspec that descends
 * INTO a symlink — `:(exclude).claude/agent-memory/**` or the `/explanations`
 * subpaths — is rejected with `fatal: pathspec ... is beyond a symbolic link`,
 * which aborts the entire `git add`/`git status` and blocks PR delivery. The
 * symlink ROOT alone (`:(exclude).claude/agent-memory`) still excludes all of
 * its contents (dir-level pathspec semantics) without traversing the link, and
 * is equally correct for the copy-fallback case where it is a real directory.
 */
function minimalPathRoots(paths: readonly string[]): string[] {
  const norm = [...new Set(paths.map((p) => (p.endsWith('/**') ? p.slice(0, -3) : p)))]
  return norm.filter((p) => !norm.some((other) => other !== p && isPathAtOrBelow(p, other)))
}

/** Symlink-safe never-stage pathspec roots (see {@link minimalPathRoots}). */
export const PR_NEVER_STAGE_PATHSPEC_ROOTS = minimalPathRoots(PR_NEVER_STAGE_PATHS)

function forbiddenStagedPaths(staged: string[], excludePaths: string[]): string[] {
  const overlayRoots = excludePaths.map(normalizedGitPath).filter(Boolean)
  return staged.filter((candidate) => (
    PR_NEVER_STAGE_ROOTS.some((root) => isPathAtOrBelow(candidate, root))
    || overlayRoots.some((root) => isPathAtOrBelow(candidate, root))
  ))
}

function parseNulTerminatedPaths(result: GitResult, phase: string): { paths: string[]; error?: undefined } | { paths: []; error: string } {
  if (result.code !== 0) {
    return { paths: [], error: `${phase}: ${gitFailure(result, `git diff failed with exit ${result.code}`)}` }
  }
  if (result.stdout === '') return { paths: [] }
  if (!result.stdout.endsWith('\0')) {
    return { paths: [], error: `${phase}: git returned a malformed non-NUL-terminated path list` }
  }
  const paths = result.stdout.slice(0, -1).split('\0')
  if (paths.some((entry) => entry.length === 0)) {
    return { paths: [], error: `${phase}: git returned a malformed path list containing an empty entry` }
  }
  return { paths }
}

async function auditStagedPaths(
  git: GitRunner,
  worktreePath: string,
  excludePaths: string[],
  phase: string,
): Promise<{ forbidden: string[]; external: string[]; error?: undefined } | { forbidden: []; external: []; error: string }> {
  const result = await gitRun(git, [...INDEX_AUDIT_ARGS], worktreePath)
  const parsed = parseNulTerminatedPaths(result, phase)
  if (parsed.error) return { forbidden: [], external: [], error: parsed.error }
  let external: string[] = []
  try {
    const deliverable = parsed.paths.filter(candidate => !forbiddenStagedPaths([candidate], excludePaths).length)
    external = deliverable.filter(candidate => {
      const target = path.join(worktreePath, candidate)
      let stat: fs.Stats
      try { stat = fs.lstatSync(target) } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false // staged deletion
        throw err
      }
      if (!stat.isSymbolicLink()) return false
      const link = fs.readlinkSync(target)
      const relative = path.relative(worktreePath, link)
      return path.isAbsolute(link) && (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    })
  } catch (err) {
    return { forbidden: [], external: [], error: `Could not inspect staged symlinks: ${err instanceof Error ? err.message : String(err)}` }
  }
  // A link to an absolute place outside the checkout names this machine, never the repository: it is left
  // out of the commit like any other path the delivery does not own, and the caller says so.
  return { forbidden: [...forbiddenStagedPaths(parsed.paths, excludePaths), ...external], external }
}

/** Automated delivery must not publish an unfinished change introduced by this
 * checkout. Baseline active changes and archived changes remain legitimate. */
async function deliveryHygieneError(git: GitRunner, worktreePath: string, baseRef: string, allowedActiveChanges: readonly string[] = []): Promise<string | undefined> {
  // Agents may create their own commits before settlement. Index-only checks
  // cannot catch an overlay link already in HEAD, even when it is now excluded.
  const changed = parseNulTerminatedPaths(await gitRun(git, ['diff', '--name-only', '--no-renames', '-z', baseRef, 'HEAD', '--'], worktreePath), 'Committed delivery audit')
  if (changed.error) return changed.error
  if (changed.paths.length) {
    // Only the changed paths: listing the whole tree overflows the git output
    // buffer on large monorepos. Chunked to stay under argv limits.
    const treeEntries: string[] = []
    for (let start = 0; start < changed.paths.length; start += 500) {
      const chunk = changed.paths.slice(start, start + 500)
      const tree = parseNulTerminatedPaths(await gitRun(git, ['ls-tree', '-z', 'HEAD', '--', ...chunk], worktreePath), 'Committed symlink audit')
      if (tree.error) return tree.error
      treeEntries.push(...tree.paths)
    }
    const paths = new Set(changed.paths)
    for (const entry of treeEntries) {
      const tab = entry.indexOf('\t'), metadata = entry.slice(0, tab).split(' '), rel = entry.slice(tab + 1)
      if (metadata[0] !== '120000' || !paths.has(rel)) continue
      if (tab < 0 || metadata[1] !== 'blob' || !/^[a-f0-9]{40,64}$/i.test(metadata[2])) return 'Committed symlink audit returned malformed tree evidence'
      const blob = await gitRun(git, ['cat-file', 'blob', metadata[2]], worktreePath)
      if (blob.code !== 0) return `Could not inspect committed symlink ${JSON.stringify(rel)}`
      const relative = path.relative(worktreePath, blob.stdout)
      if (path.isAbsolute(blob.stdout) && (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))) {
        return `External absolute symlink already committed on the delivery branch: ${JSON.stringify(rel)}. Review and remove it before delivery; working files were preserved.`
      }
    }
  }
  const baseline = await gitRun(git, ['ls-tree', '-d', '--name-only', '-z', `${baseRef}:openspec/changes`], worktreePath)
  // A missing subtree is normal, but an invalid baseline is never a pass.
  if (baseline.code !== 0) {
    const exists = await gitRun(git, ['rev-parse', '--verify', `${baseRef}^{commit}`], worktreePath)
    if (exists.code !== 0) return `Could not inspect OpenSpec delivery baseline: ${gitFailure(exists, baseRef)}`
    const root = await gitRun(git, ['ls-tree', '-r', '--name-only', '-z', baseRef, '--', 'openspec/changes'], worktreePath)
    if (root.code !== 0 || root.stdout) return `Could not inspect OpenSpec delivery baseline: ${gitFailure(baseline, baseRef)}`
  }
  const parsed = baseline.code === 0 ? parseNulTerminatedPaths(baseline, 'OpenSpec baseline audit') : { paths: [] }
  if (parsed.error) return parsed.error
  // Baseline changes, plus the caller's own intended changes (exact names).
  const known = new Set([...parsed.paths, ...allowedActiveChanges.filter(name => name && name !== 'archive' && !/[\\/]/.test(name))])
  try {
    const directory = path.join(worktreePath, 'openspec', 'changes')
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(directory, { withFileTypes: true }) } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw err
    }
    const active = entries.filter(entry => entry.name !== 'archive' && (entry.isDirectory() || entry.isSymbolicLink()) && !known.has(entry.name)).map(entry => `openspec/changes/${entry.name}`)
    if (active.length) return `OpenSpec delivery blocked by new active changes: ${describeForbiddenPaths(active)}. Archive the intended change and review unrelated work before delivery; files were preserved.`
  } catch (err) {
    return `Could not inspect active OpenSpec changes: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Active (non-archived) OpenSpec change names at a commit-ish; empty when the ref has none or cannot be read. */
export async function activeOpenSpecChangesAt(git: GitRunner, cwd: string, ref: string): Promise<string[]> {
  const listed = await gitRun(git, ['ls-tree', '-d', '--name-only', '-z', `${ref}:openspec/changes`], cwd)
  if (listed.code !== 0) return []
  const parsed = parseNulTerminatedPaths(listed, 'OpenSpec change listing')
  return parsed.error ? [] : parsed.paths.filter(name => name !== 'archive' && !/[\\/]/.test(name))
}

function forbiddenResetPathspecs(excludePaths: string[]): string[] {
  return [
    '--',
    ...PR_NEVER_STAGE_ROOTS.map((entry) => `:(top,literal)${entry}`),
    ...excludePaths.map(normalizedGitPath).filter(Boolean).map((entry) => `:(top,literal)${entry}`),
  ]
}

function describeForbiddenPaths(paths: string[]): string {
  const shown = paths.slice(0, 5).map((entry) => JSON.stringify(entry)).join(', ')
  return paths.length > 5 ? `${shown}, and ${paths.length - 5} more` : shown
}

/**
 * Commit the worktree's current deliverable changes to its branch and verify
 * that no deliverable local modifications remain. Excluded overlay/private
 * agent paths may stay untracked in the worktree because they must never land on
 * the ticket branch or PR.
 */
export async function commitWorktreeAndVerify(
  git: GitRunner,
  worktreePath: string,
  message: string,
  excludePaths: string[] = [],
  baseRef?: string,
  /** `allowedActiveChanges`: new active OpenSpec change directories the caller
   * owns (e.g. an Intent session's own derived change); every other one still blocks. */
  options: { allowedActiveChanges?: readonly string[] } = {},
): Promise<CommitWorktreeResult> {
  if (baseRef) {
    const error = await deliveryHygieneError(git, worktreePath, baseRef, options.allowedActiveChanges)
    if (error) return { staged: false, committed: false, clean: false, dirty: [], error }
  }
  // A worktree made before a private path joined the list (an Intent open across an update) gets the current list now.
  await ensurePrNeverStageExcludes(git, worktreePath)
  // What this commit leaves out: the caller's paths, plus the outside links the index turns out to hold.
  let excluded = excludePaths
  let pathspecs = commitPathspecs(excluded)
  let skippedLinks: string[] = []
  // The add is deliberately PLAIN — no exclude pathspecs. `git add` exits 1
  // with "The following paths are ignored by one of your .gitignore files"
  // whenever ANY pathspec item (exclude items included) names a git-ignored
  // path, and our own info/exclude block (ensurePrNeverStageExcludes) plus repo
  // .gitignore entries (e.g. `.claude/settings.local.json`) make exactly the
  // excluded paths ignored. Ignored paths can never be staged without `-f`, so
  // the plain add is safe for them; non-ignored overlay files DO get staged
  // here and are unstaged by the audit → reset flow below before the commit,
  // whose `--only` pathspecs (which git commit accepts without the
  // ignored-path check) remain the authoritative exclusion.
  const add = await gitRun(git, ['add', '-A', '--', '.'], worktreePath)
  let indexSafe = false
  let indexError: string | undefined
  if (add.code === 0) {
    const initialAudit = await auditStagedPaths(
      git, worktreePath, excludePaths, 'git index audit failed before commit',
    )
    if (!initialAudit.error && initialAudit.external.length) {
      skippedLinks = initialAudit.external
      excluded = [...excludePaths, ...skippedLinks]
      pathspecs = commitPathspecs(excluded)
    }
    if (initialAudit.error) {
      indexError = initialAudit.error
    } else if (initialAudit.forbidden.length === 0) {
      indexSafe = true
    } else {
      // The plain add routinely stages non-ignored overlay files, and an
      // earlier process may have put private paths in the index. Reset only the
      // prohibited roots back to HEAD: working files remain intact for recovery.
      const reset = await gitRun(
        git,
        ['reset', '--quiet', ...forbiddenResetPathspecs(excluded)],
        worktreePath,
      )
      if (reset.code !== 0) {
        indexError = `git could not safely unstage forbidden paths: ${gitFailure(reset, `git reset failed with exit ${reset.code}`)}`
      } else {
        const finalAudit = await auditStagedPaths(
          git, worktreePath, excluded, 'git index re-audit failed after unstaging forbidden paths',
        )
        if (finalAudit.error) {
          indexError = finalAudit.error
        } else if (finalAudit.forbidden.length > 0) {
          indexError = `forbidden paths remain staged after safe unstage: ${describeForbiddenPaths(finalAudit.forbidden)}`
        } else {
          indexSafe = true
        }
      }
    }
  }
  // `--only` makes the allow/exclude pathspecs authoritative at commit time,
  // not merely at the earlier `git add`/audit. This closes the remaining race
  // where another process could stage a private path between audit and commit.
  // Automated delivery also bypasses repository hooks: a pre-commit hook runs
  // after our final audit and could otherwise stage an excluded secret into the
  // commit. User working files and the ordinary index remain preserved.
  // A prepared merge (a host-resolved base merge, pr-ci-loop) cannot be
  // committed partially: git refuses `--only` while MERGE_HEAD exists. The
  // index was just proven safe (forbidden roots reset), so the merge commit
  // takes the audited index as is.
  const mergeHeadPath = add.code === 0 && indexSafe ? await gitRun(git, ['rev-parse', '--git-path', 'MERGE_HEAD'], worktreePath) : null
  const merging = mergeHeadPath?.code === 0 && mergeHeadPath.stdout.trim() !== ''
    && fs.existsSync(path.resolve(worktreePath, mergeHeadPath.stdout.trim()))
  const commit = add.code === 0 && indexSafe
    ? await gitRun(git, merging ? ['commit', '--no-verify', '-m', message] : ['commit', '--no-verify', '--only', '-m', message, ...pathspecs], worktreePath)
    : { code: 1, stdout: '', stderr: 'skipped commit because the index was not proven safe' }
  const status = await gitRun(git, ['status', '--porcelain', '--untracked-files=all', ...pathspecs], worktreePath)
  const dirty = status.code === 0
    ? status.stdout.split('\n').map((line) => line.trimEnd()).filter(Boolean)
    : []
  const error = add.code !== 0
    ? gitFailure(add, `git add failed with exit ${add.code}`)
    : indexError
      ? indexError
      : status.code !== 0
        ? gitFailure(status, `git status failed with exit ${status.code}`)
        : commit.code !== 0 && dirty.length > 0
          ? gitFailure(commit, `git commit failed with exit ${commit.code}`)
          : undefined
  return {
    staged: add.code === 0,
    committed: commit.code === 0,
    clean: indexSafe && status.code === 0 && dirty.length === 0,
    dirty,
    ...(error ? { error } : {}),
    ...(skippedLinks.length ? { skippedLinks } : {}),
  }
}

/**
 * Commit the worktree's current changes to its branch so the work is durable in
 * git — it survives worktree removal, is mergeable by the merge-back, and lets a
 * re-launched rail resume it. Retained as a best-effort compatibility wrapper;
 * new delivery code should use `commitWorktreeAndVerify`.
 */
export async function commitWorktree(git: GitRunner, worktreePath: string, message: string, excludePaths: string[] = []): Promise<void> {
  await commitWorktreeAndVerify(git, worktreePath, message, excludePaths)
}

export interface RemoveWorktreeInput {
  repoDir: string
  worktreePath: string
  branch: string
  /** Also delete the branch (default true — set false to keep a needs-review branch). */
  deleteBranch?: boolean
  /** Automatic cleanup uses Git's non-force removal as a final TOCTOU guard:
   * if the checkout became dirty after verification, Git must refuse removal.
   * Explicit destructive cleanup retains the historical force default. */
  force?: boolean
}

/** Remove a worktree and optionally delete its branch. Explicit cleanup keeps
 * the historical force default; automatic cleanup opts out. Removal failures
 * throw so callers do not mark the ledger released while it is still mounted.
 * Branch deletion remains best-effort. */
export async function removeWorktree(git: GitRunner, input: RemoveWorktreeInput): Promise<void> {
  let removed = await git.run(
    ['worktree', 'remove', ...(input.force === false ? [] : ['--force']), input.worktreePath],
    input.repoDir,
  )
  if (removed.code !== 0 && input.force === false && /containing submodules/i.test(removed.stderr)) {
    // Git refuses any non-force removal of a checkout with populated submodules (run
    // checkouts populate them). Apply Git's own non-force guard — a porcelain status
    // that includes submodule content and commits — and only then force the unmount.
    const status = await gitRun(git, ['status', '--porcelain', '--ignore-submodules=none'], input.worktreePath)
    if (status.code !== 0) throw new Error(`git worktree remove failed for ${input.worktreePath}: ${gitFailure(status, `status exit ${status.code}`)}`)
    if (status.stdout.trim()) throw new Error(`git worktree remove failed for ${input.worktreePath}: it contains modified or untracked files, either delete them or use --force (${status.stdout.trim().split('\n').slice(0, 5).join('; ')})`)
    removed = await git.run(['worktree', 'remove', '--force', input.worktreePath], input.repoDir)
  }
  if (removed.code !== 0) {
    throw new Error(`git worktree remove failed for ${input.worktreePath}: ${gitFailure(removed, `exit ${removed.code}`)}`)
  }
  if (input.deleteBranch !== false) {
    await git.run(['branch', '-D', input.branch], input.repoDir)
  }
}

/** Every local branch name (`git for-each-ref refs/heads/`) — the collision
 *  input for conventional branch naming. A git failure returns an empty set
 *  (the caller then trusts the preferred names; worktree add still guards). */
export async function listLocalBranches(git: GitRunner, repoDir: string): Promise<Set<string>> {
  const res = await git.run(['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], repoDir)
  if (res.code !== 0) return new Set()
  return new Set(
    res.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  )
}

/** Parse `git worktree list --porcelain` into the worktree paths it reports
 *  (excluding the main working tree, which is `repoDir` itself). */
export async function listWorktrees(git: GitRunner, repoDir: string): Promise<string[]> {
  const res = await git.run(['worktree', 'list', '--porcelain'], repoDir)
  if (res.code !== 0) return []
  const paths: string[] = []
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      const p = line.slice('worktree '.length).trim()
      if (p && canonicalWorktreePath(p) !== canonicalWorktreePath(repoDir)) paths.push(p)
    }
  }
  return paths
}
