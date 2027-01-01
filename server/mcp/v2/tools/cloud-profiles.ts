import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { isCloudProfilesEnabled } from '../../../feature-flags'
import type { MissionElsewhere } from '../../../modules/agents/runtime/mission-home'
import { isAccountNamed, PRIVACY_URL, type CloudErrorCode, type CloudNotice, type CloudProjectView, type CloudView, type ComesWithMission, type ConflictView, type MissingView, type NoticeEnd, type OpeningItem, type OpeningPlan, type OpeningView, type ProfileView, type ToldToCome } from '../../../modules/cloud-profiles/domain/contract'
import { whyNotAsked } from '../../../modules/cloud-profiles/domain/asking'
import type { SpecAsks } from '../../../modules/specs/domain/spec-progress'
import type { ProjectRow } from '../../../desktop-db'
import { canClone } from '../../../util/github-url'
import type { McpTier } from '../../mcp-tiers'
import type { NextCall } from '../../tools/envelope'
import { apiCall, McpApiError } from '../../tools/types'
import { waitMsOf } from '../core/bus'
import { shortHash } from '../core/canonical'
import { readChoicesInClient, type Choice, type ChoicePoint } from '../core/choices'
import { cloudFrom, cloudName, goneSince, inLine, minute, pairedName, pairedPhone, progressLine, strangerName, type Elsewhere, type PairedPhone } from '../core/cloud'
import { bindingArgs } from '../core/confirm'
import type { ConfirmClass } from '../core/decision-state'
import { PreviewOutdated, V2ToolError, result } from '../core/envelope'
import { hasMessage } from '../core/lang'
import { formatRef, type Ref } from '../core/refs'
import type { PreviewInput, V2ActionDef, V2CallContext } from '../core/registry'
import { asRecord, clip, clipDeep, type Row } from '../core/text'
import { neutralize, untrusted } from '../core/untrusted'
import { optionsOf } from '../core/views'
import { cloudOrders, orderWords } from './cloud-orders'

/**
 * `specrails_projects(profiles)`: everything Settings ▸ Profiles does, over `/api/cloud`
 * (server/modules/cloud-profiles). Two things never reach the conversation: the recovery code
 * (it goes to and from a private file) and the letters this computer sees (an agent that copied
 * them would pass the check they are for). And what somebody would want of an agent they deceived is
 * done only on the person's own yes (`own` in OPS).
 */

type Args = Record<string, unknown>
interface Policy {
  tier: McpTier; confirm: ConfirmClass | null
  /** Who the person is, what leaves this computer and what stops being kept: a mission's agent asks them to do it. */
  person?: true
  /** It lets a computer in, moves the recovery code, stops a build or drops something for good: no token stands for their yes (`V2ActionDef.ownYes`). */
  own?: true
  /** It is done sitting at this computer: a phone lets nobody in or out, changes no keys and takes nothing away from the other computers. */
  here?: true
}

const READ: Policy = { tier: 'read', confirm: null }
const WRITE: Policy = { tier: 'write', confirm: null }
const GONE: Policy = { tier: 'destructive', confirm: 'irreversible', own: true }
const OF_KEYS: Policy = { tier: 'write', confirm: 'risky', person: true, own: true, here: true }
const GONE_FOR_ALL: Policy = { ...GONE, person: true, here: true }
const OPS: Record<string, Policy> = {
  list: READ, use: WRITE, sync: WRITE, create: WRITE, rename: WRITE, rename_computer: WRITE,
  share: { tier: 'write', confirm: 'external', person: true },
  open: { tier: 'write', confirm: 'external', person: true },
  // Many repositories arrive at once, and what this computer already has joins the cloud: asked, unlike cloning one.
  open_all: { tier: 'write', confirm: 'external', person: true }, close_opening: WRITE, missing: READ,
  leave: { tier: 'write', confirm: 'risky', person: true },
  resolve: { ...WRITE, person: true },
  // Where the work of this computer is told: the person says it. The same call takes it back.
  phone_notices: { ...WRITE, person: true, here: true }, test_notice: { ...WRITE, person: true, here: true },
  sign_in: { ...WRITE, person: true, here: true }, sign_out: { tier: 'write', confirm: 'risky', person: true, here: true },
  // Who gets the keys of the profiles, who loses them, and what is believed without them.
  confirm: OF_KEYS, approve: OF_KEYS, compare: OF_KEYS, remove_computer: GONE_FOR_ALL, recovery_use: OF_KEYS, recovery_create: OF_KEYS,
  change_keys: OF_KEYS, go_on_without: OF_KEYS, write_over: OF_KEYS,
  delete: GONE_FOR_ALL, remove: GONE_FOR_ALL, delete_account: GONE_FOR_ALL,
  // Offered wherever the Spec is shown. In a mission it runs only after the person's own yes, as anything destructive.
  take_over: GONE,
  // Nothing of it is lost, so it asks only when something is being done in it there (`preview`).
  continue_mission: { tier: 'write', confirm: 'external', person: true },
  // The person says on which of their computers a mission is.
  start_mission: { tier: 'write', confirm: 'external', person: true, here: true }, send_mission: { tier: 'write', confirm: 'external', person: true, here: true },
  // Another computer does it with nobody asked again there: here it is only ever the person's own yes, whatever is asked.
  order: { tier: 'write', confirm: 'external', person: true, own: true, here: true }, cancel_order: { ...WRITE, person: true, here: true }, orders: READ,
}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const opOf = (args: Args): string => text(optionsOf(args).op) ?? 'list'
function policyOf(args: Args): Policy {
  const op = opOf(args), options = optionsOf(args)
  // Cloning sends nothing of this computer: there is nothing to say yes to. Forgetting the only key cannot be undone.
  if (op === 'open' && text(options.destination) && !text(args.project)) return { ...OPS.open, confirm: null }
  if (op === 'sign_out' && options.force === true) return GONE_FOR_ALL
  return OPS[op] ?? READ
}

const call = (options: Row, args: Row = {}) => ({ tool: 'specrails_projects', args: { action: 'profiles', ...args, options } })
const nextCall = (why: string, options: Row, args?: Row): NextCall => ({ ...call(options, args), why })
const tag = (parts: unknown): string => `c${shortHash(parts)}`
const WAIT_MAX_MS = 45_000
const list = (why: string, options: Row = {}): NextCall[] => [nextCall(why, { op: 'list', ...options })]

/** Which op this is, and whether it may run at all. */
function begin(ctx: V2CallContext, args: Args): string {
  const op = opOf(args)
  if (!Object.hasOwn(OPS, op)) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.unknown_op', { op: clip(op, 40), ops: Object.keys(OPS).join(', ') }))
  const { person, here } = policyOf(args), isAgent = ctx.firstPartyAgent === true
  if ((person && isAgent) || (here && ctx.sessionState.companion)) throw new V2ToolError('unauthorized', ctx.v2.t(op.endsWith('order') ? 'cloud.error.order_person' : isAgent ? 'cloud.error.person_only' : 'cloud.error.at_computer'))
  return op
}

// ── The app's routes, and their refusals in words ───────────────────────────

/** What comes next after each refusal; nothing where its own sentence says it. */
const NEXT: Record<Exclude<CloudErrorCode, 'mission-elsewhere' | 'more_comes'>, NextCall[]> = {
  disabled: [], bad_request: [], server: [], letters_differ: [], clone_failed: [], folder: [], numbers_taken: [], slow_down: [], account_unsupported: [], name_differs: [],
  maybe_deleted: list('Who is signed in here: nobody, once this computer is not in the account any more.'),
  signed_out: [nextCall('Gives the address the person signs in at.', { op: 'sign_in' })],
  not_invited: [nextCall('Another GitHub account of the person may be invited.', { op: 'sign_in' })], blocked: [nextCall('Another GitHub account of the person may use it.', { op: 'sign_in' })],
  // What this computer does not have is named in the call itself: `accountRefusal`.
  not_all_here: list('What is not open here, and what waits for the person to choose.'),
  waiting: list('Which computers can let this one in.'), no_recovery: list('Which computers can let this one in.'), wrong_recovery_code: list('Another computer can let this one in instead.'), recovery_damaged: list('Which computers can let this one in.'),
  offline: [nextCall('Tries the connection again.', { op: 'sync' })],
  only_key: [nextCall('Keeps the profiles recoverable: options.file, a new file the person names.', { op: 'recovery_create' })],
  not_found: list('What there is now.'), refused: list('How each profile stands.'), already_shared: list('Which profile each project is in.'),
  profile_exists: list('The profiles there are: the person may mean that one.'), too_many_profiles: list('The profiles there are.'), too_many_phones: list('The phones there are: one that is not used any more is removed (op remove_computer).'), other_repository: list('The repository it expects: notOpened.remote.'),
  opening: [nextCall('Answers each time a project of that one is done.', { op: 'list', waitMs: WAIT_MAX_MS }), nextCall('Leaves what is left of that one, if the person prefers this one now.', { op: 'close_opening' })],
  not_compared: list('Which computers are compared with this one.'), not_yet: [], earlier_version: [], notices_off: list('Of each phone, notices.on (it takes them from this computer) and notices.sends (this computer sends them).'), too_many_orders: [], nothing_asked: list('What each computer waits for.'),
  cannot_choose: list('Its text, to copy before closing it (op resolve, keep in-force).'),
  keys_unsupported: [], keys_busy: list('How each profile stands.'), no_key: list('Which computers there are: letters are compared with one that has the keys (op compare).'), only_key_there: list('What each profile has, before deleting one (op delete).'),
}
/** With none to choose from: what makes one, or waits for it. */
const NONE = {
  profile: [nextCall('With name: what the person wants to call it.', { op: 'create' })],
  computer: list('Answers when one asks to come in, or can let this one in.', { waitMs: WAIT_MAX_MS }),
  project: list('What each profile has.'),
}
const CODES: Partial<Record<CloudErrorCode, ConstructorParameters<typeof V2ToolError>[0]>> = {
  disabled: 'not_found', not_found: 'not_found', bad_request: 'invalid_input', folder: 'invalid_input', other_repository: 'invalid_input', name_differs: 'invalid_input',
  signed_out: 'unauthorized', waiting: 'unauthorized', not_invited: 'unauthorized', blocked: 'unauthorized', offline: 'provider_unavailable', server: 'provider_unavailable', slow_down: 'provider_unavailable', maybe_deleted: 'provider_unavailable',
}
/** One that the cloud's server says ("internal"): for whoever looks into it, never in a sentence for the person. */
const CODE = /^[a-z]+(_[a-z]+)*$/
/** That more comes with a mission is asked again (`continueHere`). A refusal about which computer builds a Spec or has a mission passes through: the registry words those for every action (core/ownership-refusals.ts). */
function refusal(ctx: V2CallContext, error: unknown): unknown {
  if (!(error instanceof McpApiError)) return error
  const { error: code, detail, details } = asRecord(error.data)
  if (code === 'not_all_here') return accountRefusal(ctx, strings(details))
  if (typeof code !== 'string' || !hasMessage(`cloud.error.${code}`)) return error
  const said = typeof detail === 'string' ? inLine(detail, 400) : '', next = NEXT[code as keyof typeof NEXT]
  // Behind `refused` comes what the cloud answered: a word of its own that we may have a sentence for.
  const known = code === 'refused' ? [`cloud.problem.${said}`, `cloud.error.${said}`].find(hasMessage) : undefined, isCode = (code === 'refused' || code === 'server') && CODE.test(said)
  return new V2ToolError(CODES[code as CloudErrorCode] ?? 'conflict', ctx.v2.t(known ?? `cloud.error.${code}`, { detail: said && !known && !isCode ? ` (${said})` : '' }), { backendCode: code, ...(isCode && !known ? { reason: said } : {}), ...(next?.length ? { next } : {}) })
}
/** Nothing was deleted: the person is asked again, now with the names of what would not be on this computer. */
function accountRefusal(ctx: V2CallContext, without: string[]): V2ToolError {
  return new V2ToolError('conflict', ctx.v2.t('cloud.error.not_all_here', { detail: ` (${notHere(ctx, without)})` }), { backendCode: 'not_all_here', next: [...NEXT.not_all_here, nextCall('Only if the person, told what this computer does not have, still wants it. They type the name of the account again.', { op: 'delete_account', without })] })
}
const no = (ctx: V2CallContext, code: CloudErrorCode): unknown => refusal(ctx, new McpApiError(code, 409, { error: code, detail: '' }))

