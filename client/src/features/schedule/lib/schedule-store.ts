/**
 * What this window knows of what is scheduled on a computer. Of this one it is read from `GET /api/schedule`, and again when the server
 * says that it changed (`desktop.schedule`, no body); of another one (`lib/places.ts`), only when somebody looks at it. It is of the app,
 * never of a project. No React here (see hooks/useSchedule.ts).
 */
import type { ScheduleView } from './view'

export interface ScheduleState {
  view: ScheduleView | null
  /** The last read did not come: what is shown is of `view.at`. */
  failed: boolean
  /** Of another computer: why it did not come (`code` of the refusal). */
  why?: string
  /** It is being read now. */
  isReading?: boolean
  /** When it came, by the clock of this window. */
  readAt: number
}
export interface ScheduleStore {
  get(): ScheduleState
  /** What the person just did, shown before the server answers; the next read says how it stayed. */
  show(change: (view: ScheduleView) => ScheduleView): void
  /** What came with the answer to something that was asked of it: nobody has to ask again how it stayed. */
  take(view: ScheduleView): void
  subscribe(listener: () => void): () => void
  /** One read at a time; what changes while it is on its way is read once more after it. */
  refresh(): Promise<void>
  /** After something was asked of it: it is read, if how it stayed did not come already. */
  settle(): Promise<void>
}

/** `read`: throws, with a `code` when there is one, when it could not be read. */
export function createScheduleStore(read: () => Promise<Partial<ScheduleView>>): ScheduleStore {
  let state: ScheduleState = { view: null, failed: false, readAt: 0 }, inflight: Promise<void> | null = null, again = false, isTaken = false, turn = 0
  const listeners = new Set<() => void>()
  const set = (next: ScheduleState): void => { state = next; for (const listener of listeners) listener() }
  async function load(): Promise<void> {
    const own = ++turn
    set({ ...state, isReading: true })
    try {
      const body = await read()
      if (!Array.isArray(body.groups)) throw new Error('Not a schedule')
      // What came meanwhile with an answer is newer.
      if (own === turn) set({ view: body as ScheduleView, failed: false, readAt: Date.now() })
    } catch (error) { if (own === turn) { const { code } = error as { code?: string }; set({ view: state.view, failed: true, readAt: state.readAt, ...(code ? { why: code } : {}) }) } }
  }
  const store: ScheduleStore = {
    get: () => state,
    show(change) { if (state.view) set({ ...state, view: change(state.view) }) },
    take(view) { turn++; isTaken = true; set({ view, failed: false, readAt: Date.now() }) },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh() {
      if (inflight) { again = true; return inflight }
      inflight = load().finally(() => { inflight = null; if (again) { again = false; void store.refresh() } })
      return inflight
    },
    settle() { if (isTaken) { isTaken = false; return Promise.resolve() } return store.refresh() },
  }
  return store
}
