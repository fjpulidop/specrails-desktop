/**
 * The yeses that were given while the Intent was still being read, and wait here for that to end (`agree-service.ts`).
 * Whoever shows a Spec or a chain says what follows, and the person can take it back. Each one is written down for as long
 * as it waits: if Specrails closes before that, it goes on with it on opening.
 *
 * One that holds no more stays written down too, with what they had in front when they gave it: whoever shows it says what
 * became of it, also after Specrails was closed, until they give it again or change something of it themselves.
 */
import { isSameItem, type Buildable } from '../../specs/domain/spec-ownership'
import type { KeptYes, LapsedYes, SpecRecord } from '../../specs/domain/spec-record'
import type { SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { readNotes, writeNotes } from './spec-workspace'

type Where = Pick<SpecRecordsEnv, 'ticketStorePath'>
type Home = Where & Pick<SpecRecordsEnv, 'projectHome'>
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
export function endKept(env: Home, item: Buildable, kept: KeptAgreement): void {
  if (isKept(env, item, kept)) {
    waiting.delete(agreementKey(env, item))
    try { noteAgreement(env.projectHome, item, null) } catch (error) { console.error('[harness] a yes that waits no longer could not be crossed out:', error) }
  }
  kept.stop()
}
/** What follows as soon as it is read, when a yes waits for that here. */
export function keptAgreement(env: Where, item: Buildable): KeptYes | null {
  const kept = waiting.get(agreementKey(env, item))
  return kept ? { then: kept.then, ...(kept.again ? { why: kept.why, again: kept.again } : {}), ...(kept.asks ? { asks: true as const } : {}) } : null
}
export const keptSince = (env: Where, item: Buildable): string | undefined => waiting.get(agreementKey(env, item))?.at
/** Takes back a yes that waits. False: none did. */
export function dropKept(env: Home, item: Buildable): boolean {
  const kept = waiting.get(agreementKey(env, item))
  if (!kept) return false
  endKept(env, item, kept)
  kept.moved()
  return true
}

// ── The ones that hold no more ──────────────────────────────────────────────────────────────

/** `had`: the Intents of it as they had them in front when they gave it. */
export interface LapsedNote { item: Buildable; lapsed: LapsedYes; had: SpecRecord[] }
const lapsed = new Map<string, LapsedNote>()

/** It is told from now on, and once Specrails is opened again. */
export function noteLapsed(env: Home, note: LapsedNote, isWritten = false): void {
  lapsed.set(agreementKey(env, note.item), note)
  if (!isWritten) noteAgreement(env.projectHome, note.item, note)
}
const lapsedHere = (env: Where): LapsedNote[] => [...lapsed].flatMap(([key, note]) => key.startsWith(`${env.ticketStorePath}\n`) ? [note] : [])
/** An Intent as they had it in front when they gave a yes that holds no more, to it alone or with its plan. */
export const hadInFront = (env: Where, id: number): SpecRecord | undefined => lapsedHere(env).flatMap(({ had }) => had).find(record => record.id === id)
/** They have said or done something else about these Specs since: there is nothing to tell of the yes that did not hold. */
export function forgetLapsed(env: Home, specs: readonly number[]): void {
  for (const { item, had } of lapsedHere(env)) {
    if (!had.some(({ id }) => specs.includes(id))) continue
    lapsed.delete(agreementKey(env, item))
    // Another one of theirs may have taken its place there.
    if (!waiting.has(agreementKey(env, item))) noteAgreement(env.projectHome, item, null)
  }
}
/** What stands of their last yes to it, for whoever shows it: it waits, or it holds no more. */
export function yesOn(env: Where, item: Buildable): { kept: KeptYes | null; lapsed: LapsedYes | null } {
  const kept = keptAgreement(env, item)
  return { kept, lapsed: kept ? null : lapsed.get(agreementKey(env, item))?.lapsed ?? null }
}

/** Nothing moves it on but them: no yes of theirs stands, or it waits for an answer of theirs (`isAsked`) or for a session that only they can open. */
export const waitsForThem = (kept: KeptYes | null, isAsked: boolean): boolean => !kept || kept.why === 'signin' || (!!kept.asks && isAsked)

// ── Written down ────────────────────────────────────────────────────────────────────────────

const NOTES = 'kept-agreements'
export const notedAgreements = <T extends { item: Buildable }>(projectHome: string): T[] => readNotes<T>(projectHome, NOTES).filter(note => note?.item)
/** `note` null: that one waits no longer. */
export function noteAgreement<T extends { item: Buildable }>(projectHome: string, item: Buildable, note: T | null): void {
  const all = notedAgreements<T>(projectHome), others = all.filter(other => !isSameItem(other.item, item))
  if (note || others.length < all.length) writeNotes(projectHome, NOTES, note ? [...others, note] : others)
}
