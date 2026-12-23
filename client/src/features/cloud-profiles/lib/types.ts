// What the server says of the cloud (`server/modules/cloud-profiles/domain/contract.ts`,
// the source of these shapes): `GET /api/cloud` and the `desktop.cloud` message carry a
// whole `CloudView` each time.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type DocumentKind = 'meta' | 'spec' | 'chain' | 'settings' | 'rules' | 'instructions' | 'preferences' | 'mission' | 'spend'
/** What one computer builds as a whole: a Spec by itself, or a chain with every Spec in it. */
export type Buildable = { spec: number } | { chain: string }

/** What comes to this computer with a mission: a Spec that the other one is building in it. `chain`: with the whole of it. */
export interface ComesWithMission { spec: number; title: string; chain?: { id: string; name: string } }

/** `detail`: what it is about, its project first ("Shop #12", "Shop: …"), or only the server's words. */
export interface SyncProblem { code: 'format' | 'too_large' | 'full' | 'no_key' | 'server' | 'local' | 'number' | 'waiting_key' | 'waiting_seal' | 'older_cloud'; detail?: string }
export interface ProfileView {
  id: string
  /** Null while this computer cannot open it. */
  name: string | null
  sync: {
    state: 'synced' | 'syncing' | 'offline' | 'attention'
    at: string | null
    /** Changes made here that are not in the cloud yet. */
    pending: number
    problem?: SyncProblem
    /** What the cloud has and does not open. `known`: how many of them this computer has as they were before. */
    unopened?: { count: number; known: number }
  }
}
export interface CloudProjectView {
  /** The same on every computer. */
  id: string
  profileId: string
  name: string
  /** The project of this computer it is; null: not opened here yet. */
  projectId: string | null
  /** What to clone, when its main repository has a remote. */
  remote: string | null
}
export interface ConflictView {
  id: string
  /** The project of this computer, whether it is still in the cloud or not. */
  projectId: string | null
  about: { kind: DocumentKind; key?: string; title?: string }
  /** Where in it: `['record', 'criteria', 'C3', 'text']`. Empty: the whole of it. */
  path: string[]
  /** What is in use now. */
  kept: Json
  /** What gave way. */
  other: Json
  /** The state of a Spec or a chain gave way with everything that goes with it (its pull request, why it stopped): all of it. */
  together?: { [key: string]: Json }
  /** Which side stayed: what this computer had, or what came from another. */
  inForce: 'here' | 'cloud'
  /** False: `other` can only be read and copied. */
  canChoose: boolean
  at: string
}
/** `server/modules/specs/domain/spec-progress.ts`. */
export interface SpecProgress {
  /** What its finished turns took. */
  workedMs: number
  /** Null: the provider does not say what it costs. */
  spentUsd: number | null
  turns: number
  /** Its agent is working since. What it takes until now is not in `workedMs`. */
  workingSince?: string
  held?: 'quota' | 'network'
  /** It is being verified, reviewed or put in its pull request. */
  delivering?: true
  /** A spending limit of that computer is used up. */
  limitSpent?: true
  step?: { number: number; of: number; text: string }
}
export interface BuildView {
  projectId: string
  item: Buildable
  computer: { id: string; name: string; here: boolean; lastSeenAt: string | null }
  /** Of a Spec that another computer builds: what that one says of now, with what all of them have worked and spent in it. */
  progress?: SpecProgress
}
/**
 * `manual`: this app cannot clone it, and the person opens its folder; or, with `candidates`, one of these projects of this computer may be it,
 * and only the person knows. `failed`: `why` and `detail` are the ones of opening it alone.
 */
