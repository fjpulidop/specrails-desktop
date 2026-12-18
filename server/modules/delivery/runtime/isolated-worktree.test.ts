import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { initDb } from '../../../db'
import { __resetFetchOriginCache } from '../../../integration-branch'
import type { ProjectContext } from '../../../project-registry'
import type { WorktreeHandle } from '../../../worktree-manager'
import {
  RepositoryHasNoCommitsError, isolatedWorktreesRoot, materializeIsolatedWorktree, prepareIsolatedWorktree,
  type IsolatedWorktreeIO, type OverlaySources,
} from './isolated-worktree'
import { ticketBranchName } from './pr-naming'

const SHA = 'a'.repeat(40)
const BASE_SHA = 'b'.repeat(40)
const overlaySources: OverlaySources = { sourceRoot: '/repo', providerDir: '.claude', instructionsFilename: 'CLAUDE.md' }

beforeEach(() => { __resetFetchOriginCache() })

function gitRecorder(answer?: (args: string[]) => { code: number; stdout: string; stderr: string } | undefined) {
  const calls: string[][] = []
  const run = vi.fn(async (args: string[]) => {
    calls.push(args)
    const custom = answer?.(args)
    if (custom) return custom
    if (args[0] === 'symbolic-ref') return { code: 0, stdout: 'refs/remotes/origin/main\n', stderr: '' }
    if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2]?.endsWith('^{commit}')) return { code: 0, stdout: `${BASE_SHA}\n`, stderr: '' }
    if (args[0] === 'rev-parse' && args.includes('--verify')) return { code: 0, stdout: `${SHA}\n`, stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  })
  return { git: { run }, calls }
}

function baseIo(handle: Partial<WorktreeHandle> = {}): Required<Pick<IsolatedWorktreeIO, 'create' | 'remove' | 'overlay' | 'linkNodeModules'>> & IsolatedWorktreeIO {
  return {
    create: vi.fn(async (_git, input) => ({
      branch: input.branch!, worktreePath: path.join(input.worktreesRoot, `ticket-${input.ticketId}`),
      worktreeCreated: true, branchCreated: true, ...handle,
    })),
    remove: vi.fn(async () => {}),
    overlay: vi.fn(() => ({ createdPaths: ['.claude'], warnings: [], cleanupEvidence: [{ path: '.claude' }] })) as never,
    linkNodeModules: vi.fn(() => ({ linked: ['node_modules'], authenticated: ['node_modules'], warnings: [], evidence: [{ path: 'node_modules' }] })) as never,
    snapshot: vi.fn(() => null) as never,
  }
}

