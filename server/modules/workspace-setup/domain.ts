// ─── Workspace plans (pure) ──────────────────────────────────────────────────
// The mission agent proposes the project and repositories some work needs as a
// fenced ```workspace-plan block; the person approves it on a card and the
// server sets the workspace up. Every field is model output: it is validated
// here, and nothing outside this contract is kept.

import { githubTarget, type CloneAccess, type GithubTarget } from '../repository-access/domain'

export const WORKSPACE_PLAN_TAG = 'workspace-plan'
export const MAX_PLAN_REPOSITORIES = 10
const MAX_TEXT = 400
const MAX_PROJECT_NAME = 80

export interface PlanRepository {
  /** GitHub source as written (https, ssh or owner/repo) — set when the repository is cloned or matched by remote. */
  url: string | null
  /** owner/repo of `url`. */
  target: GithubTarget | null
  /** Absolute folder on disk — set for a repository that is already local. */
  path: string | null
  /** A brand-new repository the app creates (an empty Git repository with a README). */
  create: boolean
  /** Folder and membership name. */
  name: string
  why: string | null
}

export type PlanProject = { mode: 'create'; name: string } | { mode: 'extend'; projectId: string }

export interface WorkspacePlan {
  version: 1
  reason: string | null
  project: PlanProject
  repositories: PlanRepository[]
  /** Extend only: the spec the repositories are added to. */
  specId: number | null
}

export type PlanParse = { ok: true; plan: WorkspacePlan } | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, max = MAX_TEXT): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim()
  return trimmed ? trimmed.slice(0, max) : null
}

/** An absolute folder path on POSIX or Windows. */
export function isAbsoluteFolder(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')
}

function lastSegment(value: string): string {
  const parts = value.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

/** A safe folder name: letters, digits, dot, dash and underscore; never `.`/`..`. */
export function safeFolderName(value: string): string | null {
  const cleaned = value.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100)
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : null
}

function repositoryKey(repository: PlanRepository): string {
  if (repository.create) return `new:${repository.name.toLowerCase()}`
  return repository.target
    ? `gh:${repository.target.owner.toLowerCase()}/${repository.target.repo.toLowerCase()}`
    : `path:${(repository.path ?? '').replace(/[\\/]+$/, '')}`
}

/** Validate and normalise one plan block (already JSON-parsed). */
export function parseWorkspacePlan(value: unknown): PlanParse {
  if (!isRecord(value)) return { ok: false, error: 'The plan must be a JSON object.' }
  const project = value.project
  if (!isRecord(project)) return { ok: false, error: 'project is required.' }
  let planProject: PlanProject
  if (project.mode === 'create') {
    const name = text(project.name, MAX_PROJECT_NAME)
    if (!name) return { ok: false, error: 'A new project needs a name.' }
    planProject = { mode: 'create', name }
  } else if (project.mode === 'extend') {
    const projectId = typeof project.projectId === 'string' ? project.projectId.trim() : ''
    if (!projectId) return { ok: false, error: 'Extending a project needs its projectId.' }
    planProject = { mode: 'extend', projectId }
  } else {
    return { ok: false, error: 'project.mode must be "create" or "extend".' }
  }

  if (!Array.isArray(value.repositories) || value.repositories.length === 0) return { ok: false, error: 'At least one repository is required.' }
  if (value.repositories.length > MAX_PLAN_REPOSITORIES) return { ok: false, error: `At most ${MAX_PLAN_REPOSITORIES} repositories.` }
  const repositories: PlanRepository[] = []
  for (const [index, raw] of value.repositories.entries()) {
    if (!isRecord(raw)) return { ok: false, error: `Repository ${index + 1} must be an object.` }
    const url = typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : null
    const folder = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : null
    const create = raw.new === true
    if ([!!url, !!folder, create].filter(Boolean).length !== 1) return { ok: false, error: `Repository ${index + 1} needs exactly one of url, path or new: true.` }
    if (create && !text(raw.name, 100)) return { ok: false, error: `Repository ${index + 1}: a new repository needs a name.` }
    const target = url ? githubTarget(url) : null
    if (url && !target) return { ok: false, error: `Repository ${index + 1}: only GitHub repositories (owner/repo) are supported.` }
    if (folder && !isAbsoluteFolder(folder)) return { ok: false, error: `Repository ${index + 1}: path must be an absolute folder.` }
    const name = safeFolderName(text(raw.name, 100) ?? (target ? target.repo : lastSegment(folder ?? '')))
    if (!name) return { ok: false, error: `Repository ${index + 1} has no usable name.` }
    const repository: PlanRepository = { url, target, path: folder, create, name, why: text(raw.why) }
    if (!repositories.some((other) => repositoryKey(other) === repositoryKey(repository))) repositories.push(repository)
  }

  let specId: number | null = null
  if (value.specId !== undefined && value.specId !== null) {
    if (planProject.mode !== 'extend') return { ok: false, error: 'specId is only valid when extending a project.' }
    if (typeof value.specId !== 'number' || !Number.isInteger(value.specId) || value.specId <= 0) return { ok: false, error: 'specId must be a positive spec number.' }
    specId = value.specId
  }
  return { ok: true, plan: { version: 1, reason: text(value.reason), project: planProject, repositories, specId } }
}

const FENCE_RE = /```workspace-plan[^\S\n]*\n([\s\S]*?)\n[^\S\n]*```/g

