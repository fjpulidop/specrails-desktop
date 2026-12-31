/**
 * Isolated worktree preparation — the single machinery that turns a ticket into
 * a dedicated, run-ready checkout. Shared by the isolated rail launch (which
 * owns batching, PR continuation, delivery rows and the rail ledger) and any
 * other consumer that needs "one fresh worktree for this ticket" (Intent).
 *
 * `materializeIsolatedWorktree` is the lock-free core: create/reuse the mount,
 * verify its HEAD, apply the per-run framework overlay, link warm
 * `node_modules`. The caller
 * MUST hold `withRepoLock(repoDir)`. A verification failure removes only the
 * resources this call created (ownership-aware rollback) and rethrows.
 *
 * `prepareIsolatedWorktree` is the self-contained public entry: it takes the
 * repository lock, refreshes remote-tracking refs, resolves the base ref and
 * conventional branch name exactly as a rail launch does, then materializes.
 * It records no rail ledger row; the caller owns the returned checkout.
 */
import * as path from 'path'
import { resolveHome } from '../../../artifact-registry'
import { newId } from '../../../ids'
import { getProjectSettings } from '../../../db'
import { getLinkByLocalId } from '../../../jira/jira-db'
import { getAdapter } from '../../../providers'
import { withRepoLock } from '../../../repo-lock'
import { getProjectRepositories } from '../../../project-repositories'
import { resolveProjectExecution } from '../../../workspace-resolution'
import { fetchOrigin, resolveIntegrationBranch, resolveWorktreeBaseRef } from '../../../integration-branch'
import {
  createWorktree, defaultGitRunner, initializeWorktreeSubmodules, listLocalBranches, removeWorktree, worktreeBranch,
  type ClaimPreparedCheckout, type GitRunner, type WorktreeHandle,
} from '../../../worktree-manager'
import { ensurePreparedCheckout, preparedCheckoutClaimer } from './worktree-preparation-pool'
import { applyWorktreeOverlay, type OverlayUserScope } from '../../../worktree-overlay'
import { currentPolicyHookCommand } from '../../agent-policy'
import { overlayUserScope } from '../../user-environment'
import { linkNodeModulesIntoWorktree } from '../../../worktree-node-modules'
import { syncWorktreeEnvFiles } from '../../../worktree-env-files'
import { resolveCollisionFreeName, ticketBranchName, type TicketNamingInput } from './pr-naming'
import type { ProjectContext } from '../../../project-registry'

const COMMIT_SHA_RE = /^[0-9a-f]{40,64}$/i

/** The repository has an unborn HEAD (no commits yet), so no isolated worktree
 *  can be branched from it. Raised before anything is created. */
export class RepositoryHasNoCommitsError extends Error {
  readonly code = 'repository_has_no_commits'
  constructor(readonly repoDir: string) {
    super('This repository has no commits yet. Make an initial commit so Specrails can create an isolated worktree.')
    this.name = 'RepositoryHasNoCommitsError'
  }
}

/**
 * Fail closed with `RepositoryHasNoCommitsError` when `repoDir` is a Git
 * repository with an unborn HEAD, no local branch at all, and a `baseRef` that
 * does not resolve to a commit. Any other Git failure (not a repository, a
 * missing branch next to real commits) is left to the regular worktree path so
 * its own error stays visible. Read-only: nothing is created.
 */
async function assertRepositoryHasCommits(git: GitRunner, repoDir: string, baseRef: string): Promise<void> {
  const base = await git.run(['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`], repoDir)
  if (base.code === 0) return
  const head = await git.run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], repoDir)
  if (head.code === 0) return
  // An unborn HEAD is still a symbolic ref; a non-repository is not.
  const symbolic = await git.run(['symbolic-ref', '-q', 'HEAD'], repoDir)
  if (symbolic.code !== 0) return
  const anyBranch = await git.run(['for-each-ref', '--count=1', '--format=%(refname)', 'refs/heads'], repoDir)
  if (anyBranch.code !== 0 || anyBranch.stdout.trim() !== '') return
  throw new RepositoryHasNoCommitsError(repoDir)
}