describe('materializeIsolatedWorktree', () => {
  it('creates the worktree and returns overlay, warm-link and ownership evidence', async () => {
    const { git } = gitRecorder()
    const io = { ...baseIo(), git }
    const onDegraded = vi.fn()
    const result = await materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/run-1', slug: 'p', ticketId: 7, baseRef: 'origin/main',
      branch: 'feat/7-x', branchOwnership: 'created', fresh: true, overlay: overlaySources, onDegraded,
    }, io)
    expect(io.create).toHaveBeenCalledWith(git, expect.objectContaining({ baseRef: 'origin/main', branch: 'feat/7-x', fresh: true }))
    expect(io.linkNodeModules).toHaveBeenCalledWith('/repo', '/wt/run-1/ticket-7')
    expect(result).toMatchObject({
      worktreePath: '/wt/run-1/ticket-7', branch: 'feat/7-x', initialSha: SHA,
      overlayExcludes: ['.claude', 'node_modules'],
      overlayCleanupEvidence: [{ path: '.claude' }], warmLinkEvidence: [{ path: 'node_modules' }],
      branchOwnership: 'created', worktreeOwnership: 'created',
    })
    expect(onDegraded).not.toHaveBeenCalled()
  })

  it('degrades (never aborts) when the overlay or warm links fail', async () => {
    const { git } = gitRecorder()
    const io = {
      ...baseIo(), git,
      overlay: vi.fn(() => { throw new Error('overlay boom') }) as never,
      linkNodeModules: vi.fn(() => ({ linked: [], warnings: ['lockfile differs'], evidence: [] })) as never,
    }
    const onDegraded = vi.fn()
    const result = await materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 1, baseRef: 'main',
      branch: 'b', branchOwnership: 'created', overlay: overlaySources, onDegraded,
    }, io)
    expect(onDegraded).toHaveBeenNthCalledWith(1, ['overlay boom'])
    expect(onDegraded).toHaveBeenNthCalledWith(2, ['lockfile differs'])
    expect(result.overlayExcludes).toEqual([])
  })

  it('rolls back only created resources when verification fails', async () => {
    const { git } = gitRecorder()
    const io = { ...baseIo(), git }
    await expect(materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 2, baseRef: 'main',
      branch: 'b', branchOwnership: 'created', overlay: overlaySources, onDegraded: vi.fn(),
      verifyHead: async () => { throw new Error('head moved') },
    }, io)).rejects.toThrow('head moved')
    expect(io.remove).toHaveBeenCalledWith(git, { repoDir: '/repo', worktreePath: '/wt/r/ticket-2', branch: 'b', deleteBranch: true })
    expect(io.overlay).not.toHaveBeenCalled()

    const borrowed = { ...baseIo({ worktreeCreated: false, branchCreated: false }), git }
    await expect(materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 2, baseRef: 'main',
      branch: 'b', branchOwnership: 'borrowed-pr', pinBranchOwnership: true, overlay: overlaySources, onDegraded: vi.fn(),
      verifyHead: async () => { throw new Error('head moved') },
    }, borrowed)).rejects.toThrow('head moved')
    expect(borrowed.remove).not.toHaveBeenCalled()
  })

  it('populates submodules before proving HEAD and rolls back a checkout whose submodule is unavailable', async () => {
    const { git } = gitRecorder()
    const order: string[] = []
    const submodules = vi.fn(async () => { order.push('submodules') })
    const io = { ...baseIo(), git, submodules }
    await materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 4, baseRef: 'main',
      branch: 'b', branchOwnership: 'created', overlay: overlaySources, onDegraded: vi.fn(),
      verifyHead: async () => { order.push('head'); return SHA },
    }, io)
    expect(submodules).toHaveBeenCalledWith(git, '/repo', '/wt/r/ticket-4')
    expect(order).toEqual(['submodules', 'head'])

    const failing = { ...baseIo(), git, submodules: vi.fn(async () => { throw new Error('submodule_unavailable: libs/lib') }) }
    await expect(materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 5, baseRef: 'main',
      branch: 'b', branchOwnership: 'created', overlay: overlaySources, onDegraded: vi.fn(),
    }, failing)).rejects.toThrow('submodule_unavailable')
    expect(failing.remove).toHaveBeenCalledWith(git, { repoDir: '/repo', worktreePath: '/wt/r/ticket-5', branch: 'b', deleteBranch: true })
    expect(failing.overlay).not.toHaveBeenCalled()
  })

  it('downgrades branch ownership for reused branches unless pinned', async () => {
    const { git } = gitRecorder()
    const reused = await materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 3, baseRef: 'main',
      branch: 'b', branchOwnership: 'created', overlay: overlaySources, onDegraded: vi.fn(),
    }, { ...baseIo({ branchCreated: false }), git })
    expect(reused.branchOwnership).toBe('preexisting')
    const pinned = await materializeIsolatedWorktree({
      repoDir: '/repo', worktreesRoot: '/wt/r', slug: 'p', ticketId: 3, baseRef: 'main',
      branch: 'b', branchOwnership: 'borrowed-pr', pinBranchOwnership: true, overlay: overlaySources, onDegraded: vi.fn(),
    }, { ...baseIo({ branchCreated: false, worktreeCreated: false }), git })
    expect(pinned).toMatchObject({ branchOwnership: 'borrowed-pr', worktreeOwnership: 'preexisting' })
  })
})