async function send(ctx: V2CallContext, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', at: string, body?: Row, timeoutMs?: number): Promise<{ cloud: CloudView } & Row> {
  try { return asRecord(await apiCall(ctx, method, `/cloud${at}`, body, timeoutMs ? { timeoutMs } : {})) as { cloud: CloudView } & Row } catch (error) { throw refusal(ctx, error) }
}
/** The view, for an action that needs it: refused in words when the feature is off. */
async function cloudView(ctx: V2CallContext): Promise<CloudView> {
  const cloud = isCloudProfilesEnabled() ? (await send(ctx, 'GET', '')).cloud : null
  if (!cloud?.enabled) throw no(ctx, 'disabled')
  return cloud
}
async function notInYet(ctx: V2CallContext): Promise<void> {
  const { session } = await cloudView(ctx)
  if (session === 'out') throw no(ctx, 'signed_out')
  if (session === 'in') throw new V2ToolError('conflict', ctx.v2.t('cloud.error.already_in'))
}
async function signedIn(ctx: V2CallContext): Promise<CloudView> {
  const cloud = await cloudView(ctx)
  if (cloud.session !== 'in') throw no(ctx, cloud.session === 'out' ? 'signed_out' : 'waiting')
  return cloud
}

// ── What the call names ─────────────────────────────────────────────────────

/** The one of `all` that a call names by id or by name; with none named, the only one there is. */
function named<T extends { id: string; name: string | null }>(ctx: V2CallContext, all: readonly T[], value: unknown, field: string, what: 'profile' | 'computer' | 'project', implied = true): T {
  const wanted = text(value), choices = { choices: all.map(({ id, name }) => ({ id, name: cloudName(name, id) })) }
  if (!wanted) {
    if (implied && all.length === 1) return all[0]
    throw new V2ToolError(all.length ? 'invalid_input' : 'not_found', all.length ? ctx.v2.t('cloud.error.which', { field }) : ctx.v2.t(`cloud.error.no_${what}`), all.length ? choices : { next: NONE[what] })
  }
  const lower = wanted.toLowerCase(), same = all.filter((item) => item.id === wanted)
  const found = same.length ? same : all.filter((item) => item.name?.trim().toLowerCase() === lower)
  if (found.length === 1) return found[0]
  throw new V2ToolError(found.length ? 'ambiguous' : 'not_found', ctx.v2.t(found.length ? 'cloud.error.which' : 'cloud.error.unknown', { field, value: clip(wanted, 80) }), choices)
}
/** The computer that `options.computer` names, by id or by name. Null: it is this one. */
export async function computerNamed(ctx: V2CallContext, value: unknown): Promise<{ id: string; name: string } | null> {
  const { id, name, here } = named(ctx, (await signedIn(ctx)).computers.filter(({ phone, state }) => !phone && state === 'approved'), value, 'options.computer', 'computer', false)
  return here ? null : { id, name: cloudName(name, id) }
}
const profile = (ctx: V2CallContext, cloud: CloudView, args: Args, implied = false): ProfileView => named(ctx, cloud.profiles, optionsOf(args).profile, 'options.profile', 'profile', implied)
const profileName = (cloud: CloudView, id: string): string => cloudName(cloud.profiles.find((item) => item.id === id)?.name, id)

/** A project of this computer, said outright: never the session's default, for what sends or drops it. */
function ownProject(ctx: V2CallContext, args: Args): ProjectRow {
  if (!text(args.project)) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.which', { field: 'project' }))
  return ctx.v2.project(args)
}
function sharedProject(ctx: V2CallContext, cloud: CloudView, args: Args): { row: ProjectRow; project: CloudProjectView } {
  const row = ownProject(ctx, args), project = cloud.projects.find((item) => item.projectId === row.id)
  if (!project) throw new V2ToolError('not_found', ctx.v2.t('cloud.error.only_here', { project: row.name }))
  return { row, project }
}
/** A project to take out of the cloud: one of this computer, or one it never opened. */
function cloudProject(ctx: V2CallContext, cloud: CloudView, args: Args): CloudProjectView {
  return optionsOf(args).cloudProject === undefined ? sharedProject(ctx, cloud, args).project : named(ctx, cloud.projects, optionsOf(args).cloudProject, 'options.cloudProject', 'project')
}
type From = { row: ProjectRow } | { path: string } | { destination: string }
function openFrom(ctx: V2CallContext, args: Args, { remote }: CloudProjectView): From {
  const destination = text(optionsOf(args).destination), folder = text(args.path)
  if (text(args.project)) return { row: ctx.v2.project(args) }
  const given = destination ?? folder
  if (!given) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.open_how'))
  if (!path.isAbsolute(given)) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.absolute', { path: clip(given, 200) }))
  // Said before anything runs: the refusal of the clone would ask for an address that nobody typed.
  if (destination && remote && !canClone(remote)) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.clone_host', { remote: inLine(remote, 200) }))
  return destination ? { destination } : { path: given }
}
function toOpen(ctx: V2CallContext, cloud: CloudView, args: Args): CloudProjectView {
  return named(ctx, cloud.projects.filter((item) => !item.projectId), optionsOf(args).cloudProject, 'options.cloudProject', 'project')
}

/** Where a whole profile goes: each project that is cloned gets its own folder in it. */
function folderOf(ctx: V2CallContext, args: Args): string {
  const folder = text(optionsOf(args).folder)
  if (!folder) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.open_folder'))
  if (!path.isAbsolute(folder)) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.absolute', { path: clip(folder, 200) }))
  return folder
}
/** What opening it would do. With nothing that this app can do by itself, that is said instead of asked. */
async function wholeProfile(ctx: V2CallContext, args: Args): Promise<{ which: ProfileView; plan: OpeningPlan }> {
  const which = profile(ctx, await signedIn(ctx), args, true), plan = (await send(ctx, 'POST', `/profiles/${enc(which.id)}/open/plan`, { folder: folderOf(ctx, args) })).plan as OpeningPlan
  if (plan.items.every((item) => item.how === 'manual')) {
    const { doubts, byHand } = forPerson(plan), profile = cloudName(which.name, which.id)
    throw new V2ToolError('conflict', [...(byHand.length || !doubts.length ? [ctx.v2.t(byHand.length ? 'cloud.error.all_by_hand' : 'cloud.error.all_open', { profile, projects: names(byHand) })] : []), ...(doubts.length ? [ctx.v2.t('cloud.error.in_doubt', { projects: withCandidates(doubts) })] : [])].join(' '))
  }
  return { which, plan }
}
/** What this app leaves to the person: the ones that may be a project of this computer already, and the ones it cannot clone. */
function forPerson({ items }: OpeningPlan): { doubts: OpeningPlan['items']; byHand: OpeningPlan['items'] } {
  const manual = items.filter((item) => item.how === 'manual')
  return { doubts: manual.filter((item) => item.candidates?.length), byHand: manual.filter((item) => !item.candidates?.length) }
}
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
/** What this computer would not have, every one of them: the yes is for all. A profile that does not open here has no name. */
const notHere = (ctx: V2CallContext, all: readonly string[]): string => all.map((name) => cloudName(name, ctx.v2.t('cloud.word.closed_profile'))).join(', ')
const candidatesOf = ({ candidates = [] }: { candidates?: string[] }): string => candidates.slice(0, 10).map((name) => cloudName(name, '?')).join(', ')
/** Each one with the projects of this computer that may be it. */
const withCandidates = (items: OpeningPlan['items']): string => [...items.slice(0, 10).map((item) => `${cloudName(item.name, item.id)}: ${candidatesOf(item)}`), ...(items.length > 10 ? [`+${items.length - 10}`] : [])].join('; ')
/** The first ones by their name, and how many more there are. */
const names = (items: ReadonlyArray<{ id: string; name: string }>): string => [...items.slice(0, 10).map((item) => cloudName(item.name, item.id)), ...(items.length > 10 ? [`+${items.length - 10}`] : [])].join(', ')

/** What another computer builds, and the name the person knows it by. */
async function takenThere(ctx: V2CallContext, args: Args): Promise<{ ref: Ref; row: ProjectRow; there: Elsewhere; item: Row; words: string }> {
  const target = ctx.v2.target(args, 'spec', ['spec', 'chain']), row = target.project!, isChain = target.kind === 'chain'
  const project = await cloudFrom(ctx, await signedIn(ctx)).project(row.id)
  const there = isChain ? project.chain(target.id) : project.spec(Number(target.id))
  if (!there) throw new V2ToolError('conflict', ctx.v2.t('cloud.error.nobody_there', { ref: target.ref }), { next: [isChain ? { tool: 'specrails_specs', args: { action: 'chains', project: row.slug }, why: 'Where the chain stands.' } : { tool: 'specrails_specs', args: { action: 'get', ref: target.ref }, why: 'Its state and what can be done with it here.' }] })
  // A Spec of a chain is held with its chain: taking one over takes them all. The preview says so, and that is what is asked for.
  return { ref: target.ref, row, there, item: there.chain ? { chain: there.chain } : { spec: Number(target.id) }, words: there.chain ? ctx.v2.t('cloud.word.chain', { chain: there.chain }) : ctx.v2.t('cloud.word.spec', { spec: target.id }) }
}

interface NamedMission { id: string; ref: Ref; title: string; there: MissionElsewhere | null; computer: string; lastSeenAt: string | null; /** That computer is not in the account any more. */ left: boolean; /** Nor is this one: nobody else hears of it. */ apart: boolean }
/** A mission, and the computer that has it when it is not this one. */
async function missionNamed(ctx: V2CallContext, args: Args): Promise<NamedMission> {
  // Put out of the account there is nobody to ask: the mission goes on here as it was last seen.
  const { computers, left, putOut } = await cloudView(ctx).then((cloud) => (cloud.putOut ? cloud : signedIn(ctx)))
  const { id, ref } = ctx.v2.target(args, 'mission'), { title, elsewhere } = asRecord(asRecord(await apiCall(ctx, 'GET', `/agent/conversations/${enc(id)}`)).conversation)
  const there = elsewhere ? elsewhere as MissionElsewhere : null
  return { id, ref, title: typeof title === 'string' && title.trim() ? `“${inLine(title, 80)}”` : ref, there, computer: inLine(there?.name ?? '', 80) || ctx.v2.t('core.refused.another_computer'), lastSeenAt: computers.find((item) => item.id === there?.computerId)?.lastSeenAt ?? null, left: !!there && left.includes(there.computerId), apart: putOut === true && !!there && !there.coming }
}

/** What this call told the person that comes with a mission: `ctx.v2` is made for each one. */
const toldOf = new WeakMap<object, ToldToCome[]>()
/** Nothing comes to this computer that the preview did not name: when there is more, nothing is taken and the person is asked with it. */
async function bringHere(ctx: V2CallContext, route: string, body: Row): Promise<void> {
  try { await send(ctx, 'POST', route, body) } catch (error) {
    throw error instanceof McpApiError && asRecord(error.data).error === 'more_comes' ? new PreviewOutdated() : error
  }
}

// ── The two computers that recognise each other ─────────────────────────────

