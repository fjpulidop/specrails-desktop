/** What the agent of a mission proposes for an hour on another computer of the person: which one it is, and its schedule, asked through Cloud. */
import { scheduleOf } from './modules/cloud-profiles/adapters/http'
import type { CloudProfiles } from './modules/cloud-profiles/runtime/service'
import type { PlanComputer } from './modules/schedule/adapters/plan-http'

/** By its id or its name. Null: it is this one. Undefined: there is none, or more than one with that name. */
export function computerNamed(cloud: Pick<CloudProfiles, 'view' | 'scheduleThere'> | null, said: string): PlanComputer | null | undefined {
  const all = cloud?.view().computers.filter(({ phone, state }) => !phone && state === 'approved') ?? [], lower = said.toLowerCase()
  const same = all.filter(({ id }) => id === said), found = same.length ? same : all.filter(({ name }) => name?.trim().toLowerCase() === lower), [one] = found
  if (!cloud || !one || found.length > 1) return undefined
  return one.here ? null : { id: one.id, name: one.name?.trim() || one.id, ask: (path, body) => scheduleOf(cloud, one.id, { method: 'POST', path, body }) }
}
