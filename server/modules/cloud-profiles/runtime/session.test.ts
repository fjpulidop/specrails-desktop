import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as encryption from '../domain/encryption'
import { CloudRefusal, CloudUnreachable } from '../ports'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { createCloudApi } from './cloud-api'
import { createIdentityFile, createMemoryIdentity, type CloudIdentity, type IdentityStore } from './identity-file'
import { createCloudSession, type CloudSession } from './session'

const callback = 'http://127.0.0.1:4200/api/cloud/callback'
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const bytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))
const outcome = (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', error => error instanceof CloudRefusal ? error.code : error instanceof CloudUnreachable ? 'unreachable' : `unexpected ${String(error)}`)

let cloud: FakeCloud
let warnings: string[]
beforeEach(() => {
  cloud = startFakeCloud()
  warnings = []
  vi.spyOn(console, 'warn').mockImplementation((...parts) => { warnings.push(parts.join(' ')) })
})
afterEach(() => { vi.restoreAllMocks() })

/** A computer with Desktop. `restart()` is the same one after closing it: only what is on disk is left. */
interface Computer { name: string; identity: IdentityStore; session: CloudSession; changes: number; restart(): void; signIn(person?: string): Promise<string>; own(): CloudIdentity }
function computer(name: string, identity = createMemoryIdentity(), fetch = cloud.fetch): Computer {
  const as = (token: () => string | null) => createCloudApi({ server: () => cloud.url, token, fetch })
  const start = (): CloudSession => createCloudSession({
    api: as(() => identity.read()?.token ?? null), as: token => as(() => token),
    identity, server: () => cloud.url, device: () => ({ name, platform: 'test' }), changed: () => { self.changes++ },
  })
  const self: Computer = {
    name, identity, changes: 0, session: undefined as unknown as CloudSession,
    restart() { self.session = start() },
    signIn: person => self.session.finishSignIn(cloud.signIn(self.session.beginSignIn(callback).url, person)),
    own: () => identity.read()!,
  }
  self.session = start()
  return self
}
/** What syncing does with trust: what one wrote in the profiles reaches the other, if both can open one. */
async function syncTrust(...computers: Computer[]): Promise<void> {
  for (const from of computers) {
    for (const to of computers) {
      const shared = from.session.profiles().find(profile => profile.name !== null && to.session.profiles().some(other => other.id === profile.id && other.name !== null))
      if (from === to || !shared) continue
      const id = await (await from.session.cipher(shared.id))!.id('trust')
      for (const { name, content } of from.session.trustDocuments()) {
        const sealed = await (await from.session.cipher(shared.id))!.seal(id, 1, Buffer.from(JSON.stringify(content)))
        to.session.learnTrust(name, JSON.parse(Buffer.from(await (await to.session.cipher(shared.id))!.open(id, 1, sealed, 1)).toString()))
      }
    }
  }
}
/** A code that the person asks for, and says they have kept. */
async function newCode(of: Computer): Promise<string> {
  const code = await of.session.createRecovery()
  await of.session.recoveryKept(code)
  return code
}
const names = (of: Computer): Array<string | null> => of.session.profiles().map(profile => profile.name)
const deviceOf = (of: Computer) => cloud.data.devices.get(of.own().device.id)!
const envelopesOf = (profileId: string) => cloud.data.profiles.get(profileId)!.envelopes
const lettersOn = { waiting: (of: Computer, who: Computer) => of.session.view().approvers.find(approver => approver.id === who.own().device.id)?.letters, approving: (of: Computer, who: Computer) => of.session.view().computers.find(known => known.id === who.own().device.id)?.letters }

/** The person says yes on one of the two, having read there the letters of the other. */
const confirm = (on: Computer, who: Computer): Promise<void> => on.session.confirmApprover(who.own().device.id, lettersOn.waiting(on, who)!)
const approve = (on: Computer, who: Computer): Promise<void> => on.session.approve(who.own().device.id, lettersOn.approving(on, who)!)
const doubts = (of: Computer) => of.session.untrusted().map(({ id, why }) => [id, why])
/** The person compares the letters and says yes on both. */
async function letIn(approver: Computer, newcomer: Computer): Promise<void> {
  await approver.session.refresh()
  const read = lettersOn.approving(approver, newcomer)!
  expect(lettersOn.waiting(newcomer, approver)).toBe(read)
  await newcomer.session.confirmApprover(approver.own().device.id, read)
  await approver.session.approve(newcomer.own().device.id, read)
  expect(await newcomer.session.refresh()).toBe('in')
}
async function twoComputers(): Promise<{ mac: Computer; pc: Computer; profile: string }> {
  const mac = computer('Mac'), pc = computer('PC')
  await mac.signIn()
  const profile = await mac.session.createProfile('Personal')
  await pc.signIn()
  await letIn(mac, pc)
  await syncTrust(mac, pc)
  return { mac, pc, profile }
}

describe('signing in', () => {
  it('lets the first computer in, and says who it is', async () => {
    const mac = computer('Mac')
    expect(mac.session.view()).toEqual({ session: 'out', account: null, computers: [], left: [], approvers: [], recovery: { exists: false } })
    expect(await mac.signIn()).toBe('in')
    expect(mac.session.view()).toMatchObject({ session: 'in', account: { name: 'ana' }, computers: [{ name: 'Mac', platform: 'test', state: 'approved', here: true }], recovery: { exists: false } })
    expect(mac.session.deviceId()).toBe(mac.own().device.id)
    expect(mac.session.accountId()).toBe(mac.own().account.id)
    expect(cloud.requests.slice(0, 2)).toEqual(['POST /v1/auth/token', 'GET /v1/me'])
    expect(mac.changes).toBeGreaterThan(0)
    const before = mac.changes
    await mac.session.refresh()
    expect(mac.changes).toBe(before)
  })

  it('accepts several attempts at once, each one once, and never one it did not start', async () => {
    const mac = computer('Mac')
    const [first, second] = [mac.session.beginSignIn(callback).url, mac.session.beginSignIn(callback).url]
    const answer = cloud.signIn(first)
    expect(await mac.session.finishSignIn({ ...answer, state: 'x'.repeat(43) })).toBe('failed')
    expect(await mac.session.finishSignIn({ error: 'access_denied' })).toBe('failed')
    // Any page could have sent that: nothing is shown.
    expect(mac.session.view().signInError).toBeUndefined()
    // Twice at once, and the page reloaded later: it is the same answer, asked once.
    expect(await Promise.all([mac.session.finishSignIn(answer), mac.session.finishSignIn(answer)])).toEqual(['in', 'in'])
    expect(await mac.session.finishSignIn(answer)).toBe('in')
    expect(cloud.requests.filter(request => request.endsWith('/auth/token'))).toHaveLength(1)
    // The other window finishes too: it is the same computer, not a second one.
    const { id } = mac.own().device
    expect(await mac.session.finishSignIn(cloud.signIn(second))).toBe('in')
    expect(mac.own().device.id).toBe(id)
    expect(cloud.data.devices.size).toBe(1)
    // One that was left open and comes back too late does not say that it went wrong: it is in.
    mac.session.beginSignIn(callback)
    expect(mac.session.view().signInError).toBeUndefined()
    // After leaving, the page does not say that it is in.
    await mac.session.signOut()
    expect(await mac.session.finishSignIn(answer)).toBe('failed')
  })

  it('says why it did not work', async () => {
    const mac = computer('Mac')
    cloud.github = 'refused'
    expect(await mac.signIn()).toBe('failed')
    expect(mac.session.view().signInError).toBe('access_denied')
    cloud.github = 'down'
    expect(await mac.signIn()).toBe('failed')
    expect(mac.session.view().signInError).toBe('github_unavailable')
    cloud.github = 'ok'
    expect(await mac.signIn('stranger')).toBe('failed')
    expect(mac.session.view().signInError).toBe('not_invited')
    mac.session.beginSignIn(callback)
    expect(mac.session.view().signInError).toBeUndefined()
  })

  it('says that the account has no room for another computer', async () => {
    const { mac } = await twoComputers(), third = computer('Mini')
    cloud.limits.devices = 2
    expect([await third.signIn(), third.session.view().signInError]).toEqual(['failed', 'too_many_computers'])
    await mac.session.removeDevice([...cloud.data.devices.values()].find(device => device.name === 'PC')!.id)
    expect([await third.signIn(), third.session.view().signInError]).toEqual(['waiting', undefined])
  })

  it('refuses an attempt older than ten minutes', async () => {
    let time = 1_000_000
    const identity = createMemoryIdentity()
    const session = createCloudSession({ api: createCloudApi({ server: () => cloud.url, token: () => null, fetch: cloud.fetch }), identity, server: () => cloud.url, device: () => ({ name: 'Mac', platform: 'test' }), now: () => time, changed: () => {} })
    const answer = cloud.signIn(session.beginSignIn(callback).url)
    time += 10 * 60_000 + 1
    expect(await session.finishSignIn(answer)).toBe('failed')
    expect(session.view().signInError).toBe('failed')
    expect(identity.read()).toBeNull()
  })

  it('signs in from a computer whose name the server would not take', async () => {
    for (const [name, sent] of [['x'.repeat(200), 'x'.repeat(100)], ['  ', 'test']] as const) {
      cloud = startFakeCloud()
      const mac = computer(name)
      expect(await mac.signIn()).toBe('in')
      expect(deviceOf(mac).name).toBe(sent)
    }
  })

  it('works at the next attempt when the token was lost on the way', async () => {
    const mac = computer('Mac')
    cloud.failNext('after', { path: /auth\/token/ })
    expect(await mac.signIn()).toBe('failed')
    expect(mac.session.view()).toMatchObject({ session: 'out', signInError: 'failed' })
    expect(await mac.signIn()).toBe('in')
    expect(mac.session.view().computers).toHaveLength(1)
  })

  it('keeps the identity of each server, and never gives its token to another', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    const other = createCloudSession({ api: createCloudApi({ server: () => 'https://other.test', token: () => mac.own().token, fetch: cloud.fetch }), identity: mac.identity, server: () => 'https://other.test', device: () => ({ name: 'Mac', platform: 'test' }), changed: () => {} })
    const before = cloud.requests.length
    expect(await other.refresh()).toBe('out')
    expect(other.deviceId()).toBeNull()
    expect(cloud.requests).toHaveLength(before)
  })
})

