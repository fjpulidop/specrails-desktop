// What the person pressed on an Intent, or on a plan of several, and has not happened yet. Specrails holds a yes while what
// it is about is read, so that it is the same one here, on their phone and in words. This window holds it only for what
// Specrails cannot know: what they are still writing here, and what stands in its way until they settle it. One for each,
// and for the window, so that it goes on while they look at something else. No React here.

import { marksSomethingNew, saysLess, saysTheSame, type CardSays } from './intent-card'
import type { AgreeNeeds } from './spec-record-api'
import type { AgreedNext, IntentStage, PlanView, SpecMode } from './spec-record'

/** What one yes agrees to: an Intent, by its number, or a whole plan, by the name of its chain. */
export type AgreedId = number | string

/** One press of the gesture. */
export interface Press {
  /** Its name, the same however many times it is sent. Given again after it was taken back, it is another one. */
  press: string
  then: AgreedNext
  /** What the card said when they gave it, and what they have written since. */
  seen: CardSays
  /** The card where they gave it, by its own mark. */
  by: string
  /** They have decided what had to be decided before it can start. */
  decided?: true
}
export const newPress = (): string => crypto.randomUUID()

/** Not sent: it does not say what they had in front. `less`: something was taken out of it, and nothing on the card is new that could tell them. */
export interface ChangedMeanwhile { state: 'changed'; at: number; less?: true }
export type Agreement =
  /** To be sent as soon as what they are writing is part of it, if it still says what they had `seen`. */
  | ({ state: 'kept' } & Press)
  | ({ state: 'sending' } & Press)
  /** Specrails has it, and goes on with it by itself once it is read. */
  | ({ state: 'left' } & Press)
  | ChangedMeanwhile
  /** Not saved: reading it left something it would still change. The same press again goes on without it. */
  | { state: 'marks'; at: number }
  /** Not sent: a change of theirs that was to go with it could not be written. */
  | { state: 'unwritten'; at: number }
  /** Something has to be decided before it can start. `seen`: what they agreed to, whatever changes while they decide. */
  | ({ state: 'decide'; needs: AgreeNeeds } & Omit<Press, 'press' | 'decided'>)

/** What stands of a press for whoever shows it. `held`: Specrails has one that they did not give in this window. `asks`: it waits for them to answer, too. */
export type Pressed = Agreement | { state: 'held'; then: AgreedNext; asks?: true }
/** Nothing waits any more: it says what came of a press, until the next one. */
const isOver = (own: Agreement): boolean => own.state === 'changed' || own.state === 'marks' || own.state === 'unwritten'
/** This window's own, or else the one that Specrails holds. */
export const pressedOn = (own: Agreement | null, held: { then: AgreedNext; asks?: true } | null | undefined): Pressed | null => held && (!own || isOver(own)) ? { state: 'held', then: held.then, ...(held.asks ? { asks: true } : {}) } : own
/** Nobody has read it, or it has changed since: a yes to it waits for that. */
export const isToBeRead = (stage: IntentStage | undefined): boolean => stage === 'checking' || stage === 'unread' || stage === 'failed'
/** It waits for something, and they can still take it back. */
export const isWaiting = (pressed: Pressed | null): pressed is Extract<Pressed, { state: 'kept' | 'left' | 'held' }> => pressed?.state === 'kept' || pressed?.state === 'left' || pressed?.state === 'held'

/** Where what they agreed to went on, when it was started. */
export interface Started { mode: SpecMode; conversationId?: string }
type Listener = (projectId: string, id: AgreedId) => void
type Done = (projectId: string, specId: number, started: Started | undefined) => void
const held = new Map<string, { projectId: string; id: AgreedId; agreement: Agreement }>()
const listeners = new Set<Listener>(), waiting = new Set<Done>()
const keyOf = (projectId: string, id: AgreedId): string => `${projectId}:${id}`
const tell = (projectId: string, id: AgreedId): void => { for (const listener of [...listeners]) listener(projectId, id) }

/** How many of something each has now. `begin` counts one more, until what it returns is called. `onTurn`: from none to one, and back. */
function counter(onTurn?: Listener) {
  const counts = new Map<string, number>()
  const add = (projectId: string, id: AgreedId, by: 1 | -1): void => {
    const key = keyOf(projectId, id), before = counts.get(key) ?? 0, now = Math.max(0, before + by)
    if (now) counts.set(key, now); else counts.delete(key)
    if (!before !== !now) onTurn?.(projectId, id)
  }
  return {
    any: (projectId: string, id: AgreedId): boolean => counts.has(keyOf(projectId, id)),
    begin(projectId: string, id: AgreedId): () => void {
      let ended = false
      add(projectId, id, 1)
      return () => { if (!ended) { ended = true; add(projectId, id, -1) } }
    },
    reset: () => counts.clear(),
  }
}
/** Changes of the person, from the first key until they are written: they are part of what they agree to, so what they pressed waits for them. */
const changes = counter(tell)
/** The surfaces where they can see its card now. */
const surfaces = counter()
/** The cards there are, by their own mark. */
const cards = new Set<string>()
/** What they had seen when they went to decide something apart, until what they were writing by then is part of it. `seen` null: some of it could not be written. */
const apart = new Map<string, Set<{ seen: CardSays | null }>>()
/** The last thing that is being done to each. */
const turns = new Map<string, Promise<unknown>>()

