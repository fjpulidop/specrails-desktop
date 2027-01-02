/** What the sync engine needs from the rest, and nothing more. */
import type { DeviceKind, OwnKeys, Peer, ProfileCipher } from './domain/encryption'
import type { ChangeAuthor } from '../specs/domain/spec-history'
import type { Buildable } from '../specs/domain/spec-ownership'
import type { DocumentKind, Json, LocalName } from './domain/contract'

/**
 * What was known when something was decided: a number and the tag that came with it. A server that went back to a copy uses its
 * numbers, revisions and epochs again, so without this it could take what is of another past for its own.
 */
export interface Past { since: number; tag: string }
/** New keys for a profile, and who is given them. `seq` and `tag`: where the profile was for whoever changes them, who has everything until there. */
export interface KeyChange {
  id: string; seq: number; tag?: string; from: number; to: number; keyId: string; sealedName: string; keyring: string
  envelopes: Array<{ recipientId: string; sealedKey: string }>
}
/**
 * The server, one method per request. Refusals throw `CloudRefusal`; no answer, `CloudUnreachable`.
 * `keyId`: the key that something is sealed with. Null is the first one a profile had, which has no name.
 */
export interface CloudApi {
  token(input: { code: string; codeVerifier: string; redirectUri: string; device: { name: string; platform: string; publicKey: string } }): Promise<{ token: string; account: { id: string; name: string }; device: { id: string; state: 'pending' | 'approved' } }>
  me(): Promise<{ account: { id: string; name: string }; device: { id: string; state: 'pending' | 'approved' }; recovery: { publicKey: string } | null; approvers?: Array<{ id: string; name: string; publicKey: string }>; /** What this server knows how to do beyond the first version. */ features?: string[] }>
  /**
   * `kind`: what the server says that it is. `notices`, only of a phone: the box that it left for this computer (`openNotices`) and the pass of
   * today (`openPass`), if there is one. Null: it left none. Undefined: the server says nothing of them, and what was known stands.
   */
  devices(): Promise<Array<{ id: string; name: string; platform: string; kind: DeviceKind; publicKey: string; state: 'pending' | 'approved' | 'revoked'; createdAt: number; seenAt: number; notices?: { body: string; pass: { from: number; body: string } | null } | null }>>
  renameDevice(id: string, name: string): Promise<void>
  approveDevice(id: string): Promise<void>
  /** `recovery: false`: there is no recovery code any more. */
  removeDevice(id: string): Promise<{ recovery: boolean }>
  /** `mine`: the ones that this computer has not given it to, whoever else has. Otherwise, the ones that nobody has. */
  missingEnvelopes(mine?: boolean): Promise<Array<{ profileId: string; keyVersion: number; keyId: string | null; recipientId: string; kind: 'device' | 'recovery'; publicKey: string }>>
  /** One that names another key than the profile's is left out, and that is no refusal. */
  putEnvelopes(envelopes: Array<{ profileId: string; recipientId: string; keyVersion: number; keyId?: string | null; sealedKey: string }>): Promise<void>
  putRecovery(input: { publicKey: string; sealedKey: string; proof: string; envelopes: Array<{ profileId: string; keyId?: string | null; sealedKey: string }> }): Promise<void>
  /** There may be several for a profile, from different computers. */
  useRecovery(proof: string): Promise<{ sealedKey: string; envelopes: Array<{ profileId: string; keyVersion: number; keyId: string | null; sealedKey: string }> }>
  /**
   * `tag` goes with `seq`: the same number with another tag is another past, of a server that went back to a copy. `sealedKey`: the first that
   * came. `heard`: told the mark that this computer's mailbox had then, another one each time something arrives in it. Null: nothing ever did.
   * Undefined: this server has none.
   */
  profiles(heard?: (mail: string | null | undefined) => void): Promise<Array<{ id: string; sealedName: string; format: number; keyVersion: number; keyId: string | null; seq: number; tag: string; role: string; sealedKey: string | null; sealedBy: string | null }>>
  createProfile(input: { id: string; sealedName: string; format: number; sealedKey: string }): Promise<void>
  updateProfile(id: string, input: { sealedName?: string; format?: number; keyId?: string | null }): Promise<void>
  deleteProfile(id: string): Promise<void>
  /** Everything there is of the account, for good. From then on it is `signed_out` for every computer and phone of it, and also for whoever asks for this again. */
  deleteAccount(): Promise<void>
  /** Everything that this computer has been given for the key a profile has now. Asked when it does not have that one. */
  profileKeys(id: string): Promise<{ keyVersion: number; keyId: string | null; keyring: string | null; envelopes: Array<{ sealedKey: string; sealedBy: string }> }>
  /**
   * All of the profiles or none, with the device that leaves in the same step. What was written or changed meanwhile, `keys_changed`; somebody
   * who would be left out and is not in `without`, `envelopes_missing`; a profile that nobody could open any more, `only_key`.
   */
  changeKeys(input: { remove?: string; recovery: 'keep' | 'drop'; without: string[]; skipped: string[]; profiles: KeyChange[] }): Promise<{ recovery: boolean }>
  /** What is still sealed with an earlier key, by pages. */
  toReseal(profileId: string, after?: string): Promise<{ keyVersion: number; keyId: string | null; records: Array<{ id: string; rev: number; keyVersion: number; body: string }>; after: string | null; more: boolean }>
  /** The same content under the profile's key: it is no change, and nobody is sent it again. `left`: how many still are under an earlier one. */
  reseal(profileId: string, input: { keyId: string | null; past?: Past; records: Array<{ id: string; rev: number; body: string }> }): Promise<{ left: number }>
  /**
   * What changed after `since`. With the tag that came with that number, a server that went back to a copy says so (`rewound`),
   * even if it has gone past it again. Only the last page (`more: false`) has a tag, and it always does. The others say where the
   * profile was, `past`: it goes with the request for the next one, so that all the pages of a reading are of the same past.
   */
  changes(profileId: string, since: number, tag?: string | null, past?: Past): Promise<{ seq: number; tag: string | null; past?: Past; more: boolean; format: number; /** The one the profile has now. Each record says the version of its own. */ keyId: string | null; records: Array<{ id: string; rev: number; seq: number; keyVersion: number; body: string; claim: string | null; device: string; changedAt: number }>; claims: WireClaim[] }>
  /**
   * `changedAt`: the one its records have in `changes`, also when the same `changeId` is answered again. In one profile it only grows.
   * On a server that no longer has that `past`, nothing is written: `rewound`. Nor with another key than the profile's: `key_changed`.
   */
  write(profileId: string, batch: { changeId: string; format: number; keyId?: string | null; past?: Past; epochs: Record<string, number>; records: Array<{ id: string; rev: number; body: string; claim: string | null }> }): Promise<{ seq: number; records: Array<{ id: string; rev: number }>; changedAt: number }>
  claim(profileId: string, id: string): Promise<WireClaim | null>
  acquire(profileId: string, id: string): Promise<WireClaim>
  /** That epoch, as it was seen in that `past`. Both answer `rewound`, and change nothing, on a server that no longer has it. */
  takeover(profileId: string, id: string, epoch: number, past?: Past): Promise<WireClaim>
  release(profileId: string, id: string, epoch: number, past?: Past): Promise<WireClaim>
  /** Sent again with the same number and the same content, it is the same one. */
  sendOrder(input: { id: string; to: string; urgent: boolean; body: string; expiresInMs: number }): Promise<{ state: WireOrderState }>
  /** All that waits for this computer, always, and what became of its own after `since`. The next page goes on `after` this one, with the same `since`. */
  orders(since: number, after?: number): Promise<{ waiting: Array<{ id: string; from: string; body: string | null; expiresAt: number }>; sent: Array<{ id: string; to: string; state: WireOrderState; reply: string | null; expiresAt: number }>; since: number; more: boolean }>
  /** False: whoever sent it took it back, or it is too late. */
  takeOrder(id: string): Promise<boolean>
  /** `final`: nothing else will be said of it. `body: null`: it did not open. */
  answerOrder(id: string, body: string | null, final: boolean): Promise<void>
  /** False: the other computer had taken it. */
  cancelOrder(id: string): Promise<boolean>
  /** This computer asks another one for some. */
  askPictures(ask: { id: string; to: string; body: string; expiresInMs: number }): Promise<void>
  /** Everything that was left for this computer. `body: null`: one of its own pictures, which a message of it names. */
  pictures(): Promise<{ waiting: Array<{ id: string; from: string; body: string | null }> }>
  /** What was left for this computer: null, it was answered already. Of what it asked itself, the answer: null, it waits. */
  picture(id: string): Promise<string | null>
  answerPicture(id: string, body: string): Promise<void>
  dropPicture(id: string): Promise<void>
}
export type WireOrderState = 'waiting' | 'taken' | 'answered' | 'cancelled'
export interface WireClaim { id: string; device: string | null; epoch: number }
/** The server answered no. `code` is its own word for why (`stale`, `claimed`, `signed_out`, `not_invited`, `blocked`…). */
export class CloudRefusal extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: Record<string, unknown> = {}) { super(`Specrails Cloud: ${code}`); this.name = 'CloudRefusal' }
}
/** No answer, or one that is not the server's (a hotel's sign-in page, the host's error page). */
export class CloudUnreachable extends Error { constructor(cause?: unknown) { super('Specrails Cloud cannot be reached', { cause }); this.name = 'CloudUnreachable' } }
const NO_NETWORK: ReadonlySet<unknown> = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH', 'EHOSTDOWN', 'EADDRNOTAVAIL'])
/** There is no network here: what was asked never left, and the server knows nothing of it. */
export const hasNoNetwork = (error: unknown): boolean => error instanceof CloudUnreachable && NO_NETWORK.has(error.cause)
/** Nobody has said yes or no to what was asked: it can be asked again. */
export const isUnanswered = (error: unknown): boolean => error instanceof CloudUnreachable || (error instanceof CloudRefusal && (error.status >= 500 || error.status === 401 || error.status === 403 || isToWait(error)))
/**
 * Too much was asked in a short time, by this computer or by all of the account. Nothing was done and nothing is wrong with what was asked: it goes on
 * later, and `CloudApi` asks nothing before (`details.retryInMs`: how much is left).
 */
