import { useSchedule } from './useSchedule'
import { keyOf, type GroupView, type ItemView, type Scheduled, type ScheduleView } from '../lib/view'

export interface SpecHour { group: GroupView; item: ItemView }
interface Index { ahead: Map<string, SpecHour>; left: Map<string, SpecHour> }
let of: ScheduleView | null = null, index: Index = { ahead: new Map(), left: new Map() }
/** Every Spec and chain that has an hour, and every one that a night left for the person, by project and name. Made once for each answer of the server, however many cards ask. */
function indexOf(view: ScheduleView | null): Index {
  if (view === of) return index
  const rows = (view?.groups ?? []).flatMap((group) => group.items.map((item) => ({ group, item })))
  const by = (kept: SpecHour[]): Map<string, SpecHour> => new Map(kept.flatMap((row) => [...row.item.specs.map(({ id }) => `s${id}`), ...(row.item.chain ? [`c${row.item.chain.id}`] : [])].map((name) => [`${row.item.project.id}/${name}`, row] as const)))
  of = view
  // The lists that are over come from the last one back: the last night that left it is the one that is told.
  index = { ahead: by(rows.filter(({ item }) => item.state === 'waiting' || item.state === 'launching')), left: by(rows.filter(({ item }) => item.waits).reverse()) }
  return index
}
/** When a Spec or a chain starts by itself. Undefined: it has no hour. */
export const useSpecHour = (projectId: string | null, what: Scheduled): SpecHour | undefined => useSchedule(({ view }) => indexOf(view).ahead.get(`${projectId}/${keyOf(what)}`))
/** The row where a night left it, without beginning or halfway, while it waits for the person. */
export const useSpecLeft = (projectId: string | null, what: Scheduled): SpecHour | undefined => useSchedule(({ view }) => indexOf(view).left.get(`${projectId}/${keyOf(what)}`))