describe('letting another computer in', () => {
  it.each(['the new one first', 'the old one first'])('opens the profiles once both have said yes, %s', async order => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal ñ')
    expect(await pc.signIn()).toBe('waiting')
    expect(names(pc)).toEqual([])
    expect(await outcome(pc.session.createProfile('Mine'))).toBe('device_pending')
    await mac.session.refresh()
    const read = lettersOn.approving(mac, pc)!
    expect(read).toMatch(/^(.{4}-){3}.{4}$/)
    expect(lettersOn.waiting(pc, mac)).toBe(read)
    const confirm = () => pc.session.confirmApprover(mac.own().device.id, read), approve = () => mac.session.approve(pc.own().device.id, read)
    if (order === 'the new one first') {
      await confirm()
      expect(pc.session.view()).toMatchObject({ session: 'waiting', approvers: [{ name: 'Mac', confirmed: true }] })
      await approve()
      expect(await pc.session.refresh()).toBe('in')
    } else {
      await approve()
      // The server lets it in, but here nobody has said that the Mac is the Mac.
      expect(await pc.session.refresh()).toBe('waiting')
      expect(pc.session.view().approvers).toMatchObject([{ name: 'Mac', letters: read, confirmed: false }])
      expect(names(pc)).toEqual([null])
      await confirm()
    }
    expect(pc.session.view()).toMatchObject({ session: 'in', approvers: [] })
    expect(names(pc)).toEqual(['Personal ñ'])
    // Pressed twice.
    await confirm(); await approve()
    expect(pc.own().profiles[profile]!.key).toBe(mac.own().profiles[profile]!.key)
    expect(mac.session.view().computers.map(({ name, state, letters }) => [name, state, letters])).toEqual([['Mac', 'approved', undefined], ['PC', 'approved', undefined]])
  })

  it('spells each pair once', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn(); await pc.signIn()
    const spelled = vi.spyOn(globalThis.crypto.subtle, 'deriveBits')
    await mac.session.refresh()
    const slow = () => spelled.mock.calls.filter(([algorithm]) => (algorithm as { name: string }).name === 'PBKDF2').length
    expect(slow()).toBe(2)
    await mac.session.refresh(); await mac.session.refresh()
    expect(slow()).toBe(2)
  })

  it('spells every pair in its own way: letters that were seen once say nothing of the next ones', async () => {
    const mac = computer('Mac'), mini = computer('Mac mini'), pc = computer('PC')
    await mac.signIn()
    await mac.session.createProfile('Personal')
    await mini.signIn(); await letIn(mac, mini)
    await pc.signIn()
    // Otherwise a key with the letters of the Mac could be looked for since the day it came in, and one for the PC be ready in a table.
    const [first, second] = [mac, mini].map(other => lettersOn.waiting(pc, other)!.split('-'))
    expect(first!.filter((group, at) => group === second![at])).toEqual([])
    await mac.session.refresh(); await mini.session.refresh()
    expect([mac, mini].map(other => lettersOn.approving(other, pc)!.split('-'))).toEqual([first, second])
  })

  it('does not accept letters other than the ones on this screen', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn(); await pc.signIn(); await mac.session.refresh()
    expect(await outcome(mac.session.approve(pc.own().device.id, 'AAAA-AAAA-AAAA-AAAA'))).toBe('letters_differ')
    expect(await outcome(pc.session.confirmApprover(mac.own().device.id, 'AAAA-AAAA-AAAA-AAAA'))).toBe('letters_differ')
    expect(await outcome(mac.session.approve(crypto.randomUUID(), 'AAAA-AAAA-AAAA-AAAA'))).toBe('not_found')
    expect(deviceOf(pc).state).toBe('pending')
    expect(Object.keys(mac.own().trusted)).toHaveLength(1)
  })

  it('reaches a third one through the profiles, without comparing with every computer', async () => {
    const { mac, pc, profile } = await twoComputers()
    const mini = computer('Mac mini')
    await mini.signIn()
    await letIn(mac, mini)
    await pc.session.refresh()
    expect(doubts(pc)).toEqual([[mini.own().device.id, 'unknown']])
    await syncTrust(mac, pc, mini)
    await Promise.all([mac, pc, mini].map(each => each.session.refresh()))
    expect([mac, pc, mini].map(each => Object.keys(each.own().trusted).length)).toEqual([3, 3, 3])
    expect(pc.session.untrusted()).toEqual([])
    // A profile made by one reaches the other two.
    const later = await pc.session.createProfile('Team')
    await Promise.all([mac, mini].map(each => each.session.refresh()))
    expect([mac, mini].map(names)).toEqual([['Personal', 'Team'], ['Personal', 'Team']])
    expect([...envelopesOf(later).values()].every(envelope => envelope.senderId === pc.own().device.id)).toBe(true)
    expect(await mini.session.cipher(profile)).toBe(await mini.session.cipher(profile))
  })

  it('waits for the person to confirm the computer that did let it in, when it was not the one they had confirmed', async () => {
    const { mac, pc: mini } = await twoComputers(), pc = computer('PC')
    await pc.signIn()
    await mini.session.refresh()
    const read = lettersOn.approving(mini, pc)!
    await pc.session.confirmApprover(mac.own().device.id, lettersOn.waiting(pc, mac)!)
    // The Mac was asleep, so they let it in from the other one.
    await mini.session.approve(pc.own().device.id, read)
    for (const closed of [false, true]) {
      if (closed) pc.restart()
      expect(await pc.session.refresh()).toBe('waiting')
      expect(pc.session.view().approvers.map(({ name, confirmed }) => [name, confirmed])).toEqual([['Mac', true], ['PC', false]])
    }
    await pc.session.confirmApprover(mini.own().device.id, read)
    expect(pc.session.view().session).toBe('in')
    expect(names(pc)).toEqual(['Personal'])
  })

  it('leaves the first key of a computer to the one that let it in: it would not open what another one seals', async () => {
    const mac = computer('Mac'), pc = computer('PC'), mini = computer('Mac mini')
    await mac.signIn()
    for (const each of [pc, mini]) { await each.signIn(); await letIn(mac, each) }
    // There was no profile to tell PC and mini about each other, and the first one is not of who knows both.
    const profile = await pc.session.createProfile('Personal')
    cloud.failNext('broken', { path: /PUT .*envelopes/ })
    await mac.session.refresh()
    await syncTrust(mac, pc)
    expect(pc.own().trusted[mini.own().device.id]).toBeDefined()
    await pc.session.refresh()
    expect(envelopesOf(profile).has(mini.own().device.id)).toBe(false)
    await mac.session.refresh(); await mini.session.refresh()
    expect(names(mini)).toEqual(['Personal'])
    // From then on it knows them all, and anyone will do.
    await syncTrust(mac, pc, mini)
    const late = await pc.session.createProfile('Late')
    expect(envelopesOf(late).has(mini.own().device.id)).toBe(true)
    await mini.session.refresh()
    expect(names(mini)).toEqual(['Personal', 'Late'])
  })

  it('goes on after closing either in the middle', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn()
    await mac.session.createProfile('Personal')
    await pc.signIn(); await mac.session.refresh()
    await confirm(pc, mac)
    // Approved, and closed before giving it the key.
    cloud.failNext('before', { path: /PUT .*envelopes/ })
    await approve(mac, pc)
    mac.restart(); pc.restart()
    expect(pc.session.view().session).toBe('waiting')
    // The server lets it in, but there is still nothing it can read.
    expect(await pc.session.refresh()).toBe('waiting')
    await mac.session.refresh()
    expect(await pc.session.refresh()).toBe('in')
    expect(names(pc)).toEqual(['Personal'])
  })
})

describe('while it waits', () => {
  it('says that there is a recovery code when the server does, or when it could not be asked', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn(); await mac.session.createProfile('Personal'); await pc.signIn()
    expect(pc.session.view()).toMatchObject({ session: 'waiting', recovery: { exists: false } })
    const code = await newCode(mac)
    await pc.session.refresh()
    // Nobody vouches for it here: only who has the code knows.
    expect(pc.session.view()).toMatchObject({ session: 'waiting', recovery: { exists: true } })
    pc.restart()
    expect(pc.session.view()).toMatchObject({ session: 'waiting', recovery: { exists: true } })
    await pc.session.useRecovery(code)
    expect(pc.session.view()).toMatchObject({ session: 'in', recovery: { exists: true } })
  })
  it('never says that the letters differ when that is not what happened', async () => {
    const { mac, pc } = await twoComputers(), mini = computer('Mini')
    const code = await newCode(mac)
    await mini.signIn()
    const read = lettersOn.waiting(mini, pc)!
    // It came in with the code, while the other window still had the letters.
    await mini.session.useRecovery(code)
    await mini.session.confirmApprover(pc.own().device.id, read)
    expect(mini.session.view().session).toBe('in')
    await expect(mini.session.confirmApprover('nobody', read)).rejects.toMatchObject({ code: 'not_found' })
    await mac.session.refresh(); await mac.session.removeDevice(mini.own().device.id)
    expect(await mini.session.refresh()).toBe('out')
    for (const asked of [() => mini.session.confirmApprover(pc.own().device.id, read), () => mini.session.useRecovery(code), () => mini.session.approve(pc.own().device.id, read), () => mini.session.createProfile('Work')])
      await expect(asked()).rejects.toMatchObject({ code: 'signed_out' })
  })
})

