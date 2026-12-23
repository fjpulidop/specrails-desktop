/**
 * Which missions of a profile fit in it. They are long and there are many, and the profile is first for the Specs, the
 * chains and the settings: they have a share of it, and what does not fit stays on this computer.
 *
 * What the cloud already has is never taken out to make room, because that would delete it everywhere. The ones where
 * something was said last go first. One that is there and does not fit any more goes on telling everything but what was
 * said: who has it, above all, or nobody could go on with it.
 */
import { sameContent } from '../domain/merge'
import { LIMITS, type Json, type JsonObject, type MissionDocument } from '../domain/contract'
import { breather, isMission, missionTitle } from './documents'
import type { CloudStore, StoredDocument, Writes } from './store'

/** When something was last said in it. */
export const lastActivity = ({ messages, createdAt }: MissionDocument): string => messages.reduce((last, { at }) => at > last ? at : last, createdAt)
interface Changed { name: string; content: Json; stored: StoredDocument | undefined }
/** `full`: there is no room left for it. `too_large`: it does not fit in a record. */
export type LeftOut = Map<string, { why: 'full' | 'too_large'; title: string }>

/** `weigh`: how long it is once it is written in a record. */
export function createMissionSpace(store: CloudStore, weigh: (name: string, content: Json, writes: Writes) => number) {
  /** By profile and name, how long what the cloud has of each one is. It is asked again only when it is another. */
  const known = new Map<string, { version: string; bytes: number }>()
  function there(profileId: string, stored: StoredDocument): number {
    const key = `${profileId} ${stored.name}`, version = `${stored.rev}:${stored.changedAt}`, before = known.get(key)
    if (before?.version === version) return before.bytes
    const bytes = weigh(stored.name, stored.content, stored.writes)
    known.set(key, { version, bytes })
    return bytes
  }
  const withoutWords = ({ content, stored }: Changed): Json => ({ ...content as JsonObject, messages: (stored!.content as JsonObject).messages! })

  return {
    /** Of the ones that changed, what goes, in the order it goes, and what does not. */
    async choose<T extends Changed>(profileId: string, changed: readonly T[]): Promise<{ going: T[]; out: LeftOut }> {
      const going: T[] = [], out: LeftOut = new Map(), breathe = breather()
      if (!changed.length) return { going, out }
      const lengths = new Map(changed.map(item => [item, Buffer.byteLength(JSON.stringify(item.content))])), when = new Map(changed.map(item => [item, item.content === null ? '~' : lastActivity(item.content as unknown as MissionDocument)]))
      const all = [...changed].sort((a, b) => when.get(a)! < when.get(b)! ? 1 : when.get(a)! > when.get(b)! ? -1 : 0)
      let { records, length } = store.missionsThere(profileId), bytes = 0
      // Sealed they are shorter, so most of the times there is nothing to measure.
      const isShort = length + [...lengths.values()].reduce((sum, one) => sum + one, 0) <= LIMITS.missionBytes
      if (!isShort) for (const stored of store.documents(profileId, 'project/')) if (isMission(stored)) { await breathe(); bytes += there(profileId, stored) }
      for (const item of all) {
        await breathe()
        const { name, content, stored } = item, isNew = !stored?.rev, before = isNew || isShort ? 0 : there(profileId, stored)
        // What could not fit in a record however it is written is not worth writing.
        const weight = isShort && lengths.get(item)! <= LIMITS.recordBytes / 2 ? 0 : weigh(name, content, stored?.writes ?? {})
        const why = content === null ? null : weight > LIMITS.recordBytes ? 'too_large' : (isNew && records >= LIMITS.missionRecords) || (!isShort && weight > before && bytes + weight - before > LIMITS.missionBytes) ? 'full' : null
        if (!why) { going.push(item); bytes += weight - before; if (isNew) records++; continue }
        out.set(name, { why, title: missionTitle(content) })
        if (isNew || !stored.content) continue
        const rest = withoutWords(item)
        if (!sameContent(rest, stored.content)) going.push({ ...item, content: rest })
      }
      return { going, out }
    },
  }
}
