/**
 * What each record of a profile is for this computer, by the keys it is sealed with.
 *
 * - With the keys of now, only a computer of the profile could have written it. One that does not open, or is not what it says, is put
 *   aside: everything else goes on without it, and what was known of it here stays (`cloud_aside`).
 * - With earlier ones, whoever was removed could have. It is only good when this computer already had that same one. If it is another, there is
 *   no way to know: nothing of what came with it is taken until a computer that has it seals it again, or the person goes on without it.
 *
 * And the other half: this computer seals again, with the keys of now, what is as it knows it.
 */
import { KeyNotHeld, type ProfileCipher } from '../domain/encryption'
import { LIMITS } from '../domain/contract'
import { sameContent } from '../domain/merge'
import { CloudRefusal, type CloudApi, type CloudKeys, type Past } from '../ports'
import { breather, isTakenOut, type Arrived } from './documents'
import { readSealed } from './sealed'
import type { CloudStore } from './store'

/** How to seal for the recovery code, as the session says it. */
export const RECOVERY_DOCUMENT = 'trust/recovery'

type Listed = Awaited<ReturnType<CloudApi['changes']>>['records'][number]
/** One that is not used. `unopened`: nobody can. `older`: it was written with earlier keys, and this computer does not know it. */
export interface Unread extends Pick<Arrived, 'recordId' | 'rev' | 'changedAt' | 'device'> { why: 'unopened' | 'older' }
export const isUnread = (record: Arrived | Unread): record is Unread => 'why' in record

/** The profile has other keys than the ones held here. */
export class KeysChanged extends Error { constructor() { super('the keys of the profile are others now'); this.name = 'KeysChanged' } }
/** Something was written with earlier keys, and this computer never had it. */
export class WaitsForSeal extends Error { constructor() { super('something is still sealed with earlier keys'); this.name = 'WaitsForSeal' } }

export interface SealedRecordsDeps { api: CloudApi; store: CloudStore; keys: Pick<CloudKeys, 'keyId'>; pastOf: (profileId: string) => Past | undefined; now: () => Date }

/** Sealing again is no change in the profile, so a server that goes back to before it does not show it: from time to time it is looked at again. */
const LOOK_AGAIN_MS = 60 * 60_000

