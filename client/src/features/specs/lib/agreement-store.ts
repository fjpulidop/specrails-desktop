// What the person pressed on an Intent, or on a plan of several, and has not happened yet: kept until what they typed is
// written and Auto Check has read it, or until they settle what stands in the way. One for each, and window, so that it
// goes on while they look at something else. No React here.

import { marksSomethingNew, saysLess, saysTheSame, type CardSays } from './intent-card'
import type { AgreeAnswer, AgreeNeeds } from './spec-record-api'
import type { AgreedNext, IntentView } from './spec-record'

/** What one yes agrees to: an Intent, by its number, or a whole plan, by the name of its chain. */
export type AgreedId = number | string

/** Not sent: it does not say what they had in front. `less`: something was taken out of it, and nothing on the card is new that could tell them. */
export interface ChangedMeanwhile { state: 'changed'; at: number; less?: true }
export type Agreement =
  /** To be sent as soon as it can be, if it still says what they had `seen`. */
  | { state: 'kept'; then: AgreedNext; seen: CardSays }
  | { state: 'sending'; then: AgreedNext }
  | ChangedMeanwhile
  /** Not saved: reading it left something it would still change. The same press again goes on without it. */
  | { state: 'marks'; at: number }
  /** Something has to be decided before it can start. `seen`: what they agreed to, whatever changes while they decide. */
  | { state: 'decide'; then: AgreedNext; seen: CardSays; needs: AgreeNeeds }

/** What stands of a press for whoever shows it. `held`: Specrails has it itself, because they gave it on their phone or in words. */
export type Pressed = Agreement | { state: 'held'; then: AgreedNext }
/** This window's own, or else the one that Specrails holds. */
export const pressedOn = (own: Agreement | null, held: { then: AgreedNext } | null | undefined): Pressed | null => own ?? (held ? { state: 'held', then: held.then } : null)

type Listener = (projectId: string, id: AgreedId) => void
type Done = (projectId: string, specId: number, answer: AgreeAnswer) => void
const held = new Map<string, { projectId: string; id: AgreedId; agreement: Agreement }>()
const listeners = new Set<Listener>(), waiting = new Set<Done>()
const keyOf = (projectId: string, id: AgreedId): string => `${projectId}:${id}`
const tell = (projectId: string, id: AgreedId): void => { for (const listener of [...listeners]) listener(projectId, id) }

/** How many of something each has now. `begin` counts one more, until what it returns is called. */
function counter(onNone?: Listener) {
  const counts = new Map<string, number>()
  return {
    any: (projectId: string, id: AgreedId): boolean => (counts.get(keyOf(projectId, id)) ?? 0) > 0,
    begin(projectId: string, id: AgreedId): () => void {
      const key = keyOf(projectId, id)
      let ended = false
      counts.set(key, (counts.get(key) ?? 0) + 1)
      return () => {
        if (ended) return
        ended = true
        const left = (counts.get(key) ?? 1) - 1
        if (left > 0) { counts.set(key, left); return }
        counts.delete(key)
        onNone?.(projectId, id)
      }
    },
    reset: () => counts.clear(),
  }
}
/** Changes of the person on their way to it: they are part of what they agree to, so what they pressed waits for them. */
const changes = counter(tell)
/** The surfaces where they can see its card now. */
const surfaces = counter()

export const agreementStore = {
  read(projectId: string, id: AgreedId): Agreement | null { return held.get(keyOf(projectId, id))?.agreement ?? null },
  all(): Array<{ projectId: string; id: AgreedId; agreement: Agreement }> { return [...held.values()] },
  set(projectId: string, id: AgreedId, agreement: Agreement | null): void {
    if (agreement) held.set(keyOf(projectId, id), { projectId, id, agreement })
    else if (!held.delete(keyOf(projectId, id))) return
    tell(projectId, id)
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** An Intent was agreed to: whoever has the Spec on the screen hears what came of it. */
  tellDone(projectId: string, specId: number, answer: AgreeAnswer): void { for (const done of [...waiting]) done(projectId, specId, answer) },
  onDone(done: Done): () => void {
    waiting.add(done)
    return () => { waiting.delete(done) }
  },
  beginChange: changes.begin,
  isChanging: changes.any,
  show: surfaces.begin,
  isInFront: surfaces.any,
  /** Tests start from nothing. */
  reset(): void { held.clear(); changes.reset(); surfaces.reset() },
}

/** Something that can be agreed to: how it stands, and what its card says. */
export interface Agreeable { view: IntentView; says: CardSays }
/** What stands of a press on what they had `seen`, when it says something else `now`. */
export const changedMeanwhile = (seen: CardSays, now: Agreeable | null): ChangedMeanwhile => ({ state: 'changed', at: Date.now(), ...(now && saysLess(now.says, seen) ? { less: true } : {}) })
/** What to do with a press that was kept, now that it stands like this. `ask`: something of it is theirs to say first. `marks`: reading it left something they have not seen. `now`: null when there is nothing left to agree to. */
export function whatNow(kept: Extract<Agreement, { state: 'kept' }>, now: Agreeable | null): 'wait' | 'send' | 'changed' | 'ask' | 'marks' | 'drop' {
  if (!now) return 'drop'
  if (now.view.stage === 'checking') return 'wait'
  if (!saysTheSame(now.says, kept.seen)) return 'changed'
  if (now.view.stage === 'asks' || now.view.stage === 'incomplete') return 'ask'
  return marksSomethingNew(now.says, kept.seen) ? 'marks' : 'send'
}