const LETTERS = ['confirm', 'approve', 'compare']
interface Peer { id: string; name: string; letters?: string; phone?: true }
/** The one this call is about, and the letters this computer sees for it: for the person's eyes only. */
async function peer(ctx: V2CallContext, args: Args, op: string): Promise<Peer> {
  const cloud = await cloudView(ctx)
  if (op === 'confirm' && cloud.session !== 'waiting') throw cloud.session === 'out' ? no(ctx, 'signed_out') : new V2ToolError('conflict', ctx.v2.t('cloud.error.already_in'))
  if (op !== 'confirm' && cloud.session !== 'in') throw no(ctx, cloud.session === 'out' ? 'signed_out' : 'waiting')
  const all: readonly Peer[] = op === 'confirm' ? cloud.approvers : op === 'approve' ? cloud.computers.filter((item) => item.state === 'pending') : notCompared(cloud).map((item) => ({ ...item, letters: item.compare }))
  const { id, name, letters, phone } = named(ctx, all, optionsOf(args).computer, 'options.computer', 'computer')
  return { id, name: strangerName(name, id), letters, ...(phone && { phone }) }
}
/** In the account already, let in by another one: nobody looked at its letters here. */
const notCompared = (cloud: CloudView): CloudView['computers'] => cloud.computers.filter((item) => item.state === 'approved' && !item.here && !item.compared)
function lettersOf(ctx: V2CallContext, args: Args, op: string, { name: computer, phone }: Peer): string {
  const letters = text(optionsOf(args).letters)
  if (!letters) throw new V2ToolError('invalid_input', ctx.v2.t(phone ? 'cloud.letters.phone' : op === 'approve' ? 'cloud.letters.approve' : 'cloud.letters.confirm', { computer }))
  return letters
}
/** What changing the keys leaves without the profiles, in this call's own words: who may have an earlier Specrails, and whose letters nobody compared here. */
/** The phones paired directly with this computer, which is another way in: removing one from the account does not end it, and nobody knows which is the same one. Null: this computer did not say. */
async function pairedHere(ctx: V2CallContext): Promise<PairedPhone[] | null> {
  try {
    const { devices } = asRecord(await apiCall(ctx, 'GET', '/mobile/devices'))
    return Array.isArray(devices) ? devices.map(asRecord).filter(({ id, revoked }) => typeof id === 'string' && revoked !== true).map(pairedPhone) : null
  } catch { return null }
}
/** Each one told from the others: by its name, as a quotation, and by when it was last here. */
const pairedNames = (ctx: V2CallContext, paired: readonly PairedPhone[]): string => [...paired.slice(0, 10).map((phone) => pairedName(ctx, phone)), ...(paired.length > 10 ? [`+${paired.length - 10}`] : [])].join(', ')
/** What the person is told of that before a phone is removed. */
async function stillPaired(ctx: V2CallContext): Promise<string> {
  const paired = await pairedHere(ctx), { t } = ctx.v2
  return ` ${t('cloud.effect.paired')}${!paired ? ` ${t('cloud.effect.paired_unknown')}` : paired.length ? ` ${t('cloud.effect.paired_here', { phones: pairedNames(ctx, paired) })}` : ''}`
}
/** The account to delete, once the person has typed its name: whoever only says yes has not looked at which one it is. */
async function accountToDelete(ctx: V2CallContext): Promise<{ cloud: CloudView; account: string }> {
  const cloud = await signedIn(ctx)
  if (!cloud.account?.canDelete) throw no(ctx, 'account_unsupported')
  return { cloud, account: cloud.account.name }
}
function accountTyped(ctx: V2CallContext, args: Args, account: string): string {
  const typed = text(optionsOf(args).account)
  if (!typed) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.account.missing', { account: inLine(account, 80) }))
  if (!isAccountNamed(typed, account)) throw no(ctx, 'name_differs')
  return typed
}
function leftOut(ctx: V2CallContext, { keys }: CloudView, gone?: string): string {
  const some = (key: string, who: ReadonlyArray<{ id: string; name: string }> = []): string => { const those = who.filter((item) => item.id !== gone); return those.length ? ` ${ctx.v2.t(`cloud.effect.${key}`, { computers: names(those) })}` : '' }
  return some('stops', keys?.stops) + some('without', keys?.without)
}

// ── Decision points ─────────────────────────────────────────────────────────

const optionId = (id: string): string => id.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60)
async function point(ctx: V2CallContext, args: Args): Promise<ChoicePoint | null> {
  const op = begin(ctx, args), options = optionsOf(args), t = ctx.v2.t
  const { action: _action, options: _options, confirm: _confirm, dryRun: _dryRun, ...rest } = args
  const again = (extra: Row): Choice['call'] => call({ ...options, ...extra }, rest)
  const toProfile = (item: ProfileView): Choice => ({ id: optionId(item.id), label: cloudName(item.name, item.id), call: again({ profile: item.id }) })
  if (op === 'use') {
    const cloud = await signedIn(ctx)
    return { question: t('cloud.ask.use'), choices: [
      { id: 'all', label: t('cloud.offer.use.all'), effect: t('cloud.choice.use.all'), call: again({ profile: 'all' }) },
      { id: 'local', label: t('cloud.offer.use.local'), effect: t('cloud.choice.use.local'), call: again({ profile: 'local' }) },
      ...cloud.profiles.map(toProfile),
    ] }
  }
  if (op === 'share') {
    const row = ownProject(ctx, args), cloud = await signedIn(ctx)
    // With one profile there is nothing to choose; with none, the call says how to make one.
    return cloud.profiles.length > 1 ? { question: t('cloud.ask.share', { project: row.name }), choices: cloud.profiles.map(toProfile) } : null
  }
  if (op === 'resolve') {
    const cloud = await cloudView(ctx)
    if (!text(options.conflict) && cloud.conflicts.length > 1) return { question: t('cloud.ask.conflict'), choices: cloud.conflicts.slice(0, 10).map((item) => ({ id: optionId(item.id), label: conflictTitle(ctx, item), effect: [inLine(ctx.v2.projects().find((row) => row.id === item.projectId)?.name ?? '', 80), pathOf(item, ' › ')].filter(Boolean).join(' · ') || undefined, call: again({ conflict: item.id }) })) }
    if (!cloud.conflicts.length) return null
    const item = conflictOf(ctx, cloud, args), side = (value: unknown, max: number): string => quoted(clip(neutralize(inLines(value) || t('cloud.word.nothing')), max))
    // Without the account what is chosen is only written here.
    const where = cloud.session === 'in' ? '' : '_here'
    return {
      question: t(item.canChoose ? 'cloud.ask.resolve' : 'cloud.ask.read_only', { what: conflictTitle(ctx, item), where: item.path.length ? ` (${pathOf(item, ' › ')})` : '', kept: side(item.kept, 600), keptFrom: from(ctx, item.inForce), other: side(otherOf(item), item.canChoose ? 600 : READ_MAX), otherFrom: from(ctx, item.inForce === 'here' ? 'cloud' : 'here') }),
      choices: !item.canChoose ? [{ id: 'in-force', label: t('cloud.offer.conflict.close'), effect: t('cloud.choice.conflict.close'), call: again({ conflict: item.id, keep: 'in-force' }) }] : [
        { id: 'in-force', label: t('cloud.offer.conflict.in_force'), effect: t('cloud.choice.conflict.in_force'), call: again({ conflict: item.id, keep: 'in-force' }) },
        { id: 'other', label: t(`cloud.offer.conflict.other${where}`), effect: t(`cloud.choice.conflict.other${where}`), call: again({ conflict: item.id, keep: 'other' }) },
      ],
    }
  }
  // The letters are typed by the person, in the client's own form when it has one: then the agent never holds them.
  if (LETTERS.includes(op) && ctx.sessionState.elicitation?.() === true && readChoicesInClient(ctx.desktopDb)) {
    const { id, name, letters, phone } = await peer(ctx, args, op)
    return { question: t(phone ? 'cloud.ask.letters_phone' : 'cloud.ask.letters', { computer: name }), choices: [], other: { call: again({ computer: id }), field: 'options.letters', title: t('cloud.letters.field', { computer: name }) }, ...(letters ? { forPerson: t('cloud.letters.here', { letters, computer: name }) } : {}) }
  }
  // So is the name of the account that is deleted. What goes with it is said in the dialog that comes next.
  if (op === 'delete_account' && ctx.sessionState.elicitation?.() === true && readChoicesInClient(ctx.desktopDb)) {
    const account = inLine((await accountToDelete(ctx)).account, 80)
    return { question: t('cloud.ask.account', { account }), choices: [], other: { call: again({}), field: 'options.account', title: t('cloud.account.field') } }
  }
  return null
}

// ── What is shown ───────────────────────────────────────────────────────────

/** Line by line: neither text of a clash can pass for the question it is in, nor for the other one. */
const quoted = (said: string): string => said.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => `> ${line}`).join('\n')
/** What can only be read is read here: closing it is the end of it. */
const READ_MAX = 8_000
/** As text, not as code: the person reads it to choose. */
function inLines(value: unknown): string {
  if (value === null || typeof value !== 'object') return String(value ?? '')
  return Object.entries(value).flatMap(([name, inside]) => {
    const said = inLines(inside), label = Array.isArray(value) ? '-' : `${name}:`
    return !said ? [] : [said.includes('\n') ? `${label}\n${said.replace(/^/gm, '  ')}` : `${label} ${said}`]
  }).join('\n')
}
/** The state of a Spec gave way with everything that goes with it. */
const otherOf = (item: ConflictView): unknown => item.together ?? item.other
const pathOf = (item: ConflictView, by: string): string => inLine(item.path.join(by), 160)
const from = (ctx: V2CallContext, side: ConflictView['inForce']): string => ctx.v2.t(side === 'here' ? 'cloud.word.from_here' : 'cloud.word.from_other')
const titled = (name: string, title: string | undefined): string => title ? `${name} «${inLine(title.replace(/[«»]/g, ''), 80)}»` : name
function conflictTitle(ctx: V2CallContext, { about }: Pick<ConflictView, 'about'>): string {
  return titled(about.kind === 'spec' ? ctx.v2.t('cloud.word.spec', { spec: about.key ?? '' }) : about.kind === 'chain' ? ctx.v2.t('cloud.word.chain', { chain: about.key ?? '' }) : ctx.v2.t(`cloud.word.${about.kind}`), about.title)
}
function conflictOf(ctx: V2CallContext, cloud: CloudView, args: Args): ConflictView {
  const id = text(optionsOf(args).conflict), found = id ? cloud.conflicts.find((item) => item.id === id) : cloud.conflicts.length === 1 ? cloud.conflicts[0] : undefined
  if (found) return found
  if (!cloud.conflicts.length) throw new V2ToolError('not_found', ctx.v2.t('cloud.error.no_conflict'))
  throw new V2ToolError(id ? 'not_found' : 'invalid_input', ctx.v2.t(id ? 'cloud.error.unknown' : 'cloud.error.which', { field: 'options.conflict', value: clip(id ?? '', 80) }), { choices: cloud.conflicts.map((item) => ({ id: item.id, name: conflictTitle(ctx, item) })) })
}
/** Where a profile is, as one sentence. */
function standing(ctx: V2CallContext, { sync }: ProfileView): string {
  const t = ctx.v2.t
  if (sync.problem) {
    const said = inLine(sync.problem.detail ?? '', 200), at = said.lastIndexOf(': '), detail = sync.problem.code === 'server' && CODE.test(said.slice(at < 0 ? 0 : at + 2)) ? said.slice(0, Math.max(at, 0)) : said
    return t(`cloud.problem.${sync.problem.code}`, { detail: detail ? ` (${detail})` : '' })
  }
  return [t(`cloud.sync.${sync.state}`, { pending: sync.pending }), ...(sync.unopened ? [t(sync.unopened.known ? 'cloud.sync.unopened_known' : 'cloud.sync.unopened', sync.unopened)] : [])].join(' ')
}
/** How many things a notice names one by one: how many more there are, it says. */
const NAMED = 5
function noticeText(ctx: V2CallContext, notice: CloudNotice): string {
  const t = ctx.v2.t
  if (notice.code === 'renumbered') return t(notice.kind === 'spec' ? 'cloud.notice.renumbered_spec' : 'cloud.notice.renumbered_chain', { from: notice.from, to: notice.to })
  if (notice.code === 'removed') return notice.computer ? t('cloud.notice.removed_by', { computer: cloudName(notice.computer, '?') }) : t('cloud.notice.removed')
  if (notice.code === 'settings') return t('cloud.notice.settings', { item: t(`cloud.word.${notice.kind}`), names: inLine(notice.names.join(', '), 200) })
  if (notice.code === 'not_cloned') return t('cloud.notice.not_cloned', { names: inLine(notice.names.join(', '), 200) })
  if (notice.code === 'unchained') return t('cloud.notice.unchained', { spec: notice.spec, chain: notice.chain })
  if (notice.code === 'not_opened') return t('cloud.notice.not_opened', { project: cloudName(notice.name, '?'), why: whyNot(ctx, notice.why, notice.detail) })
  if (notice.code === 'missions_out') return t(notice.why === 'full' ? 'cloud.notice.missions_full' : 'cloud.notice.mission_too_large', { name: cloudName(notice.name, '?') })
  if (notice.code === 'travels_more') return t('cloud.notice.travels_more')
  if (notice.code === 'unusable' || notice.code === 'unopened') {
    const names = notice.items.slice(0, NAMED).map((about) => conflictTitle(ctx, { about })).join(', '), more = notice.items.length - NAMED, items = more > 0 ? t('cloud.notice.and_more', { names, more }) : names
    if (notice.code === 'unopened') return t(items ? 'cloud.notice.unopened' : 'cloud.notice.unopened_new', { profile: cloudName(notice.name, '?'), items, count: notice.count })
    return notice.computer ? t('cloud.notice.unusable_by', { computer: cloudName(notice.computer, '?'), items }) : t('cloud.notice.unusable', { items })
  }
  if (notice.code === 'order') return t('cloud.notice.order', { computer: cloudName(notice.computer, '?'), what: orderWords(ctx, { kind: notice.kind, item: notice.about, title: notice.title }, titled) })
  return t(notice.kept ? 'cloud.notice.taken_kept' : 'cloud.notice.taken', { kept: notice.kept ?? 0, computer: cloudName(notice.computer, '?'), item: 'chain' in notice.item ? t('cloud.word.chain', { chain: notice.item.chain }) : t('cloud.word.spec', { spec: notice.item.spec }) })
}