export const isToWait = (error: unknown): boolean => error instanceof CloudRefusal && error.code === 'slow_down'

/** Who this computer is in the account, and the keys it holds. */
export interface CloudKeys {
  deviceId(): string | null
  /** With the keys held here, which may not be the ones that the profile has now: see `standing`. Null: this computer never had any. */
  cipher(profileId: string): Promise<ProfileCipher | null>
  /** The name of those keys (`CloudApi`). */
  keyId(profileId: string): string | null
  standing(profileId: string): KeyStanding
  /** The computers it trusts and the recovery key, as documents of a profile (`trust/<device>`, `trust/recovery`). */
  trustDocuments(profileId: string): Array<{ name: string; content: Json }>
  /** What is in one of them that has to be opened before `learnTrust` takes it. */
  openTrust(profileId: string, name: string, content: Json): Promise<void>
  /** One of those documents arrived, sealed by a computer that has the profile's keys. */
  learnTrust(profileId: string, name: string, content: Json): void
  /** Asks again who is in the account and which keys the profiles have, and looks for them. It changes the ones that have to be. */
  refresh(): Promise<unknown>
}
/**
 * How the keys held here are, for the ones the profile has: `good`, the same. `waiting`: it has others, and no computer that is trusted
 * here has given them to this one. `owed`: somebody who was removed may have them, or the server went back to some of before. With
 * those nothing is read or written until this computer changes them, which it does by itself.
 */
