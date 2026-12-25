/**
 * What is new for the person: what waits for them, while it does, and what happened in the last day. It is found with the very rule that
 * the computers tell the phones by (`notice-rule.ts`), and it is there whether this phone has notices or not. On an iPhone a tap may only
 * bring the page to the front, and nobody knows which notice it was: the app says what the person has not seen yet.
 *
 * What was seen is for the app to say. It stays in this browser by the key of each thing: no title, and nothing that anybody wrote.
 */
import { z } from 'zod'
import { parseDocumentName, type Json } from '../../../server/modules/cloud-profiles/domain/contract'
import { addressOf, factsIn, isWaiting, timeOf, type Fact, type NoticeReading } from '../../../server/modules/cloud-profiles/domain/notice-rule'
import { titleIn } from '../../../server/modules/cloud-profiles/runtime/documents'
import { isAppAuthored } from '../../../server/modules/missions/runtime/person-messages'
import type { SpecRecord } from '../../../server/modules/specs/domain/spec-record'
import type { Held } from './copy'
import type { Desk } from './desk/desk'
import type { DeskProject } from './desk/projects'
import type { Keep, KeptNews } from './keep'

const DAY_MS = 24 * 3_600_000
/** Of what happened, for how long it is told, and how many things at most. */
const NEWS_LAST_MS = DAY_MS, MOST = 30
/** What was seen and is not there may come back the same: a card while its agent works, or a whole profile while its key changes. */
const REMEMBERED_MS = 7 * DAY_MS

export interface News {
  /** What it is, and of what. The same thing always has the same one, and another failure of the same Spec has another. */
  key: string
  kind: Fact['kind']
  /** When it happened, or since when it waits. Null: its document does not say. */
  at: string | null
  /** The project, by the id that the app knows it by. */
  project: string
  projectName: string
  place: 'mission' | 'spec' | 'chain'
  /** Of a Spec, its number. Of a chain, `K1`. */
  id: string
  title: string
  seen: boolean
}
type Thing = Omit<News, 'seen'>

/** A phone is no computer, so nothing is asked by it, and it does not know that a turn was cut: what the agent had said by then passes for its answer. */
const READING: NoticeReading = { here: '', spec: () => null, isChained: () => false, isAutomatic: ({ content, refs }) => isAppAuthored(content, refs), isCut: () => false }
/** What a mission has to tell. It is found when its record is opened, because its messages do not stay in memory (`copy.ts`). */
export const factsOfMission = (name: string, content: Json): Fact[] => factsIn(name, content, READING)

/** Of what goes on, the rule does not say since when. */
function momentOf({ fact, kind, at }: Fact, { content, lastAt }: Held): string | null {
  const { amendments, updatedAt } = ((content as { record?: Partial<SpecRecord> }).record ?? {})
  const said = kind === 'waits_card' ? lastAt : kind === 'waits_delivery' ? updatedAt : amendments?.find(({ id }) => fact === `amendment:${id}`)?.at, moment = at ?? (said ? timeOf(said) : NaN)
  return Number.isFinite(moment) ? new Date(moment).toISOString() : null
}
const newestFirst = (one: Thing, other: Thing): number => one.at === other.at ? one.key < other.key ? -1 : 1 : one.at === null ? -1 : other.at === null ? 1 : one.at < other.at ? 1 : -1
/** When there are too many, the oldest that was seen is left out first: what waits may wait for months. Of what was not, what only happened is left out before what waits. */
function shortened(things: Thing[], isSeen: (key: string) => boolean): Thing[] {
  const sorted = things.sort(newestFirst), unseen = sorted.filter(({ key }) => !isSeen(key)), first = new Set([...new Set([...unseen.filter(isWaiting), ...unseen, ...sorted])].slice(0, MOST))
  return sorted.filter(thing => first.has(thing))
}
const Keys = z.array(z.string())
function readKeys(text: string): string[] { try { return Keys.safeParse(JSON.parse(text)).data ?? [] } catch { return [] } }

