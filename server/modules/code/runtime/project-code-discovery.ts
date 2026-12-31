import fs from 'node:fs'
import path from 'node:path'
import { isCodeExplorerEnabled } from '../../../feature-flags'
import { getProjectRepositories, type ProjectRepository, type RepositoryProject } from '../../../project-repositories'
import { hasAt, treeAt } from './code-at'
import { gitIgnoredSet, isDeniedRelPath, listAllEntries, resolveSafePath } from './code-files'
import { rankFindMatches, type CodeAt } from './code-explorer-router'
import { searchCode } from './code-search'

interface ProjectCodeDiscoveryInput {
  kind: 'find' | 'search'
  query: string
  limit?: number
  path?: string
  regex?: boolean
  caseSensitive?: boolean
  /** Looks at what a build of each repository starts from. One that has no such commit is looked at in its folder. */
  at?: (repositoryId: string) => CodeAt | undefined
}

const MAX_REPOSITORIES = 20
const MAX_SEARCH_MS = 10_000
const HINT = 'Use repositoryId and path from a match for scoped reads. Partial or unavailable scans never prove absence. Discovery grants no implementation write access.'

/** Finds files by name, or lines by what they say, in every repository of a project. Each hit carries
 * its address; an unavailable or partially read member cannot be mistaken for an empty one. */
export async function discoverProjectCode(project: RepositoryProject, input: ProjectCodeDiscoveryInput) {
  if (!isCodeExplorerEnabled()) throw new Error('code_explorer_disabled')
  const { kind, query } = input
  if (!['find', 'search'].includes(kind) || !query.trim() || query.length > 256 || /[\r\n]/.test(query)) {
    throw new Error('invalid_discovery_query')
  }
  if (input.path && (path.isAbsolute(input.path) || input.path.split(/[\\/]/).includes('..') || isDeniedRelPath(input.path))) {
    throw new Error('invalid_discovery_path')
  }
  const limit = Math.min(input.limit ?? (kind === 'find' ? 20 : 30), kind === 'find' ? 50 : 100)
  if (!Number.isInteger(limit) || limit < 1) throw new Error('invalid_discovery_limit')
  const repositories = getProjectRepositories(project)
  const relativeRoot = input.path && !['.', './'].includes(input.path) ? input.path.replace(/\\/g, '/') : ''
  return { projectId: project.id, kind, query, ...(kind === 'find' ? await findIn(repositories, query, limit, relativeRoot, input.at) : await searchIn(repositories, { ...input, limit, path: relativeRoot })), hint: HINT }
}

const identityOf = (repository: ProjectRepository): { repositoryId: string; repositoryName: string } => ({ repositoryId: repository.id, repositoryName: repository.name })

/** Every repository is searched at the same time. When there is more than fits, each has its share of the answer: the first one never hides the rest. */
async function searchIn(repositories: readonly ProjectRepository[], input: { query: string; limit: number; path: string; regex?: boolean; caseSensitive?: boolean; at?: ProjectCodeDiscoveryInput['at'] }) {
  const started = Date.now()
  const looked = await Promise.all(repositories.slice(0, MAX_REPOSITORIES).map(async repository => {
    const identity = identityOf(repository), commit = input.at?.(repository.id), scanned = commit ? { ...identity, at: commit } : identity
    const unavailable = { identity, scan: { ...scanned, status: 'unavailable' }, reasons: ['repository-unavailable'], matches: [], total: null, files: 0, anyOf: undefined, regex: undefined }
    try {
      if (!fs.statSync(repository.path).isDirectory() || (input.path && !resolveSafePath(repository.path, input.path))) return unavailable
      const found = await searchCode(repository.path, { query: input.query, limit: input.limit, ...(input.path ? { path: input.path } : {}), caseSensitive: input.caseSensitive === true, ...(input.regex ? { regex: true } : {}), ...(commit ? { at: commit.sha } : {}) }, { maxDurationMs: MAX_SEARCH_MS })
      if ('refused' in found) return found.refused === 'unavailable' ? unavailable : { ...unavailable, scan: { ...scanned, status: found.refused }, reasons: [], total: 0 }
      return { identity, scan: { ...scanned, status: found.truncated && found.total === null ? 'partial' : 'ok', ...(found.total === null ? {} : { lines: found.total }) }, reasons: found.truncationReasons, matches: found.matches, total: found.total, files: found.files, anyOf: found.anyOf, regex: found.regex === true }
    } catch { return unavailable }
  }))
  // Lines that say it as it was written count before the ones that only have a part of it.
  const literal = looked.some(entry => entry.matches.length && !entry.anyOf)
  const holding = looked.filter(entry => entry.matches.length && (!literal || !entry.anyOf))
  const shares = new Map(holding.map(entry => [entry, 0]))
  for (let left = input.limit, open = holding; left > 0 && open.length;) {
    for (const entry of open.slice(0, left)) shares.set(entry, shares.get(entry)! + 1)
    left -= Math.min(left, open.length)
    open = open.filter(entry => shares.get(entry)! < entry.matches.length)
  }
  const total = holding.some(entry => entry.total === null) || looked.some(entry => entry.total === null) ? null : holding.reduce((sum, entry) => sum + entry.total!, 0)
  const matches = holding.flatMap(entry => entry.matches.slice(0, shares.get(entry)).map(match => ({ ...entry.identity, ...match })))
  const reasons = new Set(looked.flatMap(entry => entry.reasons))
  if (matches.length < (total ?? holding.reduce((sum, entry) => sum + entry.matches.length, 0))) reasons.add('match-limit')
  if (repositories.length > MAX_REPOSITORIES) reasons.add('repository-limit')
  const anyOf = literal ? undefined : holding.find(entry => entry.anyOf)?.anyOf
  const searched = looked.filter(entry => entry.regex !== undefined), regex = searched.length > 0 && searched.every(entry => entry.regex)
  return { matches, total, files: holding.reduce((sum, entry) => sum + entry.files, 0), ...(anyOf ? { anyOf } : {}), ...(regex ? { regex } : {}), truncated: reasons.size > 0, truncationReasons: [...reasons], repositories: looked.map(entry => entry.scan),
    scan: { durationMs: Date.now() - started, maxDurationMs: MAX_SEARCH_MS, maxRepositories: MAX_REPOSITORIES, unscannedRepositories: Math.max(0, repositories.length - MAX_REPOSITORIES) } }
}