/** Injectable git/worktree IO for worktree preparation (defaults to the real
 *  implementations). `IsolatedLaunchIO` extends this shape. */
export interface IsolatedWorktreeIO {
  git?: GitRunner
  create?: typeof createWorktree
  remove?: typeof removeWorktree
  /** Per-run framework overlay applied to each fresh worktree. */
  overlay?: typeof applyWorktreeOverlay
  /** Warm-dependency reuse: links the base checkout's node_modules into the
   *  fresh worktree so runs skip the cold `npm install`. */
  linkNodeModules?: typeof linkNodeModulesIntoWorktree
  /** Resolves the project's execution (relocated vs legacy) — decides the
   *  overlay's primary root and whether the repo is added as fallback. */
  resolveExecution?: typeof resolveProjectExecution
  /** Prepared checkouts (worktree-preparation-pool). Default: on only with the
   *  real Git runner and worktree creator, so injected doubles stay exact. */
  preparation?: boolean
  /** Populates the checkout's submodules (`git worktree add` leaves them empty).
   *  Default: on only with the real Git runner and worktree creator, like `preparation`. */
  submodules?: typeof initializeWorktreeSubmodules
  /** Copies the project's gitignored env files into the checkout (setting `worktreeEnvFiles`). */
  envFiles?: typeof syncWorktreeEnvFiles
}

function worktreeSubmodules(io: IsolatedWorktreeIO): typeof initializeWorktreeSubmodules | null {
  if (io.submodules) return io.submodules
  return (io.git === undefined || io.git === defaultGitRunner) && io.create === undefined ? initializeWorktreeSubmodules : null
}

/** Whether a launch with this IO prepares/adopts checkouts. */
function usesWorktreePreparation(io: IsolatedWorktreeIO): boolean {
  return io.preparation ?? ((io.git === undefined || io.git === defaultGitRunner) && io.create === undefined)
}

/** `adopted`: an Intent session worktree/branch the rail took over at hand-off. From the
 * adoption on the rail owns it fully, so release treats it like `created`;
 * allocation rollback never removes it (ownership returns to the Intent). */
type IsolatedBranchOwnership = 'created' | 'preexisting' | 'borrowed-pr' | 'adopted'
type IsolatedWorktreeOwnership = 'created' | 'preexisting' | 'adopted'

/** Where the per-worktree overlay reads the framework surface from. */
export interface OverlaySources {
  sourceRoot: string
  fallbackSourceRoots?: string[]
  providerDir: string
  instructionsFilename: string
  /** Claude worktrees: the agent policy hook command the overlay merges into
   *  the managed `.claude/settings.local.json` (null: policy off). */
  policyHookCommand?: string | null
  /** Providers whose sessions carry the person's user scope: where it lives, so
   *  every full pass recognises and removes what an Intent session carried. */
  userScope?: OverlayUserScope
}

/**
 * Ticket data for the conventional branch name (pr-naming): title/labels from
 * the ticket-spec reader, the Jira key resolved with the authoritative
 * `jira_links` row prevailing over the ticket's own `jira_key` field (JIRA
 * ALWAYS PREVAILS). Fully failure-tolerant — a missing store/link degrades to
 * the bare local ticket id.
 */
function ticketNamingInput(ctx: ProjectContext, ticketId: number): TicketNamingInput {
  let spec: { title?: string; labels?: string[]; jira_key?: string | null } | undefined
  try {
    spec = ctx.getTicketSpec(ticketId) as typeof spec
  } catch {
    /* tolerated */
  }
  let jiraKey: string | null = spec?.jira_key ?? null
  try {
    const link = getLinkByLocalId(ctx.db, ticketId)
    if (link && !link.tombstoned && link.jiraKey) jiraKey = link.jiraKey
  } catch {
    /* tolerated */
  }
  return { ticketId, title: spec?.title ?? null, labels: spec?.labels ?? null, jiraKey }
}

