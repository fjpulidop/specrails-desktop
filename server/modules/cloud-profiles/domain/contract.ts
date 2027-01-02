/**
 * What the pieces of cloud profiles agree on: the documents that travel, their names, what
 * is known of the cloud on this computer, and what every client (window, MCP) is shown.
 *
 * A **document** is the unit of sync: one Spec with its card, one chain, one group of
 * settings, one mission with its messages. It travels sealed; its name never does. What this
 * computer has (its files, and the app's database for a mission) stays its truth, and every
 * document remembers the content it last had in common with the cloud, so both sides' changes
 * can be told apart and merged.
 */
import type { OrderCheck, OrderKind } from './orders'
import type { SpendSum } from '../../accounting/domain/spend-sum'
import type { Buildable } from '../../specs/domain/spec-ownership'
import type { SpecProgress } from '../../specs/domain/spec-progress'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

/** Raised only when an older Specrails could no longer write what is stored without damaging it. This is the one of a new profile. */
export const FORMAT = 1
/** The one of a profile whose keys have changed: a Specrails that does not know that they do would write with the one that is no longer good. */
export const FORMAT_WITH_KEYS = 2
/** `mission…`, `history…`: how much of a profile (50 MB and 20,000 records) its missions and the histories of its Specs may take. What people cannot do without, the Specs, has the rest. */
export const LIMITS = { recordBytes: 2 * 1024 * 1024 - 1024, batchRecords: 100, batchBytes: 5 * 1024 * 1024, missionBytes: 30 * 1024 * 1024, missionRecords: 10_000, historyBytes: 8 * 1024 * 1024, historyRecords: 4_000 } as const
export const SYNC_INTERVAL_MS = 10_000
/** A computer that has not been seen for this long may be closed: what it said last is not taken for what it does now. */
export const GONE_AFTER_MS = 10 * 60_000
/** Whoever reads an Intent writes each step in it, and the longest takes two minutes: one that has written nothing for this long is not at it any more, whatever it wrote. */
export const AT_IT_MS = 5 * 60_000
/** Who wrote a document last, by the marks it carries: each is the moment, by the clock of its computer. */
export const lastWriter = (writes: { readonly [deviceId: string]: number }): string | undefined => Object.entries(writes).sort(([, a], [, b]) => b - a)[0]?.[0]
/** What the cloud keeps of a person, and for how long. It is offered wherever they sign in. */
export const PRIVACY_URL = 'https://specrails.dev/privacy'
/** Whether that is the account, by its name on GitHub as people write it: with the @ or without, in any case. */
export const isAccountNamed = (typed: string, name: string | undefined): boolean => !!name && typed.trim().replace(/^@/, '').toLowerCase() === name.trim().toLowerCase()

// ── Documents ──────────────────────────────────────────────────────────────────────────────

/**
 * - `meta`: what the project is (`ProjectMeta`), so another computer can recognise or clone it.
 * - `spec`: a card and its Spec (`SpecDocument`), named by number: the server then never lets two computers use the same one.
 * - `chain`: a chain (`SpecChain`), named by its id.
 * - `settings`, `rules`, `instructions`: the project's shareable configuration, one JSON object each.
 * - `mission`: a mission of the project (`MissionDocument`), named by its id, which is the same on every computer.
 * - `spend`: what one computer spent in the project in one month (`SpendDocument`), named by the computer and the month. Only that computer writes it.
 * - `history`: what one computer knows of how a Spec changed (`HistoryDocument`), named by the `uid` of the Spec and the computer. Only that computer writes it.
 * - `preferences`: the app's own (language, theme, agent defaults), kept in the account's oldest profile.
 */
export type DocumentKind = 'meta' | 'spec' | 'chain' | 'settings' | 'rules' | 'instructions' | 'mission' | 'spend' | 'history' | 'preferences'
/** Inside its project: `spec/16`, `chain/K1`, `settings`, `mission/<uuid>`, `spend/<computer>/2026-12`, `history/<uid of the Spec>/<computer>`. */
export type LocalName = string
export const PREFERENCES_NAME = 'app/preferences'
/**
 * The kinds that came later have their names apart. A Specrails from before them takes whatever is under `project/` for
 * something that it knows, and stops there; the rest it keeps as it came and leaves alone. The next kind is one of these too.
 */
