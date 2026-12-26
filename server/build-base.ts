/**
 * What a build starts from, and how far from it the folder that the person has open is.
 *
 * A build is cut from the newest finished work of its repository, which is often ahead of the folder: every Spec that is
 * delivered and merged leaves it one step behind. Whoever defines the next one reads that folder, so here they learn what
 * of it is old. It only looks. It brings what the server has, as every build does before it starts, and never moves the
 * folder: that is the person's.
 */
import fs from 'fs'
import path from 'path'
import { callerOf } from './caller'
import { getProjectSettings } from './db'
import { fetchOrigin, resolveIntegrationBranch, resolveWorktreeBaseRef } from './integration-branch'
import { getProjectRepositories, type ProjectRepository } from './project-repositories'
import type { ProjectContext } from './project-registry'
import { defaultGitRunner, type GitRunner } from './worktree-manager'

export interface BuildBase {
  /** As it is named to whoever reads it: `origin/main`, or `main` when nothing of it is on a server. */
  ref: string
  sha: string
  /** The commit the folder is at. */
  head: string
  /** The commits that a build has and the folder does not, and the other way round. */
  behind: number
  ahead: number
}
export interface RepositoryBase extends BuildBase { repositoryId: string; name: string }
export interface DifferentFile { path: string; is: 'changed' | 'new' | 'gone' }
type BaseRepository = Pick<ProjectRepository, 'id' | 'name' | 'path' | 'kind' | 'isPrimary' | 'integrationBranch'>

/** Undefined: it has no commits, or there is no telling. */
export async function buildBaseOf(repoDir: string, projectSetting: string | null | undefined, git: GitRunner = defaultGitRunner): Promise<BuildBase | undefined> {
  const shaOf = async (ref: string): Promise<string | undefined> => { const said = await git.run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoDir); return said.code === 0 ? said.stdout.trim() : undefined }
  const integration = await resolveIntegrationBranch(git, { repoDir, projectSetting })
  const { baseRef: ref } = await resolveWorktreeBaseRef(git, { repoDir, integration, fetchOk: true })
  const [sha, head] = await Promise.all([shaOf(ref), shaOf('HEAD')])
  if (!sha || !head) return undefined
  if (sha === head) return { ref, sha, head, behind: 0, ahead: 0 }
  const counted = /^(\d+)\s+(\d+)$/.exec((await git.run(['rev-list', '--left-right', '--count', `${head}...${sha}`], repoDir)).stdout.trim())
  return counted ? { ref, sha, head, ahead: Number(counted[1]), behind: Number(counted[2]) } : undefined
}

/** The files that are not in the folder's commit as they are in what a build starts from. `within`: only these, or what is under them. */
export async function filesThatDiffer(repoDir: string, { head, sha }: Pick<BuildBase, 'head' | 'sha'>, within: readonly string[] = [], git: GitRunner = defaultGitRunner): Promise<DifferentFile[]> {
  if (head === sha) return []
  const said = await git.run(['--literal-pathspecs', 'diff', '--name-status', '--no-renames', '--relative', '-z', head, sha, '--', ...within], repoDir)
  if (said.code !== 0) return []
  const parts = said.stdout.split('\0')
  return parts.flatMap((status, at) => at % 2 === 0 && parts[at + 1] ? [{ path: parts[at + 1]!, is: status === 'A' ? 'new' as const : status === 'D' ? 'gone' as const : 'changed' as const }] : [])
}

/** What the server has is brought again when nobody has brought it for a while. One that could not be reached is left alone for longer. */
const BRING_AFTER_MS = 10 * 60_000, TRY_AGAIN_AFTER_MS = 60 * 60_000
const notBefore = new Map<string, number>()
async function bringNewest(repoDir: string, git: GitRunner): Promise<void> {
  const now = Date.now()
  if (now < (notBefore.get(repoDir) ?? 0)) return
  notBefore.set(repoDir, now + BRING_AFTER_MS)
  if ((await git.run(['config', '--get', 'remote.origin.url'], repoDir)).code !== 0) return
  const mark = await git.run(['rev-parse', '--git-path', 'FETCH_HEAD'], repoDir)
  const byAnybody = mark.code === 0 ? await fs.promises.stat(path.resolve(repoDir, mark.stdout.trim())).then(({ mtimeMs }) => mtimeMs, () => 0) : 0
  if (now - byAnybody < BRING_AFTER_MS) notBefore.set(repoDir, byAnybody + BRING_AFTER_MS)
  else if (!(await fetchOrigin(git, repoDir)).ok) notBefore.set(repoDir, now + TRY_AGAIN_AFTER_MS)
}

/**
 * What a build of each repository of a project starts from. `setting`: the branch the project has designated, which its
 * first repository goes by. `bringMs`: what the servers have is brought first, and waited for that long at most: what
 * comes later is there the next time.
 */
export async function basesOf(repositories: readonly BaseRepository[], setting: string | null | undefined, { bringMs = 0, git = defaultGitRunner }: { bringMs?: number; git?: GitRunner } = {}): Promise<RepositoryBase[]> {
  const inGit = repositories.filter(repository => repository.kind === 'git')
  if (bringMs > 0) {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([Promise.allSettled(inGit.map(repository => bringNewest(repository.path, git))), new Promise(resolve => { timer = setTimeout(resolve, bringMs) })])
    clearTimeout(timer)
  }
  const bases = await Promise.all(inGit.map(async (repository): Promise<RepositoryBase[]> => {
    const base = await buildBaseOf(repository.path, repository.integrationBranch ?? (repository.isPrimary ? setting : undefined), git).catch(() => undefined)
    return base ? [{ repositoryId: repository.id, name: repository.name, ...base }] : []
  }))
  return bases.flat()
}

