import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getJob, initDb } from './db'
import type { ProjectContext } from './project-registry'
import type { ProjectRepository } from './project-repositories'
import { readDeliveryRecovery, startDeliveryRecovery } from './project-delivery-recovery'
import { saveIsolatedSettlementResult, saveIsolatedSettlementSnapshot } from './modules/delivery/runtime/isolated-settlement-store'
import type { AllocatedRun, SettledRun } from './modules/delivery/runtime/rail-isolated-launch'
import { createPrDelivery, getPrDelivery, toPrDeliverySnapshot, transitionDecision } from './modules/delivery/runtime/rail-pr-store'
import { createRailWorktree } from './modules/delivery/runtime/rail-worktrees-store'
import { refreshRepositoryDeliveryGroup } from './modules/delivery/runtime/multi-repo-execution'
import type { RunExecutionManifest } from './modules/delivery/runtime/multi-repo-execution-store'
import { createLoopRun, finishLoopRun, saveDefinitionRun } from './modules/loops/runtime/loop-runs-store'
import type { LoopRunRequest } from './modules/loops/runtime/loop-run-manager'

const branch = 'feat/1-delivery'
const runId = 'original-run'
const loopId = 'factory:flow-spec'
const allow = () => {}

let directory: string
let c: ProjectContext
let repository: string
let worktree: string
let original: string
let base: string

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function commit(cwd: string, content: string, subject: string) {
  writeFileSync(path.join(cwd, 'cart.js'), content)
  git(cwd, 'add', 'cart.js')
  git(cwd, 'commit', '-qm', subject)
  return git(cwd, 'rev-parse', 'HEAD')
}

beforeEach(() => {
  directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'delivery-recovery-')))
  repository = path.join(directory, 'repo')
  worktree = path.join(directory, 'worktree')
  git(directory, 'init', '-qb', 'main', repository)
  git(repository, 'config', 'user.name', 'Fixture')
  git(repository, 'config', 'user.email', 'fixture@example.invalid')
  commit(repository, 'const total = 0\n', 'initial')
  git(repository, 'worktree', 'add', '-qb', branch, worktree)
  original = commit(worktree, 'const total = 10\n', 'delivery')
  base = commit(repository, 'const total = 20\n', 'base change')
  c = { db: initDb(':memory:'), project: { id: 'project', slug: 'fixture', path: repository }, broadcast: vi.fn() } as unknown as ProjectContext
})

afterEach(() => {
  c.db.close()
  rmSync(directory, { recursive: true, force: true })
})

function delivery(grouped = false) {
  const repositoryId = grouped ? 'secondary' : 'primary-project'
  const launch = { railIndex: 0, railKey: '0-flow', loopId, loopName: 'Intent → Spec', ticketIds: [1], baseBranch: 'main', originSurface: 'dashboard' as const }
  const parent = grouped ? createPrDelivery(c.db, launch) : null
  let manifest: RunExecutionManifest | undefined
  if (parent) {
    const projectPath = path.join(directory, 'project')
    mkdirSync(projectPath)
    c.project.path = projectPath
    const membership = { projectId: c.project.id, kind: 'git', available: true } as ProjectRepository
    c.project.repositories = [
      { ...membership, id: 'primary-project', name: 'Project', path: projectPath, isPrimary: true },
      { ...membership, id: repositoryId, name: 'App', path: repository, isPrimary: false },
    ]
    manifest = { version: 1, groupId: parent.id, projectId: c.project.id, primaryRepositoryId: 'primary-project',
      artifactRepositoryId: repositoryId, selectedRepositoryIds: [repositoryId],
      repositories: [{ repositoryId, name: 'App', sourcePath: repository, baseBranch: 'main', integrationBranch: 'main',
        baseSha: base, worktreePath: worktree, branch, gitCommonDir: path.join(repository, '.git'), worktreeId: 'wt' }] }
    transitionDecision(c.db, parent.id, 'building', 'building', { executionManifest: manifest })
  }
  const row = createPrDelivery(c.db, { ...launch, ...(parent ? { parentDeliveryId: parent.id, repositoryId, repositoryPath: repository } : {}) })
  transitionDecision(c.db, row.id, 'building', 'on_review', {
    runIds: [runId], branches: [{ ticketId: 1, branch, succeeded: true, finalSha: original }],
    deliverySha: original, deliveryOutcome: 'ready', implementationOutcome: 'succeeded', executionManifest: manifest,
  })
  if (parent) refreshRepositoryDeliveryGroup(c.db, parent.id)
  createRailWorktree(c.db, { id: 'wt', railIndex: 0, ticketId: 1, runId, branch, worktreePath: worktree, mergeState: 'built' })
  const run = { runId, ledgerId: 'wt', handle: { branch, worktreePath: worktree } } as AllocatedRun
  saveIsolatedSettlementSnapshot(c.db, { version: 1, projectId: c.project.id, deliveryId: row.id,
    baseRepo: repository, overlaySourceRoot: '', overlayProviderDir: '', overlayInstructions: '',
    commitMessage: '', partialCommitMessage: '', run })
  saveIsolatedSettlementResult(c.db, row.id, { run } as SettledRun)
  createLoopRun(c.db, { id: runId, projectId: c.project.id, loopId, loopName: 'Intent → Spec', iterationLimit: 5, startedAt: new Date().toISOString() })
  saveDefinitionRun(c.db, runId, { contextPath: '/fixture/desktop-context.json',
    request: { runId, projectId: c.project.id, loopId } as LoopRunRequest })
  finishLoopRun(c.db, runId, { outcome: 'success', finishedAt: new Date().toISOString() })
  return { id: parent?.id ?? row.id, row, expected: { repositoryId, expectedDeliveryCommit: original, expectedBaseCommit: base } }
}

