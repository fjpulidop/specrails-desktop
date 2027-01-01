/** Everything that is true at one moment besides what is kept. It is read once, and nothing of this folder asks again. */
import type { Now } from './seen'
import { isForPerson, type Lack, type ScheduleItem } from './schedule'

/** From when to when nothing ran in this computer. `closed`: because Specrails was closed. */
export interface Gap { from: string; to: string; closed?: true }
/** What a Spec has spent for a list: since that list launched it, and until it ended there. Null: its agent does not say it. `isAbout`: a turn is under way, or it is a calculation of ours. */
export interface Spent { spec: number; usd: number | null; isAbout?: true }
export type Row = Pick<ScheduleItem, 'projectId' | 'what' | 'engine'>
export interface Moment {
  at: string
  /** The projects are open: how each Spec stands can be read. */
  isOpen: boolean
  /** The computer has been awake for long enough to begin something nobody is waiting for. */
  isSettled: boolean
  now(row: Pick<Row, 'projectId' | 'what'>): Now
  /**
   * What keeps it from beginning that is known without looking at it: the spending limit of the day, its project, that is still opening,
   * and its agent, while it has said when it is back or a Spec on a rail waits for it. That its last turn failed, some time ago, is not
   * enough: with nobody to try again nobody would say that it is over, and nothing would begin in the whole night. That is asked.
   */
  lacks(row: Row): readonly Lack[]
  spent(item: ScheduleItem): readonly Spent[]
  /** How many Specs may work alone at once in this computer, how many do, and how many wait for a place. */
  places: { most: number; running: number; inLine: number }
  /** The chains whose next Spec has nothing before it any more, whether or not their list lets them go on. */
  goingOn: readonly { projectId: string; chain: string }[]
  /** What the last Specs have cost each. Null: there are too few to say it. */
  estimateUsd: number | null
  gaps: readonly Gap[]
}

/** What keeps a row from beginning: what was found by looking at it, and what is known at this moment. What the person puts right goes first. */
export function lacksOf(item: ScheduleItem, moment: Moment): Lack[] {
  const known = moment.lacks(item), all = [...known, ...item.lacks.filter(lack => !known.some(({ code }) => code === lack.code))]
  return all.sort((a, b) => Number(isForPerson(b)) - Number(isForPerson(a)))
}