/** A repository whose folder is not at what a build of it starts from. */
export interface FolderGap extends RepositoryBase {
  /** The files that a build will have in another way than the folder. */
  files: readonly DifferentFile[]
  /** Which of its files whoever asks has looked at as a build will have them. */
  seen: ReadonlySet<string>
}
export interface ProjectBases {
  read(options?: { bringMs?: number }): Promise<RepositoryBase[]>
  /** The repositories where a build starts from something else than what the folder has. */
  gaps(options?: { bringMs?: number; by?: string | null }): Promise<FolderGap[]>
  /** Somebody was shown these files as that commit has them. */
  noteSeen(by: string, repositoryId: string, sha: string, paths: readonly string[]): void
}
/** Who looks at the code, or says what it found in it: the agent of a mission, or an assistant outside the app. The person's own window is nobody here. */
export function whoLooks(req: Parameters<typeof callerOf>[0]): string | null {
  const caller = callerOf(req)
  return caller.kind === 'agent' ? caller.mission : caller.kind === 'mcp' ? 'mcp' : null
}

/** One mission asks for several files at once, and each would ask Git the same. */
const SAME_ANSWER_MS = 5_000
const KEPT = 50
const known = new WeakMap<object, ProjectBases>()
export function projectBases(context: Pick<ProjectContext, 'project' | 'db'>, git: GitRunner = defaultGitRunner): ProjectBases {
  const kept = known.get(context)
  if (kept) return kept
  let last: { at: number; bases: Promise<RepositoryBase[]> } | undefined
  const differ = new Map<string, Promise<DifferentFile[]>>(), seen = new Map<string, Map<string, Set<string>>>()
  const read: ProjectBases['read'] = ({ bringMs = 0 } = {}) => {
    if (bringMs === 0 && last && Date.now() - last.at < SAME_ANSWER_MS) return last.bases
    last = { at: Date.now(), bases: basesOf(getProjectRepositories(context.project), getProjectSettings(context.db).integrationBranch, { bringMs, git }) }
    return last.bases
  }
  const bases: ProjectBases = {
    read,
    async gaps({ by, ...options } = {}) {
      const repositories = getProjectRepositories(context.project)
      return Promise.all((await read(options)).filter(base => base.sha !== base.head).map(async base => {
        const key = [base.repositoryId, base.head, base.sha].join(' ')
        // Two commits never differ in another way. The ones that are not asked for any more go.
        if (!differ.has(key)) { for (const other of differ.keys()) if (other.startsWith(`${base.repositoryId} `)) differ.delete(other); differ.set(key, filesThatDiffer(repositories.find(({ id }) => id === base.repositoryId)!.path, base, [], git)) }
        return { ...base, files: await differ.get(key)!, seen: (by ? seen.get(by)?.get(`${base.repositoryId} ${base.sha}`) : undefined) ?? new Set<string>() }
      }))
    },
    noteSeen(by, repositoryId, sha, paths) {
      if (!paths.length) return
      const its = seen.get(by) ?? new Map<string, Set<string>>(), key = `${repositoryId} ${sha}`
      seen.delete(by); seen.set(by, its.set(key, new Set([...its.get(key) ?? [], ...paths])))
      if (seen.size > KEPT) seen.delete(seen.keys().next().value!)
    },
  }
  known.set(context, bases)
  return bases
}

/** Named one by one while they can be read; else, how many there are in each folder. */
const NAMED = 40, FOLDERS = 12
function named(files: readonly DifferentFile[]): string {
  if (files.length <= NAMED) return files.map(({ path: file, is }) => is === 'changed' ? file : `${file} (${is})`).join(', ')
  const folders = new Map<string, number>()
  for (const { path: file } of files) { const top = file.includes('/') ? `${file.slice(0, file.indexOf('/'))}/` : file; folders.set(top, (folders.get(top) ?? 0) + 1) }
  return `${files.length} files, in ${[...folders].sort((one, other) => other[1] - one[1]).slice(0, FOLDERS).map(([folder, count]) => `${folder} (${count})`).join(', ')}${folders.size > FOLDERS ? '…' : ''}`
}
const commits = (count: number): string => `${count} commit${count === 1 ? '' : 's'}`
/** For the agent that defines what will be built, when the folder it reads is not what a build starts from. */
export function buildBaseNote(gaps: readonly FolderGap[]): string {
  if (!gaps.length) return ''
  const lines = gaps.map(({ name, ref, behind, ahead, files }) => `- ${name}: ${[...(behind ? [`${ref} is ${commits(behind)} ahead of the folder`] : [`a build starts from ${ref}`]), ...(ahead ? [`the folder has ${commits(ahead)} of its own that a build will not have`] : [])].join(', and ')}. ${files.length ? `Not the same: ${named(files)}` : 'No file is different'}.`)
  return [
    '### What a build starts from',
    `A build is cut from the branch named here and not from the folder, which is theirs and stays as it is. What is not the same is out of date in the folder: look at it as a build will have it, with \`specrails_integrations\` (code_read, code_search, code_find, code_tree), \`options.at: "build"\` and, as \`repository\`, the name it has here; leave \`project\` out, it is this one. Say to them in one line that their folder is not up to date and what you looked at.`,
    lines.join('\n'),
  ].join('\n\n')
}

/** How long the first words of a mission wait for what the servers have. What comes later is there when it is asked again. */
const BRING_WAIT_MS = 1_200
/** What a turn of a mission is told of it. */
export const missionBuildBase = async (context: Pick<ProjectContext, 'project' | 'db'>): Promise<string> => buildBaseNote(await projectBases(context).gaps({ bringMs: BRING_WAIT_MS }))