const resolve = async () => { writeFileSync(path.join(worktree, 'cart.js'), 'const total = 30\n') }

async function waitForPhase(id: string, phase: string) {
  return expect.poll(async () => (await readDeliveryRecovery(c, id)).attempt?.phase, { timeout: 8000 }).toBe(phase)
}

describe('reviewing a local conflict', () => {
  it.each([false, true])('[spec:local-delivery-conflict-recovery/recovery-is-limited-to-eligible-local-deliveries] [spec:local-delivery-conflict-recovery/review-reads-a-confirmed-conflict-as-a-recovery-target] [spec:local-delivery-conflict-recovery/an-admitted-recovery-claims-the-delivery-and-runs-in-the-background] [spec:local-delivery-conflict-recovery/recovery-verifies-a-resolved-candidate] [spec:local-delivery-conflict-recovery/only-a-verified-candidate-replaces-the-delivery-commit] [spec:local-delivery-conflict-recovery/recovery-attempts-persist-per-project] makes the verified candidate reviewable in the same delivery (grouped: %s)', async (grouped) => {
    const { id, row, expected } = delivery(grouped)
    expect(await readDeliveryRecovery(c, id)).toMatchObject({ target: expected, conflictFiles: ['cart.js'] })

    const verification = Promise.withResolvers<void>()
    let candidate = ''
    const verify = vi.fn(async () => {
      candidate = git(worktree, 'rev-parse', 'HEAD')
      expect(candidate).not.toBe(original)
      expect(git(repository, 'rev-parse', branch)).toBe(original)
      expect(getPrDelivery(c.db, row.id)?.delivery_sha).toBe(original)
      await verification.promise
    })
    await startDeliveryRecovery(c, id, expected, allow, { resolve, verify })
    try {
      await waitForPhase(id, 'verifying')
      expect(await readDeliveryRecovery(c, id)).toMatchObject({ target: null, attempt: { verificationRunId: expect.any(String) } })
      await expect(startDeliveryRecovery(c, id, expected, allow, { resolve, verify })).rejects.toThrow('in progress')
    } finally { verification.resolve() }
    await waitForPhase(id, 'verified')
    expect(verify).toHaveBeenCalledOnce()
    const result = await readDeliveryRecovery(c, id)
    expect(result).toMatchObject({ target: null, attempt: { candidateCommit: candidate, originalCommit: original, baseCommit: base } })
    expect(getJob(c.db, result.attempt!.verificationRunId!)?.status).toBe('completed')
    expect(getPrDelivery(c.db, row.id)).toMatchObject({ decision: 'on_review', delivery_sha: candidate, operation: null })
    if (grouped) {
      expect(toPrDeliverySnapshot(getPrDelivery(c.db, id)!).repositoryDeliveries?.[0]?.deliverySha).toBe(candidate)
    }
    expect(git(repository, 'rev-parse', 'HEAD')).toBe(base)
    expect(git(repository, 'status', '--porcelain')).toBe('')
  })

  it('[spec:local-delivery-conflict-recovery/failed-recovery-preserves-the-original-delivery] reports unresolved paths and leaves the original delivery reviewable', async () => {
    const { id, row, expected } = delivery()
    const verify = vi.fn(async () => {})
    await startDeliveryRecovery(c, id, expected, allow, { resolve: async () => {}, verify })
    await waitForPhase(id, 'manual_intervention_required')
    expect(await readDeliveryRecovery(c, id)).toMatchObject({ attempt: { unresolvedPaths: ['cart.js'] } })
    expect(verify).not.toHaveBeenCalled()
    expect(getPrDelivery(c.db, row.id)?.delivery_sha).toBe(original)
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(original)
    expect(git(worktree, 'status', '--porcelain')).toBe('')
  })

  it.each(['failed verification', 'base moved during verification'])('[spec:local-delivery-conflict-recovery/failed-recovery-preserves-the-original-delivery] preserves the original after %s', async (failure) => {
    const { id, row, expected } = delivery()
    const newBase = failure === 'base moved during verification'
    await startDeliveryRecovery(c, id, expected, allow, { resolve, verify: async () => {
      if (newBase) commit(repository, 'const total = 25\n', 'base moved')
      else throw new Error('Tests failed')
    } })
    await waitForPhase(id, 'failed')
    expect(await readDeliveryRecovery(c, id)).toMatchObject({ attempt: {
      candidateCommit: expect.any(String), failureReason: expect.stringMatching(newBase ? /changed/ : /Tests failed/),
    } })
    expect(getPrDelivery(c.db, row.id)).toMatchObject({ decision: 'on_review', delivery_sha: original })
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(original)
    expect(git(worktree, 'status', '--porcelain')).toBe('')
  })

  it('[spec:local-delivery-conflict-recovery/recovery-attempts-persist-per-project] reads an active attempt left without its claim as interrupted', () => {
    const { id, expected } = delivery()
    c.db.prepare(`INSERT INTO delivery_conflict_recoveries
      (attempt_id, delivery_id, repository_id, original_commit, base_commit, phase, candidate_commit, verification_run_id, unresolved_paths)
      VALUES ('orphan', ?, ?, ?, ?, 'verifying', ?, 'verification-job', '[]')`)
      .run(id, expected.repositoryId, original, base, base)
    return readDeliveryRecovery(c, id).then((status) => expect(status.attempt).toMatchObject({
      attemptId: 'orphan', deliveryId: id, repositoryId: expected.repositoryId, originalCommit: original, baseCommit: base,
      candidateCommit: base, verificationRunId: 'verification-job', unresolvedPaths: [], phase: 'failed',
      failureReason: 'Recovery was interrupted. The original delivery is still available.',
    }))
  })

  it('[spec:local-delivery-conflict-recovery/recovery-is-limited-to-eligible-local-deliveries] [spec:local-delivery-conflict-recovery/starting-a-recovery-requires-exact-commits] refuses stale commits and a dirty worktree before recording or running an attempt', async () => {
    const { id, expected } = delivery()
    const resolver = vi.fn(resolve)
    await expect(startDeliveryRecovery(c, id, { ...expected, expectedBaseCommit: original }, allow, { resolve: resolver })).rejects.toThrow('integration branch changed')
    await expect(startDeliveryRecovery(c, id, { ...expected, expectedDeliveryCommit: base }, allow, { resolve: resolver })).rejects.toThrow('delivery changed')
    writeFileSync(path.join(worktree, 'notes.txt'), 'local work')
    expect(await readDeliveryRecovery(c, id)).toMatchObject({ target: null, attempt: null })
    await expect(startDeliveryRecovery(c, id, expected, allow, { resolve: resolver })).rejects.toThrow('uncommitted changes')
    expect(resolver).not.toHaveBeenCalled()
    expect(await readDeliveryRecovery(c, id)).toMatchObject({ attempt: null })
  })
})