const LISTED = [
  '/data/account', '/data/computers/*/name', '/data/notTrusted/*/name', '/data/letInBy/*/name', '/data/profiles/*/name', '/data/profiles/*/standing', '/data/projects/*/profile', '/data/notOpened/*/name', '/data/notOpened/*/profile', '/data/notOpened/*/remote',
  '/data/builds/*/computer', '/data/builds/*/step', '/data/computers/*/version', '/data/orders/*/to', '/data/orders/*/what', '/data/orders/*/says', '/data/orders/*/why', '/data/conflicts/*/about', '/data/conflicts/*/path', '/data/conflicts/*/inForce/value', '/data/conflicts/*/other/value', '/data/recent/*/text', '/data/opening/*/reason', '/data/opening/*/name',
  '/data/openingProfile/profile', '/data/openingProfile/projects/*/name', '/data/openingProfile/projects/*/reason', '/summary',
]
/** A project of the cloud that could not be opened, in words. */
const whyNot = (ctx: V2CallContext, why: CloudErrorCode, detail: string): string => reasonOf(ctx, new McpApiError(why, 409, { error: why, detail }))
const isOpened = (item: OpeningItem): boolean => item.state === 'opened'
function openingWords(ctx: V2CallContext, cloud: CloudView, { profileId, running, items }: OpeningView): string {
  const left = items.filter((item) => !isOpened(item)), params = { profile: profileName(cloud, profileId), done: items.length - left.length, total: items.length, projects: names(left) }
  return ctx.v2.t(running ? 'cloud.summary.opening' : left.length ? 'cloud.summary.opening_left' : 'cloud.summary.opening_done', params)
}
/** What this computer and another one can ask of each other, and what it tells a phone. */
function between(ctx: V2CallContext, { orders: { ready, from } }: CloudView, item: CloudView['computers'][number]): Row {
  if (item.here || item.state !== 'approved') return {}
  const why = whyNotAsked(item)
  // A phone asks, and nothing is asked of it.
  return { ...(item.there ? { version: inLine(item.there.app, 40) } : {}), ...(item.notices ? { notices: { ...item.notices, ...(item.notices.last ? { last: { ...item.notices.last, at: minute(item.notices.last.at) } } : {}) } } : {}), ...(from.includes(item.id) ? { mayAskThisOne: true } : {}), ...(ready && !item.phone ? why ? { cannotBeAsked: ctx.v2.t(`cloud.order.where.${why}`) } : { canBeAsked: true } : {}) }
}
/** What the computer that builds it lets be decided from here (op order). */
function canAsk(asks: SpecAsks | undefined): Row {
  if (!asks) return {}
  return { canAsk: [...(asks.build ? ['spec.stop'] : []), ...(asks.changes?.length ? ['spec.answer'] : []), ...(asks.delivery ? ['spec.deliver'] : [])], ...(asks.changes?.length ? { amendments: asks.changes.map((item) => item.id) } : {}), ...(asks.delivery?.findings?.length ? { blocking: asks.delivery.findings } : {}) }
}
/** `entered`: with the recovery code, just now. Nobody has looked at its letters on another computer. */
function shown(ctx: V2CallContext, cloud: CloudView, entered = false): ReturnType<typeof result> {
  const { t } = ctx.v2, detail = ctx.v2.view === 'detail'
  const slugs = new Map(ctx.v2.projects().map((row) => [row.id, row.slug]))
  const projectRef = (id: string | null): Ref | null => { const slug = id && slugs.get(id); return slug ? formatRef('project', slug) : null }
  const itemRef = (projectId: string, item: Row): Ref | null => { const slug = slugs.get(projectId); return slug ? 'chain' in item ? formatRef('chain', String(item.chain), slug) : formatRef('spec', Number(item.spec), slug) : null }
  const more: Record<string, number> = {}
  /** Only what there is, and no more of it than the answer holds: `more` says how many were left out. */
  const some = <T>(name: string, rows: readonly T[], view: (row: T) => Row, max: number): Row => { if (rows.length > max) more[name] = rows.length - max; return rows.length ? { [name]: rows.slice(0, max).map(view) } : {} }
  const value = (of: unknown): unknown => typeof of === 'string' ? clip(neutralize(of), detail ? 2_000 : 200) : detail ? clipDeep(of, 1_000, 20) : clipDeep(of, 120, 5)
  const opening = openingNow().filter((item) => !cloud.projects.some((project) => project.id === item.id && project.projectId))
  const otherKey = cloud.untrusted.filter((item) => item.why === 'other_key'), here = cloud.projects.filter((item) => item.projectId), away = cloud.projects.filter((item) => !item.projectId), pending = cloud.computers.filter((item) => item.state === 'pending')
  const data: Row = {
    enabled: true, session: cloud.session, ...(cloud.account ? { account: inLine(cloud.account.name, 80) } : {}), ...(cloud.signInError ? { signInError: cloud.signInError } : {}),
    ...(cloud.session === 'in' ? { active: cloud.active } : {}),
    ...some('computers', cloud.computers, (item) => ({ id: item.id, name: cloudName(item.name, item.id), ...(item.phone ? { phone: true } : {}), ...(item.here ? { here: true } : {}), ...(item.state === 'pending' ? { waiting: true } : {}), ...(notCompared(cloud).includes(item) ? { lettersNotCompared: true } : {}), lastSeen: minute(item.lastSeenAt), ...between(ctx, cloud, item) }), 20),
    ...some('notTrusted', cloud.untrusted, (item) => ({ id: item.id, name: cloudName(item.name, item.id), why: t(`cloud.not_trusted.${item.why}`) }), 5),
    ...some('letInBy', cloud.approvers, (item) => ({ id: item.id, name: cloudName(item.name, item.id), ...(item.confirmed ? { confirmed: true } : {}) }), 20),
    ...(cloud.session === 'out' ? {} : { recoveryCode: cloud.recovery.exists }),
    ...some('profiles', cloud.profiles, (item) => ({ id: item.id, name: cloudName(item.name, item.id), sync: item.sync.state, standing: standing(ctx, item), ...(detail ? { at: minute(item.sync.at) } : {}) }), 20),
    ...some('projects', here, (item) => ({ project: projectRef(item.projectId), profile: profileName(cloud, item.profileId), cloudProject: item.id }), detail ? 100 : 25),
    ...some('notOpened', away, (item) => ({ cloudProject: item.id, name: cloudName(item.name, item.id), profile: profileName(cloud, item.profileId), ...(item.remote ? { remote: inLine(item.remote, 200) } : {}) }), detail ? 50 : 10),
    ...some('opening', opening, (item) => ({ cloudProject: item.id, name: item.name, destination: item.destination, status: item.failedAt === undefined ? 'running' : 'failed', ...(item.failedAt !== undefined ? { reason: reasonOf(ctx, item.error) } : {}) }), 10),
    // The ones that are done are only counted: they are in `projects`.
    ...(cloud.opening ? { openingProfile: {
      profile: profileName(cloud, cloud.opening.profileId), folder: cloud.opening.folder, status: cloud.opening.running ? 'running' : 'ended', opened: cloud.opening.items.filter(isOpened).length,
      ...some('projects', cloud.opening.items.filter((item) => !isOpened(item)), (item) => ({ cloudProject: item.id, name: cloudName(item.name, item.id), state: item.state, ...(item.why ? { reason: whyNot(ctx, item.why, item.detail ?? '') } : item.candidates?.length ? { reason: t('cloud.error.in_doubt', { projects: candidatesOf(item) }) } : {}) }), detail ? 50 : 10),
    } } : {}),
    ...some('builds', cloud.builds, (item) => ({ ref: itemRef(item.projectId, item.item as Row), computer: cloudName(item.computer.name, item.computer.id), ...(item.computer.here ? { here: true } : { lastSeen: minute(item.computer.lastSeenAt), ...progressLine({ progress: item.progress, ...goneSince(ctx, item.computer.lastSeenAt) }), ...canAsk(item.progress?.asks) }) }), detail ? 50 : 15),
    ...some('orders', cloud.orders.sent, (item) => orders.shown(ctx, item), detail ? 20 : 5),
    ...some('conflicts', cloud.conflicts, (item) => ({ id: item.id, about: conflictTitle(ctx, item), project: projectRef(item.projectId), path: pathOf(item, '.'), at: minute(item.at), inForce: { from: from(ctx, item.inForce), value: value(item.kept) }, ...(item.canChoose ? {} : { onlyRead: true }), other: { from: from(ctx, item.inForce === 'here' ? 'cloud' : 'here'), value: value(otherOf(item)) } }), detail ? 20 : 4),
    ...some('recent', cloud.recent, (item) => ({ at: minute(item.at), project: projectRef(item.projectId), text: noticeText(ctx, item) }), detail ? 20 : 4),
    ...(Object.keys(more).length ? { more } : {}),
  }
  const account = inLine(cloud.account?.name ?? '', 80), strangers = (all: ReadonlyArray<{ id: string; name: string }>): string => all.map((item) => strangerName(item.name, item.id)).join(', ')
  const keyless = cloud.profiles.some((item) => item.sync.problem?.code === 'waiting_key'), compare = entered || keyless ? notCompared(cloud).filter((item) => !item.phone) : []
  const clashes = cloud.conflicts.length ? [t('cloud.summary.conflicts', { count: cloud.conflicts.length })] : []
  const summary = cloud.session === 'out' ? [t('cloud.summary.out'), ...(cloud.signInError ? [t(`cloud.sign_in.${cloud.signInError}`)] : []), ...(cloud.putOut && cloud.signInError !== 'signed_out' ? [t('cloud.sign_in.still_here')] : []), ...clashes]
    : cloud.session === 'waiting' ? [t(cloud.approvers.length ? 'cloud.summary.waiting' : cloud.recovery.exists ? 'cloud.summary.waiting_nobody' : 'cloud.summary.waiting_no_code', { account, computers: cloud.approvers.map((item) => strangerName(item.name, item.id)).join(', ') }), ...clashes]
    : [t('cloud.summary.in', { account, profiles: cloud.profiles.map((item) => cloudName(item.name, item.id)).join(', ') || '—', here: here.length, away: away.length }),
      ...(cloud.profiles.length ? [] : [t('cloud.summary.start')]), ...(cloud.opening ? [openingWords(ctx, cloud, cloud.opening)] : []),
      ...clashes, ...(otherKey.length ? [t('cloud.summary.other_key', { computers: otherKey.map((item) => strangerName(item.name, item.id)).join(', ') })] : []), ...(pending.length ? [t('cloud.summary.pending', { computers: strangers(pending) })] : []),
      ...(compare.length ? [t('cloud.summary.compare', { computers: strangers(compare) })] : []), ...(cloud.keys?.kept.length ? [t('cloud.summary.kept', { computers: strangers(cloud.keys.kept) })] : []), ...(cloud.recovery.renew ? [t('cloud.summary.renew')] : [])]
  return result(data, { summary: summary.join(' '), untrusted: untrusted(...LISTED.filter((pointer) => pointer === '/summary' || Object.hasOwn(data, pointer.split('/')[2]!))) })
}

