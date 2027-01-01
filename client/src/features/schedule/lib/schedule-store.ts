/**
 * What this window knows of what is scheduled: read once from `GET /api/schedule`, and again when the server says that it
 * changed (`desktop.schedule`, no body). It is of the app, never of a project. No React here (see hooks/useSchedule.ts).
 */
import { API_ORIGIN } from '../../../lib/origin'
import type { ScheduleView } from './view'

export interface ScheduleState { view: ScheduleView | null; /** The last read did not come: what is shown is of `view.at`. */ failed: boolean }

let state: ScheduleState = { view: null, failed: false }
let inflight: Promise<void> | null = null, again = false
const listeners = new Set<() => void>()
const set = (next: ScheduleState): void => { state = next; for (const listener of listeners) listener() }

async function load(): Promise<void> {
  try {
    const response = await fetch(`${API_ORIGIN}/api/schedule`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const body = await response.json() as Partial<ScheduleView>
    if (!Array.isArray(body.groups)) throw new Error('Not a schedule')
    set({ view: body as ScheduleView, failed: false })
  } catch { set({ view: state.view, failed: true }) }
}

export const scheduleStore = {
  get: (): ScheduleState => state,
  /** What the person just did, shown before the server answers; the next read says how it stayed. */
  show(change: (view: ScheduleView) => ScheduleView): void { if (state.view) set({ ...state, view: change(state.view) }) },
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
  /** One read at a time; what changes while it is on its way is read once more after it. */
  refresh(): Promise<void> {
    if (inflight) { again = true; return inflight }
    inflight = load().finally(() => { inflight = null; if (again) { again = false; void scheduleStore.refresh() } })
    return inflight
  },
}