const APART: readonly string[] = ['mission', 'spend', 'history']
/** Also of the beginning of a name: `mission/`. */
export const documentName = (cloudProjectId: string, local: LocalName): string => {
  const kind = local.split('/', 1)[0]!
  return APART.includes(kind) ? `${kind}/${cloudProjectId}/${local.slice(kind.length + 1)}` : `project/${cloudProjectId}/${local}`
}
/** How the names of everything of a project begin. */
export const prefixesOf = (cloudProjectId: string): string[] => ['project', ...APART].map(kind => `${kind}/${cloudProjectId}/`)
/** `null` for the records that are not a project's or that a newer Specrails wrote, and for a number that nobody reaches by counting: the next one would be no number. */
export function parseDocumentName(name: string): { cloudProjectId: string; local: LocalName; kind: DocumentKind; key?: string } | null {
  const [, place, cloudProjectId, rest] = /^([a-z]+)\/([0-9a-f-]{36})\/(.+)$/.exec(name) ?? []
  if (!place || (place !== 'project' && !APART.includes(place))) return null
  const local = place === 'project' ? rest! : `${place}/${rest}`
  const found = /^(?:meta|settings|rules|instructions|spec\/([1-9]\d{0,8})|chain\/(K[1-9]\d{0,5})|mission\/([0-9a-f-]{36})|spend\/([0-9a-f-]{36}\/\d{4}-\d{2})|history\/([0-9a-f-]{36}\/[0-9a-f-]{36}))$/.exec(local)
  if (!found || documentName(cloudProjectId!, local) !== name) return null
  const key = found[1] ?? found[2] ?? found[3] ?? found[4] ?? found[5]
  return { cloudProjectId: cloudProjectId!, local, kind: local.split('/', 1)[0] as DocumentKind, ...(key ? { key } : {}) }
}

export interface ProjectMeta {
  name: string
  repositories: Array<{ /** The same on every computer; each keeps which of its own repositories it is. */ id: string; name: string; /** Normalised, without credentials. Null when it has no remote. */ remote: string | null; primary: boolean }>
}
/** A Spec as it travels. Never in it: attachments, paths. */
export interface SpecDocument {
  /** One per Spec, whatever its number. */
  uid: string
  /** The board card, or what the trash keeps of it. */
  card: JsonObject
  /** The Spec record; absent for a card from before criteria. */
  record?: JsonObject
  /** In the trash since. */
  trashedAt?: string
  /** What the supervisor knows of its rail, so other computers show where it stands. */
  rail?: JsonObject
  /** Texts kept beside the record that another computer needs (`delivery.md`, `legacy-description.md`). */
  texts?: { [file: string]: string }
  /** The page that shows how it would look, of the `sketch` in its record. Apart from the texts: an older Specrails deletes one it does not know, and leaves this alone. */
  sketch?: { html: string }
  /** The mission that defines or builds it. It may not be in the cloud, or be deleted. */
  mission?: string
  /** How its build goes, by the computer that says it: each one tells only its own part, and all of them together are the Spec's. */
  progress?: { [computerId: string]: SpecProgress }
}

/** What a mission has used on one computer. */
export interface MissionUsage { workedMs: number; /** Null: its provider does not say what it costs. */ spentUsd: number | null; turns: number; /** What each of its agents used (`AgentsSaid` in `plans.ts`), only to be shown. */ agents?: Json }
export interface MissionMessage {
  /** The same on every computer. */
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  /** `YYYY-MM-DD HH:MM:SS`, with milliseconds or without, UTC, as the app keeps it. */
  at: string
  /** The person's message never got to the agent. Absent: it did. */
  delivery?: 'interrupted' | 'cancelled'
  turnOrigin?: 'user' | 'subagent' | 'system'
  /** The turn of the agent that it is of: each thing that it said and did along one is a message. */
  turn?: string
  surface?: 'mcp'
  /** The person wrote it on that computer or phone (its id), and sent it to the one that has the mission. */
  byOrder?: string
  /** What was decided about the cards in it (`agent_messages.intent`). */
  intent?: Json
  /** What it named, of this project only, with its repositories by their shared id. */
  refs?: Json[]
  /** The names of the files it had. The files stay on the computer they were attached on. */
  files?: string[]
}
/** A card of a mission that another computer can answer. What it would do out of Specrails is only answered where it is. */
export interface MissionAsk { card: string; options: string[]; dismiss?: true; seen: string }
/**
 * A mission as it travels. Its messages are only added, whoever writes them, so two computers that wrote apart keep all of them.
 * Never in it: the session of its provider, its sub-agents one by one, the files attached.
 */