async function readHeadSha(git: GitRunner, cwd: string): Promise<string | null> {
  try {
    const result = await git.run(['rev-parse', '--verify', 'HEAD'], cwd)
    const sha = result.code === 0 ? result.stdout.trim() : ''
    return COMMIT_SHA_RE.test(sha) ? sha : null
  } catch {
    return null
  }
}

/** `~/.specrails/projects/<slug>/worktrees[/<repositoryId>]` — per-run mounts
 *  live beneath `<root>/<runId>`. */
export function isolatedWorktreesRoot(slug: string, repositoryId?: string): string {
  return path.join(resolveHome(), '.specrails', 'projects', slug, 'worktrees', ...(repositoryId ? [repositoryId] : []))
}

/**
 * Effective artifact root for the per-worktree overlay: a RELOCATED project's
 * framework surface (slash commands, sr-* agents, skills, rules, .mcp.json,
 * instruction file) lives in the WORKSPACE, not the repo — and `git worktree
 * add` materializes only TRACKED files, so without the overlay a relocated
 * worktree spawn has no `/specrails:*` commands at all. Legacy projects
 * overlay their repo's own untracked on-disk entries instead. A resolution
 * failure degrades to the legacy (repo) source; an unknown provider degrades
 * to claude-shaped defaults.
 */
export function resolveOverlaySources(
  input: { slug: string; baseRepo: string; provider: string },
  resolveExecution: typeof resolveProjectExecution = resolveProjectExecution,
): OverlaySources {
  let sourceRoot = input.baseRepo
  let fallbackSourceRoots: string[] | undefined
  try {
    const exec = resolveExecution({ slug: input.slug, path: input.baseRepo })
    if (exec.relocated && exec.workspaceDir) {
      sourceRoot = exec.workspaceDir
      // The repo as FALLBACK root: repo-resident untracked carve-outs
      // (OpenSpec's `/opsx:*` commands, `openspec-*` skills, user extras)
      // are absent from both the checkout (untracked) and the workspace
      // (the framework ships only `specrails/`), so without this the claude
      // CLI reports `Unknown command: /opsx:ff` inside isolated rails.
      fallbackSourceRoots = [input.baseRepo]
    }
  } catch { /* legacy fallback */ }
  let providerDir = '.claude'
  let instructionsFilename = 'CLAUDE.md'
  let userScope: OverlayUserScope | undefined
  try {
    const adapter = getAdapter(input.provider)
    providerDir = adapter.projectDirName
    instructionsFilename = adapter.instructionsFilename
    userScope = overlayUserScope(adapter.userEnvironment)
  } catch { /* unknown provider — claude-shaped defaults */ }
  // The in-turn policy hook rides in the worktree's managed local settings
  // (Claude reads them through `--setting-sources project,local`).
  const policyHookCommand = providerDir === '.claude' ? currentPolicyHookCommand() : undefined
  return { sourceRoot, fallbackSourceRoots, providerDir, instructionsFilename, ...(policyHookCommand !== undefined ? { policyHookCommand } : {}), ...(userScope ? { userScope } : {}) }
}

interface MaterializeIsolatedWorktreeInput {
  repoDir: string
  /** Run-specific mount root (`<isolatedWorktreesRoot>/<runId>`). */
  worktreesRoot: string
  slug: string
  ticketId: number
  baseRef: string
  branch: string
  /** Ownership known from branch planning (before createWorktree reports). */
  branchOwnership: IsolatedBranchOwnership
  /** True when branch identity is an external contract (PR continuation):
   *  createWorktree's report never downgrades the planned ownership. */
  pinBranchOwnership?: boolean
  refreshFromBaseRef?: boolean
  fresh?: boolean
  reuseBranchWorktree?: boolean
  /** Fresh branches: adopt a prepared checkout (worktree-preparation-pool). */
  claimPrepared?: ClaimPreparedCheckout
  /** Verifies the materialized checkout and returns its pre-run HEAD. Throwing
   *  rolls back resources this call created. Default: read HEAD. */
  verifyHead?: (handle: WorktreeHandle, git: GitRunner) => Promise<string | null>
  overlay: OverlaySources
  /** The project's `worktreeEnvFiles` setting. true: copy (recopy) the
   *  repository's gitignored env files; false: remove earlier copies;
   *  omitted: leave the checkout's env files alone. */
  copyEnvFiles?: boolean
  /** Degraded overlay/warm-link warnings (the run proceeds regardless). */
  onDegraded: (warnings: string[]) => void
}

