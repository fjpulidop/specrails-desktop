/**
 * Who this computer is in the account, which computers it trusts and the keys of the profiles.
 *
 * The server passes everybody's public keys around, so it could pass its own. Nothing here believes it:
 * - A key is trusted because the person read the same letters on both screens, or because a trusted computer wrote it in a
 *   profile (`learnTrust`). Being on the server's list is worth nothing.
 * - A profile's key is opened only if a trusted computer sealed it, and sealed only for a trusted key.
 * - What the person takes back (a computer they remove, a recovery code they replace) is written in the profiles too, so the
 *   server cannot bring it back, neither on purpose nor because it went back to a copy.
 *
 * What is about to be sent and cannot be made twice (a profile, a recovery code) is written down first, so a lost answer
 * or a restart goes on with the same one. So is whom the person removes.
 */
import { createHash, randomBytes, randomUUID } from 'crypto'
import { createKeyPair, createProfileKey, createRecovery as makeRecovery, enteringLetters, firstKeys, lettersBetween, openProfileKeys, openRecovery, profileCipher, recoveryProof, sealProfileKeys, type KeyPair, type ProfileCipher } from '../domain/encryption'
import { FORMAT, type CloudView } from '../domain/contract'
import { CloudRefusal, CloudUnreachable, type CloudApi, type CloudKeys, type DeviceKeys } from '../ports'
import type { CloudIdentity, IdentityStore } from './identity-file'

export interface SessionDeps {
  api: CloudApi
  identity: IdentityStore
  /** The same server as another computer of the account, with its token. Only for one whose files were copied to this one. */
  as?: (token: string) => CloudApi
  server: () => string
  device: () => { name: string; platform: string }
  now?: () => number
  /** What `view()` or `profiles()` say is no longer what they said. */
  changed: () => void
}
export type SessionView = Pick<CloudView, 'session' | 'account' | 'signInError' | 'computers' | 'left' | 'approvers' | 'recovery'>
export interface SessionProfile { id: string; /** Null while this computer has no key for it. */ name: string | null; format: number; seq: number; /** Goes with `seq`. Null: the server has not said it yet. */ tag: string | null; position: number }
/**
 * A computer of the account that is given nothing, and why:
 * - `other_key`: the server gives a key for it that is not the one it had. It has no honest reason to.
 * - `removed`: the person removed it and the server has it in the account again, as after going back to a copy. It is asked to remove it, every time.
 * - `unknown`: another computer may have let it in and not have told this one yet, or it is the server's own. Only worth telling when it lasts.
 */
export interface UntrustedComputer { id: string; name: string; why: 'other_key' | 'removed' | 'unknown'; /** Since when, as far as is known since the app started. */ since: string }
export type CloudSession = ReturnType<typeof createCloudSession>

type Listed = Awaited<ReturnType<CloudApi['devices']>>[number]
type SignInError = NonNullable<CloudView['signInError']>
type SignInResult = 'in' | 'waiting' | 'failed'
type KnownComputer = CloudIdentity['computers'][string]

const ATTEMPT_MS = 10 * 60_000
/** The server marks when it saw a computer once a minute: only what is well over that is a clock that is wrong, and what is shown does not move with each answer. */
const CLOCKS_APART_MS = 2 * 60_000
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const bytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))
const secret = (): string => randomBytes(32).toString('base64url')
const without = <T>(record: Record<string, T>, ...ids: string[]): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)))
const refusedWith = (error: unknown, ...codes: string[]): boolean => error instanceof CloudRefusal && codes.includes(error.code)
/** The person has to sign in again, or to be invited again. */
const isOut = (error: unknown): error is CloudRefusal => refusedWith(error, 'signed_out', 'not_invited')
/** The server says no to what was asked, and did not do it. */
const isNo = (error: unknown): boolean => error instanceof CloudRefusal && error.status < 500 && !isOut(error)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** What the server said last. It is asked again at every start. */
const nothingYet = () => ({
  /** The server does not let this computer in. */
  heldBack: false,
  /** It does, but there are profiles and none opens: nobody gave them yet, or it was a computer the person did not confirm here. The recovery code opens them too. */
  locked: false,
  devices: [] as Listed[],
  /** What the server knows how to do beyond the first version. */
  features: [] as string[],
  /** How far ahead of the clock of the server the one of this computer is, in ms: when each computer was seen is said by that one, and read by this one. */
  ahead: 0,
  approvers: [] as Array<{ id: string; name: string; publicKey: string }>,
  /** Null: not known. It never means that there are none. */
  profiles: null as Array<{ id: string; format: number; seq: number; tag: string | null }> | null,
  /** The public key of the recovery code in force; null: there is none; undefined: not known. */
  recoveryKey: undefined as string | null | undefined,
  /** A trusted computer wrote another recovery key since: which one is in force has to be asked again. */
  recoveryInDoubt: false,
  /** The first key seen of each computer that is not trusted yet: its letters are what the person compares, so another one that arrives later is not used. */
  seen: new Map<string, string>(),
  /** Since when each one that is not trusted is on the list. */
  doubted: new Map<string, number>(),
})

