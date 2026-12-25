/**
 * What an Intent says of the project, looked up in the project: whether a path is there, whether there is anything to
 * open, the commit each repository was at when it was read, and what of that a build will not have as it was read. It
 * only looks, in the person's own folders; what cannot be told is not said, and never stops an Intent.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { FolderGap } from '../../../build-base'
import { defaultGitRunner, type GitRunner } from '../../../worktree-manager'
import type { ProjectRepository } from '../../../project-repositories'
import { resolveSafePath } from '../../code/runtime/code-explorer-router'
import type { SpecFound } from '../../specs/domain/spec-record'
import type { Place } from '../domain/intent-input'

export type LookedAtRepository = Pick<ProjectRepository, 'id' | 'name' | 'path' | 'kind'>

/** A line, or some lines, named after a file. */
const LINES = /(?::\d+(?:[-:]\d+)*|#L\d+(?:-L?\d+)?)$/
const isHere = (root: string, relative: string): boolean => { const file = resolveSafePath(root, relative); return file !== null && fs.existsSync(file) }
const realOf = (folder: string): string => { try { return fs.realpathSync(folder) } catch { return folder } }
/** The two names a repository's folder may have: as it was added, and without links. */
const rootsOf = (repository: LookedAtRepository): string[] => [...new Set([repository.path, realOf(repository.path)])]
/** A file, or one inside it when it names a folder. */
const holds = (named: string, file: string): boolean => file === named || file.startsWith(`${named.replace(/\/+$/, '')}/`)
const inPosix = (relative: string): string => relative.split(path.sep).join('/').replace(/\/+$/, '')
/** It names something under a folder, and not the folder itself. */
const isUnder = (relative: string): boolean => relative !== '' && relative !== '.' && !relative.startsWith('..') && !path.isAbsolute(relative)

/**
 * Where a path is in the project, written whole, from its repository, from the folder above it, or with a line at the
 * end. A project may be a folder with several repositories in it: a place is always the innermost one's, the one that
 * has its commit and that a build makes a copy of. What only that copy will have is there too (`gaps`).
 */
export function placeIn(repositories: readonly LookedAtRepository[], gaps: readonly FolderGap[] = []): Place {
  const isNew = ({ id }: LookedAtRepository, relative: string): boolean => gaps.some(gap => gap.repositoryId === id && gap.files.some(file => file.is === 'new' && holds(inPosix(relative), file.path)))
  /** The path inside a repository, when it is there. */
  const inside = (repository: LookedAtRepository, written: string): string | undefined => {
    const own = [repository.name, path.basename(repository.path)].find(name => written.startsWith(`${name}/`))
    const relatives = path.isAbsolute(written) ? rootsOf(repository).map(root => path.relative(root, written)) : [path.normalize(written), ...(own ? [path.normalize(written.slice(own.length + 1))] : [])]
    return relatives.find(relative => isUnder(relative) && (isHere(repository.path, relative) || isNew(repository, relative)))
  }
  /** The repository a file is of, among the ones that hold it: as it was written first, and where a link leads after. */
  const innermost = (repository: LookedAtRepository, relative: string): { repository: LookedAtRepository; relative: string } => {
    const file = path.join(repository.path, relative)
    for (const whole of [file, realOf(file)]) {
      const nearest = repositories.flatMap(each => rootsOf(each).map(root => ({ repository: each, relative: path.relative(root, whole) }))).filter(held => isUnder(held.relative)).sort((a, b) => a.relative.length - b.relative.length)[0]
      if (nearest && nearest.repository !== repository) return nearest
    }
    return { repository, relative }
  }
  return (written, named) => {
    const whole = written.trim().replace(/^~(?=\/)/, os.homedir())
    const first = repositories.find(repository => named !== undefined && (repository.id === named || repository.name.toLowerCase() === named.toLowerCase()))
    for (const text of new Set([whole, whole.replace(LINES, '')])) {
      for (const each of first ? [first, ...repositories.filter(item => item !== first)] : repositories) {
        const found = inside(each, text)
        if (found === undefined) continue
        const { repository, relative } = innermost(each, found)
        return { ...(repositories.length > 1 ? { repositoryId: repository.id } : {}), path: inPosix(relative) }
      }
    }
    return undefined
  }
}

const SAYS_NOTHING = /^(\.|readme|licen[cs]e|copying|notice)/i
/** Whether there is anything to look at: more than a README, a licence and what begins with a dot. */
export function hasCode(repositories: readonly LookedAtRepository[]): boolean {
  const names = (folder: string): string[] => { try { return fs.readdirSync(folder).filter(name => !SAYS_NOTHING.test(name)) } catch { return [] } }
  return repositories.some(({ path: root }) => names(root).some(name => { const each = path.join(root, name); try { return !fs.statSync(each).isDirectory() || names(each).length > 0 } catch { return false } }))
}

/** The places of one of the repositories. In a project with one, they do not say which. */
const pathsIn = (places: SpecFound['places'], repository: LookedAtRepository, isFirst: boolean): string[] => places.filter(place => place.repositoryId ? place.repositoryId === repository.id : isFirst).map(place => place.path)
/** Of these places, the files that a build will have in another way than the folder, and that were not looked at that way. */
const unseenIn = (gap: FolderGap, paths: readonly string[]): FolderGap['files'] => gap.files.filter(file => !gap.seen.has(file.path) && paths.some(named => holds(named, file.path)))

/**
 * The commit at which each repository of these places has them as they were seen, and which of them are in none that way:
 * what a build starts from when that is what was looked at, or when they are the same there; else, where the folder is.
 */
export async function commitsSeen(places: SpecFound['places'], repositories: readonly LookedAtRepository[], gaps: readonly FolderGap[] = [], git: GitRunner = defaultGitRunner): Promise<NonNullable<SpecFound['commits']>> {
  const seen = await Promise.all(repositories.map(async (repository, index) => {
    const paths = pathsIn(places, repository, index === 0), gap = gaps.find(({ repositoryId }) => repositoryId === repository.id)
    if (repository.kind !== 'git' || !paths.length) return []
    const head = await git.run(['rev-parse', '--verify', 'HEAD'], repository.path)
    if (head.code !== 0) return []
    const status = await git.run(['--literal-pathspecs', 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths], repository.path)
    const uncommitted = status.code === 0 ? status.stdout.split('\0').filter(Boolean).map(line => line.slice(3)).filter(file => !gap?.seen.has(file)).slice(0, MOST_UNCOMMITTED) : []
    return [{ repositoryId: repository.id, sha: gap && !unseenIn(gap, paths).length ? gap.sha : head.stdout.trim(), ...(uncommitted.length ? { uncommitted } : {}) }]
  }))
  return seen.flat()
}
/** A place may be a folder with a great many. */
const MOST_UNCOMMITTED = 40

/** What a build of the repositories of these places starts from, where the folder is not on it: for whoever reads the Intent. */
export const startsOf = (places: SpecFound['places'], repositories: readonly LookedAtRepository[], gaps: readonly FolderGap[]): NonNullable<SpecFound['base']> => repositories.flatMap((repository, index) => {
  const gap = gaps.find(({ repositoryId }) => repositoryId === repository.id)
  return gap && (gap.behind || gap.ahead) && pathsIn(places, repository, index === 0).length ? [{ repositoryId: gap.repositoryId, ref: gap.ref, behind: gap.behind, ...(gap.ahead ? { ahead: gap.ahead } : {}) }] : []
})

const MOST_NAMED = 6
const named = (files: FolderGap['files']): string => `${files.slice(0, MOST_NAMED).map(file => file.path).join(', ')}${files.length > MOST_NAMED ? ` and ${files.length - MOST_NAMED} more` : ''}`
/** What of these places was looked at in the folder only, and a build will not have like that: for whoever says it. */
export function notAsBuilt(places: SpecFound['places'], repositories: readonly LookedAtRepository[], gaps: readonly FolderGap[]): string[] {
  return repositories.flatMap((repository, index) => {
    const gap = gaps.find(({ repositoryId }) => repositoryId === repository.id), unseen = gap ? unseenIn(gap, pathsIn(places, repository, index === 0)) : []
    const gone = unseen.filter(file => file.is === 'gone'), other = unseen.filter(file => file.is !== 'gone')
    return [
      ...(other.length ? [`A build starts from ${gap!.ref}, where this is not as in the folder: ${named(other)}. Look at it there (specrails_integrations code_read with options.at "build") and correct what that changes.`] : []),
      ...(gone.length ? [`A build starts from ${gap!.ref}, which does not have this any more: ${named(gone)}. Look for what does it there (code_search with options.at "build") and correct what that changes.`] : []),
    ]
  })
}
