/** Why something of the cloud could not be done, in the words of `CloudErrorCode`. */
import type { CloudErrorCode, ComesWithMission } from '../domain/contract'
import { CloudRefusal, CloudUnreachable } from '../ports'

/** An action that could not be done, in a word the window and MCP can explain. */
export class CloudError extends Error { constructor(readonly code: CloudErrorCode, readonly detail = '', readonly details?: string[]) { super(detail || code); this.name = 'CloudError' } }
/** `comes`: all that would come now with that mission, or with that Spec, for the person to be asked again. Nothing of it was taken. */
export class MoreComes extends CloudError { constructor(readonly comes: readonly ComesWithMission[], computer: string) { super('more_comes', 'More comes with it than what was said.', computer ? [computer] : []) } }

const SAME_WORD: ReadonlySet<string> = new Set<CloudErrorCode>(['signed_out', 'not_invited', 'blocked', 'slow_down', 'letters_differ', 'only_key', 'no_recovery', 'wrong_recovery_code', 'recovery_damaged', 'profile_exists', 'too_many_profiles', 'too_many_orders', 'not_found', 'no_key'])
/** Null for what is not of the cloud, or nobody foresaw. */
export function refusalOf(error: unknown): { code: CloudErrorCode; detail: string; details?: string[] } | null {
  if (error instanceof CloudError) return { code: error.code, detail: error.detail, ...(error.details ? { details: error.details } : {}) }
  if (error instanceof CloudUnreachable) return { code: 'offline', detail: error.message }
  if (!(error instanceof CloudRefusal)) return null
  if (error.code === 'device_pending') return { code: 'waiting', detail: '' }
  if (error.code === 'not_offered') return { code: 'keys_unsupported', detail: '' }
  if (error.code === 'too_many_devices') return { code: 'too_many_phones', detail: '' }
  // Asked again, it finds the ones of now.
  if (error.code === 'keys_changed' || error.code === 'key_changed') return { code: 'keys_busy', detail: '' }
  return SAME_WORD.has(error.code) ? { code: error.code as CloudErrorCode, detail: '' } : { code: error.status >= 500 ? 'server' : 'refused', detail: error.code }
}
