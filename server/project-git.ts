import { execFile } from 'child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gitExecEnv } from './modules/code/runtime/file-provenance'
import { gitInvocationEnv, gitSubcommand } from './util/git-invocation'
import { describeIndexLockFailure, inspectIndexLock, waitForIndexLockRelease } from './util/git-index-lock'

// ─── Project git info + branch switch (Agent-Mode git bar) ────────────────────
//
// Read the repo's current branch / last commit / local branches, and check out
// another LOCAL branch on user request. Always spawns the `git` CLI with the
// hardened env from file-provenance (hostile-repo config stripped, prompts
// disabled) and argv arrays (no shell). The checkout target is validated
// against `git branch` output, so no user string can smuggle flags or refs.

const GIT_TIMEOUT_MS = 10_000
const GIT_MAX_BUFFER = 4 * 1024 * 1024

async function git(repoDir: string, args: string[]): Promise<string> {
  // A status read waits (bounded) for a live index.lock so the git bar and the
  // checkout preflight see the settled index (util/git-index-lock.ts).
  if (gitSubcommand(args)?.name === 'status') await waitForIndexLockRelease(repoDir)
  try {
    return await spawnGit(repoDir, args)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const note = describeIndexLockFailure(message, await inspectIndexLock(repoDir))
    throw note ? new Error(`${message}\n${note}`) : err
  }
}

function spawnGit(repoDir: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd: repoDir, env: gitInvocationEnv(gitExecEnv(), args), timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || err.message).trim()
          reject(new Error(detail))
          return
        }
        resolve(String(stdout).trim())
      },
    )
  })
}

interface ProjectWorktree {
  path: string
  /** Branch checked out there; null when detached. */
  branch: string | null
  head: string
  /** True for the repo's main working tree (the project path itself). */
  isMain: boolean
}

interface ProjectGitInfo {
  /** False when the project path is not inside a git work tree. */
  git: boolean
  /** Current branch name; null while detached or on an unborn/empty repo state. */
  branch: string | null
  detached: boolean
  /** Uncommitted changes present (staged or not). */
  dirty: boolean
  /** Local branch names. */
  branches: string[]
  lastCommit: { hash: string; subject: string; at: string } | null
  /** All working trees (main first) — rails create linked worktrees for
   *  parallel implementation, surfaced by the Mission Control git bar. */
  worktrees: ProjectWorktree[]
}

const NOT_A_REPO: ProjectGitInfo = { git: false, branch: null, detached: false, dirty: false, branches: [], lastCommit: null, worktrees: [] }

/** Parse `git worktree list --porcelain` blocks (blank-line separated). */
export function parseWorktreePorcelain(out: string): ProjectWorktree[] {
  const worktrees: ProjectWorktree[] = []
  for (const block of out.split(/\n\n+/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length === 0) continue
    let wtPath: string | null = null
    let head = ''
    let branch: string | null = null
    for (const line of lines) {
      if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length)
      else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length)
      else if (line.startsWith('branch refs/heads/')) branch = line.slice('branch refs/heads/'.length)
    }
    if (wtPath) worktrees.push({ path: wtPath, branch, head, isMain: worktrees.length === 0 })
  }
  return worktrees
}

async function listLocalBranches(repoDir: string): Promise<string[]> {
  const out = await git(repoDir, ['branch', '--format=%(refname:lstrip=2)'])
  return out.split('\n').map((b) => b.trim()).filter(Boolean)
}

export async function getProjectGitInfo(repoDir: string): Promise<ProjectGitInfo> {
  try {
    await git(repoDir, ['rev-parse', '--is-inside-work-tree'])
  } catch {
    return NOT_A_REPO
  }
  // symbolic-ref works on an unborn branch too (fresh `git init`); it fails
  // when HEAD is detached.
  let branch: string | null = null
  let detached = false
  try {
    branch = (await git(repoDir, ['symbolic-ref', 'HEAD'])).replace(/^refs\/heads\//, '')
  } catch {
    detached = true
  }
  let lastCommit: ProjectGitInfo['lastCommit'] = null
  try {
    const raw = await git(repoDir, ['log', '-1', '--format=%h%s%cI'])
    const [hash, subject, at] = raw.split('')
    if (hash) lastCommit = { hash, subject: subject ?? '', at: at ?? '' }
  } catch {
    /* empty repo — no commits yet */
  }
  let branches: string[] = []
  try {
    branches = await listLocalBranches(repoDir)
  } catch {
    /* keep [] */
  }
  let dirty = false
  try {
    dirty = (await git(repoDir, ['status', '--porcelain'])) !== ''
  } catch {
    /* keep false */
  }
  let worktrees: ProjectWorktree[] = []
  try {
    worktrees = parseWorktreePorcelain(await git(repoDir, ['worktree', 'list', '--porcelain']))
  } catch {
    /* keep [] */
  }
  return { git: true, branch, detached, dirty, branches, lastCommit, worktrees }
}

type CheckoutResult = { ok: true } | { ok: false; error: string }

/** Compact git's overwrite refusal: the raw message lists EVERY dirty file
 *  (dozens on a busy tree) — unreadable in a toast. Keep the count + a taste. */
export function compactCheckoutError(msg: string): string {
  const lines = msg.split('\n').map((l) => l.trim()).filter(Boolean)
  const idx = lines.findIndex((l) => l.includes('Your local changes to the following files would be overwritten'))
  if (idx === -1) return msg.slice(0, 400)
  const files = lines
    .slice(idx + 1)
    .filter((l) => !l.startsWith('Please ') && !l.startsWith('Aborting') && !l.startsWith('error:') && !l.startsWith('hint:'))
  if (files.length === 0) return msg.slice(0, 400)
  const shown = files.slice(0, 3).join(', ')
  const more = files.length - Math.min(files.length, 3)
  return (
    `Your local changes to ${files.length} file${files.length === 1 ? '' : 's'} would be overwritten by checkout` +
    ` (${shown}${more > 0 ? ` … +${more} more` : ''}). Commit or stash them first.`
  )
}

/** Check out an existing LOCAL branch. The name must match one reported by
 *  `git branch`, so arbitrary flags/refs can never reach the argv. */
export async function checkoutProjectBranch(repoDir: string, branch: string): Promise<CheckoutResult> {
  let branches: string[]
  try {
    branches = await listLocalBranches(repoDir)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'git failed' }
  }
  if (!branches.includes(branch)) {
    return { ok: false, error: `Unknown local branch: ${branch}` }
  }
  try {
    await git(repoDir, ['checkout', '--no-overwrite-ignore', branch])
    return { ok: true }
  } catch (err) {
    // Typical: uncommitted changes that would be overwritten — surface git's own
    // reason (compacted: the raw refusal lists every dirty file).
    return { ok: false, error: compactCheckoutError(err instanceof Error ? err.message : 'git checkout failed') }
  }
}

