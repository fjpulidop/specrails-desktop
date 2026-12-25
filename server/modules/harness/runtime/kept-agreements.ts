/**
 * The yeses that were given while the Intent was still being read, and wait here for that to end (`agree-service.ts`).
 * Whoever shows a Spec or a chain says what follows, and the person can take it back. Each one is written down for as long
 * as it waits: if Specrails closes before that, it goes on with it on opening.
 */
import { isSameItem, type Buildable } from '../../specs/domain/spec-ownership'
import type { KeptYes } from '../../specs/domain/spec-record'
import type { SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { readNotes, writeNotes } from './spec-workspace'

type Where = Pick<SpecRecordsEnv, 'ticketStorePath'>
export interface KeptAgreement extends KeptYes {
  /** When they gave it. */
  at: string
  /** Nothing of it is looked at any more. */
  stop: () => void
  /** Tells whoever shows it that nothing waits for it. */
  moved: () => void
}
const waiting = new Map<string, KeptAgreement>()
export const agreementKey = (env: Where, item: Buildable): string => `${env.ticketStorePath}\n${'spec' in item ? item.spec : item.chain}`

/** The last one counts: it takes the place of any other. */
export function keepAgreement(env: Where, item: Buildable, kept: KeptAgreement): void {
  const key = agreementKey(env, item)
  waiting.get(key)?.stop()
  waiting.set(key, kept)
}
export const isKept = (env: Where, item: Buildable, kept: KeptAgreement): boolean => waiting.get(agreementKey(env, item)) === kept
/** It waits no longer: it goes on, or no longer holds. */
export function endKept(env: Where & Pick<SpecRecordsEnv, 'projectHome'>, item: Buildable, kept: KeptAgreement): void {
  if (isKept(env, item, kept)) {
    waiting.delete(agreementKey(env, item))
    try { noteAgreement(env.projectHome, item, null) } catch (error) { console.error('[harness] a yes that waits no longer could not be crossed out:', error) }
  }
  kept.stop()
}
/** What follows as soon as it is read, when a yes waits for that here. */
export function keptAgreement(env: Where, item: Buildable): KeptYes | null {
  const kept = waiting.get(agreementKey(env, item))
  return kept ? { then: kept.then, ...(kept.again ? { why: kept.why, again: kept.again } : {}) } : null
}
export const keptSince = (env: Where, item: Buildable): string | undefined => waiting.get(agreementKey(env, item))?.at
/** Takes back a yes that waits. False: none did. */
export function dropKept(env: Where & Pick<SpecRecordsEnv, 'projectHome'>, item: Buildable): boolean {
  const kept = waiting.get(agreementKey(env, item))
  if (!kept) return false
  endKept(env, item, kept)
  kept.moved()
  return true
}

// ── Written down ────────────────────────────────────────────────────────────────────────────

const NOTES = 'kept-agreements'
export const notedAgreements = <T extends { item: Buildable }>(projectHome: string): T[] => readNotes<T>(projectHome, NOTES).filter(note => note?.item)
/** `note` null: that one waits no longer. */
export function noteAgreement<T extends { item: Buildable }>(projectHome: string, item: Buildable, note: T | null): void {
  const all = notedAgreements<T>(projectHome), others = all.filter(other => !isSameItem(other.item, item))
  if (note || others.length < all.length) writeNotes(projectHome, NOTES, note ? [...others, note] : others)
}