export interface MissionDocument {
  title: string | null
  provider: string
  model: string | null
  effort?: string
  createdAt: string
  origin?: 'mcp'
  originClient?: string
  archivedAt?: string
  favoritedAt?: string
  /** The computer that has it: only there something can be said in it. */
  home: string
  /** Its agent is working there since. */
  workingSince?: string
  /** The cards that wait for the person, while its agent does not work. `seen` comes back with the answer. With no `options` it can only be put away. */
  asks?: MissionAsk[]
  usage?: { [computerId: string]: MissionUsage }
  messages: MissionMessage[]
}
/**
 * What one computer spent in a project in one month, by the ledger that says it: a computer that was set up again starts
 * another one, and what the lost one said stays. A sum of all of them is what the computer spent.
 */
export interface SpendDocument {
  /** Which one of the account it is, for its name. */
  computer: string
  ledgers: { [id: string]: SpendLedger }
}
export interface SpendLedger {
  /** Marks of its last runs of the month: a copy of it that does not have them is older than what is said here. */
  last: string
  rows: SpendSum[]
}
/** `gone`: its browser does not take them there any more. `no_pass`: the phone has left nothing to send with for today. */
export const NOTICE_ENDS = ['taken', 'gone', 'refused', 'unreachable', 'no_pass'] as const
export type NoticeEnd = typeof NOTICE_ENDS[number]
/** What a computer says, in what it says of itself, of the notices it sends to a phone whose letters were compared on it. */
export interface PhoneNotices {
  /** The highest number of a box (`notice-box.ts`) that it has taken from it. 0: none. */
  n: number
  /** The person lets it send them. */
  sends: boolean
  /**
   * How the last one went, on that day (UTC) and with which number: what was so of an earlier box says nothing of the one in use. `at`: when the first
   * of that day that went so was sent, for the phone to say the day that it was there. `test`: the last test it was asked for.
   */
  last?: { n: number; day: string; how: NoticeEnd; at?: string; test?: string }
}

/** Content sealed in a record. `content: null` is a deletion; there is no other way to delete. */
export interface SealedContent {
  name: string
  content: Json
  /** By computer, the mark of the last thing it wrote that this comes from. A server that goes back to a copy uses its numbers again, so this travels sealed with it. */
  writes?: { [deviceId: string]: number }
  /** Of a deletion: nobody deleted this by itself, its whole project was taken out of the cloud. */
  out?: true
}

// ── Merging ────────────────────────────────────────────────────────────────────────────────

/** Both sides changed the same thing. The document keeps one of them and the person may choose the other. */
export interface MergeConflict {
  /** Where: `['record', 'criteria', 'C3', 'text']`. Elements of a list are named by their id. Empty: the whole document (deleted on one side, changed on the other). */
  path: string[]
  kept: 'mine' | 'theirs'
  base: Json | undefined
  mine: Json | undefined
  theirs: Json | undefined
  /** The state of a Spec or a chain moves with everything that goes with it, from one side. This is all of it as the side that was not kept had it; it is told at the first that differs, and only to be read. */
  together?: JsonObject
  /** What the value that was not kept did somewhere else: the criterion of an amendment, the proof that a retired criterion loses. Choosing it brings them too. */
  also?: MergeConflict[]
  /** What the side that was not kept meant by the numbers (`C5`, `comments/3`) only it had given. They did not enter, so they may be something else's when it is chosen. */
  given?: JsonObject
}
export interface MergeResult {
  content: Json
  conflicts: MergeConflict[]
  /** Settings, rules, instructions or preferences that met without a common ground: the names of the first level whose value here gave way to the cloud's. Absent when none did. */
  replaced?: string[]
}

// ── What clients are shown ─────────────────────────────────────────────────────────────────

/** `offline`: the server cannot be reached. `attention`: something only the person can solve. */
export type SyncState = 'synced' | 'syncing' | 'offline' | 'attention'
/**
 * `format`: the profile is from a newer Specrails (it is read, not written). `too_large`: a document does not fit.
 * `full`: the profile is full. `no_key`: no computer the person trusts has given this one its key. `server`: the server answered something wrong.
 * `local`: the files of this computer could not be read or written. `number`: another computer used that number for something else, and the one here is under way.
 * `waiting_key`: the keys of the profile changed, and no computer that this one trusts has given it the new ones. Nothing goes up or comes until the
 * person compares letters with one that has them, or changes the keys here. `waiting_seal`: something was written with the keys of before, which whoever
 * was removed may have, and this computer never saw it. It waits for one that did, which seals it again, or for the person to go on without it.
 * `older_cloud`: the server could change keys and says now that it cannot: nothing it says is believed until it can again.
 * `detail`: what it is about, its project first (`Shop #12`, `Shop: ENOENT…`), or only the word of whoever failed.
 */