interface MaterializedIsolatedWorktree {
  handle: WorktreeHandle
  worktreePath: string
  branch: string
  /** HEAD observed before any agent runs. Null means Git could not prove it. */
  initialSha: string | null
  /** Worktree-relative overlay-owned (and warm-linked) paths — excluded from commits. */
  overlayExcludes: string[]
  /** Worktree-relative env files copied from the person's checkout (also in `overlayExcludes`). */
  envFiles: string[]
  branchOwnership: IsolatedBranchOwnership
  worktreeOwnership: IsolatedWorktreeOwnership
}

/**
 * Create (or resume) the worktree, verify it, then apply the overlay, warm
 * links. The caller holds the repository lock.
 */
export async function materializeIsolatedWorktree(
  input: MaterializeIsolatedWorktreeInput,
  io: IsolatedWorktreeIO = {},
): Promise<MaterializedIsolatedWorktree> {
  const git = io.git ?? defaultGitRunner
  const create = io.create ?? createWorktree
  const remove = io.remove ?? removeWorktree
  const overlay = io.overlay ?? applyWorktreeOverlay
  const handle = await create(git, {
    repoDir: input.repoDir,
    worktreesRoot: input.worktreesRoot,
    slug: input.slug,
    ticketId: input.ticketId,
    baseRef: input.baseRef,
    branch: input.branch,
    refreshFromBaseRef: input.refreshFromBaseRef,
    fresh: input.fresh,
    reuseBranchWorktree: input.reuseBranchWorktree,
    ...(input.claimPrepared ? { claimPrepared: input.claimPrepared } : {}),
  })
  const worktreeOwnership: IsolatedWorktreeOwnership = handle.worktreeCreated === false ? 'preexisting' : 'created'
  let branchOwnership = input.branchOwnership
  if (!input.pinBranchOwnership && (handle.branch !== input.branch || handle.branchCreated === false)) {
    branchOwnership = 'preexisting'
  }
  let initialSha: string | null
  try {
    // Before HEAD is proven and before any agent runs: a checkout missing a submodule its
    // code imports fails every baseline check. Unavailable → the launch fails clearly.
    await worktreeSubmodules(io)?.(git, input.repoDir, handle.worktreePath)
    initialSha = input.verifyHead
      ? await input.verifyHead(handle, git)
      : await readHeadSha(git, handle.worktreePath)
  } catch (err) {
    // Only unmount/delete resources this call actually created.
    if (worktreeOwnership === 'created') {
      await remove(git, {
        repoDir: input.repoDir,
        worktreePath: handle.worktreePath,
        branch: handle.branch,
        deleteBranch: branchOwnership === 'created',
      }).catch(() => {})
    }
    throw err
  }

  // Per-run overlay: merge-link the framework surface the checkout didn't
  // bring into the worktree (idempotent; resume-safe via its manifest).
  let overlayExcludes: string[] = []
  try {
    const res = overlay({
      worktreePath: handle.worktreePath,
      sourceRoot: input.overlay.sourceRoot,
      fallbackSourceRoots: input.overlay.fallbackSourceRoots,
      providerDir: input.overlay.providerDir,
      instructionsFilename: input.overlay.instructionsFilename,
      ...(input.overlay.policyHookCommand !== undefined ? { policyHookCommand: input.overlay.policyHookCommand } : {}),
    })
    overlayExcludes = res.createdPaths
    if (res.warnings.length > 0) input.onDegraded(res.warnings)
  } catch (err) {
    // applyWorktreeOverlay never throws; this guards injected test doubles
    // and future edits — the spawn proceeds regardless.
    input.onDegraded([err instanceof Error ? err.message : String(err)])
  }
  // Warm-dependency reuse: link the base checkout's node_modules trees into
  // the fresh worktree (best-effort; a failure just leaves the run on the
  // legacy cold start). Linked paths join the overlay exclusion list so they
  // inherit the commit-time guarantees.
  try {
    const nm = (io.linkNodeModules ?? linkNodeModulesIntoWorktree)(input.repoDir, handle.worktreePath)
    // `authenticated` (not `linked`) is the authorized set: it also covers
    // links a previous pass created, which a resumed launch would otherwise
    // leave both un-excluded from the commit and unauthorized for release.
    const authorized = nm.authenticated ?? nm.linked ?? []
    if (authorized.length > 0) overlayExcludes = overlayExcludes.concat(authorized)
    if (nm.warnings.length > 0) input.onDegraded(nm.warnings)
  } catch (err) {
    input.onDegraded([err instanceof Error ? err.message : String(err)])
  }
  // Opt-in env files: recopied on every materialization (the person may have
  // changed them), removed when the setting is off. Only gitignored files are
  // copied; they also join the exclusions so status/settlement never count them.
  let envFiles: string[] = []
  if (input.copyEnvFiles !== undefined) {
    const synced = await (io.envFiles ?? syncWorktreeEnvFiles)({ git, repoDir: input.repoDir, worktreePath: handle.worktreePath, enabled: input.copyEnvFiles })
    envFiles = synced.copied
    if (envFiles.length > 0) overlayExcludes = overlayExcludes.concat(envFiles.filter((entry) => !overlayExcludes.includes(entry)))
    if (synced.warnings.length > 0) input.onDegraded(synced.warnings)
  }
  return {
    handle,
    worktreePath: handle.worktreePath,
    branch: handle.branch,
    initialSha,
    overlayExcludes,
    envFiles,
    branchOwnership,
    worktreeOwnership,
  }
}

