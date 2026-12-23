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
/** The server, one method per request. Refusals throw `CloudRefusal`; no answer, `CloudUnreachable`. */
export interface CloudApi {
  token(input: { code: string; codeVerifier: string; redirectUri: string; device: { name: string; platform: string; publicKey: string } }): Promise<{ token: string; account: { id: string; name: string }; device: { id: string; state: 'pending' | 'approved' } }>
  me(): Promise<{ account: { id: string; name: string }; device: { id: string; state: 'pending' | 'approved' }; recovery: { publicKey: string } | null; approvers?: Array<{ id: string; name: string; publicKey: string }>; /** What this server knows how to do beyond the first version. */ features?: string[] }>
  devices(): Promise<Array<{ id: string; name: string; platform: string; publicKey: string; state: 'pending' | 'approved' | 'revoked'; createdAt: number; seenAt: number }>>
  renameDevice(id: string, name: string): Promise<void>
  approveDevice(id: string): Promise<void>
  /** `recovery: false`: there is no recovery code any more. */
  removeDevice(id: string): Promise<{ recovery: boolean }>
  missingEnvelopes(): Promise<Array<{ profileId: string; keyVersion: number; recipientId: string; kind: 'device' | 'recovery'; publicKey: string }>>
  putEnvelopes(envelopes: Array<{ profileId: string; recipientId: string; keyVersion: number; sealedKey: string }>): Promise<void>
  putRecovery(input: { publicKey: string; sealedKey: string; proof: string; envelopes: Array<{ profileId: string; sealedKey: string }> }): Promise<void>
  useRecovery(proof: string): Promise<{ sealedKey: string; envelopes: Array<{ profileId: string; keyVersion: number; sealedKey: string }> }>
  /**
   * `tag` goes with `seq`: the same number with another tag is another past, of a server that went back to a copy. `heard`: told the mark
   * that this computer's mailbox had then, another one each time something arrives in it. Null: nothing ever did. Undefined: this server has none.
   */
  profiles(heard?: (mail: string | null | undefined) => void): Promise<Array<{ id: string; sealedName: string; format: number; keyVersion: number; seq: number; tag: string; role: string; sealedKey: string | null; sealedBy: string | null }>>
  createProfile(input: { id: string; sealedName: string; format: number; sealedKey: string }): Promise<void>
  updateProfile(id: string, input: { sealedName?: string; format?: number }): Promise<void>
  deleteProfile(id: string): Promise<void>
  /**
   * What changed after `since`. With the tag that came with that number, a server that went back to a copy says so (`rewound`),
   * even if it has gone past it again. Only the last page (`more: false`) has a tag, and it always does. The others say where the
   * profile was, `past`: it goes with the request for the next one, so that all the pages of a reading are of the same past.
   */
  changes(profileId: string, since: number, tag?: string | null, past?: Past): Promise<{ seq: number; tag: string | null; past?: Past; more: boolean; format: number; records: Array<{ id: string; rev: number; seq: number; keyVersion: number; body: string; claim: string | null; device: string; changedAt: number }>; claims: WireClaim[] }>
  /**
   * `changedAt`: the one its records have in `changes`, also when the same `changeId` is answered again. In one profile it only grows.
   * On a server that no longer has that `past`, nothing is written: `rewound`.
   */
  write(profileId: string, batch: { changeId: string; format: number; past?: Past; epochs: Record<string, number>; records: Array<{ id: string; rev: number; body: string; claim: string | null }> }): Promise<{ seq: number; records: Array<{ id: string; rev: number }>; changedAt: number }>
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
}
export type WireOrderState = 'waiting' | 'taken' | 'answered' | 'cancelled'
export interface WireClaim { id: string; device: string | null; epoch: number }
/** The server answered no. `code` is its own word for why (`stale`, `claimed`, `signed_out`, `not_invited`…). */
export class CloudRefusal extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: Record<string, unknown> = {}) { super(`Specrails Cloud: ${code}`); this.name = 'CloudRefusal' }
}
/** No answer, or one that is not the server's (a hotel's sign-in page, the host's error page). */
export class CloudUnreachable extends Error { constructor(cause?: unknown) { super('Specrails Cloud cannot be reached', { cause }); this.name = 'CloudUnreachable' } }
/** Nobody has said yes or no to what was asked: it can be asked again. */
export const isUnanswered = (error: unknown): boolean => error instanceof CloudUnreachable || (error instanceof CloudRefusal && (error.status >= 500 || error.status === 401 || error.status === 403))

/** Who this computer is in the account, and the keys it holds. */
export interface CloudKeys {
  deviceId(): string | null
  /** The profiles this computer can open. */
  cipher(profileId: string): Promise<ProfileCipher | null>
  /** The computers it trusts and the recovery key, as documents of every profile (`trust/<device>`, `trust/recovery`). */
  trustDocuments(): Array<{ name: string; content: Json }>
  /** One of those documents arrived, sealed by a computer that has the profile's key. */
  learnTrust(name: string, content: Json): void
}

/** To write to another device of the account, and to know that it was that one who wrote. */
export interface DeviceKeys {
  /** This computer. Null while it is not in the account. */
  self(): (OwnKeys & Peer & { accountId: string }) | null
  /** Another one, with the key whose letters the person compared here. Null for any other: one that was removed, or that only another computer or the server knows. */
  compared(id: string): (Peer & { kind: DeviceKind; name: string }) | null
}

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