/** File names share one budget: listing a tree is what takes the time. */
async function findIn(repositories: readonly ProjectRepository[], query: string, limit: number, relativeRoot: string, at: ProjectCodeDiscoveryInput['at']) {
  const maxEntries = 20_000, maxDurationMs = 3_000
  const started = Date.now()
  let visitedEntries = 0
  const matches: Array<Record<string, unknown>> = []
  const scans: Array<Record<string, unknown>> = []
  const reasons = new Set<string>()
  for (let index = 0; index < repositories.length; index++) {
    const repository = repositories[index]
    const timeLeft = maxDurationMs - (Date.now() - started)
    if (index >= MAX_REPOSITORIES || timeLeft <= 0 || visitedEntries >= maxEntries) {
      reasons.add(index >= MAX_REPOSITORIES ? 'repository-limit' : timeLeft <= 0 ? 'time-limit' : 'scan-limit')
      break
    }
    const identity = identityOf(repository), commit = at?.(repository.id)
    try {
      if (!fs.statSync(repository.path).isDirectory()) throw new Error('unavailable')
      if (commit) {
        const entries = await treeAt(repository.path, commit.sha)
        if (!entries) throw new Error('unavailable')
        const inside = relativeRoot ? entries.filter(entry => entry.rel === relativeRoot || entry.rel.startsWith(`${relativeRoot}/`)) : entries
        scans.push({ ...identity, at: commit, status: inside.length || !relativeRoot || await hasAt(repository.path, commit.sha, relativeRoot) ? 'ok' : 'path-not-found', visited: entries.length, truncationReason: null })
        matches.push(...rankFindMatches(inside, query).slice(0, limit + 1).map(match => ({ ...identity, path: match.rel, sizeBytes: match.size, match: match.match })))
        continue
      }
      const root = relativeRoot ? resolveSafePath(repository.path, relativeRoot) : repository.path
      if (!root) throw new Error('unsafe_path')
      let stat: fs.Stats
      try { stat = fs.statSync(root) } catch {
        scans.push({ ...identity, status: 'path-not-found' })
        continue
      }
      if (stat.isFile() && (await gitIgnoredSet(repository.path, [relativeRoot], Math.max(1, maxDurationMs - (Date.now() - started)))).has(relativeRoot)) {
        scans.push({ ...identity, status: 'path-excluded' })
        continue
      }
      const entriesLeft = maxEntries - visitedEntries
      const membersLeft = Math.min(repositories.length, MAX_REPOSITORIES) - index
      const scan = stat.isFile()
        ? { entries: [{ rel: relativeRoot, isDir: false, size: stat.size, mtime: stat.mtimeMs }], visited: 1, truncated: false, reason: null }
        : await listAllEntries(root, { maxEntries: Math.max(1, Math.floor(entriesLeft / membersLeft)), maxDurationMs: Math.max(1, Math.floor(timeLeft / membersLeft)) })
      const entries = relativeRoot && !stat.isFile()
        ? scan.entries.map(entry => ({ ...entry, rel: `${relativeRoot}/${entry.rel}` })) : scan.entries
      visitedEntries += scan.visited
      if (scan.truncated) reasons.add(`tree-${scan.reason}`)
      scans.push({ ...identity, status: scan.truncated ? 'partial' : 'ok', visited: scan.visited, truncationReason: scan.reason })
      matches.push(...rankFindMatches(entries, query).slice(0, limit + 1).map(match => ({ ...identity, path: match.rel, sizeBytes: match.size, match: match.match })))
    } catch {
      scans.push({ ...identity, status: 'unavailable' })
      reasons.add('repository-unavailable')
    }
  }
  const rank: Record<string, number> = { exact: 0, suffix: 1, basename: 2, substring: 3 }
  matches.sort((a, b) => rank[String(a.match)] - rank[String(b.match)] || String(a.path).length - String(b.path).length || String(a.path).localeCompare(String(b.path)))
  if (matches.length > limit) reasons.add('match-limit')
  if (scans.length < repositories.length) reasons.add('unscanned-repositories')
  return { matches: matches.slice(0, limit), truncated: reasons.size > 0, truncationReasons: [...reasons], repositories: scans,
    scan: { visitedEntries, durationMs: Date.now() - started, maxEntries, maxDurationMs, maxRepositories: MAX_REPOSITORIES, unscannedRepositories: repositories.length - scans.length } }
}
