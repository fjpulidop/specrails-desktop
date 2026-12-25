/** The keys of the profiles once they change: who has them, which ones are believed, and what happens when anything stops in the middle. */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as encryption from '../domain/encryption'
import { CloudRefusal, CloudUnreachable } from '../ports'
import { accountOf, b64, bytes, type Computer } from '../__fixtures__/accounts'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone, type TestPhone } from '../__fixtures__/phones'
import { createIdentityFile, createMemoryIdentity, type CloudIdentity, type IdentityStore } from './identity-file'

const outcome = (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', error => error instanceof CloudRefusal ? error.code : error instanceof CloudUnreachable ? 'unreachable' : `unexpected ${String(error)}`)

let cloud: FakeCloud
let warnings: string[]
beforeEach(() => {
  cloud = startFakeCloud({ features: [...ALL_FEATURES] })
  warnings = []
  vi.spyOn(console, 'warn').mockImplementation((...parts) => { warnings.push(parts.join(' ')) })
})
afterEach(() => { vi.restoreAllMocks() })

const { computer, syncTrust, newCode, names, deviceOf, envelopesOf, doubts, letIn, compareLetters, letPhoneIn, twoComputers } = accountOf(() => cloud)
const idOf = (of: Computer): string => of.own().device.id
const there = (profileId: string) => cloud.data.profiles.get(profileId)!
const held = (of: Computer, profileId: string) => of.own().profiles[profileId]!
const refresh = async (...all: Computer[]): Promise<void> => { for (const each of all) await each.session.refresh() }
/** What one seals now, another one opens. */
async function reads(from: Computer, to: Computer, profileId: string): Promise<boolean> {
  const [one, other] = await Promise.all([from, to].map(each => each.session.cipher(profileId)))
  return !!one && !!other && other.open('id', 1, await one.seal('id', 1, Buffer.from('hello')), one.version).then(() => true, () => false)
}
/** Three that trust each other, with a profile that all of them open. */
async function threeComputers(): Promise<{ mac: Computer; pc: Computer; mini: Computer; profile: string }> {
  const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
  await mini.signIn(); await letIn(mac, mini); await compareLetters(pc, mini)
  return { mac, pc, mini, profile }
}
/** This computer again. Whoever it removes is gone from the server just before the keys change. */
async function thatFindsGone(mac: Computer, gone: Computer): Promise<Computer> {
  const real = cloud.fetch
  cloud.fetch = (async (...args) => { if (/keys$/.test(String(args[0])) && args[1]?.method === 'POST') cloud.data.devices.delete(idOf(gone)); return real(...args) }) as typeof fetch
  const again = computer('Mac', mac.identity)
  await again.session.refresh()
  return again
}
const backup = () => structuredClone(cloud.data)
const goBackTo = (copy: ReturnType<typeof backup>): void => { Object.assign(cloud.data, structuredClone(copy)) }

describe('removing a computer', () => {
  it('changes the keys of every profile in the same step, and those who stay have them', async () => {
    const { mac, pc, mini, profile } = await threeComputers(), team = await mac.session.createProfile('Team')
    await refresh(pc, mini)
    const before = await pc.session.cipher(profile)
    await mac.session.removeDevice(idOf(pc))
    for (const id of [profile, team]) {
      expect(there(id)).toMatchObject({ keyVersion: 2, format: 2, keyId: mac.session.keyId(id) })
      expect([...there(id).envelopes.keys()].sort()).toEqual([idOf(mac), idOf(mini)].sort())
      expect(held(mac, id)).toMatchObject({ keyVersion: 1, highest: 2, now: { version: 2, out: [idOf(pc)], old: [{ version: 1, key: held(mac, id).key }] } })
    }
    expect(cloud.requests.filter(request => /keys$|DELETE/.test(request))).toEqual(['POST /v1/keys'])
    expect(await pc.session.refresh()).toBe('out')
    // Nothing that is written from now on opens with what it had.
    await expect(before!.open('id', 1, await (await mac.session.cipher(profile))!.seal('id', 1, Buffer.from('hello')), 2)).rejects.toThrow()
    await mini.session.refresh()
    expect(names(mini)).toEqual(['Personal', 'Team'])
    expect([await reads(mac, mini, profile), await reads(mini, mac, team)]).toEqual([true, true])
    // It learns who is out from what came with them.
    expect(mini.own().computers[idOf(pc)]).toMatchObject({ dismissed: true })
    expect(mini.own().trusted[idOf(pc)]).toBeUndefined()
    // The names were sealed again, and what was made with the first key goes on having the same ids.
    expect(await (await mini.session.cipher(profile))!.id('project/x/meta')).toBe(await before!.id('project/x/meta'))
  })

  it('takes the recovery code with it, and the new one opens the keys of now', async () => {
    const { mac, pc, profile } = await twoComputers(), old = await newCode(mac)
    await mac.session.removeDevice(idOf(pc))
    expect(mac.session.view().recovery).toEqual({ exists: false })
    expect(cloud.data.recovery.size).toBe(0)
    const code = await newCode(mac), mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(old))).toBe('wrong_recovery_code')
    await mini.session.useRecovery(code)
    expect(mini.session.view()).toMatchObject({ session: 'in', recovery: { exists: true } })
    expect([names(mini), mini.session.standing(profile), await reads(mac, mini, profile)]).toEqual([['Personal'], 'good', true])
    expect(held(mini, profile).now!.out).toEqual([idOf(pc)])
    // The letters of the other one are offered at once: until they are compared, nothing it makes is believed.
    expect(mini.session.view().computers.find(({ name }) => name === 'Mac')).toMatchObject({ compare: expect.any(String) })
  })

  it('leaves the keys as they are when it was still waiting for them', async () => {
    const { mac, pc, profile } = await twoComputers(), late = computer('Late')
    await late.signIn()
    await mac.session.refresh()
    await mac.session.removeDevice(idOf(late))
    expect(there(profile)).toMatchObject({ keyVersion: 1, keyId: null, format: 1 })
    expect(cloud.data.devices.has(idOf(late))).toBe(false)
    expect([mac.session.standing(profile), mac.session.view().keys!.kept]).toEqual(['good', []])
    // Unless another computer lets it in at that very moment: it was given the keys, and the server says that it was in.
    const other = computer('Other'), real = cloud.fetch
    await other.signIn(); await refresh(mac, pc)
    cloud.fetch = (async (...args) => { if (args[1]?.method === 'DELETE') cloud.data.devices.get(idOf(other))!.state = 'approved'; return real(...args) }) as typeof fetch
    const again = computer('Mac', mac.identity)
    await again.session.refresh()
    await again.session.removeDevice(idOf(other))
    expect([there(profile).keyVersion, again.session.standing(profile)]).toEqual([2, 'good'])
    expect(held(again, profile).now!.out).toContain(idOf(other))
  })

  it('leaves them as they are too when it was waiting and the answer does not arrive', async () => {
    const { mac, profile } = await twoComputers(), late = computer('Late')
    await mac.session.changeKeys()
    await late.signIn(); await mac.session.refresh()
    cloud.failNext('after', { path: /^DELETE/ })
    expect(await outcome(mac.session.removeDevice(idOf(late)))).toBe('unreachable')
    await mac.session.refresh(); await mac.session.refresh()
    expect([there(profile).keyVersion, mac.own().computers[idOf(late)]]).toEqual([2, { name: 'Late', removed: true, dismissed: true, keyless: true, keeps: [] }])
  })

  it('changes them when it was seen in once, although the server says that it waits', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(pc, mini); await mac.session.refresh()
    cloud.data.devices.get(idOf(mini))!.state = 'pending'
    await mac.session.refresh()
    await mac.session.removeDevice(idOf(mini))
    expect([there(profile).keyVersion, held(mac, profile).now?.out]).toEqual([2, [idOf(mini)]])
  })

  it('changes nothing when it does not go through and another computer lets it in after all', async () => {
    const { mac, pc, profile } = await twoComputers(), late = computer('Late')
    await late.signIn(); await mac.session.refresh()
    for (const when of ['before', 'refused'] as const) {
      const real = cloud.fetch
      if (when === 'before') cloud.failNext('before', { path: /^DELETE/ })
      else cloud.fetch = (async (...args) => args[1]?.method === 'DELETE' ? new Response(JSON.stringify({ error: { code: 'slow_down', message: '' } }), { status: 429, headers: { 'content-type': 'application/json' } }) : real(...args)) as typeof fetch
      const again = computer('Mac', mac.identity)
      await again.session.refresh()
      expect(await outcome(again.session.removeDevice(idOf(late)))).not.toBe('ok')
      cloud.fetch = real
    }
    await letIn(pc, late)
    await mac.session.refresh(); await mac.session.refresh()
    expect([there(profile).keyVersion, mac.session.standing(profile)]).toEqual([1, 'good'])
    expect(mac.own().computers[idOf(late)]).not.toHaveProperty('keyless')
  })

  it('is refused when it is the only one that opens a profile, and nothing changes', async () => {
    const { mac, pc, profile } = await twoComputers(), team = await pc.session.createProfile('Team')
    envelopesOf(team).delete(idOf(mac))
    const before = backup()
    await mac.session.refresh()
    expect(await outcome(mac.session.removeDevice(idOf(pc)))).toBe('only_key')
    expect(cloud.data.profiles.get(profile)!.keyVersion).toBe(1)
    expect(cloud.data.devices.get(idOf(pc))!.state).toBe('approved')
    expect(before.profiles.get(team)!.keyVersion).toBe(there(team).keyVersion)
    await mac.session.refresh()
    expect(mac.own().trusted[idOf(pc)]).toBeDefined()
    expect(mac.own().computers[idOf(pc)]!.leaving).toBeUndefined()
  })

  it('takes the recovery code with it also when it had left already', async () => {
    const { mac, pc, mini, profile } = await threeComputers()
    await newCode(mac); await syncTrust(mac, pc, mini); await refresh(mac, mini)
    const again = await thatFindsGone(mac, pc)
    await again.session.removeDevice(idOf(pc))
    expect(again.session.view().recovery).toEqual({ exists: false })
    expect(cloud.data.recovery.size).toBe(0)
    expect(held(again, profile).now!.out).toEqual([idOf(pc)])
  })

  it('does not go over what was not read: whoever asked reads it first', async () => {
    const { mac, pc, profile } = await twoComputers()
    const { seq, tag } = mac.session.profiles()[0]!
    await pc.session.renameProfile(profile, 'Home')
    Object.assign(there(profile), { seq: seq + 1 })
    expect(await outcome(mac.session.removeDevice(idOf(pc), new Map([[profile, { seq, tag }]])))).toBe('keys_changed')
    expect(there(profile).keyVersion).toBe(1)
  })

  it('from each other at the same time, or the same one, ends with one that is in and the others out', async () => {
    const { mac, pc, mini, profile } = await threeComputers()
    const [one, other] = await Promise.all([outcome(mac.session.removeDevice(idOf(pc))), outcome(pc.session.removeDevice(idOf(mac)))])
    expect([one, other].filter(result => result === 'ok')).toHaveLength(1)
    const [stays, left] = one === 'ok' ? [mac, pc] : [pc, mac]
    expect(await left.session.refresh()).toBe('out')
    await refresh(mini, stays, mini)
    expect([stays, mini].map(each => each.session.standing(profile))).toEqual(['good', 'good'])
    expect(await reads(mini, stays, profile)).toBe(true)
    // Both want the same one out.
    const late = computer('Late')
    await late.signIn(); await letIn(mini, late); await refresh(stays, mini)
    const both = await Promise.all([stays, mini].map(each => outcome(each.session.removeDevice(idOf(late)))))
    expect(both).toContain('ok')
    await refresh(stays, mini, stays, mini)
    expect([stays, mini].map(each => [each.session.standing(profile), held(each, profile).now!.id])).toEqual([['good', there(profile).keyId], ['good', there(profile).keyId]])
    expect(await late.session.refresh()).toBe('out')
  })

  it('is done as before by a server that knows nothing of keys, which is told, and the keys can change later', async () => {
    cloud.features = undefined
    const { mac, pc, mini, profile } = await threeComputers()
    expect(mac.session.view().keys).toBeUndefined()
    expect(await outcome(mac.session.changeKeys())).toBe('not_offered')
    await mac.session.removeDevice(idOf(pc))
    expect(there(profile)).toMatchObject({ keyVersion: 1, format: 1 })
    expect(cloud.requests).toContain(`DELETE /v1/devices/${idOf(pc)}`)
    cloud.features = [...ALL_FEATURES]
    await refresh(mac, mini)
    // By itself nothing changes, because an earlier Specrails on another computer would stop: the person is told who may still open it.
    expect(there(profile).keyVersion).toBe(1)
    expect(mac.session.view().keys!.kept).toEqual([{ id: idOf(pc), name: 'PC' }])
    await mac.session.changeKeys()
    expect([there(profile).keyVersion, mac.session.view().keys!.kept]).toEqual([2, []])
    await mini.session.refresh()
    expect([await reads(mac, mini, profile), mini.session.view().keys!.kept]).toEqual([true, []])
  })

  it('asks for another recovery code when it had been done before the keys could change', async () => {
    cloud.features = undefined
    const { mac, pc, profile } = await twoComputers()
    await newCode(mac); await syncTrust(mac, pc)
    await mac.session.removeDevice(idOf(pc))
    expect(mac.session.view().recovery).toEqual({ exists: true })
    cloud.features = [...ALL_FEATURES]
    await mac.session.changeKeys()
    expect([held(mac, profile).now!.out, mac.session.view().recovery]).toEqual([[idOf(pc)], { exists: true, renew: true }])
    await newCode(mac); await mac.session.changeKeys()
    expect(mac.session.view().recovery).toEqual({ exists: true })
  })

  it.each(['removed', 'gone already'] as const)('says who has the first keys of a profile that comes here after it was %s', async how => {
    const { mac, pc } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(pc, mini); await mac.session.refresh()
    // The Mac does not have this one yet: nobody compared its letters with those of the Mac mini.
    const team = await mini.session.createProfile('Team')
    await refresh(mini, mac)
    expect([envelopesOf(team).has(idOf(pc)), !!held(mac, team)]).toEqual([true, false])
    const again = how === 'gone already' ? await thatFindsGone(mac, pc) : mac
    await again.session.removeDevice(idOf(pc))
    // The Mac mini gives them before it hears of the removal, and is switched off.
    const lettersOn = (of: Computer, other: Computer): string => of.session.view().computers.find(({ id }) => id === idOf(other))!.compare!
    await refresh(mini, again)
    await mini.session.compare(idOf(again), lettersOn(again, mini)); await mini.session.refresh()
    await again.session.compare(idOf(mini), lettersOn(again, mini)); await again.session.refresh()
    expect([held(again, team).now, there(team).keyVersion]).toEqual([undefined, 1])
    expect(again.session.view().keys!.kept.map(({ name }) => name)).toEqual(['PC'])
    await again.session.changeKeys()
    expect([held(again, team).now!.out, again.session.view().keys!.kept]).toEqual([[idOf(pc)], []])
  })
})