// ── Waiting for the other computer, the browser or a clone ──────────────────

/** What has to move for a call that waits to answer: who is in, and what is open here. How far a round got is not it. */
const stage = (cloud: CloudView): string => JSON.stringify([cloud.session, cloud.signInError ?? null, cloud.computers.map((item) => [item.id, item.state]), cloud.approvers.map((item) => [item.id, item.confirmed]), cloud.projects.map((item) => [item.id, item.projectId]),
  // Of a profile that is being opened whole, each project that is done. Which one it is with now is not it.
  cloud.opening && [cloud.opening.running, cloud.opening.items.map((item) => item.state === 'waiting' || item.state === 'opening' ? null : item.state)]])

async function listed(ctx: V2CallContext, args: Args): Promise<ReturnType<typeof result>> {
  if (!isCloudProfilesEnabled()) return result({ enabled: false }, { summary: ctx.v2.t('cloud.error.disabled', { detail: '' }) })
  const ms = waitMsOf(optionsOf(args), 0, WAIT_MAX_MS)
  let moved: (() => void) | undefined, last: CloudView | undefined
  const stop = ms > 0 && ctx.eventBus?.onMessage ? ctx.eventBus.onMessage((message) => { if (message.type === 'desktop.cloud') { last = message.cloud; moved?.() } }) : undefined
  let timer: NodeJS.Timeout | undefined
  try {
    const cloud = (await send(ctx, 'GET', '')).cloud
    if (!cloud?.enabled) return result({ enabled: false }, { summary: ctx.v2.t('cloud.error.disabled', { detail: '' }) })
    const running = openingNow().filter((item) => item.failedAt === undefined)
    if (!stop || !(cloud.session !== 'in' || cloud.computers.some((item) => item.state === 'pending') || running.length || cloud.opening?.running)) return shown(ctx, cloud)
    const before = stage(cloud), different = (): boolean => last !== undefined && stage(last) !== before
    if (!different()) await Promise.race([
      new Promise<void>((resolve) => { moved = () => { if (different()) resolve() }; timer = setTimeout(resolve, ms); ctx.signal?.addEventListener('abort', () => resolve(), { once: true }) }),
      ...running.map((item) => item.settled),
    ])
    return shown(ctx, (await send(ctx, 'GET', '')).cloud)
  } finally { clearTimeout(timer); stop?.() }
}

/** A clone can outlast any client's call: it goes on in this process, and the list says how it is going. */
interface Opening { id: string; name: string; destination: string; error?: unknown; failedAt?: number; projectId?: string; settled: Promise<void> }
const openings = new Map<string, Opening>()
/** One that failed is told for a while, to every client that may be waiting for it, and then forgotten. */
const FAILED_KEPT_MS = 10 * 60_000
function openingNow(): Opening[] {
  for (const [id, { failedAt }] of openings) if (failedAt !== undefined && Date.now() - failedAt > FAILED_KEPT_MS) openings.delete(id)
  return [...openings.values()]
}
const CLONE_TIMEOUT_MS = 310_000
function clone(ctx: V2CallContext, project: CloudProjectView, destination: string): Opening {
  const running = openings.get(project.id)
  if (running && running.failedAt === undefined) return running
  const opening: Opening = { id: project.id, name: cloudName(project.name, project.id), destination, settled: Promise.resolve() }
  openings.set(project.id, opening)
  const background = { ...ctx, signal: undefined } as V2CallContext
  opening.settled = apiCall(background, 'POST', `/cloud/projects/${encodeURIComponent(project.id)}/open`, { destination }, { timeoutMs: CLONE_TIMEOUT_MS })
    .then((body) => { opening.projectId = String(asRecord(body).projectId ?? ''); openings.delete(project.id) }, (error: unknown) => { opening.error = error; opening.failedAt = Date.now() })
  return opening
}
const reasonOf = (ctx: V2CallContext, error: unknown): string => { const said = refusal(ctx, error); return inLine(said instanceof Error ? said.message : String(said), 300) }

// ── The recovery code: only ever in a file ──────────────────────────────────

function fileOf(ctx: V2CallContext, args: Args, key: 'cloud.error.file_create' | 'cloud.error.file_use'): string {
  const file = text(optionsOf(args).file)
  if (!file || !path.isAbsolute(file)) throw new V2ToolError('invalid_input', ctx.v2.t(key))
  return path.normalize(file)
}
/** Refused before anything is asked of the person: an existing file is never written over, not even an empty one. */
async function freeFile(ctx: V2CallContext, args: Args): Promise<string> {
  const file = fileOf(ctx, args, 'cloud.error.file_create')
  if (await fs.lstat(file).then(() => true, () => false)) throw new V2ToolError('conflict', ctx.v2.t('cloud.error.file_exists', { path: file }))
  if (!(await fs.stat(path.dirname(file)).then((found) => found.isDirectory(), () => false))) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.file_folder', { path: path.dirname(file) }))
  const root = await sharedRoot(ctx, path.dirname(file))
  if (root) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.file_repository', { path: file, root }))
  return file
}
const realOf = (folder: string): Promise<string> => fs.realpath(folder).catch(() => folder)
/** The project or the repository a folder is in, whatever links lead to it: what is written there is read by whoever works in it, and may be published. */
async function sharedRoot(ctx: V2CallContext, folder: string): Promise<string | null> {
  const real = await realOf(folder), home = await realOf(os.homedir())
  for (const row of ctx.v2.projects()) {
    const inside = path.relative(await realOf(row.path), real)
    if (inside !== '..' && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside)) return row.path
  }
  // A home that is itself a repository keeps settings, not work: everything of the person is inside it.
  for (let at = real; at !== path.dirname(at); at = path.dirname(at)) if (at !== home && await fs.lstat(path.join(at, '.git')).then(() => true, () => false)) return at
  return null
}
async function writeRecovery(ctx: V2CallContext, args: Args): Promise<{ file: string; cloud: CloudView }> {
  const file = await freeFile(ctx, args)
  // The file first: a code that could not be kept would have replaced the one the person has.
  const handle = await fs.open(file, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => { throw new V2ToolError(error.code === 'EEXIST' ? 'conflict' : 'invalid_input', error.code === 'EEXIST' ? ctx.v2.t('cloud.error.file_exists', { path: file }) : ctx.v2.t('cloud.error.file_write', { path: file, reason: error.code ?? '' })) })
  let made = false
  try {
    const { code, cloud } = await send(ctx, 'POST', '/recovery')
    if (typeof code !== 'string' || !code) throw new V2ToolError('internal', ctx.v2.t('cloud.error.server', { detail: '' }))
    made = true
    await handle.writeFile(`${ctx.v2.t('cloud.recovery_file', { account: neutralize(cloud.account?.name ?? '') })}\n\n${code}\n`)
    await handle.sync()
    await handle.close()
    // Until this is said there is no code, and asking again gives the same one. So a caller that has gone does not stop it, and when it cannot be said the file is still good.
    await send({ ...ctx, signal: undefined } as V2CallContext, 'POST', '/recovery/kept', { code }).catch(() => undefined)
    return { file, cloud }
  } catch (error) {
    await handle.close().catch(() => undefined)
    await fs.unlink(file).catch(() => undefined)
    throw made ? new V2ToolError('internal', ctx.v2.t('cloud.error.file_lost', { path: file })) : error
  }
}
async function readRecovery(ctx: V2CallContext, args: Args): Promise<string> {
  const file = fileOf(ctx, args, 'cloud.error.file_use')
  const found = await fs.stat(file).catch(() => null)
  if (!found?.isFile()) throw new V2ToolError('not_found', ctx.v2.t('cloud.error.file_missing', { path: file }))
  // Nothing of the file is ever repeated: it may not be the one the person meant.
  const lines = found.size <= 4_096 ? (await fs.readFile(file, 'utf8').catch(() => '')).split(/\r?\n/) : []
  const code = lines.map((line) => line.trim()).find((line) => /^[A-Za-z0-9 -]+$/.test(line) && line.replace(/[ -]/g, '').length === 32)
  if (!code) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.file_no_code', { path: file }))
  return code
}

// ── Previews ────────────────────────────────────────────────────────────────

/** Whether signing out now would leave the profiles closed to everybody. Not known without a connection since the start: then there are no computers at all. */
const onlyKey = (cloud: CloudView): boolean => cloud.session === 'in' && cloud.profiles.length > 0 && !cloud.recovery.exists && cloud.computers.length > 0 && !cloud.computers.some((item) => !item.here && item.state === 'approved')