/**
 * The checkout a repository-scoped worktree is cut from. Absent/null or the
 * primary id ⇒ the project root with the project's integration setting and
 * the shared mount root (unchanged single-repository behaviour); a non-primary
 * Git member ⇒ its own checkout, its own integration branch and the
 * per-repository mount root (`isolatedWorktreesRoot(slug, repositoryId)`), as
 * the multi-repository rail children use.
 */
export function isolatedRepositoryTarget(
  project: ProjectContext['project'],
  repositoryId?: string | null,
): { repositoryId: string | null; path: string; primary: boolean; integrationBranch: string | null; worktreesRoot: string } {
  const members = getProjectRepositories(project)
  const primary = members.find((repo) => repo.isPrimary)
  if (!repositoryId || repositoryId === primary?.id) {
    return { repositoryId: null, path: project.path, primary: true, integrationBranch: primary?.integrationBranch ?? null, worktreesRoot: isolatedWorktreesRoot(project.slug) }
  }
  const member = members.find((repo) => repo.id === repositoryId)
  if (!member) throw new Error(`Unknown project repository: ${repositoryId}`)
  if (member.kind !== 'git') throw new Error(`Repository ${member.name} is context-only; isolated worktrees need a Git repository`)
  return { repositoryId: member.id, path: member.path, primary: false, integrationBranch: member.integrationBranch, worktreesRoot: isolatedWorktreesRoot(project.slug, member.id) }
}