// ─── Initial commit for an unborn repository ─────────────────────────────────
//
// Backs "Create initial commit" next to `repository_has_no_commits`. Runs only
// `git commit --allow-empty -m "Initial commit"`, against a throwaway empty
// index, so the commit has zero files and nothing the user staged (or left in
// the working tree) is added or touched. Refuses a repository that already has
// commits and never invents an author identity.

type InitialCommitResult =
  | { ok: true; sha: string }
  | { ok: false; code: 'not_a_git_repository' | 'repository_has_commits' | 'git_identity_missing' | 'initial_commit_failed'; detail: string }

const IDENTITY_MISSING_RE = /author identity unknown|committer identity unknown|unable to auto-detect email|empty ident name|please tell me who you are/i

/** HEAD names a commit, as far as its files say without asking Git: a commit itself, or a branch with a ref of its own. */
function hasCommitOnDisk(repoDir: string): boolean {
  try {
    const head = fs.readFileSync(path.join(repoDir, '.git', 'HEAD'), 'utf8').trim(), [, ref] = /^ref: (refs\/[^\s]+)$/.exec(head) ?? []
    return ref ? !ref.includes('..') && fs.statSync(path.join(repoDir, '.git', ref)).isFile() : /^[0-9a-f]{40,64}$/i.test(head)
  } catch { return false }
}
/**
 * A repository nobody has committed to yet, so that no build can branch from it; null when somebody has, or when Git
 * cannot tell. `hasFiles`: there is something in its folder, that a first commit without files leaves out.
 */
export async function readWithoutCommits(repoDir: string): Promise<{ hasFiles: boolean } | null> {
  if (hasCommitOnDisk(repoDir)) return null
  if (await git(repoDir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).then(() => true, () => false)) return null
  try {
    // An unborn HEAD is still a symbolic ref; a folder that is no repository has none.
    await git(repoDir, ['symbolic-ref', '-q', 'HEAD'])
    if (await git(repoDir, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/heads'])) return null
    return { hasFiles: (await git(repoDir, ['status', '--porcelain'])) !== '' }
  } catch { return null }
}

async function gitConfigValue(repoDir: string, key: string): Promise<string> {
  try { return await git(repoDir, ['config', '--get', key]) } catch { return '' }
}

async function hasGitIdentity(repoDir: string): Promise<boolean> {
  const env = process.env
  const name = (env.GIT_AUTHOR_NAME && env.GIT_COMMITTER_NAME) || await gitConfigValue(repoDir, 'user.name')
  const email = (env.GIT_AUTHOR_EMAIL && env.GIT_COMMITTER_EMAIL) || env.EMAIL || await gitConfigValue(repoDir, 'user.email')
  return !!name.trim() && !!email.trim()
}

export async function createInitialCommit(repoDir: string): Promise<InitialCommitResult> {
  try {
    await git(repoDir, ['rev-parse', '--is-inside-work-tree'])
  } catch {
    return { ok: false, code: 'not_a_git_repository', detail: 'The project folder is not a Git repository.' }
  }
  let unborn = false
  try {
    await git(repoDir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  } catch {
    try { await git(repoDir, ['symbolic-ref', '-q', 'HEAD']); unborn = true } catch { /* detached or unreadable */ }
  }
  if (!unborn) return { ok: false, code: 'repository_has_commits', detail: 'This repository already has commits.' }
  if (!(await hasGitIdentity(repoDir))) {
    return { ok: false, code: 'git_identity_missing', detail: 'Git has no author identity. Set user.name and user.email first.' }
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-initial-commit-'))
  try {
    // A missing index file is an empty index: the commit tree is empty.
    const env = { ...gitExecEnv(), GIT_INDEX_FILE: path.join(scratch, 'index') }
    const result = await new Promise<{ code: number; stderr: string }>((resolve) => {
      execFile('git', ['commit', '--allow-empty', '-m', 'Initial commit'], { cwd: repoDir, env, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, windowsHide: true },
        (err, _stdout, stderr) => resolve({ code: err ? 1 : 0, stderr: String(stderr || (err ? err.message : '')).trim() }))
    })
    if (result.code !== 0) {
      if (IDENTITY_MISSING_RE.test(result.stderr)) {
        return { ok: false, code: 'git_identity_missing', detail: 'Git has no author identity. Set user.name and user.email first.' }
      }
      return { ok: false, code: 'initial_commit_failed', detail: result.stderr.slice(0, 400) || 'git commit failed' }
    }
    const sha = await git(repoDir, ['rev-parse', '--verify', 'HEAD^{commit}'])
    return { ok: true, sha }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}