export type SyncProblem = { code: 'format' | 'too_large' | 'full' | 'no_key' | 'server' | 'local' | 'number' | 'waiting_key' | 'waiting_seal' | 'older_cloud'; detail?: string }
export interface ProfileView {
  id: string
  /** Null while this computer has no key for it. */
  name: string | null
  sync: { state: SyncState; at: string | null; /** Documents changed here that the cloud does not have yet. */ pending: number; problem?: SyncProblem; /** What the cloud has and does not open, or is not what it says: everything else goes on without it. `known`: how many of them this computer has as they were before. */ unopened?: { count: number; known: number } }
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
  /** The project of this computer, whether it is still in the cloud or not. Null: the app's own preferences. */
  projectId: string | null
  /** What it is about: the Spec's number, the chain, or the settings. */
  about: { kind: DocumentKind; key?: string; title?: string }
  /** Where they differ now. One that no longer differs anywhere is not shown, and is forgotten. */
  path: string[]
  /** What is in force now. It may have changed since they collided. */
  kept: Json
  /** What gave way. */
  other: Json
  /** The state of a Spec or a chain gave way with everything that goes with it: all of it as the other side had it (its pull request, why it stopped). */
  together?: JsonObject
  /** Which side stayed when they collided: `here` is what this computer had, `cloud` what came from another. */
  inForce: 'here' | 'cloud'
  /** False: `other` can only be read and copied. The state of a Spec moves with its own actions, and what is gone has no place to be put in. */
  canChoose: boolean
  at: string
}
/**
 * One of the projects of a profile that is being opened whole.
 * - `manual`: this app cannot clone it (it has no remote, or it is not on GitHub): the person opens its folder. With `candidates`, projects
 *   of this computer come from the same repository and nothing says whether one of them is this one (their names): only the person knows.
 * - `failed`: `why` and `detail` are the ones of opening it alone.
 */
export interface OpeningItem { /** In the cloud. */ id: string; name: string; state: 'waiting' | 'opening' | 'opened' | 'manual' | 'failed'; projectId?: string; why?: CloudErrorCode; detail?: string; candidates?: string[] }
export interface OpeningView { profileId: string; /** The folder where each copy gets its own. */ folder: string; running: boolean; items: OpeningItem[] }
/**
 * What opening a whole profile would do with each project that is not open here. Nothing is touched to know it. `link`: this computer has a
 * project of that repository with that name, or a folder with its repository. `manual` and `candidates`: as in `OpeningItem`.
 */