async function preview(ctx: V2CallContext, args: Args): Promise<PreviewInput> {
  const op = begin(ctx, args), t = ctx.v2.t, options = optionsOf(args)
  // The yes is for what was said: its names are in the version, less what follows the language or the clock.
  const said = (key: string, params: Record<string, string | number>, version: unknown, refs: Ref[] = []): PreviewInput => ({ effect: t(`cloud.effect.${key}`, params), refs, version: tag([key, version, { ...params, item: undefined, seen: undefined }]) })
  if (op === 'share') {
    const row = ownProject(ctx, args), cloud = await signedIn(ctx), into = profile(ctx, cloud, args, true)
    if (cloud.projects.some((item) => item.projectId === row.id)) throw no(ctx, 'already_shared')
    return said('share', { project: row.name, profile: cloudName(into.name, into.id) }, [row.id, into.id], [formatRef('project', row.slug)])
  }
  if (op === 'open') {
    const cloud = await signedIn(ctx), project = toOpen(ctx, cloud, args), how = openFrom(ctx, args, project)
    const params = { project: cloudName(project.name, project.id), profile: profileName(cloud, project.profileId) }
    if ('row' in how) return said('open_project', { ...params, own: how.row.name }, [project.id, how.row.id], [formatRef('project', how.row.slug)])
    return said('path' in how ? 'open_path' : 'open_clone', { ...params, path: 'path' in how ? how.path : how.destination }, [project.id, how])
  }
  if (op === 'open_all') {
    const { which, plan } = await wholeProfile(ctx, args), of = (how: OpeningPlan['items'][number]['how']) => plan.items.filter((item) => item.how === how), { doubts, byHand } = forPerson(plan)
    const also = (key: string, items: OpeningPlan['items'], projects = names(items)): string[] => items.length ? [t(`cloud.effect.${key}`, { count: items.length, projects, folder: plan.folder })] : []
    return { effect: [t('cloud.effect.open_all', { profile: cloudName(which.name, which.id) }), ...also('open_all_clone', of('clone')), ...also('open_all_link', of('link')), ...also('open_all_doubt', doubts, withCandidates(doubts)), ...also('open_all_manual', byHand)].join(' '), refs: [], version: tag([op, which.id, plan]) }
  }
  if (op === 'leave') {
    const { row, project } = sharedProject(ctx, await signedIn(ctx), args)
    return said('leave', { project: row.name }, project.id, [formatRef('project', row.slug)])
  }
  if (op === 'remove') {
    const project = cloudProject(ctx, await signedIn(ctx), args)
    return said(project.projectId ? 'remove' : 'remove_not_here', { project: cloudName(project.name, project.id) }, [project.id, project.projectId])
  }
  if (op === 'delete') {
    const cloud = await signedIn(ctx), gone = profile(ctx, cloud, args), inside = cloud.projects.filter((item) => item.profileId === gone.id)
    return said('delete', { profile: cloudName(gone.name, gone.id), projects: inside.map((item) => cloudName(item.name, item.id)).slice(0, 10).join(', ') || '—' }, [gone.id, inside.map((item) => [item.id, item.name])])
  }
  if (op === 'delete_account') {
    const { cloud, account } = await accountToDelete(ctx), without = strings(options.without).sort()
    // As with the letters: where no dialog can give the yes, nobody is asked to write anything for nothing.
    if (ctx.sessionState.elicitation?.() === true || text(options.account)) accountTyped(ctx, args, account)
    const { effect, version } = said('delete_account', { account: inLine(account, 80), profiles: names(cloud.profiles.map((item) => ({ id: item.id, name: cloudName(item.name, item.id) }))) || '—', computers: names(cloud.computers.map((item) => ({ id: item.id, name: nameOf(item) }))) }, [cloud.profiles.map((item) => item.id), cloud.computers.map((item) => item.id)])
    return { effect: `${effect}${without.length ? ` ${t('cloud.effect.delete_account_without', { projects: notHere(ctx, without) })}` : ''}`, refs: [], version: tag([version, without]) }
  }
  if (op === 'take_over') {
    const { ref, there, words } = await takenThere(ctx, args)
    return said(there.left ? 'take_over_left' : 'take_over', { computer: there.computer, item: words, seen: there.lastSeenAt ? t('cloud.effect.last_seen', { at: minute(there.lastSeenAt) }) : '' }, [ref, there.id, there.chain ?? null], [ref])
  }
  if (op === 'continue_mission') {
    const { id, ref, title, there, computer, lastSeenAt, left, apart } = await missionNamed(ctx, args), since = there?.workingSince, as = left ? '_left' : ''
    const comes = there && !there.coming ? (await send(ctx, 'GET', `/missions/${enc(id)}/continue`)).comes as ComesWithMission[] : []
    toldOf.set(ctx.v2, comes.map(({ spec, chain }) => ({ spec, ...(chain && { chain: chain.id }) })))
    const along = comes.map(({ spec, title: name, chain }) => t(`cloud.effect.mission_${chain ? 'chain' : 'spec'}${as}`, { computer, spec: titled(t('cloud.word.spec', { spec }), name), chain: chain ? titled(t('cloud.word.chain', { chain: chain.id }), chain.name) : '' }))
    // Of one that is not seen nobody knows whether its agent still works: it is asked all the same, with when it was last seen.
    const working = [there?.gone ? goneSince(ctx, lastSeenAt).gone ?? '' : since ? t('cloud.effect.mission_working', { since: minute(since)! }) : '', ...along].join('')
    // A message more there does not void the yes; that its agent started to work, that something else comes with it, or that a third computer has it, does.
    return { ...said(`continue_mission${apart ? '_apart' : as}`, { mission: title, computer, working }, [id, there?.computerId ?? null, !!since, comes.map(({ spec, chain }) => [spec, chain?.id])], [ref]), ...(since || comes.length || apart ? {} : { nothingToAsk: true as const }) }
  }
  if (LETTERS.includes(op)) {
    const who = await peer(ctx, args, op), { id, name, letters, phone } = who
    // Where no dialog can give the yes, the app is said at once: nobody reads letters aloud for nothing.
    if (ctx.sessionState.elicitation?.() === true) lettersOf(ctx, args, op, who)
    const { effect, version } = said(phone ? `${op}_phone` : op, { computer: name }, id), out = phone ? leftOut(ctx, await cloudView(ctx)) : ''
    // The person sees the ones of this computer again; the answer never says whether they match, which is the check itself.
    return { effect: `${effect}${out}`, refs: [], version: tag([version, out]), ...(letters ? { forPerson: t('cloud.letters.here', { letters, computer: name }) } : {}) }
  }
  if (op === 'change_keys') {
    const cloud = await signedIn(ctx), one = text(options.profile) ? profile(ctx, cloud, args) : null, out = leftOut(ctx, cloud)
    if (!cloud.keys) throw no(ctx, 'keys_unsupported')
    const { effect, version } = said(one ? 'change_keys_one' : 'change_keys', one ? { profile: cloudName(one.name, one.id) } : {}, one?.id ?? null)
    return { effect: `${effect}${out}`, refs: [], version: tag([version, out]) }
  }
  if (op === 'go_on_without' || op === 'write_over') {
    const which = waitingProfile(ctx, await signedIn(ctx), args, op)
    return said(op, { profile: cloudName(which.name, which.id), count: which.sync.unopened?.known ?? 0 }, which.id)
  }
  if (op === 'order') return orders.preview(ctx, args)
  if (op === 'start_mission' || op === 'send_mission') return orders.previewMission(ctx, args, op)
  if (op === 'recovery_use') {
    await notInYet(ctx)
    // A file with no code is said before anybody is asked.
    await readRecovery(ctx, args)
    return said('recovery_use', { path: fileOf(ctx, args, 'cloud.error.file_use') }, null)
  }
  if (op === 'remove_computer') {
    const cloud = await signedIn(ctx), gone = otherComputer(ctx, cloud, args)
    if (gone.state === 'pending') return said('refuse_computer', { computer: nameOf(gone) }, [gone.id, gone.state])
    const { effect, version } = said(cloud.keys ? 'remove_computer_keys' : 'remove_computer', { computer: nameOf(gone) }, [gone.id, gone.state]), also = `${cloud.keys && cloud.recovery.exists ? ` ${t('cloud.effect.remove_code')}` : ''}${cloud.keys ? leftOut(ctx, cloud, gone.id) : ''}${gone.phone ? await stillPaired(ctx) : mayHear(cloud) ? ` ${t('cloud.effect.finish_on_phone')}` : ''}`
    return { effect: `${effect}${also}`, refs: [], version: tag([version, also]) }
  }
  if (op === 'recovery_create') {
    const cloud = await signedIn(ctx), file = await freeFile(ctx, args)
    return said(cloud.recovery.exists ? 'recovery_replace' : 'recovery_create', { path: file }, [file, cloud.recovery.exists])
  }
  if (op === 'sign_out') {
    const cloud = await cloudView(ctx), only = onlyKey(cloud)
    // Forcing is only for losing them. The app knows better than this list who can open them: one let in long ago may never have.
    const lost = only || (options.force === true && cloud.session === 'in' && cloud.profiles.length > 0 && !cloud.recovery.exists)
    // What would be lost is said first, and only then may it be forced.
    if (only && options.force !== true) throw onlyKeyRefusal(ctx, cloud)
    return said(lost ? 'sign_out_lost' : 'sign_out', { profiles: cloud.profiles.map((item) => cloudName(item.name, item.id)).join(', ') }, [cloud.session, lost])
  }
  return { version: tag(bindingArgs(args)) }
}
function onlyKeyRefusal(ctx: V2CallContext, cloud: CloudView): V2ToolError {
  return new V2ToolError('conflict', ctx.v2.t('cloud.error.only_key', { detail: ` (${cloud.profiles.map((item) => cloudName(item.name, item.id)).join(', ')})` }), {
    backendCode: 'only_key', next: [...NEXT.only_key!, nextCall('Only if the person, told what is lost, still wants it.', { op: 'sign_out', force: true })],
  })
}
/** The profile that what `op` does is about: with one that needs it and none named, that one. */
function waitingProfile(ctx: V2CallContext, cloud: CloudView, args: Args, op: 'go_on_without' | 'write_over'): ProfileView {
  const needs = cloud.profiles.filter(({ sync }) => op === 'write_over' ? !!sync.unopened?.known : sync.problem?.code === 'waiting_seal')
  if (!needs.length) throw new V2ToolError('conflict', ctx.v2.t(`cloud.error.no_${op}`))
  return named(ctx, needs, optionsOf(args).profile, 'options.profile', 'profile')
}
const nameOf = (computer: CloudView['computers'][number]): string => computer.state === 'pending' ? strangerName(computer.name, computer.id) : cloudName(computer.name, computer.id)
/** A phone that may be taking notices from the computer that goes: one compared here that shows none is of a cloud that never carried them. */
const mayHear = (cloud: CloudView): boolean => cloud.computers.some((item) => item.phone && item.state === 'approved' && (item.notices || !item.compared))
/** The phone that a call about its notices names. */
function phoneNamed(ctx: V2CallContext, cloud: CloudView, args: Args): CloudView['computers'][number] {
  const phones = cloud.computers.filter((item) => item.phone && item.state === 'approved')
  if (!phones.length) throw new V2ToolError('not_found', ctx.v2.t('cloud.error.no_phone'))
  const found = named(ctx, phones, optionsOf(args).computer, 'options.computer', 'computer')
  // One that was not compared is refused with what to do about that.
  if (found.compared && !found.notices) throw new V2ToolError('conflict', ctx.v2.t('cloud.error.no_notices'), { next: [nextCall('Reaches the cloud now.', { op: 'sync' })] })
  return found
}
function otherComputer(ctx: V2CallContext, cloud: CloudView, args: Args): CloudView['computers'][number] {
  const found = named(ctx, cloud.computers, optionsOf(args).computer, 'options.computer', 'computer', false)
  if (found.here) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.this_computer'), { next: [nextCall('Signs this computer out.', { op: 'sign_out' })] })
  return found
}

// ── Doing it ────────────────────────────────────────────────────────────────

