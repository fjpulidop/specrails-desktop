/**
 * Where a settled run of a built-in recipe is forked to run the host's checks again on a delivery
 * that changed after the run (a base refresh, a conflict recovery).
 *
 * Normally that is the verification after the OpenSpec archive. A run that carried its receipt
 * across the archive (Core `receiptCarry`, mode `trusted`) never visited it: it went
 * `archive-carried` → `done`. Core forks only at a visited node, so such a run forks at
 * `archive-carried` with the archive's committed output corrected to `carried: false`. The
 * condition then routes to the verification, and the suite really runs: the carry is about the
 * tree the archive left, and says nothing about the one verified now. A fork with a state patch
 * also drops Core's own verified record, so nothing can stand on the earlier receipt.
 */
import { BASE_REFRESH_FORK_NODE } from './delivery-base-refresh'
import { FLOW_SPEC_LOOP_ID } from '../../loops/runtime/loop-factory'
import type { DefinitionRunProbe } from '../../loops/runtime/loop-definition-recovery'

/** The verification of the archived candidate, per recipe (Intent → Spec has a second one for a dropped check). */
const FINAL_VERIFICATIONS: Readonly<Record<string, readonly string[]>> = {
  'factory:implement': [BASE_REFRESH_FORK_NODE],
  [FLOW_SPEC_LOOP_ID]: ['verify', 'verify-configured'],
}
const CARRIED_NODE = 'archive-carried'
const ARCHIVE_NODE = 'archive'

export interface DeliveryVerificationCut {
  fromNodePath: string
  scopeId: 'root'
  visit: number
  state?: { $outputs: Record<string, unknown> }
}

type Scope = NonNullable<DefinitionRunProbe['scopes']>[number]

/** Null when the run has no verification after its archive to repeat (it never reached one, or left it to CI). */
export function deliveryVerificationCut(loopId: string | null | undefined, scopes: readonly Scope[] | undefined): DeliveryVerificationCut | null {
  const nodes = FINAL_VERIFICATIONS[loopId ?? '']
  if (!nodes) return null
  const visited = (nodePath: string): Scope | null => (scopes ?? [])
    .filter((scope) => scope.scopeId === 'root' && scope.nodePath === nodePath && Number.isSafeInteger(scope.visits) && scope.visits! > 0)
    .reduce<Scope | null>((last, scope) => !last || scope.visits! > last.visits! ? scope : last, null)
  for (const node of nodes) {
    const scope = visited(node)
    if (scope) return { fromNodePath: node, scopeId: 'root', visit: scope.visits! }
  }
  const carried = visited(CARRIED_NODE), output = visited(ARCHIVE_NODE)?.output
  if (!carried || !output || typeof output !== 'object' || Array.isArray(output) || (output as { carried?: unknown }).carried !== true) return null
  return { fromNodePath: CARRIED_NODE, scopeId: 'root', visit: carried.visits!, state: { $outputs: { [ARCHIVE_NODE]: { ...output, carried: false } } } }
}
