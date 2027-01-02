// Per-project persistence for the SpecsBoard filter bar (labels). Mirrors the spec-sort / specs-view-tier helpers: one
// localStorage key per project so a project switch — and an app
// close/reopen — restores the exact filter the user left active.

export interface SpecFilters {
  /** Active label filter (OR-match). Empty set = no label filter. */
  labels: Set<string>
}

const KEY = (projectId: string) => `specrails-desktop:spec-filters:${projectId}`

/** True when no filter is active (board shows every spec). */
export function isEmptySpecFilters(f: SpecFilters): boolean {
  return f.labels.size === 0
}

function emptyFilters(): SpecFilters {
  return { labels: new Set<string>() }
}

export function loadSpecFilters(projectId: string | null): SpecFilters {
  if (!projectId) return emptyFilters()
  try {
    const raw = localStorage.getItem(KEY(projectId))
    if (!raw) return emptyFilters()
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      return emptyFilters()
    }
    const obj = parsed as Record<string, unknown>
    const labels = Array.isArray(obj.labels)
      ? new Set(obj.labels.filter((l): l is string => typeof l === 'string'))
      : new Set<string>()
    return { labels }
  } catch {
    // Malformed JSON / private mode / quota — fail to "no filter".
    return emptyFilters()
  }
}

export function saveSpecFilters(projectId: string | null, filters: SpecFilters): void {
  if (!projectId) return
  try {
    // Keep storage tidy: clearing every filter removes the key entirely so a
    // stale "no filter" blob never lingers.
    if (isEmptySpecFilters(filters)) {
      localStorage.removeItem(KEY(projectId))
      return
    }
    localStorage.setItem(
      KEY(projectId),
      JSON.stringify({ labels: [...filters.labels] }),
    )
  } catch {
    /* private mode / quota — best-effort */
  }
}
