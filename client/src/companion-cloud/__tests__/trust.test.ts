import { describe, expect, it } from 'vitest'
import vectors from '../../../../server/modules/cloud-profiles/domain/__fixtures__/encryption-vectors.json'
import { createKeyPair, nextKeys, sealProfileKeys } from '../../../../server/modules/cloud-profiles/domain/encryption'
import { createCloud, type ListedProfile } from '../cloud'
import { openKeep } from '../keep'
import { createSession } from '../session'
import { createAccount, SERVER, type Account, type Profile } from './account'
import { atlas, LAPTOP, NOW, STUDIO } from './documents'
import { createIndexedDb } from './indexed-db'
import { letIn, openPhone, readingPhone, REDIRECT, type Phone } from './phone'

const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), character => character.charCodeAt(0))
const base64 = (some: Uint8Array): string => btoa(String.fromCharCode(...some))
/** In the account and let in by the server, with the letters of nobody compared yet. */
async function waiting(account: Account): Promise<Phone> {
  const phone = await openPhone(account)
  await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn()))
  await phone.door.refresh()
  return phone
}

describe('whom the phone believes', () => {
  it('spells and opens what the other clients do', async () => {
    const { mac, phone } = vectors.devices, keep = await openKeep(createIndexedDb().factory)
    await keep.enter({
      server: SERVER, token: 'token', account: { id: vectors.account, name: 'Ana' }, device: phone.id, publicKey: bytes(phone.publicKey), entered: false, seen: { [mac.id]: mac.publicKey }, approvers: [mac.id], compared: [], gone: [], versions: {},
      privateKey: await crypto.subtle.importKey('pkcs8', bytes(phone.privateKey), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
    })
    const answers: Record<string, unknown> = {
      '/v1/me': { account: { id: vectors.account, name: 'Ana' }, device: { id: phone.id, state: 'approved' } },
      '/v1/devices': { devices: [vectors.devices.mac, vectors.devices.pc].map(({ id, publicKey }) => ({ id, name: 'Mac', platform: 'darwin', publicKey, state: 'approved', seenAt: NOW })) },
    }
    const cloud = createCloud({ server: SERVER, fetch: (async (address: string) => new Response(JSON.stringify(answers[new URL(address).pathname]))) as unknown as typeof fetch })
    const session = createSession({ keep, cloud, redirectUri: REDIRECT, device: { name: 'iPhone', platform: 'web' }, now: () => NOW })
    await session.load()
    await session.meetServer()
    const entering = vectors.letters.entering.find(({ kind }) => kind === 'phone')!.letters, between = vectors.letters.between.find(({ otherKind }) => otherKind === 'phone')!.letters
    expect((await session.approvers()).map(({ letters }) => letters)).toEqual([entering, between])
    // As if this phone were a computer: another thing is spelled.
    expect(await session.confirm(mac.id, vectors.letters.entering.find(({ kind }) => kind === 'computer')!.letters)).toBe('letters_differ')
    const envelope = vectors.envelopes.find(({ to, kind }) => to === phone.id && kind === 'phone')!, [, record] = vectors.records, [, name] = vectors.names
    const listed = { id: vectors.profile, keyVersion: 2, keyId: vectors.keys[1]!.keyId, sealedKey: envelope.sealed, sealedBy: envelope.from } as ListedProfile
    expect(await session.opens(listed)).toBeNull()
    expect(await session.confirm(mac.id, entering)).toBe('done')
    const opened = (await session.opens(listed))!
    expect(new TextDecoder().decode(await opened.cipher.open(record!.id, record!.rev, bytes(record!.sealed), 2))).toBe(record!.content)
    expect([await opened.cipher.openName(bytes(name!.sealed)), await opened.cipher.id(vectors.ids[0]!.name)]).toEqual([name!.name, vectors.ids[0]!.id])
  })

  it('does not take the key of the server for the one of a computer', async () => {
    const account = await createAccount(), own = account.computers.get(STUDIO)!, real = own.keys
    await account.profile('Work', atlas())
    own.keys = await createKeyPair()
    const phone = await waiting(account)
    own.keys = real
    // What the person reads on the computer is spelled with the real one.
    expect(await phone.door.confirm(STUDIO, await account.entering())).toBe('letters_differ')
    await account.letIn()
    await phone.door.refresh()
    // Nor does another one count later: the first that was seen stays.
    expect(await phone.door.confirm(STUDIO, await account.entering())).toBe('letters_differ')
    expect(phone.state()).toMatchObject({ session: 'waiting', reading: 'nothing' })
  })

  it('goes on with the key it compared if the server gives another one', async () => {
    let now = NOW
    const account = await createAccount(), profile = await account.profile('Work', atlas()), phone = await openPhone(account, { now: () => now })
    await letIn(account, phone)
    account.computers.get(STUDIO)!.keys = await createKeyPair()
    // It asks who there is again, and is told the other key.
    now += 61_000
    await phone.door.refresh()
    await (await account.newKey(profile))()
    await account.give(profile)
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'in', reading: 'preparing' })
    expect(phone.state().computers[0]).toMatchObject({ id: STUDIO, compared: true })
  })

  it('opens only what was given by a computer that was compared here, and offers to compare the other', async () => {
    const account = await createAccount()
    await account.profile('Work', atlas())
    const phone = await waiting(account)
    await account.letIn(LAPTOP)
    await phone.door.confirm(STUDIO, await account.entering(STUDIO))
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'in', reading: 'preparing', profiles: [] })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ status: 409, json: { ok: false, error: { code: 'not_available' } } })
    const [studio, laptop] = phone.state().computers
    expect(studio).toEqual({ id: STUDIO, name: 'Studio', platform: 'darwin', lastSeenAt: new Date(NOW - 1000).toISOString(), compared: true })
    expect(laptop).toMatchObject({ id: LAPTOP, compared: false, letters: await account.between(LAPTOP) })
    expect(await phone.door.confirm(LAPTOP, laptop!.letters!)).toBe('done')
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'ready' })
    expect(phone.state().computers[1]).not.toHaveProperty('letters')
  })

  describe('a key that is not what it says', () => {
    async function given(change: (profile: Profile, account: Account) => Promise<void> | void): Promise<Phone> {
      const account = await createAccount(), profile = await account.profile('Work', atlas()), phone = await waiting(account)
      await account.letIn()
      await change(profile, account)
      await phone.door.confirm(STUDIO, await account.entering())
      await phone.door.refresh()
      return phone
    }
    const preparing = { session: 'in', reading: 'preparing', profiles: [] }

    it('is opened when nothing is wrong with it', async () => { expect((await given(() => undefined)).state()).toMatchObject({ reading: 'ready' }) })
    it('is of the server, which says that a computer gave it', async () => {
      const phone = await given(async (profile, account) => {
        const keys = nextKeys(profile.keys, 3), { id, publicKey } = account.phone()
        const sealedKey = base64(await sealProfileKeys(keys, await createKeyPair(), { publicKey: bytes(publicKey), recipientId: id, kind: 'phone' }, profile.id))
        account.lie((path, answer) => path === '/profiles' ? { profiles: (answer as { profiles: object[] }).profiles.map(one => ({ ...one, sealedKey, keyVersion: 3 })) } : answer)
      })
      expect(phone.state()).toMatchObject(preparing)
    })
    it('is another one than the server names', async () => {
      const phone = await given((_profile, account) => account.lie((path, answer) => path === '/profiles' ? { profiles: (answer as { profiles: object[] }).profiles.map(one => ({ ...one, keyId: '0'.repeat(32) })) } : answer))
      expect(phone.state()).toMatchObject(preparing)
    })
    it('is sealed for a computer, and not by the one that the server says', async () => {
      const phone = await given(async (profile, account) => {
        const { id, publicKey } = account.phone()
        profile.envelopes.set(id, { sealedBy: STUDIO, sealedKey: base64(await sealProfileKeys(profile.keys, await createKeyPair(), { publicKey: bytes(publicKey), recipientId: id, kind: 'computer' }, profile.id)) })
      })
      expect(phone.state()).toMatchObject(preparing)
    })
  })

  describe('a computer with an earlier Specrails, which took this phone for a computer', () => {
    /** It let it in with the letters of a computer, and the person said here that they were the same. `gives`: it had what it gives a computer for it, which the server hands over. */
    async function mistaken({ version = 1, gives = true }: { version?: number; gives?: boolean } = {}): Promise<{ account: Account; profile: Profile; phone: Phone }> {
      const account = await createAccount(), profile = await account.profile('Work', atlas(), { version }), phone = await waiting(account), { id, publicKey } = account.phone()
      account.phone().state = 'approved'
      if (gives) profile.envelopes.set(id, { sealedBy: STUDIO, sealedKey: base64(await sealProfileKeys(profile.keys, account.computers.get(STUDIO)!.keys, { publicKey: bytes(publicKey), recipientId: id, kind: 'computer' }, profile.id)) })
      await phone.door.confirm(STUDIO, await account.entering())
      await phone.door.refresh()
      return { account, profile, phone }
    }
    it.each([
      ['giving the first key', { version: 1 }], ['giving one that writes', { version: 2 }], ['giving nothing, because the server has the first key for no phone', { gives: false }],
    ])('is asked for its letters again after %s, and reads once it gives the ones of a phone', async (_what, how) => {
      const { account, profile, phone } = await mistaken(how), between = await account.between(STUDIO)
      // The ones that both show once they are in, not the ones of whoever comes in.
      expect(phone.state()).toMatchObject({ session: 'waiting', reading: 'nothing', approvers: [{ id: STUDIO, confirmed: false, letters: between }, { id: LAPTOP, confirmed: false, letters: await account.between(LAPTOP) }] })
      phone.door.close()
      const again = await openPhone(account, { db: phone.db })
      await again.door.refresh()
      expect(again.state().approvers[0]).toMatchObject({ id: STUDIO, confirmed: false, letters: between })
      // Said here first: it is the turn of the person there, and it is not asked twice.
      expect(await again.door.confirm(STUDIO, between)).toBe('done')
      for (const look of ['the first', 'another']) {
        await again.door.refresh()
        expect(again.state(), look).toMatchObject({ session: 'waiting', reading: 'nothing', approvers: [{ id: STUDIO, confirmed: true }, { id: LAPTOP, confirmed: false }], computers: [{ id: STUDIO, compared: true, letters: between }, { id: LAPTOP, compared: false }] })
      }
      expect(again.states.some(({ session }) => session === 'in')).toBe(false)
      await (await account.newKey(profile))()
      await account.give(profile)
      await again.door.refresh()
      expect(again.state()).toMatchObject({ session: 'in', approvers: [], reading: 'ready' })
      expect(again.state().computers[0]).not.toHaveProperty('letters')
    })
    it('takes nothing away from the others', async () => {
      const { account, profile, phone } = await mistaken({ version: 2 })
      await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
      await account.give(profile, LAPTOP)
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'ready', computers: [{ id: STUDIO, compared: false, letters: await account.between(STUDIO) }, { id: LAPTOP, compared: true }] })
    })
    it('is not looked for where there was nothing to give, nor in a profile that is made later', async () => {
      const account = await createAccount(), phone = await waiting(account)
      await account.letIn()
      await phone.door.confirm(STUDIO, await account.entering())
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'ready', profiles: [] })
      // It still has its first keys: whoever makes it changes them right after.
      const profile = await account.profile('Work', atlas(), { version: 1 })
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'preparing', computers: [{ id: STUDIO, compared: true }, { id: LAPTOP }] })
      await (await account.newKey(profile))()
      await account.give(profile)
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'ready', profiles: [{ name: 'Work' }] })
    })
    it('is not looked for once a computer changes the keys, though this phone still waits for them', async () => {
      const account = await createAccount(), profile = await account.profile('Work', atlas()), phone = await waiting(account)
      await account.profile('Home', {}, { id: crypto.randomUUID(), version: 1 })
      account.phone().state = 'approved'
      await phone.door.confirm(STUDIO, await account.entering())
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'preparing', approvers: [] })
      await account.give(profile)
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'ready', profiles: [{ name: 'Work' }] })
    })
  })

  it('shows the letters of coming in while it does, and the ones of two that are in when it is opened later', async () => {
    const account = await createAccount(), phone = await waiting(account)
    await account.profile('Work', atlas())
    await account.letIn()
    await phone.door.refresh()
    // The person has just read them on that computer.
    expect(phone.state().approvers[0]).toMatchObject({ id: STUDIO, letters: await account.entering(), confirmed: false })
    phone.door.close()
    const later = await openPhone(account, { db: phone.db })
    await later.door.refresh()
    expect(later.state()).toMatchObject({ session: 'waiting', approvers: [{ id: STUDIO, letters: await account.between(STUDIO) }, { id: LAPTOP, letters: await account.between(LAPTOP) }] })
    expect(await later.door.confirm(STUDIO, await account.between(STUDIO))).toBe('done')
    await later.door.refresh()
    expect(later.state()).toMatchObject({ session: 'in', reading: 'ready' })
  })

  it('never goes back to an earlier key', async () => {
    const { phone, account, profile } = await readingPhone(atlas()), before = { keys: profile.keys, envelopes: new Map(profile.envelopes), records: new Map(profile.records) }
    await (await account.newKey(profile))()
    await account.give(profile)
    await phone.door.refresh()
    expect(phone.state().reading).toBe('ready')
    // The server goes back to a copy: whoever was removed since then knows that key.
    Object.assign(profile, before)
    await phone.door.refresh()
    expect(phone.state().reading).toBe('preparing')
    phone.door.close()
    const again = await openPhone(account, { db: phone.db })
    await again.door.refresh()
    expect(again.state().reading).toBe('preparing')
  })

  it('believes nothing more of a computer that left the account, not even if the server brings it back', async () => {
    let now = NOW
    const account = await createAccount(), profile = await account.profile('Work', atlas()), phone = await openPhone(account, { now: () => now })
    await letIn(account, phone)
    await phone.door.confirm(LAPTOP, phone.state().computers[1]!.letters!)
    account.computers.get(STUDIO)!.state = 'revoked'
    now += 61_000
    await phone.door.refresh()
    // It gave the key that opens this: another one has to give it.
    expect(phone.state()).toMatchObject({ session: 'in', reading: 'preparing', computers: [{ id: LAPTOP }] })
    account.computers.get(STUDIO)!.state = 'approved'
    now += 61_000
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'preparing', computers: [{ id: LAPTOP }] })
    expect(await phone.door.confirm(STUDIO, await account.between(STUDIO))).toBe('not_found')
    await account.give(profile, LAPTOP)
    await phone.door.refresh()
    expect(phone.state().reading).toBe('ready')
  })

  it('learns from the profiles who was removed, though the server goes on listing it', async () => {
    const account = await createAccount(), profile = await account.profile('Work', atlas()), phone = await openPhone(account)
    await letIn(account, phone)
    await phone.door.confirm(LAPTOP, phone.state().computers[1]!.letters!)
    await account.write(profile, `trust/${STUDIO}`, { removed: true }, LAPTOP)
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'in', reading: 'preparing', profiles: [], computers: [{ id: LAPTOP }] })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ status: 409 })
    phone.door.close()
    // Neither later, nor in another page.
    const again = await openPhone(account, { db: phone.db })
    await again.door.refresh()
    expect(again.state()).toMatchObject({ reading: 'preparing', computers: [{ id: LAPTOP }] })
    expect(await again.door.confirm(STUDIO, await account.between(STUDIO))).toBe('not_found')
    await account.give(profile, LAPTOP)
    await again.door.refresh()
    expect(again.state().reading).toBe('ready')
  })

  it('takes no key from what the profiles say of a computer', async () => {
    const { phone, account, profile } = await readingPhone(atlas())
    await account.write(profile, `trust/${LAPTOP}`, { publicKey: base64(account.computers.get(LAPTOP)!.keys.publicKey), entered: true })
    await phone.door.refresh()
    expect(phone.state().computers[1]).toMatchObject({ id: LAPTOP, compared: false })
  })

  it('has nobody to believe when the last one leaves, and waits to be let in again', async () => {
    let now = NOW
    const account = await createAccount(), phone = await openPhone(account, { now: () => now })
    await account.profile('Work', atlas())
    await letIn(account, phone)
    account.computers.get(STUDIO)!.state = 'revoked'
    now += 61_000
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'waiting', reading: 'nothing', profiles: [], approvers: [{ id: LAPTOP, confirmed: false, letters: await account.entering(LAPTOP) }] })
  })

  it('does not take another phone for a computer', async () => {
    const { phone } = await readingPhone(atlas())
    expect(phone.state().computers.map(({ id }) => id)).toEqual([STUDIO, LAPTOP])
  })
})
