import type { FoundLack, Schedule, Scheduled, ScheduledEngine, ScheduleGroup, ScheduleItem } from './domain/schedule'
import type { Moment } from './domain/moment'
import type { Answer } from './domain/pass'
import type { SpecNow } from './domain/seen'
import type { Counts, GroupView, Hold, Offer, Shows } from './domain/view'

/** What was chosen the last time, for the next one to begin with it. The hours, as the clock says them: `23:30`. */
export interface LastChosen { hour: string; endHour: string; spendUsd: number | null; keepFree: number | null }
export interface ScheduleStore {
  read(): Schedule
  /** All of it, or nothing. One row at most waits for each Spec and for each chain: a second one is refused. */
  save(change: { groups?: readonly ScheduleGroup[]; items?: readonly ScheduleItem[] }): void
  /** The lists whose hour limit passed before a moment, with their rows. */
  forget(before: string): void
  lastChosen(): LastChosen | null
  keepLastChosen(last: LastChosen): void
}

/** The same door a person launches a Spec by. The row it is for is written in the history of the Spec: it is how it is known, whatever happens next, that it began. */
export interface ScheduleDoor {
  /** Starts a Spec, or what is left of a chain. It only starts what is saved or stopped, and it looks at that with the turn of the Spec already taken. */
  launch(item: ScheduleItem): Promise<Answer>
  /** The chain goes on without waiting any longer for the checks of a Spec that was delivered. */
  goOnPastChecks(projectId: string, spec: number): void
}
/** What each Spec may work and spend itself: its own rule, as the window writes it. */
export interface OwnLimits { minutes: number | null; spendUsd: number | null }

/** A Spec that works alone and no list launched. */
export interface ByHand { projectId: string; projectName: string; spec: SpecNow; engine: ScheduledEngine | null }
/** `plugged`: awake while it is plugged in with the lid open. `cannot`: Specrails has no way to. `off`: the person does not want it. */
export type Awake = 'plugged' | 'desktop' | 'battery' | 'cannot' | 'off'

/** How much is left of the plan of an agent: in the window that has less. `window`: how long it is. */
export interface PlanLeft { agent: string; left: number; window: 'session' | 'weekly' | 'monthly' | 'window'; until?: string }

/** What changed of a list, for whoever waits for something of it without reading everything again. */
export interface ListChange { id: string; moment: GroupView['moment']; counts: Counts; hold: Hold | null }

export interface SchedulePorts {
  now(): number
  newId(): string
  store: ScheduleStore
  /** How everything stands at a moment. The same question asked twice of the same moment has the same answer. */
  read(at: number): Moment
  shows: Shows
  door: ScheduleDoor
  /**
   * Whether a row could begin now, asked for real: its folder, its branch, its commands, pushing, and its agent, whatever it is out of:
   * its session, its plan or its service. Only what has to be asked: what is known at every moment is in `Moment.lacks`. Forty may be
   * asked for at once, and most of them share almost all.
   *
   * `isByHand`: the person is about to launch it. Then its agent is not asked, because its rail does it in the same minute, and what the
   * person sees as they launch it is left out: the commands it brings, its own limit and what its mission asks.
   */
  look(item: ScheduleItem, isByHand?: boolean): Promise<readonly FoundLack[]>
  setOwnLimits(projectId: string, what: Scheduled, limits: OwnLimits): Promise<void>
  /** At work, or ended since a moment. */
  byHand(since: string): readonly ByHand[]
  /** Everything that is not finished, of every project. */
  offers(): readonly Offer[]
  /** The zone and the wakefulness of this computer, and what the dialog says of money before anybody chooses. */
  computer(): { timeZone: string; awake: Awake; silent: string[]; dailyLimit: boolean; /** The agents whose plan can be read now. */ plans: PlanLeft[]; /** The ones paid by what they use. */ paid: string[] }
  changed(lists: readonly ListChange[]): void
}