export type KeyStanding = 'good' | 'waiting' | 'owed'
/** Until where a profile was read. */
export interface ReadUntil { seq: number; tag: string | null }

/** To write to another device of the account, and to know that it was that one who wrote. */
export interface DeviceKeys {
  /** This computer. Null while it is not in the account. */
  self(): (OwnKeys & Peer & { accountId: string }) | null
  /** Another one, with the key whose letters the person compared here. Null for any other: one that was removed, or that only another computer or the server knows. */
  compared(id: string): (Peer & { kind: DeviceKind; name: string }) | null
}

/** One notice for one phone, on its way to the company that delivers the ones of its browser. All of it is secret: nothing of it is logged. */
export interface PushMessage {
  /** Where its browser takes them, and what they are sealed for: only that browser opens them. */
  endpoint: string
  p256dh: Uint8Array
  auth: Uint8Array
  /** What lets this computer send today, signed by the phone, and the public half of what it was signed with. */
  pass: string
  publicKey: string
  /** One that has not been delivered yet gives way to a later one with the same. */
  topic: string
  text: string
}
/** Sends it once. What the company said, by its number, and how long it asks to be left alone, as it says it (`Retry-After`). It throws when nobody answers. */
export type SendPush = (message: PushMessage) => Promise<{ status: number; retryAfter: string | null }>

/** The computers of the account, for what says which one of them it is about. */
export interface Computers {
  /** This one, or null while nobody is signed in. */
  here(): string | null
  /** Also under the identity it had before signing in again. */
  isHere(computerId: string): boolean
  /** Empty when it is not in the account any more. */
  nameOf(computerId: string): string
}
/** The same, for the files of one project: what only the rounds know of it. Absent where there are none. */
export interface ProjectComputers extends Computers {
  /** This computer has the turn of that Spec, as it last heard. It reads what is stored and nothing of the files: they ask it while they are being read. */
  hasTurn?(spec: number): boolean
  /** Another one is at that Spec (`SpecOwnership.isAtIt`). */
  isAtIt?(spec: number): boolean
  /** This computer is about to go: it tells what it did, and that nothing goes on. */
  isLeaving?(): boolean
  /** The cloud carries what is asked from one computer to another. Without it nothing is told of what can be asked. */
  carriesOrders?(): boolean
}
/** One that this computer does not have, or not yet (`agents/runtime/mission-home.ts`). `coming`: it is being brought here, and what is published already says so. */
export interface MissionAway { id: string; projectId: string | null; computerId: string; coming: boolean }
/** Which computer has each mission, as this one knows it. */
export interface MissionHomes {
  /** Null: this computer has it. Undefined when it is not here, or is in the trash. */
  find(conversationId: string): MissionAway | null | undefined
  away(): MissionAway[]
  /** From now on what is published says that this computer has it. Nothing can be said in it until `arrived`. */
  bring(conversationId: string, here: string): void
  /** It stays where it was. */
  giveUp(conversationId: string, computerId: string, workingSince?: string): void
  /** This computer has it: its agent goes on here from what is written. */
  arrived(conversationId: string): void
}
/**
 * Documents of a project that are not in its files: its missions, what was spent in it, the histories of its Specs. `ProjectFiles` puts them with the
 * rest, so what is asked of it is asked of them. Nobody takes turns over them, and their names are never given to something else.
 */
