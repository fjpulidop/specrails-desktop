// What GET /api/schedule answers: everything the page shows, read once. The names of a group and of an item are those of
// server/modules/schedule/domain/schedule.ts. Figures and codes travel, never sentences: the words are of each language.

import type { PlanStep, RailStanding, SpecStop } from '../../specs/lib/spec-record'

/** A Spec, or a chain: then all that is left of it. */
export type Scheduled = { spec: number } | { chain: string }
export type ItemState = 'waiting' | 'launching' | 'launched' | 'left' | 'missed'

export type LackCode =
  | 'agent' | 'signin' | 'commands' | 'repository' | 'no_repository' | 'base_branch' | 'no_access' | 'push' | 'disk' | 'own_limit' | 'question' | 'cloud'
  | 'fetch' | 'network' | 'provider' | 'engine' | 'quota' | 'plan' | 'limit' | 'opening'
/** What it lacks to begin. */
export interface Lack {
  code: LackCode
  /** Nobody but the person puts it right. The others come back by themselves. */
  person: boolean
  /** Which one: an agent, a repository, a branch. A name, never a sentence. */
  detail?: string
  repository?: string
  count?: number
  bytes?: number
  /** `plan`: what its list leaves free of it, in percent. */
  free?: number
  /** `own_limit`: the one that was used up. */
  minutes?: number
  usd?: number
  /** `signin`: the order that signs in, as the terminal takes it. */
  command?: string
  /** `question`: it stopped for something only the person has, and no question waits in its mission. */
  only?: true
  since: string
  until?: string
}
/** `removed`, by the person, is not among them: what they took off is not told to them. */
export type LeftWhy = 'started' | 'delivered' | 'closed' | 'discarded' | 'deleted' | 'intent' | 'in_chain' | 'elsewhere' | 'project'
export type MissedWhy = 'lacks' | 'halted' | 'limit' | 'refused' | 'asleep' | 'closed' | 'time' | 'checks'
export interface Reason {
  code: LeftWhy | MissedWhy
  /** `limit`: `fits`, when only one more did not fit. `halted`: `atOnce`, when they stopped for different things but both as soon as they began. `checks`: the number of the Spec. `elsewhere`: the computer. `refused`: what Specrails said when it was launched. */
  detail?: string
  lack?: Lack
  usd?: number
  /** `started`: the person builds it with the agent. */
  live?: true
  at?: string
  from?: string
  to?: string
}

/** Specs, not rows: a chain counts one by one. Counted by the server, so that the page, the notice and MCP say the same. */
export interface Counts {
  needsYou: number
  ready: number
  waiting: number
  working: number
  paused: number
  delivered: number
  /** Of the delivered ones. */
  mergeable: number
  stopped: number
  /** Behind one that stopped, in their chain. */
  behind: number
  missed: number
}

/** What stops a whole group: said once, under its counts, and not in each row. */
export interface Hold {
  code: 'slow' | 'justAwake' | 'quota' | 'quotaNoHour' | 'network' | 'provider' | 'engine' | 'plan' | 'limit' | 'signin' | 'spend' | 'sameCause' | 'hourPassed' | 'slept' | 'closed'
  /** `spend`: only one more does not fit in what is left. `sameCause`: each stopped for its own reason, but both as soon as they began. */
  detail?: 'fits' | 'atOnce'
  agent?: string
  since?: string
  until?: string
  /** `plan`: what the list leaves free of it, in percent. */
  free?: number
  from?: string
  to?: string
  /** `sameCause`: the rule both stopped by. */
  stop?: SpecStop
  /** `signin`: the order that signs in. */
  command?: string
}

export interface PullRequest { number: number; url: string }
export type DeliveryNote = 'findings' | 'unreviewed' | 'checksFail' | 'checksRun' | 'conflict' | 'noPullRequest'

/** One Spec as its rail tells it (`RailRow`), with what became of its delivery. */
export interface SpecView {
  id: number
  title: string
  /** Where it is built. Null while it has none: one that waits for its turn in a chain. */
  mission: string | null
  /** `live`: with the person. `merged`: its pull request went in. `gone`: closed or discarded without its work in, or it cannot be read any more. */
  standing: 'saved' | RailStanding | 'live' | 'merged' | 'gone'
  criteria: { proven: number; total: number }
  step?: PlanStep
  stop?: SpecStop
  workedMs: number
  spentUsd: number | null
  /** A turn is under way, or the figure is a calculation of ours: it is said with «~». */
  about?: true
  launchedAt?: string
  pullRequest?: PullRequest
  /** Where its delivery is when its repository has no pull requests: without a remote, or with one that is not on GitHub. */
  branch?: string
  mergeable?: true
  notes?: DeliveryNote[]
  waitsFor?: number
  /** The person changed it after giving it an hour. */
  edited?: true
}

