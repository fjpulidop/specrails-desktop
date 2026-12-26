/**
 * Who this phone is in the account, and which computers it believes.
 *
 * A computer is believed only because the person read the same letters there and here. The server lists the
 * computers and their keys, and nothing else is taken from it: the key a computer has the first time it is
 * seen is the one that counts, and the key of a profile is good only if a compared computer sealed it.
 */
import { base64url, createLockedKeyPair, enteringLetters, keyId, lettersBetween, openProfileKeys, phoneCipher, type DeviceKind, type OwnKeys, type Peer, type ProfileCipher, type ProfileKeys } from '../../../server/modules/cloud-profiles/domain/encryption'
import { CloudRefusal } from '../../../server/modules/cloud-profiles/ports'
import type { Cloud, Credentials, Listed, ListedProfile } from './cloud'
import type { Identity, Keep } from './keep'

/** How long the browser may take to come back from signing in. */
const ATTEMPT_MS = 10 * 60_000
/** The list of computers is asked for this often (or after this much, if the clock was put back), or at once when something is of one that is not in it. */
const COMPUTERS_MS = 60_000
/** A page stays open for days: what the server knows how to do is asked again. */
const SERVER_MS = 10 * 60_000

export type SignInError = 'access_denied' | 'not_invited' | 'no_room' | 'blocked' | 'slow_down' | 'github_unavailable' | 'too_many_phones' | 'failed' | 'signed_out'
export interface Approver { id: string; name: string; letters: string; confirmed: boolean }
export interface KnownComputer { id: string; name: string; platform: string; lastSeenAt: string; compared: boolean; letters?: string }
export type PhoneCipher = Pick<ProfileCipher, 'version' | 'id' | 'open' | 'openName'>
/** What opens a profile, and which key it is. */
export interface OpenProfile { cipher: PhoneCipher; keyId: string }

const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), character => character.charCodeAt(0))
const base64 = (some: Uint8Array): string => btoa(Array.from(some, byte => String.fromCharCode(byte)).join(''))
/** What the browser may bring back instead of a code. */
const BROUGHT: readonly string[] = ['access_denied', 'not_invited', 'no_room', 'blocked', 'github_unavailable'] satisfies SignInError[]
const secret = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)))
const refusedWith = (error: unknown, ...codes: string[]): boolean => error instanceof CloudRefusal && codes.includes(error.code)

/** A computer of the account that is believed: the person compared its letters here, and it has not left. */
export const believes = ({ compared, gone }: Pick<Identity, 'compared' | 'gone'>, id: string): boolean => compared.includes(id) && !gone.includes(id)