export interface DocumentSource {
  kinds: readonly DocumentKind[]
  /**
   * All of them as they should be in the cloud. `null`: it was deleted here, and that is known, not guessed from its absence.
   * One that the cloud has and is not in the answer stays there as it is. `versions`: by name, something short that is another
   * whenever `known` is, for whoever wants to know what the cloud has without reading it.
   */
  read(known: (local: LocalName) => Json | undefined, versions?: ReadonlyMap<LocalName, string>): Map<LocalName, Json>
  readOne(local: LocalName, known: (local: LocalName) => Json | undefined): Json | undefined
  /** Makes this computer have it (`null`: deleted by another one), and tells the open windows. */
  write(local: LocalName, content: Json): void
  /** Changes when any of them may have changed. Cheap: it is asked every few seconds. */
  fingerprint(): string
}

/** What is called differently on each computer. */
export interface SharedNames {
  /** The id a repository of this computer has on all of them. */
  sharedOf(repositoryId: string): string
  /** Undefined when this computer does not have it. */
  localOf(sharedId: string): string | undefined
  /** A text without the folders of this computer in it. */
  portable(text: string): string
  /** How the texts of a Spec leave: without the folders it is built in either. `standing`: another one whenever they may leave in another way. */
  ofSpec(spec: number): { standing: string; text(text: string): string }
}

/** `merged`: it is what comes out of what was here and `with`, which is what another computer has. `chosen`: the person of this computer chose it, from where that says. */
export type WriteOrigin = { merged: { with: Json } } | { chosen: ChangeAuthor }

/** The files of one project of this computer, as documents. Synchronous: between reading and writing nothing else happens. */
export interface ProjectFiles {
  /**
   * Every document as it should be in the cloud: shared repository ids, no paths. `known` is what the
   * cloud has of each: a Spec keeps the `uid` it has there (empty when it has none yet), and the project its name and the
   * repositories other computers have. `versions`: as in `DocumentSource`.
   */
  read(known: (local: LocalName) => Json | undefined, versions?: ReadonlyMap<LocalName, string>): Map<LocalName, Json>
  /** The same for one of them; undefined when it is not here. */
  readOne(local: LocalName, known: (local: LocalName) => Json | undefined): Json | undefined
  /**
   * Makes the local files be this content (`null`: deletes it), keeping what never travels, and tells the open windows.
   * A number that was used, even by something deleted, is never given again. `meta` only says which repository is which.
   * `origin`: for the history of a Spec. Without it, `content` is what another computer has. `from`: the name of the computer that
   * wrote it. A command that is not accepted here is written, and does not run (`accepted-commands`).
   */
  write(local: LocalName, content: Json, origin?: WriteOrigin, from?: string): void
  /** The person opens the project here with what these documents say: the commands in them are accepted with it. */
  acceptCommands(contents: ReadonlyMap<LocalName, Json>): void
  /** A Spec or a chain that is not under way gets another name everywhere. False when it cannot. */
  rename(from: LocalName, to: LocalName): boolean
  /** Whether `rename` would do it: nothing is changed. */
  canRename(from: LocalName): boolean
  /** The numbers and chains in use here, whatever the cloud knows of them. */
  names(): LocalName[]
  /** The revision of the board's file. It only grows: a lower one means that the file was lost or replaced, not that its cards were deleted. */
  revision(): number
  /** Changes when any document may have changed. Cheap: it is asked every few seconds. */
  fingerprint(): string
  /** The chain a Spec is in, if any. */
  chainOf(spec: number): string | null
  /**
   * What is under way: each Spec that was started and is not over, each chain with one of them or that was launched and is
   * not done, and each Spec it still has to build. `here`: this computer has the checkout it is built in; of a chain, one of them.
   */
  underWay(): Array<{ item: Buildable; here: boolean }>
  /** What another computer built before this in the same chain and is not merged yet: it cannot be continued from here. */
  earlierWork(item: Buildable): { number: number; prUrl?: string } | null
  /** The variables that its checks need and whose value is only on another computer. Their names. */
  unset(): string[]
}