describe('a dishonest host', () => {
  it('that swaps the key of a computer is seen in the letters, and gets nothing', async () => {
    const mac = computer('Mac'), pc = computer('PC'), host = await encryption.createKeyPair()
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal')
    await pc.signIn()
    const real = deviceOf(pc).publicKey
    deviceOf(pc).publicKey = b64(host.publicKey)
    await mac.session.refresh()
    expect(lettersOn.approving(mac, pc)).not.toBe(lettersOn.waiting(pc, mac))
    // Even if the server shows the real one later, the letters already on the screen stay.
    const shown = lettersOn.approving(mac, pc)
    deviceOf(pc).publicKey = real
    await mac.session.refresh()
    expect(lettersOn.approving(mac, pc)).toBe(shown)
    expect(doubts(mac)).toEqual([[pc.own().device.id, 'other_key']])
    expect(envelopesOf(profile).size).toBe(1)
  })

  it('that swaps it after the letters were read gets nothing either', async () => {
    const mac = computer('Mac'), pc = computer('PC'), host = await encryption.createKeyPair()
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal')
    await pc.signIn(); await mac.session.refresh()
    const { id } = pc.own().device, real = deviceOf(pc).publicKey, read = lettersOn.approving(mac, pc)!
    deviceOf(pc).publicKey = b64(host.publicKey)
    await mac.session.refresh()
    await mac.session.approve(id, read)
    // What is trusted is what the person compared.
    expect(mac.own().trusted[id]).toBe(real)
    expect(envelopesOf(profile).has(id)).toBe(false)
    expect(doubts(mac)).toEqual([[id, 'other_key']])
    expect(warnings.join()).toContain(id)
    deviceOf(pc).publicKey = real
    await mac.session.refresh()
    expect(envelopesOf(profile).has(id)).toBe(true)
    expect(mac.session.untrusted()).toEqual([])
  })

  it('lets the person compare the letters of two computers that are in already', async () => {
    const { mac, pc } = await twoComputers(), mini = computer('Mini')
    await mini.signIn(); await letIn(mac, mini); await syncTrust(mac, pc, mini); await syncTrust(mac, pc, mini)
    await Promise.all([pc, mini].map(each => each.session.refresh()))
    const row = (of: Computer, who: Computer) => of.session.view().computers.find(({ id }) => id === who.own().device.id)!, id = mini.own().device.id
    // The one that let both in has nothing left to compare; these two know of each other only because it said so.
    expect([row(mac, pc), row(mac, mini)].map(({ compared, compare }) => [compared, compare])).toEqual([[true, undefined], [true, undefined]])
    const read = row(pc, mini).compare!
    expect(read).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/)
    expect(row(mini, pc).compare).toBe(read)
    expect(pc.session.compared(id)).toBeNull()
    expect(await outcome(pc.session.compare(id, 'AAAA-AAAA-AAAA-AAAA'))).toBe('letters_differ')
    expect(await outcome(pc.session.compare(pc.own().device.id, read))).toBe('not_found')
    expect(await outcome(pc.session.compare(crypto.randomUUID(), read))).toBe('not_found')
    await pc.session.compare(id, read)
    expect(pc.session.compared(id)).toMatchObject({ id, name: 'Mini' })
    expect(row(pc, mini)).toMatchObject({ compared: true })
    expect(row(pc, mini).compare).toBeUndefined()
    // Only here: on the other one the person has not said anything yet.
    expect(mini.session.compared(pc.own().device.id)).toBeNull()
    await pc.session.compare(id, 'anything: it was said already')
  })

  it('shows other letters when the server gives another key for one that is in, and that key is not taken', async () => {
    const { mac, pc } = await twoComputers(), mini = computer('Mini')
    await mini.signIn(); await letIn(mac, mini)
    deviceOf(mini).publicKey = b64((await encryption.createKeyPair()).publicKey)
    await pc.session.refresh()
    const of = (who: Computer, other: Computer) => who.session.view().computers.find(({ id }) => id === other.own().device.id)?.compare
    deviceOf(mini).publicKey = mini.own().publicKey
    await Promise.all([pc, mini].map(each => each.session.refresh()))
    expect(of(mini, pc)).toBeDefined()
    expect(of(pc, mini)).not.toBe(of(mini, pc))
    expect(await outcome(pc.session.compare(mini.own().device.id, of(mini, pc)!))).toBe('letters_differ')
  })

  it('says what the server knows how to do, and nothing when it is the first version', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    expect(mac.session.offers('orders')).toBe(false)
  })

  it('gives nobody to write to but a computer whose letters were compared here, and that is still in', async () => {
    const { mac, pc } = await twoComputers(), [macId, pcId] = [mac, pc].map(each => each.own().device.id) as [string, string]
    expect(mac.session.self()).toMatchObject({ id: macId, accountId: mac.own().account.id, publicKey: bytes(mac.own().publicKey) })
    expect(mac.session.compared(pcId)).toEqual({ id: pcId, publicKey: bytes(pc.own().publicKey), kind: 'computer', name: 'PC' })
    // One that a profile speaks of, itself, or a word that every object answers to.
    const other = crypto.randomUUID()
    mac.session.learnTrust(`trust/${other}`, { publicKey: b64((await encryption.createKeyPair()).publicKey) })
    expect(mac.own().trusted[other]).toBeDefined()
    expect([other, macId, 'constructor'].map(id => mac.session.compared(id))).toEqual([null, null, null])
    await mac.session.removeDevice(pcId)
    expect(mac.session.compared(pcId)).toBeNull()
    await outcome(pc.session.refresh())
    expect(pc.session.self()).toBeNull()
  })

  it('that adds a computer of its own is not given the keys, and an approver of its own opens nothing', async () => {
    const { mac, pc, profile } = await twoComputers(), host = await encryption.createKeyPair(), ghost = crypto.randomUUID()
    cloud.data.devices.set(ghost, { ...deviceOf(mac), id: ghost, name: 'ghost', token: null, publicKey: b64(host.publicKey) })
    await Promise.all([mac, pc].map(each => each.session.refresh()))
    expect(envelopesOf(profile).has(ghost)).toBe(false)
    expect(doubts(mac)).toEqual([[ghost, 'unknown']])
    // It plants a profile whose key it knows, as if the ghost, or the Mac, had made it.
    const planted = crypto.randomUUID(), key = encryption.createProfileKey(), keys = await encryption.firstKeys(planted, key), cipher = await encryption.profileCipher(planted, keys)
    const sealedKey = b64(await encryption.sealProfileKeys(keys, host, { publicKey: bytes(pc.own().publicKey), recipientId: pc.own().device.id, kind: 'computer' }, planted))
    for (const senderId of [ghost, mac.own().device.id]) {
      cloud.data.profiles.set(planted, { ...cloud.data.profiles.get(profile)!, id: planted, createdAt: Date.now() * 2, sealedName: b64(await cipher.sealName('Trap')), records: new Map(), claims: new Map(), batches: new Map(), envelopes: new Map([[pc.own().device.id, { keyVersion: 1, senderId, sealedKey }]]) })
      expect(await pc.session.refresh()).toBe('in')
      expect(names(pc)).toEqual(['Personal', null])
      expect(await pc.session.cipher(planted)).toBeNull()
    }
    expect(warnings.join()).toContain(planted)
  })

  it('that changes what is already trusted is ignored', async () => {
    const { mac, pc, profile } = await twoComputers(), host = b64((await encryption.createKeyPair()).publicKey), before = structuredClone(pc.own())
    deviceOf(mac).publicKey = host
    pc.session.learnTrust(`trust/${mac.own().device.id}`, { publicKey: host })
    pc.session.learnTrust(`trust/${pc.own().device.id}`, { publicKey: host })
    pc.session.learnTrust('trust/not-an-id', { publicKey: host })
    for (const content of [null, 'x', [], { publicKey: 3 }]) pc.session.learnTrust(`trust/${crypto.randomUUID()}`, content)
    await pc.session.refresh()
    expect(pc.own().trusted).toEqual(before.trusted)
    expect(doubts(pc)).toEqual([[mac.own().device.id, 'other_key']])
    // Nor is the key it holds given as if it were another one.
    Object.assign(cloud.data.profiles.get(profile)!, { keyVersion: 2 })
    await mac.session.refresh()
    expect([...envelopesOf(profile).values()].map(envelope => envelope.keyVersion)).toEqual([1, 1])
    Object.assign(cloud.data.profiles.get(profile)!, { keyVersion: 1 })
    // Nor is a key it already had replaced by another one.
    envelopesOf(profile).get(pc.own().device.id)!.sealedKey = b64(Buffer.alloc(120, 7))
    await pc.session.refresh()
    expect(pc.own().profiles).toEqual(before.profiles)
  })

  it('that brings back a computer the person removed does not get it the new profiles, from any other computer', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini'), late = computer('Late')
    await mini.signIn()
    await letIn(mac, mini)
    await syncTrust(mac, pc, mini)
    const { id } = pc.own().device, before = structuredClone(deviceOf(pc))
    await mac.session.removeDevice(id)
    // As if it had gone back to a copy from before.
    cloud.data.devices.set(id, structuredClone(before))
    await syncTrust(mac, mini)
    await late.signIn()
    await letIn(mini, late)
    await syncTrust(mac, mini, late)
    for (const each of [mac, mini, late]) {
      // It does not take a no either: they ask for it again, and it goes on listing it.
      const lie = async (): Promise<void> => { cloud.data.devices.set(id, structuredClone(before)); cloud.failNext('broken', { path: /DELETE .*devices/ }); await each.session.refresh() }
      await lie()
      const made = await each.session.createProfile(`Of ${each.name}`)
      for (const other of [mac, mini, late]) { cloud.data.devices.set(id, structuredClone(before)); await other.session.refresh() }
      expect(envelopesOf(made).has(id)).toBe(false)
      expect(each.own().trusted[id]).toBeUndefined()
      await lie()
      console.log(each.name, each.session.view().session, each.own().computers[id], cloud.requests.slice(-12));       expect(doubts(each)).toEqual([[id, 'removed']])
    }
    cloud.data.devices.set(id, structuredClone(before))
    // The removed one, that can still open the old profile, does not write itself back in it.
    await pc.session.refresh()
    await syncTrust(mac, pc)
    expect(pc.session.trustDocuments().map(document => document.name)).not.toContain(`trust/${id}`)
    expect(await pc.session.cipher(profile)).not.toBeNull()
  })

  it('that lets in again a computer the person removed is asked to remove it, by whoever knows', async () => {
    const { mac, pc } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(mac, mini); await syncTrust(mac, pc, mini)
    const { id } = pc.own().device, before = structuredClone(deviceOf(pc))
    await mac.session.removeDevice(id)
    await syncTrust(mac, mini)
    for (const each of [mac, mini]) {
      cloud.data.devices.set(id, structuredClone(before))
      await each.session.refresh()
      expect(each.session.view().computers.map(({ name }) => name)).not.toContain('PC')
      expect(await pc.session.refresh()).toBe('out')
    }
  })

  it('that loses the answer of a removal does not keep it from the others', async () => {
    const { mac, pc } = await twoComputers(), { id } = pc.own().device
    await newCode(pc)
    await syncTrust(mac, pc); await mac.session.refresh()
    const code = mac.own().recovery!.publicKey
    cloud.failNext('after', { path: /DELETE .*devices/ })
    expect(await outcome(mac.session.removeDevice(id))).toBe('unreachable')
    mac.restart()
    await mac.session.refresh()
    // It is not on the list any more, so nobody can ask for it again.
    expect(mac.session.view().computers).toHaveLength(1)
    expect(mac.session.trustDocuments()).toEqual(expect.arrayContaining([{ name: `trust/${id}`, content: { removed: true } }, { name: 'trust/recovery', content: { retired: [code] } }]))
  })

  it('that says no to a removal leaves everything as it was, and one that was never asked for changes nothing', async () => {
    const { mac, pc } = await twoComputers(), { id } = pc.own().device
    cloud.failNext('broken', { path: /DELETE .*devices/ })
    expect(await outcome(mac.session.removeDevice(id))).toBe('internal')
    await mac.session.refresh()
    expect(mac.own().trusted[id]).toBeDefined()
    // Only that one could open this profile: the person did not remove it, whatever happens to it later.
    envelopesOf(await pc.session.createProfile('Team')).delete(mac.own().device.id)
    expect(await outcome(mac.session.removeDevice(id))).toBe('only_key')
    cloud.data.devices.delete(id)
    await mac.session.refresh()
    expect(mac.own().computers[id]).toMatchObject({ removed: false })
    expect(mac.session.trustDocuments().map(document => document.name)).toContain(`trust/${id}`)
    const before = structuredClone(mac.own())
    for (const unknown of [crypto.randomUUID(), 'constructor', '__proto__', '']) expect(await outcome(mac.session.removeDevice(unknown))).toBe('not_found')
    expect(mac.own()).toEqual(before)
  })

  it('that calls the code in force by a word every object answers to does not make one up', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    await mac.session.createProfile('Personal')
    // It is good base64 too.
    cloud.data.recovery.set(mac.own().account.id, { ...cloud.data.recovery.get(mac.own().account.id)!, publicKey: 'toString' })
    expect(await mac.session.refresh()).toBe('in')
    expect(mac.session.view().recovery.exists).toBe(false)
    expect(mac.own().recovery).toBeNull()
    expect(await outcome(mac.session.signOut())).toBe('only_key')
  })

  it('is told apart: what it does that has no honest reason, and what may only be late', async () => {
    let time = 1_800_000_000_000
    const identity = createMemoryIdentity(), { mac, pc } = await twoComputers()
    identity.write(mac.own())
    const session = createCloudSession({ api: createCloudApi({ server: () => cloud.url, token: () => identity.read()!.token, fetch: cloud.fetch }), identity, server: () => cloud.url, device: () => ({ name: 'Mac', platform: 'test' }), now: () => time, changed: () => {} })
    await session.refresh()
    expect(session.untrusted()).toEqual([])
    const ghost = crypto.randomUUID()
    cloud.data.devices.set(ghost, { ...deviceOf(pc), id: ghost, name: 'Ghost', token: null, publicKey: b64((await encryption.createKeyPair()).publicKey) })
    const since = new Date(time).toISOString()
    for (let minute = 0; minute < 3; minute++) {
      await session.refresh()
      expect(session.untrusted()).toEqual([{ id: ghost, name: 'Ghost', why: 'unknown', since }])
      time += 60_000
    }
    // A computer that is trusted vouches for it, and later it goes back to being nobody.
    session.learnTrust(`trust/${ghost}`, { publicKey: cloud.data.devices.get(ghost)!.publicKey })
    await session.refresh()
    expect(session.untrusted()).toEqual([])
    cloud.data.devices.get(ghost)!.publicKey = deviceOf(pc).publicKey
    await session.refresh()
    expect(session.untrusted()).toEqual([{ id: ghost, name: 'Ghost', why: 'other_key', since: new Date(time).toISOString() }])
  })

  it('that says a computer was removed is not believed by the others through this one', async () => {
    const { mac, pc } = await twoComputers(), { id } = mac.own().device
    deviceOf(mac).state = 'revoked'
    await pc.session.refresh()
    expect(pc.own().trusted[id]).toBeUndefined()
    expect(pc.session.trustDocuments().map(document => document.name)).toEqual([`trust/${pc.own().device.id}`])
  })

  it('that puts an old recovery code back in force does not get it the new profiles', async () => {
    const { mac, pc } = await twoComputers(), account = mac.own().account.id
    await newCode(mac)
    await syncTrust(mac, pc); await pc.session.refresh()
    const old = structuredClone(cloud.data.recovery.get(account)!)
    await newCode(mac)
    await syncTrust(mac, pc); await pc.session.refresh()
    const replaced = structuredClone(cloud.data.recovery.get(account)!)
    // The person removes the one that made both: whoever has it may know the codes.
    await pc.session.removeDevice(mac.own().device.id)
    const mini = computer('Mac mini')
    await mini.signIn(); await letIn(pc, mini); await syncTrust(pc, mini)
    for (const back of [old, replaced]) {
      cloud.data.recovery.set(account, back)
      for (const each of [pc, mini]) {
        await each.session.refresh()
        const made = await each.session.createProfile(`Of ${each.name}`)
        expect(envelopesOf(made).has(account)).toBe(false)
        // The code the person has is not that one.
        expect(each.session.view().recovery.exists).toBe(false)
      }
    }
    const code = await newCode(mini)
    await syncTrust(mini, pc); await pc.session.refresh()
    expect(pc.session.view().recovery.exists).toBe(true)
    const late = await pc.session.createProfile('Late')
    expect(envelopesOf(late).has(account)).toBe(true)
    const next = computer('Next')
    await next.signIn()
    expect(await outcome(next.session.useRecovery(code))).toBe('ok')
  })

  it('that plants a recovery key of its own is not given the profiles', async () => {
    const { mac, pc, profile } = await twoComputers(), account = mac.own().account.id
    const host = await encryption.createRecovery(account)
    cloud.data.recovery.set(account, { publicKey: b64(host.publicKey), sealedKey: b64(host.sealedKey), proof: b64(host.proof), deviceId: mac.own().device.id })
    await mac.session.refresh(); await pc.session.refresh()
    expect(envelopesOf(profile).has(account)).toBe(false)
    expect(mac.session.trustDocuments().map(document => document.name)).not.toContain('trust/recovery')
  })
})