export function createCloudSession(deps: SessionDeps) {
  const { api, identity } = deps
  const now = deps.now ?? Date.now
  /** `result`: the browser came back. It may come back again: a page can be reloaded. */
  const attempts = new Map<string, { verifier: string; redirectUri: string; expiresAt: number; result?: Promise<SignInResult> }>()
  const letters = new Map<string, string>()
  const ciphers = new Map<string, Promise<ProfileCipher>>()
  const warned = new Set<string>()
  /** The copied ones the server did not accept: they are not tried again. */
  const noLongerIn = new Set<string>()
  let known = nothingYet()
  /** The server no longer accepts this computer. Its keys are kept: they may be the only ones that open the profiles. */
  let out: 'signed_out' | 'not_invited' | null = null

  // ── The identity ─────────────────────────────────────────────────────────────────────────

  const current = (): CloudIdentity | null => { const own = identity.read(); return own?.server === deps.server() ? own : null }
  function signedIn(): CloudIdentity {
    const own = current()
    if (!own) throw new CloudRefusal(401, 'signed_out')
    return own
  }
  /** Signed in, and the server has not said that it no longer is. */
  function accepted(): CloudIdentity {
    const own = signedIn()
    if (out) throw new CloudRefusal(401, out)
    return own
  }
  function letIn(): CloudIdentity {
    const own = accepted()
    if (state() === 'waiting') throw new CloudRefusal(403, 'device_pending')
    return own
  }
  /** Always over what is written now: between two requests a profile may have taught something. */
  function update(changes: Partial<CloudIdentity>): void {
    const own = signedIn(), next = { ...own, ...changes }
    if (JSON.stringify(next) !== JSON.stringify(own)) identity.write(next)
  }
  function state(): CloudView['session'] {
    const own = current()
    return !own || out ? 'out' : own.device.state === 'pending' || known.heldBack || known.locked ? 'waiting' : 'in'
  }
  /** What the person is told while signed out, until they try again. What was here is another computer's: this one is not signed in yet. */
  let signInError: SignInError | undefined = !current() && identity.copies().length ? 'signed_out' : undefined
  /** Not of an action that was still waiting when the person signed out: there is nobody to be put out. */
  function noteOut(error: CloudRefusal): void { if (!current()) return; out = error.code as typeof out; signInError = error.code as SignInError }
  const ownKeys = (own: CloudIdentity): KeyPair => ({ publicKey: bytes(own.publicKey), privateKey: bytes(own.privateKey) })
  function warnOnce(text: string): void { if (!warned.has(text)) { warned.add(text); console.warn(`[cloud-profiles] ${text}`) } }

  // ── One thing at a time ──────────────────────────────────────────────────────────────────

  let turn: Promise<unknown> = Promise.resolve()
  let announced = snapshot()
  function snapshot(): string { return JSON.stringify([view(), untrusted(), profiles().map(({ seq: _seq, tag: _tag, ...profile }) => profile)]) }
  function announce(): void {
    const shown = snapshot()
    if (shown === announced) return
    announced = shown
    // What was done is done, whoever could not be told.
    try { deps.changed() } catch (error) { console.error('[cloud-profiles] what changed could not be told:', error) }
  }
  /** Asked twice at once, from two windows, it is done once and both get the same answer. */
  const asked = new Map<string, Promise<string>>()
  function shared(what: string, work: () => Promise<string>): Promise<string> {
    const answer = asked.get(what) ?? exclusive(work).finally(() => asked.delete(what))
    asked.set(what, answer)
    return answer
  }
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(work).catch((error: unknown) => { if (isOut(error)) noteOut(error); throw error }).finally(announce)
    turn = mine.catch(() => undefined)
    return mine
  }
  /** What was asked is done. The rest is tried now, and if it cannot be, at the next `refresh()`. */
  async function catchUp(): Promise<void> {
    try { await round() } catch (error) {
      if (isOut(error)) noteOut(error)
      else if (!(error instanceof CloudRefusal || error instanceof CloudUnreachable)) throw error
    }
  }

  // ── Keeping in step ──────────────────────────────────────────────────────────────────────

  async function round(): Promise<void> {
    if (!current()) return
    const me = await api.me()
    out = null
    signInError = undefined
    // Asked also when the server says it is in already: it may have been closed just after.
    const entered = signedIn().device.state === 'pending' && await enterWithCopy()
    known.heldBack = me.device.state === 'pending' && !entered
    known.features = me.features ?? []
    known.recoveryKey = me.recovery?.publicKey ?? null
    known.recoveryInDoubt = false
    update({ account: { id: signedIn().account.id, name: me.account.name } })
    chooseRecovery()
    if (known.heldBack) {
      known.devices = []
      known.approvers = me.approvers ?? []
      return spellLetters()
    }
    const [devices, listed, missing] = await Promise.all([api.devices(), api.profiles(), api.missingEnvelopes()])
    known.devices = devices
    // This request is something that was seen of this computer, at most a minute ago: what is more than that is of the clocks.
    const seen = devices.find(({ id }) => id === signedIn().device.id)?.seenAt, ahead = seen === undefined ? known.ahead : now() - seen
    if (Math.abs(ahead - known.ahead) > CLOCKS_APART_MS) known.ahead = ahead
    known.approvers = devices.filter(device => device.state === 'approved' && device.id !== signedIn().device.id)
    known.profiles = listed.map(({ id, format, seq, tag }) => ({ id, format, seq, tag }))
    for (const { id, publicKey, state: listed } of devices) if (listed !== 'revoked' && (keyOf(id) ?? publicKey) !== publicKey) warnOnce(`the server lists computer ${id} with a key that is not its own: it is not used`)
    enter()
    // Before forgetting who was removed: what it sealed for this computer while it was trusted is still good.
    await openProfiles(listed)
    noteComputers()
    // Nothing else depends on these, and they are looked at again in the next round.
    for (const work of [removeAgain, () => fillGaps(missing)]) try { await work() } catch (error) { if (!(error instanceof CloudRefusal) || isOut(error)) throw error }
    await spellLetters()
  }

  /** Both sides are needed: the server lets it in, and here the person confirmed somebody. */
  function enter(): void {
    const own = signedIn()
    if (own.device.state === 'pending' && !known.heldBack && Object.keys(own.trusted).length > 1) update({ device: { ...own.device, state: 'approved' } })
  }

  /**
   * The files of another computer were copied here: a new one that takes the place of the old one, a restored disk. Each
   * computer is one of the account, so this one signed in by itself; but the other may be gone, and then nobody could let
   * it in. Everything it had is here: it lets this one in, and stays as it is.
   */
  async function enterWithCopy(): Promise<boolean> {
    for (const copy of deps.as ? identity.copies() : []) {
      const own = signedIn(), { id, name } = copy.device
      if (copy.server !== own.server || copy.account.id !== own.account.id || copy.device.state !== 'approved' || noLongerIn.has(id)) continue
      try { await deps.as!(copy.token).approveDevice(own.device.id) } catch (error) {
        if (!(error instanceof CloudRefusal)) throw error
        if (error.status < 500) noLongerIn.add(id)
        continue
      }
      update({
        device: { ...own.device, state: 'approved' }, trusted: { ...copy.trusted, ...own.trusted },
        computers: { ...copy.computers, [id]: { ...copy.computers[id], name, removed: false, entered: true }, ...own.computers },
        // What was being made there is not known to be in force.
        recoveryKeys: { ...without(copy.recoveryKeys, copy.pendingRecovery?.publicKey ?? ''), ...own.recoveryKeys },
        profiles: { ...Object.fromEntries(Object.entries(copy.profiles).filter(([, { unanswered }]) => !unanswered)), ...own.profiles },
      })
      return true
    }
    return false
  }

  async function openProfiles(listed: Awaited<ReturnType<CloudApi['profiles']>>): Promise<void> {
    const own = signedIn(), opened: CloudIdentity['profiles'] = {}
    for (const { id, keyVersion, sealedKey, sealedBy, sealedName } of listed) {
      const held = own.profiles[id], sender = sealedBy ? own.trusted[sealedBy] : undefined
      if (!held && (!sealedKey || !sender)) continue
      try {
        const key = held?.key ?? b64((await openProfileKeys(bytes(sealedKey!), { ...ownKeys(own), recipientId: own.device.id, kind: 'computer' }, { publicKey: bytes(sender!) }, id, keyVersion)).key)
        opened[id] = { ...held, keyVersion: held?.keyVersion ?? keyVersion, key, name: await (await cipherWith(id, key)).openName(bytes(sealedName)) }
      } catch { warnOnce(held ? `the name of profile ${id} does not open` : `the key of profile ${id} was not sealed by the computer the server says: it is not used`) }
    }
    update({ profiles: { ...signedIn().profiles, ...opened } })
    const held = signedIn().profiles
    known.locked = listed.length > 0 && !listed.some(({ id }) => held[id])
  }

  /** The other computers that are not in the account any more. */
  function removedIn({ computers, device: own }: CloudIdentity): string[] { return Object.keys(computers).filter(id => computers[id]!.removed && id !== own.id) }
  function noteComputers(): void {
    const own = signedIn(), computers = { ...own.computers }
    for (const { id, name, state: listed } of known.devices) if (listed !== 'pending') computers[id] = { ...computers[id], name, removed: listed === 'revoked' || !!computers[id]?.removed }
    const removed = removedIn({ ...own, computers })
    update({ computers, trusted: without(own.trusted, ...removed), device: { ...own.device, name: computers[own.device.id]?.name ?? own.device.name } })
    // The person removed it and the answer was lost: it was done.
    for (const [id, { leaving }] of Object.entries(computers)) if (leaving && !known.devices.some(device => device.id === id && device.state !== 'revoked')) settleRemoval(id, known.recoveryKey !== null)
    const doubted = untrusted().map(({ id }) => id)
    for (const id of known.doubted.keys()) if (!doubted.includes(id)) known.doubted.delete(id)
  }
  /** A server that went back to a copy has again the computers the person had removed, and lets them in. */
  async function removeAgain(): Promise<void> {
    const { computers, device: own } = signedIn()
    for (const { id, state: listed } of known.devices) {
      if (listed === 'revoked' || id === own.id || !computers[id]?.dismissed) continue
      const { recovery } = await api.removeDevice(id)
      known.devices = known.devices.filter(device => device.id !== id)
      settleRemoval(id, recovery)
    }
  }

  /**
   * Gives the profiles' keys to whoever should have them and does not, if it is trusted. One that was given nothing yet
   * trusts only who let it in: what another one sealed would not open there, and the server keeps the first.
   */
  async function fillGaps(missing: Awaited<ReturnType<CloudApi['missingEnvelopes']>>): Promise<void> {
    const own = signedIn()
    const envelopes = (await Promise.all(missing.flatMap(({ profileId, keyVersion, recipientId, kind, publicKey }) => {
      const held = own.profiles[profileId], recovery = kind === 'recovery' && recipientId === own.account.id ? own.recovery : null
      const trusted = kind === 'recovery' ? recovery?.publicKey : own.trusted[recipientId]
      if (!held || held.keyVersion !== keyVersion || trusted !== publicKey) return []
      const trustsBack = kind === 'recovery' || recipientId === own.device.id || own.compared.includes(recipientId) || known.profiles!.some(({ id }) => !missing.some(gap => gap.profileId === id && gap.recipientId === recipientId))
      if (!trustsBack) return []
      const from = recovery ? { seal: bytes(recovery.seal) } : ownKeys(own)
      return [firstKeys(profileId, bytes(held.key)).then(keys => sealProfileKeys(keys, from, { publicKey: bytes(publicKey), recipientId, kind: 'computer' }, profileId)).then(
        sealed => [{ profileId, recipientId, keyVersion, sealedKey: b64(sealed) }],
        () => { warnOnce(`the key of ${recipientId} is not one: it is given no profile`); return [] },
      )]
    }))).flat()
    if (envelopes.length) await api.putEnvelopes(envelopes)
  }

  // ── Trust ────────────────────────────────────────────────────────────────────────────────

  const keyOf = (id: string): string | undefined => current()?.trusted[id] ?? known.seen.get(id)
  /** The key of who lets in goes first, so both screens spell the same. */
  function pairWith(id: string): [approver: string, newcomer: string] {
    const own = signedIn().publicKey, other = keyOf(id)!
    return state() === 'waiting' ? [other, own] : [own, other]
  }
  const lettersWith = (id: string): string | undefined => keyOf(id) && letters.get(pairWith(id).join())
  /** Of one that is in already and whose letters were not compared here: another computer let it in, or the recovery code did. */
  const comparable = ({ id, state: listed }: Listed): boolean => { const own = signedIn(); return listed === 'approved' && id !== own.device.id && !own.compared.includes(id) && !own.computers[id]?.removed }
  const betweenName = (id: string): string => `between ${keyOf(id)}`
  async function spellLetters(): Promise<void> {
    const waiting = state() === 'waiting', own = signedIn()
    if (!waiting) await Promise.all(known.devices.filter(comparable).map(async ({ id, publicKey }) => {
      if (!keyOf(id)) known.seen.set(id, publicKey)
      const name = betweenName(id)
      if (!letters.has(name)) letters.set(name, await lettersBetween({ publicKey: bytes(own.publicKey), kind: 'computer' }, { publicKey: bytes(keyOf(id)!), kind: 'computer' }, own.account.id))
    }))
    await Promise.all((waiting ? known.approvers : known.devices.filter(device => device.state === 'pending')).map(async ({ id, publicKey }) => {
      if (!known.seen.has(id)) known.seen.set(id, publicKey)
      const pair = pairWith(id), name = pair.join()
      // Slow on purpose: each pair is spelled once. Each half is of one key, but over both: by itself, a key with the letters
      // of a computer that is already in could be looked for during months, and one for any that comes be ready in a table.
      if (!letters.has(name)) letters.set(name, await enteringLetters({ publicKey: bytes(pair[0]) }, { publicKey: bytes(pair[1]), kind: 'computer' }, signedIn().account.id))
    }))
  }
  /** The person has read the same letters on both screens. `read`: the ones that were on this one. */
  function trust(id: string, read: string): void {
    const own = signedIn(), key = keyOf(id)
    if (!key || own.computers[id]?.removed) throw new CloudRefusal(404, 'not_found')
    // Said twice: there is nothing left to compare.
    if (own.compared.includes(id) || (own.trusted[id] && !lettersWith(id))) return
    if (read !== lettersWith(id)) throw new CloudRefusal(409, 'letters_differ')
    update({ trusted: { ...own.trusted, [id]: key }, compared: [...own.compared, id] })
  }
  const nameOf = (id: string): string => current()?.computers[id]?.name || known.devices.find(device => device.id === id)?.name || ''
  function noteComputer(id: string, what: Partial<KnownComputer>): void {
    const { computers } = signedIn()
    update({ computers: { ...computers, [id]: { ...computers[id], name: nameOf(id), removed: computers[id]?.removed ?? false, ...what } } })
  }
  /** The person removed it. */
  function dismiss(id: string): void {
    const own = signedIn()
    update({ computers: { ...own.computers, [id]: { name: nameOf(id), removed: true, dismissed: true } }, trusted: id === own.device.id ? own.trusted : without(own.trusted, id) })
  }
  /** `recovery`: there is still a code. The one it had set goes with it. */
  function settleRemoval(id: string, recovery: boolean): void {
    dismiss(id)
    if (!recovery) { retireOthers(null); recoveryIs(null) }
  }
  function untrusted(): UntrustedComputer[] {
    const own = current()
    // While it waits it trusts nobody yet.
    if (!own || state() !== 'in') return []
    return known.devices.flatMap(({ id, name, state: listed, publicKey }) => {
      if (listed === 'revoked') return []
      const key = keyOf(id), why = own.computers[id]?.removed && id !== own.device.id ? 'removed' : key !== undefined && key !== publicKey ? 'other_key' : listed === 'approved' && !own.trusted[id] ? 'unknown' : null
      if (!why) return []
      if (!known.doubted.has(id)) known.doubted.set(id, now())
      return [{ id, name, why, since: new Date(known.doubted.get(id)!).toISOString() }]
    })
  }
  /**
   * Whether the profiles go on being open somewhere without this computer: in one that has opened them, or with a code the
   * person has. The server also counts one that was let in but never finished coming in, and a code nobody has seen.
   */
  function opensElsewhere(): boolean {
    const own = signedIn(), there = known.profiles?.map(({ id }) => id) ?? Object.keys(own.profiles)
    return !there.some(id => own.profiles[id]) || recoveryExists() || Object.entries(own.computers).some(([id, { entered, removed }]) =>
      id !== own.device.id && entered && !removed && own.trusted[id] && (!known.devices.length || known.devices.some(device => device.id === id && device.state === 'approved')))
  }

  // ── Recovery ─────────────────────────────────────────────────────────────────────────────

  /** Only of a key that was written here: the server says any word, also one that every object answers to. */
  function sealOf(publicKey: string): string | null | undefined {
    const { recoveryKeys } = signedIn()
    return Object.hasOwn(recoveryKeys, publicKey) ? recoveryKeys[publicKey] : undefined
  }
  /** The server says which code is in force; its key and its seal only come from a trusted computer. */
  function chooseRecovery(): void {
    const publicKey = known.recoveryKey, seal = publicKey ? sealOf(publicKey) : undefined
    update({ recovery: publicKey && seal ? { publicKey, seal } : null })
  }
  function recoveryIs(publicKey: string | null): void {
    known.recoveryKey = publicKey
    known.recoveryInDoubt = false
    chooseRecovery()
  }
  /** The public key of the code in force, as far as is known here. */
  function recoveryInForce(own: CloudIdentity): string | null | undefined { return known.recoveryKey === undefined ? own.recovery?.publicKey : known.recoveryKey }
  /** One the person does not have, or that no trusted computer says it made, is as good as none: it is given no profile. */
  function recoveryExists(): boolean {
    const own = signedIn(), inForce = recoveryInForce(own)
    return !!inForce && !!sealOf(inForce) && inForce !== own.pendingRecovery?.publicKey
  }
  /** The codes there were before are not good any more, whatever the server says. */
  const retireOthers = (good: { publicKey: string; seal: string } | null): void => update({ recoveryKeys: { ...Object.fromEntries(Object.keys(signedIn().recoveryKeys).map(publicKey => [publicKey, null])), ...(good && { [good.publicKey]: good.seal }) } })
  /** Puts in force the code that waits for it: always the same one, until the server says yes or no. */
  async function sendRecovery(): Promise<void> {
    const own = signedIn(), { publicKey, seal, sealedKey, proof } = own.pendingRecovery!
    // The answer may have been lost the last time.
    if (known.recoveryKey !== publicKey) {
      const to = { publicKey: bytes(publicKey), recipientId: own.account.id, kind: 'computer' } as const
      const send = async (): Promise<void> => {
        const mine = signedIn().profiles, held = (known.profiles ?? []).flatMap(({ id }) => { const profile = mine[id]; return profile ? [{ id, ...profile }] : [] })
        const envelopes = await Promise.all(held.map(async ({ id, key }) => ({ profileId: id, sealedKey: b64(await sealProfileKeys(await firstKeys(id, bytes(key)), { seal: bytes(seal) }, to, id)) })))
        await api.putRecovery({ publicKey, sealedKey, proof, envelopes })
      }
      try {
        try { await send() } catch (error) {
          if (!refusedWith(error, 'envelopes_missing')) throw error
          // Another computer has just made a profile. When its key is not here yet either, the code would not open it.
          await round()
          await send().catch((later: unknown) => { throw refusedWith(later, 'envelopes_missing') ? new CloudRefusal(409, 'no_key') : later })
        }
      } catch (error) {
        // A clear no: the code the person already has goes on working, and this one never existed.
        if (isNo(error)) update({ pendingRecovery: null })
        throw error
      }
    }
    retireOthers({ publicKey, seal })
    recoveryIs(publicKey)
  }

  // ── Profiles ─────────────────────────────────────────────────────────────────────────────

  function cipherWith(profileId: string, key: string): Promise<ProfileCipher> {
    const name = `${profileId} ${key}`
    if (!ciphers.has(name)) ciphers.set(name, firstKeys(profileId, bytes(key)).then(keys => profileCipher(profileId, keys)))
    return ciphers.get(name)!
  }
  function profiles(): SessionProfile[] {
    const own = current()
    return own ? (known.profiles ?? []).map((profile, position) => ({ ...profile, name: own.profiles[profile.id]?.name ?? null, position })) : []
  }
  function heldProfile(id: string): CloudIdentity['profiles'][string] {
    const held = letIn().profiles[id]
    if (!held) throw new CloudRefusal(409, 'no_key')
    return held
  }

  function view(): SessionView {
    const own = current(), session = state()
    if (!own || session === 'out') return { session, account: null, ...(signInError && { signInError }), computers: [], left: [], approvers: [], recovery: { exists: false } }
    return {
      session,
      account: { name: own.account.name },
      ...(signInError && { signInError }),
      computers: known.devices.flatMap(({ id, name, platform, state: listed, seenAt }) => {
        if (listed === 'revoked') return []
        const read = session === 'in' && listed === 'pending' ? lettersWith(id) : undefined
        const compare = session === 'in' && listed === 'approved' ? letters.get(betweenName(id)) : undefined
        return [{
          id, name, platform, state: listed, here: id === own.device.id, lastSeenAt: new Date(seenAt + known.ahead).toISOString(), ...(read && { letters: read }),
          ...(id !== own.device.id && (own.compared.includes(id) ? { compared: true as const } : compare && { compare })),
        }]
      }),
      left: removedIn(own),
      approvers: session === 'waiting' ? known.approvers.flatMap(({ id, name, publicKey }) => { const read = lettersWith(id); return read ? [{ id, name, letters: read, confirmed: own.trusted[id] === publicKey }] : [] }) : [],
      // While it waits, whose code it is cannot be known: a new computer trusts nobody yet. The person knows if they have it, and it proves itself.
      recovery: { exists: session === 'waiting' ? known.recoveryKey !== null : recoveryExists() },
    }
  }

  const deviceKeys: DeviceKeys = {
    self: () => { const own = current(); return own && state() === 'in' ? { id: own.device.id, accountId: own.account.id, ...ownKeys(own) } : null },
    compared: id => {
      const own = current(), publicKey = own?.trusted[id]
      return own && publicKey && id !== own.device.id && own.compared.includes(id) && !own.computers[id]?.removed ? { id, publicKey: bytes(publicKey), kind: 'computer', name: nameOf(id) } : null
    },
  }

  const keys: CloudKeys = {
    deviceId: () => current()?.device.id ?? null,
    async cipher(profileId) {
      const held = current()?.profiles[profileId]
      return held ? cipherWith(profileId, held.key) : null
    },
    trustDocuments() {
      const own = current()
      if (!own) return []
      const here = own.device.id, retired = Object.keys(own.recoveryKeys).filter(publicKey => own.recoveryKeys[publicKey] === null).sort()
      // Only when it is clear which one is in force, and the person has it: an old one would overwrite what another computer has just written.
      const clear = !known.recoveryInDoubt && (!own.recovery || own.recovery.publicKey !== own.pendingRecovery?.publicKey) && (own.recovery !== null || (retired.length > 0 && (known.recoveryKey === null || retired.includes(known.recoveryKey ?? ''))))
      return [
        // One that was removed and came back does not write itself in again.
        ...Object.entries(own.trusted).filter(([id]) => !own.computers[id]?.dismissed).map(([id, publicKey]) => ({ name: `trust/${id}`, content: { publicKey, ...((id === here || own.computers[id]?.entered) && { entered: true }) } })),
        ...Object.keys(own.computers).filter(id => own.computers[id]!.dismissed && id !== here).map(id => ({ name: `trust/${id}`, content: { removed: true } })),
        ...(clear ? [{ name: 'trust/recovery', content: { ...own.recovery, ...(retired.length > 0 && { retired }) } }] : []),
      ]
    },
    learnTrust(name, content) {
      const own = current(), id = /^trust\/(recovery|[0-9a-f-]{36})$/.exec(name)?.[1]
      const { publicKey, seal, removed, retired, entered } = (content !== null && typeof content === 'object' && !Array.isArray(content) ? content : {})
      if (!own || !id) return
      if (id === 'recovery') {
        const recoveryKeys = { ...own.recoveryKeys }
        for (const old of Array.isArray(retired) ? retired : []) if (isText(old)) recoveryKeys[old] = null
        if (isText(publicKey) && isText(seal)) {
          if (recoveryKeys[publicKey] !== null) recoveryKeys[publicKey] = seal
          if (publicKey !== known.recoveryKey) known.recoveryInDoubt = true
        }
        update({ recoveryKeys })
        // Which one is in force is only known after asking.
        if (known.recoveryKey !== undefined) chooseRecovery()
        return
      }
      if (removed === true) return dismiss(id)
      if (!isText(publicKey)) return
      if (own.trusted[id] === undefined) {
        if (!own.computers[id]?.removed) update({ trusted: { ...own.trusted, [id]: publicKey } })
      } else if (own.trusted[id] !== publicKey) warnOnce(`a profile gives computer ${id} another key than the one this computer trusts: it is not used`)
      if (entered === true && signedIn().trusted[id] === publicKey) noteComputer(id, { entered: true })
    },
  }

  return {
    ...keys,
    ...deviceKeys,
    view,
    /** As of the last `refresh()` that finished with `in`, in the server's order. Before it, empty: that says nothing about what exists. */
    profiles,
    /** For the person to know. As of the last `refresh()`. */
    untrusted,
    /** The computers whose files these were, when they were copied here. What they hold is theirs: they may be working. */
    copiedFrom: (): string[] => identity.copies().map(({ device }) => device.id),
    accountId: (): string | null => current()?.account.id ?? null,
    /** Whether the server knows how to do that, as of the last round. */
    offers: (feature: 'orders' | 'keys' | 'phones'): boolean => known.features.includes(feature),
    /** Also without a network, and of one that was removed: a claim may still name it. Empty when it was never seen. */
    computerName: (id: string): string => current()?.computers[id]?.name ?? '',

    /**
     * One round of everything that is kept in step with the server. `out` and `waiting` are answers, not failures;
     * it throws `CloudUnreachable` without one, and then nothing it had is given for lost.
     */
    async refresh(): Promise<CloudView['session']> {
      try { await exclusive(round) } catch (error) { if (!isOut(error)) throw error }
      return state()
    },

    /** The address to open in the browser. Several may be open at once; each works once, for ten minutes. */
    beginSignIn(redirectUri: string): { url: string } {
      for (const [open, { expiresAt }] of attempts) if (expiresAt < now()) attempts.delete(open)
      const verifier = secret(), attempt = secret()
      attempts.set(attempt, { verifier, redirectUri, expiresAt: now() + ATTEMPT_MS })
      signInError = undefined
      announce()
      return { url: `${deps.server().replace(/\/+$/, '')}/v1/auth/authorize?${new URLSearchParams({ redirect_uri: redirectUri, state: attempt, code_challenge: createHash('sha256').update(verifier).digest('base64url') })}` }
    },
    /** What the browser brought back. The same answer again is the same result. */
    finishSignIn(answer: { code?: string; state?: string; error?: string }): Promise<SignInResult> {
      const attempt = attempts.get(answer.state ?? '')
      // Any page can send the browser here: one that was not started from this computer changes nothing, not even what is shown.
      if (!attempt) return Promise.resolve('failed')
      return attempt.result ??= exclusive(async () => {
        const fail = (why: SignInError): 'failed' => { signInError = why; return 'failed' }
        const reached = (): SignInResult => { const session = state(); return session === 'out' ? 'failed' : session }
        if (current()) {
          // Signed in from another window, or while the server was refusing it. A second identity would replace the only keys there may be.
          await catchUp()
          if (out !== 'signed_out') return reached()
        }
        if (attempt.expiresAt < now()) return fail('failed')
        if (!answer.code) return fail(answer.error === 'access_denied' || answer.error === 'not_invited' || answer.error === 'github_unavailable' ? answer.error : 'failed')
        try {
          const pair = await createKeyPair(), publicKey = b64(pair.publicKey), { name: called, platform } = deps.device()
          // The server takes no other, and a computer may be called anything.
          const name = called.trim().slice(0, 100) || platform
          const { token, account, device } = await api.token({ code: answer.code, codeVerifier: attempt.verifier, redirectUri: attempt.redirectUri, device: { name, platform, publicKey } })
          identity.write({
            server: deps.server(), token, account: { id: account.id, name: account.name }, device: { id: device.id, name, state: device.state }, publicKey, privateKey: b64(pair.privateKey),
            trusted: { [device.id]: publicKey }, compared: [], recovery: null, recoveryKeys: {}, pendingRecovery: null, profiles: {}, computers: {},
          })
        } catch (error) {
          console.warn('[cloud-profiles] sign-in failed:', error instanceof Error ? error.message : error)
          return fail(refusedWith(error, 'too_many_devices') ? 'too_many_computers' : 'failed')
        }
        known = nothingYet()
        out = null
        signInError = undefined
        // At once: it tells the server that the token arrived.
        await catchUp()
        return reached()
      })
    },
    /**
     * The server lets this computer go, and then its keys are forgotten. It is refused with `only_key` when the profiles would
     * be lost with it: a recovery code, or another computer that has opened them, has to come first. `force`: the keys are
     * forgotten whatever happens, also when the server cannot be told; then it stays on the list until another one removes it.
     */
    signOut: ({ force = false }: { force?: boolean } = {}): Promise<void> => exclusive(async () => {
      const own = current()
      if (own) {
        if (!force) {
          // As everything is now. One that the server has already let go knows what it knew.
          try { await round() } catch (error) { if (!isOut(error)) throw error }
          if (!opensElsewhere()) throw new CloudRefusal(409, 'only_key')
        }
        try { await api.removeDevice(own.device.id) } catch (error) {
          if (!(error instanceof CloudRefusal || error instanceof CloudUnreachable) || (!force && !refusedWith(error, 'signed_out', 'not_found'))) throw error
        }
        identity.write(null)
      }
      // Their page would go on saying that this computer is in.
      for (const [open, { result }] of attempts) if (result) attempts.delete(open)
      known = nothingYet()
      out = null
      signInError = undefined
    }),

    /** On the new computer: `id` is who shows these letters. */
    confirmApprover: (id: string, read: string): Promise<void> => exclusive(async () => {
      accepted()
      // Let in meanwhile, by another one or with the code: there is nothing left to compare.
      if (state() === 'waiting' || !keyOf(id)) trust(id, read)
      await catchUp()
    }),
    /** On the one that lets it in. */
    approve: (id: string, read: string): Promise<void> => exclusive(async () => {
      letIn()
      trust(id, read)
      await api.approveDevice(id)
      await catchUp()
    }),
    /** On either of two that are in already. It says nothing to the other one: each person's yes is of the screen they read. */
    compare: (id: string, read: string): Promise<void> => exclusive(async () => {
      const own = letIn(), key = keyOf(id)
      if (own.compared.includes(id)) return
      if (!key || !known.devices.some(device => device.id === id && comparable(device))) throw new CloudRefusal(404, 'not_found')
      if (read !== letters.get(betweenName(id))) throw new CloudRefusal(409, 'letters_differ')
      update({ trusted: { ...own.trusted, [id]: key }, compared: [...own.compared, id] })
      await catchUp()
    }),
    renameDevice: (id: string, name: string): Promise<void> => exclusive(async () => {
      letIn()
      await api.renameDevice(id, name)
      await catchUp()
    }),
    /** Another one: this one leaves with `signOut`. The recovery code it had set goes with it, and `view()` then says there is none. */
    removeDevice: (id: string): Promise<void> => exclusive(async () => {
      if (id === letIn().device.id) throw new CloudRefusal(400, 'invalid_request')
      if (!Object.hasOwn(signedIn().computers, id) && !known.devices.some(device => device.id === id)) throw new CloudRefusal(404, 'not_found')
      let recovery = known.recoveryKey !== null
      noteComputer(id, { leaving: true })
      // Gone already, or the answer was lost the first time.
      try { ({ recovery } = await api.removeDevice(id)) } catch (error) {
        if (isNo(error) && !refusedWith(error, 'not_found')) noteComputer(id, { leaving: undefined })
        if (!refusedWith(error, 'not_found')) throw error
      }
      settleRemoval(id, recovery)
      await catchUp()
    }),

    /**
     * The code, once it is in force; until then the one there was goes on. Asking again gives the same one until `recoveryKept`:
     * nothing here knows whether the answer reached the person.
     */
    createRecovery: (): Promise<string> => shared('recovery', async () => {
      letIn()
      await round()
      const own = letIn()
      // One that was retired meanwhile, with the computer that had replaced it, is not given either: the others would never believe it.
      if (!own.pendingRecovery || !sealOf(own.pendingRecovery.publicKey)) {
        const made = await makeRecovery(own.account.id), publicKey = b64(made.publicKey), seal = b64(made.seal)
        update({ pendingRecovery: { code: made.code, publicKey, seal, sealedKey: b64(made.sealedKey), proof: b64(made.proof) }, recoveryKeys: { ...signedIn().recoveryKeys, [publicKey]: seal } })
      }
      await sendRecovery()
      return signedIn().pendingRecovery!.code
    }),
    /** Whoever asked for this code has it: only now is there one, and asking again makes another. */
    recoveryKept: (code: string): Promise<void> => exclusive(async () => {
      const own = letIn(), pending = own.pendingRecovery
      // Another computer may have replaced it meanwhile: it opens nothing, until it is asked for again.
      if (pending?.code === code && pending.publicKey === recoveryInForce(own)) update({ pendingRecovery: null })
    }),
    /** Lets this computer in without another one. */
    useRecovery: (code: string): Promise<void> => exclusive(async () => {
      const { account } = accepted()
      const proof = await recoveryProof(code, account.id).catch(() => { throw new CloudRefusal(403, 'wrong_recovery_code') })
      const answer = await api.useRecovery(b64(proof))
      // The server knows that the code is right, but not what it opens: what does not open was changed there.
      const own = await openRecovery(code, account.id, bytes(answer.sealedKey)).catch(() => { throw new CloudRefusal(409, 'recovery_damaged') })
      const opened: CloudIdentity['profiles'] = {}
      for (const { profileId, keyVersion, sealedKey } of answer.envelopes) {
        try { opened[profileId] = { key: b64((await openProfileKeys(bytes(sealedKey), own, own, profileId, keyVersion)).key), keyVersion, name: '' } }
        catch { warnOnce(`the recovery code does not open the key of profile ${profileId}: it is not used`) }
      }
      known.heldBack = false
      known.locked = false
      const { device, profiles: held } = signedIn()
      update({ device: { ...device, state: 'approved' }, profiles: { ...opened, ...held } })
      const inForce = b64(own.publicKey)
      update({ recoveryKeys: { [inForce]: b64(own.seal), ...signedIn().recoveryKeys } })
      recoveryIs(inForce)
      await catchUp()
    }),

    /** Its id. If it fails, asking again with the same name sends the same profile, so there are never two. */
    createProfile: (name: string): Promise<string> => shared(`profile ${name}`, async () => {
      const halfWay = (own: CloudIdentity): string | undefined => Object.keys(own.profiles).find(held => own.profiles[held]!.unanswered && own.profiles[held]!.name === name)
      // Otherwise the new one would look like the only one, or one that did get there would be asked for again.
      if (!known.profiles || halfWay(letIn())) await round()
      const own = letIn()
      let id = halfWay(own)
      if (!id) {
        id = randomUUID()
        const key = createProfileKey(), sealed = await sealProfileKeys(await firstKeys(id, key), ownKeys(own), { publicKey: bytes(own.publicKey), recipientId: own.device.id, kind: 'computer' }, id)
        const sealedName = b64(await (await cipherWith(id, b64(key))).sealName(name))
        update({ profiles: { ...signedIn().profiles, [id]: { key: b64(key), keyVersion: 1, name, unanswered: { sealedName, sealedKey: b64(sealed) } } } })
      }
      const { unanswered, ...profile } = signedIn().profiles[id]!
      if (!known.profiles?.some(listed => listed.id === id)) {
        try { await api.createProfile({ id, format: FORMAT, ...unanswered! }) } catch (error) {
          // A clear no. Had it been created after all, its key is on the server, sealed by this computer for itself.
          if (isNo(error)) update({ profiles: without(signedIn().profiles, id) })
          throw error
        }
        known.profiles = [...known.profiles ?? [], { id, format: FORMAT, seq: 0, tag: null }]
      }
      update({ profiles: { ...signedIn().profiles, [id]: profile } })
      await catchUp()
      return id
    }),
    renameProfile: (id: string, name: string): Promise<void> => exclusive(async () => {
      const held = heldProfile(id)
      await api.updateProfile(id, { sealedName: b64(await (await cipherWith(id, held.key)).sealName(name)) })
      update({ profiles: { ...signedIn().profiles, [id]: { ...heldProfile(id), name } } })
    }),
    /** For good, for every computer. */
    deleteProfile: (id: string): Promise<void> => exclusive(async () => {
      letIn()
      try { await api.deleteProfile(id) } catch (error) { if (!refusedWith(error, 'not_found')) throw error }
      known.profiles = known.profiles?.filter(profile => profile.id !== id) ?? null
      update({ profiles: without(signedIn().profiles, id) })
    }),
  }
}
