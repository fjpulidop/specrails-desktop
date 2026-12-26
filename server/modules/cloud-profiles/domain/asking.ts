/**
 * What can be asked of another computer about a Spec or a chain as their documents say they are now, and what goes in the order.
 * A computer reads its files and a phone the copy that it opened: both go by the same rules, and what they say was seen is the same text.
 */
import type { ComputerView } from './contract'
import { isLaunch, seenToDiscard, seenToHold, seenToLaunch, seenToStart, type OrderKind, type OrderSays } from './orders'

export type WhyNotAsked = 'notCompared' | 'older' | 'notAccepting' | 'noProject'
/** Why that computer would not do it, as far as is known here; null: it can be asked. `cloudProjectId`: the project it is about. */
export function whyNotAsked({ compared, there }: { compared?: boolean; there?: ComputerView['there'] }, cloudProjectId?: string): WhyNotAsked | null {
  return !compared ? 'notCompared' : !there ? 'older' : !there.accepts ? 'notAccepting' : cloudProjectId && !there.projects.includes(cloudProjectId) ? 'noProject' : null
}

/** A document of the project that it is about, by its name in it (`spec/15`, `rules`). */
export type ReadDocument<Content = unknown> = (local: string) => Content | undefined
/** The Specs that go with it: itself, or every one of the chain. */
export const specsIn = <Content>(item: string, read: ReadDocument<Content>): Content[] =>
  (item.startsWith('chain/') ? ((read(item) as { specs?: number[] } | null | undefined)?.specs ?? []).map(spec => `spec/${spec}`) : [item]).flatMap(spec => read(spec) ?? [])
/**
 * What says that the person was looking at what is there now, of what everybody can read by themselves. Null: only the computer that is at it says it
 * (`runtime/order-asks.ts`). `before`: as an earlier page of the phone writes it, which only a launch writes in another way.
 */
export function seenNow(kind: OrderKind, item: string, read: ReadDocument, before = false): string | null {
  switch (kind) {
    case 'spec.start': return seenToStart(read(item), read('rules'), before)
    case 'spec.discard': return seenToDiscard(read(item))
    case 'chain.launch': return seenToLaunch(read(item), specsIn(item, read), read('rules'), before)
    case 'chain.hold': return seenToHold(read(item))
    default: return null
  }
}

/** What the person decided, and what they were looking at (`seen`). */
export interface Asked { kind: OrderKind; item: string; seen?: string | null; change?: string; accept?: boolean; acceptFindings?: string[]; text?: string; /** On their way already, by their id. */ pictures?: Array<{ id: string; name: string }>; card?: string; answer?: number | 'dismiss'; engine?: { provider: string; model?: string; effort?: string } }
/**
 * What the order of each kind says, and nothing else of what came with it. `holder`: who has it now. `commands`: what is accepted where it is asked,
 * which only a computer can say. Anything that is missing or wrong is refused when the order is written (`writeOrder`).
 */
export function saysOf({ kind, item, seen, engine, ...asked }: Asked, { to, holder, commands }: { to: string; holder: string | null; commands?: string[] }): OrderSays {
  const own = { kind, item, seen }
  if (isLaunch(kind)) return { ...own, ...(engine ? { engine: { provider: engine.provider, ...(engine.model === undefined ? {} : { model: engine.model }), ...(engine.effort === undefined ? {} : { effort: engine.effort }) } } : {}), ...(holder && holder !== to ? { from: holder } : {}), ...(commands ? { commands } : {}) } as OrderSays
  switch (kind) {
    case 'spec.answer': return { ...own, change: asked.change, accept: asked.accept } as OrderSays
    case 'spec.deliver': return { ...own, acceptFindings: asked.acceptFindings ?? [] } as OrderSays
    case 'mission.send': return { ...own, text: asked.text, ...(asked.pictures?.length ? { pictures: asked.pictures } : {}) } as OrderSays
    case 'mission.card': return { ...own, card: asked.card, answer: asked.answer } as OrderSays
    case 'check': case 'mission.stop': return { kind, item } as OrderSays
    default: return own as OrderSays
  }
}