describe('the recovery code', () => {
  it('lets a new computer in when there is no other, and gives it everything', async () => {
    const { mac, pc, profile } = await twoComputers()
    const code = await newCode(mac)
    expect(mac.session.view().recovery.exists).toBe(true)
    // It also opens what is made after it, by a computer that only read about it.
    await pc.session.refresh()
    await syncTrust(mac, pc)
    await pc.session.createProfile('Team')
    const mini = computer('Mac mini')
    expect(await mini.signIn()).toBe('waiting')
    for (const wrong of ['nonsense', '0'.repeat(32)]) expect(await outcome(mini.session.useRecovery(wrong))).toBe('wrong_recovery_code')
    expect(mini.session.view().session).toBe('waiting')
    // As a person would copy it.
    await mini.session.useRecovery(` ${code.toLowerCase().replaceAll('-', ' ')} `)
    expect(mini.session.view()).toMatchObject({ session: 'in', recovery: { exists: true } })
    expect(names(mini)).toEqual(['Personal', 'Team'])
    expect(envelopesOf(profile).get(mini.own().device.id)!.senderId).toBe(mini.own().device.id)
    // Everything still opens after closing it, now with its own key.
    mini.restart()
    expect(await mini.session.refresh()).toBe('in')
    expect(names(mini)).toEqual(['Personal', 'Team'])
    await syncTrust(mac, mini)
    expect(Object.keys(mini.own().trusted)).toHaveLength(3)
    expect(mini.session.trustDocuments().find(document => document.name === 'trust/recovery')).toEqual(mac.session.trustDocuments().find(document => document.name === 'trust/recovery'))
  })

  it.each(['before', 'after'] as const)('is shown only once it is in force, also when the answer is lost %s it is', async when => {
    const { mac, profile } = await twoComputers()
    cloud.failNext(when, { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    const { code } = mac.own().pendingRecovery!
    // The person has not seen it.
    expect(mac.session.view().recovery.exists).toBe(false)
    mac.restart()
    await mac.session.refresh()
    expect(cloud.data.recovery.get(mac.own().account.id)?.publicKey).toBe(when === 'after' ? mac.own().pendingRecovery!.publicKey : undefined)
    expect(mac.session.view().recovery.exists).toBe(false)
    expect(await newCode(mac)).toBe(code)
    expect(mac.session.view().recovery.exists).toBe(true)
    expect(cloud.requests.filter(request => request === 'PUT /v1/recovery')).toHaveLength(when === 'before' ? 2 : 1)
    expect(envelopesOf(profile).has(mac.own().account.id)).toBe(true)
    // The next time it is another one.
    expect(await newCode(mac)).not.toBe(code)
  })

  it('does not exist, and is given again, until whoever asked for it says it is kept', async () => {
    const mac = computer('Mac')
    await mac.signIn(); await mac.session.createProfile('Personal')
    const old = await newCode(mac), code = await mac.session.createRecovery()
    // The call was cancelled or the window closed: the old one opens nothing now, and nobody has this one.
    const nobodyHasIt = async (): Promise<void> => {
      expect(mac.session.view().recovery.exists).toBe(false)
      expect(mac.session.trustDocuments().map(({ name }) => name)).not.toContain('trust/recovery')
      expect(await outcome(mac.session.signOut())).toBe('only_key')
      expect(await mac.session.createRecovery()).toBe(code)
    }
    await nobodyHasIt()
    mac.restart(); await mac.session.refresh()
    await nobodyHasIt()
    // A dialog that was left open, with the one before.
    await mac.session.recoveryKept(old)
    await nobodyHasIt()
    // Said in the window of an app that has just started, before it has heard from the server.
    mac.restart()
    await mac.session.recoveryKept(code)
    expect(mac.own().pendingRecovery).toBeNull()
    expect(mac.session.view().recovery.exists).toBe(true)
    // Said twice, it is not of the next one.
    const next = await mac.session.createRecovery()
    expect(next).not.toBe(code)
    await mac.session.recoveryKept(code)
    expect(mac.session.view().recovery.exists).toBe(false)
    await mac.session.recoveryKept(next)
    expect(await outcome(mac.session.signOut())).toBe('ok')
    const mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(next))).toBe('ok')
  })

  it('that nobody kept is not said to be good after another computer replaced it, and then goes with the rest', async () => {
    const { mac, pc } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn(); await letIn(mac, mini); await syncTrust(mac, mini, pc)
    const lost = await mac.session.createRecovery()
    await newCode(pc)
    await mac.session.refresh(); await syncTrust(pc, mac, mini)
    await mac.session.recoveryKept(lost)
    expect(mac.own().pendingRecovery).toMatchObject({ code: lost })
    // Every code there was is told to be no good: this one would not be believed later.
    await mac.session.removeDevice(pc.own().device.id)
    await syncTrust(mac, mini)
    const code = await newCode(mac)
    expect(code).not.toBe(lost)
    for (let round = 0; round < 2; round++) {
      await mini.session.refresh(); await syncTrust(mac, mini); await syncTrust(mini, mac); await mac.session.refresh()
    }
    for (const each of [mac, mini]) expect([each.name, each.session.view().recovery.exists]).toEqual([each.name, true])
  })

  it('never replaces the one another computer made meanwhile', async () => {
    const { mac, pc } = await twoComputers()
    cloud.failNext('before', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    const code = await newCode(pc), inForce = cloud.data.recovery.get(pc.own().account.id)!.publicKey
    await mac.session.refresh()
    expect(cloud.data.recovery.get(pc.own().account.id)!.publicKey).toBe(inForce)
    await syncTrust(pc, mac)
    expect(mac.session.view().recovery.exists).toBe(true)
    const mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(code))).toBe('ok')
  })

  it('is never shown when the server could not put it in force', async () => {
    const { mac } = await twoComputers()
    cloud.failNext('before', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    cloud.failNext('broken', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('internal')
    const code = await newCode(mac), mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(code))).toBe('ok')
  })

  it('that failed does not take the place, later and by itself, of the one the person wrote down', async () => {
    const { mac } = await twoComputers(), code = await newCode(mac)
    cloud.failNext('before', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    await mac.session.refresh()
    mac.restart()
    await mac.session.refresh()
    expect(mac.session.view().recovery.exists).toBe(true)
    const mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(code))).toBe('ok')
    // Nor does it keep the person from leaving.
    expect(await outcome(mac.session.signOut())).toBe('ok')
  })

  it('that is in force but nobody has seen is announced to nobody, and the old one is not said to work', async () => {
    const { mac, pc } = await twoComputers()
    await newCode(mac)
    await syncTrust(mac, pc); await pc.session.refresh()
    expect(pc.session.view().recovery.exists).toBe(true)
    cloud.failNext('after', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    await mac.session.refresh(); await pc.session.refresh()
    await syncTrust(mac, pc)
    for (const each of [mac, pc]) expect(each.session.view().recovery.exists).toBe(false)
    await newCode(mac)
    await syncTrust(mac, pc); await pc.session.refresh()
    for (const each of [mac, pc]) expect(each.session.view().recovery.exists).toBe(true)
  })

  it('does not exist for a computer that would give it no profile', async () => {
    const { mac, pc } = await twoComputers()
    // Left before telling anybody which code it had made.
    await newCode(mac)
    await pc.session.refresh()
    expect(envelopesOf(await pc.session.createProfile('Late')).has(pc.own().account.id)).toBe(false)
    expect(pc.session.view().recovery.exists).toBe(false)
  })

  it('can be typed again when the answer was lost, also after confirming a computer that is not there to let it in', async () => {
    const { mac } = await twoComputers(), code = await newCode(mac), mini = computer('Mac mini')
    await mini.signIn()
    await confirm(mini, mac)
    cloud.failNext('after', { path: /POST .*recovery/ })
    expect(await outcome(mini.session.useRecovery(code))).toBe('unreachable')
    expect(await mini.session.refresh()).toBe('waiting')
    expect(await outcome(mini.session.useRecovery(code))).toBe('ok')
    expect(mini.session.view().session).toBe('in')
    expect(names(mini)).toEqual(['Personal'])
  })

  it('lets the computer in at once, also when the network is lost right after', async () => {
    const { mac } = await twoComputers(), code = await newCode(mac), mini = computer('Mac mini')
    await mini.signIn()
    await confirm(mini, mac)
    cloud.failNext('after', { path: /POST .*recovery/ })
    await outcome(mini.session.useRecovery(code))
    await mini.session.refresh()
    cloud.failNext('before', { path: /GET .*me/ })
    await mini.session.useRecovery(code)
    expect(mini.session.view().session).toBe('in')
  })

  it('can be typed again on a computer that came in with it when there was no profile yet', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn()
    const code = await newCode(mac)
    await pc.signIn()
    await pc.session.useRecovery(code)
    expect(pc.session.view().session).toBe('in')
    // Nothing had told them about each other, so it is given nothing.
    await mac.session.createProfile('Personal')
    expect(await pc.session.refresh()).toBe('waiting')
    await pc.session.useRecovery(code)
    expect(pc.session.view().session).toBe('in')
    expect(names(pc)).toEqual(['Personal'])
  })

  it('that failed is as good as any when it is asked for again after removing a computer', async () => {
    const { mac, pc } = await twoComputers()
    cloud.failNext('before', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    await mac.session.removeDevice(pc.own().device.id)
    await newCode(mac)
    expect(mac.session.view().recovery.exists).toBe(true)
    expect(envelopesOf(await mac.session.createProfile('Late')).has(mac.own().account.id)).toBe(true)
  })

  it('reaches the person also when nobody else can be told', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {}), identity = createMemoryIdentity()
    let broken = false
    const session = createCloudSession({ api: createCloudApi({ server: () => cloud.url, token: () => identity.read()?.token ?? null, fetch: cloud.fetch }), identity, server: () => cloud.url, device: () => ({ name: 'Mac', platform: 'test' }), changed: () => { if (broken) throw new Error('the database is locked') } })
    await session.finishSignIn(cloud.signIn(session.beginSignIn(callback).url))
    broken = true
    const code = await session.createRecovery(), pc = computer('PC')
    await session.recoveryKept(code)
    expect(session.view().recovery.exists).toBe(true)
    expect(said).toHaveBeenCalled()
    await pc.signIn()
    expect(await outcome(pc.session.useRecovery(code))).toBe('ok')
  })

  it('is the same for two windows that ask at once', async () => {
    const { mac } = await twoComputers()
    const [first, second] = await Promise.all([mac.session.createRecovery(), mac.session.createRecovery()])
    expect(first).toBe(second)
    await mac.session.recoveryKept(first)
    expect(await mac.session.createRecovery()).not.toBe(first)
  })

  it('changes for everybody when it is made again, and an old one does not come back', async () => {
    const { mac, pc } = await twoComputers()
    const recoveryOf = (of: Computer) => of.session.trustDocuments().find(document => document.name === 'trust/recovery')
    const old = await newCode(mac)
    await syncTrust(mac, pc); await pc.session.refresh()
    const oldDocument = recoveryOf(pc)!
    const current = await newCode(mac)
    // It arrives before this computer has heard from the server: neither is offered until it is known which one is good.
    pc.session.learnTrust('trust/recovery', recoveryOf(mac)!.content)
    expect(recoveryOf(pc)).toBeUndefined()
    await pc.session.refresh()
    expect(recoveryOf(pc)).toEqual(recoveryOf(mac))
    // Another profile still had the old one.
    pc.session.learnTrust('trust/recovery', oldDocument.content)
    await pc.session.refresh()
    expect(recoveryOf(pc)).toEqual(recoveryOf(mac))
    const mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(old))).toBe('wrong_recovery_code')
    expect(await outcome(mini.session.useRecovery(current))).toBe('ok')
  })

  it('opens too the profile that another computer makes just before it is in force', async () => {
    const { mac, pc, profile } = await twoComputers()
    let made = ''
    const late = computer('PC', pc.identity, (async (input: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && input.endsWith('/recovery') && !made) made = await mac.session.createProfile('Work')
      return cloud.fetch(input, init)
    }) as typeof cloud.fetch)
    await late.session.refresh()
    const code = await newCode(late), mini = computer('Mini')
    await mini.signIn(); await mini.session.useRecovery(code)
    expect(mini.session.profiles().map(({ id, name }) => [id, name])).toEqual(expect.arrayContaining([[profile, 'Personal'], [made, 'Work']]))
  })
  it('is not made when a profile would be left out, and then the one there was goes on', async () => {
    const { mac, pc } = await twoComputers()
    const code = await newCode(mac)
    await pc.session.refresh()
    cloud.failNext('before', { path: /PUT .*envelopes/ })
    await pc.session.createProfile('Team')
    expect(await outcome(mac.session.createRecovery())).toBe('no_key')
    expect(mac.own().pendingRecovery).toBeNull()
    expect(mac.session.view().recovery.exists).toBe(true)
    const mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(code))).toBe('ok')
  })

  it('that opens something else than what was sealed changes nothing here', async () => {
    const { mac } = await twoComputers(), code = await newCode(mac)
    cloud.data.recovery.get(mac.own().account.id)!.sealedKey = b64(Buffer.alloc(200, 3))
    const mini = computer('Mac mini')
    await mini.signIn()
    expect(await outcome(mini.session.useRecovery(code))).toBe('recovery_damaged')
    expect(mini.own().profiles).toEqual({})
    expect(await mini.session.refresh()).toBe('waiting')
  })
})

