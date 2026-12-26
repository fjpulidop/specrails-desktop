import { useEffect, useMemo, useReducer, useState, type RefObject } from 'react'
import { cardParts, isBlank, type CardPart } from '../../lib/intent-card'
import type { SpecRecord } from '../../lib/spec-record'

export type Fresh = 'new' | 'changed' | null
export interface FreshParts {
  /** Whether it appeared, or was reworded, since the person last saw it. */
  of: (part: string) => Fresh
  /** What it said when they last saw it, once somebody else has written something else in it. */
  before: (part: string) => string | undefined
  /** All that is new of these is what something they did has left: nobody else has touched it. */
  isOwn: (parts: readonly string[]) => boolean
  see: (part: string) => void
  seeAll: () => void
  /** They wrote these themselves. `left`: what that has left in others, that they have not read. */
  wrote: (parts: readonly CardPart[], left?: readonly CardPart[]) => void
}

/** What to say of several parts that are folded together. */
export function freshest(fresh: FreshParts, parts: readonly string[]): Fresh {
  const each = parts.map(fresh.of)
  return each.includes('changed') ? 'changed' : each.includes('new') ? 'new' : null
}

interface Seen { text: string; before?: string }
/** What the person has seen of each card, for as long as the window is open. `shown`: they have had it in front. `left`: what something they did left in it, as it left it. */
const cards = new Map<string, { shown: boolean; parts: Map<string, Seen>; left: Map<string, string> }>()
/** Tests start from nothing. */
export function resetFreshParts(): void { cards.clear() }

/** Whether the person can see the card: a card of a folded panel is there and out of sight. */
export function useInFront(root: RefObject<HTMLElement | null>): boolean {
  const [inFront, setInFront] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => setInFront(entries.some((entry) => entry.isIntersecting)))
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [root])
  return inFront
}

/** Of what comes after it, a line that went is a step of its plan now, or something it does: the ones that are left say what they said. */
const isLeftOf = (text: string, had: string): boolean => { const lines = had.split('\n'); return text.split('\n').every((line) => lines.includes(line)) }
/** Whether a part of a card appeared, or was reworded, since the person last had the card in front. Until they have, it is simply what it says. */
export function freshOf(card: string, [part, text]: CardPart): Fresh {
  const seen = cards.get(card)?.parts, known = seen?.get(part)
  if (!seen || known?.text === text || (known && part === 'later' && isLeftOf(text, known.text))) return null
  if (known) return 'changed'
  // The same words under another name are not new: the recommended answer they have read, now chosen.
  const family = part.slice(0, part.indexOf(':') + 1)
  return family && [...seen].some(([other, item]) => other.startsWith(family) && item.text === text) ? null : 'new'
}

/** What is new there is what something they did has left: nobody else has touched it. */
export const isLeftBy = (card: string, [part, text]: CardPart): boolean => cards.get(card)?.left.get(part) === text

/** `list`: what the card says now. `had`: what it said when they had it in front, before this window was open or somewhere else. */
function useFresh(card: string, list: readonly CardPart[], inFront: boolean, had?: readonly CardPart[]): FreshParts {
  const [, redraw] = useReducer((count: number) => count + 1, 0)
  if (had?.length && !cards.get(card)?.shown) cards.set(card, { shown: true, parts: new Map(had.map(([part, text]) => [part, { text }])), left: new Map() })
  if (list.length && !cards.get(card)?.shown) cards.set(card, { shown: inFront, parts: new Map(list.map(([part, text]) => [part, { text }])), left: new Map() })
  return useMemo(() => {
    const parts = new Map(list), known = (part: string): Seen | undefined => cards.get(card)?.parts.get(part)
    const note = (seen: readonly CardPart[], isTheirs = false): void => {
      for (const [part, text] of seen) {
        const had = known(part)
        if (had?.text !== text) cards.get(card)?.parts.set(part, { text, ...(had && !isTheirs ? { before: had.text } : {}) })
      }
      redraw()
    }
    const of = (part: string): Fresh => { const text = parts.get(part); return text === undefined ? null : freshOf(card, [part, text]) }
    return {
      of,
      isOwn: (names) => { const are = names.filter(of); return are.length > 0 && are.every((part) => isLeftBy(card, [part, parts.get(part)!])) },
      before: (part) => { const had = known(part); return had && parts.has(part) && had.text !== parts.get(part) ? had.text : had?.before },
      see: (part) => note(list.filter(([name]) => name === part)),
      seeAll: () => note(list),
      wrote: (seen, left = []) => { for (const [part, text] of left) cards.get(card)?.left.set(part, text); note(seen, true) },
    }
  }, [card, list])
}

/** What is new on the card of an Intent. While nobody has written anything in it, there is nothing to have had in front. `had`: the Intent as they had it when they said yes to it, somewhere else or before the app was closed. */
export function useFreshParts(card: string, record: SpecRecord, inFront: boolean, had?: SpecRecord): FreshParts {
  return useFresh(card, useMemo(() => isBlank(record) ? [] : cardParts(record), [record]), inFront, useMemo(() => had && cardParts(had), [had]))
}

const ORDER = 'order'
/** The same of the order of a plan: which steps came to it, or go before or after another one now. `put`: they have put them so themselves. */
export function useFreshOrder(plan: string, steps: readonly number[], inFront: boolean): Pick<FreshParts, 'seeAll'> & { of: (step: number) => Fresh; put: (steps: readonly number[]) => void } {
  const order = steps.join(' ')
  const fresh = useFresh(plan, useMemo((): CardPart[] => [[ORDER, order]], [order]), inFront)
  const had = fresh.of(ORDER) ? fresh.before(ORDER)!.split(' ').map(Number) : steps
  /** Its place among the steps that are in both. */
  const place = (step: number, order: readonly number[], other: readonly number[]): number => order.filter((id) => other.includes(id)).indexOf(step)
  return {
    of: (step) => !had.includes(step) ? 'new' : place(step, steps, had) === place(step, had, steps) ? null : 'changed',
    put: (next) => fresh.wrote([[ORDER, next.join(' ')]]),
    seeAll: fresh.seeAll,
  }
}