export interface SessionDeps {
  keep: Keep
  cloud: Cloud
  redirectUri: string
  device: { name: string; platform: string }
  /** Somebody is about to enter where nobody was. */
  entering?: () => Promise<unknown>
  now?: () => number
}
export function createSession({ keep, cloud, redirectUri, device, entering, now = Date.now }: SessionDeps) {
  let own: Identity | undefined
  /** The server has said since this page opened that it is in. */
  let askedAt = -Infinity
  /** What the server knows how to do. Null: it has not said since this page opened. */
  let features: readonly string[] | null = null
  let error: SignInError | undefined
  /** The computers of the account, as the server listed them the last time. */
  let computers: Listed[] = [], waitingFor: Array<{ id: string; name: string }> = [], computersAt = -Infinity
  /** What the last list said of this phone, how far its clock was from the one of the server then, and its place among the `turns`. */
  let row: { notices: Listed['notices']; skew: number; asked: number } | null = null, turns = 0
  /** This page saw it wait to be let in: whoever is letting it in may have the letters of that moment in front. */
  let hasWaited = false
  const spelled = new Map<string, Promise<string>>()
  const open = new Map<string, OpenProfile>()

  const credentials = (): Credentials => ({ token: own!.token, device: own!.device })
  /** The letters take a while on purpose: each pair is spelled once. */
  function letters(kind: 'entering' | 'between', computer: string): Promise<string> | undefined {
    const theirs = own?.seen[computer]
    if (!own || !theirs) return undefined
    const { publicKey, account } = own, name = `${kind} ${base64(publicKey)} ${theirs}`
    if (!spelled.has(name)) {
      const phone = { publicKey, kind: 'phone' as const }
      spelled.set(name, kind === 'entering' ? enteringLetters({ publicKey: bytes(theirs) }, phone, account.id) : lettersBetween(phone, { publicKey: bytes(theirs), kind: 'computer' }, account.id))
    }
    return spelled.get(name)
  }
  const isCompared = (id: string): boolean => !!own && believes(own, id)
  /** It may read: the server let it in, and it believes some computer. */
  const isIn = (): boolean => !!own?.entered && own.compared.some(isCompared)
  /** All that it believes had taken it for a computer: until one gives it the keys of a phone, it is the turn of the person there. */
  const isAwaited = (): boolean => isIn() && own!.compared.filter(isCompared).every(id => own!.mistaken?.includes(id))

  const known = (): KnownComputer[] => own?.entered ? computers.map(({ id, name, platform, seenAt }) => ({ id, name, platform, lastSeenAt: new Date(seenAt).toISOString(), compared: isCompared(id) })) : []

  function forget(): void { own = undefined; askedAt = -Infinity; features = null; computers = []; waitingFor = []; computersAt = -Infinity; row = null; hasWaited = false; open.clear(); spelled.clear() }
  async function change(changing: (identity: Identity) => Identity): Promise<void> {
    const after = await keep.change(own!.device, changing)
    if (after) own = after
    else await load()
  }
  /** Somebody new, or nobody any more, in another tab. */
  async function load(): Promise<void> {
    const found = await keep.identity(), known = found?.server === cloud.server ? found : undefined
    if (known?.device !== own?.device) forget()
    own = known
  }
  /** A key counts from the first time it is seen, whoever says it. */
  async function meet(some: ReadonlyArray<{ id: string; publicKey: string }>, letsIn: boolean): Promise<void> {
    const fresh = some.filter(({ id }) => !own!.seen[id]), asked = letsIn ? some.filter(({ id }) => !own!.approvers.includes(id)) : []
    if (fresh.length || asked.length) await change(identity => ({ ...identity, seen: { ...Object.fromEntries(fresh.map(({ id, publicKey }) => [id, publicKey])), ...identity.seen }, approvers: [...new Set([...identity.approvers, ...asked.map(({ id }) => id)])] }))
  }
  async function meetComputers(): Promise<void> {
    const asked = ++turns, since = now(), all = await cloud.devices(credentials()), mine = all.find(({ id }) => id === own?.device)
    // Another phone lets nobody in and gives no keys. Older servers say no kind, and have no phones.
    const listed = all.filter(({ kind, id }) => kind !== 'phone' && id !== own?.device && !own?.gone.includes(id))
    if (!own) return
    // It answered at some moment since it was asked, and a phone may sleep in between: that is not a clock that is wrong.
    row = mine ? { notices: mine.notices, skew: Math.max(since - mine.seenAt, Math.min(0, now() - mine.seenAt)), asked } : null
    computers = listed.filter(({ state }) => state === 'approved')
    computersAt = now()
    await meet(computers, false)
    // One that was compared and is not in the account any more was removed, or left: whoever has it now is not believed again.
    const left = own?.compared.filter(id => !own!.gone.includes(id) && !computers.some(computer => computer.id === id)) ?? []
    if (!left.length) return
    await change(identity => ({ ...identity, gone: [...new Set([...identity.gone, ...left])] }))
    open.clear()
  }
  /**
   * These took this phone for another computer, so the letters that the person compared there could not be the ones of here. They are asked for
   * them again, once: with its Specrails updated, a computer asks for them too and gives this phone the keys of a phone.
   */
  async function wereMistaken(some: readonly string[]): Promise<void> {
    const isKnown = (identity: Identity): boolean => some.every(id => identity.mistaken?.includes(id))
    if (!own || isKnown(own)) return
    // In another tab they may have been asked for, and compared, meanwhile.
    await change(identity => isKnown(identity) ? identity : { ...identity, compared: identity.compared.filter(id => !some.includes(id)), approvers: [], mistaken: [...new Set([...identity.mistaken ?? [], ...some])] })
  }

  return {
    load,
    identity: (): Identity | undefined => own,
    credentials,
    isIn,
    isAwaited,
    error: (): SignInError | undefined => error,
    forget,

    async beginSignIn(): Promise<string> {
      const verifier = secret(), state = secret()
      await keep.begin({ state, verifier, server: cloud.server, redirectUri, expiresAt: now() + ATTEMPT_MS }, now())
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
      return cloud.signInAddress({ redirectUri, state, challenge })
    },
    /** What the browser brought back. Any page can send it here: an answer to something that did not leave from this browser changes nothing. */
    async finishSignIn(answer: string): Promise<'none' | 'done' | 'failed'> {
      const said = new URLSearchParams(answer.replace(/^[#?]/, '')), state = said.get('state'), code = said.get('code'), refusal = said.get('error')
      if (!state || (!code && !refusal)) return 'none'
      const attempt = await keep.take(state)
      if (!attempt || attempt.server !== cloud.server) return 'none'
      const fail = (why: SignInError): 'failed' => { error = why; return 'failed' }
      await load()
      // Signed in meanwhile in another tab: a second identity would take the place of the only key there is.
      if (own) return 'done'
      if (attempt.expiresAt < now()) return fail('failed')
      if (!code) return fail(BROUGHT.includes(refusal!) ? refusal as SignInError : 'failed')
      try {
        await entering?.()
        const { publicKey, privateKey } = await createLockedKeyPair()
        const given = await cloud.token({ code, codeVerifier: attempt.verifier, redirectUri: attempt.redirectUri, device: { ...device, publicKey: base64(publicKey) } })
        await keep.enter({ server: cloud.server, token: given.token, account: given.account, device: given.device.id, publicKey, privateKey, entered: given.device.state === 'approved', seen: {}, approvers: [], compared: [], gone: [], versions: {} })
      } catch (why) { return fail(refusedWith(why, 'too_many_devices', 'too_many_phones') ? 'too_many_phones' : refusedWith(why, 'not_invited', 'no_room', 'blocked', 'slow_down') ? (why as CloudRefusal).code as SignInError : 'failed') }
      error = undefined
      await load()
      return 'done'
    },

    /** Asks the server who it is, and which computers there are. False: it is not in. */
    async meetServer(): Promise<boolean> {
      if (!own) return false
      if (!own.entered || Math.abs(now() - askedAt) >= SERVER_MS) {
        const me = await cloud.me(credentials())
        if (!own) return false
        const entered = me.device.state === 'approved'
        hasWaited ||= !own.entered
        askedAt = entered ? now() : -Infinity
        features = me.features ?? []
        const carries = own.carries || (me.features ?? []).includes('orders')
        if (own.entered !== entered || !!own.carries !== carries) await change(identity => ({ ...identity, entered, ...(carries ? { carries: true as const } : {}) }))
        if (!own) return false
        // Of the ones that are gone, none lets it in.
        waitingFor = (me.approvers ?? []).filter(({ id }) => !own!.gone.includes(id))
        await meet((me.approvers ?? []).filter(({ id }) => !own!.gone.includes(id)), true)
      }
      if (own?.entered && Math.abs(now() - computersAt) >= COMPUTERS_MS) await meetComputers()
      return isIn()
    },
    /** The server says that it is not in any more, or not yet. */
    isOut(): void { askedAt = -Infinity },
    /** Somebody that was in the list is not in the account: it is asked for again. */
    meetAgain(): void { computersAt = -Infinity },
    /** The server does not know it, or somebody removed it. */
    async signedOut(why?: SignInError): Promise<void> {
      const was = own?.device
      forget()
      error = why
      if (was) await keep.wipe(was)
    },

    /** Whether an order can go: the server carries them now, or it did and says that it does not, or it never has. */
    carries: (): 'now' | 'before' | 'never' => (features ? features.includes('orders') : own?.carries) ? 'now' : own?.carries ? 'before' : 'never',
    /** Whether the server knows how to do something. Null: it has not said since this page opened. */
    offers: (what: string): boolean | null => features && features.includes(what),
    /** What the server says of this phone itself. Null: it has not listed it since this page opened. `asked`: later than a `turn` if it was asked for after it. */
    row: () => row,
    /** A moment, to tell what was asked for before it from what was asked for after. */
    turn: (): number => ++turns,
    /** This phone, to seal and to open what it asks a computer for. */
    self: (): (OwnKeys & Peer & { accountId: string }) | null => own ? { id: own.device, publicKey: own.publicKey, privateKey: own.privateKey, accountId: own.account.id } : null,
    /** A computer whose letters were compared here, with the key that it had then. */
    peer: (id: string): Peer | null => isCompared(id) ? { id, publicKey: bytes(own!.seen[id]!) } : null,

    /** The profiles say that these were taken out of the account: the server may go on listing them. True: one of them was still believed. */
    async removed(ids: readonly string[]): Promise<boolean> {
      const fresh = ids.filter(id => own && !own.gone.includes(id)), wasBelieved = fresh.some(isCompared)
      if (!fresh.length) return false
      await change(identity => ({ ...identity, gone: [...new Set([...identity.gone, ...fresh])] }))
      computers = computers.filter(({ id }) => !fresh.includes(id))
      open.clear()
      return wasBelieved
    },

    /**
     * The profiles that there are, before any was ever opened. A computer that knows phones changes the first keys of all of them, and only then lets
     * one in. When there is nothing else, an earlier Specrails took this phone for a computer: which one is not known, and none gives it anything.
     */
    async letInTo(profiles: readonly ListedProfile[]): Promise<void> {
      if (!own || own.mistaken || Object.keys(own.versions).length || profiles.some(({ keyVersion, sealedKey }) => keyVersion > 1 || sealedKey)) return
      // Without profiles nothing is known of it. One that is made later has its first keys for a moment.
      if (!profiles.length) await change(identity => ({ ...identity, mistaken: [] }))
      else await wereMistaken([...new Set([...computers.map(({ id }) => id), ...own.compared])])
    },
    /** What opens a profile with what the server gives now, or null while no computer that is believed has given it. */
    async opens(profile: ListedProfile): Promise<OpenProfile | null> {
      const { id, sealedKey, sealedBy, keyVersion } = profile, held = open.get(id)
      if (held && held.keyId === profile.keyId && held.cipher.version === keyVersion) return held
      open.delete(id)
      if (!own || !sealedKey || !sealedBy) return null
      // One that was let in after the last time the list was asked for.
      if (!own.seen[sealedBy] && now() - computersAt > 1000) await meetComputers()
      if (!own || !isCompared(sealedBy) || keyVersion < (own.versions[id] ?? 0)) return null
      const { publicKey, privateKey, device: recipientId, seen } = own, given = (kind: DeviceKind): Promise<ProfileKeys> => openProfileKeys(bytes(sealedKey), { publicKey, privateKey, recipientId, kind }, { publicKey: bytes(seen[sealedBy]!) }, id, keyVersion)
      try {
        const keys = await given('phone')
        if (!profile.keyId || await keyId(id, keys) !== profile.keyId) return null
        const opened = { cipher: await phoneCipher(id, keys), keyId: profile.keyId }
        if (own.versions[id] !== keyVersion || own.mistaken?.includes(sealedBy)) await change(({ mistaken, ...identity }) => {
          const left = mistaken?.filter(computer => computer !== sealedBy)
          return { ...identity, ...(left?.length ? { mistaken: left } : {}), versions: { ...identity.versions, [id]: Math.max(keyVersion, identity.versions[id] ?? 0) } }
        })
        open.set(id, opened)
        return opened
      } catch {
        // Nothing is kept of what is a computer's: that it opens says who sealed it.
        if (await given('computer').then(() => true, () => false)) await wereMistaken([sealedBy])
        return null
      }
    },

    /** The person says that they read these letters on that computer. */
    async confirm(computer: string, read: string): Promise<'done' | 'letters_differ' | 'not_found'> {
      if (!own || !own.seen[computer] || own.gone.includes(computer) || ![...waitingFor, ...computers].some(({ id }) => id === computer)) return 'not_found'
      const same = await Promise.all([letters('entering', computer), letters('between', computer)])
      if (!own || !same.includes(read.trim().toUpperCase())) return 'letters_differ'
      await change(identity => identity.compared.includes(computer) ? identity : { ...identity, compared: [...identity.compared, computer] })
      return isCompared(computer) ? 'done' : 'not_found'
    },

    async approvers(): Promise<Approver[]> {
      if (!own || (isIn() && !isAwaited())) return []
      const { approvers, entered } = own, there = entered ? computers : waitingFor
      // The ones that could let it in show the letters of that moment, also once one of them did. Later, and the others, the ones of two that are in.
      return Promise.all(there.map(async ({ id, name }) => ({ id, name, letters: await letters(hasWaited && approvers.includes(id) ? 'entering' : 'between', id) ?? '', confirmed: isCompared(id) })))
    },
    async computers(): Promise<KnownComputer[]> {
      return Promise.all(known().map(async computer => {
        // That one may still have to compare them.
        const between = computer.compared && !own?.mistaken?.includes(computer.id) ? undefined : await letters('between', computer.id)
        return between ? { ...computer, letters: between } : computer
      }))
    },
    /** The computers of the account, without the letters: those take a while. */
    known,
  }
}
export type Session = ReturnType<typeof createSession>
