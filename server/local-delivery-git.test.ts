import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { initDb, type DbInstance } from './db'
import { executePrDecision, type PrDecisionDeps } from './modules/delivery/runtime/rail-pr-decision'
import { createPrDelivery, getPrDelivery, transitionDecision } from './modules/delivery/runtime/rail-pr-store'
import { createRailWorktree, getRailWorktree } from './modules/delivery/runtime/rail-worktrees-store'
import { releaseRailWorktrees } from './modules/delivery/runtime/rail-worktree-release'
import { checkoutProjectReviewBranch } from './project-git'
import { createLoopRun, finishLoopRun, parseLoopRunEvidenceFlags } from './modules/loops/runtime/loop-runs-store'
import { emptyRunEvidence, readEvidenceStrength, recordRunEvidence } from './modules/loops/runtime/loop-run-evidence'
import { createJob } from './db'
import { composeReviewPacket } from './modules/delivery/runtime/review-packet'
import { readDeliveryBaseDrift } from './modules/delivery/runtime/delivery-base-drift'
import type { RunExecutionManifest } from './modules/delivery/runtime/multi-repo-execution-store'
import type { GitRunner } from './worktree-manager'
import { applyWorktreeOverlay } from './worktree-overlay'

let root: string
let repo: string
let db: DbInstance
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Specrails Test', GIT_AUTHOR_EMAIL: 'specrails@example.test',
  GIT_COMMITTER_NAME: 'Specrails Test', GIT_COMMITTER_EMAIL: 'specrails@example.test',
  GIT_CONFIG_NOSYSTEM: '1',
}
function git(args: string[], cwd = repo): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
}
const realGit: GitRunner = {
  async run(args, cwd) {
    try {
      return { code: 0, stdout: execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }), stderr: '' }
    } catch (err) {
      const failure = err as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer }
      return { code: failure.status ?? 1, stdout: failure.stdout?.toString() ?? '', stderr: failure.stderr?.toString() ?? '' }
    }
  },
}
function write(name: string, content: string, cwd = repo): void {
  fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true })
  fs.writeFileSync(path.join(cwd, name), content)
}
function read(name: string, cwd = repo): string { return fs.readFileSync(path.join(cwd, name), 'utf8') }
function feature(name = 'feat/delivery', file = 'implemented.txt', content = 'implemented\n'): string {
  git(['switch', '-c', name, 'main'])
  write(file, content)
  git(['add', '--force', '--', file])
  git(['commit', '-m', name])
  const sha = git(['rev-parse', 'HEAD'])
  git(['switch', 'main'])
  return sha
}
function delivery(branch: string, sha: string, worktreeIds: string[] = []) {
  const row = createPrDelivery(db, {
    railIndex: 0, railKey: '0-factory:implement', loopId: 'factory:implement',
    ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'agent-chat',
  })
  transitionDecision(db, row.id, 'building', 'on_review', {
    branch, deliverySha: sha, implementationOutcome: 'succeeded', deliveryOutcome: 'ready',
    branches: [{ ticketId: 1, branch, finalSha: sha, succeeded: true, branchOwnership: 'created' }],
    worktreeIds,
  })
  return row
}
function deps(gitRunner = realGit, extra: Partial<PrDecisionDeps> = {}): PrDecisionDeps {
  return {
    ...extra,
    db, project: { id: 'local-project', slug: 'local-project', path: repo }, git: gitRunner,
    exec: { run: vi.fn().mockRejectedValue(new Error('Local integration must never call GitHub')) },
    broadcast: vi.fn(), ticketFile: path.join(root, 'tickets.json'), assemblyRoot: path.join(root, 'assembly'),
  }
}
function integrate(id: string, gitRunner = realGit, extra: Partial<PrDecisionDeps> = {}) {
  return executePrDecision(deps(gitRunner, extra), { prDeliveryId: id, action: 'merge-local', expectedDecision: 'on_review' })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-local-delivery-'))
  repo = path.join(root, 'repo')
  fs.mkdirSync(repo)
  db = initDb(':memory:')
  git(['init', '-b', 'main'])
  git(['config', 'user.name', 'Specrails Test'])
  git(['config', 'user.email', 'specrails@example.test'])
  write('tracked.txt', 'base\n')
  write('.gitignore', 'cache/\n')
  git(['add', '.'])
  git(['commit', '-m', 'base'])
  write('tickets.json', JSON.stringify({ schema_version: '1.3', revision: 1, next_id: 1, tickets: {} }), root)
})
afterEach(() => {
  db.close()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('real Git local delivery acceptance', () => {
  it.each(['unstaged', 'staged'] as const)('integrates with %s unrelated edits, local app state and ignored data preserved', async (kind) => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    write('tracked.txt', 'precious edit\n')
    if (kind === 'staged') git(['add', 'tracked.txt'])
    write('.specrails/local-tickets.json', 'local app state\n')
    write('cache/private.txt', 'private ignored work\n')
    const index = git(['diff', '--cached', '--binary'])
    const unstaged = git(['diff', '--binary'])
    const result = await integrate(row.id)
    expect(result.status).toBe(200)
    expect(read('implemented.txt')).toBe('implemented\n')
    expect(read('tracked.txt')).toBe('precious edit\n')
    expect(read('.specrails/local-tickets.json')).toBe('local app state\n')
    expect(read('cache/private.txt')).toBe('private ignored work\n')
    expect(git(['diff', '--cached', '--binary'])).toBe(index)
    expect(git(['diff', '--binary'])).toBe(unstaged)
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
    expect(git(['worktree', 'list', '--porcelain']).split('worktree ').length - 1).toBe(1)
    expect(getPrDelivery(db, row.id)?.decision).toBe('merged')
  })

  it.each(['tracked', 'untracked'] as const)('saves a %s collision as a stash, integrates, and keeps the person\'s work in it', async (kind) => {
    const file = kind === 'tracked' ? 'tracked.txt' : 'collision.txt'
    const sha = feature('feat/delivery', file)
    const row = delivery('feat/delivery', sha)
    write(file, 'precious local work\n')
    const result = await integrate(row.id)
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', localChanges: { state: 'needs_attention' } } })
    expect(read(file)).toBe('implemented\n')
    const stash = git(['stash', 'list', '--format=%H'])
    const shown = git(['show', kind === 'tracked' ? `${stash}:${file}` : `${stash}^3:${file}`])
    expect(shown).toBe('precious local work')
    expect(getPrDelivery(db, row.id)?.status_code).toBe('local_changes_attention')
  })

  it('preserves an ignored collision (never stashed) and can retry after the conflicting work is saved', async () => {
    const file = 'cache/collision.txt'
    const sha = feature('feat/delivery', file)
    const row = delivery('feat/delivery', sha)
    write(file, 'precious local work\n')
    const before = git(['rev-parse', 'HEAD'])
    const result = await integrate(row.id)
    expect(result).toMatchObject({ status: 409, body: { error: 'merge_local_blocked', reason: 'dirty' } })
    expect(git(['rev-parse', 'HEAD'])).toBe(before)
    expect(read(file)).toBe('precious local work\n')
    expect(git(['stash', 'list'])).toBe('')
    expect(getPrDelivery(db, row.id)?.decision).toBe('on_review')
    // Simulate the user saving the conflicting file elsewhere before retry.
    fs.renameSync(path.join(repo, file), path.join(root, 'saved-work.txt'))
    expect((await integrate(row.id)).status).toBe(200)
    expect(read('saved-work.txt', root)).toBe('precious local work\n')
    expect(read(file)).toBe('implemented\n')
  })

  it('integrates into main while keeping the user on another dirty branch byte-for-byte', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    git(['switch', '-c', 'my-work'])
    write('tracked.txt', 'my staged work\n')
    git(['add', 'tracked.txt'])
    write('tracked.txt', 'my staged and unstaged work\n')
    const beforeHead = git(['rev-parse', 'HEAD'])
    const beforeIndex = git(['diff', '--cached', '--binary'])
    const beforeDiff = git(['diff', '--binary'])
    expect((await integrate(row.id)).status).toBe(200)
    expect(git(['branch', '--show-current'])).toBe('my-work')
    expect(git(['rev-parse', 'HEAD'])).toBe(beforeHead)
    expect(git(['diff', '--cached', '--binary'])).toBe(beforeIndex)
    expect(git(['diff', '--binary'])).toBe(beforeDiff)
    expect(git(['show', 'main:implemented.txt'])).toBe('implemented')
    expect(fs.existsSync(path.join(repo, 'implemented.txt'))).toBe(false)
    expect(git(['worktree', 'list', '--porcelain']).split('worktree ').length - 1).toBe(1)
  })

  it('does not mutate a base branch already checked out in an external worktree', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    git(['switch', '-c', 'my-work'])
    const other = path.join(root, 'external-main')
    git(['worktree', 'add', other, 'main'])
    write('tracked.txt', 'external work\n', other)
    const before = git(['rev-parse', 'main'])
    expect(await integrate(row.id)).toMatchObject({ status: 409, body: { reason: 'integration_branch_busy' } })
    expect(git(['rev-parse', 'main'])).toBe(before)
    expect(read('tracked.txt', other)).toBe('external work\n')
  })

  it('uses the recorded delivery object even after its branch advances', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    git(['switch', 'feat/delivery'])
    write('later.txt', 'later unrelated commit\n')
    git(['add', 'later.txt'])
    git(['commit', '-m', 'later'])
    const laterSha = git(['rev-parse', 'HEAD'])
    git(['switch', 'main'])
    expect((await integrate(row.id)).status).toBe(200)
    expect(git(['rev-parse', 'feat/delivery'])).toBe(laterSha)
    expect(fs.existsSync(path.join(repo, 'later.txt'))).toBe(false)
    expect(read('implemented.txt')).toBe('implemented\n')
  })

  it('uses durable unit evidence when an assembled branch name exists without a delivery SHA', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    transitionDecision(db, row.id, 'on_review', 'on_review', { deliverySha: null })
    git(['switch', 'feat/delivery'])
    write('later.txt', 'unapproved later commit\n')
    git(['add', 'later.txt'])
    git(['commit', '-m', 'later'])
    const laterSha = git(['rev-parse', 'HEAD'])
    git(['switch', 'main'])
    expect((await integrate(row.id)).status).toBe(200)
    expect(read('implemented.txt')).toBe('implemented\n')
    expect(fs.existsSync(path.join(repo, 'later.txt'))).toBe(false)
    expect(git(['rev-parse', 'feat/delivery'])).toBe(laterSha)
  })

  it('refuses units with no immutable final SHA even when the branch exists', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    transitionDecision(db, row.id, 'on_review', 'on_review', {
      deliverySha: null,
      branches: [{ ticketId: 1, branch: 'feat/delivery', succeeded: true, finalSha: null }],
    })
    const before = git(['rev-parse', 'HEAD'])
    expect(await integrate(row.id)).toMatchObject({ status: 502, body: { error: 'merge_failed' } })
    expect(git(['rev-parse', 'HEAD'])).toBe(before)
    expect(git(['rev-parse', 'feat/delivery'])).toBe(sha)
  })

  it('refuses a missing immutable delivery object instead of silently merging the current branch', async () => {
    feature()
    const row = delivery('feat/delivery', 'f'.repeat(40))
    const before = git(['rev-parse', 'HEAD'])
    expect(await integrate(row.id)).toMatchObject({ status: 502, body: { error: 'merge_failed' } })
    expect(git(['rev-parse', 'HEAD'])).toBe(before)
    expect(fs.existsSync(path.join(repo, 'implemented.txt'))).toBe(false)
  })

  it('resolves branch identity exactly even when a tag has the same name', async () => {
    const sha = feature()
    git(['tag', 'main'])
    git(['tag', 'feat/delivery'])
    const row = delivery('feat/delivery', sha)
    expect(await checkoutProjectReviewBranch(repo, 'feat/delivery', sha)).toEqual({ ok: true })
    git(['switch', 'main'])
    expect((await integrate(row.id)).status).toBe(200)
    expect(read('implemented.txt')).toBe('implemented\n')
  })

  it('preserves detached HEAD while integrating into a configured local branch', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    git(['switch', '--detach'])
    const beforeHead = git(['rev-parse', 'HEAD'])
    expect((await integrate(row.id)).status).toBe(200)
    expect(git(['branch', '--show-current'])).toBe('')
    expect(git(['rev-parse', 'HEAD'])).toBe(beforeHead)
    expect(git(['show', 'main:implemented.txt'])).toBe('implemented')
  })

  it.each(['HEAD', '--force', 'refs/heads/main'])('refuses integration into the ambiguous or invalid base %s', async (base) => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    db.prepare('UPDATE rail_pr_deliveries SET base_branch = ? WHERE id = ?').run(base, row.id)
    const beforeHead = git(['rev-parse', 'HEAD'])
    expect(await integrate(row.id)).toMatchObject({ status: 409, body: { reason: 'unresolved_head' } })
    expect(git(['rev-parse', 'HEAD'])).toBe(beforeHead)
  })

  it('refuses a base HEAD changed externally during assembly and preserves the external commit', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    let concurrentSha = ''
    const racingGit: GitRunner = {
      async run(args, cwd) {
        if (cwd.includes('local-merge-') && args.join(' ') === 'rev-parse --verify HEAD') {
          write('concurrent.txt', 'external commit\n')
          git(['add', 'concurrent.txt'])
          git(['commit', '-m', 'external commit'])
          concurrentSha = git(['rev-parse', 'HEAD'])
        }
        return realGit.run(args, cwd)
      },
    }
    expect(await integrate(row.id, racingGit)).toMatchObject({ status: 409, body: { reason: 'head_changed' } })
    expect(git(['rev-parse', 'HEAD'])).toBe(concurrentSha)
    expect(read('concurrent.txt')).toBe('external commit\n')
    expect(fs.existsSync(path.join(repo, 'implemented.txt'))).toBe(false)
    expect(git(['worktree', 'list', '--porcelain']).split('worktree ').length - 1).toBe(1)
  })

  it('releases both temporary worktrees after a Git runner exception during assembly', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    git(['switch', '-c', 'my-work'])
    const failingGit: GitRunner = {
      async run(args, cwd) {
        if (cwd.includes('local-merge-') && args[0] === 'merge') throw new Error('spawn timeout')
        return realGit.run(args, cwd)
      },
    }
    await expect(integrate(row.id, failingGit)).rejects.toThrow('spawn timeout')
    expect(git(['worktree', 'list', '--porcelain']).split('worktree ').length - 1).toBe(1)
    expect(git(['branch', '--show-current'])).toBe('my-work')
    expect(getPrDelivery(db, row.id)?.decision).toBe('on_review')
  })

  it('does not accept or clean sources when an external checkout races the final fast-forward', async () => {
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    git(['branch', 'external-branch'])
    const beforeBase = git(['rev-parse', 'refs/heads/main'])
    const racingGit: GitRunner = {
      async run(args, cwd) {
        if (cwd === repo && args[0] === 'merge' && args[1] === '--ff-only') git(['switch', 'external-branch'])
        return realGit.run(args, cwd)
      },
    }
    expect(await integrate(row.id, racingGit)).toMatchObject({ status: 409, body: { reason: 'head_changed' } })
    expect(git(['branch', '--show-current'])).toBe('external-branch')
    expect(git(['rev-parse', 'refs/heads/main'])).toBe(beforeBase)
    expect(git(['rev-parse', 'refs/heads/feat/delivery'])).toBe(sha)
    expect(getPrDelivery(db, row.id)?.decision).toBe('on_review')
    const current = getPrDelivery(db, row.id)!
    const archives = JSON.parse(current.safety_archives) as string[]
    expect(archives).toHaveLength(1)
    expect(read('implemented.txt', archives[0])).toBe('implemented\n')
    // A fresh attempt updates main without switching the external branch.
    expect((await integrate(row.id)).status).toBe(200)
    expect(git(['branch', '--show-current'])).toBe('external-branch')
    expect(git(['show', 'main:implemented.txt'])).toBe('implemented')
  })
})

