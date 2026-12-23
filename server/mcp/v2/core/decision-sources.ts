import type { InboxItem } from '../../../modules/inbox'
import { holdKey, holdParams, type Elsewhere } from './cloud'
import type { HoldDraft, OfferDraft } from './decision-state'
import type { Ref } from './refs'
import { statusFromChain, type CanonicalStatus } from './status-map'

/**
 * Domain rules → decision-ready offers. Everything here is a PURE projection
 * of what the harness already decided (a Spec stopped, an amendment waits, a
 * delivery waits for the person's word, a chain is held): MCP adds no policy.
 * Each offer's `call` is the catalog call that performs it; a caller
 * (`specrails_inbox(act)`, an agent, the phone) runs it as is. Every change
 * goes through `specrails_specs(record)`, where the harness's own rules apply
 * again: an offer that is no longer legal is refused there, with the reason.
 *
 * Offer ids are stable per entity: `build.alone`, `amendment.accept`, `deliver`…
 */

const SPECS = 'specrails_specs'

export interface Projected {
  status: CanonicalStatus
  hold?: HoldDraft
  offers: OfferDraft[]
  recommended?: string
}

const record = (ref: Ref, options?: Record<string, unknown>): OfferDraft['call'] => ({ tool: SPECS, args: { action: 'record', ref, ...(options ? { options } : {}) } })
const open = (ref: Ref): OfferDraft => ({ id: 'open', labelKey: 'core.offer.spec.open', call: record(ref) })

/**
 * What another of the person's computers has, whatever its state: here it is only read, so nothing that would
 * start, change or deliver it is offered, only taking it over. `spec`: the Spec a chain's own item is about.
 * Of a computer that is not in the account any more nothing is running: it waits for the person.
 */
export function projectElsewhere(ref: Ref, status: CanonicalStatus, there: Elsewhere, spec: Ref | null = ref): Projected {
  return {
    status: there.left && status === 'running' ? 'needs_you' : status,
    hold: { kind: 'elsewhere', ...(there.chain ? { code: 'chain' } : {}), reasonKey: holdKey(there), params: holdParams(there), since: null },
    offers: [
      { id: 'take_over', labelKey: there.left ? 'core.offer.left.take_over' : there.chain ? 'core.offer.chain.take_over' : 'core.offer.spec.take_over', labelParams: { computer: there.computer }, call: { tool: 'specrails_projects', args: { action: 'profiles', ref, options: { op: 'take_over' } } } },
      ...(spec ? [open(spec)] : []),
    ],
    ...(spec ? { recommended: 'open' } : {}),
  }
}

/** A Spec that stopped: build it again alone or with the person, give it more room, or discard it. */
export function projectStopped(ref: Ref, stop: { rule: string; reason: string }, since: string): Projected {
  const offers: OfferDraft[] = [
    { id: 'build.alone', labelKey: 'core.offer.spec.build_alone', call: record(ref, { op: 'start', mode: 'alone' }) },
    { id: 'build.live', labelKey: 'core.offer.spec.build_live', call: record(ref, { op: 'start', mode: 'live' }) },
    // The limit ran out: the person may give this Spec a larger one before it goes on.
    ...(stop.rule === 'budget' ? [{ id: 'limit.raise', labelKey: 'core.offer.spec.raise_limit', call: record(ref, { op: 'rule', rule: 'budget' }), needs: ['options.value'] }] : []),
    { id: 'discard', labelKey: 'core.offer.spec.discard', call: record(ref, { op: 'discard' }) },
    open(ref),
  ]
  // A stop the supervisor wrote (a limit, no progress, Specrails failing) is said in the person's language; a reason the
  // agent or the person wrote is theirs, word for word.
  const worded = stop.rule === 'budget' || stop.rule === 'noProgress' || stop.rule === 'specrailsFailure' || stop.rule === 'prClosed' || stop.rule === 'missionElsewhere' || stop.rule === 'missionArchived'
  return { status: 'needs_you', hold: { kind: 'stopped', code: stop.rule, reasonKey: worded ? `core.hold.stopped_why.${stop.rule}` : 'core.hold.stopped', params: { reason: stop.reason }, since }, offers }
}

/** An amendment that waits: the person accepts it or says no. */
export function projectAmendment(ref: Ref, amendment: { id: string }, since: string): Projected {
  return {
    status: 'needs_you',
    hold: { kind: 'amendment', since },
    offers: [
      { id: 'amendment.accept', labelKey: 'core.offer.amendment.accept', call: record(ref, { op: 'answer', amendment: amendment.id, accept: true }) },
      { id: 'amendment.reject', labelKey: 'core.offer.amendment.reject', call: record(ref, { op: 'answer', amendment: amendment.id, accept: false }) },
      open(ref),
    ],
  }
}

/** A delivery that waits for the person's word; with findings still open it goes out only if they say so. */
export function projectDelivery(ref: Ref, waits: 'word' | 'findings', since: string): Projected {
  const offers: OfferDraft[] = waits === 'findings'
    ? [{ id: 'deliver.with_findings', labelKey: 'core.offer.spec.deliver_with_findings', call: record(ref, { op: 'deliver', accept: true }) }, open(ref)]
    : [{ id: 'deliver', labelKey: 'core.offer.spec.deliver', call: record(ref, { op: 'deliver' }) }, open(ref)]
  return { status: 'ready_for_review', hold: { kind: 'delivery', ...(waits === 'findings' ? { code: 'findings' } : {}), since }, offers, ...(waits === 'word' ? { recommended: 'deliver' } : {}) }
}

/** A chain that waits: the Spec that stopped it, or launching it again after Specrails held it. */
export function projectChain(project: string, chain: NonNullable<InboxItem['chain']>, specRef: Ref | null, since: string): Projected {
  const call = (op: string): OfferDraft['call'] => ({ tool: SPECS, args: { action: 'record', project, options: { op, chain: chain.id } } })
  if (chain.standing === 'held' || chain.heldReason === 'prClosed') {
    const closed = chain.heldReason === 'prClosed'
    return {
      status: statusFromChain('held', true),
      hold: { kind: 'chain', code: closed ? 'prClosed' : 'specrails', reasonKey: closed ? 'core.hold.chain.pr_closed' : 'core.hold.chain.held', params: { reason: chain.heldReason ?? '' }, since },
      offers: [
        { id: 'chain.launch', labelKey: 'core.offer.chain.launch', call: call('launch_chain') },
        closed ? { id: 'chain.discard', labelKey: 'core.offer.chain.discard', call: call('discard_chain') } : { id: 'chain.dissolve', labelKey: 'core.offer.chain.dissolve', call: call('dissolve_chain') },
        ...(specRef ? [open(specRef)] : []),
      ],
    }
  }
  return {
    status: statusFromChain('stopped'),
    hold: { kind: 'chain', code: 'stopped', reasonKey: 'core.hold.chain.stopped', params: { spec: chain.current ?? '' }, since },
    offers: specRef ? [open(specRef)] : [],
  }
}