describe('profiles', () => {
  it.each(['before', 'after'] as const)('are made once, also when the answer is lost %s', async when => {
    const mac = computer('Mac')
    await mac.signIn()
    cloud.failNext(when, { path: /POST .*profiles/ })
    expect(await outcome(mac.session.createProfile('Personal'))).toBe('unreachable')
    const [id] = Object.keys(mac.own().profiles)
    mac.restart()
    await mac.session.refresh()
    expect(names(mac)).toEqual(when === 'after' ? ['Personal'] : [])
    expect(await mac.session.createProfile('Personal')).toBe(id)
    expect(cloud.data.profiles.size).toBe(1)
    expect(names(mac)).toEqual(['Personal'])
    // Asked on purpose, there may be two with the same name.
    expect(await mac.session.createProfile('Personal')).not.toBe(id)
    expect(cloud.data.profiles.size).toBe(2)
  })

  it('say where the server has them, and that they moved is not told as a change', async () => {
    const { mac, profile } = await twoComputers()
    await mac.session.refresh()
    const told = mac.changes
    Object.assign(cloud.data.profiles.get(profile)!, { seq: 7, tag: '00112233445566ff' })
    await mac.session.refresh()
    expect([mac.session.profiles(), mac.changes]).toEqual([[{ id: profile, name: 'Personal', format: 1, position: 0, seq: 7, tag: '00112233445566ff' }], told])
    Object.assign(cloud.data.profiles.get(profile)!, { format: 2 })
    await mac.session.refresh()
    expect(mac.changes).toBe(told + 1)
  })
  it('are made once when two windows ask at once', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    const [first, second] = await Promise.all([mac.session.createProfile('Personal'), mac.session.createProfile('Personal')])
    expect(first).toBe(second)
    expect(names(mac)).toEqual(['Personal'])
  })

  it('are recognised after a lost answer, also when there was room for just that one', async () => {
    cloud = startFakeCloud({ limits: { profiles: 1 } })
    const mac = computer('Mac')
    await mac.signIn()
    cloud.failNext('after', { path: /POST .*profiles/ })
    expect(await outcome(mac.session.createProfile('Personal'))).toBe('unreachable')
    expect(await outcome(mac.session.createProfile('Personal'))).toBe('ok')
    expect(names(mac)).toEqual(['Personal'])
  })

  it('reach the others when one of the computers has a key that is not one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { mac, pc } = await twoComputers(), id = '11111111-2222-4333-8444-555555555555'
    cloud.data.devices.set(id, { ...structuredClone(deviceOf(pc)), id, publicKey: 'AAAA' })
    mac.session.learnTrust(`trust/${id}`, { publicKey: 'AAAA' })
    const made = await mac.session.createProfile('Late')
    expect(await outcome(mac.session.refresh())).toBe('ok')
    expect(envelopesOf(made).has(pc.own().device.id)).toBe(true)
  })

  it('go on when the server cannot take the keys of another computer yet', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn()
    await mac.session.createProfile('Personal')
    await pc.signIn(); await mac.session.refresh()
    cloud.failNext('broken', { times: 2, path: /PUT .*envelopes/ })
    await confirm(pc, mac)
    await approve(mac, pc)
    expect(await outcome(mac.session.refresh())).toBe('ok')
    await mac.session.refresh(); await pc.session.refresh()
    expect(names(pc)).toEqual(['Personal'])
  })

  it('leave nothing here when the server does not want one more', async () => {
    cloud = startFakeCloud({ limits: { profiles: 1 } })
    const mac = computer('Mac')
    await mac.signIn()
    await mac.session.createProfile('One')
    expect(await outcome(mac.session.createProfile('Two'))).toBe('too_many_profiles')
    expect(Object.keys(mac.own().profiles)).toHaveLength(1)
  })

  it('are all listed after making one just after starting', async () => {
    const { mac } = await twoComputers()
    mac.restart()
    expect(mac.session.profiles()).toEqual([])
    cloud.failNext('before', { path: /GET .*devices/ })
    expect(await outcome(mac.session.createProfile('Team'))).toBe('unreachable')
    await mac.session.createProfile('Team')
    expect(mac.session.profiles().map(({ name, position, format, seq }) => [name, position, format, seq])).toEqual([['Personal', 0, 1, 0], ['Team', 1, 1, 0]])
  })

  it('change their name and go, for every computer', async () => {
    const { mac, pc, profile } = await twoComputers()
    await pc.session.renameProfile(profile, 'Home')
    expect(names(pc)).toEqual(['Home'])
    await mac.session.refresh()
    expect(names(mac)).toEqual(['Home'])
    cloud.failNext('after', { path: /DELETE .*profiles/ })
    expect(await outcome(mac.session.deleteProfile(profile))).toBe('unreachable')
    await mac.session.deleteProfile(profile)
    expect(names(mac)).toEqual([])
    expect(await mac.session.cipher(profile)).toBeNull()
    await pc.session.refresh()
    expect(names(pc)).toEqual([])
    expect(await outcome(pc.session.renameProfile(crypto.randomUUID(), 'x'))).toBe('no_key')
  })
})

