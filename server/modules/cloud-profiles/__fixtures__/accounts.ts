/**
 * The computers of an account without their projects, for tests: what each one holds and says of the others. They talk to one
 * fake cloud. Whole computers are in `computers.ts`.
 */
import { expect } from 'vitest'
import { createCloudApi } from '../runtime/cloud-api'
import { createMemoryIdentity, type CloudIdentity, type IdentityStore } from '../runtime/identity-file'
import { createCloudSession, type CloudSession } from '../runtime/session'
import type { FakeCloud } from './fake-cloud'
import type { TestPhone } from './phones'

export const callback = 'http://127.0.0.1:4200/api/cloud/callback'
export const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
export const bytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))

/** A computer with Desktop. `restart()` is the same one after closing it: only what is on disk is left. */
export interface Computer { name: string; identity: IdentityStore; session: CloudSession; changes: number; restart(): void; signIn(person?: string): Promise<string>; own(): CloudIdentity }
/** `cloudNow`: the one of the test that is running. */
export function accountOf(cloudNow: () => FakeCloud) {
  function computer(name: string, identity = createMemoryIdentity(), fetch = cloudNow().fetch): Computer {
    const cloud = cloudNow()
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
        const [here, there] = await Promise.all([from, to].map(each => each.session.cipher(shared.id))), id = await here!.id('trust')
        for (const { name, content } of from.session.trustDocuments(shared.id)) {
          const sealed = await here!.seal(id, 1, Buffer.from(JSON.stringify(content))), said = JSON.parse(Buffer.from(await there!.open(id, 1, sealed, here!.version)).toString())
          await to.session.openTrust(shared.id, name, said)
          to.session.learnTrust(shared.id, name, said)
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
  const deviceOf = (of: Computer) => cloudNow().data.devices.get(of.own().device.id)!
  const envelopesOf = (profileId: string) => cloudNow().data.profiles.get(profileId)!.envelopes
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
  /** The same between two that are in already. */
  async function compareLetters(one: Computer, other: Computer): Promise<void> {
    const shown = (on: Computer, who: Computer) => on.session.view().computers.find(({ id }) => id === who.own().device.id)?.compare
    await Promise.all([one, other].map(each => each.session.refresh()))
    const read = shown(one, other)!
    expect(shown(other, one)).toBe(read)
    await one.session.compare(other.own().device.id, read)
    await other.session.compare(one.own().device.id, read)
  }
  /** A phone that asked to come in, and the person says yes on a computer, having read its letters on the phone. */
  async function letPhoneIn(on: Computer, { id, letters }: TestPhone): Promise<void> {
    await on.session.refresh()
    const read = on.session.view().computers.find(known => known.id === id)?.letters
    expect(await letters(on.own().device.id)).toBe(read)
    await on.session.approve(id, read!)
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

  return { computer, syncTrust, newCode, names, deviceOf, envelopesOf, lettersOn, confirm, approve, doubts, letIn, compareLetters, letPhoneIn, twoComputers }
}