describe('real Git local delivery push to origin', () => {
  function withOrigin(): string {
    const origin = path.join(root, 'origin.git')
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { env })
    git(['remote', 'add', 'origin', origin])
    git(['push', '-q', 'origin', 'main'])
    return origin
  }

  it('pushes the integration branch to origin when the repository asks for it', async () => {
    const origin = withOrigin()
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    const pushAfterLocalMerge = vi.fn(() => true)
    const result = await integrate(row.id, realGit, { pushAfterLocalMerge })
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', pushed: true } })
    expect(pushAfterLocalMerge).toHaveBeenCalledWith(null)
    expect(git(['rev-parse', 'main'], origin)).toBe(git(['rev-parse', 'main']))
    expect(git(['merge-base', '--is-ancestor', sha, 'main'], origin)).toBe('')
    expect(getPrDelivery(db, row.id)?.status_code).not.toBe('cleanup_incomplete')
  })

  it('leaves origin untouched when the repository does not ask for a push', async () => {
    const origin = withOrigin()
    const before = git(['rev-parse', 'main'], origin)
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    const result = await integrate(row.id, realGit, { pushAfterLocalMerge: () => false })
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged' } })
    expect((result.body as { pushed?: boolean }).pushed).toBeFalsy()
    expect(git(['rev-parse', 'main'], origin)).toBe(before)
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
  })

  it('keeps the local integration and warns with the command when the push is rejected', async () => {
    const origin = withOrigin()
    // Someone else pushed to origin/main: a fast-forward push is rejected, never forced.
    const other = path.join(root, 'other')
    execFileSync('git', ['clone', '-q', origin, other], { env })
    write('remote-only.txt', 'remote\n', other)
    git(['add', 'remote-only.txt'], other)
    git(['commit', '-q', '-m', 'remote work'], other)
    git(['push', '-q', 'origin', 'main'], other)
    const remoteHead = git(['rev-parse', 'main'], origin)
    // Local main has its own unpushed commit too: diverged, so it cannot catch up.
    write('local-only.txt', 'local\n')
    git(['add', 'local-only.txt'])
    git(['commit', '-q', '-m', 'local work'])
    const sha = feature()
    const row = delivery('feat/delivery', sha)
    const result = await integrate(row.id, realGit, { pushAfterLocalMerge: () => true })
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', pushed: false } })
    expect((result.body as { pushError?: string }).pushError).toMatch(/rejected|fetch first|non-fast-forward/)
    // The warning reaches the delivery card with the command that finishes the job.
    expect(getPrDelivery(db, row.id)?.cleanup_warnings).toContain('git push origin main')
    expect(git(['rev-parse', 'main'], origin)).toBe(remoteHead)
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
    expect(getPrDelivery(db, row.id)?.decision).toBe('merged')
  })
  function moveOrigin(origin: string, file = 'released.txt'): string {
    // A release brought main back into origin's integration branch.
    const other = path.join(root, `other-${file}`)
    execFileSync('git', ['clone', '-q', origin, other], { env })
    write(file, 'release\n', other)
    git(['add', file], other)
    git(['commit', '-q', '-m', 'chore: bring main back'], other)
    git(['push', '-q', 'origin', 'main'], other)
    return git(['rev-parse', 'main'], origin)
  }

  it('catches the checked-out integration branch up with origin first, so the push lands', async () => {
    const origin = withOrigin()
    const sha = feature()
    const remoteHead = moveOrigin(origin)
    write('tracked.txt', 'unrelated local edit\n')
    const row = delivery('feat/delivery', sha)
    const result = await integrate(row.id, realGit, { pushAfterLocalMerge: () => true })
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', pushed: true } })
    expect(git(['merge-base', '--is-ancestor', remoteHead, 'main'])).toBe('')
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
    expect(git(['rev-parse', 'main'], origin)).toBe(git(['rev-parse', 'main']))
    expect(read('released.txt')).toBe('release\n')
    expect(read('tracked.txt')).toBe('unrelated local edit\n')
  })

  it('catches up a branch that is not checked out, by reference only', async () => {
    const origin = withOrigin()
    const sha = feature()
    const remoteHead = moveOrigin(origin)
    git(['switch', '-q', '-c', 'elsewhere'])
    const row = delivery('feat/delivery', sha)
    const result = await integrate(row.id, realGit, { pushAfterLocalMerge: () => true })
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', pushed: true } })
    expect(git(['branch', '--show-current'])).toBe('elsewhere')
    expect(git(['merge-base', '--is-ancestor', remoteHead, 'main'])).toBe('')
    expect(git(['rev-parse', 'main'], origin)).toBe(git(['rev-parse', 'main']))
  })

  it('never moves the branch when push is off', async () => {
    const origin = withOrigin()
    const sha = feature()
    moveOrigin(origin)
    const result = await integrate(delivery('feat/delivery', sha).id, realGit, { pushAfterLocalMerge: () => false })
    expect(result.status).toBe(200)
    expect(git(['ls-tree', '--name-only', 'main'])).not.toContain('released.txt')
  })

  it('leaves the branch when catching up would overwrite uncommitted work, and reports the rejected push', async () => {
    const origin = withOrigin()
    const sha = feature()
    const remoteHead = moveOrigin(origin)
    write('released.txt', 'my untracked draft\n')
    const result = await integrate(delivery('feat/delivery', sha).id, realGit, { pushAfterLocalMerge: () => true })
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', pushed: false } })
    expect(read('released.txt')).toBe('my untracked draft\n')
    expect(git(['rev-parse', 'main'], origin)).toBe(remoteHead)
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
  })
})