const enc = encodeURIComponent
/** Everything is brought first, and it is tried again while others write. */
const KEYS_TIMEOUT_MS = 120_000
async function run(ctx: V2CallContext, args: Args): Promise<unknown> {
  const op = begin(ctx, args), t = ctx.v2.t, options = optionsOf(args)
  const done = (key: string, params: Row, data: Row, meta: { refs?: Record<string, Ref>; warnings?: string[]; untrusted?: string[] } = {}) => result(data, { summary: t(`cloud.done.${key}`, params as Record<string, string | number>), ...meta, untrusted: untrusted('/summary', ...(meta.untrusted ?? [])) })
  const nameGiven = (): string => { const name = text(args.name); if (!name) throw new V2ToolError('invalid_input', t('cloud.error.which', { field: 'name' })); return name }

  if (op === 'list') return listed(ctx, args)
  if (op === 'sync') {
    await cloudView(ctx)
    const { cloud } = await send(ctx, 'POST', '/sync'), behind = cloud.profiles.filter((item) => item.sync.state !== 'synced')
    if (cloud.session !== 'in') return shown(ctx, cloud)
    return done(behind.length ? 'sync_behind' : 'sync', { profiles: behind.map((item) => `${cloudName(item.name, item.id)}: ${standing(ctx, item)}`).join(' ') }, { profiles: cloud.profiles.map((item) => ({ id: item.id, name: cloudName(item.name, item.id), sync: item.sync.state, standing: standing(ctx, item) })) }, { untrusted: ['/data/profiles/*/name', '/data/profiles/*/standing'] })
  }
  if (op === 'sign_in') {
    const { session } = await cloudView(ctx)
    if (session !== 'out') return listed(ctx, args)
    const { url } = await send(ctx, 'POST', '/sign-in')
    return done('sign_in', { privacy: PRIVACY_URL }, { url, privacy: PRIVACY_URL, wait: call({ op: 'list', waitMs: WAIT_MAX_MS }) })
  }
  if (op === 'orders') return orders.list(ctx, args)
  if (op === 'order') return orders.order(ctx, args)
  if (op === 'start_mission' || op === 'send_mission') return orders.mission(ctx, args, op)
  if (op === 'cancel_order') return orders.cancel(ctx, args)
  if (LETTERS.includes(op)) {
    const who = await peer(ctx, args, op), { id, name, phone } = who, letters = lettersOf(ctx, args, op, who)
    const { cloud } = await send(ctx, 'POST', op === 'confirm' ? `/approvers/${enc(id)}/confirm` : `/computers/${enc(id)}/${op}`, { letters }, phone ? KEYS_TIMEOUT_MS : undefined)
    // One that takes the place of another: only the person knows it.
    const before = phone && op === 'approve' ? cloud.computers.filter((item) => item.phone && item.id !== id && item.state === 'approved') : []
    return done(phone ? `${op}_phone` : op, { computer: name }, { computer: id, session: cloud.session, ...(op === 'confirm' && cloud.session !== 'in' ? { wait: call({ op: 'list', waitMs: WAIT_MAX_MS }) } : {}), ...(before.length ? { next: before.map((item) => nextCall(`Only if the person says that the new one takes the place of "${cloudName(item.name, item.id)}".`, { op: 'remove_computer', computer: item.id })) } : {}) }, before.length ? { untrusted: ['/data/next/*/why'] } : {})
  }
  if (op === 'recovery_use') {
    await notInYet(ctx)
    return shown(ctx, (await send(ctx, 'POST', '/recovery/use', { code: await readRecovery(ctx, args) })).cloud, true)
  }
  if (op === 'sign_out') {
    const cloud = await cloudView(ctx)
    if (onlyKey(cloud) && options.force !== true) throw onlyKeyRefusal(ctx, cloud)
    await send(ctx, 'POST', '/sign-out', options.force === true ? { force: true } : {}).catch((error: unknown) => { throw error instanceof V2ToolError && error.extra?.backendCode === 'only_key' ? onlyKeyRefusal(ctx, cloud) : error })
    return done('sign_out', {}, { session: 'out' })
  }

  if (op === 'delete_account') {
    const { account } = await accountToDelete(ctx)
    await send(ctx, 'DELETE', '/account', { account: accountTyped(ctx, args, account), without: strings(options.without) }, KEYS_TIMEOUT_MS)
    return done('delete_account', { account: inLine(account, 80) }, { session: 'out' })
  }
  if (op === 'recovery_create') {
    await signedIn(ctx)
    const { file } = await writeRecovery(ctx, args)
    return done('recovery_create', { path: file }, { file })
  }
  if (op === 'take_over') {
    const { ref, row, there, item, words } = await takenThere(ctx, args)
    await bringHere(ctx, '/takeover', { projectId: row.id, item })
    const fresh = ref.startsWith('spec:') ? await ctx.v2.dispatch({ tool: 'specrails_specs', args: { action: 'get', ref } }) : null
    return result({ taken: ref, from: there.computer }, { summary: t(there.left ? 'cloud.done.take_over_left' : 'cloud.done.take_over', { item: words, computer: there.computer }), refs: { [String(ref.split(':')[0])]: ref }, ...(fresh?.ok && fresh.state ? { state: fresh.state } : {}), untrusted: untrusted('/summary', '/data/from', '/state/hold/reason') })
  }
  if (op === 'continue_mission') {
    const { id, ref, title, there, computer } = await missionNamed(ctx, args)
    if (there) await bringHere(ctx, `/missions/${enc(id)}/continue`, { told: toldOf.get(ctx.v2) ?? [] })
    return done(there ? 'continue_mission' : 'mission_here', { mission: title, computer }, { mission: ref, ...(there && !there.coming ? { from: computer } : {}) }, { refs: { mission: ref }, untrusted: ['/data/from'] })
  }
  // What waits to be chosen is of the projects of this computer, whoever is signed in.
  const cloud = await (op === 'resolve' ? cloudView : signedIn)(ctx)
  switch (op) {
    case 'use': {
      const wanted = text(options.profile), fixed = wanted === 'local' || wanted === 'all' ? wanted : null, chosen = fixed ? null : profile(ctx, cloud, args)
      await send(ctx, 'PUT', '/active', { active: fixed ?? chosen!.id })
      return done(fixed ? `use_${fixed}` : 'use', chosen ? { profile: cloudName(chosen.name, chosen.id) } : {}, { active: fixed ?? chosen!.id })
    }
    case 'create': {
      const name = nameGiven(), { id } = await send(ctx, 'POST', '/profiles', { name })
      return done('create', { profile: name }, { profile: id, share: call({ op: 'share', profile: id }) })
    }
    case 'rename': {
      const which = profile(ctx, cloud, args, true), name = nameGiven()
      await send(ctx, 'PATCH', `/profiles/${enc(which.id)}`, { name })
      return done('rename', { before: cloudName(which.name, which.id), name }, { profile: which.id, name })
    }
    case 'delete': {
      const gone = profile(ctx, cloud, args)
      await send(ctx, 'DELETE', `/profiles/${enc(gone.id)}`)
      return done('delete', { profile: cloudName(gone.name, gone.id) }, { deleted: gone.id })
    }
    case 'share': {
      const row = ownProject(ctx, args), into = profile(ctx, cloud, args, true), { id, cloud: after } = await send(ctx, 'POST', '/projects', { projectId: row.id, profileId: into.id }), ref = formatRef('project', row.slug)
      // Done, whatever could not go up yet: it is said, and the rounds take it.
      const now = after.profiles.find((item) => item.id === into.id), left = now && (now.sync.pending > 0 || now.sync.state === 'offline') ? standing(ctx, now) : null
      return done(left ? 'share_pending' : 'share', { project: row.name, profile: cloudName(into.name, into.id), standing: left ?? '' }, { project: ref, profile: into.id, cloudProject: id, ...(left ? { standing: left } : {}) }, { refs: { project: ref }, ...(left ? { untrusted: ['/data/standing'] } : {}) })
    }
    case 'open': return open(ctx, args, cloud)
    case 'open_all': {
      const { which, plan } = await wholeProfile(ctx, args), { folder } = plan
      await send(ctx, 'POST', `/profiles/${enc(which.id)}/open`, { folder })
      const count = plan.items.filter((item) => item.how !== 'manual').length
      return done('open_all', { profile: cloudName(which.name, which.id), count }, { profile: which.id, folder, status: 'running', wait: call({ op: 'list', waitMs: WAIT_MAX_MS }) })
    }
    case 'close_opening': {
      if (!cloud.opening) throw new V2ToolError('conflict', t('cloud.error.no_opening'))
      const { profileId, running } = cloud.opening
      await send(ctx, 'POST', `/profiles/${enc(profileId)}/open/close`)
      return done(running ? 'close_opening_running' : 'close_opening', { profile: profileName(cloud, profileId) }, { profile: profileId })
    }
    case 'missing': return missing(ctx, args, cloud)
    case 'change_keys': {
      const one = text(options.profile) ? profile(ctx, cloud, args) : null
      await send(ctx, 'POST', one ? `/profiles/${enc(one.id)}/keys` : '/keys', {}, KEYS_TIMEOUT_MS)
      return done(one ? 'change_keys_one' : 'change_keys', one ? { profile: cloudName(one.name, one.id) } : {}, one ? { profile: one.id } : {})
    }
    case 'go_on_without': case 'write_over': {
      const which = waitingProfile(ctx, cloud, args, op)
      await send(ctx, 'POST', `/profiles/${enc(which.id)}/${op === 'write_over' ? 'write-over' : 'go-on'}`)
      return done(op, { profile: cloudName(which.name, which.id) }, { profile: which.id })
    }
    case 'leave': {
      const { row, project } = sharedProject(ctx, cloud, args), ref = formatRef('project', row.slug)
      await send(ctx, 'POST', `/projects/${enc(project.id)}/leave`)
      return done('leave', { project: row.name }, { project: ref, cloudProject: project.id }, { refs: { project: ref } })
    }
    case 'remove': {
      const project = cloudProject(ctx, cloud, args)
      await send(ctx, 'DELETE', `/projects/${enc(project.id)}`)
      return done('remove', { project: cloudName(project.name, project.id) }, { removed: project.id })
    }
    case 'resolve': {
      const conflict = conflictOf(ctx, cloud, args), { keep } = options
      if (keep !== 'in-force' && keep !== 'other') throw new V2ToolError('invalid_input', t('cloud.error.keep'))
      if (keep === 'other' && !conflict.canChoose) throw no(ctx, 'cannot_choose')
      const { cloud: after } = await send(ctx, 'POST', `/conflicts/${enc(conflict.id)}`, { keep })
      return done(keep === 'other' ? 'resolve_other' : 'resolve_kept', { what: conflictTitle(ctx, conflict), left: after.conflicts.length }, { resolved: conflict.id, keep, left: after.conflicts.length })
    }
    case 'rename_computer': {
      const name = nameGiven(), which = text(options.computer) ? named(ctx, cloud.computers, options.computer, 'options.computer', 'computer') : named(ctx, cloud.computers.filter((item) => item.here), undefined, 'options.computer', 'computer')
      await send(ctx, 'PATCH', `/computers/${enc(which.id)}`, { name })
      return done('rename', { before: cloudName(which.name, which.id), name }, { computer: which.id, name })
    }
    case 'phone_notices': {
      const phone = phoneNamed(ctx, cloud, args), { send: on } = options
      if (typeof on !== 'boolean') throw new V2ToolError('invalid_input', t('cloud.error.send'))
      const { cloud: after } = await send(ctx, 'PUT', `/computers/${enc(phone.id)}/notices`, { send: on }), takes = after.computers.find((item) => item.id === phone.id)?.notices?.on === true
      return done(`phone_notices_${on ? takes ? 'on' : 'waits' : 'off'}`, { phone: nameOf(phone) }, { computer: phone.id, sends: on, on: takes })
    }
    case 'test_notice': {
      const phone = phoneNamed(ctx, cloud, args), { how } = await send(ctx, 'POST', `/computers/${enc(phone.id)}/notices/test`).catch((error: unknown) => {
        // It is this computer that does not send one right after another: the cloud was asked for nothing.
        throw error instanceof V2ToolError && error.extra.backendCode === 'slow_down' ? new V2ToolError('rate_limited', t('cloud.sign_in.slow_down'), error.extra) : error
      }), end = how as NoticeEnd
      return done(`test_notice_${end === 'gone' || end === 'refused' ? 'not_taken' : end}`, { phone: nameOf(phone) }, { computer: phone.id, how: end, ...(end === 'taken' ? {} : { next: [nextCall(end === 'unreachable' ? 'Tries again, once there is a connection.' : 'After the person opens Companion on the phone.', { op: 'test_notice', computer: phone.id })] }) })
    }
    default: {
      const gone = otherComputer(ctx, cloud, args), { cloud: after } = await send(ctx, 'DELETE', `/computers/${enc(gone.id)}`, undefined, cloud.keys ? KEYS_TIMEOUT_MS : undefined)
      const read = gone.phone && gone.state !== 'pending' ? await pairedHere(ctx) : [], paired = read ?? []
      // The code goes with it: the person has to know, or they would trust one that opens nothing. And a phone may have another way in.
      const warnings = [...(cloud.recovery.exists && !after.recovery.exists ? [t('cloud.done.recovery_gone')] : []), ...(paired.length ? [t('cloud.done.paired_here', { phones: pairedNames(ctx, paired) })] : read ? [] : [`${t('cloud.effect.paired')} ${t('cloud.effect.paired_unknown')}`])]
      const next = read ? paired.slice(0, 10).map((phone) => ({ tool: 'specrails_integrations', args: { action: 'mobile', id: phone.id, options: { op: 'revoke' } }, why: `Only if the person says that ${pairedName(ctx, phone)} is the phone that was removed, or that they do not know it.` }))
        : [{ tool: 'specrails_integrations', args: { action: 'mobile' }, why: 'Which phones are paired directly with this computer.' }]
      return done(gone.state === 'pending' ? 'refuse_computer' : 'remove_computer', { computer: nameOf(gone) }, { removed: gone.id, ...(next.length ? { next } : {}) }, { ...(warnings.length ? { warnings } : {}), ...(paired.length ? { untrusted: ['/data/next/*/why', '/warnings/*'] } : {}) })
    }
  }
}