export interface OpeningPlan { folder: string; items: Array<{ id: string; name: string; how: 'link' | 'clone' | 'manual'; candidates?: string[] }> }
/** What the projects of a profile that are open here need and this computer does not have. */
export interface MissingView {
  /** Programs every project needs (`git`, `gh`…), by their id in the setup prerequisites. */
  tools: Array<{ id: string; name: string; why: 'not_installed' | 'signed_out' | 'too_old'; /** Where the person gets it. */ url?: string }>
  /** The agents those projects are set to use. */
  providers: Array<{ id: string; name: string; why: 'not_installed' | 'signed_out' | 'too_old' }>
  projects: Array<{ projectId: string; name: string; /** Environment variables without a value here. */ variables: string[]; /** Of those, the ones that only its verification commands have: another computer gave them a value there, which it does not send. */ ofChecks?: string[]; /** Repositories of it that are not on this computer. */ repositories: string[] }>
  /** Something could not be found out in time, and is not in these lists: asked again, it usually is. */
  unchecked?: true
}
/** Something is being built in a cloud project. */
export interface BuildView {
  projectId: string
  item: Buildable
  computer: { id: string; name: string; here: boolean; lastSeenAt: string | null }
  /** Of a Spec that another computer builds: what that one says of now, with what all of them have worked and spent in it. */
  progress?: SpecProgress
}
export interface ComputerView { id: string; name: string; platform: string; state: 'pending' | 'approved'; here: boolean; lastSeenAt: string
  /** It is a phone: it reads, and nothing it says is believed as if a computer had written it. */
  phone?: true
  /** The letters to compare, for one that waits to be let in. */
  letters?: string
  /** The person compared its letters on this computer. `compare`: the ones to read on both, of any other one that is in: it may be the other computer that asks for them. */
  compared?: true
  compare?: string
  /** What it says of itself, only to be shown: its version, whether it accepts orders from this one, and the projects (their ids in the cloud) it has open. Absent: it says nothing, as one with an older version. */
  there?: { app: string; accepts: boolean; projects: string[]; /** A mission can begin there from here, or be sent there. Absent: its version does not. */ calls?: true }
  /**
   * Of a phone whose letters were compared here, once the cloud carries notices. `on`: the phone lets this computer tell it things while its app is
   * closed. `sends`: and the person lets this computer do it. `last`: how the last one went; `test`: it was a test.
   */
  notices?: { on: boolean; sends: boolean; last?: { at: string; how: NoticeEnd; test: boolean } }
}
/** How a mission that was to begin on another computer, or to go on there, went. `said`: that computer did not do it, in its own words. */
export interface SentThere { order: OrderView; /** The one that began there. */ mission?: string; said?: string; /** It asks first: what would stop. The same call with `confirm` is the yes. */ asks?: { confirm: string; effect: string } }
/** What was asked between this computer and another one, or a phone. */
export interface OrderView {
  id: string
  /** `out`: it went from here. */
  direction: 'in' | 'out'
  computer: { id: string; name: string }
  /** Null: this version does not know what it was. */
  kind: OrderKind | null
  /** Null: that project is not open here. */
  projectId: string | null
  /** `spec/15`, `chain/K1`, `mission/<id>`. */
  item: string | null
  title: string
  at: string
  expiresAt: string
  /** `sending`: it has not left this computer. `unknown`: whoever was at it was cut in the middle. */
  state: 'sending' | 'waiting' | 'running' | 'done' | 'refused' | 'failed' | 'unknown' | 'expired' | 'cancelled'
  /** Why not: a word of `ORDER_REFUSALS`, or the app's own of what was refused, with what the other computer said of it. */
  code?: string
  detail?: string
  comes?: ComesWithMission[]
  check?: OrderCheck
}
export interface OrdersView {
  /** The cloud carries them. With one that does not yet, nothing can be asked. */
  ready: boolean
  /** The computers and phones that this one accepts orders from. */
  from: string[]
  /** The ones that went from here and go on, or ended a moment ago, newest first. */
  sent: OrderView[]
}
/** What the person asks: what each kind says, as in `OrderSays` of `orders.ts`. What this computer can find out by itself (what was seen of what is about to start, who has it, which commands are accepted) is not asked of the client. */
export interface OrderRequest { to: string; projectId: string; kind: OrderKind; item: string; seen?: string; engine?: { provider: string; model?: string; effort?: string }; change?: string; accept?: boolean; acceptFindings?: string[]; text?: string; card?: string; answer?: number | 'dismiss' }
/**
 * A computer of the account that this one gives nothing to, and why.
 * - `other_key`: the server gives another key for it than the one it had. It has no honest reason to.
 * - `removed`: the person removed it and the server has it again, as after going back to a copy. It is being removed again.
 * - `unknown`: it has been let in for a while, by another computer or with the recovery code, and nobody has compared its letters here.
 */