describe('which keys are good', () => {
  it('are not the ones that somebody who is not trusted sealed, nor others under the name of the good ones', async () => {
    const { mac, pc, profile } = await twoComputers(), host = await encryption.createKeyPair(), stranger = crypto.randomUUID()
    const first = await encryption.firstKeys(profile, bytes(held(pc, profile).key)), made = encryption.nextKeys(first, 2), id = (await encryption.keyId(profile, made))!
    const ring = b64(await encryption.sealKeyring({ out: [], old: [{ version: 1, key: first.key }] }, made, profile)), to = { publicKey: bytes(pc.own().publicKey), recipientId: idOf(pc), kind: 'computer' as const }
    // With the first key, which whoever was removed has, and the server on its side.
    for (const senderId of [stranger, idOf(mac)]) {
      Object.assign(there(profile), { keyVersion: 2, keyId: id, keyring: ring, format: 2 })
      envelopesOf(profile).set(idOf(pc), [{ keyVersion: 2, senderId, sealedKey: b64(await encryption.sealProfileKeys(made, host, to, profile)) }])
      await pc.session.refresh()
      expect(pc.session.standing(profile)).toBe('waiting')
      expect(held(pc, profile).now).toBeUndefined()
    }
    // One of those that are trusted, once and for something else.
    const other = encryption.nextKeys(first, 2)
    envelopesOf(profile).set(idOf(pc), [{ keyVersion: 2, senderId: idOf(mac), sealedKey: b64(await encryption.sealProfileKeys(other, { publicKey: bytes(mac.own().publicKey), privateKey: bytes(mac.own().privateKey) }, to, profile)) }])
    await pc.session.refresh()
    expect(pc.session.standing(profile)).toBe('waiting')
    // And of a version where a phone reads, those of a phone are not enough: nothing would tell what a phone makes up.
    envelopesOf(profile).set(idOf(pc), [{ keyVersion: 2, senderId: idOf(mac), sealedKey: b64(await encryption.sealProfileKeys(made, { publicKey: bytes(mac.own().publicKey), privateKey: bytes(mac.own().privateKey) }, { ...to, kind: 'phone' }, profile)) }])
    await pc.session.refresh()
    expect(pc.session.standing(profile)).toBe('waiting')
  })

  it('are not those of another profile, even from a computer that is trusted', async () => {
    const { mac, pc, profile } = await twoComputers()
    const others = encryption.nextKeys(await encryption.firstKeys(crypto.randomUUID(), encryption.createProfileKey()), 2), id = (await encryption.keyId(profile, others))!
    Object.assign(there(profile), { keyVersion: 2, keyId: id, keyring: b64(await encryption.sealKeyring({ out: [], old: [{ version: 1, key: bytes(held(pc, profile).key) }] }, others, profile)), format: 2 })
    envelopesOf(profile).set(idOf(pc), [{ keyVersion: 2, senderId: idOf(mac), sealedKey: b64(await encryption.sealProfileKeys(others, { publicKey: bytes(mac.own().publicKey), privateKey: bytes(mac.own().privateKey) }, { publicKey: bytes(pc.own().publicKey), recipientId: idOf(pc), kind: 'computer' }, profile)) }])
    await pc.session.refresh()
    // Everything there would have other ids: it would look empty, and what is here would go up again.
    expect([pc.session.standing(profile), held(pc, profile).now]).toEqual(['waiting', undefined])
  })

  it('are found among several envelopes, whatever the first ones are', async () => {
    const { mac, pc, mini, profile } = await threeComputers()
    await mac.session.changeKeys()
    const good = envelopesOf(profile).get(idOf(pc))![0]!
    envelopesOf(profile).set(idOf(pc), [{ ...good, senderId: crypto.randomUUID() }, { ...good, senderId: idOf(mini) }, { ...good, sealedKey: b64(Buffer.alloc(150, 7)) }, good])
    await pc.session.refresh()
    expect([pc.session.standing(profile), await reads(mac, pc, profile)]).toEqual(['good', true])
  })

  it('stay the good ones when they do not come: the person compares letters, or changes them from the ones held here', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(mac, mini); await pc.session.refresh()
    // PC does not know the Mac mini, which changes the keys.
    await mini.session.changeKeys()
    await pc.session.refresh()
    expect(envelopesOf(profile).has(idOf(pc))).toBe(false)
    expect(pc.session.standing(profile)).toBe('waiting')
    expect(await outcome(pc.session.renameProfile(profile, 'Other'))).toBe('no_key')
    // The Mac, that both know, gives them.
    await refresh(mac, pc)
    expect([pc.session.standing(profile), await reads(mini, pc, profile)]).toEqual(['good', true])

    await mini.session.changeKeys()
    await pc.session.refresh()
    expect(pc.session.standing(profile)).toBe('waiting')
    await pc.session.changeKeys(undefined, profile)
    expect([there(profile).keyVersion, pc.session.standing(profile)]).toEqual([4, 'good'])
    await refresh(mac, mini)
    expect([mac, mini].map(each => each.session.standing(profile))).toEqual(['good', 'good'])
    // What was written with the ones that PC never had goes on being opened by whoever had them.
    expect(held(mini, profile).now!.old.map(({ version }) => version).sort()).toEqual([1, 2, 3])
  })

  it('change again when they were made by somebody who did not know of a removal', async () => {
    const { mac, pc, mini, profile } = await threeComputers(), code = await newCode(mac)
    await syncTrust(mac, mini); await refresh(mini)
    const before = backup()
    await mac.session.removeDevice(idOf(pc))
    // The server goes back to before that, and the Mac mini, which never heard of it, changes them with everybody in.
    goBackTo(before)
    await mini.session.changeKeys()
    expect(held(mini, profile).now!.out).toEqual([])
    expect(envelopesOf(profile).has(idOf(pc))).toBe(true)
    await mac.session.refresh()
    expect([cloud.data.devices.get(idOf(pc))!.state, there(profile).keyVersion, mac.session.standing(profile)]).toEqual(['revoked', 3, 'good'])
    expect(held(mac, profile).now!.out).toEqual([idOf(pc)])
    await mini.session.refresh()
    expect([mini.session.standing(profile), mini.own().computers[idOf(pc)]!.dismissed]).toEqual(['good', true])
    expect(await outcome(computerWith(code))).toBe('no_recovery')
  })
  /** One that comes in with a code. */
  const computerWith = async (code: string): Promise<void> => { const late = computer('Late'); await late.signIn(); await late.session.useRecovery(code) }

  it('change again, and ask for another code, when a profile says that somebody was removed', async () => {
    const { mac, pc, mini, profile } = await threeComputers()
    await newCode(mac); await syncTrust(mac, mini); await refresh(mini)
    // Removed by an earlier Specrails: only the document says that it was the person.
    deviceOf(pc).state = 'revoked'
    mini.session.learnTrust(profile, `trust/${idOf(pc)}`, { removed: true })
    expect(mini.session.standing(profile)).toBe('good')
    await mini.session.changeKeys()
    expect([held(mini, profile).now!.out, envelopesOf(profile).has(idOf(pc))]).toEqual([[idOf(pc)], false])
    const later = crypto.randomUUID(), { keyVersion } = there(profile)
    mini.session.learnTrust(profile, `trust/${later}`, { removed: true })
    // Those of now were made without knowing it: nothing goes on with them.
    expect(mini.session.standing(profile)).toBe('owed')
    await mini.session.refresh()
    expect([mini.session.standing(profile), there(profile).keyVersion]).toEqual(['good', keyVersion + 1])
    expect(mini.session.view().recovery).toEqual({ exists: true, renew: true })
    await newCode(mini)
    expect(mini.session.view().recovery).toEqual({ exists: true })
  })
})