describe('leaving', () => {
  it('a removed computer is trusted by nobody any more, and its name stays known', async () => {
    const { mac, pc, profile } = await twoComputers(), mini = computer('Mac mini')
    await mini.signIn()
    await letIn(mac, mini)
    await syncTrust(mac, pc, mini)
    const { id } = pc.own().device, document = mac.session.trustDocuments().find(({ name }) => name === `trust/${id}`)!
    cloud.failNext('after', { path: /DELETE .*devices/ })
    expect(await outcome(mac.session.removeDevice(id))).toBe('unreachable')
    await mac.session.removeDevice(id)
    await mini.session.refresh()
    for (const left of [mac, mini]) {
      // It is still written in the profile, and the server could list it again.
      left.session.learnTrust(document.name, document.content)
      expect(left.session.trustDocuments().find(({ name }) => name === document.name)?.content).toEqual(left === mac ? { removed: true } : undefined)
      left.restart()
      expect(left.session.computerName(id)).toBe('PC')
      // Before the account is asked again it has nobody in it, and that this one left is known.
      expect(left.session.view()).toMatchObject({ computers: [], left: [id] })
      await left.session.refresh()
      expect(left.session.view().computers.map(({ name }) => name)).not.toContain('PC')
    }
    Object.assign(cloud.data.devices.get(id)!, { state: 'approved' })
    await mac.session.refresh()
    expect(mac.session.view().left).toEqual([id])
    expect(envelopesOf(profile).has(id)).toBe(false)
    expect(await outcome(mac.session.approve(id, 'AAAA-AAAA-AAAA-AAAA'))).toBe('not_found')
  })

  it('what it had sealed before being removed still opens', async () => {
    const { mac, pc } = await twoComputers()
    await pc.session.createProfile('Team')
    await syncTrust(mac, pc)
    const mini = computer('Mac mini')
    await mini.signIn()
    await letIn(mac, mini)
    await syncTrust(mac, pc, mini)
    await pc.session.refresh()
    await pc.session.createProfile('Late')
    await mac.session.refresh()
    await mac.session.removeDevice(pc.own().device.id)
    await mini.session.refresh()
    expect(names(mini)).toEqual(['Personal', 'Team', 'Late'])
    expect(Object.keys(mini.own().trusted)).not.toContain(pc.own().device.id)
  })

  it('takes with it the recovery code it had set', async () => {
    const { mac, pc } = await twoComputers()
    await newCode(pc)
    await syncTrust(mac, pc); await mac.session.refresh()
    expect(mac.session.view().recovery.exists).toBe(true)
    await mac.session.removeDevice(pc.own().device.id)
    expect(mac.session.view().recovery.exists).toBe(false)
    expect(mac.session.trustDocuments().find(({ name }) => name === 'trust/recovery')?.content).toEqual({ retired: [expect.any(String)] })
  })

  it('the one that was removed is out, says so, and keeps its keys', async () => {
    const { mac, pc, profile } = await twoComputers()
    await mac.session.removeDevice(pc.own().device.id)
    expect(await pc.session.refresh()).toBe('out')
    expect(pc.session.view()).toEqual({ session: 'out', account: null, signInError: 'signed_out', computers: [], left: [], approvers: [], recovery: { exists: false } })
    expect(await pc.session.cipher(profile)).not.toBeNull()
    // Signing in again is a new computer, that somebody has to let in.
    expect(await pc.signIn()).toBe('waiting')
    expect(pc.session.view().signInError).toBeUndefined()
    await letIn(mac, pc)
    expect(names(pc)).toEqual(['Personal'])
  })

  it('the reason why it is out is not on the screen while the person tries again', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    cloud.data.devices.clear()
    expect(await mac.session.refresh()).toBe('out')
    expect(mac.session.view().signInError).toBe('signed_out')
    const { url } = mac.session.beginSignIn(callback)
    expect(mac.session.view()).toMatchObject({ session: 'out' })
    expect(mac.session.view().signInError).toBeUndefined()
    cloud.github = 'refused'
    expect(await mac.session.finishSignIn(cloud.signIn(url))).toBe('failed')
    expect(mac.session.view().signInError).toBe('access_denied')
  })

  it('a person who is no longer invited is out until they are again, without signing in as another computer', async () => {
    const { mac } = await twoComputers(), { id } = mac.own().device
    cloud.invited.delete('ana')
    expect(await mac.session.refresh()).toBe('out')
    expect(mac.session.view().signInError).toBe('not_invited')
    expect(await mac.signIn()).toBe('failed')
    expect(mac.session.view().signInError).toBe('not_invited')
    cloud.invited.add('ana')
    expect(await mac.signIn()).toBe('in')
    expect(mac.own().device.id).toBe(id)
  })

  it('does not lose the only key by signing out, unless the person insists', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal')
    expect(await outcome(mac.session.signOut())).toBe('only_key')
    expect(await mac.session.refresh()).toBe('in')
    // In force for the server, but nobody has seen the code yet.
    cloud.failNext('after', { path: /PUT .*recovery/ })
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    expect(await outcome(mac.session.signOut())).toBe('only_key')
    await newCode(mac)
    await mac.session.signOut()
    expect(mac.identity.read()).toBeNull()
    expect(mac.session.view()).toMatchObject({ session: 'out', computers: [] })
    expect(cloud.data.profiles.has(profile)).toBe(true)
    await mac.session.signOut()

    cloud = startFakeCloud()
    const pc = computer('PC')
    await pc.signIn()
    await pc.session.createProfile('Personal')
    cloud.offline = true
    expect(await outcome(pc.session.signOut())).toBe('unreachable')
    expect(pc.identity.read()).not.toBeNull()
    await pc.session.signOut({ force: true })
    expect(pc.identity.read()).toBeNull()
  })
})

describe('what is only here', () => {
  it('is not lost with a computer that was let in and never finished coming in', async () => {
    const mac = computer('Mac'), pc = computer('PC')
    await mac.signIn()
    await mac.session.createProfile('Personal')
    await pc.signIn(); await mac.session.refresh()
    await approve(mac, pc)
    // The server counts it: it has given it the key. But there nobody has said yet that the Mac is the Mac, and without it nobody can.
    expect(await outcome(mac.session.signOut())).toBe('only_key')
    expect(await mac.session.refresh()).toBe('in')
    await pc.session.refresh()
    await confirm(pc, mac)
    // Nor until this computer knows.
    expect(await outcome(mac.session.signOut())).toBe('only_key')
    await syncTrust(pc, mac)
    expect(await outcome(mac.session.signOut())).toBe('ok')
    expect(await pc.session.refresh()).toBe('in')
    expect(names(pc)).toEqual(['Personal'])
    // And there it is the last one.
    expect(await outcome(pc.session.signOut())).toBe('only_key')
  })

  it('is not lost with a code nobody here can say the person has', async () => {
    const { mac, pc } = await twoComputers()
    // Made there just before it broke: it is in force, and nothing says who has it.
    await newCode(pc)
    await pc.session.signOut({ force: true })
    await mac.session.refresh()
    expect(mac.session.view().recovery.exists).toBe(false)
    expect(await outcome(mac.session.signOut())).toBe('only_key')
    await newCode(mac)
    expect(await outcome(mac.session.signOut())).toBe('ok')
  })

  it('is not lost by leaving a computer the server no longer knows, unless the person insists', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal')
    Object.assign(deviceOf(mac), { state: 'revoked', token: null })
    for (const closed of [false, true]) {
      if (closed) mac.restart()
      expect(await outcome(mac.session.signOut())).toBe('only_key')
      expect(mac.own().profiles[profile]).toBeDefined()
    }
    await mac.session.signOut({ force: true })
    expect(mac.identity.read()).toBeNull()
  })
})