export interface UntrustedView { id: string; name: string; why: 'other_key' | 'removed' | 'unknown' }
export interface CloudView {
  /** False: the feature is switched off, and nothing of it is shown. */
  enabled: boolean
  /** `waiting`: signed in, and another computer (or the recovery code) has to let this one in. */
  session: 'out' | 'waiting' | 'in'
  /** `name`: the one of GitHub. `canDelete`: only when this computer can delete the whole account now: it is in, and the server knows how to. */
  account: { name: string; canDelete?: true } | null
  /**
   * Why the last attempt to sign in did not work. `too_many_computers`: one has to be removed first, on another computer. `no_room`: the places
   * are taken; whoever has an account still gets in. `blocked`: that GitHub account may not use this cloud. `signed_out`: this computer was in and is
   * not any more: it was removed on another one, or the account was deleted.
   */
  signInError?: 'access_denied' | 'not_invited' | 'no_room' | 'blocked' | 'github_unavailable' | 'too_many_computers' | 'slow_down' | 'failed' | 'signed_out'
  /** While `out`: this computer was in and the cloud stopped taking it, for whatever `signInError` said then. What it had goes on here, and nobody else can be asked about it. */
  putOut?: true
  computers: ComputerView[]
  /** The computers that are not in the account any more, removed or signed out. It is written down here: known without a connection too, while `computers` is still empty. */
  left: string[]
  /** Only the ones the person should know about. They may be in `computers` too. */
  untrusted: UntrustedView[]
  /** While `waiting`: who can let this computer in, with the letters both screens must show. `confirmed`: done on this side. */
  approvers: Array<{ id: string; name: string; letters: string; confirmed: boolean }>
  /** While `waiting`: false only when the server says there is none. `renew`: a computer that was removed had what is needed to seal for this code, so another one is better. */
  recovery: { exists: boolean; renew?: true }
  /**
   * Only when the server knows how to change the keys of the profiles: without it, whoever is removed keeps good ones. `kept`: the ones that were
   * removed without changing them, and may still open what is written. `without`: the ones that are in and will not be given new ones by this computer,
   * because nobody compared their letters here. `stops`: the ones that may have an earlier Specrails, which stops at a profile when its keys change
   * for the first time.
   */
  keys?: { kept: Array<{ id: string; name: string }>; without: Array<{ id: string; name: string }>; stops: Array<{ id: string; name: string }> }
  profiles: ProfileView[]
  /** `local`, `all` or the id of a profile. */
  active: string
  /** Which profile each project of this computer is in. A project not listed is local. */
  projects: CloudProjectView[]
  /** All the projects of a profile are being opened here, or were a moment ago, until the person closes it or, with all of them open, the profile has another one. */
  opening: OpeningView | null
  builds: BuildView[]
  orders: OrdersView
  conflicts: ConflictView[]
  /** What happened by itself lately and the person should know, newest first. */
  recent: CloudNotice[]
}
/**
 * - `renumbered`: another computer had already used the number.
 * - `taken`: another computer took over what was being built here. `kept`: how many things that were only here are now conflicts.
 * - `removed`: another computer took the project out of the cloud, or deleted its profile. Here it goes on as a local one. `computer` is empty when it is not known which.
 * - `settings`: they met the ones of the cloud for the first time, and these gave way (their names). `projectId` is empty for the app's own.
 * - `not_cloned`: the project was cloned here without these of its other repositories, which could not be.
 * - `unchained`: a Spec that was put in a chain here is already in another one, put there by another computer.
 * - `not_opened`: a project of the cloud could not be opened here, and whoever asked was gone before the answer (a clone takes minutes), or had
 *   closed the list it was in. `why` and `detail` are the ones of that refusal. `projectId` is empty: it has no project here.
 * - `missions_out`: missions of this computer are not going up. `full`: the missions of a profile (`name`) have taken all their room, and the
 *   ones where nothing was said for longest stay out; `projectId` is empty. `too_large`: one of them (`name`) does not fit in a record.
 *   Everything else goes on as usual, so it is told once and it is not a problem of the profile.
 * - `travels_more`: the projects were shared when a Specrails said that missions and spending stay on their computer, and now they travel.
 *   Told once, before anything of it goes up. `projectId` is empty.
 * - `unusable`: what `computer` wrote in these has not a shape this version knows (`shapes.ts`). None of it was used, and what is here
 *   stays as it was. One of these for each computer and project, however many things it is about. `projectId` is empty for the app's own.
 * - `order`: this computer began to do what the person asked from `computer`, another computer or a phone of theirs. `about`: as `OrderView.item`.
 * - `unopened`: `count` things of a profile (`name`) do not open, so they are not used. `items` has the ones that this computer knows, which stay here
 *   as they were. `projectId` is empty.
 */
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
  | { code: 'unopened'; name: string; count: number; items: Array<ConflictView['about']> }
  | { code: 'order'; computer: string; phone?: true; kind: OrderKind; about: string; title: string })

/** App-level message with the whole view, whenever it says something else. That a round found nothing new is not something else. */
export interface CloudMessage { type: 'desktop.cloud'; cloud: CloudView; timestamp: string }

/** A Spec that another computer is building in one of its missions: it comes to the computer that continues the mission. Also how a take-over of a Spec says that its chain comes. */
export interface ComesWithMission {
  spec: number
  title: string
  /** It comes with its whole chain. Of a chain with several Specs in the mission, only the one in hand is said. */
  chain?: { id: string; name: string }
}
/** Of what comes with a mission, what the person was told before they said yes. `chain`: that all of it comes. */
export interface ToldToCome { spec: number; chain?: string }

// ── What clients can ask ───────────────────────────────────────────────────────────────────