export const agreementStore = {
  read(projectId: string, id: AgreedId): Agreement | null { return held.get(keyOf(projectId, id))?.agreement ?? null },
  all(): Array<{ projectId: string; id: AgreedId; agreement: Agreement }> { return [...held.values()] },
  set(projectId: string, id: AgreedId, agreement: Agreement | null): void {
    if (agreement) held.set(keyOf(projectId, id), { projectId, id, agreement })
    else if (!held.delete(keyOf(projectId, id))) return
    tell(projectId, id)
  },
  /** Hears of a press, and of when they begin to change what it is about and when all of that is written. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** An Intent was agreed to: whoever has the Spec on the screen hears where it went on. */
  tellDone(projectId: string, specId: number, started: Started | undefined): void { for (const done of [...waiting]) done(projectId, specId, started) },
  onDone(done: Done): () => void {
    waiting.add(done)
    return () => { waiting.delete(done) }
  },
  beginChange: changes.begin,
  isChanging: changes.any,
  /** Something of theirs is part of it now: also of what they agree to, wherever that waits here. */
  theyWrote(projectId: string, id: AgreedId, add: (seen: CardSays) => CardSays): void {
    const own = agreementStore.read(projectId, id)
    if (own && 'seen' in own) agreementStore.set(projectId, id, { ...own, seen: add(own.seen) })
    for (const holder of apart.get(keyOf(projectId, id)) ?? []) if (holder.seen) holder.seen = add(holder.seen)
  },
  /** Something of theirs could not be written: what they pressed does not go on without it. */
  notWritten(projectId: string, id: AgreedId): void {
    if (agreementStore.read(projectId, id)?.state === 'kept') agreementStore.set(projectId, id, { state: 'unwritten', at: Date.now() })
    for (const holder of apart.get(keyOf(projectId, id)) ?? []) holder.seen = null
  },
  /** What they had `seen`, with what they are writing by now once that is part of it. Null: some of it could not be written. */
  async withWhatTheyWrite(projectId: string, id: AgreedId, seen: CardSays): Promise<CardSays | null> {
    if (!changes.any(projectId, id)) return seen
    const key = keyOf(projectId, id), holder: { seen: CardSays | null } = { seen }, all = apart.get(key) ?? new Set()
    apart.set(key, all.add(holder))
    await new Promise<void>((resolve) => { const stop = agreementStore.subscribe(() => { if (!changes.any(projectId, id)) { stop(); resolve() } }) })
    all.delete(holder)
    if (!all.size) apart.delete(key)
    return holder.seen
  },
  /** What is done to it goes one after another, in the order they did it: what they change, their yes, and taking it back. */
  inTurn<T>(projectId: string, id: AgreedId, work: () => Promise<T>): Promise<T> {
    const key = keyOf(projectId, id), mine = (turns.get(key) ?? Promise.resolve()).then(work, work)
    turns.set(key, mine)
    const end = (): void => { if (turns.get(key) === mine) turns.delete(key) }
    mine.then(end, end)
    return mine
  },
  show: surfaces.begin,
  isInFront: surfaces.any,
  /** There is one more card, that answers by its own mark for what is pressed on it. */
  open(card: string): () => void {
    cards.add(card)
    return () => { cards.delete(card) }
  },
  /** Whether what came of a press is for this card to go on with: they gave it there, or that one is gone and this is the one they have in front. */
  isFor: (card: string, by: string, inFront: boolean): boolean => by === card || (inFront && !cards.has(by)),
  /** Tests start from nothing. */
  reset(): void { held.clear(); changes.reset(); surfaces.reset(); cards.clear(); apart.clear(); turns.clear() },
}

/** Something that can be agreed to: how it stands, and what its card says. `walks`: the whole Auto Check is at it, up to the save. */
export interface Agreeable { view: PlanView; says: CardSays; walks: boolean }
/** What stands of a press on what they had `seen`, when it says something else `now`. */
export const changedMeanwhile = (seen: CardSays, now: Agreeable | null): ChangedMeanwhile => ({ state: 'changed', at: Date.now(), ...(now && saysLess(now.says, seen) ? { less: true } : {}) })
/**
 * What to do with a press, now that what it was about stands like this. `ask`: something of it is theirs to say first.
 * `marks`: reading it left something they have not seen. `now`: null when there is nothing left to agree to. One that
 * nobody has read, or that is being read, is sent as it is: Specrails goes on with it when it has been read.
 */
export function whatNow({ seen, then }: Pick<Press, 'seen' | 'then'>, now: Agreeable | null): 'wait' | 'send' | 'changed' | 'ask' | 'marks' | 'drop' {
  if (!now) return 'drop'
  if (now.walks) return 'wait'
  if (!saysTheSame(now.says, seen)) return 'changed'
  // Built with them, a plan starts with its first step: what a later one asks waits for its turn.
  const { stage } = then === 'live' && now.view.first ? now.view.first : now.view
  if (stage === 'asks' || stage === 'incomplete') return 'ask'
  // While it is being read, what is marked is still being settled.
  return now.view.stage !== 'checking' && marksSomethingNew(now.says, seen) ? 'marks' : 'send'
}
