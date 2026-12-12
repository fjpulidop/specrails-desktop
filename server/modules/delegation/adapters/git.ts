/**
 * Git for delegated steps: snapshots without touching HEAD or the index, the
 * step's result commit, and the three-way integration into the parent's
 * working tree.
 *
 * - Snapshot: a temporary `GIT_INDEX_FILE` (a copy of the worktree's index, or
 *   HEAD's tree), `add -A`, Specrails' overlay and private paths reset to HEAD,
 *   `write-tree`, `commit-tree -p HEAD`. The worktree's own index, HEAD and
 *   branch are never written.
 * - Integration: `git merge-tree --write-tree --merge-base=S P R` (Git ≥ 2.40)
 *   merges the step's result R into a fresh snapshot P of the parent; the
 *   difference P → merged tree is applied with `git apply` (working tree only).
 *   Older Git falls back to `git apply --check` of S → R. Conflicts apply
 *   nothing unless the strategy asks for the step's side (`theirs`) or for
 *   conflict markers (`markers`).
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PR_NEVER_STAGE_PATHSPEC_ROOTS } from '../../../worktree-manager'
import type { IntegrationStrategy, StepDiffstat, StepFileChange } from '../domain'
import type { StepGit } from '../ports'

export interface GitOutput { code: number; stdout: string; stderr: string }
export type GitExec = (args: string[], cwd: string, env?: Record<string, string>) => Promise<GitOutput>

const SHA = /^[0-9a-f]{40,64}$/
const IDENTITY = { GIT_AUTHOR_NAME: 'Specrails', GIT_AUTHOR_EMAIL: 'specrails@localhost', GIT_COMMITTER_NAME: 'Specrails', GIT_COMMITTER_EMAIL: 'specrails@localhost' }

/** `git` with an explicit environment (the shared runner takes none); inherited Git location variables are dropped. */
export const execGit: GitExec = (args, cwd, env = {}) => new Promise((resolve) => {
  const base: NodeJS.ProcessEnv = { ...process.env }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR']) delete base[key]
  execFile('git', args, { cwd, env: { ...base, ...env }, maxBuffer: 256 * 1024 * 1024, timeout: 300_000, windowsHide: true }, (error, stdout, stderr) => {
    const code = error && typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : error ? 1 : 0
    resolve({ code, stdout: stdout?.toString() ?? '', stderr: stderr?.toString() ?? '' })
  })
})

export interface StepGitDeps {
  exec?: GitExec
  /** Worktree-relative paths a snapshot leaves out (the overlay and warm links, as the hand-off freeze does). */
  excludes(input: { worktreePath: string; provider: string; repositoryId?: string | null }): string[] | Promise<string[]>
}

class StepGitError extends Error {
  constructor(what: string, output: GitOutput) {
    super(`${what}: ${(output.stderr || output.stdout).trim().split('\n').slice(0, 3).join(' ') || `exit ${output.code}`}`)
    this.name = 'StepGitError'
  }
}

function parseNumstat(text: string): { files: StepFileChange[]; diffstat: StepDiffstat } {
  const files: StepFileChange[] = []
  for (const line of text.split('\n')) {
    const [added, removed, ...rest] = line.split('\t')
    const file = rest.join('\t')
    if (!file) continue
    files.push({ path: file, additions: added === '-' ? null : Number(added), deletions: removed === '-' ? null : Number(removed) })
  }
  return {
    files,
    diffstat: { files: files.length, additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0), deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0) },
  }
}

/** Paths `git apply --check` names in its refusal (falls back to every path of the patch). */
function refusedPaths(stderr: string, fallback: string[]): string[] {
  const found = new Set<string>()
  for (const line of stderr.split('\n')) {
    const match = /^error: (?:patch failed: )?(.+?)(?::\d+)?: (?:patch does not apply|already exists in working directory|does not exist in index|No such file or directory|does not match index)$/.exec(line.trim())
      ?? /^error: patch failed: (.+):\d+$/.exec(line.trim())
    if (match?.[1]) found.add(match[1])
  }
  return found.size ? [...found] : fallback
}