describe('a server that goes back to a copy', () => {
  it('does not take anybody back to earlier keys, nor lets in who was removed', async () => {
    const { mac, pc, mini, profile } = await threeComputers(), before = backup()
    await mac.session.removeDevice(idOf(pc))
    await mini.session.refresh()
    const { id } = held(mac, profile).now!
    for (const each of [mac, mini]) {
      goBackTo(before)
      expect(each.session.standing(profile)).toBe('good')
      await each.session.refresh()
      expect(there(profile).keyVersion).toBe(3)
      expect(there(profile).keyId).not.toBe(id)
      expect([each.session.standing(profile), envelopesOf(profile).has(idOf(pc)), cloud.data.devices.get(idOf(pc))!.state]).toEqual(['good', false, 'revoked'])
      expect(await pc.session.refresh()).toBe('out')
      each.own().profiles[profile]!.highest = 2
      each.identity.write({ ...each.own(), profiles: { ...each.own().profiles, [profile]: { ...held(each, profile), highest: 2 } } })
    }
  })

  it('has again, as one that waits, somebody who was removed with keys: they are still theirs', async () => {
    const { mac, pc, mini, profile } = await threeComputers()
    await syncTrust(pc, mac)
    const before = backup()
    await mac.session.removeDevice(idOf(pc))
    // The server has it again, as one that waits to be let in.
    goBackTo(before); cloud.data.devices.get(idOf(pc))!.state = 'pending'
    await mac.session.refresh()
    expect(mac.own().computers[idOf(pc)]).not.toHaveProperty('keyless')
    expect(mac.session.trustDocuments(profile).map(({ name }) => name)).toContain(`trust/${idOf(pc)}`)
    // And to the Mac mini, which never heard of the removal, as one that is in.
    goBackTo(before)
    for (let time = 0; time < 4; time++) await mini.session.changeKeys()
    expect(envelopesOf(profile).has(idOf(pc))).toBe(true)
    cloud.data.devices.delete(idOf(pc))
    const { keyVersion } = there(profile)
    await mac.session.refresh()
    expect([there(profile).keyVersion, held(mac, profile).now!.out]).toEqual([keyVersion + 1, [idOf(pc)]])
  })

  it('does not have the person compare the letters of one that was removed and is there again', async () => {
    const { mac, pc } = await twoComputers(), mini = computer('Mac mini'), seen = () => mac.session.view().computers.find(({ id }) => id === idOf(mini))
    await mini.signIn(); await letIn(pc, mini); await mac.session.refresh()
    expect(seen()?.compare).toBeTruthy()
    const before = backup()
    await mac.session.removeDevice(idOf(mini))
    goBackTo(before); cloud.failNext('before', { path: /^POST \/v1\/keys$/ })
    await mac.session.refresh().catch(() => undefined)
    expect(seen()).toMatchObject({ state: 'approved' })
    expect(seen()).not.toHaveProperty('compare')
  })

  it('has again one that only the server had said was removed: it gets nothing until its letters are compared here once more', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
    // The Mac mini knows of the PC only what the server says.
    await mini.signIn(); await letIn(mac, mini)
    const before = backup(), shown = (on: Computer, who: Computer) => on.session.view().computers.find(({ id }) => id === idOf(who))
    await pc.session.removeDevice(idOf(mac)); await mini.session.refresh()
    expect([mini.session.view().left, mini.own().trusted[idOf(mac)], mini.session.compared(idOf(mac))]).toEqual([[idOf(mac)], undefined, null])
    goBackTo(before)
    // The one that removed it does not come back: nobody removes it again.
    for (let time = 0; time < 2; time++) await mini.session.refresh()
    expect(mini.session.untrusted()).toMatchObject([{ id: idOf(mac), why: 'unknown' }, { id: idOf(pc), why: 'unknown' }])
    expect([mini.session.view().left, mini.session.view().keys!.without.map(({ id }) => id)]).toEqual([[], [idOf(mac), idOf(pc)]])
    const team = await mini.session.createProfile('Team')
    await mini.session.changeKeys(); await refresh(mac, mini)
    expect([profile, team].map(id => envelopesOf(id).has(idOf(mac)))).toEqual([false, false])
    // Nor is it believed: what it seals does not count.
    await mac.session.changeKeys(undefined, profile); await mini.session.refresh()
    expect([mac.session.standing(profile), mini.session.standing(profile)]).toEqual(['good', 'waiting'])
    // Both show the letters, although on the Mac they were compared long ago.
    const read = shown(mini, mac)!.compare!
    expect([read, shown(mac, mini)]).toEqual([expect.stringMatching(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/), expect.objectContaining({ compared: true, compare: read })])
    expect(await outcome(mini.session.compare(idOf(mac), 'AAAA-AAAA-AAAA-AAAA'))).toBe('letters_differ')
    await mini.session.compare(idOf(mac), read)
    await refresh(mac, mini)
    expect([mac, mini].map(each => [profile, team].map(id => each.session.standing(id)))).toEqual([['good', 'good'], ['good', 'good']])
    expect([await reads(mac, mini, profile), await reads(mini, mac, team)]).toEqual([true, true])
  })

  it('has again a phone that only the server had said was removed: it is still one, with the letters of a phone', async () => {
    const { mac, pc, profile } = await threeComputers(), mobile = await phone(cloud)
    await letPhoneIn(mac, mobile); await pc.session.refresh()
    await pc.session.compare(mobile.id, pc.session.view().computers.find(({ id }) => id === mobile.id)!.compare!)
    const before = backup()
    cloud.data.devices.get(mobile.id)!.state = 'revoked'; await pc.session.refresh()
    goBackTo(before); await pc.session.refresh()
    expect(pc.session.compared(mobile.id)).toBeNull()
    await pc.session.changeKeys()
    expect(envelopesOf(profile).has(mobile.id)).toBe(false)
    // As a computer, which could write, the letters are others.
    expect(pc.session.view().computers.find(({ id }) => id === mobile.id)).toMatchObject({ phone: true, compare: expect.any(String) })
    await pc.session.compare(mobile.id, pc.session.view().computers.find(({ id }) => id === mobile.id)!.compare!)
    expect(pc.session.compared(mobile.id)).toMatchObject({ kind: 'phone' })
    expect(envelopesOf(profile).has(mobile.id)).toBe(true)
  })

  it('has again, as one that waits, one that only the server had said was removed: the person may let it in from here', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(mac, mini)
    const late = computer('Late')
    await late.signIn()
    const before = backup()
    await letIn(pc, late); await mini.session.refresh()
    await pc.session.removeDevice(idOf(late)); await mini.session.refresh()
    expect(mini.session.view().left).toEqual([idOf(late)])
    goBackTo(before); await mini.session.refresh()
    expect(mini.session.view().left).toEqual([])
    const read = mini.session.view().computers.find(({ id }) => id === idOf(late))!.letters!
    expect(await outcome(mini.session.approve(idOf(late), 'AAAA-AAAA-AAAA-AAAA'))).toBe('letters_differ')
    expect(envelopesOf(profile).has(idOf(late))).toBe(false)
    expect(await outcome(mini.session.approve(idOf(late), read))).toBe('ok')
    expect([cloud.data.devices.get(idOf(late))!.state, envelopesOf(profile).has(idOf(late)), mini.session.compared(idOf(late))]).toMatchObject(['approved', true, { id: idOf(late) }])
  })

  it('has again one that a profile says was removed, or that the person removed here: that is for ever', async () => {
    const { mac, pc, mini, profile } = await threeComputers(), before = backup()
    pc.session.learnTrust(profile, `trust/${idOf(mini)}`, { removed: true })
    await mac.session.removeDevice(idOf(mini)); await pc.session.refresh()
    for (const each of [mac, pc]) {
      goBackTo(before); cloud.failNext('before', { path: /^POST \/v1\/keys$/, times: 9 })
      await each.session.refresh().catch(() => undefined)
      expect(each.session.untrusted()).toMatchObject([{ id: idOf(mini), why: 'removed' }])
      expect(each.session.view().computers.find(({ id }) => id === idOf(mini))).not.toHaveProperty('compare')
      expect(await outcome(each.session.compare(idOf(mini), 'AAAA-AAAA-AAAA-AAAA'))).toBe('not_found')
    }
  })

  it('does not have a computer let in by one that was removed on it', async () => {
    const { mac, pc, mini, profile } = await threeComputers()
    await mini.session.removeDevice(idOf(mac)); await mac.session.refresh(); await mac.signIn()
    expect(mac.session.view().approvers.map(({ id }) => id)).toEqual([idOf(pc), idOf(mini)])
    // It is in what this computer already had of the profile, from when it was in.
    mac.session.learnTrust(profile, `trust/${idOf(pc)}`, { removed: true })
    expect(mac.session.view().approvers.map(({ id }) => id)).toEqual([idOf(mini)])
    expect(await outcome(mac.session.confirmApprover(idOf(pc), 'AAAA-AAAA'))).toBe('not_found')
  })

  it('that has the first keys again gets higher ones, also from who comes back later', async () => {
    const { mac, pc, profile } = await twoComputers(), before = backup()
    await mac.session.changeKeys(); await mac.session.changeKeys()
    await pc.session.refresh()
    goBackTo(before)
    await mac.session.refresh()
    expect([there(profile).keyVersion, mac.session.standing(profile)]).toEqual([4, 'good'])
    await pc.session.refresh()
    expect([pc.session.standing(profile), held(pc, profile).now!.id]).toEqual(['good', held(mac, profile).now!.id])
    // Nobody was removed, so there is no reason to doubt the code.
    expect(mac.session.view().recovery.renew).toBeUndefined()
  })

  it('that no longer says that keys change is not believed in anything', async () => {
    const { mac, pc, profile } = await twoComputers()
    await mac.session.refresh()
    const before = structuredClone(mac.own()), asked = cloud.requests.length
    cloud.features = undefined
    for (const work of [() => mac.session.refresh(), () => mac.session.removeDevice(idOf(pc)), () => mac.session.changeKeys()]) expect(await outcome(work())).toBe('older_cloud')
    expect(cloud.requests.slice(asked)).toEqual(['GET /v1/me', 'GET /v1/me', 'GET /v1/me'])
    mac.restart()
    expect(await outcome(mac.session.refresh())).toBe('older_cloud')
    expect(mac.own()).toEqual(before)
    cloud.features = [...ALL_FEATURES]
    await mac.session.removeDevice(idOf(pc))
    expect(there(profile).keyVersion).toBe(2)
  })

  it('that carries no notices, or carries them no more, is as good as ever', async () => {
    const { mac, profile } = await twoComputers(), offered: boolean[] = []
    for (const more of [[], ['notices'], [], ['notices', 'something newer']]) {
      cloud.features = ['orders', 'keys', 'phones', 'account', ...more]
      expect(await outcome(mac.session.refresh())).toBe('ok')
      offered.push(mac.session.offers('notices'))
    }
    expect([offered, mac.session.standing(profile)]).toEqual([[false, true, false, true], 'good'])
  })
})

