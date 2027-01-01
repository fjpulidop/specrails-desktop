/**
 * How a Spec that is built with nobody present stands, for the answers that show one: its record only says that it is being
 * built, and its rail may be at rest. As the app shows it, from the rails of its project (`GET /spec-rails`).
 */
import type { ProjectRow } from '../../../desktop-db'
import { holdReason } from './decision-state'
import { projectAtRest } from './decision-sources'
import { api } from './loopback'
import type { Ref } from './refs'
import type { V2CallContext } from './registry'
import type { CanonicalStatus } from './status-map'
import { rowsOf, type Row } from './text'

/**
 * Why a rail is at rest, for a row of a list, in the shape of a decision state's hold; nothing when it is not. What can be
 * done about it is in the state of the Spec, or of its chain: once is enough for all that wait for the same.
 */
export function atRest(ctx: V2CallContext, ref: Ref, rail: Row): { status?: CanonicalStatus; hold?: Row } {
  const rest = projectAtRest(ref, rail)
  return rest ? { status: rest.status, hold: { ...rest.hold, reason: holdReason(rest.hold, ctx.v2.t) } } : {}
}

/** The summary of a Spec with how its rail stands (`standing`, `wait`), while it is being built alone. Without an answer it is told as it was. */
export async function withRail(ctx: V2CallContext, project: Pick<ProjectRow, 'id'>, summary: Row): Promise<Row> {
  if (summary.state !== 'building' || summary.mode !== 'alone') return summary
  const { rails } = await api(ctx, 'GET', `/projects/${encodeURIComponent(project.id)}/spec-rails`).catch((): Row => ({}))
  const rail = rowsOf(rails).find(({ id }) => id === summary.id)
  return rail ? { ...summary, standing: rail.standing, ...(rail.wait ? { wait: rail.wait } : {}) } : summary
}