describe('integrating on a base that moved since the verification', () => {
  function run(id: string, verified = true): void {
    createJob(db, { id, command: 'loop', owner: 'loop', started_at: 'now' })
    createLoopRun(db, { id, projectId: 'local-project', loopId: 'factory:implement', iterationLimit: 1, startedAt: 'now' })
    finishLoopRun(db, id, { outcome: 'success', finishedAt: 'later' })
    recordRunEvidence(db, id, { ...emptyRunEvidence(), success: true, verified })
  }
  const flags = (id: string) => parseLoopRunEvidenceFlags((db.prepare('SELECT evidence_flags FROM loop_runs WHERE id=?').get(id) as { evidence_flags: string }).evidence_flags)
  function verified(sha: string, runId = 'run', isVerified = true) {
    const row = delivery('feat/delivery', sha)
    run(runId, isVerified)
    transitionDecision(db, row.id, 'on_review', 'on_review', { runIds: [runId] })
    return row
  }
  function commitOnBase(file = 'other.txt', content = 'new work\n'): string {
    write(file, content)
    git(['add', file])
    git(['commit', '-qm', `base ${file}`])
    return git(['rev-parse', 'HEAD'])
  }
  const asIs = (id: string) => executePrDecision(deps(), { prDeliveryId: id, action: 'merge-local', expectedDecision: 'on_review', mergeUnverified: true })

  it('integrates a verified delivery as always when the base did not move', async () => {
    const row = verified(feature())
    const result = await integrate(row.id)
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged' } })
    expect(result.body).not.toHaveProperty('unverifiedMerge')
    expect(flags('run')).toEqual([])
  })

  it('merges as always onto a base that moved only in other files, keeping a note and a clean delivery', async () => {
    const sha = feature()
    const row = verified(sha)
    commitOnBase()
    const result = await integrate(row.id)
    expect(result).toMatchObject({ status: 200, body: { decision: 'merged', baseMovedMerge: true } })
    expect(result.body).not.toHaveProperty('unverifiedMerge')
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
    expect(flags('run')).toEqual([])
    expect(readEvidenceStrength(db, ['run'])).toMatchObject({ level: 'full', relaxations: [], baseMovedMerge: true, notes: [expect.stringContaining('only in files this change does not touch')] })
    expect(composeReviewPacket({ db, row: getPrDelivery(db, row.id)! }).watchOut.map((item) => item.code)).toContain('watch.baseMovedMerge')
  })

  /** Both sides change tracked.txt, far apart: a clean merge. */
  function overlapping() {
    write('tracked.txt', ['base', ...Array.from({ length: 20 }, (_, i) => `line ${i}`)].join('\n') + '\n')
    git(['commit', '-qam', 'longer file'])
    const lines = read('tracked.txt')
    const sha = feature('feat/delivery', 'tracked.txt', lines.replace('line 19', 'mine'))
    return { sha, move: () => commitOnBase('tracked.txt', lines.replace('base\n', 'theirs\n')) }
  }

  it('refuses a clean merge when both sides changed a file, leaving everything as it was', async () => {
    const { sha, move } = overlapping()
    const row = verified(sha), base = move()
    expect(await integrate(row.id)).toMatchObject({ status: 409, body: {
      error: 'merge_local_blocked', reason: 'base_moved', base: 'main', detail: expect.stringContaining("also changes 1 of this change's files"),
      drift: { baseCommit: base, deliveryCommit: sha, commits: 1, overlap: true, overlapCount: 1, overlappingFiles: ['tracked.txt'] },
      options: [{ action: 'refresh-on-base', recommended: true }, { action: 'merge-local', mergeUnverified: true }],
    } })
    expect(git(['rev-parse', 'main'])).toBe(base)
    expect(getPrDelivery(db, row.id)).toMatchObject({ decision: 'on_review', operation: null })
    expect(git(['worktree', 'list', '--porcelain']).split('worktree ').length - 1).toBe(1)
  })

  it('refuses too when the files of either side cannot be read', async () => {
    const row = verified(feature())
    commitOnBase()
    const blind: GitRunner = { run: (args, cwd) => args[0] === 'diff' && args.includes('--no-renames') ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal' }) : realGit.run(args, cwd) }
    expect(await integrate(row.id, blind)).toMatchObject({ status: 409, body: { reason: 'base_moved', drift: { overlap: true } } })
  })

  it('integrates it as it is when the person says so, and never counts it as a clean delivery', async () => {
    const { sha, move } = overlapping()
    const row = verified(sha)
    move()
    expect(await asIs(row.id)).toMatchObject({ status: 200, body: { decision: 'merged', unverifiedMerge: true } })
    expect(git(['merge-base', '--is-ancestor', sha, 'main'])).toBe('')
    expect(flags('run')).toEqual(['unverified_merge'])
    expect(readEvidenceStrength(db, ['run'])).toMatchObject({ level: 'qualified', relaxations: ['unverified_merge'] })
  })

  it('marks nothing when the person allowed it but the base had not moved', async () => {
    const row = verified(feature())
    expect((await asIs(row.id)).status).toBe(200)
    expect(flags('run')).toEqual([])
  })

  it('merges a delivery whose run verified nothing as before: there is no verification to lose', async () => {
    const row = verified(feature(), 'run', false)
    commitOnBase()
    expect((await integrate(row.id)).status).toBe(200)
    expect(flags('run')).toEqual([])
  })

  it('is not drift when the base only gained the delivery this one is stacked on', async () => {
    const first = feature('feat/first', 'first.txt')
    git(['switch', '-qc', 'feat/delivery', first])
    write('second.txt', 'second\n')
    git(['add', 'second.txt']); git(['commit', '-qm', 'second'])
    const sha = git(['rev-parse', 'HEAD'])
    git(['switch', '-q', 'main'])
    git(['merge', '-q', '--no-ff', '--no-edit', 'feat/first'])
    expect((await integrate(verified(sha).id)).status).toBe(200)
  })

  it('is not drift when the base gained the same content another way (a squash merge)', async () => {
    const first = feature('feat/first', 'first.txt')
    git(['switch', '-qc', 'feat/delivery', first])
    write('second.txt', 'second\n')
    git(['add', 'second.txt']); git(['commit', '-qm', 'second'])
    const sha = git(['rev-parse', 'HEAD'])
    git(['switch', '-q', 'main'])
    git(['merge', '-q', '--squash', 'feat/first']); git(['commit', '-qm', 'squashed'])
    expect((await integrate(verified(sha).id)).status).toBe(200)
  })

  it('still reports a conflict as a conflict', async () => {
    const row = verified(feature('feat/delivery', 'tracked.txt', 'mine\n'))
    commitOnBase('tracked.txt', 'theirs\n')
    expect(await integrate(row.id)).toMatchObject({ status: 502, body: { error: 'merge_failed', detail: expect.stringContaining('CONFLICT') } })
  })

  it.each([true, false])('checks every repository of a group before merging any of them (overlapping: %s)', async (overlap) => {
    const { sha, move } = overlapping()
    const parent = createPrDelivery(db, { railIndex: 0, railKey: 'g', loopId: 'factory:implement', ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'agent-chat' })
    run('run')
    // A second repository, whose base did not move.
    const still = path.join(root, 'still')
    execFileSync('git', ['clone', '-q', repo, still], { env })
    git(['switch', '-qc', 'feat/delivery', sha], still); git(['switch', '-q', 'main'], still)
    const moved = overlap ? move() : commitOnBase()
    const repositories = [{ id: 'still', path: still }, { id: 'moved', path: repo }]
    const manifest = { version: 1, groupId: parent.id, projectId: 'local-project', primaryRepositoryId: 'still', artifactRepositoryId: 'still', selectedRepositoryIds: ['still', 'moved'],
      repositories: repositories.map(({ id, path: sourcePath }) => ({ repositoryId: id, name: id, sourcePath, gitCommonDir: path.join(sourcePath, '.git'), baseBranch: 'main', integrationBranch: 'main', baseSha: sha, worktreePath: path.join(root, `wt-${id}`), branch: 'feat/delivery', worktreeId: `wt-${id}` })) } as RunExecutionManifest
    const children = repositories.map(({ id, path: repositoryPath }) => {
      const child = createPrDelivery(db, { parentDeliveryId: parent.id, repositoryId: id, repositoryPath, railIndex: 0, railKey: id, loopId: 'factory:implement', ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'agent-chat' })
      transitionDecision(db, child.id, 'building', 'on_review', { runIds: ['run'], branch: 'feat/delivery', deliverySha: sha, implementationOutcome: 'succeeded', deliveryOutcome: 'ready', branches: [{ ticketId: 1, branch: 'feat/delivery', finalSha: sha, succeeded: true, branchOwnership: 'created' }], executionManifest: manifest })
      return child
    })
    transitionDecision(db, parent.id, 'building', 'on_review', { runIds: ['run'], executionManifest: manifest })
    expect(await readDeliveryBaseDrift({ db, git: realGit, projectPath: repo, row: getPrDelivery(db, parent.id)! })).toMatchObject([{ repositoryId: 'moved', drift: { baseCommit: moved } }])
    if (!overlap) {
      expect(await integrate(parent.id)).toMatchObject({ status: 200, body: { ok: true, decision: 'merged', baseMovedMerge: true } })
      expect(flags('run')).toEqual([])
      return
    }
    expect(await integrate(parent.id)).toMatchObject({ status: 409, body: { error: 'merge_local_blocked', reason: 'base_moved', repositories: [{ repositoryId: 'moved', drift: { overlap: true } }] } })
    expect(children.map((child) => getPrDelivery(db, child.id)?.decision)).toEqual(['on_review', 'on_review'])
    expect(getPrDelivery(db, parent.id)).toMatchObject({ decision: 'on_review', operation: null })
    expect(await asIs(parent.id)).toMatchObject({ status: 200, body: { ok: true, decision: 'merged' } })
    expect(flags('run')).toEqual(['unverified_merge'])
  })
})

describe('real Git review worktree handoff', () => {
  it('archives ignored content changed under a settled directory before releasing the worktree', async () => {
    const sha = feature()
    const wt = path.join(root, 'delivery-worktree')
    git(['worktree', 'add', wt, 'feat/delivery'])
    createRailWorktree(db, { id: 'wt', railIndex: 0, ticketId: 1, branch: 'feat/delivery', worktreePath: wt, mergeState: 'built' })
    write('cache/run-output.txt', 'original run data\n', wt)
    const settlementIgnored = ['cache']
    write('cache/run-output.txt', 'later user changes\n', wt)
    write('cache/new-user-file.txt', 'new user data\n', wt)
    const archives: string[] = []
    expect(await releaseRailWorktrees({
      db, git: realGit, repoDir: repo, worktreeIds: ['wt'],
      expectedHeadByBranch: new Map([['feat/delivery', sha]]), overlayEvidenceByBranch: new Map(),
      settlementIgnoredByBranch: new Map([['feat/delivery', settlementIgnored]]),
      onSafetyArchive: (archive) => { archives.push(archive) },
    })).toEqual([])
    expect(fs.existsSync(wt)).toBe(false)
    expect(archives).toHaveLength(1)
    expect(read('cache/run-output.txt', archives[0])).toBe('later user changes\n')
    expect(read('cache/new-user-file.txt', archives[0])).toBe('new user data\n')
    expect(await checkoutProjectReviewBranch(repo, 'feat/delivery', sha)).toEqual({ ok: true })
  })

  it('releases the settled linked worktree and moves its branch into the project, preserving unrelated staged edits', async () => {
    const sha = feature()
    const wt = path.join(root, 'delivery-worktree')
    git(['worktree', 'add', wt, 'feat/delivery'])
    write('.claude/commands/specrails/implement.md', 'app framework\n')
    const overlay = applyWorktreeOverlay({ worktreePath: wt, sourceRoot: repo, providerDir: '.claude', instructionsFilename: 'CLAUDE.md' })
    createRailWorktree(db, { id: 'wt', railIndex: 0, ticketId: 1, branch: 'feat/delivery', worktreePath: wt, mergeState: 'built' })
    write('tracked.txt', 'local staged edit\n')
    git(['add', 'tracked.txt'])
    const release = () => releaseRailWorktrees({
      db, git: realGit, repoDir: repo, worktreeIds: ['wt'],
      expectedHeadByBranch: new Map([['feat/delivery', sha]]),
      overlayEvidenceByBranch: new Map([['feat/delivery', overlay.cleanupEvidence]]),
    })
    expect(await release()).toEqual([])
    expect(fs.existsSync(wt)).toBe(false)
    expect(getRailWorktree(db, 'wt')?.merge_state).toBe('released')
    expect(await checkoutProjectReviewBranch(repo, 'feat/delivery', sha)).toEqual({ ok: true })
    expect(git(['branch', '--show-current'])).toBe('feat/delivery')
    expect(read('tracked.txt')).toBe('local staged edit\n')
    expect(git(['diff', '--cached', '--name-only'])).toBe('tracked.txt')
    expect(await release()).toEqual([])
    expect(await checkoutProjectReviewBranch(repo, 'feat/delivery', sha)).toEqual({ ok: true })
  })

  it.each(['tracked', 'untracked', 'ignored'] as const)('checkout refuses a %s collision and preserves both branches', async (kind) => {
    const file = kind === 'tracked' ? 'tracked.txt' : kind === 'ignored' ? 'cache/collision.txt' : 'collision.txt'
    const sha = feature('feat/delivery', file)
    write(file, 'valuable local file\n')
    expect(await checkoutProjectReviewBranch(repo, 'feat/delivery', sha)).toMatchObject({ ok: false })
    expect(git(['branch', '--show-current'])).toBe('main')
    expect(git(['rev-parse', 'feat/delivery'])).toBe(sha)
    expect(read(file)).toBe('valuable local file\n')
  })
})