describe('stopping in the middle', () => {
  /** The disk of a computer that is switched off at a given write, before or after it is done. */
  function fragile(): IdentityStore & { stopAt: number | null; writes: number } {
    const disk = createMemoryIdentity(), self = {
      ...disk, stopAt: null as number | null, writes: 0,
      write(identity: CloudIdentity | null) { self.writes++; if (self.stopAt !== null && self.writes === self.stopAt) throw new Error('switched off'); if (self.stopAt === null || self.writes < self.stopAt) disk.write(identity); else throw new Error('it is off') },
    }
    return self
  }
  interface World { mac: Computer; pc: Computer; mini: Computer; mobile: TestPhone; disk: ReturnType<typeof fragile>; profile: string }
  async function world(): Promise<World> {
    cloud = startFakeCloud({ features: [...ALL_FEATURES] })
    const disk = fragile(), mac = computer('Mac', disk), pc = computer('PC'), mini = computer('Mac mini')
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal')
    for (const each of [pc, mini]) { await each.signIn(); await letIn(mac, each) }
    await newCode(mac)
    return { mac, pc, mini, mobile: await phone(cloud), disk, profile }
  }
  async function settles(now: World, askAgain?: (world: World) => Promise<void>): Promise<void> {
    const { mac, mini, disk, profile } = now
    disk.stopAt = null
    mac.restart()
    await refresh(mac, mini, mac, mini)
    // Whatever was done, whoever is in goes on with the same keys, and it can be asked for again.
    expect([mac, mini].map(each => each.session.standing(profile))).toEqual(['good', 'good'])
    expect([mac, mini].map(each => each.session.keyId(profile))).toEqual([there(profile).keyId, there(profile).keyId])
    await askAgain?.(now)
    expect(await reads(mac, mini, profile)).toBe(true)
  }
  async function isOut({ mac, pc, mini, profile }: World): Promise<void> {
    await outcome(mac.session.removeDevice(idOf(pc)))
    await refresh(mini, mac)
    expect([mac, mini].map(each => [held(each, profile).now!.out, each.own().trusted[idOf(pc)], each.session.standing(profile)])).toEqual([[[idOf(pc)], undefined, 'good'], [[idOf(pc)], undefined, 'good']])
    expect(envelopesOf(profile).has(idOf(pc))).toBe(false)
    expect(await pc.session.refresh()).toBe('out')
    expect(mac.session.view().recovery.exists).toBe(false)
  }
  /** Never in without keys that only read, and never with the first ones, which write. */
  async function readsOnly({ mac, mini, mobile, profile }: World): Promise<void> {
    if (cloud.data.devices.get(mobile.id)!.state !== 'approved') await letPhoneIn(mac, mobile)
    await refresh(mini, mac)
    const keys = (await mobile.keys(profile, idOf(mac)))!
    expect([b64(keys.key), keys.writers, held(mac, profile).now!.version > 1, mac.session.compared(mobile.id)?.kind]).toEqual([held(mac, profile).now!.key, null, true, 'phone'])
    expect(JSON.stringify(mac.session.trustDocuments(profile))).not.toContain(mac.own().recovery!.seal)
  }
  const ACTIONS: Array<[string, (world: World) => Promise<unknown>, ((world: World) => Promise<void>)?]> = [
    ['removing a computer', ({ mac, pc }) => mac.session.removeDevice(idOf(pc)), isOut], ['changing the keys', ({ mac }) => mac.session.changeKeys()], ['letting a phone in', ({ mac, mobile }) => letPhoneIn(mac, mobile), readsOnly],
  ]

  it.each(ACTIONS.flatMap(([what, act, askAgain]) => (['before', 'after'] as const).map(when => ({ what, when, act, askAgain }))))('between any two requests while $what loses nothing, stopped $when the server has one', async ({ when, act, askAgain }) => {
    for (let request = 0; ; request++) {
      const now = await world(), from = cloud.requests.length
      // The ones before it go through.
      const real = cloud.fetch
      let asked = 0
      cloud.fetch = (async (...args) => { if (asked++ === request) cloud.failNext(when); if (asked > request + 1) throw new TypeError('fetch failed'); return real(...args) }) as typeof fetch
      const mac = computer('Mac', now.disk)
      const result = await outcome(act({ ...now, mac }))
      cloud.fetch = real
      const isWhole = cloud.requests.length - from <= request
      await settles(now, askAgain)
      if (isWhole) { expect(result).toBe('ok'); expect(request).toBeGreaterThan(3); break }
    }
  }, 60_000)

  it.each(ACTIONS)('at any write on the disk while %s loses nothing', async (_what, act, askAgain) => {
    for (let write = 1; ; write++) {
      const now = await world(), before = now.disk.writes
      now.disk.stopAt = before + write
      await act(now).catch(() => undefined)
      const isWhole = now.disk.writes < now.disk.stopAt
      await settles(now, askAgain)
      if (isWhole) { expect(write).toBeGreaterThan(1); break }
    }
  }, 60_000)
})

