/**
 * The yeses that were given while the Intent was still being read, and wait here for that to end (`agree-service.ts`).
 * Whoever shows a Spec or a chain says what follows, and the person can take it back. They are lost when Specrails closes.
 */
import type { Buildable } from '../../specs/domain/spec-ownership'
import type { AgreedNext } from '../../specs/domain/spec-record'
import type { SpecRecordsEnv } from '../../specs/runtime/spec-records'

export interface KeptAgreement {
  then: AgreedNext
  /** When they gave it. */
  at: string
  /** Nothing of it is looked at any more. */
  stop: () => void
  /** Tells whoever shows it that nothing waits for it. */
  moved: () => void
}
const waiting = new Map<string, KeptAgreement>()
export const agreementKey = (env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable): string => `${env.ticketStorePath}\n${'spec' in item ? item.spec : item.chain}`

/** The last one counts: it takes the place of any other. */
export function keepAgreement(env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable, kept: KeptAgreement): void {
  const key = agreementKey(env, item)
  waiting.get(key)?.stop()
  waiting.set(key, kept)
}
export const isKept = (env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable, kept: KeptAgreement): boolean => waiting.get(agreementKey(env, item)) === kept
/** It waits no longer: it goes on, or no longer holds. */
export function endKept(env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable, kept: KeptAgreement): void {
  if (isKept(env, item, kept)) waiting.delete(agreementKey(env, item))
  kept.stop()
}
/** What follows as soon as it is read, when a yes waits for that here. */
export function keptAgreement(env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable): { then: AgreedNext } | null {
  const kept = waiting.get(agreementKey(env, item))
  return kept ? { then: kept.then } : null
}
export const keptSince = (env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable): string | undefined => waiting.get(agreementKey(env, item))?.at
/** Takes back a yes that waits. False: none did. */
export function dropKept(env: Pick<SpecRecordsEnv, 'ticketStorePath'>, item: Buildable): boolean {
  const kept = waiting.get(agreementKey(env, item))
  if (!kept) return false
  endKept(env, item, kept)
  kept.moved()
  return true
}
