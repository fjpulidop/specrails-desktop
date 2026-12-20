/**
 * Per-machine mission chat preferences in localStorage: favourite missions,
 * and the mission list's archive scope.
 * Storage is optional: every read and write tolerates its absence.
 */
import type { ArchiveScope } from './agent-api'

/** Where favorites lived before they moved to the server (read once, to migrate them). */
export const FAVORITE_CONVERSATIONS_KEY = 'specrails-desktop:favorite-agent-conversations'

export function loadFavoriteConversationIds(): Set<string> {
  try {
    const raw = localStorage.getItem(FAVORITE_CONVERSATIONS_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set()
  } catch {
    return new Set()
  }
}


export const ARCHIVE_SCOPE_KEY = 'specrails-desktop:missionArchiveScope'

export function loadArchiveScope(): ArchiveScope {
  try {
    const scope = localStorage.getItem(ARCHIVE_SCOPE_KEY)
    return scope === 'archived' || scope === 'all' ? scope : 'active'
  } catch { return 'active' }
}