export interface NewsDeps {
  desk: Desk
  keep: Pick<Keep, 'changeNews'>
  /** This phone in the account. Undefined: nobody is in. */
  me(): string | undefined
  now?: () => number
  /** There is something else to show. */
  changed(): Promise<void>
}
export function createNews({ desk, keep, me, now = Date.now, changed }: NewsDeps) {
  /** What there was at the last look. Undefined: nothing has been read yet. */
  let list: Thing[] | undefined, kept: KeptNews | undefined
  /** What the app has said that was seen, and is not in what is kept yet. */
  const here = new Set<string>()
  /** Something that waited does not any more. */
  let isOver = false
  /** It is another one when whoever was in leaves: what ends later is of nobody. */
  let turn = 0
  /** The browser could not keep the last of it: it goes by what is in memory, and tries again the next time. */
  let isOnlyHere = false
  const isSeen = (key: string): boolean => here.has(key) || kept?.seen[key] !== undefined

  function thingsOf(project: DeskProject, device: string): Thing[] {
    const { row, specs, chains, missions } = project, chained = new Set([...chains.values()].flatMap(({ content }) => content.specs as number[]))
    return [...specs.values(), ...chains.values(), ...missions.values()].flatMap(({ held }) => {
      const { kind, key: id } = parseDocumentName(held.name)!, asks = kind === 'spec' ? desk.computers.deliveryOf(project, Number(id))?.by : undefined
      const facts = held.facts ?? factsIn(held.name, held.content, { ...READING, here: asks ?? '', spec: number => specs.get(number)?.content ?? null, isChained: number => chained.has(number) })
      return facts.flatMap(fact => {
        const at = momentOf(fact, held), isNews = at !== null && Math.abs(now() - Date.parse(at)) < NEWS_LAST_MS
        if ((fact.to ?? device) !== device || !(isWaiting(fact) || isNews)) return []
        return [{ key: `${addressOf(held.name)} ${fact.fact}`, kind: fact.kind, at, project: row.id, projectName: row.name, place: kind as Thing['place'], id: id!, title: titleIn(held.content) ?? '' }]
      })
    })
  }
  /** What there is now, in what was seen. What had happened in a profile before this phone read it for the first time is no news; what waits there is. */
  function brought(before: KeptNews, things: readonly Thing[], profiles: readonly string[]): KeptNews {
    const keys = new Set(things.map(({ key }) => key)), fresh = profiles.filter(id => !before.profiles.includes(id)), at = now()
    const known = Object.entries(before.seen).flatMap(([key, since]): Array<[string, number]> => keys.has(key) ? [[key, 0]] : !since ? [[key, at]] : Math.abs(at - since) < REMEMBERED_MS ? [[key, since]] : [])
    const old = things.filter(thing => !isWaiting(thing) && fresh.includes(desk.projects.get(thing.project)!.profile.id)).map(({ key }): [string, number] => [key, 0]), seen = Object.fromEntries([...known, ...old])
    return !fresh.length && JSON.stringify(seen) === JSON.stringify(before.seen) ? before : { ...before, profiles: [...before.profiles, ...fresh], seen }
  }
  /** Undefined: another one is in now, in another tab. */
  async function change(device: string, changing: (kept: KeptNews) => KeptNews): Promise<KeptNews | undefined> {
    const known = kept ?? { device, profiles: [], seen: {} }, both = (before: KeptNews): KeptNews => isOnlyHere ? { device, profiles: [...new Set([...before.profiles, ...known.profiles])], seen: { ...before.seen, ...known.seen } } : before
    try {
      const next = await keep.changeNews(device, before => changing(both(before)))
      isOnlyHere = false
      return next
    } catch (error) {
      if (!isOnlyHere) console.warn('[cloud] this browser cannot keep what was seen:', (error as Error)?.name)
      isOnlyHere = true
      return changing(known)
    }
  }
  function keepNow(next: KeptNews): void { kept = next; for (const key of here) if (next.seen[key] !== undefined) here.delete(key) }

  return {
    /** Undefined: nothing has been read yet. */
    all: (): News[] | undefined => list?.map(thing => ({ ...thing, seen: isSeen(thing.key) })),
    /** After a look. `profiles`: the ones that can be read now. */
    async look(profiles: readonly string[]): Promise<void> {
      const device = me(), own = turn
      if (!device) return
      const things = desk.projects.all().flatMap(project => thingsOf(project, device)), next = await change(device, before => brought(before, things, profiles))
      if (own !== turn || !next) return
      isOver ||= !!list?.some(thing => isWaiting(thing) && !things.some(({ key }) => key === thing.key))
      keepNow(next); list = shortened(things, isSeen)
    },
    /** Whether there is something that the person has not seen in what a notice opens. One of several things, or one that does not say what it opens, may be of any of them. */
    isUnseen: (address: string): boolean => !!list?.some(({ key }) => !isSeen(key) && (!/^(?:mission|spec|chain)\//.test(address) || key.startsWith(`${address} `))),
    /** Whether something that waited does not any more, since the last time that this was asked. */
    ended(): boolean { const was = isOver; isOver = false; return was },
    /** `text`: a JSON array of keys. What is not in the list is not listened to. */
    async seen(text: string): Promise<void> {
      const device = me(), own = turn, keys = readKeys(text).filter(key => list?.some(thing => thing.key === key) && !isSeen(key))
      if (!device || !keys.length) return
      for (const key of keys) here.add(key)
      const keeping = change(device, before => ({ ...before, seen: { ...before.seen, ...Object.fromEntries(keys.map(key => [key, 0])) } }))
      await changed()
      const next = await keeping
      if (own === turn && next) keepNow(next)
    },
    /** Nothing of whoever was in. What is kept goes away with the rest of it (`keep.ts`). */
    forget(): void { turn++; list = kept = undefined; isOver = false; here.clear() },
  }
}
