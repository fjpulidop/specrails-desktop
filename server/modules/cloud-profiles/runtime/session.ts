/**
 * Who this computer is in the account, which computers it trusts and the keys of the profiles.
 *
 * The server passes everybody's public keys around, so it could pass its own. Nothing here believes it:
 * - A key is trusted because the person read the same letters on both screens. Being on the server's list is worth nothing, and
 *   what a profile says is not enough: a computer that was removed could have written it.
 * - A profile's keys are opened only if a trusted computer sealed them, and sealed only for a trusted key.
 * - What the person takes back (a computer they remove, a recovery code they replace) is written in the profiles too, so the
 *   server cannot bring it back, neither on purpose nor because it went back to a copy.
 * - Whoever is removed may keep the keys, so they change with it (`changeKeys`). Which ones are good is in `profile-keys.ts`: with
 *   others nothing is read or written.
 *
 * What is about to be sent and cannot be made twice (a profile, a recovery code) is written down first, so a lost answer
 * or a restart goes on with the same one. So is whom the person removes. New keys are given to this same computer with the
 * request that changes them, so after a lost answer they are found where the others find theirs.
 */
import { createHash, randomBytes, randomUUID } from 'crypto'
import { createKeyPair, createProfileKey, createRecovery as makeRecovery, enteringLetters, firstKeys, hideRecoverySeal, lettersBetween, openRecovery, openRecoverySeal, profileCipher, recoveryProof, sealKeyring, sealProfileKeys, type DeviceKind, type KeyPair, type ProfileCipher } from '../domain/encryption'
import { FORMAT, type CloudView, type Json } from '../domain/contract'
import { CloudRefusal, CloudUnreachable, hasNoNetwork, isToWait, type CloudApi, type CloudKeys, type DeviceKeys, type KeyChange, type KeyStanding, type ReadUntil } from '../ports'
import type { CloudIdentity, HeldProfile, IdentityStore } from './identity-file'
import { CloudError } from './refusal'
import { b64, bytes, highestOf, isEarlier, isPublicKey, keyIdOf, keysOf, mayBeOut, olderOf, openGiven, removedWithKeys, renewed, versionOf } from './profile-keys'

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
export type SessionView = Pick<CloudView, 'session' | 'account' | 'signInError' | 'putOut' | 'computers' | 'left' | 'approvers' | 'recovery'> & { keys?: Omit<NonNullable<CloudView['keys']>, 'stops'> }
export interface SessionProfile { id: string; /** Null while this computer has no key for it. */ name: string | null; format: number; seq: number; /** Goes with `seq`. Null: the server has not said it yet. */ tag: string | null; /** The keys it has, not the ones that are held here. */ keyId: string | null; position: number }
/**
 * A computer of the account that is given nothing, and why:
 * - `other_key`: the server gives a key for it that is not the one it had. It has no honest reason to.
 * - `removed`: the person removed it and the server has it in the account again, as after going back to a copy. It is asked to remove it, every time.
 * - `unknown`: another computer may have let it in and not have told this one yet, or it is the server's own. Only worth telling when it lasts.
 */
export interface UntrustedComputer { id: string; name: string; why: 'other_key' | 'removed' | 'unknown'; /** Since when, as far as is known since the app started. */ since: string }
export type CloudSession = ReturnType<typeof createCloudSession>

type Listed = Awaited<ReturnType<CloudApi['devices']>>[number]
type ListedProfile = Awaited<ReturnType<CloudApi['profiles']>>[number]
type SignInError = NonNullable<CloudView['signInError']>
type SignInResult = 'in' | 'waiting' | 'failed'
type KnownComputer = CloudIdentity['computers'][string]
type UntilOf = (profileId: string) => ReadUntil | undefined
type Heard = Parameters<CloudApi['profiles']>[0]

const ATTEMPT_MS = 10 * 60_000
/** The server marks when it saw a computer once a minute: only what is well over that is a clock that is wrong, and what is shown does not move with each answer. */
const CLOCKS_APART_MS = 2 * 60_000
const secret = (): string => randomBytes(32).toString('base64url')
const without = <T>(record: Record<string, T>, ...ids: string[]): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)))
const refusedWith = (error: unknown, ...codes: string[]): boolean => error instanceof CloudRefusal && codes.includes(error.code)
/** The person has to sign in again, or to be let use this cloud again. */
const isOut = (error: unknown): error is CloudRefusal => refusedWith(error, 'signed_out', 'not_invited', 'blocked')
/** The server says no to what was asked, and did not do it. That this is no moment to ask says nothing of what was asked before. */
const isNo = (error: unknown): boolean => error instanceof CloudRefusal && error.status < 500 && !isOut(error) && !isToWait(error)
/** What went wrong is of one thing: the rest of the round goes on. */
const isOfOneThing = (error: unknown): boolean => error instanceof CloudRefusal && !isOut(error) && !isToWait(error)
/** What the browser brings back when nobody signed in. */
const BROUGHT: ReadonlySet<string> = new Set<SignInError>(['access_denied', 'not_invited', 'no_room', 'blocked', 'github_unavailable'])
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const fieldsOf = (content: Json): Record<string, Json> => content !== null && typeof content === 'object' && !Array.isArray(content) ? content : {}

