// The cloud's facts in the person's words. Every text is in `cloudProfiles.json`.

import { formatDistanceToNow } from 'date-fns'
import type { TFunction } from 'i18next'
import i18n, { getDateFnsLocale } from '../../../lib/i18n'
import { humanDetail } from '../../../lib/notify-error'
import { toDate } from '../../../lib/relative-time'
import { orderWords } from './order-words'
import type { Buildable, CloudErrorCode, CloudNotice, CloudProjectView, ComesWithMission, ConflictView, Json, Named, NoticesView, OpeningView, ProfileView, SyncProblem } from './types'

type T = TFunction<'cloudProfiles'>

/** How up to date a profile is, in a few words. */
export function syncWords(t: T, { sync: { state, pending } }: ProfileView): string {
  if (state === 'attention') return t('sync.attention')
  if (state === 'offline') return pending > 0 ? t('sync.offlinePending', { count: pending }) : t('sync.offline')
  if (state === 'syncing') return pending > 0 ? t('sync.uploading', { count: pending }) : t('sync.updating')
  return t('sync.synced')
}
/** What is wrong, with the name of the project (and the number of the Spec or the chain) it is about when it is of one. `projects`: the names it may have. */
export function problemWords(t: T, { code, detail = '' }: SyncProblem, projects: readonly string[]): string {
  const project = [...projects].sort((a, b) => b.length - a.length).find((name) => name && (detail === name || detail.startsWith(`${name} `) || detail.startsWith(`${name}:`)))
  if (!project || code === 'format' || code === 'no_key' || code === 'waiting_key' || code === 'waiting_seal' || code === 'older_cloud') return t(`problem.${code}`)
  return t(`problem.named.${code}`, { name: `${project}${/^ (?:#\d+|K\d+)/.exec(detail.slice(project.length))?.[0] ?? ''}` })
}
export const profileName = (t: T, profile: ProfileView): string => profile.name ?? t('profiles.locked')
/** Empty when there is nobody. */
export const namesWords = (all: readonly Named[] = []): string => all.map(({ name }) => name).join(', ')

/** "5 minutes ago", in the app's language. */
export function sinceWords(at: string): string {
  const date = toDate(at)
  return date ? formatDistanceToNow(date, { addSuffix: true, locale: getDateFnsLocale() }) : ''
}

/** How the last notice to a phone went. Taken is that it left from here: nobody knows whether the phone showed it. */
export function lastNoticeWords(t: T, { at, how, test }: NonNullable<NoticesView['last']>): string {
  const went = how === 'taken' ? (test ? 'tested' : 'taken') : how === 'gone' || how === 'refused' ? 'not_taken' : how
  return t(`phones.notices.last.${went}`, { when: sinceWords(at) })
}

/** A computer that has said nothing for this long may be closed (`GONE_AFTER_MS` of the server): it is worth telling, and why somebody would go on here. */
const GONE_AFTER_MS = 10 * 60_000
/** Since when a computer has said nothing, when it is that long. */
export const goneSince = (lastSeenAt: string | null | undefined, now = Date.now()): string | null => (lastSeenAt && now - Date.parse(lastSeenAt) > GONE_AFTER_MS ? lastSeenAt : null)

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** "3 min", in the app's language. Empty in the first minute. */
export function elapsedWords(since: string, now: number): string {
  const ms = now - (toDate(since)?.getTime() ?? now)
  if (ms < MINUTE) return ''
  const [unit, size] = ms < HOUR ? ['minute', MINUTE] as const : ms < DAY ? ['hour', HOUR] as const : ['day', DAY] as const
  return new Intl.NumberFormat(i18n.language, { style: 'unit', unit, unitDisplay: 'short' }).format(Math.floor(ms / size))
}