export function createStepGit(deps: StepGitDeps): StepGit {
  const git = deps.exec ?? execGit

  async function must(what: string, args: string[], cwd: string, env?: Record<string, string>): Promise<string> {
    const output = await git(args, cwd, env)
    if (output.code !== 0) throw new StepGitError(what, output)
    return output.stdout.trim()
  }

  async function snapshot(input: { worktreePath: string; provider: string; repositoryId?: string | null }, message = 'Specrails: delegated step snapshot'): Promise<{ sha: string; head: string }> {
    const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], input.worktreePath)
    if (head.code !== 0 || !SHA.test(head.stdout.trim())) throw new Error('The working tree has no commit to snapshot from (make an initial commit first)')
    const headSha = head.stdout.trim()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-step-index-'))
    const index = path.join(dir, 'index')
    try {
      const real = await git(['rev-parse', '--git-path', 'index'], input.worktreePath)
      const realPath = real.code === 0 ? path.resolve(input.worktreePath, real.stdout.trim()) : ''
      const env = { GIT_INDEX_FILE: index }
      // A copy keeps the stat cache, so `add` hashes only what changed.
      if (realPath && fs.existsSync(realPath)) fs.copyFileSync(realPath, index)
      else await must('read-tree', ['read-tree', headSha], input.worktreePath, env)
      await must('Could not stage the snapshot', ['add', '-A', '--', '.'], input.worktreePath, env)
      const excluded = [...new Set([...(await deps.excludes(input)), ...PR_NEVER_STAGE_PATHSPEC_ROOTS])].filter(Boolean)
      for (let start = 0; start < excluded.length; start += 200) {
        const chunk = excluded.slice(start, start + 200).map((entry) => `:(top,literal)${entry.replace(/\\/g, '/')}`)
        await must('Could not leave Specrails\' own files out of the snapshot', ['reset', '-q', headSha, '--', ...chunk], input.worktreePath, env)
      }
      const tree = await must('write-tree', ['write-tree'], input.worktreePath, env)
      const sha = await must('commit-tree', ['commit-tree', tree, '-p', headSha, '-m', message], input.worktreePath, IDENTITY)
      if (!SHA.test(sha)) throw new Error('Git returned no snapshot commit')
      return { sha, head: headSha }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  async function numstat(cwd: string, from: string, to: string) {
    return parseNumstat(await must('diff', ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', from, to, '--'], cwd))
  }

  async function mergeTree(cwd: string, base: string, ours: string, theirs: string, strategy: IntegrationStrategy): Promise<{ tree: string; conflicts: string[] } | 'unsupported'> {
    const output = await git(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ...(strategy === 'theirs' ? ['-X', 'theirs'] : []), `--merge-base=${base}`, ours, theirs], cwd)
    if (output.code !== 0 && output.code !== 1) {
      if (/unknown option|unrecognized|usage: git merge-tree/i.test(output.stderr)) return 'unsupported'
      throw new StepGitError('merge-tree', output)
    }
    const [tree, ...rest] = output.stdout.split('\0')
    if (!SHA.test(tree ?? '')) {
      if (/usage: git merge-tree/i.test(output.stderr)) return 'unsupported'
      throw new StepGitError('merge-tree returned no tree', output)
    }
    return { tree: tree!, conflicts: output.code === 1 ? [...new Set(rest.filter(Boolean))] : [] }
  }

  async function applyPatch(cwd: string, patch: string): Promise<GitOutput | null> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-step-patch-'))
    const file = path.join(dir, 'step.patch')
    try {
      fs.writeFileSync(file, patch)
      const check = await git(['apply', '--check', '--binary', '--whitespace=nowarn', file], cwd)
      if (check.code !== 0) return check
      await must('git apply', ['apply', '--binary', '--whitespace=nowarn', file], cwd)
      return null
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  return {
    snapshot: (input) => snapshot(input),

    async commitResult(input) {
      const { sha } = await snapshot({ worktreePath: input.worktreePath, provider: input.provider, repositoryId: input.repositoryId }, input.message)
      await must('Could not move the step branch', ['update-ref', `refs/heads/${input.branch}`, sha], input.worktreePath)
      return { sha, ...(await numstat(input.worktreePath, input.baseSha, sha)) }
    },

    async integrate(input) {
      const cwd = input.parentWorktree
      const changed = await must('diff', ['diff', '--name-only', '--no-renames', input.baseSha, input.resultSha, '--'], cwd)
      if (!changed) return { outcome: 'no_changes', files: [] }
      for (let attempt = 1; attempt <= 2; attempt++) {
        const { sha: current } = await snapshot({ worktreePath: cwd, provider: input.provider, repositoryId: input.repositoryId })
        const merged = await mergeTree(cwd, input.baseSha, current, input.resultSha, input.strategy)
        if (merged === 'unsupported') return fallback(input)
        if (merged.conflicts.length && input.strategy !== 'markers') return { outcome: 'conflicts', files: merged.conflicts, conflicts: merged.conflicts, method: 'merge-tree' }
        const patch = (await git(['diff', '--binary', '--no-renames', '--full-index', current, merged.tree, '--'], cwd))
        if (patch.code !== 0) throw new StepGitError('diff', patch)
        if (!patch.stdout.trim()) return { outcome: 'already_merged', files: [], method: 'merge-tree' }
        const files = (await must('diff', ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', current, merged.tree, '--'], cwd)).split('\n').filter(Boolean)
        const refused = await applyPatch(cwd, patch.stdout)
        // The parent changed between the snapshot and the apply: measure again once, then report.
        if (refused) {
          if (attempt === 1) continue
          const conflicts = refusedPaths(refused.stderr, files)
          return { outcome: 'conflicts', files: conflicts, conflicts, method: 'merge-tree' }
        }
        const outcome = merged.conflicts.length ? 'markers' : input.strategy === 'theirs' ? 'theirs' : 'clean'
        return { outcome, files, ...(merged.conflicts.length ? { conflicts: merged.conflicts } : {}), method: 'merge-tree' }
      }
      throw new Error('unreachable')
    },
  }

  /** Git before 2.40: the step's own patch, checked against the working tree (no three-way merge). */
  async function fallback(input: { parentWorktree: string; baseSha: string; resultSha: string }): Promise<Awaited<ReturnType<StepGit['integrate']>>> {
    const cwd = input.parentWorktree
    const patch = await git(['diff', '--binary', '--no-renames', '--full-index', input.baseSha, input.resultSha, '--'], cwd)
    if (patch.code !== 0) throw new StepGitError('diff', patch)
    const files = (await must('diff', ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', input.baseSha, input.resultSha, '--'], cwd)).split('\n').filter(Boolean)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-step-patch-'))
    const file = path.join(dir, 'step.patch')
    try {
      fs.writeFileSync(file, patch.stdout)
      const reverse = await git(['apply', '--check', '--reverse', '--binary', '--whitespace=nowarn', file], cwd)
      if (reverse.code === 0) return { outcome: 'already_merged', files: [], method: 'apply' }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    const refused = await applyPatch(cwd, patch.stdout)
    if (refused) {
      const conflicts = refusedPaths(refused.stderr, files)
      return { outcome: 'conflicts', files: conflicts, conflicts, method: 'apply' }
    }
    return { outcome: 'clean', files, method: 'apply' }
  }
}
