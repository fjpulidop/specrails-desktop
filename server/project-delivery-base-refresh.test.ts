import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveIsolatedSettlementResult, saveIsolatedSettlementSnapshot } from './modules/delivery/runtime/isolated-settlement-store'
import type { AllocatedRun, SettledRun } from './modules/delivery/runtime/rail-isolated-launch'
import { getPrDelivery, transitionDecision } from './modules/delivery/runtime/rail-pr-store'
import type { RunExecutionManifest } from './modules/delivery/runtime/multi-repo-execution-store'
import { createLoopRun, finishLoopRun, linkDefinitionFork, saveDefinitionRun } from './modules/loops/runtime/loop-runs-store'
import type { DefinitionRunProbe } from './modules/loops/runtime/loop-definition-recovery'
import type { LoopRunRequest } from './modules/loops/runtime/loop-run-manager'
import { baseRefreshCount, refreshDeliveryOnBase, resolverRoute } from './project-delivery-base-refresh'
import { initDb, type DbInstance } from './db'
import { createPrDelivery } from './modules/delivery/runtime/rail-pr-store'
import type { ProjectContext } from './project-registry'
import { fingerprintOverlayCleanupPath } from './worktree-overlay'

describe('base refresh resolver route', () => {
  it('runs the conflict resolver on the delivery run\'s own provider and model', () => {
    expect(resolverRoute({ provider: 'claude', model: 'haiku' })).toEqual({ provider: 'claude', model: 'haiku' })
  })
  it('falls back to the provider default for an unknown model and to the machine default for an unknown provider', () => {
    expect(resolverRoute({ provider: 'claude', model: 'per-role' }).provider).toBe('claude')
    expect(resolverRoute({ provider: 'claude', model: 'per-role' }).model).not.toBe('per-role')
    expect(resolverRoute({ provider: 'agent-runtime', model: 'per-role' }).model).not.toBe('per-role')
  })
})

describe('base refresh progress', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => db.close())

  it('says it refused (with the reason) on the WS, so the chain and the delivery surfaces stop saying it is updating', async () => {
    const sent: unknown[] = []
    const ctx = { db, project: { id: 'p1', path: '/repo' }, broadcast: (msg: unknown) => sent.push(msg) } as unknown as ProjectContext
    const row = createPrDelivery(db, { railIndex: 0, railKey: '0-implement', loopId: 'factory:implement', loopName: 'Implement', ticketIds: [4], baseBranch: 'main', originSurface: 'dashboard' })
    const outcome = await refreshDeliveryOnBase(ctx, row.id)
    expect(outcome.status).toBe(409)
    expect(sent).toEqual([{ type: 'delivery.base_refresh', projectId: 'p1', deliveryId: row.id, phase: 'refused', reason: 'refresh_not_applicable' }])
  })

  it('stays silent for a delivery that does not exist', async () => {
    const sent: unknown[] = []
    const ctx = { db, project: { id: 'p1', path: '/repo' }, broadcast: (msg: unknown) => sent.push(msg) } as unknown as ProjectContext
    expect((await refreshDeliveryOnBase(ctx, 'nope')).status).toBe(404)
    expect(sent).toEqual([])
  })
})