export interface ItemView {
  id: string
  project: { id: string; name: string; /** Only when it is not of the profile that is open. */ profile?: string }
  what: Scheduled
  title: string
  state: ItemState
  lacks: Lack[]
  /** Null: nobody has looked yet. */
  lookedAt: string | null
  reason?: Reason
  /** The hour limit came with it on hold: it waits for the person. */
  heldAt?: string
  /** It can be launched now, or be given another hour, from this row: it did not begin or was left halfway, and it has no hour since. */
  waits?: true
  agent: string | null
  /** One, for a Spec. For a chain, all of it in order. */
  specs: SpecView[]
  chain?: { id: string; standing: 'ready' | 'working' | 'checks' | 'stopped' | 'held' | 'done'; done: number; spentUsd: number | null; about?: true; pullRequest?: PullRequest; mergeable?: true }
}

export interface GroupView {
  id: string
  startsAt: string
  endsAt: string
  /** Where its hour was chosen. */
  timeZone: string
  spendUsd: number | null
  /** What it leaves free of the plan of each agent, in percent. Null: nothing. */
  keepFree: number | null
  /** What went of the plan of each agent while it worked: of the whole account, whoever used it. */
  planSpent: Array<{ agent: string; window: PlanLeft['window']; used: number }>
  awakeFrom: string
  createdBy: 'app' | 'mcp'
  moment: 'ahead' | 'working' | 'over'
  /** The night it is of, by the morning it ends in. Null: of the day. */
  night: string | null
  counts: Counts
  spentUsd: number
  about?: true
  /** An agent of the group that does not say what it costs: the figure leaves it out. */
  silent?: string
  endedAt: string | null
  hold: Hold | null
  /** In the order they are shown: the person's before the hour; from then on, first what needs them, then what works, what waits and what is delivered. */
  items: ItemView[]
}

export interface ScheduleView {
  at: string
  /** Of the computer that keeps it. */
  timeZone: string
  places: { running: number; most: number }
  /** Whether this computer can stay awake (`GET /api/power`), as the sentence that says it. */
  awake: 'plugged' | 'desktop' | 'battery' | 'cannot' | 'off'
  groups: GroupView[]
  /** Built alone and launched by hand: the ones at work, and the ones that ended in the last day. */
  byHand: ItemView[]
  /** What was chosen last time: the dialog begins with it. Null: nothing has been scheduled yet. */
  last: { hour: string; endHour: string; spendUsd: number | null; keepFree: number | null } | null
  /** When what works alone makes no sound: the night there is now, or the next one. */
  quiet: { night: string; from: string; to: string } | null
  /** What is still to be told to the person. The window shows it and answers `POST /told { ids }`. */
  tell: Telling[]
}
export type Telling =
  | { id: string; kind: 'missing'; groupId: string; startsAt: string; timeZone: string; count: number; first: { projectId: string; spec: number; title: string; lack: Lack } }
  | { id: string; kind: 'night'; night: string; from: string; to: string; /** Of its lists. */ counts: Counts; /** Launched by hand, and ended or still at work that night: apart, in a sentence of its own. */ byHand: Counts; first: { projectId: string; spec: number; title: string; stop: SpecStop } | null; gap: { from: string; to: string; closed?: true } | null }

export interface PlanLeft { agent: string; left: number; window: 'session' | 'weekly' | 'monthly' | 'window'; until?: string }
/** GET /api/schedule/choices: what can be given an hour, of every project, and what cannot and why. */
export interface Choices {
  projects: Array<{ id: string; name: string; profile?: string; items: Choice[] }>
  notYet: Array<{ projectId: string; what: Scheduled; id: number; title: string; why: 'scheduled' | 'intent' | 'plan' | 'building' | 'waitsForYou' | 'elsewhere' | 'finished'; at?: string; detail?: string }>
  estimate: { perSpecUsd: number } | null
  /** Agents of these Specs that do not say what they cost. */
  silent: string[]
  dailyLimit: boolean
  /** What is left now of each window of the plan of each agent that can be read. */
  plans: PlanLeft[]
  /** The agents that are paid by what they use: only an amount limits them. */
  paid: string[]
}
export interface Choice { what: Scheduled; title: string; /** Specs left, for a chain. */ count: number; criteria: number; lacks: Lack[]; agent: string | null; /** What each one may work at most. Null: without limit. */ minutes: number | null }