interface PrepareIsolatedWorktreeInput {
  ctx: ProjectContext
  ticketId: number
  /** Project repository to cut the worktree from (see isolatedRepositoryTarget).
   *  Omitted ⇒ the primary repository at the project root. */
  repositoryId?: string | null
  /** Explicit base branch/ref. Omitted → the project's integration branch,
   *  preferring the freshly fetched `origin/<branch>`. */
  baseRef?: string | null
  /** Exact commit to cut the branch from (a delegated step's parent snapshot).
   *  Wins over `baseRef`: no fetch and no prepared checkout (the commit is
   *  local and exact); a value that is not a commit fails before anything exists. */
  baseCommit?: string | null
  /** Explicit new branch name. Omitted → conventional ticket branch name with
   *  collision suffixes. An existing branch is never reused (fails closed), unless `existingBranch`. */
  branch?: string | null
  /**
   * Mount `branch`, which must already exist, as it stands: a Spec whose checkout was taken off
   * the disk is built again where its work was. Nothing is fetched and no prepared checkout is adopted.
   */
  existingBranch?: boolean
  /** Provider whose project dir/instruction file the overlay materializes. */
  provider: string
  /**
   * `none`: the checkout gets nothing of the framework surface (no commands, agents, skills, `.mcp.json`,
   * seeded instruction file or OpenSpec configuration). A Spec is built by an agent that is told what it
   * needs when its session opens, so nothing of Specrails' has to sit among the project's files, where its
   * checks and its reviewer would take it for part of the change. What stays is the project's own: its
   * warm dependencies and its environment files, and for Claude the local settings that carry the policy
   * hook. Default: the framework surface, as rails have always had it.
   */
  surface?: 'framework' | 'none'
  /** Mount id (`<worktreesRoot>/<runId>`). Default: a new id. */
  runId?: string
  /** Degraded fetch/overlay/warm-link warnings. Default: server log only. */
  onDegraded?: (warnings: string[]) => void
}

interface PreparedIsolatedWorktree extends MaterializedIsolatedWorktree {
  runId: string
  /** Ref the worktree was created from. */
  baseRef: string
  /** Frozen commit `baseRef` resolved to under the lock (null if unprovable). */
  baseSha: string | null
  /** Resolved integration branch name (the PR base). */
  integrationBranch: string
}

/**
 * Prepare one fresh isolated worktree for a ticket under the repository lock:
 * fetch, base ref resolution, branch planning, createWorktree, overlay, warm
 * links. Rollback removes only what this call created.
 * No rail ledger row is written; the caller owns the returned checkout and its
 * release (using the returned ownership flags).
 */