/**
 * Under `/api/cloud`. Every answer is `{ cloud: CloudView, ... }`; every refusal, `{ error: CloudErrorCode, detail, details? }`.
 * With the feature switched off all of them answer 404, except `GET /`, which says `enabled: false`.
 * The same action asked again while it is under way is that one: both get its answer. With something else in it (another
 * profile, another folder) it waits, and is then its own.
 * Who may ask for each one is said where it is declared (`adapters/`); whoever may not gets 403 `person-only`, with where it is done.
 *
 * | Route | Body | Also answers |
 * | --- | --- | --- |
 * | `GET /` | | |
 * | `POST /sync` | | once it has finished |
 * | `PUT /active` | `{ active }` | |
 * | `POST /sign-in` | | `{ url }` to open in the browser |
 * | `POST /sign-out` | `{ force? }` | |
 * | `DELETE /account` | `{ account, without? }` | all that the cloud keeps of the account, of every computer and phone, for good; what each one has stays on it. `account`: the name of the person on GitHub, typed by them (`name_differs`). What the others published is brought first: `not_all_here`, with the names in `details` (an empty one is a profile that does not open here), when something of it is only in the cloud or on them, and nothing is deleted until the person has been told: `without` are the names they were told |
 * | `POST /approvers/:id/confirm` | `{ letters }` | on the new computer: these are the letters the other one shows |
 * | `POST /computers/:id/approve` | `{ letters }` | on the one that lets it in |
 * | `POST /computers/:id/compare` | `{ letters }` | of one that is in already, let in by another: the person read the same on both |
 * | `PUT /computers/:id/orders` | `{ accept }` | whether this computer accepts orders from that one, or from that phone |
 * | `PUT /computers/:id/notices` | `{ send }` | whether this computer tells that phone, while its app is closed, that something waits for the person |
 * | `POST /computers/:id/notices/test` | | sends it one now: `{ how }` (`NoticeEnd`). `notices_off` when the phone takes none from this computer, or this one is not to send them |
 * | `PATCH /computers/:id` | `{ name }` | |
 * | `DELETE /computers/:id` | | a phone too. Where the server knows how to change the keys of the profiles (`CloudView.keys`), they change with it, and the recovery code goes. `only_key_there` when only that one opens some profile. What this computer accepted from it is taken back first |
 * | `POST /keys` | | other keys for every profile whose keys are here, for the computers and phones in whose letters were compared here |
 * | `POST /recovery` | | `{ code }`: the same one until it is kept |
 * | `POST /recovery/kept` | `{ code }` | the person has it. Until then `CloudView.recovery` says that there is none |
 * | `POST /recovery/use` | `{ code }` | |
 * | `POST /profiles` | `{ name }` | `{ id }` |
 * | `PATCH /profiles/:id` | `{ name }` | |
 * | `DELETE /profiles/:id` | | its projects stay on each computer, as local ones. `built-elsewhere` while another one is building in it |
 * | `POST /profiles/:id/keys` | | the same for a profile whose keys changed without giving them to this computer (`waiting_key`), from the ones it has |
 * | `POST /profiles/:id/go-on` | | what was written there with earlier keys and this computer never had is not waited for (`waiting_seal`). It is taken if a computer that has it seals it again later |
 * | `POST /profiles/:id/write-over` | | what this computer has goes up where the cloud has something that does not open (`sync.unopened.known`) |
 * | `POST /projects` | `{ projectId, profileId }` | `{ id }`: a local project of this computer goes to the cloud. What could not go up yet is in its profile's `sync` |
 * | `POST /projects/:id/open` | `{ projectId }` or `{ path }` or `{ destination }` | an own project, a folder, or where to clone it: `{ projectId }`. With nobody left to answer, a failure is a notice (`not_opened`) |
 * | `POST /projects/:id/leave` | | here it goes on as a local project; the cloud and the other computers keep it |
 * | `DELETE /projects/:id` | | out of the cloud, for every computer; each keeps its own copy as a local project |
 * | `POST /conflicts/:id` | `{ keep: 'in-force' or 'other' }` | done also when it was already settled |
 * | `POST /takeover` | `{ projectId, item: Buildable }` | done also when no other computer has it any more. The missions of its Specs come too, when they can. For a Spec that comes with its whole chain, nothing is taken: `more_comes`, with `{ comes: ComesWithMission[] }` beside the refusal; then `{ chain }` is what is asked for |
 * | `GET /missions/:id/continue` | | `{ comes: ComesWithMission[] }`: what that would bring besides the mission, as this computer knows it, for the person to know first |
 * | `POST /missions/:id/continue` | `{ told?: ToldToCome[] }` | this computer goes on with the mission, and with the Spec or the chain being built in it. Done also when it was already here. With something else in it than what the person was told, nothing is taken: `more_comes`, with `{ comes: ComesWithMission[] }` beside the refusal, and the computer that has it in `details` |
 * | `GET /orders` | `?before=<createdAt>:<id>` | `{ orders: OrderView[], next: string or null }`: all of them, newest first, a page at a time |
 * | `POST /orders` | `OrderRequest` | `{ order: OrderView }`, once it has left or without a connection |
 * | `GET /orders/:id` | | `{ order: OrderView }` |
 * | `POST /orders/:id/cancel` | | `{ order: OrderView }`: `running` when that computer had taken it already |
 * | `POST /missions/start` | `{ to, projectId, text, provider?, model?, effort? }` | `SentThere`: a mission that begins on another computer with that message. It waits for that computer, a minute and a bit at most: what it does not take in that time is not done |
 * | `POST /missions/:id/send-to` | `{ to, projectId, confirm? }` | `SentThere`: that computer goes on with the mission, wherever it is now |
 * | `GET /missions/:id/asks` | | `{ asks: MissionAsk[], last: string or null }`: of a mission that another computer has, what it asks the person and the last thing that was said in it, as this one knows it |
 * | `POST /profiles/:id/open` | `{ folder }` | at once: `CloudView.opening` says how it goes. A project this computer already has is linked, not cloned, when there is no doubt that it is that one |
 * | `POST /profiles/:id/open/plan` | `{ folder }` | `{ plan: OpeningPlan }`: what that would do, without doing it |
 * | `POST /profiles/:id/open/close` | | the list of what was opened is not needed any more. While it runs, what is left is not opened |
 * | `GET /profiles/:id/missing` | `?again=1` | `{ missing: MissingView }`, with names of variables and never their values. `again`: nothing remembered is used |
 *
 * What another computer is building is refused as everywhere else (`OwnershipErrorCode` of `specs/domain/spec-ownership.ts`), and an
 * amendment the app does not take, with the words of `SpecRecordError`. Without a connection all of them answer `offline`
 * (`/takeover`, `cloud-offline`), except the ones that need none: `GET /`, `GET /missions/:id/continue`, `/active`, the ones about opening a whole profile (what goes wrong with a project is in its list), `/leave`, `/conflicts/:id`.
 * While the server asks to be left alone it is `slow_down` (`/takeover`, `cloud-slow-down`).
 */