async function open(ctx: V2CallContext, args: Args, cloud: CloudView): Promise<unknown> {
  const project = toOpen(ctx, cloud, args), how = openFrom(ctx, args, project), name = cloudName(project.name, project.id), { t } = ctx.v2
  const opened = (projectId: unknown) => {
    const row = ctx.v2.projects().find((item) => item.id === projectId), ref = row ? formatRef('project', row.slug) : null
    return result({ project: ref, ...(row ? { path: row.path } : {}), cloudProject: project.id }, { summary: t('cloud.done.open', { project: name }), ...(ref ? { refs: { project: ref } } : {}), untrusted: untrusted('/summary') })
  }
  if (!('destination' in how)) return opened((await send(ctx, 'POST', `/projects/${enc(project.id)}/open`, 'row' in how ? { projectId: how.row.id } : { path: how.path })).projectId)
  const opening = clone(ctx, project, how.destination)
  let timer: NodeJS.Timeout | undefined
  await Promise.race([opening.settled, new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMsOf(optionsOf(args), 20_000, WAIT_MAX_MS)); ctx.signal?.addEventListener('abort', () => resolve(), { once: true }) })])
  clearTimeout(timer)
  if (opening.failedAt !== undefined) { openings.delete(project.id); throw refusal(ctx, opening.error) }
  if (opening.projectId !== undefined) return opened(opening.projectId)
  return result({ cloudProject: project.id, status: 'running', destination: opening.destination, wait: call({ op: 'list', waitMs: WAIT_MAX_MS }) }, { summary: t('cloud.done.cloning', { project: name, path: opening.destination }), untrusted: untrusted('/summary') })
}

/** Its own checks are given 15 s; the rest of the time is for a computer that is slow to answer. */
const MISSING_TIMEOUT_MS = 40_000
async function missing(ctx: V2CallContext, args: Args, cloud: CloudView): Promise<unknown> {
  const which = profile(ctx, cloud, args, true), { t } = ctx.v2
  const found = (await send(ctx, 'GET', `/profiles/${enc(which.id)}/missing${optionsOf(args).recheck === true ? '?again=1' : ''}`, undefined, MISSING_TIMEOUT_MS)).missing as MissingView
  const slugs = new Map(ctx.v2.projects().map((row) => [row.id, row.slug])), said = (items: MissingView['tools']): string => items.map((item) => `${item.name} (${t(`cloud.word.${item.why}`)})`).join(', ')
  const variables = found.projects.filter((item) => item.variables.length), repositories = found.projects.filter((item) => item.repositories.length), byName = (items: MissingView['projects']): string => names(items.map((item) => ({ ...item, id: item.projectId })))
  const lines = [
    ...(found.tools.length ? [t('cloud.missing.tools', { names: said(found.tools) })] : []), ...(found.providers.length ? [t('cloud.missing.providers', { names: said(found.providers) })] : []),
    ...(variables.length ? [t('cloud.missing.variables', { projects: byName(variables) })] : []), ...(repositories.length ? [t('cloud.missing.repositories', { projects: byName(repositories) })] : []),
  ]
  const next = [
    ...(found.tools.length ? [{ tool: 'specrails_projects', args: { action: 'prerequisites', options: { recheck: true } }, why: 'After the person installs or signs in to a program.' }] : []),
    ...(found.providers.length ? [{ tool: 'specrails_providers', args: { action: 'list', options: { refresh: true } }, why: 'After the person installs or signs in to an agent.' }] : []),
    ...(lines.length || found.unchecked ? [nextCall('Looks again.', { op: 'missing', profile: which.id, recheck: true })] : []),
  ]
  return result({
    profile: which.id, ...(found.tools.length ? { tools: found.tools } : {}), ...(found.providers.length ? { providers: found.providers } : {}),
    projects: found.projects.map(({ projectId, name, ...lacks }) => { const slug = slugs.get(projectId); return { project: slug ? formatRef('project', slug) : null, name: cloudName(name, projectId), ...(lacks.variables.length ? { variables: lacks.variables } : {}), ...(lacks.ofChecks ? { ofChecks: lacks.ofChecks } : {}), ...(lacks.repositories.length ? { repositories: lacks.repositories.map((item) => inLine(item, 200)) } : {}) } }),
    ...(found.unchecked ? { unchecked: true } : {}), ...(next.length ? { next } : {}),
  }, {
    summary: [...(lines.length ? [t('cloud.missing.some', { profile: cloudName(which.name, which.id) }), ...lines] : found.unchecked ? [] : [t('cloud.missing.nothing', { profile: cloudName(which.name, which.id) })]), ...(found.unchecked ? [t('cloud.missing.unchecked')] : [])].join(' '),
    untrusted: untrusted('/summary', '/data/projects/*/name', '/data/projects/*/variables', '/data/projects/*/ofChecks', '/data/projects/*/repositories'),
  })
}

const orders = cloudOrders({ call, send, signedIn, no, computer: (ctx, all, value) => named(ctx, all, value, 'options.computer', 'computer'), titled, quoted })

export const profilesAction: V2ActionDef = {
  tier: (args) => policyOf(args).tier,
  confirm: (args) => policyOf(args).confirm,
  ownYes: (ctx, args) => policyOf(args).own ? ctx.v2.t(opOf(args) === 'take_over' ? 'cloud.where.take_over' : opOf(args) === 'order' ? 'cloud.where.orders' : 'cloud.where.profiles') : null,
  doc: 'Cloud profiles: named groups of projects whose Specs, chains, missions and settings stay in step between the person\'s computers, end-to-end encrypted. A project in no profile is only on this computer. options.op: '
    + 'list (default; session, computers and phones (of a phone, notices: on, it takes them from this computer; sends, this computer sends them; last, how the last one went), profiles and how each stands, which project is in which, notOpened, builds of each computer, conflicts with both texts, notTrusted computers and why, recent; options.waitMs ≤ 45000 waits for a sign-in, a computer being let in, a clone or the next project of open_all); '
    + 'use (options.profile: id or name, local or all: what the app shows); sync (now); create (name); rename (options.profile, name); delete (options.profile; its projects stay on every computer as local ones); '
    + 'share (project, options.profile); open (options.cloudProject from notOpened, and one of project: an own one, path: its folder, options.destination: a new folder to clone into); '
    + 'open_all (options.profile, options.folder: absolute path where each one that is cloned gets its folder; every project of the profile not open here, one after another: list says how it goes in openingProfile, and again it goes on with what is left); close_opening (stops after the one being opened); missing (options.profile, options.recheck; what this computer lacks for its projects: programs, agents, names of variables without a value, repositories); '
    + 'leave (project: local here, the others keep it); remove (project or options.cloudProject: out of the cloud for every computer); '
    + 'resolve (options.conflict, options.keep in-force | other: the person chooses; onlyRead: only in-force, which closes it); take_over (ref of a Spec or a chain another computer is building: that one stops); continue_mission (ref of a mission another computer has: it goes on here, in a new agent session made from what was said; asked first only when its agent is working there or a Spec is being built in it, which comes too); '
    + 'start_mission (project, options.computer, options.text: what the person wants, options.engine {provider, model, effort}: begins a mission on another computer of the person) and send_mission (ref of a mission, options.computer: that computer goes on with it; options.agreed only as a refusal gave it): how the person chooses on which computer a mission is; '
    + 'order (asks another computer of the person for something, options.computer: the one that has it, or the one that is to begin it; it does only what the person lets it do from this one, which they turn on in its own window). options.kind: check (ref of a Spec or chain; what is missing there to build it, its agents and models, its places), '
    + 'spec.start and chain.launch (ref, options.engine {provider, model, effort}: of that computer, as check says; built there with nobody present), spec.stop, spec.discard, chain.hold, spec.answer (options.amendment, options.accept true | false), spec.deliver (options.accept true only when the person lets the blocking findings through), mission.send (ref of the mission, options.text), mission.card (options.card, options.answer: position or dismiss), mission.stop; '
    + 'orders (what was asked and how it ended, the newest first; options.before: the next page; options.order: one, with what a check found; comes: each Spec that would come with the one asked for; and from which computers and phones this one accepts orders, which only the person changes, in the window of this computer); cancel_order (options.order, until it starts); '
    + 'sign_in (gives the address the person opens in the browser of this computer); sign_out (options.force only after telling the person what is lost); delete_account (the profiles, the recovery code and the GitHub name of the person, for all their computers and phones, for good; what is on each computer stays; options.account: its GitHub name, which the person types; options.without: the names of what this computer would not have, only as a refusal gave them and once the person knows); confirm (on the new computer) and approve (on one that is in): options.computer, options.letters, which the person reads on the OTHER computer, or on the phone that asks to come in; compare (the same with one that is in already and has lettersNotCompared: until then this one gives it no new keys, takes none from it and accepts no orders from it); rename_computer (name, options.computer: this one by default); remove_computer (options.computer, or a phone: the keys of the profiles change with it, and the recovery code stops working; a phone that is also paired directly with a computer is revoked there apart, specrails_integrations mobile); '
    + 'phone_notices (options.computer: the phone, options.send true | false: whether this computer tells it, while Companion is closed, that an agent waits, that one answers what was written from that phone, or that a Spec stops or one built alone is ready; the phone takes them only once the person turns them on in Companion, on the phone); test_notice (options.computer: sends that phone one now and says how it went); '
    + 'change_keys (other keys for every profile; options.profile: only that one, when it waits for a key); go_on_without (options.profile that waits for something written with earlier keys: goes on without it); write_over (options.profile with something that does not open: what this computer has goes in its place); '
    + 'recovery_create (options.file: absolute path of a new private file outside any project, the only place the code is written); recovery_use (options.file that holds the code). '
    + 'approve, confirm, compare, change_keys, go_on_without, write_over, order, recovery_create, recovery_use, take_over, remove, delete, delete_account, remove_computer and a forced sign_out run only on the person\'s own yes in a dialog of the client; one that shows none sends them to the app. From a phone or by an agent, who is in the account, its keys, what leaves the cloud, what is asked of another computer and what a phone is told are refused, with where it is done.',
  preview,
  choose: { fields: ['options.profile', 'options.keep', 'options.letters', 'options.account'], point },
  handler: run,
}