export interface OpeningItem { id: string; name: string; state: 'waiting' | 'opening' | 'opened' | 'manual' | 'failed'; projectId?: string; why?: CloudErrorCode; detail?: string; candidates?: string[] }
/** All the projects of a profile are being opened here, or were a moment ago. */
export interface OpeningView { profileId: string; folder: string; running: boolean; items: OpeningItem[] }
/** What opening a whole profile would do with each project that is not open here. `manual` and `candidates`: as in `OpeningItem`. */
export interface OpeningPlan { folder: string; items: Array<{ id: string; name: string; how: 'link' | 'clone' | 'manual'; candidates?: string[] }> }
/** What the projects of a profile that are open here need and this computer does not have. */
export interface MissingView {
  /** `url`: where the person gets it. */
  tools: Array<{ id: string; name: string; why: 'not_installed' | 'signed_out' | 'too_old'; url?: string }>
  providers: Array<{ id: string; name: string; why: 'not_installed' | 'signed_out' | 'too_old' }>
  /** `ofChecks`: of its variables, the ones that only its verification commands have. */
  projects: Array<{ projectId: string; name: string; variables: string[]; ofChecks?: string[]; repositories: string[] }>
  /** Something could not be found out in time. */
  unchecked?: true
}
/** `phone`: it reads, and builds nothing. `letters`: of one that waits to be let in. `compare`: of one that is in, and whose letters were not compared here. */
export interface ComputerView { id: string; name: string; platform: string; state: 'pending' | 'approved'; here: boolean; lastSeenAt: string; phone?: true; letters?: string; compared?: true; compare?: string }
/** Who the keys of the profiles are about. */
export interface Named { id: string; name: string }
/** A computer of the account that this one gives nothing to: its key changed, it is back after being removed, or its letters were not compared here. */
export interface UntrustedView { id: string; name: string; why: 'other_key' | 'removed' | 'unknown' }
/** `taken`: `kept` things that were only here wait to be decided. `removed`: `computer` is empty when nobody knows which. `settings`: `projectId` is empty for the app's own. `not_opened`: whoever asked was gone; `why` and `detail` are the refusal's. `missions_out`: `name` is the profile's (`full`) or the mission's (`too_large`). `travels_more`: missions and spending did not travel when the projects were shared. `unusable`: what `computer` (empty when nobody knows which) wrote in these is not valid, and is not used here. */
export type CloudNotice = { at: string; projectId: string } & (
  | { code: 'renumbered'; kind: 'spec' | 'chain'; from: string; to: string }
  | { code: 'taken'; item: Buildable; computer: string; kept?: number }
  | { code: 'removed'; computer: string }
  | { code: 'settings'; kind: DocumentKind; names: string[] }
  | { code: 'not_cloned'; names: string[] }
  | { code: 'unchained'; spec: number; chain: string }
  | { code: 'not_opened'; name: string; why: CloudErrorCode; detail: string }
  | { code: 'missions_out'; why: 'full' | 'too_large'; name: string }
  | { code: 'travels_more' }
  | { code: 'unusable'; items: Array<ConflictView['about']>; computer: string }
  | { code: 'unopened'; name: string; count: number; items: Array<ConflictView['about']> })

export interface CloudView {
  /** False: switched off, and nothing of it is shown. */
  enabled: boolean
  /** `waiting`: signed in, and another computer (or the recovery code) has to let this one in. */
  session: 'out' | 'waiting' | 'in'
  account: { name: string } | null
  signInError?: 'access_denied' | 'not_invited' | 'github_unavailable' | 'too_many_computers' | 'failed' | 'signed_out'
  computers: ComputerView[]
  /** The computers that are not in the account any more, known without a connection too. */
  left: string[]
  /** Only the ones worth telling. */
  untrusted: UntrustedView[]
  approvers: Array<{ id: string; name: string; letters: string; confirmed: boolean }>
  /** `renew`: a computer that was removed knew something of this code, so another one is better. */
  recovery: { exists: boolean; renew?: true }
  /**
   * Only when the cloud knows how to change the keys of the profiles. `kept`: removed without changing them. `without`: in the account, and not given
   * new ones from here until their letters are compared. `stops`: may have an earlier Specrails, which stops at a profile whose keys change.
   */
  keys?: { kept: Named[]; without: Named[]; stops: Named[] }
  profiles: ProfileView[]
  /** `local`, `all` or the id of a profile. */
  active: string
  /** The projects in a profile. One that is not listed is only on this computer. */
  projects: CloudProjectView[]
  /** Until the person closes it. */
  opening: OpeningView | null
  builds: BuildView[]
  conflicts: ConflictView[]
  recent: CloudNotice[]
}

export type CloudErrorCode =
  | 'disabled' | 'bad_request' | 'not_found' | 'signed_out' | 'waiting' | 'offline' | 'server' | 'not_invited' | 'refused'
  | 'letters_differ' | 'only_key' | 'no_recovery' | 'wrong_recovery_code' | 'recovery_damaged' | 'profile_exists' | 'too_many_profiles' | 'too_many_phones'
  | 'keys_unsupported' | 'no_key' | 'keys_busy' | 'only_key_there'
  | 'already_shared' | 'other_repository' | 'clone_failed' | 'folder' | 'numbers_taken' | 'cannot_choose' | 'opening'