describe('updating a delivery whose run carried its receipt across the archive', () => {
  const branch = 'feat/1-delivery'
  let directory: string
  let c: ProjectContext
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
  const commit = (cwd: string, file: string, content: string) => { writeFileSync(path.join(cwd, file), content); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', file); return git(cwd, 'rev-parse', 'HEAD') }
  const gitRunner = { run: async (args: string[], cwd: string) => { try { return { code: 0, stdout: git(cwd, ...args), stderr: '' } } catch (error) { const e = error as { status?: number; stdout?: string; stderr?: string }; return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' } } } }
  beforeEach(() => {
    directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'base-refresh-')))
    c = { db: initDb(':memory:'), project: { id: 'p1', slug: 'p1', path: path.join(directory, 'a') }, broadcast: () => {}, getTicketSpec: () => ({}) } as unknown as ProjectContext
  })
  afterEach(() => { c.db.close(); rmSync(directory, { recursive: true, force: true }) })

  function repository(id: string) {
    const source = path.join(directory, id), worktree = path.join(directory, `${id}-wt`)
    git(directory, 'init', '-qb', 'main', source)
    const base = commit(source, 'base.txt', 'base\n')
    git(source, 'worktree', 'add', '-qb', branch, worktree)
    return { id, source, worktree, base, delivered: commit(worktree, 'delivered.txt', 'delivered\n') }
  }
  type Repo = ReturnType<typeof repository>
  function settle(row: { id: string }, repo: Repo, runId = 'r1') {
    const run = { runId, ledgerId: `wt-${repo.id}`, handle: { branch, worktreePath: repo.worktree } } as AllocatedRun
    saveIsolatedSettlementSnapshot(c.db, { version: 1, projectId: 'p1', deliveryId: row.id, baseRepo: repo.source, overlaySourceRoot: '', overlayProviderDir: '', overlayInstructions: '', commitMessage: '', partialCommitMessage: '', run })
    saveIsolatedSettlementResult(c.db, row.id, { run } as SettledRun)
  }
  function loopRun(loopId: string, id = 'r1') {
    createLoopRun(c.db, { id, projectId: 'p1', loopId, iterationLimit: 5, startedAt: 'now' })
    saveDefinitionRun(c.db, id, { contextPath: '/fixture/desktop-context.json', request: { runId: id, projectId: 'p1', loopId } as LoopRunRequest })
    finishLoopRun(c.db, id, { outcome: 'success', finishedAt: 'later' })
  }
  const launch = (loopId: string) => ({ railIndex: 0, railKey: 'k', loopId, loopName: 'Loop', ticketIds: [1], baseBranch: 'main', originSurface: 'dashboard' as const })
  function single(loopId = 'factory:implement') {
    const repo = repository('a'), row = createPrDelivery(c.db, launch(loopId))
    transitionDecision(c.db, row.id, 'building', 'on_review', { runIds: ['r1'], branches: [{ ticketId: 1, branch, succeeded: true, finalSha: repo.delivered }], deliverySha: repo.delivered })
    settle(row, repo); loopRun(loopId)
    return { row, repo }
  }
  function group() {
    const parent = createPrDelivery(c.db, launch('factory:implement')), repos = [repository('a'), repository('b')]
    const manifest = { version: 1, groupId: parent.id, projectId: 'p1', primaryRepositoryId: 'a', artifactRepositoryId: 'a', selectedRepositoryIds: ['a', 'b'],
      repositories: repos.map((repo) => ({ repositoryId: repo.id, name: repo.id, sourcePath: repo.source, gitCommonDir: path.join(repo.source, '.git'), baseBranch: 'main', integrationBranch: 'main', baseSha: repo.base, worktreePath: repo.worktree, branch, worktreeId: `wt-${repo.id}` })) } as RunExecutionManifest
    const children = repos.map((repo) => {
      const child = createPrDelivery(c.db, { ...launch('factory:implement'), parentDeliveryId: parent.id, repositoryId: repo.id, repositoryPath: repo.source })
      transitionDecision(c.db, child.id, 'building', 'on_review', { runIds: ['r1'], branches: [{ ticketId: 1, branch, succeeded: true, finalSha: repo.delivered }], deliverySha: repo.delivered })
      settle(child, repo)
      return child
    })
    transitionDecision(c.db, parent.id, 'building', 'on_review', { runIds: ['r1'], executionManifest: manifest })
    loopRun('factory:implement')
    return { parent, repos, children }
  }
  const at = (nodePath: string, output?: unknown) => ({ nodePath, scopeId: 'root', kind: 'x', status: 'succeeded', attemptId: 'a', visits: 1, output })
  const CARRIED = [at('check'), at('archive', { change: 'c', archived: true, carried: true }), at('archive-carried')]
  function io(scopes: unknown[] = CARRIED) {
    const fork = vi.fn(async (_c: unknown, _run: string, request: { requestId: string }) => ({ loopRunId: 'fork-1', forkOf: 'r1', fromNodePath: 'x', scopeId: 'root', visit: 1, request }))
    return { git: gitRunner, fork: fork as never, forked: fork, resume: async () => ({ ok: true as const }), resolve: async () => {}, probe: (async () => ({ status: 'succeeded', scopes })) as unknown as (...args: unknown[]) => Promise<DefinitionRunProbe> as never }
  }

  it.each(['factory:implement', 'factory:flow-spec'])('forks a %s run where the suite really runs: the carry is withdrawn', async (loopId) => {
    const { row, repo } = single(loopId)
    const base = commit(repo.source, 'other.txt', 'other\n')
    const seams = io(loopId === 'factory:implement' ? [at('verify'), ...CARRIED] : CARRIED)
    const outcome = await refreshDeliveryOnBase(c, row.id, seams)
    expect(outcome).toMatchObject({ status: 202, body: { ok: true, loopRunId: 'fork-1' } })
    expect(seams.forked).toHaveBeenCalledWith(c, 'r1', expect.objectContaining({ fromNodePath: 'archive-carried', visit: 1, state: { $outputs: { archive: { change: 'c', archived: true, carried: false } } } }))
    // The candidate holds the base, and the delivery is free again for the fork to take.
    expect(git(repo.worktree, 'merge-base', '--is-ancestor', base, 'HEAD')).toBe('')
    expect(getPrDelivery(c.db, row.id)?.operation).toBeNull()
  })

  it('updates a delivery whose worktree holds only what the app placed there, and still refuses real uncommitted work', async () => {
    const repo = repository('a'), row = createPrDelivery(c.db, launch('factory:flow-spec'))
    // The person's skills, a helper agent and the Intent hand-off note: untracked in the worktree by design.
    mkdirSync(path.join(repo.worktree, '.claude/agents'), { recursive: true })
    mkdirSync(path.join(repo.worktree, '.specrails'), { recursive: true })
    writeFileSync(path.join(repo.worktree, '.claude/agents/custom-helper.md'), 'helper\n')
    writeFileSync(path.join(repo.worktree, '.specrails/intent-handoff.md'), 'plan\n')
    symlinkSync(path.join(directory, 'skills'), path.join(repo.worktree, '.claude/skills'))
    const placed = ['.claude/agents/custom-helper.md', '.specrails/intent-handoff.md', '.claude/skills']
    const overlayCleanupEvidence = placed.map((file) => ({ path: file, ...fingerprintOverlayCleanupPath(path.join(repo.worktree, file))! }))
    transitionDecision(c.db, row.id, 'building', 'on_review', { runIds: ['r1'], branches: [{ ticketId: 1, branch, succeeded: true, finalSha: repo.delivered, overlayCleanupEvidence }], deliverySha: repo.delivered })
    settle(row, repo); loopRun('factory:flow-spec')
    const base = commit(repo.source, 'other.txt', 'other\n')

    // A placed file the session changed afterwards is not the recorded overlay any more: it counts.
    writeFileSync(path.join(repo.worktree, '.specrails/intent-handoff.md'), 'plan, edited\n')
    expect(await refreshDeliveryOnBase(c, row.id, io())).toMatchObject({ status: 409, body: { error: 'refresh_worktree_changed', detail: expect.stringContaining('uncommitted changes') } })
    writeFileSync(path.join(repo.worktree, '.specrails/intent-handoff.md'), 'plan\n')
    // So does any file the app did not place.
    writeFileSync(path.join(repo.worktree, 'notes.txt'), 'mine\n')
    expect(await refreshDeliveryOnBase(c, row.id, io())).toMatchObject({ status: 409, body: { error: 'refresh_worktree_changed' } })
    rmSync(path.join(repo.worktree, 'notes.txt'))

    expect(await refreshDeliveryOnBase(c, row.id, io())).toMatchObject({ status: 202, body: { ok: true } })
    expect(git(repo.worktree, 'merge-base', '--is-ancestor', base, 'HEAD')).toBe('')
    // Nothing the app placed was removed or committed by the merge.
    for (const file of placed) expect(existsSync(path.join(repo.worktree, file)) || lstatSync(path.join(repo.worktree, file)).isSymbolicLink(), file).toBe(true)
    expect(git(repo.worktree, 'ls-files', '.claude', '.specrails')).toBe('')
  })

  it('refuses, touching nothing, a run whose verification was never reached', async () => {
    const { row, repo } = single()
    commit(repo.source, 'other.txt', 'other\n')
    expect(await refreshDeliveryOnBase(c, row.id, io([at('verify')]))).toMatchObject({ status: 409, body: { error: 'refresh_not_applicable' } })
    expect(git(repo.worktree, 'rev-parse', 'HEAD')).toBe(repo.delivered)
  })

  it('updates the repositories of a group whose base moved and verifies them in one run', async () => {
    const { parent, repos, children } = group()
    const base = commit(repos[1].source, 'other.txt', 'other\n')
    const seams = io([at('verify-archive')])
    expect(await refreshDeliveryOnBase(c, parent.id, seams)).toMatchObject({ status: 202, body: { ok: true } })
    expect(seams.forked).toHaveBeenCalledOnce()
    expect(git(repos[0].worktree, 'rev-parse', 'HEAD')).toBe(repos[0].delivered)
    expect(git(repos[1].worktree, 'merge-base', '--is-ancestor', base, 'HEAD')).toBe('')
    for (const { id } of [parent, ...children]) expect(getPrDelivery(c.db, id)?.operation).toBeNull()
  })

  it('puts every repository back when one of them cannot be updated', async () => {
    const { parent, repos, children } = group()
    commit(repos[0].source, 'other.txt', 'other\n')
    commit(repos[1].source, 'delivered.txt', 'conflicting\n')
    const seams = io([at('verify-archive')])
    expect(await refreshDeliveryOnBase(c, parent.id, seams)).toMatchObject({ status: 409, body: { error: 'refresh_conflict_unresolved', conflicts: ['delivered.txt'] } })
    expect(seams.forked).not.toHaveBeenCalled()
    for (const repo of repos) expect([git(repo.worktree, 'rev-parse', 'HEAD'), git(repo.worktree, 'symbolic-ref', '--short', 'HEAD'), git(repo.worktree, 'status', '--porcelain')]).toEqual([repo.delivered, branch, ''])
    for (const { id } of [parent, ...children]) expect(getPrDelivery(c.db, id)?.operation).toBeNull()
  })

  it('refuses a group with a repository already integrated', async () => {
    const { parent, children } = group()
    c.db.prepare("UPDATE rail_pr_deliveries SET decision='merged' WHERE id=?").run(children[0].id)
    expect(await refreshDeliveryOnBase(c, parent.id, io())).toMatchObject({ status: 409, body: { error: 'refresh_not_applicable' } })
  })

  it('counts the refreshes of the whole lineage, though each one replaces the run of the delivery', () => {
    loopRun('factory:implement'); loopRun('factory:implement', 'f1'); loopRun('factory:implement', 'f2')
    for (const [child, source] of [['f1', 'r1'], ['f2', 'f1']]) {
      linkDefinitionFork(c.db, child, { forkOf: source, forkCut: { fromNodePath: 'verify-archive', scopeId: 'root', visit: 1, revision: 1 } })
      c.db.prepare('INSERT INTO definition_fork_operations(project_id,source_run_id,request_id,child_run_id,request_json) VALUES (?,?,?,?,?)').run('p1', source, `base-refresh-${child}`, child, '{}')
    }
    expect([['r1'], ['f1'], ['f2'], []].map((ids) => baseRefreshCount(c, ids))).toEqual([1, 2, 2, 0])
  })
})