export function createSealedRecords({ api, store, keys, pastOf, now }: SealedRecordsDeps) {
  /** The keys with which everything that could be sealed again already was, and when, by profile. */
  const finished = new Map<string, { keyId: string; at: number }>()

  /** Throws when it does not open, and when it is not what it says. */
  async function inside(cipher: ProfileCipher, recordId: string, open: Promise<Uint8Array>): Promise<Pick<Arrived, 'name' | 'content' | 'writes' | 'out'> & { text: Uint8Array }> {
    const text = await open, { name, content, writes, out } = readSealed(new TextDecoder().decode(text)) ?? {}
    if (typeof name !== 'string' || content === undefined || await cipher.id(name) !== recordId) throw new Error('it is not what it says')
    return { name, content, writes: writes ?? {}, ...(out === true && content === null && { out }), text }
  }
  const older = (cipher: ProfileCipher, { id, rev, keyVersion, body }: Pick<Listed, 'id' | 'rev' | 'keyVersion' | 'body'>): ReturnType<typeof inside> => inside(cipher, id, cipher.openOlder(id, rev, Buffer.from(body, 'base64'), keyVersion))

  /** `without`: the person goes on without the ones this computer never had. */
  async function read(profileId: string, cipher: ProfileCipher, record: Listed, without: boolean): Promise<Arrived | Unread> {
    const { id: recordId, rev, changedAt, device } = record, place = { recordId, rev, changedAt, device }
    if (record.keyVersion >= cipher.version) {
      try { const { text: _, ...said } = await inside(cipher, recordId, cipher.open(recordId, rev, Buffer.from(record.body, 'base64'), record.keyVersion)); return { ...place, ...said } } catch { return { ...place, why: 'unopened' } }
    }
    const aside = store.aside(profileId, recordId), before = store.documentByRecord(profileId, recordId)
    if (aside && aside.why !== 'shape') { if (aside.rev === rev && aside.changedAt === changedAt) return { ...place, why: aside.why } } else if (before) {
      const known = { ...place, name: before.name, content: before.content, writes: before.writes }
      // This computer wrote it, or brought it when it could still be believed. What is there now is not even looked at.
      if (rev === before.rev && changedAt === before.changedAt) return known
      if (rev === before.rev && await older(cipher, record).then(found => found.name === before.name && sameContent(found.content, before.content), () => false)) return known
      // The server went back to it: what came after is here.
      if (changedAt <= before.changedAt) return { ...place, why: 'older' }
    }
    let name: string | undefined
    try { ({ name } = await older(cipher, record)) } catch (error) { if (!(error instanceof KeyNotHeld)) return { ...place, why: 'unopened' } }
    // That one is never sealed again: nobody waits for it.
    if (without || name === RECOVERY_DOCUMENT) return { ...place, why: 'older' }
    throw new WaitsForSeal()
  }

  /** Answers whether it is news: something that cannot be used and nobody was told of. */
  function putAside(profileId: string, { recordId, rev, changedAt, why }: Unread): boolean {
    const before = store.documentByRecord(profileId, recordId), aside = store.aside(profileId, recordId), known = aside ?? before
    if (known?.rev === rev && known.changedAt === changedAt) {
      // Sealed again by who had it, and all the same it does not open.
      if (!aside || aside.why === why) return false
      store.saveAside(profileId, { recordId, rev, changedAt, why })
      return why === 'unopened'
    }
    // Nor over the end of a project: it stays out, whatever is there now (`arrive`).
    const isBehind = !!before && (changedAt <= before.changedAt || isTakenOut(before))
    // What this computer has goes over one that the server went back to. Over any other, only what is changed here from now on.
    if (before) store.saveDocument(profileId, { ...before, rev, changedAt, owed: isBehind || before.owed, fresh: true })
    if (isBehind) store.forgetAside(profileId, recordId); else store.saveAside(profileId, { recordId, rev, changedAt, why })
    return !isBehind && why === 'unopened'
  }

  const isFinished = (profileId: string): boolean => finished.get(profileId)?.keyId === keys.keyId(profileId)
  /** The last time is too long ago. Not of other keys than the ones held now: signed in again after the server went back, those may be the first ones, that nothing is sealed again with. */
  const isDue = (profileId: string): boolean => isFinished(profileId) && Math.abs(now().getTime() - finished.get(profileId)!.at) >= LOOK_AGAIN_MS
  const isPending = (profileId: string): boolean => !isFinished(profileId) || isDue(profileId) || store.asides(profileId).some(({ why }) => why === 'older')
  /**
   * Seals again what is still under earlier keys and is as this computer has it: what whoever was removed may have made up is not. True:
   * something has to be published or brought because of it.
   */
  async function sealAgain(profileId: string, cipher: ProfileCipher): Promise<boolean> {
    const keyId = keys.keyId(profileId)
    if (keyId === null || !isPending(profileId)) return false
    const left = new Set<string>(), breathe = breather()
    let batch: Array<{ id: string; rev: number; body: string }> = [], bytes = 0, again = false
    const send = async (): Promise<void> => {
      if (batch.length) try { await api.reseal(profileId, { keyId, past: pastOf(profileId), records: batch }) } catch (error) { throw error instanceof CloudRefusal && error.code === 'key_changed' ? new KeysChanged() : error }
      batch = []; bytes = 0
    }
    for (let after: string | undefined, more = true; more;) {
      const page = await api.toReseal(profileId, after)
      if (page.keyId !== keyId) throw new KeysChanged()
      for (const record of page.records) {
        await breathe()
        left.add(record.id)
        const before = store.documentByRecord(profileId, record.id)
        // It says how to seal for the recovery code, hidden with the keys it was written with, or not at all. It is written again, never sealed again.
        if (before?.name === RECOVERY_DOCUMENT) continue
        // Of another revision, the feed says. One that was put aside is not what is known here.
        if (!before || before.owed || before.rev !== record.rev || store.aside(profileId, record.id)) continue
        const found = await older(cipher, record).catch(() => null)
        if (!found || found.name !== before.name || !sameContent(found.content, before.content) || !sameContent(found.writes, before.writes)) {
          // Somebody changed it there: what this computer has goes over it.
          store.saveDocument(profileId, { ...before, owed: true })
          again = true
          continue
        }
        const body = Buffer.from(await cipher.seal(record.id, record.rev, found.text)).toString('base64'), size = found.text.length
        if (batch.length >= LIMITS.batchRecords || bytes + size > LIMITS.batchBytes) await send()
        batch.push({ id: record.id, rev: record.rev, body }); bytes += size
      }
      if (page.more && (page.after === null || page.after === after)) throw new Error('the list of what is to be sealed again does not go on')
      after = page.after ?? undefined; more = page.more
    }
    await send()
    finished.set(profileId, { keyId, at: now().getTime() })
    // Sealed again by somebody who had it: the feed does not say so, because it is no change. They are taken as they come.
    const isSealed = store.asides(profileId).some(({ why, recordId }) => why === 'older' && !left.has(recordId))
    if (isSealed) store.readWhole(profileId)
    return again || isSealed
  }

  return { read, putAside, sealAgain, isDue, /** Something may be sealed again by others at any time. */ waits: (profileId: string): boolean => store.asides(profileId).some(({ why }) => why === 'older') }
}
