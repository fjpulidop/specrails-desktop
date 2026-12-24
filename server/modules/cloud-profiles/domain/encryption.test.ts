import { describe, expect, it } from 'vitest'
import * as encryption from './encryption'
import vectors from './__fixtures__/encryption-vectors.json'

// `encryption.ts` is the file of the server's repository, as it is there, and so are these values: they say that what one client
// seals opens in the others. The rest of its tests are there.
const { account, profile } = vectors
const bytes = (value: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(value, 'base64'))
const b64 = (value: Uint8Array): string => Buffer.from(value).toString('base64')
const read = (value: Uint8Array): string => new TextDecoder().decode(value)
const device = (named: string) => { const { id, publicKey, privateKey } = Object.values(vectors.devices).find(({ id }) => id === named) ?? vectors.devices[named as keyof typeof vectors.devices]; return { id, publicKey: bytes(publicKey), privateKey: bytes(privateKey) } }
const keys = vectors.keys.map(({ version, key, names, writers }): encryption.ProfileKeys => ({ version, key: bytes(key), names: bytes(names), writers: writers === null ? null : bytes(writers) }))
type Kind = encryption.DeviceKind

describe('what the server\'s own client seals', () => {
  it('opens here: records, names, and the ids of both', async () => {
    const ciphers = await Promise.all(keys.map(held => encryption.profileCipher(profile, held)))
    for (const [at, held] of vectors.keys.entries()) expect(await encryption.keyId(profile, keys[at]!)).toBe(held.keyId)
    for (const { name, id } of vectors.ids) for (const cipher of ciphers) expect(await cipher.id(name)).toBe(id)
    for (const { version, id, rev, content, sealed } of vectors.records) expect(read(await ciphers[version - 1]!.open(id, rev, bytes(sealed), version))).toBe(content)
    for (const { version, name, sealed } of vectors.names) expect(await ciphers[version - 1]!.openName(bytes(sealed))).toBe(name)
  })

  it('opens here: the keys it gives, the ring and the recovery code', async () => {
    const recovery = await encryption.openRecovery(vectors.recovery.code, account, bytes(vectors.recovery.sealedKey))
    expect([b64(recovery.seal), b64(recovery.publicKey), b64(await encryption.recoveryProof(vectors.recovery.code, account))]).toEqual([vectors.recovery.seal, vectors.recovery.publicKey, vectors.recovery.proof])
    for (const { version, from, to, kind, sealed } of vectors.envelopes) {
      const own = from === 'recovery' ? recovery : { ...device(to), recipientId: to, kind: kind as Kind }
      expect(await encryption.openProfileKeys(bytes(sealed), own, from === 'recovery' ? recovery : device(from), profile, version)).toEqual({ ...keys[version - 1]!, ...(kind === 'phone' && { writers: null }) })
    }
    for (const { version, out, old, sealed } of vectors.keyrings) expect(await encryption.openKeyring(bytes(sealed), keys[version - 1]!, profile)).toEqual({ out, old: old.map(held => ({ version: held.version, key: bytes(held.key) })) })
    for (const { version, seal, sealed } of vectors.hiddenSeals) expect(b64((await encryption.openRecoverySeal(bytes(sealed), keys[version - 1]!, profile)).seal)).toBe(seal)
  })

  it('opens here: orders and their replies, and the letters are the same', async () => {
    for (const { orderId, from, to, content, sealed } of vectors.orders) expect(read(await encryption.openOrder(bytes(sealed), device(to), device(from), { accountId: account, orderId }))).toBe(content)
    for (const { orderId, from, to, n, content, sealed } of vectors.replies) {
      const opened = await encryption.openReply(bytes(sealed), device(to), device(from), { accountId: account, orderId })
      expect([opened.n, read(opened.content)]).toEqual([n, content])
    }
    for (const { approver, newcomer, kind, letters } of vectors.letters.entering) expect(await encryption.enteringLetters(device(approver), { ...device(newcomer), kind: kind as Kind }, account)).toBe(letters)
    for (const { one, oneKind, other, otherKind, letters } of vectors.letters.between) expect(await encryption.lettersBetween({ ...device(other), kind: otherKind as Kind }, { ...device(one), kind: oneKind as Kind }, account)).toBe(letters)
    const { proof, ...link } = vectors.direct
    expect(await encryption.isDirectProof(bytes(proof), device(link.phoneId), device(link.computerId), link)).toBe(true)
  })

  it('opens here: what a phone leaves for its notices, only from that phone and with its own number', async () => {
    for (const { from, to, n, content, sealed } of vectors.notices) {
      const opened = await encryption.openNotices(bytes(sealed), device(to), device(from), account)
      expect([opened.n, read(opened.content), bytes(sealed).length]).toEqual([n, content, 2145])
      await expect(encryption.openNotices(bytes(sealed), device(to), { ...device(from), publicKey: device('mini').publicKey }, account)).rejects.toThrow()
    }
    for (const { phone, n, from, passKey, jwt, sealed } of vectors.passes) {
      const place = { accountId: account, phoneId: phone, n, from }
      expect([await encryption.openPass(bytes(sealed), bytes(passKey), place), bytes(sealed).length]).toEqual([jwt, 540])
      for (const other of [{ n: n + 1 }, { from: from - 1 }]) await expect(encryption.openPass(bytes(sealed), bytes(passKey), { ...place, ...other })).rejects.toThrow()
    }
  })
})