/** The computer is switched off, or its disk fails, at the n-th thing it does from `arm(n)`: asking the server or writing. */
function fragile(kept = createMemoryIdentity()): { identity: IdentityStore; fetch: typeof fetch; arm(step: number, when: 'before' | 'after', stays: boolean): void; rest(): number } {
  let left = Infinity, moment: 'before' | 'after' = 'before', dead = false, once = false, steps = 0
  function step<T>(work: () => T): T {
    if (dead) throw new Error('it is off')
    steps++
    const last = --left < 0
    if (last) { left = Infinity; dead = !once }
    if (last && moment === 'before') throw new Error('it is off')
    const done = work()
    if (last) { if (done instanceof Promise) return done.then(() => { throw new Error('it is off') }) as T; throw new Error('it is off') }
    return done
  }
  return {
    identity: { ...kept, write: identity => step(() => { kept.write(identity) }) },
    fetch: (async (input, init) => step(() => cloud.fetch(input, init))) as typeof fetch,
    arm(at, when, stays) { left = at; moment = when; once = stays; steps = 0 },
    rest() { left = Infinity; dead = false; return steps },
  }
}
describe.each([['is switched off', false], ['cannot reach the server or its disk', true]] as const)('a computer that %s at any moment', (_, stays) => {
  // The letters are slow on purpose, and here nobody looks for them.
  beforeEach(() => {
    const { subtle } = globalThis.crypto, derive = subtle.deriveBits.bind(subtle)
    vi.spyOn(subtle, 'deriveBits').mockImplementation((algorithm, key, length) => derive((algorithm as Pbkdf2Params).iterations ? { ...algorithm as Pbkdf2Params, iterations: 1 } : algorithm, key, length!))
  })
  /** `act` until it is done without anything going wrong; `again` is what the person does after each time it goes wrong. */
  async function everyStep(world: () => Promise<{ act: () => Promise<unknown>; again: () => Promise<void>; who: Computer; power: ReturnType<typeof fragile>; good: () => Promise<void> }>): Promise<number> {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let tried = 0
    for (const when of ['before', 'after'] as const) {
      for (let at = 0; ; at++) {
        cloud = startFakeCloud()
        const { act, again, who, power, good } = await world()
        power.arm(at, when, stays)
        await act().catch(() => undefined)
        const done = power.rest() <= at
        if (!stays) who.restart()
        await again()
        try { await good() } catch (error) { throw new Error(`stopped ${when} step ${at}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }) }
        tried++
        if (done) break
      }
    }
    return tried
  }
  const signedInAgain = async (who: Computer): Promise<void> => { if (await who.session.refresh().catch(() => 'out') === 'out') await who.signIn() }

  it('signs in and makes its first profile, once', async () => {
    expect(await everyStep(async () => {
      const power = fragile(), who = computer('Mac', power.identity, power.fetch)
      const act = async (): Promise<unknown> => { await who.signIn(); return who.session.createProfile('Personal') }
      return { who, power, act, again: async () => { await signedInAgain(who); if (!names(who).includes('Personal')) await who.session.createProfile('Personal') }, good: async () => {
        expect(who.session.view().session).toBe('in')
        expect(names(who)).toEqual(['Personal'])
        expect(cloud.data.profiles.size).toBe(1)
      } }
    })).toBeGreaterThan(20)
  })

  it('comes in with the letters', async () => {
    expect(await everyStep(async () => {
      const mac = computer('Mac'), power = fragile(), who = computer('PC', power.identity, power.fetch)
      await mac.signIn(); await mac.session.createProfile('Personal'); await who.signIn(); await mac.session.refresh()
      await approve(mac, who)
      const act = (): Promise<unknown> => confirm(who, mac)
      return { who, power, act, again: async () => { if (await who.session.refresh() !== 'in') await act() }, good: async () => { expect(who.session.view().session).toBe('in'); expect(names(who)).toEqual(['Personal']) } }
    })).toBeGreaterThan(8)
  })

  it('lets another one in', async () => {
    expect(await everyStep(async () => {
      const pc = computer('PC'), power = fragile(), who = computer('Mac', power.identity, power.fetch)
      await who.signIn(); await who.session.createProfile('Personal'); await pc.signIn(); await who.session.refresh()
      await confirm(pc, who)
      const act = (): Promise<unknown> => approve(who, pc)
      return { who, power, act, again: async () => { await who.session.refresh(); if (lettersOn.approving(who, pc)) await act() }, good: async () => { expect(await pc.session.refresh()).toBe('in'); expect(names(pc)).toEqual(['Personal']) } }
    })).toBeGreaterThan(10)
  })

  it('makes a recovery code, and the one the person gets works', async () => {
    expect(await everyStep(async () => {
      const power = fragile(), who = computer('Mac', power.identity, power.fetch)
      await who.signIn(); await who.session.createProfile('Personal')
      const old = await newCode(who)
      let code: string | undefined
      const act = async (): Promise<void> => { code = await who.session.createRecovery(); await who.session.recoveryKept(code) }
      return { who, power, act, again: async () => { await who.session.refresh(); if (!code || !who.session.view().recovery.exists) await act() }, good: async () => {
        expect(who.session.view().recovery.exists).toBe(true)
        const pc = computer('PC')
        await pc.signIn()
        expect(await outcome(pc.session.useRecovery(old))).toBe('wrong_recovery_code')
        expect(await outcome(pc.session.useRecovery(code!))).toBe('ok')
        expect(names(pc)).toEqual(['Personal'])
      } }
    })).toBeGreaterThan(12)
  })

  it('comes in with the recovery code', async () => {
    expect(await everyStep(async () => {
      const mac = computer('Mac'), power = fragile(), who = computer('PC', power.identity, power.fetch)
      await mac.signIn(); await mac.session.createProfile('Personal')
      const code = await newCode(mac)
      await who.signIn()
      const act = (): Promise<unknown> => who.session.useRecovery(code)
      return { who, power, act, again: async () => { if (await who.session.refresh() !== 'in') await act() }, good: async () => { expect(await who.session.refresh()).toBe('in'); expect(names(who)).toEqual(['Personal']) } }
    })).toBeGreaterThan(12)
  })

  it('removes another one, for everybody', async () => {
    expect(await everyStep(async () => {
      const pc = computer('PC'), power = fragile(), who = computer('Mac', power.identity, power.fetch)
      await who.signIn(); await who.session.createProfile('Personal'); await pc.signIn(); await letIn(who, pc)
      const { id } = pc.own().device, act = (): Promise<unknown> => who.session.removeDevice(id)
      // What is on the screen is all the person knows.
      return { who, power, act, again: async () => { await who.session.refresh(); if (who.session.view().computers.some(item => item.id === id)) await act() }, good: async () => {
        expect(await pc.session.refresh()).toBe('out')
        expect(who.session.trustDocuments()).toContainEqual({ name: `trust/${id}`, content: { removed: true } })
      } }
    })).toBeGreaterThan(8)
  })

  it('leaves, and only then its keys are gone', async () => {
    expect(await everyStep(async () => {
      const power = fragile(), who = computer('Mac', power.identity, power.fetch)
      await who.signIn(); await who.session.createProfile('Personal')
      const code = await newCode(who), act = (): Promise<unknown> => who.session.signOut()
      return { who, power, act, again: async () => { if (who.identity.read()) await act() }, good: async () => {
        expect(who.identity.read()).toBeNull()
        const pc = computer('PC')
        await pc.signIn()
        expect(await outcome(pc.session.useRecovery(code))).toBe('ok')
        expect(names(pc)).toEqual(['Personal'])
      } }
    })).toBeGreaterThan(8)
  })
})

describe('without a network', () => {
  it('says so, and gives nothing for lost', async () => {
    const { mac, pc, profile } = await twoComputers(), before = structuredClone(mac.own())
    cloud.offline = true
    expect(await outcome(mac.session.refresh())).toBe('unreachable')
    expect(names(mac)).toEqual(['Personal'])
    expect(mac.session.view()).toMatchObject({ session: 'in', computers: [{ name: 'Mac' }, { name: 'PC' }] })
    mac.restart()
    expect(await outcome(mac.session.refresh())).toBe('unreachable')
    expect(mac.session.view()).toMatchObject({ session: 'in', account: { name: 'ana' } })
    expect(await mac.session.cipher(profile)).not.toBeNull()
    expect(mac.session.computerName(pc.own().device.id)).toBe('PC')
    expect(mac.own()).toEqual(before)
    expect(await outcome(mac.session.createRecovery())).toBe('unreachable')
    expect(mac.own().pendingRecovery).toBeNull()
    cloud.offline = false
    expect(await mac.session.refresh()).toBe('in')
    expect(names(mac)).toEqual(['Personal'])
  })

  it('does one thing at a time, whoever asks', async () => {
    const mac = computer('Mac')
    await mac.signIn()
    const ids = await Promise.all([mac.session.refresh(), mac.session.createProfile('One'), mac.session.createProfile('Two'), mac.session.refresh(), mac.session.createRecovery()])
    const first = ids[4]
    await mac.session.recoveryKept(first)
    expect(names(mac)).toEqual(['One', 'Two'])
    expect(Object.keys(mac.own().profiles)).toEqual([ids[1], ids[2]])
    expect(envelopesOf(ids[1] as string).size).toBe(2)
    const second = await newCode(mac)
    const pc = computer('PC')
    await pc.signIn()
    expect(await outcome(pc.session.useRecovery(first))).toBe('wrong_recovery_code')
    expect(await outcome(pc.session.useRecovery(second))).toBe('ok')
  })
})

describe('the file with the secrets', () => {
  let folder: string, file: string
  beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-identity-')); file = path.join(folder, 'cloud.json') })
  // One of them makes it read-only, and may fail before giving it back.
  afterEach(() => { fs.chmodSync(folder, 0o700); fs.rmSync(folder, { recursive: true, force: true }) })

  it('is only for the person, survives closing the app and goes with the session', async () => {
    const mac = computer('Mac', createIdentityFile(file))
    await mac.signIn()
    await mac.session.createProfile('Personal')
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    const again = computer('Mac', createIdentityFile(file))
    expect(await again.session.refresh()).toBe('in')
    expect(names(again)).toEqual(['Personal'])
    await again.session.signOut({ force: true })
    expect(fs.readdirSync(folder)).toEqual([])
    expect(createIdentityFile(file).read()).toBeNull()
  })

  it('is set aside when it is damaged, and that is said without its content', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const content of ['{"token":"SECRET', '{"token":"SECRET"}']) {
      fs.writeFileSync(file, content)
      const mac = computer('Mac', createIdentityFile(file))
      expect(mac.session.view().session).toBe('out')
      expect(fs.existsSync(file)).toBe(false)
      const [aside] = fs.readdirSync(folder)
      expect(aside).toMatch(/^cloud\.json\.damaged-\d+$/)
      expect(fs.readFileSync(path.join(folder, aside!), 'utf8')).toBe(content)
      expect(await mac.signIn()).toBe('in')
      fs.rmSync(path.join(folder, aside!)); fs.rmSync(file)
      cloud = startFakeCloud()
    }
    expect(said).toHaveBeenCalledTimes(2)
    expect(said.mock.calls.join()).not.toContain('SECRET')
  })

  it('survives whatever the server says', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const mac = computer('Mac', createIdentityFile(file))
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal'), own = deviceOf(mac), account = cloud.data.accounts.get(own.accountId)!
    const lies: Array<[object, string, unknown]> = [
      [account, 'name', undefined], [account, 'name', null], [own, 'name', undefined], [own, 'name', 7], [own, 'id', '__proto__'], [own, 'seenAt', 'yesterday'], [own, 'seenAt', undefined], [own, 'publicKey', undefined], [cloud.data.profiles.get(profile)!, 'keyVersion', '1'],
    ]
    for (const [where, field, lie] of lies) {
      const truth = (where as Record<string, unknown>)[field]
      Object.assign(where, { [field]: lie })
      expect(await outcome(mac.session.refresh())).toBe('unreachable')
      expect(mac.session.view().session).toBe('in')
      expect(createIdentityFile(file).read()?.profiles[profile]?.key, `${field} ${String(lie)}`).toBeTruthy()
      Object.assign(where, { [field]: truth })
    }
    expect(await mac.session.refresh()).toBe('in')
  })

  it('keeps the keys it had when the person signs in again because the server did not know this computer', async () => {
    const mac = computer('Mac', createIdentityFile(file))
    await mac.signIn()
    const profile = await mac.session.createProfile('Personal'), { key } = mac.own().profiles[profile]!
    // It went back to a copy from before this computer.
    cloud.data.devices.clear()
    expect(await mac.session.refresh()).toBe('out')
    expect(await mac.signIn()).not.toBe('failed')
    const aside = fs.readdirSync(folder).filter(name => name !== path.basename(file))
    expect(aside).toHaveLength(1)
    expect(JSON.parse(fs.readFileSync(path.join(folder, aside[0]!), 'utf8')).profiles[profile].key).toBe(key)
    if (process.platform !== 'win32') expect(fs.statSync(path.join(folder, aside[0]!)).mode & 0o777).toBe(0o600)
  })

  it('is never replaced by something that could not be read back', () => {
    const store = createIdentityFile(file), whole = { server: 's', token: 't', publicKey: 'k', privateKey: 'k', account: { id: 'a', name: 'ana' }, device: { id: 'd', name: 'Mac', state: 'approved' as const }, trusted: {}, compared: [], recovery: null, recoveryKeys: {}, pendingRecovery: null, profiles: {}, computers: {} }
    store.write(whole)
    expect(() => store.write({ ...whole, account: { id: 'a', name: undefined as unknown as string } })).toThrow()
    expect(store.read()).toEqual(whole)
    expect(createIdentityFile(file).read()).toEqual(whole)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('does not stop the app when it is damaged and cannot be set aside', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fs.writeFileSync(file, '{')
    fs.chmodSync(folder, 0o500)
    const mac = computer('Mac', createIdentityFile(file))
    expect(mac.session.view().session).toBe('out')
    fs.chmodSync(folder, 0o700)
    expect(await mac.signIn()).toBe('in')
    expect(fs.readdirSync(folder)).toHaveLength(2)
  })

  it('takes no trust document that would leave it unreadable', async () => {
    const mac = computer('Mac', createIdentityFile(file)), id = crypto.randomUUID()
    await mac.signIn()
    mac.session.learnTrust(`trust/${id}`, { publicKey: '' })
    mac.session.learnTrust('trust/recovery', { publicKey: 'AAAA', seal: '', retired: ['', 7] })
    expect(mac.own()).toMatchObject({ recoveryKeys: {}, computers: {} })
    expect(mac.own().trusted[id]).toBeUndefined()
  })

  it('goes on being the one there was when the disk is full', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mac = computer('Mac', createIdentityFile(file))
    await mac.signIn()
    await mac.session.createProfile('Personal')
    const before = fs.readFileSync(file, 'utf8'), full = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }) })
    expect(await outcome(mac.session.createRecovery())).toContain('ENOSPC')
    expect(await outcome(mac.session.createProfile('Team'))).toContain('ENOSPC')
    // Nothing was asked that could not be remembered.
    expect(cloud.data.recovery.size).toBe(0)
    expect(cloud.data.profiles.size).toBe(1)
    cloud.data.devices.clear()
    await mac.session.refresh()
    expect(await mac.signIn()).toBe('failed')
    full.mockRestore()
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    expect(fs.readdirSync(folder)).toEqual(['cloud.json'])
    expect(createIdentityFile(file).read()).toEqual(mac.own())
  })

  it('forgets the keys wherever they are when the person leaves, unless they are nowhere else', async () => {
    const mac = computer('Mac'), pc = computer('PC', createIdentityFile(file))
    await mac.signIn()
    await mac.session.createProfile('Personal')
    await pc.signIn(); await letIn(mac, pc)
    const again = async (): Promise<void> => { await mac.session.removeDevice(pc.own().device.id); expect(await pc.session.refresh()).toBe('out'); expect(await pc.signIn()).toBe('waiting') }
    await again()
    expect(fs.readdirSync(folder)).toHaveLength(2)
    // It is not in yet: what it was before has the only keys it knows of.
    await pc.session.signOut()
    expect(fs.readdirSync(folder)).toEqual([expect.stringMatching(/^cloud\.json\.former-\d+$/)])
    await pc.signIn(); await letIn(mac, pc); await syncTrust(mac, pc)
    fs.writeFileSync(`${file}.former-1`, JSON.stringify({ ...pc.own(), account: { id: crypto.randomUUID(), name: 'eva' } }))
    await pc.session.signOut()
    expect(fs.readdirSync(folder)).toEqual(['cloud.json.former-1'])
  })

  it('never puts one that is set aside in the place of another', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    for (const content of ['one', 'two', 'three']) { fs.writeFileSync(file, content); expect(createIdentityFile(file).read()).toBeNull() }
    expect(fs.readdirSync(folder).map(name => fs.readFileSync(path.join(folder, name), 'utf8')).sort()).toEqual(['one', 'three', 'two'])
  })

  it('never says a secret: not in the log, not on the screen, not in an address, not in what fails', async () => {
    const said: unknown[] = [], note = (...parts: unknown[]): void => { said.push(...parts.map(part => part instanceof Error ? `${part.message} ${part.stack}` : part)) }
    for (const how of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, how).mockImplementation(note)
    const secrets = new Set<string>(), learn = (own: CloudIdentity | null): void => {
      if (own) for (const secret of [own.token, own.privateKey, ...Object.values(own.profiles).map(({ key }) => key), ...Object.values(own.recoveryKeys), own.pendingRecovery?.code, own.pendingRecovery?.seal, own.pendingRecovery?.proof]) if (secret) secrets.add(secret)
    }
    const fetching = cloud.fetch, watched = (name: string): Computer => {
      const store = createIdentityFile(path.join(folder, `${name}.json`))
      return computer(name, { ...store, write: identity => { learn(identity); store.write(identity) } }, (async (input, init) => { said.push(String(input)); return fetching(input, init) }) as typeof fetch)
    }
    const mac = watched('Mac'), pc = watched('PC'), look = (): void => { for (const each of [mac, pc]) said.push(JSON.stringify([each.session.view(), each.session.untrusted(), each.session.profiles()])) }
    const tryIt = async (work: Promise<unknown>): Promise<void> => { try { await work } catch (error) { note(error) } look() }
    const begun = mac.session.beginSignIn(callback)
    said.push(begun.url)
    await tryIt(mac.session.finishSignIn(cloud.signIn(begun.url)))
    await tryIt(mac.session.createProfile('Personal'))
    cloud.failNext('after', { path: /PUT .*recovery/ }); await tryIt(mac.session.createRecovery())
    const code = await newCode(mac)
    secrets.add(code)
    await tryIt(pc.signIn())
    for (const wrong of ['nonsense', code.replace(/^./, first => first === '0' ? '1' : '0')]) await tryIt(pc.session.useRecovery(wrong))
    await tryIt(pc.session.useRecovery(code))
    await syncTrust(mac, pc)
    deviceOf(mac).publicKey = b64(Buffer.alloc(65, 4))
    cloud.data.profiles.values().next().value!.sealedName = b64(Buffer.alloc(40, 9))
    await tryIt(pc.session.refresh())
    const full = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('ENOSPC: no space left on device') })
    await tryIt(pc.session.createRecovery()); await tryIt(pc.session.createProfile('Team'))
    full.mockRestore()
    fs.writeFileSync(path.join(folder, 'PC.json'), JSON.stringify({ ...pc.own(), account: 7 }))
    createIdentityFile(path.join(folder, 'PC.json')).read()
    await tryIt(mac.session.signOut())
    expect(secrets.size).toBeGreaterThan(6)
    expect(said.length).toBeGreaterThan(40)
    const everything = said.map(String).join('\n')
    // As they are, and as they would be in an address.
    for (const secret of secrets) for (const written of [secret, encodeURIComponent(secret), secret.replaceAll('-', '')]) expect(everything).not.toContain(written)
  })

  describe('copied to another computer', () => {
    /** The Mac's folder, whole, on another computer. The old one goes on. */
    const machines = { mac: 'machine of the Mac', next: 'machine of the next one' }
    let old: Computer, profile: string, there: string
    const onNext = (fetch = cloud.fetch, identity = createIdentityFile(there, () => machines.next)): Computer => computer('Next', identity, fetch)
    const copyFolder = (): void => { fs.mkdirSync(path.dirname(there), { recursive: true }); for (const name of fs.readdirSync(folder)) if (name.startsWith('cloud.json')) fs.copyFileSync(path.join(folder, name), path.join(path.dirname(there), name)) }
    const setAside = (): string[] => fs.readdirSync(path.dirname(there)).filter(name => name !== 'cloud.json')
    beforeEach(async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      there = path.join(folder, 'next', 'cloud.json')
      old = computer('Mac', createIdentityFile(file, () => machines.mac))
      await old.signIn()
      profile = await old.session.createProfile('Personal')
    })

    it('is not who this one is: it is out, says so, and asks the server for nothing', async () => {
      copyFolder()
      const { id } = old.own().device, before = cloud.requests.length
      for (let start = 0; start < 2; start++) {
        const next = onNext()
        expect(next.session.view()).toEqual({ session: 'out', account: null, signInError: 'signed_out', computers: [], left: [], approvers: [], recovery: { exists: false } })
        expect(await next.session.refresh()).toBe('out')
        expect(next.session.deviceId()).toBeNull()
        expect(next.session.copiedFrom()).toEqual([id])
        expect(await next.session.cipher(profile)).toBeNull()
        await next.session.signOut()
      }
      expect(cloud.requests).toHaveLength(before)
      expect(setAside()).toEqual([expect.stringMatching(/^cloud\.json\.another-computer-\d+$/)])
      expect(JSON.parse(fs.readFileSync(path.join(path.dirname(there), setAside()[0]!), 'utf8'))).toEqual(old.own())
      old.restart()
      expect(await old.session.refresh()).toBe('in')
      expect(old.session.copiedFrom()).toEqual([])
    })

    it('comes in as another one when the person signs in there, also when the first one is gone for good', async () => {
      copyFolder()
      const next = onNext(), first = old.own().device.id
      // Nobody else could let it in: there is no other computer, and no code.
      expect(await next.signIn()).toBe('in')
      expect(next.session.view().signInError).toBeUndefined()
      expect(names(next)).toEqual(['Personal'])
      expect(next.own().device.id).not.toBe(first)
      expect(next.own().publicKey).not.toBe(old.own().publicKey)
      expect(next.own().machine).toBe(machines.next)
      expect(next.session.copiedFrom()).toEqual([first])
      expect(envelopesOf(profile).get(next.own().device.id)!.senderId).toBe(next.own().device.id)
      // The first one goes on as it was, and knows of it like of any other.
      expect(await old.session.refresh()).toBe('in')
      expect(doubts(old)).toEqual([[next.own().device.id, 'unknown']])
      await syncTrust(next, old)
      expect(doubts(old)).toEqual([])
      expect(doubts(next)).toEqual([])
      const later = await old.session.createProfile('Team')
      await next.session.refresh()
      expect(names(next)).toEqual(['Personal', 'Team'])
      expect(envelopesOf(later).has(next.own().device.id)).toBe(true)
      // Leaving forgets what came with the copy too.
      await next.session.signOut()
      expect(fs.readdirSync(path.dirname(there))).toEqual([])
    })

    it('waits like any other when the first one is no longer in the account, or the person is another one', async () => {
      const pc = computer('PC')
      await pc.signIn(); await letIn(old, pc); await syncTrust(old, pc)
      copyFolder()
      await pc.session.removeDevice(old.own().device.id)
      const next = onNext()
      expect(await next.signIn()).toBe('waiting')
      await next.session.refresh(); await next.session.refresh()
      expect(cloud.requests.filter(request => request.endsWith(`${next.own().device.id}/approve`))).toHaveLength(1)
      expect(next.own().profiles).toEqual({})
      await letIn(pc, next)
      expect(names(next)).toEqual(['Personal'])

      fs.rmSync(path.dirname(there), { recursive: true })
      copyFolder()
      cloud.invited.add('eva')
      const other = computer('Of Eva'), hers = onNext(), approvals = cloud.requests.filter(request => request.endsWith('/approve')).length
      await other.signIn('eva')
      await other.session.createProfile('Hers')
      expect(await hers.signIn('eva')).toBe('waiting')
      expect(names(hers)).toEqual([])
      expect(Object.keys(hers.own().trusted)).toEqual([hers.own().device.id])
      expect(cloud.requests.filter(request => request.endsWith('/approve'))).toHaveLength(approvals)
    })

    it('does not take what was half done there', async () => {
      cloud.failNext('before', { path: /POST .*profiles/ })
      await outcome(old.session.createProfile('Never made'))
      cloud.failNext('after', { path: /PUT .*recovery/ })
      await outcome(old.session.createRecovery())
      copyFolder()
      const next = onNext()
      expect(await next.signIn()).toBe('in')
      expect(Object.keys(next.own().profiles)).toEqual([profile])
      expect(next.own().pendingRecovery).toBeNull()
      // It is in force, but nobody has seen that code.
      expect(next.session.view().recovery.exists).toBe(false)
    })

    it.each([[false, 'before'], [false, 'after'], [true, 'before'], [true, 'after']] as const)('comes in wherever it stops (goes on: %s, %s)', async (stays, when) => {
      const { subtle } = globalThis.crypto, derive = subtle.deriveBits.bind(subtle)
      vi.spyOn(subtle, 'deriveBits').mockImplementation((algorithm, key, length) => derive((algorithm as Pbkdf2Params).iterations ? { ...algorithm as Pbkdf2Params, iterations: 1 } : algorithm, key, length!))
      for (let at = 0; ; at++) {
        fs.rmSync(path.dirname(there), { recursive: true, force: true })
        copyFolder()
        const store = createIdentityFile(there, () => machines.next), power = fragile(store), next = onNext(power.fetch, power.identity)
        power.arm(at, when, stays)
        await next.signIn().catch(() => undefined)
        const done = power.rest() <= at
        if (!stays) next.restart()
        if (await next.session.refresh() === 'out') await next.signIn()
        expect([at, next.session.view().session, names(next)]).toEqual([at, 'in', ['Personal']])
        if (done) { expect(at).toBeGreaterThan(6); break }
      }
    })

    it('changes nothing while it cannot be known which computer it is, and is noted as soon as it can', async () => {
      const unknown = createIdentityFile(file, () => null)
      expect(unknown.read()).toEqual(old.own())
      unknown.write({ ...old.own(), token: 'other' })
      expect(createIdentityFile(file, () => machines.mac).read()).toEqual({ ...old.own(), token: 'other' })
      const { machine: _, ...without } = old.own()
      fs.writeFileSync(file, JSON.stringify(without))
      expect(createIdentityFile(file, () => null).read()).toEqual(without)
      expect(createIdentityFile(file, () => machines.mac).read()).toEqual(old.own())
      expect(createIdentityFile(file, () => machines.next).read()).toBeNull()
    })

    it('is asked which computer it is once, and only when there is somebody signed in', () => {
      const ask = vi.fn(() => machines.mac), nobody = createIdentityFile(there, ask)
      nobody.read(); nobody.copies()
      expect(ask).not.toHaveBeenCalled()
      const store = createIdentityFile(file, ask)
      store.read(); store.write({ ...store.read()!, token: 'other' }); store.read(); store.copies()
      expect(ask).toHaveBeenCalledTimes(1)
    })
  })

  it('is not overwritten when it could not be read, or when it is of another server', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const mac = computer('Mac')
    await mac.signIn()
    fs.mkdirSync(file)
    const store = createIdentityFile(file)
    expect(store.read()).toBeNull()
    store.write(mac.own())
    expect(fs.readdirSync(folder).sort()).toEqual(['cloud.json', expect.stringMatching(/^cloud\.json\.unread-\d+$/)])
    store.write({ ...mac.own(), server: 'https://other.test' })
    expect(fs.readdirSync(folder)).toHaveLength(3)
    expect(createIdentityFile(file).read()!.server).toBe('https://other.test')
  })
})
