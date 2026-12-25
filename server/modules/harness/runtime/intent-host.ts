/**
 * What an Intent says of the project, looked up in the project: whether a path is there, whether there is anything to
 * open, and the commit each repository was at when it was read. It only looks, in the person's own folders; what cannot
 * be told is not said, and never stops an Intent.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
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

/** Where a path is in the project, written whole, from its repository, from the folder above it, or with a line at the end. */
export function placeIn(repositories: readonly LookedAtRepository[]): Place {
  /** The path inside a repository, when it is there. */
  const inside = (repository: LookedAtRepository, written: string): string | undefined => {
    const roots = [...new Set([repository.path, realOf(repository.path)])]
    const own = [repository.name, path.basename(repository.path)].find(name => written.startsWith(`${name}/`))
    const relatives = path.isAbsolute(written) ? roots.map(root => path.relative(root, written)) : [path.normalize(written), ...(own ? [path.normalize(written.slice(own.length + 1))] : [])]
    const found = relatives.find(relative => relative && relative !== '.' && !relative.startsWith('..') && !path.isAbsolute(relative) && isHere(repository.path, relative))
    return found?.split(path.sep).join('/').replace(/\/+$/, '')
  }
  return (written, named) => {
    const whole = written.trim().replace(/^~(?=\/)/, os.homedir())
    const first = repositories.find(repository => named !== undefined && (repository.id === named || repository.name.toLowerCase() === named.toLowerCase()))
    for (const text of new Set([whole, whole.replace(LINES, '')])) {
      for (const repository of first ? [first, ...repositories.filter(item => item !== first)] : repositories) {
        const found = inside(repository, text)
        if (found) return { ...(repositories.length > 1 ? { repositoryId: repository.id } : {}), path: found }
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

/** The commit each repository of these places is at now, and which of them are not in it as they were seen. */
export async function commitsSeen(places: SpecFound['places'], repositories: readonly LookedAtRepository[], git: GitRunner = defaultGitRunner): Promise<NonNullable<SpecFound['commits']>> {
  const seen = await Promise.all(repositories.map(async (repository, index) => {
    const paths = places.filter(place => place.repositoryId ? place.repositoryId === repository.id : index === 0).map(place => place.path)
    if (repository.kind !== 'git' || !paths.length) return []
    const head = await git.run(['rev-parse', '--verify', 'HEAD'], repository.path)
    if (head.code !== 0) return []
    const status = await git.run(['--literal-pathspecs', 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths], repository.path)
    const uncommitted = status.code === 0 ? status.stdout.split('\0').filter(Boolean).map(line => line.slice(3)).slice(0, MOST_UNCOMMITTED) : []
    return [{ repositoryId: repository.id, sha: head.stdout.trim(), ...(uncommitted.length ? { uncommitted } : {}) }]
  }))
  return seen.flat()
}
/** A place may be a folder with a great many. */
const MOST_UNCOMMITTED = 40