/** What the server said last. It is asked again at every start. */
const nothingYet = () => ({
  /** The server does not let this computer in. */
  heldBack: false,
  /** It does, but there are profiles and none opens: nobody gave them yet, or it was a computer the person did not confirm here. The recovery code opens them too. */
  locked: false,
  devices: [] as Listed[],
  /** When they were asked for, the last time that they came. Null: they never have. */
  listedAt: null as number | null,
  /** What the server knows how to do beyond the first version. */
  features: [] as string[],
  /** How far ahead of the clock of the server the one of this computer is, in ms: when each computer was seen is said by that one, and read by this one. */
  ahead: 0,
  approvers: [] as Array<{ id: string; name: string; publicKey: string }>,
  /** Null: not known. It never means that there are none. `back`: its keys are some that were held here before the ones of now. */
  profiles: null as Array<{ id: string; format: number; seq: number; tag: string | null; keyVersion: number; keyId: string | null; back: boolean }> | null,
  /** The public key of the recovery code in force; null: there is none; undefined: not known. */
  recoveryKey: undefined as string | null | undefined,
  /** A trusted computer wrote another recovery key since: which one is in force has to be asked again. */
  recoveryInDoubt: false,
  /** The first key seen of each computer that is not trusted yet, and what the server said it was: its letters are what the person compares, so another one that arrives later is not used. */
  seen: new Map<string, { publicKey: string; kind: DeviceKind }>(),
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
  /** What seals for a recovery code, by what it was hidden in. */
  const seals = new Map<string, string>()
  const warned = new Set<string>()
  /** The copied ones the server did not accept: they are not tried again. */
  const noLongerIn = new Set<string>()
  let known = nothingYet()
  /** The server no longer accepts this computer. Its keys are kept: they may be the only ones that open the profiles. */
  let out: 'signed_out' | 'not_invited' | 'blocked' | null = null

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
  /** It was in, and the cloud does not take it any more: the person did not sign out, and signing in may not be in their hands. */
  let isPutOut = false
  /** Not of an action that was still waiting when the person signed out: there is nobody to be put out. */
  function noteOut(error: CloudRefusal): void {
    const own = current()
    if (!own) return
    // Deleting the account was asked for from here and the answer was lost. This is what it would say if it was done, and also if this computer was removed: the person is told both.
    if (own.deleting && error.code === 'signed_out') { forgetHere(); signInError = 'signed_out'; return }
    out = error.code as typeof out
    signInError = error.code as SignInError
    isPutOut = true
  }
  /** Who this computer was in the account, its token and its keys. It is as one where nobody ever signed in. */
  function forgetHere(): void {
    if (current()) identity.write(null)
    // Their page would go on saying that this computer is in.
    for (const [open, { result }] of attempts) if (result) attempts.delete(open)
    known = nothingYet()
    out = null
    signInError = undefined
    isPutOut = false
  }
  const ownKeys = (own: Pick<CloudIdentity, 'publicKey' | 'privateKey'>): KeyPair => ({ publicKey: bytes(own.publicKey), privateKey: bytes(own.privateKey) })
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

  async function round(readUntil?: UntilOf, heard?: Heard): Promise<void> {
    if (!current()) return
    const me = await api.me(), features = me.features ?? []
    out = null
    signInError = undefined
    isPutOut = false
    // The answer of deleting it was lost, and it is here: it was not done. Only the person asks for that again.
    if (signedIn().deleting) update({ deleting: undefined })
    // It would let whoever is removed go on reading.
    if (signedIn().changesKeys && !features.includes('keys')) throw new CloudRefusal(409, 'older_cloud')
    known.features = features
    // Asked also when the server says it is in already: it may have been closed just after.
    const entered = signedIn().device.state === 'pending' && await enterWithCopy()
    known.heldBack = me.device.state === 'pending' && !entered
    known.recoveryKey = me.recovery?.publicKey ?? null
    known.recoveryInDoubt = false
    update({ account: { id: signedIn().account.id, name: me.account.name }, ...(features.includes('keys') && { changesKeys: true }) })
    chooseRecovery()
    if (known.heldBack) {
      known.devices = []
      known.approvers = me.approvers ?? []
      return spellLetters()
    }
    const askedAt = now(), [devices, listed, missing] = await Promise.all([api.devices(), api.profiles(heard), api.missingEnvelopes(features.includes('keys'))])
    known.devices = devices
    known.listedAt = askedAt
    // This request is something that was seen of this computer, at most a minute ago: what is more than that is of the clocks.
    const seen = devices.find(({ id }) => id === signedIn().device.id)?.seenAt, ahead = seen === undefined ? known.ahead : now() - seen
    if (Math.abs(ahead - known.ahead) > CLOCKS_APART_MS) known.ahead = ahead
    known.approvers = devices.filter(device => device.state === 'approved' && device.kind === 'computer' && device.id !== signedIn().device.id)
    for (const { id, publicKey, state: listed } of devices) if (listed !== 'revoked' && (keyOf(id) ?? publicKey) !== publicKey) warnOnce(`the server lists computer ${id} with a key that is not its own: it is not used`)
    enter()
    // Before forgetting who was removed: what it sealed for this computer while it was trusted is still good.
    await openProfiles(listed)

    noteComputers()
    // Nothing else depends on these, and they are looked at again in the next round.
    for (const work of [removeAgain, () => changeOwed(readUntil), () => fillGaps(missing)]) try { await work() } catch (error) { if (!isOfOneThing(error)) throw error }
    await hideSeals()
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
      let profiles: CloudIdentity['profiles']
      try {
        const there = deps.as!(copy.token)
        // The keys may have changed since it was copied, and what that computer was given after is only opened with what it had.
        profiles = { ...copy.profiles, ...await keysFrom(there, copy, await there.profiles()) }
        await there.approveDevice(own.device.id)
      } catch (error) {
        if (!(error instanceof CloudRefusal) || isToWait(error)) throw error
        if (error.status < 500) noLongerIn.add(id)
        continue
      }
      update({
        device: { ...own.device, state: 'approved' }, trusted: { ...copy.trusted, ...own.trusted },
        computers: { ...copy.computers, [id]: { ...copy.computers[id], name, removed: false, entered: true }, ...own.computers },
        // What was being made there is not known to be in force.
        recoveryKeys: { ...without(copy.recoveryKeys, copy.pendingRecovery?.publicKey ?? ''), ...own.recoveryKeys },
        profiles: { ...Object.fromEntries(Object.entries(profiles).filter(([, { unanswered }]) => !unanswered)), ...own.profiles },
        ...(copy.renewRecovery && { renewRecovery: copy.renewRecovery }),
      })
      return true
    }
    return false
  }

  /** The keys that the profiles have now, of those that `who` does not hold and somebody it trusts has given to it. */
  async function keysFrom(server: CloudApi, who: Pick<CloudIdentity, 'device' | 'publicKey' | 'privateKey' | 'trusted' | 'profiles'>, listed: ListedProfile[]): Promise<CloudIdentity['profiles']> {
    const found: CloudIdentity['profiles'] = {}, own = { ...ownKeys(who), recipientId: who.device.id }
    const sender = (id: string): { publicKey: Uint8Array } | undefined => Object.hasOwn(who.trusted, id) ? { publicKey: bytes(who.trusted[id]!) } : undefined
    for (const { id, keyVersion, keyId, sealedKey, sealedBy } of listed) {
      const held = who.profiles[id]
      if (held && (keyIdOf(held) === keyId || await isEarlier(id, held, keyId))) continue
      let opened = keyId === null && sealedKey && sealedBy ? await openGiven(id, { keyVersion, keyId, keyring: null, envelopes: [{ sealedKey, sealedBy }] }, own, sender, held) : null
      // The list has only the first envelope that came. The first server keeps no more.
      if (!opened && known.features.includes('keys')) {
        try { opened = await openGiven(id, await server.profileKeys(id), own, sender, held) } catch (error) { if (!isOfOneThing(error)) throw error }
      }
      if (opened) found[id] = opened
      else if (sealedKey && sealedBy && sender(sealedBy)) warnOnce(`the key of profile ${id} was not sealed by the computer the server says: it is not used`)
    }
    return found
  }
  async function openProfiles(listed: ListedProfile[]): Promise<void> {
    const before = Object.keys(signedIn().profiles), opened = await keysFrom(api, signedIn(), listed), found = { ...signedIn().profiles, ...opened }
    for (const { id, keyId, sealedName } of listed) {
      const held = found[id]
      if (!held || keyIdOf(held) !== keyId) continue
      try { opened[id] = { ...held, name: await (await cipherWith(id, held)).openName(bytes(sealedName)) } } catch { warnOnce(`the name of profile ${id} does not open`) }
    }
    update({ profiles: { ...signedIn().profiles, ...opened } })
    const { profiles: held } = signedIn()
    known.profiles = await Promise.all(listed.map(async ({ id, format, seq, tag, keyVersion, keyId }) => {
      const mine = held[id]
      return { id, format, seq, tag, keyVersion, keyId, back: !!mine && keyIdOf(mine) !== keyId && await isEarlier(id, mine, keyId) }
    }))
    known.locked = listed.length > 0 && !listed.some(({ id }) => held[id])
    learnRemovals(before)
  }
  /** What comes with new keys says who was removed when they were made: a computer that is trusted here says it. `before`: the profiles that were here already, and whose keys those had. */
  function learnRemovals(before: readonly string[]): void {
    const { profiles, computers, device: own } = signedIn(), gone = [...new Set(Object.values(profiles).flatMap(({ now }) => now?.out ?? []))].filter(id => id !== own.id && !computers[id]?.dismissed)
    // The person had asked for it here, and the answer was lost.
    for (const id of gone) if (computers[id]?.leaving) settleRemoval(id, known.recoveryKey !== null); else { dismiss(id); noteComputer(id, { keeps: [] }) }
    if (gone.length) owe(before)
  }
  /** Somebody who was removed has the first key of these profiles. */
  function owe(ids: readonly string[]): void {
    const { profiles } = signedIn()
    update({ profiles: { ...profiles, ...Object.fromEntries(Object.entries(profiles).filter(([id, { now, unanswered }]) => ids.includes(id) && !now && !unanswered).map(([id, held]) => [id, { ...held, owed: true }])) } })
  }

  /** The other computers that are not in the account any more. */
  function removedIn({ computers, device: own }: CloudIdentity): string[] { return Object.keys(computers).filter(id => computers[id]!.removed && id !== own.id) }
  function noteComputers(): void {
    const own = signedIn(), computers = { ...own.computers }, first = Object.keys(own.profiles).filter(id => !own.profiles[id]!.now)
    let hadKeys = false
    // Only what a person said of who was removed is for ever. What the server said lasts while it says so; the trust does not come back with it.
    for (const { id, state: listed } of known.devices) if (computers[id]?.removed) computers[id] = { ...computers[id]!, removed: listed === 'revoked' || !!computers[id]!.dismissed }
    for (const { id, name, state: listed } of known.devices) if (listed !== 'pending') {
      const { keyless, ...before } = computers[id] ?? { removed: false }
      // Another computer was letting it in when it was removed here: it was not only waiting.
      hadKeys ||= !!keyless && (!!before.dismissed || listed === 'revoked')
      computers[id] = { ...before, name, removed: listed === 'revoked' || before.removed }
    }
    for (const [id, computer] of Object.entries(computers)) if (computer.dismissed && !computer.keeps) computers[id] = { ...computer, keeps: computer.keyless ? [] : first }
    // An earlier version takes a phone for a computer: the letters that were compared then are not the ones of a phone, and it would be given what lets it write.
    const mistaken = known.devices.filter(({ id, kind }) => kind === 'phone' && own.trusted[id] && !own.computers[id]?.phone).map(({ id }) => id), doubtful = [...removedIn({ ...own, computers }), ...mistaken]
    update({ computers, trusted: without(own.trusted, ...doubtful), compared: own.compared.filter(id => !doubtful.includes(id)), device: { ...own.device, name: computers[own.device.id]?.name ?? own.device.name } })
    if (hadKeys && own.changesKeys) owe(first)
    // The person removed it and the answer was lost: it was done.
    for (const [id, { leaving, changes }] of Object.entries(computers)) if (leaving && !known.devices.some(device => device.id === id && device.state !== 'revoked')) {
      settleRemoval(id, known.recoveryKey !== null)
      if (changes) owe(first)
    }
    const doubted = untrusted().map(({ id }) => id)
    for (const id of known.doubted.keys()) if (!doubted.includes(id)) known.doubted.delete(id)
  }
  /** A server that went back to a copy has again the computers the person had removed, and lets them in. */
  async function removeAgain(): Promise<void> {
    const { computers, device: own } = signedIn()
    for (const { id, state: listed } of known.devices) if (listed !== 'revoked' && id !== own.id && computers[id]?.dismissed) await takeOut(id)
  }

  /** Whether they are the ones that the profile has, and nobody who was removed has them (`KeyStanding`). */
  function standing(id: string): KeyStanding {
    const own = current(), held = own?.profiles[id], there = known.profiles?.find(profile => profile.id === id)
    if (!own || !held) return 'waiting'
    if (there && there.keyId !== keyIdOf(held)) return there.back ? 'owed' : 'waiting'
    return mayBeOut(held, removedWithKeys(own)) ? 'owed' : 'good'
  }

  /**
   * Gives the profiles' keys to whoever should have them and does not, if it is trusted. In the first server, one that was given nothing
   * yet trusts only who let it in: what another one sealed would not open there, and that server keeps the first. The others keep one from
   * each, and this computer leaves one for itself too: after a lost answer it is all it has.
   */
  async function fillGaps(missing: Awaited<ReturnType<CloudApi['missingEnvelopes']>>): Promise<void> {
    const own = signedIn()
    const envelopes = (await Promise.all(missing.flatMap(({ profileId, keyVersion, keyId, recipientId, kind, publicKey }) => {
      const held = own.profiles[profileId], recovery = kind === 'recovery' && recipientId === own.account.id ? own.recovery : null
      const trusted = kind === 'recovery' ? recovery?.publicKey : own.trusted[recipientId], to = kind === 'recovery' || !own.computers[recipientId]?.phone ? 'computer' : 'phone'
      if (!held || versionOf(held) !== keyVersion || keyIdOf(held) !== keyId || standing(profileId) !== 'good' || trusted !== publicKey || (to === 'phone' && !held.now)) return []
      const trustsBack = own.changesKeys || kind === 'recovery' || recipientId === own.device.id || own.compared.includes(recipientId) || known.profiles!.some(({ id }) => !missing.some(gap => gap.profileId === id && gap.recipientId === recipientId))
      if (!trustsBack) return []
      const from = recovery ? { seal: bytes(recovery.seal) } : ownKeys(own)
      return [keysOf(profileId, held).then(keys => sealProfileKeys(keys, from, { publicKey: bytes(publicKey), recipientId, kind: to }, profileId)).then(
        sealed => [{ profileId, recipientId, keyVersion, ...(keyId && { keyId }), sealedKey: b64(sealed) }],
        () => { warnOnce(`the key of ${recipientId} is not one: it is given no profile`); return [] },
      )]
    }))).flat()
    if (envelopes.length) await api.putEnvelopes(envelopes)
  }

  // ── Changing the keys ────────────────────────────────────────────────────────────────────

  /**
   * Other keys for these profiles, sealed for every computer and phone that is trusted here. The rest are given nothing until somebody compares
   * letters with them. All of it is done or none. `remove` leaves in the same step (`gone`: it left before), and with it the recovery code:
   * whoever has the files of that computer knows how to seal for it. When it left without that, the person is asked for another code.
   * `read`: until where each profile was read here, when that is known. If there is more there, `keys_changed`.
   */
  async function changeKeys(only: readonly string[], { remove, gone, read }: { remove?: string; gone?: string; read?: ReadonlyMap<string, ReadUntil> } = {}): Promise<void> {
    const own = signedIn(), listed = known.profiles ?? [], leaves = remove ?? gone, out = [...Object.keys(own.computers).filter(id => own.computers[id]!.dismissed && id !== own.device.id), ...(leaves ? [leaves] : [])]
    const staying = known.devices.filter(({ id, state: listed }) => listed === 'approved' && id !== remove && id !== own.device.id)
    const able = await Promise.all(staying.map(({ id, publicKey }) => own.trusted[id] === publicKey && !out.includes(id) && isPublicKey(publicKey)))
    const given = [own.device, ...staying.filter((_, at) => able[at])].map(({ id }) => ({ recipientId: id, publicKey: bytes(id === own.device.id ? own.publicKey : own.trusted[id]!), kind: own.computers[id]?.phone ? 'phone' as const : 'computer' as const }))
    const skipped = listed.filter(({ id }) => !only.includes(id)).map(({ id }) => id)
    const code = leaves ? null : own.recovery, renew = !!code && only.some(id => removedWithKeys(own).some(removed => !own.profiles[id]!.now?.out.includes(removed)))
    const made = await Promise.all(listed.filter(({ id }) => only.includes(id)).map(async ({ id, seq, tag, keyVersion }) => {
      const held = own.profiles[id]!, until = read?.get(id) ?? { seq, tag }, { next, keys, ring } = await renewed(id, held, Math.max(highestOf(held), keyVersion) + 1, [...new Set([...held.now?.out ?? [], ...out])])
      const envelopes = await Promise.all([
        ...given.map(async to => ({ recipientId: to.recipientId, sealedKey: b64(await sealProfileKeys(keys, ownKeys(own), to, id)) })),
        ...(code ? [sealProfileKeys(keys, { seal: bytes(code.seal) }, { publicKey: bytes(code.publicKey), recipientId: own.account.id, kind: 'computer' }, id).then(sealed => ({ recipientId: own.account.id, sealedKey: b64(sealed) }))] : []),
      ])
      const change: KeyChange = { id, seq: until.seq, ...(until.tag !== null && { tag: until.tag }), from: keyVersion, to: keys.version, keyId: next.now!.id, sealedName: b64(await (await cipherWith(id, next)).sealName(held.name)), keyring: b64(await sealKeyring(ring, keys, id)), envelopes }
      return { id, next, change }
    }))
    const { recovery } = await api.changeKeys({
      ...(remove && { remove }), recovery: leaves ? 'drop' : 'keep', profiles: made.map(({ change }) => change), skipped,
      without: [...staying.filter((_, at) => !able[at]).map(({ id }) => id), ...(!leaves && !code && known.recoveryKey !== null ? [own.account.id] : [])],
    })
    // The keys of before and the new ones in one write, with who left. It may have those of the profiles that this computer does not open.
    const after = signedIn()
    update({
      profiles: { ...after.profiles, ...Object.fromEntries(made.map(({ id, next }) => [id, next])) },
      ...(leaves && dismissedIn(after, leaves, { keeps: skipped })),
      ...(!recovery && retiredIn(after, null)),
      ...(renew && recovery && { renewRecovery: code.publicKey }),
    })
    // It counts as one more change of each.
    known.profiles = known.profiles?.map(profile => { const now = made.find(({ id }) => id === profile.id)?.change; return now ? { ...profile, seq: now.seq + 1, tag: null, keyVersion: now.to, keyId: now.keyId, back: false } : profile }) ?? null
    if (remove) known.devices = known.devices.filter(({ id }) => id !== remove)
    if (!recovery) recoveryIs(null)
  }
  /** The profiles whose keys are here. The others keep theirs: whoever has them changes them. */
  const changeable = (): string[] => (known.profiles ?? []).map(({ id }) => id).filter(id => standing(id) !== 'waiting')
  /**
   * Nothing goes on with keys that somebody who was removed may have. And a phone is given none while a profile has its first one, which would
   * let it write: that waits for this computer to have what is in the profile, because who wrote it may be off for days.
   */
  async function changeOwed(readUntil?: UntilOf): Promise<void> {
    const own = signedIn()
    if (!own.changesKeys) return
    const phone = known.devices.some(({ id, state: listed }) => listed === 'approved' && own.trusted[id] && own.computers[id]?.phone), owed = (known.profiles ?? []).filter(({ id }) => standing(id) === 'owed').map(({ id }) => id)
    const isRead = ({ id, seq, tag }: { id: string; seq: number; tag: string | null }): boolean => { const read = readUntil?.(id); return seq === 0 || (read?.seq === seq && read.tag === tag) }
    const first = phone ? (known.profiles ?? []).filter(profile => standing(profile.id) === 'good' && !own.profiles[profile.id]!.now && isRead(profile)).map(({ id }) => id) : []
    if (owed.length || first.length) await changeKeys([...owed, ...first])
  }
  /** Somebody the person removes leaves the account, and the keys change unless it was still waiting for them. */
  async function takeOut(id: string, read?: ReadonlyMap<string, ReadUntil>): Promise<void> {
    const own = signedIn(), before = own.computers[id]
    // One that was ever seen in, or was removed with keys, had them, although the server says now that it waits.
    const waits = known.devices.find(device => device.id === id)?.state === 'pending' && !own.trusted[id] && (!before || !!before.keyless), changes = !!own.changesKeys && !waits
    noteComputer(id, { leaving: true, ...(waits && { keyless: true }), ...(changes && { changes: true }) })
    try {
      if (changes) await changeKeys(changeable(), { remove: id, read })
      else {
        const { recovery } = await api.removeDevice(id)
        settleRemoval(id, recovery)
      }
    } catch (error) {
      if (!refusedWith(error, 'not_found')) {
        if (isNo(error)) update({ computers: { ...without(signedIn().computers, id), ...(before && { [id]: { ...before, leaving: undefined, changes: undefined } }) } })
        throw error
      }
      // It is gone already. The keys change as well, if they were to: the server only says that it is not there.
      if (changes) await changeKeys(changeable(), { gone: id, read })
      settleRemoval(id, known.recoveryKey !== null)
    }
    known.devices = known.devices.filter(device => device.id !== id)
  }
  /** From version 2 a phone reads the profiles too: what seals for the recovery code goes hidden from it. */
  async function hideSeals(): Promise<void> {
    const { recovery, profiles } = signedIn()
    for (const [id, held] of recovery ? Object.entries(profiles) : []) {
      if (!held.now || held.now.hidden?.publicKey === recovery!.publicKey) continue
      noteHidden(id, held.now.id, { publicKey: recovery!.publicKey, sealed: b64(await hideRecoverySeal({ seal: bytes(recovery!.seal) }, await keysOf(id, held), id)) })
    }
  }
  function noteHidden(profileId: string, keyId: string, hidden: { publicKey: string; sealed: string }): void {
    const { profiles } = signedIn(), held = profiles[profileId]
    if (held?.now?.id === keyId) update({ profiles: { ...profiles, [profileId]: { ...held, now: { ...held.now, hidden } } } })
  }

  // ── Trust ────────────────────────────────────────────────────────────────────────────────

  const keyOf = (id: string): string | undefined => current()?.trusted[id] ?? known.seen.get(id)?.publicKey
  /** What it was when its letters were compared; until then, what the server said it was. It is part of the letters, so a lie is seen. */
  function kindOf(id: string): DeviceKind { const own = current(); return own?.trusted[id] ? own.computers[id]?.phone ? 'phone' : 'computer' : known.seen.get(id)?.kind ?? 'computer' }
  function see({ id, publicKey, kind }: Pick<Listed, 'id' | 'publicKey' | 'kind'>): void { if (!known.seen.has(id)) known.seen.set(id, { publicKey, kind }) }
  /** The key of who lets in goes first, so both screens spell the same. */
  function pairWith(id: string): { approver: string; newcomer: string; kind: DeviceKind; name: string } {
    const own = signedIn().publicKey, other = keyOf(id)!, [approver, newcomer, kind] = state() === 'waiting' ? [other, own, 'computer' as const] : [own, other, kindOf(id)]
    return { approver, newcomer, kind, name: `${approver} ${newcomer} ${kind}` }
  }
  const lettersWith = (id: string): string | undefined => keyOf(id) && letters.get(pairWith(id).name)
  /** Of one that is in already: another computer let it in, or the recovery code did. Also when they were compared here, because on the other one they may have to be compared once more. */
  const comparable = ({ id, state: listed }: Listed): boolean => { const own = signedIn(); return listed === 'approved' && id !== own.device.id && !own.computers[id]?.removed }
  const betweenName = (id: string): string => `between ${keyOf(id)} ${kindOf(id)}`
  async function spellLetters(): Promise<void> {
    const waiting = state() === 'waiting', own = signedIn()
    if (!waiting) await Promise.all(known.devices.filter(comparable).map(async device => {
      see(device)
      const name = betweenName(device.id)
      if (!letters.has(name)) letters.set(name, await lettersBetween({ publicKey: bytes(own.publicKey), kind: 'computer' }, { publicKey: bytes(keyOf(device.id)!), kind: kindOf(device.id) }, own.account.id))
    }))
    await Promise.all((waiting ? known.approvers.map(approver => ({ ...approver, kind: 'computer' as const })) : known.devices.filter(device => device.state === 'pending')).map(async device => {
      see(device)
      const { approver, newcomer, kind, name } = pairWith(device.id)
      // Slow on purpose: each pair is spelled once. Each half is of one key, but over both: by itself, a key with the letters
      // of a computer that is already in could be looked for during months, and one for any that comes be ready in a table.
      if (!letters.has(name)) letters.set(name, await enteringLetters({ publicKey: bytes(approver) }, { publicKey: bytes(newcomer), kind }, signedIn().account.id))
    }))
  }
  /** The person has read the same letters on both screens. `read`: the ones that were on this one. */
  function trust(id: string, read: string): void {
    const own = signedIn(), key = keyOf(id)
    if (!key || own.computers[id]?.removed) throw new CloudRefusal(404, 'not_found')
    // Said twice: there is nothing left to compare.
    if (own.compared.includes(id) || (own.trusted[id] && !lettersWith(id))) return
    if (read !== lettersWith(id)) throw new CloudRefusal(409, 'letters_differ')
    believe(id, key)
  }
  /** With what it is, which is part of the letters. */
  function believe(id: string, publicKey: string): void {
    const own = signedIn(), phone = kindOf(id) === 'phone'
    update({ trusted: { ...own.trusted, [id]: publicKey }, compared: [...own.compared, id], ...(phone && { computers: { ...own.computers, [id]: { ...own.computers[id], name: nameOf(id), removed: false, phone } } }) })
  }
  const nameOf = (id: string): string => current()?.computers[id]?.name || known.devices.find(device => device.id === id)?.name || ''
  function noteComputer(id: string, what: Partial<KnownComputer>): void {
    const { computers } = signedIn()
    update({ computers: { ...computers, [id]: { ...computers[id], name: nameOf(id), removed: computers[id]?.removed ?? false, ...what } } })
  }
  /** The person removed it. */
  function dismissedIn(own: CloudIdentity, id: string, what: Partial<KnownComputer> = {}): Pick<CloudIdentity, 'computers' | 'trusted'> {
    const { phone, keyless, keeps } = own.computers[id] ?? {}
    return { computers: { ...own.computers, [id]: { name: nameOf(id), removed: true, dismissed: true, ...(phone && { phone }), ...(keyless && { keyless }), ...(keeps && { keeps }), ...what } }, trusted: id === own.device.id ? own.trusted : without(own.trusted, id) }
  }
  const dismiss = (id: string): void => update(dismissedIn(signedIn(), id))
  /** `recovery`: there is still a code. The one it had set goes with it. */
  function settleRemoval(id: string, recovery: boolean): void {
    dismiss(id)
    if (!recovery) { update(retiredIn(signedIn(), null)); recoveryIs(null) }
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
   * Whether the profiles go on being open somewhere without this computer: in another one that has opened them, or with a code the
   * person has. The server also counts one that was let in but never finished coming in, a phone, and a code nobody has seen.
   * `gaps`: who has not been given the keys that a profile has now.
   */
  function opensElsewhere(gaps: Awaited<ReturnType<CloudApi['missingEnvelopes']>>): boolean {
    const own = signedIn(), there = (known.profiles?.map(({ id }) => id) ?? Object.keys(own.profiles)).filter(id => own.profiles[id]), has = (recipient: string, id: string): boolean => !gaps.some(gap => gap.recipientId === recipient && gap.profileId === id)
    const others = Object.entries(own.computers).filter(([id, { entered, removed, phone }]) => id !== own.device.id && entered && !removed && !phone && (!known.devices.length || known.devices.some(device => device.id === id && device.state === 'approved'))).map(([id]) => id)
    return there.every(id => (recoveryExists() && has(own.account.id, id)) || others.some(other => has(other, id)))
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
  const retiredIn = (own: CloudIdentity, good: { publicKey: string; seal: string } | null): Pick<CloudIdentity, 'recoveryKeys'> => ({ recoveryKeys: { ...Object.fromEntries(Object.keys(own.recoveryKeys).map(publicKey => [publicKey, null])), ...(good && { [good.publicKey]: good.seal }) } })
  /** Puts in force the code that waits for it: always the same one, until the server says yes or no. */
  async function sendRecovery(): Promise<void> {
    const own = signedIn(), { publicKey, seal, sealedKey, proof } = own.pendingRecovery!
    // The answer may have been lost the last time.
    if (known.recoveryKey !== publicKey) {
      const to = { publicKey: bytes(publicKey), recipientId: own.account.id, kind: 'computer' } as const
      const send = async (): Promise<void> => {
        const mine = signedIn().profiles, held = (known.profiles ?? []).flatMap(({ id }) => { const profile = mine[id]; return profile ? [{ id, ...profile }] : [] })
        const envelopes = await Promise.all(held.map(async profile => { const keyId = keyIdOf(profile); return { profileId: profile.id, ...(keyId && { keyId }), sealedKey: b64(await sealProfileKeys(await keysOf(profile.id, profile), { seal: bytes(seal) }, to, profile.id)) } }))
        await api.putRecovery({ publicKey, sealedKey, proof, envelopes })
      }
      try {
        try { await send() } catch (error) {
          if (!refusedWith(error, 'envelopes_missing', 'key_changed')) throw error
          // Another computer has just made a profile, or changed its keys. When they are not here yet either, the code would not open it.
          await round()
          await send().catch((later: unknown) => { throw refusedWith(later, 'envelopes_missing', 'key_changed') ? new CloudRefusal(409, 'no_key') : later })
        }
      } catch (error) {
        // A clear no: the code the person already has goes on working, and this one never existed.
        if (isNo(error)) update({ pendingRecovery: null })
        throw error
      }
    }
    update(retiredIn(signedIn(), { publicKey, seal }))
    recoveryIs(publicKey)
  }

  // ── Profiles ─────────────────────────────────────────────────────────────────────────────

  function cipherWith(profileId: string, held: HeldProfile): Promise<ProfileCipher> {
    const name = `${profileId} ${held.now ? `${held.now.key} ${held.now.old.length}` : held.key}`
    if (!ciphers.has(name)) ciphers.set(name, keysOf(profileId, held).then(keys => profileCipher(profileId, keys, olderOf(held))))
    return ciphers.get(name)!
  }
  function profiles(): SessionProfile[] {
    const own = current()
    return own ? (known.profiles ?? []).map(({ id, format, seq, tag, keyId }, position) => ({ id, format, seq, tag, keyId, name: own.profiles[id]?.name ?? null, position })) : []
  }
  function heldProfile(id: string): CloudIdentity['profiles'][string] {
    const held = letIn().profiles[id]
    if (!held || standing(id) !== 'good') throw new CloudRefusal(409, 'no_key')
    return held
  }

  function view(): SessionView {
    const own = current(), session = state()
    if (!own || session === 'out') return { session, account: null, ...(signInError && { signInError }), ...(isPutOut && { putOut: true as const }), computers: [], left: [], approvers: [], recovery: { exists: false } }
    return {
      session,
      account: { name: own.account.name, ...(session === 'in' && known.features.includes('account') && { canDelete: true as const }) },
      ...(signInError && { signInError }),
      computers: known.devices.flatMap(device => {
        const { id, name, platform, state: listed, seenAt } = device
        if (listed === 'revoked') return []
        const read = session === 'in' && listed === 'pending' ? lettersWith(id) : undefined
        const compare = session === 'in' && comparable(device) ? letters.get(betweenName(id)) : undefined
        return [{
          id, name, platform, state: listed, here: id === own.device.id, lastSeenAt: new Date(seenAt + known.ahead).toISOString(), ...(kindOf(id) === 'phone' && { phone: true as const }), ...(read && { letters: read }),
          ...(id !== own.device.id && own.compared.includes(id) && { compared: true as const }), ...(compare && { compare }),
        }]
      }),
      left: removedIn(own),
      // Not one that the person removed on this computer, and that a server that went back has again.
      approvers: session === 'waiting' ? known.approvers.flatMap(({ id, name, publicKey }) => { const read = own.computers[id]?.removed ? undefined : lettersWith(id); return read ? [{ id, name, letters: read, confirmed: own.trusted[id] === publicKey }] : [] }) : [],
      // While it waits, whose code it is cannot be known: a new computer trusts nobody yet. The person knows if they have it, and it proves itself.
      recovery: { exists: session === 'waiting' ? known.recoveryKey !== null : recoveryExists(), ...(session === 'in' && recoveryExists() && recoveryInForce(own) === own.renewRecovery && { renew: true as const }) },
      ...(own.changesKeys && { keys: { kept: keptBy(own), without: session === 'in' ? known.devices.filter(({ id, state: listed }) => listed === 'approved' && id !== own.device.id && !own.trusted[id] && !own.computers[id]?.removed).map(({ id, name }) => ({ id, name })) : [] } }),
    }
  }
  /** Those who were removed without the keys of a profile changing: before it could be done, or from an earlier Specrails. */
  function keptBy({ computers, profiles: held }: CloudIdentity): Array<{ id: string; name: string }> {
    const first = (known.profiles ?? []).filter(({ id, keyId }) => keyId === null && held[id] && !held[id]!.now).map(({ id }) => id)
    return Object.entries(computers).filter(([, { dismissed, keeps }]) => dismissed && keeps?.some(id => first.includes(id))).map(([id, { name }]) => ({ id, name }))
  }

  const deviceKeys: DeviceKeys = {
    self: () => { const own = current(); return own && state() === 'in' ? { id: own.device.id, accountId: own.account.id, ...ownKeys(own) } : null },
    compared: id => {
      const own = current(), publicKey = own?.trusted[id]
      return own && publicKey && id !== own.device.id && own.compared.includes(id) && !own.computers[id]?.removed ? { id, publicKey: bytes(publicKey), kind: kindOf(id), name: nameOf(id) } : null
    },
  }

  const keys: Omit<CloudKeys, 'refresh'> = {
    deviceId: () => current()?.device.id ?? null,
    async cipher(profileId) {
      const held = current()?.profiles[profileId]
      return held ? cipherWith(profileId, held) : null
    },
    keyId(profileId) { const held = current()?.profiles[profileId]; return held ? keyIdOf(held) : null },
    standing,
    trustDocuments(profileId) {
      const own = current()
      if (!own) return []
      const now = own.profiles[profileId]?.now, hidden = now?.hidden?.publicKey === own.recovery?.publicKey ? now?.hidden : undefined
      const here = own.device.id, retired = Object.keys(own.recoveryKeys).filter(publicKey => own.recoveryKeys[publicKey] === null).sort()
      // Only when it is clear which one is in force, and the person has it: an old one would overwrite what another computer has just written.
      const clear = !known.recoveryInDoubt && (!own.recovery || own.recovery.publicKey !== own.pendingRecovery?.publicKey) && (own.recovery !== null || (retired.length > 0 && (known.recoveryKey === null || retired.includes(known.recoveryKey ?? ''))))
      // What seals for the code goes as it is only where nobody but computers reads. When it is still to be hidden, what is there stays.
      const code: Record<string, string> | null = !clear ? null : !now ? { ...own.recovery } : !own.recovery ? {} : hidden ? { publicKey: hidden.publicKey, hidden: hidden.sealed } : null
      return [
        // One that was removed and came back does not write itself in again. A phone lets nobody in: it is nobody to be told of.
        ...Object.entries(own.trusted).filter(([id]) => !own.computers[id]?.dismissed && !own.computers[id]?.phone).map(([id, publicKey]) => ({ name: `trust/${id}`, content: { publicKey, ...((id === here || own.computers[id]?.entered) && { entered: true }) } })),
        ...Object.keys(own.computers).filter(id => own.computers[id]!.dismissed && id !== here && !(now && own.computers[id]!.keyless)).map(id => ({ name: `trust/${id}`, content: { removed: true } })),
        ...(code ? [{ name: 'trust/recovery', content: { ...code, ...(retired.length > 0 && { retired }) } }] : []),
      ]
    },
    async openTrust(profileId, name, content) {
      const held = current()?.profiles[profileId], { hidden } = fieldsOf(content)
      if (name !== 'trust/recovery' || !held?.now || !isText(hidden) || seals.has(hidden)) return
      try { seals.set(hidden, b64((await openRecoverySeal(bytes(hidden), await keysOf(profileId, held), profileId)).seal)) } catch { warnOnce(`what profile ${profileId} says of the recovery code does not open: it is not used`) }
    },
    learnTrust(profileId, name, content) {
      const own = current(), id = /^trust\/(recovery|[0-9a-f-]{36})$/.exec(name)?.[1], now = own?.profiles[profileId]?.now
      const { publicKey, hidden, removed, retired, entered, seal = isText(hidden) ? seals.get(hidden) : undefined } = fieldsOf(content)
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
        // It comes out different each time: the one that is there is kept, or two computers would go on writing theirs over it.
        if (now && isText(publicKey) && isText(hidden) && isText(seal)) noteHidden(profileId, now.id, { publicKey, sealed: hidden })
        return
      }
      if (removed === true) { if (!own.computers[id]?.dismissed) dismiss(id); return }
      if (!isText(publicKey)) return
      const trusted = own.trusted[id]
      if (trusted !== undefined && trusted !== publicKey) return warnOnce(`a profile gives computer ${id} another key than the one this computer trusts: it is not used`)
      // It says nothing of whom to trust: only that whoever has that key has opened a profile.
      if (entered === true && (trusted ?? known.devices.find(device => device.id === id)?.publicKey) === publicKey) noteComputer(id, { entered: true })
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
    /** Deleting the account was asked for from here, and nobody has answered. */
    isDeleting: (): boolean => !!current()?.deleting,
    /** Whether the server knows how to do that, as of the last round. */
    offers: (feature: 'orders' | 'keys' | 'phones' | 'account' | 'notices' | 'pictures' | 'shared_pictures'): boolean => known.features.includes(feature),
    /** The list of who is in the account as it came last, another one each time: with what each phone left for this computer. Null: there has been none since Specrails started, which says nothing of anybody. */
    listed: (): readonly Listed[] | null => known.listedAt === null ? null : known.devices,
    /** When it was asked for, by the clock of this computer. Null, as there. */
    listedAt: (): number | null => known.listedAt,
    /** How far ahead of the clock of the server the one of this computer is, in ms. */
    clockAhead: (): number => known.ahead,
    /** The devices whose letters were compared here, as it is written down on this computer: known without a connection too. */
    comparedDevices: (): string[] => (current()?.compared ?? []).filter(id => deviceKeys.compared(id)),
    comparedComputers: (): string[] => (current()?.compared ?? []).filter(id => deviceKeys.compared(id)?.kind === 'computer'),
    comparedPhones: (): string[] => (current()?.compared ?? []).filter(id => deviceKeys.compared(id)?.kind === 'phone'),
    /** Also without a network, and of one that was removed: a claim may still name it. Empty when it was never seen. */
    computerName: (id: string): string => current()?.computers[id]?.name ?? '',
    /** All the ones that are known, by their id. */
    computerNames: (): Record<string, string> => Object.fromEntries(Object.entries(current()?.computers ?? {}).map(([id, { name }]) => [id, name])),

    /**
     * One round of everything that is kept in step with the server. `out` and `waiting` are answers, not failures;
     * it throws `CloudUnreachable` without one, and then nothing it had is given for lost. `readUntil`: until where each profile was read here.
     * `heard`: told the mark that the mailbox had then.
     */
    async refresh(readUntil?: UntilOf, heard?: Heard): Promise<CloudView['session']> {
      try { await exclusive(() => round(readUntil, heard)) } catch (error) { if (!isOut(error)) throw error }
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
        if (!answer.code) return fail(BROUGHT.has(answer.error ?? '') ? answer.error as SignInError : 'failed')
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
          return fail(refusedWith(error, 'too_many_devices') ? 'too_many_computers' : refusedWith(error, 'not_invited', 'no_room', 'blocked', 'slow_down') ? (error as CloudRefusal).code as SignInError : 'failed')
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
          let gaps: Awaited<ReturnType<CloudApi['missingEnvelopes']>> = []
          try { await round(); if (state() === 'in') gaps = await api.missingEnvelopes() } catch (error) { if (!isOut(error)) throw error }
          if (!opensElsewhere(gaps)) throw new CloudRefusal(409, 'only_key')
        }
        try { await api.removeDevice(own.device.id) } catch (error) {
          if (!(error instanceof CloudRefusal || error instanceof CloudUnreachable) || (!force && !refusedWith(error, 'signed_out', 'not_found'))) throw error
        }
      }
      forgetHere()
    }),
    /**
     * All that the cloud has of the account, for every computer and phone, for good. Then this one forgets who it was, as when it signs out. It is
     * written down before it is asked for: with the answer lost, `signed_out` says that it was done, now or after a restart, and finding the account
     * there, that it was not. Then nobody asks for it again but the person.
     */
    deleteAccount: (): Promise<void> => exclusive(async () => {
      /** It was asked for before, and nobody answered. */
      let isAsked = !!letIn().deleting
      update({ deleting: true })
      for (;;) try { await api.deleteAccount(); break } catch (error) {
        // To the first one it only says that this computer is not in the account: another one took it out.
        if (isAsked && refusedWith(error, 'signed_out')) break
        // Asked again at once, it is known what became of it.
        if (!isAsked && error instanceof CloudUnreachable && !hasNoNetwork(error)) { isAsked = true; continue }
        const answer = error instanceof CloudRefusal && !isToWait(error) ? error.status : 0, isNo = answer > 0 && answer < 500
        // After one that was lost only a clear no says that it was not done.
        if (isAsked && !isNo) throw new CloudError('maybe_deleted')
        // Nor was it when the only one never got there or was no moment for it. Of a server that failed half-way, the next round knows.
        if (answer < 500) update({ deleting: undefined })
        throw error
      }
      forgetHere()
    }),

    /** On the new computer: `id` is who shows these letters. */
    confirmApprover: (id: string, read: string): Promise<void> => exclusive(async () => {
      accepted()
      // Let in meanwhile, by another one or with the code: there is nothing left to compare.
      if (state() === 'waiting' || !keyOf(id)) trust(id, read)
      await catchUp()
    }),
    /** On the one that lets it in. A phone is only given keys that do not let it write: the profiles that still have the first one change it before. */
    approve: (id: string, read: string, until?: ReadonlyMap<string, ReadUntil>): Promise<void> => exclusive(async () => {
      if (!letIn().changesKeys && kindOf(id) === 'phone') throw new CloudRefusal(409, 'not_offered')
      trust(id, read)
      if (kindOf(id) === 'phone') {
        await round()
        const { profiles } = letIn(), first = changeable().filter(profile => !profiles[profile]!.now && (!until || until.has(profile)))
        if (first.length) await changeKeys(first, { read: until })
      }
      await api.approveDevice(id)
      await catchUp()
    }),
    /** On either of two that are in already. It says nothing to the other one: each person's yes is of the screen they read. */
    compare: (id: string, read: string): Promise<void> => exclusive(async () => {
      const own = letIn(), key = keyOf(id)
      if (own.compared.includes(id)) return
      if (!key || !known.devices.some(device => device.id === id && comparable(device))) throw new CloudRefusal(404, 'not_found')
      if (read !== letters.get(betweenName(id))) throw new CloudRefusal(409, 'letters_differ')
      believe(id, key)
      await catchUp()
    }),
    renameDevice: (id: string, name: string): Promise<void> => exclusive(async () => {
      letIn()
      await api.renameDevice(id, name)
      await catchUp()
    }),
    /**
     * Another one: this one leaves with `signOut`. The recovery code it had set goes with it, and `view()` then says there is none. The keys
     * of the profiles change too, where the server knows how to: `read` says until where they were read here, and `keys_changed` that there is more.
     */
    removeDevice: (id: string, read?: ReadonlyMap<string, ReadUntil>): Promise<void> => exclusive(async () => {
      if (id === letIn().device.id) throw new CloudRefusal(400, 'invalid_request')
      if (!Object.hasOwn(signedIn().computers, id) && !known.devices.some(device => device.id === id)) throw new CloudRefusal(404, 'not_found')
      // Who else is in, and which keys the profiles have, as they are now.
      if (signedIn().changesKeys) await round()
      if (!signedIn().computers[id]?.dismissed || known.devices.some(device => device.id === id && device.state !== 'revoked')) await takeOut(id, read)
      await catchUp()
    }),
    /** Because the person asks. `only`: a profile whose keys have not been given to this computer, to go on with it from the ones it had. */
    changeKeys: (read?: ReadonlyMap<string, ReadUntil>, only?: string): Promise<void> => exclusive(async () => {
      letIn()
      await round()
      const own = letIn()
      if (!own.changesKeys) throw new CloudRefusal(409, 'not_offered')
      if (only !== undefined && (!own.profiles[only] || !known.profiles?.some(({ id }) => id === only))) throw new CloudRefusal(409, 'no_key')
      const ids = only === undefined ? changeable() : [only]
      if (ids.length) await changeKeys(ids, { read })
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
      for (const profileId of new Set(answer.envelopes.map(envelope => envelope.profileId))) {
        const given = answer.envelopes.filter(envelope => envelope.profileId === profileId), { keyVersion, keyId } = given[0]!
        // What goes with later keys is asked for as one that is in, which it is since the code was right.
        const keyring = keyId === null ? null : (await api.profileKeys(profileId)).keyring
        const found = await openGiven(profileId, { keyVersion, keyId, keyring, envelopes: given.map(({ sealedKey }) => ({ sealedKey, sealedBy: account.id })) }, own, () => own, signedIn().profiles[profileId])
        if (found) opened[profileId] = found
        else warnOnce(`the recovery code does not open the key of profile ${profileId}: it is not used`)
      }
      known.heldBack = false
      known.locked = false
      const { device, profiles: held } = signedIn()
      update({ device: { ...device, state: 'approved' }, profiles: { ...held, ...opened } })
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
        const made: HeldProfile = { key: b64(key), keyVersion: 1, name }, sealedName = b64(await (await cipherWith(id, made)).sealName(name))
        update({ profiles: { ...signedIn().profiles, [id]: { ...made, unanswered: { sealedName, sealedKey: b64(sealed) } } } })
      }
      const { unanswered, ...profile } = signedIn().profiles[id]!
      if (!known.profiles?.some(listed => listed.id === id)) {
        try { await api.createProfile({ id, format: FORMAT, ...unanswered! }) } catch (error) {
          // A clear no. Had it been created after all, its key is on the server, sealed by this computer for itself.
          if (isNo(error)) update({ profiles: without(signedIn().profiles, id) })
          throw error
        }
        known.profiles = [...known.profiles ?? [], { id, format: FORMAT, seq: 0, tag: null, keyVersion: 1, keyId: null, back: false }]
      }
      update({ profiles: { ...signedIn().profiles, [id]: profile } })
      await catchUp()
      return id
    }),
    renameProfile: (id: string, name: string): Promise<void> => exclusive(async () => {
      const send = async (): Promise<void> => {
        const held = heldProfile(id), keyId = keyIdOf(held)
        await api.updateProfile(id, { sealedName: b64(await (await cipherWith(id, held)).sealName(name)), ...(keyId && { keyId }) })
      }
      try { await send() } catch (error) {
        if (!refusedWith(error, 'key_changed')) throw error
        // Another computer has just changed the keys.
        await round()
        await send()
      }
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