/** What a change would come to (`POST /api/schedule/preview`, and the one of an agent's proposal): who gets that hour and who does not, and why. */
export interface Outcome {
  /** The list that it joins. Null: a new one. */
  groupId: string | null
  startsAt: string
  endsAt: string
  timeZone: string
  spendUsd: number | null
  keepFree: number | null
  goes: Array<{ projectId: string; project: string; what: Scheduled; title: string; count: number; agent: string | null; lacks: Lack[] }>
  already: Array<{ projectId: string; what: Scheduled; title: string }>
  /** `needsYou`, only on launching: something is missing that the person puts right, so it stays where it was. */
  not: Array<{ projectId: string; what: Scheduled; id: number; title: string; why: Choices['notYet'][number]['why'] | 'needsYou'; at?: string; detail?: string }>
  /** Specs that the list already has, besides these. */
  others: number
  running: number
  letsMore: boolean
  seen: string
}

/** Specs of what a change took in. */
export const countOf = (goes: Outcome['goes']): number => goes.reduce((sum, { count }) => sum + count, 0)
export const keyOf = (what: Scheduled): string => ('spec' in what ? `s${what.spec}` : `c${what.chain}`)
const REST: ReadonlySet<SpecView['standing']> = new Set(['saved', 'stopped', 'delivered', 'merged', 'gone'])
/** On a rail: it works, or waits there for something. */
export const isAtWork = ({ standing }: SpecView): boolean => standing !== 'live' && !REST.has(standing)
const DONE: ReadonlySet<SpecView['standing']> = new Set(['delivered', 'watching-ci', 'merged', 'gone', 'live'])
/** How many Specs of a row are still to be built: what it counts for when it is launched, moved or taken off. */
export const leftOf = ({ specs }: Pick<ItemView, 'specs'>): number => specs.filter(({ standing }) => !DONE.has(standing)).length
export const allLeft = (items: readonly ItemView[]): number => items.reduce((sum, item) => sum + leftOf(item), 0)
/** What a list still has to do: what waits for its turn and what is at work. It is what the server calls `others` of a change. */
export const stillIn = ({ items }: Pick<GroupView, 'items'>): number =>
  allLeft(items.filter(({ state, specs, heldAt }) => state === 'waiting' || state === 'launching' || (state === 'launched' && !heldAt && !specs.some(({ standing }) => standing === 'stopped'))))
/** Only the person ends it: its limit, two that stopped for the same, a session that is signed out. The others go by themselves. */
export const isHeldForPerson = ({ moment, hold }: GroupView): boolean => moment === 'working' && !!hold && ['spend', 'sameCause', 'signin'].includes(hold.code)
export const needsPerson = (item: ItemView): boolean => item.state === 'waiting' && item.lacks.some(({ person }) => person)
/** What stops the whole list is said in its head, and not again in each of its rows. */
export const isSaidAbove = ({ hold }: Pick<GroupView, 'hold'>, { code }: Lack): boolean => !!hold && (hold.code === code || (hold.code === 'quotaNoHour' && code === 'quota'))
const FOR_ITS_AGENT: ReadonlySet<SpecView['standing']> = new Set(['paused-quota', 'paused-network', 'paused-provider', 'paused-engine', 'paused-signin'])
/** One that waits on its rail for its agent. To try that one again is to try every one that waits for the same. */
export function waitingOnRail({ items }: Pick<GroupView, 'items'>): { item: ItemView; spec: SpecView } | null {
  for (const item of items) for (const spec of item.specs) if (FOR_ITS_AGENT.has(spec.standing)) return { item, spec }
  return null
}
/** How it is named beside its title: #41, or the name of its chain. */
export const nameOf = (what: Scheduled): string => ('spec' in what ? `#${what.spec}` : what.chain)