/** The JSON bodies of every ```workspace-plan block in a message, in order (null = not JSON). */
export function extractWorkspacePlanBlocks(content: string): unknown[] {
  const blocks: unknown[] = []
  FENCE_RE.lastIndex = 0
  for (const match of content.matchAll(FENCE_RE)) {
    try { blocks.push(JSON.parse(match[1])) } catch { blocks.push(null) }
  }
  return blocks
}

/** `<clone root>/<name>` with the root's own separator. */
export function defaultDestination(cloneRoot: string, name: string): string {
  const separator = cloneRoot.includes('\\') && !cloneRoot.includes('/') ? '\\' : '/'
  return `${cloneRoot.replace(/[\\/]+$/, '')}${separator}${name}`
}

export function sameTarget(a: GithubTarget | null, b: GithubTarget | null): boolean {
  return !!a && !!b && a.owner.toLowerCase() === b.owner.toLowerCase() && a.repo.toLowerCase() === b.repo.toLowerCase()
}

export type BlockedReason =
  | 'destination_exists'
  | 'folder_missing'
  | 'invalid_destination'
  | 'invalid_repository'
  | 'public_repository_blocked'
  | 'repository_access_unknown'

export type RepositoryAction =
  /** Extend: the project already has this repository. */
  | { kind: 'already_member'; path: string; repositoryId: string }
  /** Another project already registered this checkout: reuse its folder. */
  | { kind: 'registered'; path: string }
  /** The destination already holds a clone of this repository. */
  | { kind: 'existing_clone'; path: string }
  | { kind: 'clone'; destination: string }
  /** A new empty repository created at `destination`. */
  | { kind: 'new_repository'; destination: string }
  /** A folder the plan named. */
  | { kind: 'local_folder'; path: string }
  | { kind: 'blocked'; reason: BlockedReason; message: string }

/** What the machine already knows about one plan repository. */
export interface RepositoryFacts {
  /** Extend: the target project's membership for this repository. */
  member: { path: string; repositoryId: string } | null
  /** Any registered checkout of this repository (matched by remote or path). */
  registered: { path: string } | null
  /** URL and new repositories: the destination folder. */
  destination: { path: string; exists: boolean; origin: GithubTarget | null } | null
  /** Path repositories: the folder. */
  local: { exists: boolean; isDirectory: boolean } | null
  /** URL repositories that would be cloned: the access decision. */
  access: CloneAccess | null
}

const BLOCKED_MESSAGES: Record<'destination_exists' | 'folder_missing' | 'invalid_destination', string> = {
  destination_exists: 'The destination folder already exists and is not a clone of this repository. Choose another folder.',
  folder_missing: 'This folder does not exist on this computer.',
  invalid_destination: 'The destination must be an absolute folder path.',
}

/** The one thing approving would do with a repository, from the facts gathered. */
export function resolveRepositoryAction(repository: PlanRepository, facts: RepositoryFacts): RepositoryAction {
  if (facts.member) return { kind: 'already_member', path: facts.member.path, repositoryId: facts.member.repositoryId }
  if (repository.path) {
    if (!facts.local?.exists || !facts.local.isDirectory) return { kind: 'blocked', reason: 'folder_missing', message: BLOCKED_MESSAGES.folder_missing }
    return { kind: 'local_folder', path: repository.path }
  }
  if (facts.registered) return { kind: 'registered', path: facts.registered.path }
  const destination = facts.destination
  if (!destination || !isAbsoluteFolder(destination.path)) return { kind: 'blocked', reason: 'invalid_destination', message: BLOCKED_MESSAGES.invalid_destination }
  if (repository.create) {
    return destination.exists
      ? { kind: 'blocked', reason: 'destination_exists', message: 'This folder already exists. Choose a new folder for the new repository.' }
      : { kind: 'new_repository', destination: destination.path }
  }
  if (destination.exists) {
    return sameTarget(destination.origin, repository.target)
      ? { kind: 'existing_clone', path: destination.path }
      : { kind: 'blocked', reason: 'destination_exists', message: BLOCKED_MESSAGES.destination_exists }
  }
  if (facts.access && !facts.access.allowed) return { kind: 'blocked', reason: facts.access.code, message: facts.access.message }
  if (!facts.access) return { kind: 'blocked', reason: 'repository_access_unknown', message: 'Repository access was not checked.' }
  return { kind: 'clone', destination: destination.path }
}

/** The folder a resolved repository ends up in (null when blocked). */
export function actionPath(action: RepositoryAction): string | null {
  switch (action.kind) {
    case 'clone':
    case 'new_repository': return action.destination
    case 'blocked': return null
    default: return action.path
  }
}

/** The person's choices on the card, applied to a parsed plan. */
export interface PlanSelection {
  /** Indexes of the plan repositories to set up (default: all). */
  include?: readonly number[]
  /** Per-index destination overrides for clones. */
  destinations?: Readonly<Record<string, string>>
  /** New project name override (create only). */
  projectName?: string
}

export function selectedIndexes(plan: WorkspacePlan, selection: PlanSelection): number[] {
  const all = plan.repositories.map((_, index) => index)
  if (!selection.include) return all
  const wanted = new Set(selection.include.filter((index) => Number.isInteger(index)))
  return all.filter((index) => wanted.has(index))
}

export function selectedProjectName(plan: WorkspacePlan, selection: PlanSelection): string | null {
  if (plan.project.mode !== 'create') return null
  return text(selection.projectName, MAX_PROJECT_NAME) ?? plan.project.name
}
