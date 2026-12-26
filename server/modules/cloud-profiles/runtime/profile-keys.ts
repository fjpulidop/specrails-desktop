/**
 * The keys of a profile as they are kept, and which ones are good. Nothing here asks the server or writes on the disk.
 *
 * Version 1 is one key. When somebody is removed there are others, made from nothing, that they were never given. Whoever receives
 * them believes them only if a computer it trusts sealed them, they are the ones that the server names, and what goes with them
 * (the ring) opens too. The ids of a profile never change, so new keys that give others are not of this profile.
 */
import { firstKeys, keyId, nextKeys, openKeyring, openProfileKeys, type Keyring, type OwnKeys, type ProfileKeys, type RecoverySeal } from '../domain/encryption'
import type { CloudApi } from '../ports'
import type { CloudIdentity, HeldProfile } from './identity-file'

export const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
export const bytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))

export const versionOf = ({ now }: HeldProfile): number => now?.version ?? 1
/** Null: the first one, which has no name. */
export const keyIdOf = ({ now }: HeldProfile): string | null => now?.id ?? null
export const highestOf = (held: HeldProfile): number => Math.max(held.highest ?? 1, versionOf(held))
export async function keysOf(profileId: string, { key, now }: HeldProfile): Promise<ProfileKeys> {
  return now ? { version: now.version, key: bytes(now.key), names: bytes(now.names), writers: bytes(now.writers) } : firstKeys(profileId, bytes(key))
}
/** The ones there were before. */
export const olderOf = ({ now }: HeldProfile): Keyring['old'] => (now?.old ?? []).map(({ version, key }) => ({ version, key: bytes(key) }))
/** The keys that the server names are some that were held here before the ones of now: it went back to a copy. */
export async function isEarlier(profileId: string, held: HeldProfile, named: string | null): Promise<boolean> {
  if (!held.now) return false
  if (named === null) return true
  const ids = await Promise.all(olderOf(held).filter(({ version }) => version > 1).map(async old => keyId(profileId, { ...old, names: bytes(held.now!.names), writers: null })))
  return ids.includes(named)
}

/** The ones the person removed, and that ever had a key. */
export const removedWithKeys = ({ computers, device }: Pick<CloudIdentity, 'computers' | 'device'>): string[] =>
  Object.entries(computers).filter(([id, { dismissed, keyless }]) => dismissed && !keyless && id !== device.id).map(([id]) => id)
/** Somebody who was removed may have the keys held here: nothing written with them is believed, and nothing else is written until there are others. */
export function mayBeOut(held: HeldProfile, removed: readonly string[]): boolean {
  if (versionOf(held) < highestOf(held)) return true
  return held.now ? removed.some(id => !held.now!.out.includes(id)) : held.owed === true
}

/**
 * How a profile is kept with other keys. Null when they are not of this profile, or do not come with its first key: the ids come
 * from it, and without it nothing here could go back to an earlier Specrails.
 */
async function withKeys(profileId: string, before: HeldProfile | undefined, keys: ProfileKeys, id: string, { out, old }: Keyring): Promise<HeldProfile | null> {
  const first = before?.key ?? old.filter(({ version }) => version === 1).map(({ key }) => b64(key))[0]
  if (!first || !keys.writers || b64((await firstKeys(profileId, bytes(first))).names) !== b64(keys.names)) return null
  const known = [...old.map(({ version, key }) => ({ version, key: b64(key) })), ...(before?.now ? [...before.now.old, { version: before.now.version, key: before.now.key }] : []), { version: 1, key: first }]
  const now = b64(keys.key), others = new Map(known.filter(({ key }) => key !== now).map(one => [`${one.version} ${one.key}`, one]))
  const { owed: _, ...rest } = before ?? { name: '' }
  return {
    ...rest, key: first, keyVersion: 1, highest: Math.max(before ? highestOf(before) : 1, keys.version),
    now: { version: keys.version, id, key: now, names: b64(keys.names), writers: b64(keys.writers), out: [...out], old: [...others.values()] },
  }
}
/** New ones, for whoever changes them. `out`: those who are not given them. */
export async function renewed(profileId: string, held: HeldProfile, version: number, out: string[]): Promise<{ next: HeldProfile; keys: ProfileKeys; ring: Keyring }> {
  const before = await keysOf(profileId, held), keys = nextKeys(before, version), ring = { out, old: [...olderOf(held), { version: before.version, key: before.key }] }
  const next = await withKeys(profileId, held, keys, (await keyId(profileId, keys))!, ring)
  if (!next) throw new Error('the keys held here are not of this profile')
  return { next, keys, ring }
}

/** One that is not a point of the curve would make every attempt to seal for it fail. */
export const isPublicKey = (publicKey: string): Promise<boolean> => crypto.subtle.importKey('raw', bytes(publicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, []).then(() => true, () => false)

type Given = Awaited<ReturnType<CloudApi['profileKeys']>>
/** Who may have sealed something, by what the server says. Undefined: nobody that is trusted here. */
export type SealedBy = (sender: string) => { publicKey: Uint8Array } | RecoverySeal | undefined
/** The first of the envelopes whose keys are the ones of the profile. It does not matter that others do not open. */
export async function openGiven(profileId: string, given: Given, own: OwnKeys & { recipientId: string }, from: SealedBy, before: HeldProfile | undefined): Promise<HeldProfile | null> {
  // Only the first one has no name, and nothing goes with it.
  if ((given.keyId === null) !== (given.keyVersion === 1) || (given.keyId !== null && given.keyring === null)) return null
  for (const { sealedKey, sealedBy } of given.envelopes) {
    try {
      const sender = from(sealedBy)
      if (!sender) continue
      const keys = await openProfileKeys(bytes(sealedKey), { ...own, kind: 'computer' }, sender, profileId, given.keyVersion)
      if (given.keyId === null || given.keyring === null) return before ?? { key: b64(keys.key), keyVersion: 1, name: '' }
      if (await keyId(profileId, keys) !== given.keyId) continue
      const found = await withKeys(profileId, before, keys, given.keyId, await openKeyring(bytes(given.keyring), keys, profileId))
      if (found) return found
    } catch { /* another one may open */ }
  }
  return null
}