export type CloudErrorCode =
  | 'disabled' | 'bad_request' | 'not_found' | 'signed_out' | 'waiting' | 'offline' | 'server'
  /** The server refused who signs in, or what is asked (its own words, in `detail`). `blocked`: this GitHub account may not use it. */
  | 'not_invited' | 'blocked' | 'refused'
  /** Too much was asked in a short time. Nothing was done, and nothing is wrong: the same can be asked again in a moment. */
  | 'slow_down'
  /** Deleting the account: the server does not know how to. What was typed is not its name. Something of it would be lost for this computer, and the person was not told. */
  | 'account_unsupported' | 'name_differs' | 'not_all_here'
  /** It was asked for, and no answer says whether it was done. It is known as soon as the cloud can be asked. */
  | 'maybe_deleted'
  /** The letters are not the ones this computer sees: somebody may be in the middle. */
  | 'letters_differ'
  /** It is the only computer that can open the profiles: without a recovery code they would be lost. */
  | 'only_key' | 'no_recovery' | 'wrong_recovery_code'
  /** The code is right, and what the server keeps for it opens nothing. */
  | 'recovery_damaged'
  /** Changing keys: the server does not know how to. This computer has no key of that profile. Others go on writing or changing them: it can be tried again. */
  | 'keys_unsupported' | 'no_key' | 'keys_busy'
  /** The one that is being removed is the only one that can open some profile: it would be lost with it. */
  | 'only_key_there'
  | 'profile_exists' | 'too_many_profiles' | 'too_many_phones'
  /** The project is already in a profile. */
  | 'already_shared'
  /** The folder is not the same project: `detail` says which repository was expected. */
  | 'other_repository' | 'clone_failed' | 'folder'
  /** The projects of another profile are being opened here: one profile at a time. */
  | 'opening'
  /** Specs under way with a number the cloud uses for another one: they cannot be renumbered. */
  | 'numbers_taken'
  /** The other side of a conflict has no place to be put in: it can be read, copied and closed. */
  | 'cannot_choose'
  /** Another computer has just gone on with the mission: its name goes in `details`, when it is known. */
  | 'mission-elsewhere'
  /** Something comes with the mission that the person was not told of: they are asked again. The refusal carries `comes`. */
  | 'more_comes'
  /** The letters of that computer were never compared on this one: nothing is asked of it, nor taken from it. */
  | 'not_compared'
  /** The server does not have this yet. */
  | 'not_yet'
  /** That computer says nothing of itself, as one with a Specrails from before orders: it would never answer. */
  | 'earlier_version'
  /** What the person was looking at is not there any more, or that computer has not said how to answer it. */
  | 'nothing_asked'
  /** That computer has as many orders waiting as the server keeps, or too many were sent in an hour. */
  | 'too_many_orders'
  /** That phone takes no notices from this computer now, or the person does not let this one send them. */
  | 'notices_off'