/** Another computer that has a mission. `name` is empty when it is not in the account any more, or nobody is signed in. */
export interface MissionPlace { computerId: string; name: string; /** Its agent is working there since. */ workingSince?: string; /** It is on its way to this computer. */ coming?: true }
/** "On Tower", "Working on Tower", "Working on Tower for 3 min". `time`: `elapsedWords`. */
export function missionPlaceWords(t: T, { name, workingSince, coming }: MissionPlace, time = ''): string {
  if (coming) return t('mission.coming')
  const computer = name || t('mission.other')
  return !workingSince ? t('mission.on', { computer }) : time ? t('mission.workingFor', { computer, time }) : t('mission.working', { computer })
}

/** What comes with a mission that is continued here: the Spec by its name, and its chain when it comes whole. `computer`: the one that stops building it, if any does. */
export function comesWords(t: T, { spec, title, chain }: ComesWithMission, computer: string | null): string {
  const what = { spec: namedWords(t, { spec }, title), chain: chain && namedWords(t, { chain: chain.id }, chain.name) }
  if (computer === null) return t(chain ? 'mission.comesChain' : 'mission.comesSpec', what)
  return t(chain ? 'mission.confirmChain' : 'mission.confirmSpec', { ...what, computer })
}
/** Why the whole chain is asked about, to who named only one of its Specs; null when that is all that comes. */
export const wholeChainWords = (t: T, { spec, title, chain }: ComesWithMission): string | null => chain ? t('elsewhere.confirmWhole', { spec: namedWords(t, { spec }, title), chain: namedWords(t, { chain: chain.id }, chain.name) }) : null
/** "Spec #7 “Export”", with the marks of the person’s language. */
export const namedWords = (t: T, item: Buildable, title: string): string => title ? t('item.titled', { name: buildableWords(t, item), title }) : buildableWords(t, item)
export const buildableWords = (t: T, item: Buildable): string => 'spec' in item ? t('item.spec', { key: item.spec }) : t('item.chain', { key: item.chain })

/** What a clash is about: "Spec #12 “title”". */
export function aboutWords(t: T, { about }: Pick<ConflictView, 'about'>): string {
  const name = about.kind === 'spec' || about.kind === 'chain' ? t(`item.${about.kind}`, { key: about.key ?? '' }) : t(`item.${about.kind}`)
  return about.title ? t('item.titled', { name, title: about.title }) : name
}

/** The parts of a Spec, a chain or the settings a person knows by name. */
const FIELDS: ReadonlySet<string> = new Set([
  'title', 'problem', 'outcome', 'criteria', 'text', 'constraints', 'outOfScope', 'repositoryIds', 'openQuestions', 'decisions', 'rules', 'state', 'status',
  'priority', 'labels', 'description', 'name', 'specs', 'instructions', 'language', 'theme', 'position', 'delivery', 'stop', 'mode', 'autoCheck', 'heldReason', 'retiredBy',
  'shown', 'seeing', 'completes', 'later', 'careful',
])
/** What is stored for a setting, by the setting of the app it belongs to: it is named as in Settings. */
const SETTINGS: ReadonlyMap<string, string> = new Map(Object.entries({
  integrationBranch: 'integrationBranch', worktreeEnvPassthrough: 'worktreeEnv', worktreeEnvFiles: 'envFiles', agentEnvMode: 'agentEnv', agentAuditRetentionDays: 'agentAudit',
  allowSubagents: 'subagentsProject', subagentRuntime: 'subagentsProject', sessionRenewal: 'projectSessionRenewal', budgets: 'projectBudget', terminal: 'terminalProject', repositories: 'repositories', checks: 'verificationCommands',
  ui_theme: 'theme', ui_language: 'language', interface_level: 'interfaceLevel', mission_agent_instructions: 'missionAgent', agent_subagent_runtime: 'subagentsApp', session_renewal: 'sessionRenewal',
  desktop_daily_budget_usd: 'budgetAlerts',
}))
const settingWords = (t: T, stored = ''): string => SETTINGS.has(stored) ? t(`commands:palette.settings.entries.${SETTINGS.get(stored)}.label`) : ''

