// ─── An inbox item's kind in the run-state vocabulary ─────────────────────────

import type { RunState } from '../../../components/ui/run-state/run-state'
import type { InboxKind } from './inbox-model'

const INBOX_KIND_RUN_STATE = {
  // A rule (or the person) stopped the Spec: it waits for someone to look.
  stopped: 'blocked',
  // The agent asked to change a criterion and waits for the answer.
  amendment: 'needs-input',
  // Everything passes: publishing waits for the person's word.
  delivery: 'review',
  // An Intent waits for the person to agree to it (one that asks them something waits for the answer, below).
  intent: 'review',
  // They agreed to have it built and it could not start: nobody builds it.
  start: 'blocked',
  // A chain waits on one of its Specs (a held chain is paused, below).
  chain: 'blocked',
  // A plan is all built: what it delivered waits to be merged.
  finished: 'done',
  // The computer that was building it is not the person's any more: nobody goes on with it.
  abandoned: 'blocked',
  // A reached spend limit paused the work until the limit moves.
  limit: 'paused',
  // A mission card (network wait) waits on the person's decision.
  mission: 'needs-input',
  // An engine that the Specs built alone wait for: none of them goes on until somebody puts it right.
  engine: 'blocked',
  // Something that has an hour lacks what only the person can put right.
  missing: 'needs-input',
  // What did not start by its hour limit, or a list that stopped: it waits for their word.
  left: 'paused',
} as const satisfies Record<InboxKind, RunState>

/** A chain Specrails held is paused, not blocked. */
export function inboxItemRunState(item: { kind: InboxKind; chain?: { standing: string } | null; intent?: { asks: number } | null }): RunState {
  if (item.kind === 'chain' && item.chain?.standing === 'held') return 'paused'
  if (item.kind === 'intent' && item.intent?.asks) return 'needs-input'
  return INBOX_KIND_RUN_STATE[item.kind]
}