describe('a phone', () => {
  it('is let in with keys that read and do not write, which every profile gets first', async () => {
    const { mac, pc, profile } = await twoComputers(), code = await newCode(mac), mobile = await phone(cloud)
    await letPhoneIn(mac, mobile)
    expect([there(profile).keyVersion, there(profile).format]).toEqual([2, 2])
    expect(cloud.data.devices.get(mobile.id)).toMatchObject({ state: 'approved', kind: 'phone' })
    const [{ sealedKey, keyVersion }] = envelopesOf(profile).get(mobile.id)! as [{ sealedKey: string; keyVersion: number }]
    expect(keyVersion).toBe(2)
    const keys = (await mobile.keys(profile, idOf(mac)))!
    expect([keys.writers, b64(keys.key), bytes(sealedKey).length]).toEqual([null, held(mac, profile).now!.key, bytes(envelopesOf(profile).get(idOf(pc))![0]!.sealedKey).length - 32])
    // With them alone nothing can be made up that a computer would take.
    await expect(encryption.profileCipher(profile, keys)).rejects.toThrow(/writers/)
    await pc.session.refresh()
    expect(await reads(mac, pc, profile)).toBe(true)
    expect(mac.session.compared(mobile.id)).toMatchObject({ id: mobile.id, kind: 'phone', name: 'Phone' })
    expect(mac.session.view().computers.find(({ id }) => id === mobile.id)).toMatchObject({ phone: true, compared: true })
    // Nobody is told of it in the profiles, and what seals for the recovery code goes where it cannot read it.
    expect(JSON.stringify(mac.session.trustDocuments(profile))).not.toContain(mobile.id)
    expect(JSON.stringify(mac.session.trustDocuments(profile))).not.toContain(mac.own().recovery!.seal)
    expect(mac.session.trustDocuments(profile).find(({ name }) => name === 'trust/recovery')!.content).toEqual({ publicKey: mac.own().recovery!.publicKey, hidden: expect.any(String) })
    await syncTrust(mac, pc); await pc.session.refresh()
    expect(pc.own().recovery).toEqual(mac.own().recovery)
    // Neither of them writes its own over the other's.
    expect(pc.session.trustDocuments(profile).find(({ name }) => name === 'trust/recovery')).toEqual(mac.session.trustDocuments(profile).find(({ name }) => name === 'trust/recovery'))
    const late = computer('Late')
    await late.signIn(); await late.session.useRecovery(code)
    expect(names(late)).toEqual(['Personal'])
  })

  it('has it in its letters that it is one: a server that says something else is seen', async () => {
    const { mac } = await twoComputers(), mobile = await phone(cloud)
    cloud.data.devices.get(mobile.id)!.kind = 'computer'
    await mac.session.refresh()
    const shown = mac.session.view().computers.find(({ id }) => id === mobile.id)!
    expect(shown.phone).toBeUndefined()
    expect(shown.letters).not.toBe(await mobile.letters(idOf(mac)))
    // And once it is known here as one, it stays one.
    cloud.data.devices.get(mobile.id)!.kind = 'phone'
    mac.restart()
    await letPhoneIn(mac, mobile)
    cloud.data.devices.get(mobile.id)!.kind = 'computer'
    mac.restart(); await mac.session.refresh()
    expect([mac.session.compared(mobile.id)!.kind, mac.session.view().computers.find(({ id }) => id === mobile.id)!.phone]).toEqual(['phone', true])
    const team = await mac.session.createProfile('Team')
    await mac.session.refresh()
    expect((await mobile.keys(team, idOf(mac)))!.writers).toBeNull()
  })

  it('that an earlier version took for a computer is compared again, and until then it is given nothing', async () => {
    const { mac, pc, mini, profile } = await threeComputers(), mobile = await phone(cloud), { publicKey } = cloud.data.devices.get(mobile.id)!, first = held(mac, profile)
    // It let it in, trusts it without saying what it is, told the other computers, and gave it the first key.
    cloud.data.devices.get(mobile.id)!.state = 'approved'
    for (const each of [mac, pc]) {
      const own = each.own()
      each.identity.write({ ...own, trusted: { ...own.trusted, [mobile.id]: publicKey }, computers: { ...own.computers, [mobile.id]: { name: 'Phone', removed: false } }, ...(each === mac && { compared: [...own.compared, mobile.id] }) })
      each.restart()
    }
    const sealed = await encryption.sealProfileKeys(await encryption.firstKeys(profile, bytes(first.key)), { publicKey: bytes(mac.own().publicKey), privateKey: bytes(mac.own().privateKey) }, { publicKey: bytes(publicKey), recipientId: mobile.id, kind: 'computer' }, profile)
    envelopesOf(profile).set(mobile.id, [{ keyVersion: 1, senderId: idOf(mac), sealedKey: b64(sealed) }])
    await refresh(mac, pc)
    const shown = (on: Computer) => on.session.view().computers.find(({ id }) => id === mobile.id)!
    for (const each of [mac, pc]) {
      expect([each.session.compared(mobile.id), doubts(each)]).toEqual([null, [[mobile.id, 'unknown']]])
      expect(shown(each)).toMatchObject({ phone: true, compare: expect.any(String) })
      expect(shown(each).compared).toBeUndefined()
      expect(JSON.stringify(each.session.trustDocuments(profile))).not.toContain(mobile.id)
    }
    // The keys change for something else, and it has none of them.
    await mac.session.removeDevice(idOf(mini)); await refresh(mac, pc, mac)
    expect([there(profile).keyVersion, envelopesOf(profile).has(mobile.id)]).toEqual([2, false])
    await mac.session.compare(mobile.id, shown(mac).compare!)
    mobile.compared(idOf(mac), mac.own().publicKey)
    expect(mac.session.compared(mobile.id)).toMatchObject({ kind: 'phone' })
    const keys = (await mobile.keys(profile, idOf(mac)))!
    expect([keys.version, b64(keys.key), keys.writers]).toEqual([2, held(mac, profile).now!.key, null])
    // The other computer goes on asking for its letters, and takes nothing from it.
    await pc.session.refresh()
    expect([doubts(pc), envelopesOf(profile).get(mobile.id)!.length]).toEqual([[[mobile.id, 'unknown']], 1])
  })

  it('gets the profiles that are made later, and none of the one it was removed from', async () => {
    const { mac, pc, profile } = await twoComputers(), mobile = await phone(cloud)
    await letPhoneIn(mac, mobile)
    await pc.session.refresh()
    // By a computer that does not know it: it goes on with the first key until one that does gives it others.
    const team = await pc.session.createProfile('Team')
    expect(there(team).keyVersion).toBe(1)
    await refresh(mac, pc)
    expect([there(team).keyVersion, pc.session.standing(team)]).toEqual([2, 'good'])
    expect((await mobile.keys(team, idOf(mac)))!.version).toBe(2)
    const id = there(profile).keyId
    await mac.session.removeDevice(mobile.id)
    expect([there(profile).keyVersion, there(profile).keyId === id, envelopesOf(profile).has(mobile.id)]).toEqual([3, false, false])
    expect(held(mac, profile).now!.out).toEqual([mobile.id])
    await pc.session.refresh()
    expect([pc.session.standing(profile), pc.session.standing(team)]).toEqual(['good', 'good'])
  })

  it('does not count as another computer that has the profiles', async () => {
    const mac = computer('Mac'), mobile = await (async () => { await mac.signIn(); await mac.session.createProfile('Personal'); return phone(cloud) })()
    await letPhoneIn(mac, mobile)
    expect(await outcome(mac.session.signOut())).toBe('only_key')
    await newCode(mac)
    expect(await outcome(mac.session.signOut())).toBe('ok')
  })

  it('is let in nowhere by a server that does not know how to change keys', async () => {
    const { mac, profile } = await twoComputers(), mobile = await phone(cloud)
    cloud.features = ['phones']
    const { changesKeys: _, ...own } = mac.own(), other = computer('Mac again')
    other.identity.write(own)
    await other.session.refresh()
    const { letters } = other.session.view().computers.find(({ id }) => id === mobile.id)!
    expect(await outcome(other.session.approve(mobile.id, letters!))).toBe('not_offered')
    expect([cloud.data.devices.get(mobile.id)!.state, there(profile).keyVersion]).toEqual(['pending', 1])
  })
})