/** Where in it: "Criterion C3 · Text", or the name a setting has in Settings. Empty when it has no name a person knows. */
export function placeWords(t: T, { about: { kind }, path }: ConflictView): string {
  if (!path.length) return t('conflicts.whole')
  if (kind === 'preferences') return path[0]!.startsWith('terminal.') ? settingWords(t, 'terminal') : settingWords(t, path[0])
  if (kind === 'settings') return settingWords(t, path[0] === 'settings' ? path[1] : path[0])
  if (kind === 'rules') return t('commands:palette.settings.entries.specRules.label')
  const words: string[] = []
  for (const [index, part] of path.entries()) {
    const parent = path[index - 1]
    // Containers of the document: what is inside them says more.
    if (index === 0 && (part === 'record' || part === 'card') && path.length > 1) continue
    if (part === 'criteria' && path[index + 1]) continue
    words.push(parent === 'criteria' ? t('conflicts.criterion', { id: part }) : FIELDS.has(part) ? t(`field.${part}`) : part)
  }
  return words.join(' · ')
}

/** A value with parts, one per line, without the signs of the file it is stored in. */
const partsOf = (value: Json): string => typeof value !== 'object' ? String(value) : value === null ? '' : Array.isArray(value) ? value.map(partsOf).join(', ') : Object.entries(value).map(([name, part]) => `${name}: ${partsOf(part)}`).join('\n')

const labelled = (t: T, name: string, value: string): string => t('common:labelled', { label: t(`field.${name}`), value })

type Parts = { [key: string]: Json }
const partOf = (value: Json, name: string): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value[name] ?? null : null
const CHAIN_STANDING: ReadonlyMap<Json, string> = new Map([['draft', 'plan'], ['running', 'working'], ['held', 'held'], ['done', 'done']])
/** What goes with the state of a Spec or a chain, as its own screen says it. Empty: it says nothing to a person. */
function standingWords(t: T, kind: string, name: string, value: Json): string {
  if (value === null) return ''
  if (name === 'state') return kind === 'chain' ? t(`specPanel:chain.standing.${CHAIN_STANDING.get(value) ?? 'plan'}`) : t(`specPanel:state.${String(value)}`, { defaultValue: String(value) })
  if (name === 'mode') return t(`specPanel:mode.${String(value)}`, { defaultValue: '' })
  if (name === 'heldReason') return reasonWords(t, String(value))
  if (name === 'stop') return t(`specPanel:stop.why.${String(partOf(value, 'rule'))}`, { defaultValue: reasonWords(t, String(partOf(value, 'reason') ?? '')) })
  if (name !== 'delivery') return ''
  const requests = partOf(value, 'pullRequests'), all = [value, ...(Array.isArray(requests) ? requests : [])]
  return [...new Set(all.map((one) => partOf(one, 'prUrl') ?? partOf(one, 'branch')).filter(Boolean))].join('\n')
}
const STANDING: ReadonlySet<string> = new Set(['state', 'delivery', 'stop', 'mode', 'heldReason'])

/** One side of a clash as text. */
export function valueWords(t: T, value: Json, path: readonly string[] = [], kind: string = 'spec'): string {
  // The whole of it: one side deleted it, and the other is too long to read here.
  if (!path.length) return value === null ? t('conflicts.deleted') : t('conflicts.changed')
  const last = path[path.length - 1]!
  if (last === 'retiredBy') return t(value === null ? 'conflicts.active' : 'conflicts.retired')
  if (value === null || value === '' || (Array.isArray(value) && !value.length)) return t('conflicts.empty')
  if ((kind === 'spec' || kind === 'chain') && STANDING.has(last)) return standingWords(t, kind, last, value) || partsOf(value)
  if (typeof value === 'boolean') return t(value ? 'conflicts.yes' : 'conflicts.no')
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value) && value.every((item) => typeof item !== 'object')) return value.join('\n')
  const text = !Array.isArray(value) && typeof value.text === 'string' ? value.text : null
  return text ?? partsOf(value)
}