describe('prepareIsolatedWorktree', () => {
  function ctx(): ProjectContext {
    return {
      project: { id: 'proj', slug: 'p', path: '/repo' },
      db: initDb(':memory:'),
      getTicketSpec: (id: number) => ({ title: `Add login ${id}`, labels: ['feature'] }),
    } as unknown as ProjectContext
  }

  it('fetches, resolves the integration base and plans a fresh conventional branch under a run-specific root', async () => {
    const { git, calls } = gitRecorder()
    const io = { ...baseIo(), git }
    const project = ctx()
    const result = await prepareIsolatedWorktree({ ctx: project, ticketId: 4, provider: 'claude', runId: 'run-4' }, io)
    const expectedBranch = ticketBranchName({ ticketId: 4, title: 'Add login 4', labels: ['feature'], jiraKey: null })
    expect(calls[0]).toEqual(['fetch', 'origin'])
    expect(io.create).toHaveBeenCalledWith(git, expect.objectContaining({
      repoDir: '/repo', worktreesRoot: path.join(isolatedWorktreesRoot('p'), 'run-4'), ticketId: 4,
      baseRef: 'origin/main', branch: expectedBranch, fresh: true,
    }))
    expect(result).toMatchObject({
      runId: 'run-4', baseRef: 'origin/main', baseSha: BASE_SHA, integrationBranch: 'main',
      branch: expectedBranch, initialSha: SHA, branchOwnership: 'created', worktreeOwnership: 'created',
      overlayExcludes: ['.claude', 'node_modules'],
    })
  })

  it('gives a checkout nothing of the framework when asked for no surface, and still keeps its record', async () => {
    const { git } = gitRecorder()
    const io = { ...baseIo(), git }
    await prepareIsolatedWorktree({ ctx: ctx(), ticketId: 4, provider: 'claude', runId: 'spec-4' }, io)
    const framework = (io.overlay as unknown as { mock: { calls: Array<[{ sourceRoot: string; fallbackSourceRoots?: string[] }]> } }).mock.calls[0]![0]
    expect(framework.sourceRoot).toBe('/repo')
    const bare = { ...baseIo(), git }
    const result = await prepareIsolatedWorktree({ ctx: ctx(), ticketId: 4, provider: 'claude', runId: 'spec-4', surface: 'none' }, bare)
    const none = (bare.overlay as unknown as { mock: { calls: Array<[{ sourceRoot: string; fallbackSourceRoots?: string[]; providerDir: string }]> } }).mock.calls[0]![0]
    // Read from a place that holds nothing: no commands, agents, skills, instruction file or configuration reach the checkout.
    expect(none.sourceRoot).toBe(path.join(isolatedWorktreesRoot('p'), '.no-surface'))
    expect(none.fallbackSourceRoots).toBeUndefined()
    expect(none.providerDir).toBe('.claude')
    // The overlay still runs: its record, its exclusions and the linked dependencies are kept.
    expect(result.overlayExcludes).toEqual(['.claude', 'node_modules'])
  })

  it('honours an explicit base ref and branch, and suffixes colliding conventional names', async () => {
    const { git } = gitRecorder()
    const io = { ...baseIo(), git }
    const explicit = await prepareIsolatedWorktree({ ctx: ctx(), ticketId: 5, provider: 'claude', baseRef: 'release/1', branch: 'flow/5-x' }, io)
    expect(io.create).toHaveBeenLastCalledWith(git, expect.objectContaining({ baseRef: 'release/1', branch: 'flow/5-x', fresh: true }))
    expect(explicit).toMatchObject({ baseRef: 'release/1', integrationBranch: 'release/1' })

    const taken = ticketBranchName({ ticketId: 6, title: 'Add login 6', labels: ['feature'], jiraKey: null })
    const colliding = gitRecorder((args) => args[0] === 'for-each-ref' ? { code: 0, stdout: `${taken}\n`, stderr: '' } : undefined)
    const suffixed = await prepareIsolatedWorktree({ ctx: ctx(), ticketId: 6, provider: 'claude' }, { ...baseIo(), git: colliding.git })
    expect(suffixed.branch).toBe(`${taken}-2`)
  })

  it('cuts the branch from an exact base commit without fetching (a delegated step)', async () => {
    // `rev-parse --verify --quiet <sha>^{commit}` answers the commit itself, as Git does.
    const { git, calls } = gitRecorder((args) => args[0] === 'rev-parse' && args[2] === '--quiet' && args[3]?.endsWith('^{commit}') ? { code: 0, stdout: `${args[3].slice(0, -9)}\n`, stderr: '' } : undefined)
    const io = { ...baseIo(), git }
    const result = await prepareIsolatedWorktree({ ctx: ctx(), ticketId: 7, provider: 'claude', runId: 'step-1', baseCommit: BASE_SHA, branch: 'sr/p/step-1' }, io)
    expect(calls.some((args) => args[0] === 'fetch')).toBe(false)
    expect(io.create).toHaveBeenCalledWith(git, expect.objectContaining({ baseRef: BASE_SHA, branch: 'sr/p/step-1', fresh: true, worktreesRoot: path.join(isolatedWorktreesRoot('p'), 'step-1') }))
    expect(io.create).toHaveBeenCalledWith(git, expect.not.objectContaining({ claimPrepared: expect.anything() }))
    expect(result).toMatchObject({ baseRef: BASE_SHA, baseSha: BASE_SHA, branch: 'sr/p/step-1', overlayExcludes: ['.claude', 'node_modules'] })

    const missing = gitRecorder((args) => args[0] === 'rev-parse' && args[3]?.endsWith('^{commit}') ? { code: 1, stdout: '', stderr: '' } : undefined)
    const missingIo = { ...baseIo(), git: missing.git }
    await expect(prepareIsolatedWorktree({ ctx: ctx(), ticketId: 7, provider: 'claude', baseCommit: 'c'.repeat(40), branch: 'sr/p/step-2' }, missingIo)).rejects.toThrow(/does not exist/)
    expect(missingIo.create).not.toHaveBeenCalled()
  })

  it('reports a degraded fetch and fails closed when the worktree cannot be created', async () => {
    const { git } = gitRecorder((args) => args[0] === 'fetch' ? { code: 1, stdout: '', stderr: 'offline' } : undefined)
    const onDegraded = vi.fn()
    const io = { ...baseIo(), git, create: vi.fn(async () => { throw new Error('Fresh launch cannot reuse existing branch b') }) }
    await expect(prepareIsolatedWorktree({ ctx: ctx(), ticketId: 8, provider: 'claude', branch: 'b', onDegraded }, io)).rejects.toThrow('cannot reuse existing branch')
    expect(onDegraded).toHaveBeenCalledWith(['git fetch origin failed; using local ref'])
    expect(io.remove).not.toHaveBeenCalled()
  })

  it('refuses a repository with no commits before creating any branch, worktree or overlay (real git)', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-unborn-'))
    try {
      execFileSync('git', ['init', '-q', '-b', 'main', repo])
      const slug = `unborn-${path.basename(repo)}`
      const project = { ...ctx(), project: { id: 'proj', slug, path: repo } } as unknown as ProjectContext
      const io = { overlay: vi.fn() as never, linkNodeModules: vi.fn() as never }
      const error = await prepareIsolatedWorktree({ ctx: project, ticketId: 6, provider: 'claude', runId: 'run-unborn', onDegraded: vi.fn() }, io)
        .catch((err: unknown) => err)
      expect(error).toBeInstanceOf(RepositoryHasNoCommitsError)
      expect(error).toMatchObject({ code: 'repository_has_no_commits', message: expect.stringContaining('no commits yet') })
      expect(execFileSync('git', ['for-each-ref', 'refs/heads'], { cwd: repo, encoding: 'utf8' })).toBe('')
      expect(execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: repo, encoding: 'utf8' }).match(/^worktree /gm)).toHaveLength(1)
      expect(fs.existsSync(isolatedWorktreesRoot(slug))).toBe(false)
      expect(io.overlay).not.toHaveBeenCalled()
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })

  it('does not misreport a repository whose base ref resolves', async () => {
    const { git } = gitRecorder((args) => args[0] === 'rev-parse' && args.includes('HEAD^{commit}') ? { code: 1, stdout: '', stderr: '' } : undefined)
    await expect(prepareIsolatedWorktree({ ctx: ctx(), ticketId: 9, provider: 'claude' }, { ...baseIo(), git })).resolves.toMatchObject({ baseSha: BASE_SHA })
  })
})