describe('what a computer keeps', () => {
  it('has for an earlier Specrails the key that it knows, which writes nothing under others', async () => {
    const { mac, profile } = await twoComputers(), first = held(mac, profile).key
    await mac.session.changeKeys(); await mac.session.changeKeys()
    // It gives a profile whose version is not the one it holds for one that it has no key of.
    expect(held(mac, profile)).toMatchObject({ key: first, keyVersion: 1, name: 'Personal', now: { version: 3 } })
  })

  it('reads the ones that came later with the files of the computer it was copied from', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-keys-'))
    try {
      const file = path.join(folder, 'cloud.json'), old = computer('Mac', createIdentityFile(file, () => 'one')), pc = computer('PC')
      await old.signIn()
      const profile = await old.session.createProfile('Personal')
      await pc.signIn(); await letIn(old, pc)
      const copied = fs.readFileSync(file, 'utf8')
      await pc.session.changeKeys()
      await old.session.refresh()
      // What was copied is from before.
      const there = path.join(folder, 'next'), nextFile = path.join(there, 'cloud.json')
      fs.mkdirSync(there); fs.writeFileSync(nextFile, copied, { mode: 0o600 })
      const next = computer('Next', createIdentityFile(nextFile, () => 'another'))
      expect(await next.signIn()).toBe('in')
      expect([names(next), next.session.standing(profile), await reads(pc, next, profile)]).toEqual([['Personal'], 'good', true])

      // Signing out keeps what is only in the copy.
      const lost = 'AAAA' + b64(crypto.getRandomValues(new Uint8Array(27))), aside = fs.readdirSync(there).find(name => name.includes('another-computer'))!
      const kept = JSON.parse(fs.readFileSync(path.join(there, aside), 'utf8')) as CloudIdentity
      kept.profiles[profile]!.now = { ...held(next, profile).now!, key: lost }
      fs.writeFileSync(path.join(there, aside), JSON.stringify(kept), { mode: 0o600 })
      const again = computer('Next', createIdentityFile(nextFile, () => 'another'))
      await again.session.refresh()
      await again.session.signOut()
      expect(fs.readdirSync(there)).toEqual([aside])
    } finally { fs.rmSync(folder, { recursive: true, force: true }) }
  })

  it('renames a profile whose keys have just changed', async () => {
    const { mac, pc, profile } = await twoComputers()
    await mac.session.changeKeys()
    await pc.session.renameProfile(profile, 'Home')
    await mac.session.refresh()
    expect(names(mac)).toEqual(['Home'])
  })

  it('says who will not be given the new keys, because nobody compared its letters here', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(mac, mini); await pc.session.refresh()
    expect(pc.session.view().keys!.without).toEqual([{ id: idOf(mini), name: 'Mac mini' }])
    await pc.session.changeKeys()
    expect(envelopesOf(profile).has(idOf(mini))).toBe(false)
    expect(deviceOf(mini).state).toBe('approved')
    await refresh(mini)
    expect(mini.session.standing(profile)).toBe('waiting')
    await compareLetters(pc, mini)
    await refresh(pc, mini)
    expect(mini.session.standing(profile)).toBe('good')
  })
})
