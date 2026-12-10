/**
 * The one controller of this server process, bound at the composition root.
 * Project-scoped code (startup recovery) reaches it here; it holds no project data.
 * Unbound (unit tests, a server that never wired it), every request is a no-op.
 */
import type { PowerController } from './application'

let controller: PowerController | null = null

export function setPowerController(next: PowerController | null): void {
  controller = next
}

export function getPowerController(): PowerController | null {
  return controller
}

/** Hold the assertion under `key` until the returned function is called; a no-op when unbound. */
export function holdAwake(key: string): () => void {
  try { return controller?.hold(key) ?? (() => {}) } catch { return () => {} }
}
