/**
 * `@file` in the mission composer: fuzzy file names over the mission's own
 * working copy. While an Intent is active that is its worktrees (files the
 * agent created there exist nowhere else); otherwise the pinned project's
 * repositories. Same listing rules as the code explorer (deny-list and
 * `.gitignore`, bounded scan), one short-lived listing per root so typing a
 * query does not rescan the tree on every keystroke.
 */
import path from 'node:path'
import type { ProjectRepository } from '../../../project-repositories'
import { listAllEntries } from '../../code/runtime/code-explorer-router'

export interface MissionFileRoot {
  /** The project repository this root is (or is a worktree of). */
  repositoryId: string
  repositoryName: string
  path: string
  worktree: boolean
}

/** Where the files of a mission are: the worktrees of the Spec that it builds, while there is one, else the repositories of its project. */
export function missionFileRoots(worktrees: ReadonlyArray<{ name: string; path: string }> | null, repositories: readonly ProjectRepository[]): MissionFileRoot[] {
  if (worktrees?.length) {
    const primary = repositories.find((repository) => repository.isPrimary) ?? repositories[0]
    return worktrees.map((tree) => {
      const repository = repositories.find((item) => item.name === tree.name) ?? primary
      return { repositoryId: repository?.id ?? tree.name, repositoryName: repository?.name ?? tree.name, path: tree.path, worktree: true }
    })
  }
  return repositories.filter((repository) => repository.available !== false).map((repository) => ({ repositoryId: repository.id, repositoryName: repository.name, path: repository.path, worktree: false }))
}

interface MissionFileMatch {
  repositoryId: string
  repositoryName: string
  path: string
  worktree: boolean
  score: number
}

type ListEntries = (root: string, budget: { maxEntries: number; maxDurationMs: number }) => Promise<{ entries: ReadonlyArray<{ rel: string; isDir: boolean }>; truncated: boolean }>

/** A listing is reused this long (ms) while the person types. */
export const FILE_LISTING_TTL_MS = 15_000
const MAX_ENTRIES_PER_ROOT = 20_000
const MAX_SCAN_MS = 2_500
const MAX_CACHED_ROOTS = 16

const BOUNDARY = new Set(['/', '_', '-', '.', ' '])

function isBoundary(text: string, index: number): boolean {
  if (index === 0) return true
  const previous = text[index - 1]
  if (BOUNDARY.has(previous)) return true
  // camelCase: a capital after a lowercase letter.
  const current = text[index]
  return previous === previous.toLowerCase() && current !== current.toLowerCase()
}

/** Greedy subsequence match of `query` (lowercase, no spaces) in `text`, scored. */
function matchIn(query: string, text: string, offset: number): { score: number; positions: number[] } | null {
  const lower = text.toLowerCase()
  const positions: number[] = []
  let from = 0
  for (const ch of query) {
    // Prefer the next occurrence that starts a word when one comes before the plain next one's neighbour.
    const next = lower.indexOf(ch, from)
    if (next < 0) return null
    let pick = next
    if (!isBoundary(text, next)) {
      for (let i = next + 1; i < Math.min(lower.length, next + 24); i++) {
        if (lower[i] === ch && isBoundary(text, i)) { pick = i; break }
      }
      // Keep the plain occurrence when it continues the previous match.
      if (positions.length && positions[positions.length - 1] === next - 1) pick = next
    }
    positions.push(pick)
    from = pick + 1
  }
  let score = 0
  for (let k = 0; k < positions.length; k++) {
    const at = positions[k]
    score += 1
    if (isBoundary(text, at)) score += 8
    if (k > 0 && positions[k - 1] === at - 1) score += 5
    if (k > 0) score -= Math.min(3, Math.max(0, at - positions[k - 1] - 1) * 0.25)
  }
  return { score, positions: positions.map((at) => at + offset) }
}

/**
 * fzf-like score of `query` against a relative path, or null when it does not
 * match. A match inside the file name, a contiguous match and word starts score
 * higher; the shorter path wins a tie (the caller sorts).
 */
export function fuzzyPathScore(query: string, relPath: string): number | null {
  const needle = query.toLowerCase().replace(/\s+/g, '').replace(/\\/g, '/')
  if (!needle) return null
  const slash = relPath.lastIndexOf('/')
  const base = relPath.slice(slash + 1)
  const lowerPath = relPath.toLowerCase()
  let best: number | null = null
  const inBase = matchIn(needle, base, slash + 1)
  if (inBase) best = inBase.score + 15
  const inPath = matchIn(needle, relPath, 0)
  if (inPath && (best === null || inPath.score > best)) best = inPath.score
  if (best === null) return null
  if (lowerPath === needle || lowerPath.endsWith(`/${needle}`)) best += 60
  else if (base.toLowerCase().startsWith(needle)) best += 30
  else if (lowerPath.includes(needle)) best += 20
  return best
}

/** The best `limit` matches across roots: score, then shorter path, then name. */
export function rankMissionFiles(entries: ReadonlyArray<{ root: MissionFileRoot; rel: string }>, query: string, limit: number): MissionFileMatch[] {
  const scored: MissionFileMatch[] = []
  for (const { root, rel } of entries) {
    const score = fuzzyPathScore(query, rel)
    if (score === null) continue
    scored.push({ repositoryId: root.repositoryId, repositoryName: root.repositoryName, path: rel, worktree: root.worktree, score })
  }
  scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path) || a.repositoryName.localeCompare(b.repositoryName))
  return scored.slice(0, limit)
}

/** Search bound to one listing cache (one per router: nothing is shared between apps or tests). */
export function createMissionFileSearch(deps: { listEntries?: ListEntries; now?: () => number } = {}) {
  const listEntries: ListEntries = deps.listEntries ?? ((root, budget) => listAllEntries(root, budget))
  const now = deps.now ?? Date.now
  const listings = new Map<string, { at: number; value: Promise<{ files: string[]; truncated: boolean }> }>()

  const listing = (root: string) => {
    const key = path.resolve(root)
    const hit = listings.get(key)
    if (hit && now() - hit.at < FILE_LISTING_TTL_MS) return hit.value
    const value = listEntries(key, { maxEntries: MAX_ENTRIES_PER_ROOT, maxDurationMs: MAX_SCAN_MS })
      .then((scan) => ({ files: scan.entries.filter((entry) => !entry.isDir).map((entry) => entry.rel), truncated: scan.truncated }))
    value.catch(() => { if (listings.get(key)?.value === value) listings.delete(key) })
    listings.delete(key)
    listings.set(key, { at: now(), value })
    while (listings.size > MAX_CACHED_ROOTS) listings.delete(listings.keys().next().value as string)
    return value
  }

  return async function searchMissionFiles(roots: readonly MissionFileRoot[], query: string, limit: number): Promise<{ matches: MissionFileMatch[]; truncated: boolean; unavailable: string[] }> {
    const entries: Array<{ root: MissionFileRoot; rel: string }> = []
    const unavailable: string[] = []
    let truncated = false
    const scans = await Promise.allSettled(roots.map((root) => listing(root.path)))
    scans.forEach((scan, index) => {
      const root = roots[index]
      if (scan.status === 'rejected') { unavailable.push(root.repositoryName); return }
      if (scan.value.truncated) truncated = true
      for (const rel of scan.value.files) entries.push({ root, rel })
    })
    return { matches: rankMissionFiles(entries, query, limit), truncated, unavailable }
  }
}
