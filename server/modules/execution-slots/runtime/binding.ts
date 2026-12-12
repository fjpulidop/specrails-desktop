/**
 * The one execution-slots service of this server, bound at startup (like the
 * run admission). Spawn paths that only hold a project's connection reach it
 * here; without a bound service (tests, a Core without `slots`) every helper
 * returns its input unchanged.
 */
import type { ExecutionSlotsService, SlotEnvOptions } from './service'

let bound: ExecutionSlotsService | null = null

export function bindExecutionSlots(next: ExecutionSlotsService | null): void {
  if (bound && bound !== next) bound.dispose()
  bound = next
}

export function executionSlots(): ExecutionSlotsService | null {
  return bound
}

/** `env` plus the project's slot environment, when its Core supports slots and it declares classes. */
export function applyExecutionSlotEnv(db: unknown, env: NodeJS.ProcessEnv, options?: SlotEnvOptions): NodeJS.ProcessEnv {
  if (!bound) return env
  try { return bound.envFor(db, env, options) } catch { return env }
}

/** The same, for a Core session host started for a project scope (slug). */
export function applyExecutionSlotEnvForScope(slug: string, env: NodeJS.ProcessEnv, options?: SlotEnvOptions): NodeJS.ProcessEnv {
  if (!bound) return env
  try { return bound.envForScope(slug, env, options) } catch { return env }
}