export async function prepareIsolatedWorktree(
  input: PrepareIsolatedWorktreeInput,
  io: IsolatedWorktreeIO = {},
): Promise<PreparedIsolatedWorktree> {
  const { ctx, ticketId } = input
  const git = io.git ?? defaultGitRunner
  const target = isolatedRepositoryTarget(ctx.project, input.repositoryId)
  const baseRepo = target.path
  const slug = ctx.project.slug
  const runId = input.runId ?? newId()
  const onDegraded = input.onDegraded ?? ((warnings: string[]) => {
    console.error(`[isolated-worktree] worktree preparation degraded (ticket ${ticketId}): ${warnings.join('; ')}`)
  })
  // A non-primary member overlays the PROJECT's framework surface (the
  // workspace when relocated), exactly like a multi-repository rail child.
  const resolveExecution = io.resolveExecution ?? (target.primary ? undefined : () => resolveProjectExecution(ctx.project))
  const resolvedSources = resolveOverlaySources({ slug, baseRepo, provider: input.provider }, resolveExecution)
  // No surface: the overlay reads from a place that holds nothing, so it links and copies nothing and still
  // keeps its manifest, its exclusions and Claude's managed local settings.
  const overlaySources: OverlaySources = input.surface === 'none'
    ? { ...resolvedSources, sourceRoot: path.join(isolatedWorktreesRoot(slug), '.no-surface'), fallbackSourceRoots: undefined }
    : resolvedSources
  if (input.existingBranch) return withRepoLock(baseRepo, () => mountExistingBranch({ ...input, git, baseRepo, slug, runId, target, overlaySources, onDegraded }, io))
  const baseCommit = input.baseCommit?.trim() || null
  if (baseCommit) return withRepoLock(baseRepo, () => prepareAtCommit({ ...input, baseCommit, git, baseRepo, slug, runId, target, overlaySources, onDegraded }, io))
  return withRepoLock(baseRepo, async () => {
    const fetching = fetchOrigin(git, baseRepo)
    // Populate a checkout from the pre-fetch base while the fetch is on the
    // network; adoption below resets it to the exact fetched base.
    if (usesWorktreePreparation(io)) await startPreparationBesideFetch(git, baseRepo, target.worktreesRoot, input.baseRef ?? undefined, target.primary ? target.integrationBranch ?? getProjectSettings(ctx.db).integrationBranch : target.integrationBranch ?? undefined)
    const fetchResult = await fetching
    const integration = await resolveIntegrationBranch(git, {
      repoDir: baseRepo,
      explicit: input.baseRef ?? undefined,
      projectSetting: target.primary ? target.integrationBranch ?? getProjectSettings(ctx.db).integrationBranch : target.integrationBranch ?? undefined,
    })
    const worktreeBaseRef = await resolveWorktreeBaseRef(git, { repoDir: baseRepo, integration, fetchOk: fetchResult.ok })
    // Unborn HEAD: refuse before any branch, worktree or overlay exists.
    await assertRepositoryHasCommits(git, baseRepo, worktreeBaseRef.baseRef)
    if (worktreeBaseRef.notice) console.log(`[worktree] ${worktreeBaseRef.notice} (repo ${baseRepo})`)
    if (worktreeBaseRef.warning) onDegraded([worktreeBaseRef.warning])
    const frozen = await git.run(['rev-parse', '--verify', `${worktreeBaseRef.baseRef}^{commit}`], baseRepo)
    const frozenSha = frozen.code === 0 ? frozen.stdout.trim() : ''
    const baseSha = COMMIT_SHA_RE.test(frozenSha) ? frozenSha : null

    let branch = input.branch?.trim() || null
    if (!branch) {
      const taken = await listLocalBranches(git, baseRepo)
      branch = resolveCollisionFreeName(ticketBranchName(ticketNamingInput(ctx, ticketId)), {
        taken: (name) => taken.has(name),
        reserved: [integration.branch],
      }) ?? worktreeBranch(slug, ticketId)
    }
    const prepared = await materializeIsolatedWorktree({
      repoDir: baseRepo,
      worktreesRoot: path.join(target.worktreesRoot, runId),
      slug,
      ticketId,
      baseRef: worktreeBaseRef.baseRef,
      branch,
      branchOwnership: 'created',
      fresh: true,
      ...(!usesWorktreePreparation(io) ? {} : { claimPrepared: preparedCheckoutClaimer(git, baseRepo, target.worktreesRoot) }),
      overlay: overlaySources,
      copyEnvFiles: getProjectSettings(ctx.db).worktreeEnvFiles,
      onDegraded,
    }, io)
    return { ...prepared, runId, baseRef: worktreeBaseRef.baseRef, baseSha, integrationBranch: integration.branch }
  })
}

/**
 * `prepareIsolatedWorktree` for a branch that already exists (the caller holds the repository
 * lock): the checkout is mounted on it as it stands, with the same overlay a fresh one gets.
 * A branch that is gone fails before anything exists.
 */
async function mountExistingBranch(
  input: PrepareIsolatedWorktreeInput & {
    git: GitRunner
    baseRepo: string
    slug: string
    runId: string
    target: ReturnType<typeof isolatedRepositoryTarget>
    overlaySources: OverlaySources
    onDegraded: (warnings: string[]) => void
  },
  io: IsolatedWorktreeIO,
): Promise<PreparedIsolatedWorktree> {
  const { git, baseRepo, ctx, ticketId, target } = input
  const branch = input.branch?.trim()
  if (!branch) throw new Error('A branch is needed to mount it again.')
  const found = await git.run(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], baseRepo)
  const head = found.code === 0 ? found.stdout.trim() : ''
  if (!COMMIT_SHA_RE.test(head)) throw new Error(`The branch ${branch} is no longer in ${baseRepo}.`)
  const integration = await resolveIntegrationBranch(git, {
    repoDir: baseRepo,
    projectSetting: target.primary ? target.integrationBranch ?? getProjectSettings(ctx.db).integrationBranch : target.integrationBranch ?? undefined,
  })
  const prepared = await materializeIsolatedWorktree({
    repoDir: baseRepo,
    worktreesRoot: path.join(target.worktreesRoot, input.runId),
    slug: input.slug,
    ticketId,
    baseRef: branch,
    branch,
    branchOwnership: 'preexisting',
    pinBranchOwnership: true,
    fresh: false,
    overlay: input.overlaySources,
    copyEnvFiles: getProjectSettings(ctx.db).worktreeEnvFiles,
    onDegraded: input.onDegraded,
  }, { ...io, preparation: false })
  return { ...prepared, runId: input.runId, baseRef: branch, baseSha: head, integrationBranch: integration.branch }
}

