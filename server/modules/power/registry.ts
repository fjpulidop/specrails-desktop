/**
 * The one controller of this server process, bound at the composition root.
 * Project-scoped code reaches it here; it holds no project data.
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