/** A whole Spec, chain or setting as text a person can keep. */
function documentWords(t: T, kind: string, value: Json): string {
  const field = (from: Json, name: string): string[] => {
    const said = partOf(from, name)
    const text = Array.isArray(said) ? said.map((item) => { const id = partOf(item, 'id'), words = partOf(item, 'text'); return words === null ? partsOf(item) : `${id === null ? '' : `${String(id)}. `}${String(words)}` }).join('\n') : said === null ? '' : partsOf(said)
    return text ? [text.includes('\n') ? `${labelled(t, name, '').trimEnd()}\n${text}` : labelled(t, name, text)] : []
  }
  if (kind === 'chain') return [...field(value, 'name'), ...field(value, 'specs')].join('\n')
  if (kind !== 'spec') return partsOf(value)
  const record = partOf(value, 'record'), card = partOf(value, 'card')
  return (record === null ? [...field(card, 'title'), ...field(card, 'description')] : ['title', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions'].flatMap((name) => field(record, name))).join('\n')
}

/** The side that gave way, in full: what is copied, and what is shown when nothing else can be done with it. */
export function otherInFull(t: T, { about: { kind }, path, other, together }: ConflictView): string {
  if (together) return Object.entries(together as Parts).flatMap(([name, value]) => { const words = standingWords(t, kind, name, value); return words ? [labelled(t, name, words)] : [] }).join('\n') || valueWords(t, other, path, kind)
  return path.length || other === null ? valueWords(t, other, path, kind) : documentWords(t, kind, other)
}

/** Why something was not done, where it is shown and not in a notification. */
export function refusalWords(t: T, code: CloudErrorCode | 'unreachable', detail = ''): string {
  // Behind these two comes a code of the cloud's server, which says nothing to a person.
  return [t(`errors.${code}`, { defaultValue: '' }), code === 'server' || code === 'refused' ? undefined : humanDetail(detail)].filter(Boolean).join(' ')
}
/** Why a project is for the person: one that this computer already has may be it, or the app cannot bring its repository. */
export const byHandWords = (t: T, project: CloudProjectView | undefined, candidates: readonly string[] = []): string => candidates.length ? t('openAll.candidates', { projects: candidates.join(', '), count: candidates.length }) : project?.remote ? t('openAll.notGithub', { remote: project.remote }) : t('openAll.noRemote')
/** How the opening of a whole profile goes, in one line. */
export function openingWords(t: T, { running, items }: OpeningView, profile: string): string {
  const done = items.filter(({ state }) => state === 'opened').length, left = items.length - done
  return running ? t('openAll.line.running', { profile, done, total: items.length }) : left ? t('openAll.line.left', { profile, count: left }) : t('openAll.line.done', { profile })
}

/** How many things a notice names one by one: how many more there are, it says. */
const NAMED = 5
function itemsWords(t: T, items: ReadonlyArray<ConflictView['about']>): string {
  const names = items.slice(0, NAMED).map((about) => aboutWords(t, { about })).join(', '), more = items.length - NAMED
  return more > 0 ? t('notices.andMore', { names, more }) : names
}
/** Something that happened by itself, in one or two sentences. */
export function noticeWords(t: T, notice: CloudNotice): string {
  switch (notice.code) {
    case 'renumbered': return t(`notices.renumbered.${notice.kind}`, { from: notice.from, to: notice.to })
    case 'taken': return [t('notices.taken', { item: buildableWords(t, notice.item), computer: notice.computer }), ...(notice.kept ? [t('notices.kept', { count: notice.kept })] : [])].join(' ')
    case 'removed': return notice.computer ? t('notices.removedBy', { computer: notice.computer }) : t('notices.removed')
    case 'not_cloned': return t('notices.notCloned', { names: notice.names.join(', ') })
    case 'unchained': return t('notices.unchained', { spec: notice.spec, chain: notice.chain })
    case 'not_opened': return `${t('notices.notOpened', { name: notice.name })} ${refusalWords(t, notice.why, notice.detail)}`.trimEnd()
    case 'missions_out': return t(notice.why === 'full' ? 'notices.missionsFull' : 'notices.missionTooLarge', { name: notice.name })
    case 'travels_more': return t('notices.travelsMore')
    case 'order': return t('notices.order', { computer: notice.computer || t(notice.phone ? 'phones.one' : 'mission.other'), what: orderWords(t, { kind: notice.kind, item: notice.about, title: notice.title }) })
    case 'unusable': {
      const items = itemsWords(t, notice.items)
      return notice.computer ? t('notices.unusableBy', { computer: notice.computer, items }) : t('notices.unusable', { items })
    }
    case 'unopened': return notice.items.length ? t('notices.unopened', { profile: notice.name, items: itemsWords(t, notice.items) }) : t('notices.unopenedNew', { profile: notice.name, count: notice.count })
    case 'settings': {
      const names = notice.kind === 'settings' || notice.kind === 'preferences' ? [...new Set(notice.names.map((name) => settingWords(t, name.startsWith('terminal.') ? 'terminal' : name)).filter(Boolean))] : []
      return names.length ? t('notices.settingsNamed', { item: t(`item.${notice.kind}`), names: names.join(', ') }) : t('notices.settings', { item: t(`item.${notice.kind}`) })
    }
  }
}

/** Refusals of what is built in a shared project (`spec-ownership.ts` of the server). `needs`: what its words say from the first detail. */
const OWNERSHIP: ReadonlyMap<string, { key: string; needs?: string }> = new Map(Object.entries({
  'cloud-offline': { key: 'cloudOffline' },
  'cloud-not-ready': { key: 'cloudNotReady' },
  'cloud-slow-down': { key: 'cloudSlowDown' },
  'built-elsewhere': { key: 'builtElsewhere', needs: 'computer' },
  'delivered-elsewhere': { key: 'deliveredElsewhere', needs: 'computer' },
  renumbered: { key: 'renumbered', needs: 'number' },
  'earlier-work-elsewhere': { key: 'earlierWorkElsewhere', needs: 'number' },
  'mission-elsewhere': { key: 'missionElsewhere', needs: 'computer' },
  'foreign-pull-request': { key: 'foreignPullRequest' },
}))
/** One of them in plain words, or null for any other. `said`: the server's own, when it does not say who or which. */
export function ownershipWords(t: TFunction<never>, code: string, [first = '']: readonly string[], said: string): string | null {
  const words = OWNERSHIP.get(code)
  if (!words) return null
  return words.needs && !first ? said : t(`specPanel:errors.${words.key}`, words.needs ? { [words.needs]: first } : {})
}

/** What the server writes when this computer goes on with what another one was building (`takenReason`, in `ownership-handover.ts`). */
const TAKEN = /^Taken over from (.+)\. (?:Its work so far is in (?:the branch )?(.+)\.|What it had not delivered stays on that computer\.)$/
/** What it writes when a project goes on only on this computer, and what somebody else was building in it waits (`left-alone.ts`). */
const LEFT = /^(?:(.+) was building it|It was not being built here) when this project went on only on this computer\. (?:Start|Launch) it to build it here\.$/
/** What it writes when the person stops a build (`stop-build.ts`). */
const STOPPED = 'The person stopped the build.'
/** Why a Spec or a chain waits, in the app's language when it is one of those. Anything else is as somebody wrote it. */
export function reasonWords(t: TFunction<never>, reason: string): string {
  if (reason === STOPPED) return t('specPanel:stopBuild.reason')
  const left = LEFT.exec(reason)
  if (left) return left[1] ? t('cloudProfiles:elsewhere.leftThere', { computer: left[1] }) : t('cloudProfiles:elsewhere.leftAlone')
  const [, computer, place] = TAKEN.exec(reason) ?? []
  return !computer ? reason : place ? t('cloudProfiles:elsewhere.takenWork', { computer, place }) : t('cloudProfiles:elsewhere.taken', { computer })
}