/**
 * `prepareIsolatedWorktree` with an exact base commit (the caller holds the
 * repository lock): the commit must exist locally; nothing is fetched and no
 * prepared checkout is adopted. The branch is explicit or the conventional
 * ticket name, never an existing branch (fresh).
 */
async function prepareAtCommit(
  input: PrepareIsolatedWorktreeInput & {
    baseCommit: string
    git: GitRunner
    baseRepo: string
    slug: string
    runId: string
    target: ReturnType<typeof isolatedRepositoryTarget>
    overlaySources: OverlaySources
    onDegraded: (warnings: string[]) => void
  },
  io: IsolatedWorktreeIO,
): Promise<PreparedIsolatedWorktree> {
  const { git, baseRepo, ctx, ticketId, target } = input
  const resolved = await git.run(['rev-parse', '--verify', '--quiet', `${input.baseCommit}^{commit}`], baseRepo)
  const baseSha = resolved.code === 0 ? resolved.stdout.trim() : ''
  if (!COMMIT_SHA_RE.test(baseSha)) throw new Error(`Base commit ${input.baseCommit} does not exist in ${baseRepo}`)
  const integration = await resolveIntegrationBranch(git, {
    repoDir: baseRepo,
    projectSetting: target.primary ? target.integrationBranch ?? getProjectSettings(ctx.db).integrationBranch : target.integrationBranch ?? undefined,
  })
  let branch = input.branch?.trim() || null
  if (!branch) {
    const taken = await listLocalBranches(git, baseRepo)
    branch = resolveCollisionFreeName(ticketBranchName(ticketNamingInput(ctx, ticketId)), {
      taken: (name) => taken.has(name),
      reserved: [integration.branch],
    }) ?? worktreeBranch(input.slug, ticketId)
  }
  const prepared = await materializeIsolatedWorktree({
    repoDir: baseRepo,
    worktreesRoot: path.join(target.worktreesRoot, input.runId),
    slug: input.slug,
    ticketId,
    baseRef: baseSha,
    branch,
    branchOwnership: 'created',
    fresh: true,
    overlay: input.overlaySources,
    copyEnvFiles: getProjectSettings(ctx.db).worktreeEnvFiles,
    onDegraded: input.onDegraded,
  }, { ...io, preparation: false })
  return { ...prepared, runId: input.runId, baseRef: baseSha, baseSha, integrationBranch: integration.branch }
}

/**
 * Start (without awaiting) one prepared checkout cut from the launch's best
 * pre-fetch base guess — the remote-tracking ref of the integration branch as
 * it stands before this fetch, else the local branch — so populating the files
 * overlaps the network round trip. Never throws; a failed guess only means no
 * prepared checkout (the plain `worktree add` path runs).
 */
async function startPreparationBesideFetch(
  git: GitRunner,
  repoDir: string,
  worktreesRoot: string,
  explicit: string | undefined,
  projectSetting: string | null | undefined,
): Promise<void> {
  try {
    const integration = await resolveIntegrationBranch(git, { repoDir, explicit, projectSetting: projectSetting ?? undefined })
    const guess = await resolveWorktreeBaseRef(git, { repoDir, integration, fetchOk: true })
    ensurePreparedCheckout({ git, repoDir, worktreesRoot, baseRef: guess.baseRef })
  } catch { /* no preparation; the launch creates its worktree normally */ }
}
