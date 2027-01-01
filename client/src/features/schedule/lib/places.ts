/**
 * Where something is scheduled: this computer, or another one of the person. Everything that shows or changes a schedule does it in one of
 * them, with the same routes: those of another computer go through Cloud (`/api/cloud/computers/:id/schedule`), and each change brings how
 * everything is there. No React here (see hooks/usePlace.tsx).
 */
import { ask, createScheduleApi, type ScheduleApi } from './schedule-api'
import { createScheduleStore, type ScheduleStore } from './schedule-store'
import type { ScheduleView } from './view'

export interface SchedulePlace { /** Null: this one. */ computer: { id: string; name: string } | null; store: ScheduleStore; api: ScheduleApi }

export const HERE: SchedulePlace = {
  computer: null,
  store: createScheduleStore(() => ask('GET', '/api/schedule')),
  api: createScheduleApi({
    ask: (method, path, body) => ask(method, `/api/schedule${path}`, body),
    retry: (projectId, specId) => ask('POST', `/api/projects/${projectId}/tickets/${specId}/build/retry`),
    settings: (change) => ask('PUT', '/api/settings', change),
  }),
}

const places = new Map<string, SchedulePlace>()
/** The same one each time for the same computer: what was read of it is still there when somebody comes back. */
export function placeOf(computer: { id: string; name: string } | null): SchedulePlace {
  if (!computer) return HERE
  const known = places.get(computer.id)
  if (known?.computer?.name === computer.name) return known
  const at = `/api/cloud/computers/${encodeURIComponent(computer.id)}/schedule`
  const there = async <Answer,>(method: string, path: string, body?: unknown): Promise<Answer> => {
    const { answer, view } = await ask<{ answer: Answer; view?: ScheduleView }>(method, `${at}${path}`, body)
    if (view) store.take(view)
    return answer
  }
  const store = known?.store ?? createScheduleStore(() => there('GET', ''))
  const place: SchedulePlace = { computer, store, api: known?.api ?? createScheduleApi({ ask: there, retry: (projectId, spec) => there('POST', '/retry', { projectId, spec }), settings: (change) => there('PUT', '/settings', change) }) }
  places.set(computer.id, place)
  return place
}
