/**
 * The order the person dragged the board's Specs into, kept per project in
 * localStorage. Best-effort: losing it is acceptable, crashing the board is not.
 */
export function loadSpecOrder(projectId: string | null): number[] | null {
  if (!projectId) return null
  try {
    const raw = localStorage.getItem(`specrails-desktop:spec-order:${projectId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch { return null }
}

export function saveSpecOrder(projectId: string | null, ids: number[] | null): void {
  if (!projectId) return
  // Runs inside setState updaters: an uncaught throw (quota exceeded, Safari
  // private mode) would crash the board's render.
  try {
    if (ids) localStorage.setItem(`specrails-desktop:spec-order:${projectId}`, JSON.stringify(ids))
    else localStorage.removeItem(`specrails-desktop:spec-order:${projectId}`)
  } catch { /* non-fatal */ }
}
