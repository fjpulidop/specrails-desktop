import { deliveryGaps, nextReview, pendingAmendments, undeliveredChanges, type SpecRecord } from '../../specs/domain/spec-record'
import type { Buildable } from '../../specs/domain/spec-ownership'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { chainViews } from '../../harness/runtime/chain-service'
import { proofsNotAccepted, type BuildEnv } from '../../harness/runtime/build-service'
import { railRows, type ConversationFactsReader } from '../../harness/runtime/rail-view'
import { readStoredVerification } from '../../harness/runtime/spec-workspace'
import { inboxItemId, oneLine, type InboxItem, type LimitWaiting } from '../domain'

/**
 * What the Specs of ONE project ask of the person, read from the harness's own
 * records and read models (nothing is decided here):
 *
 * - a Spec that stopped: the rule that stopped it and why;
 * - an amendment the agent asked for with the person present, still unanswered;
 * - a Spec built with the person present whose last verification and review
 *   leave nothing between it and a delivery: publishing waits for their word.
 *   When the reviews ran out and findings still block, only the person can let
 *   it out as it is. Not while its agent is in a turn: it is still working;
 * - a chain that Specrails held (with its reason), or that waits on a Spec that
 *   stopped. A chain the person held themselves needs nobody.
 *
 * What another computer of the person builds asks nothing here: it is decided there, unless
 * that computer is not in the account any more. Then it is asked here, and answered by going on with it here:
 * what it asked, or only that nobody builds it any more. Never that it is ready to go out, as what was verified is there.
 *
 * The delivery reading uses the content of the last verification: the gate
 * itself checks the content as it is when the person gives their word.
 */
export interface SpecInboxHandle {
  project: { id: string; name: string }
  env: BuildEnv
  /** Whether a conversation is in a turn right now; null when nobody can say. */
  facts: ConversationFactsReader | null
}

const base = (handle: SpecInboxHandle, record: SpecRecord) => ({
  projectId: handle.project.id, projectName: handle.project.name, title: record.title, conversationId: record.conversationId ?? null, specId: record.id,
  action: 'open-spec' as const, subjectId: String(record.id),
})

function deliveryWaiting(handle: SpecInboxHandle, record: SpecRecord): InboxItem['delivery'] | null {
  // Building with the person, or delivered with work done since that has not gone out yet.
  const redelivery = record.state === 'delivered' && !!record.delivery?.candidateHash
  if ((record.state !== 'building' && !redelivery) || (record.mode ?? 'live') !== 'live') return null
  if (record.conversationId && handle.facts?.(record.conversationId, record.savedAt ?? record.createdAt)?.turnLive) return null
  const standing = readStoredVerification(handle.env.projectHome, record.id).standing
  if (!standing) return null
  if (redelivery && !undeliveredChanges(record, standing.candidateHash)) return null
  const gaps = deliveryGaps(record, standing.candidateHash, standing, proofsNotAccepted(handle.env, record))
  if (gaps.length === 0) return { waits: 'word' }
  if (nextReview(record) === 'exhausted' && gaps.every(gap => gap.kind === 'findings')) return { waits: 'findings', findings: gaps.flatMap(gap => gap.refs ?? []) }
  return null
}

/**
 * What waits behind a spending limit that is used up, in one project: its rails as the
 * harness shows them while a limit is spent (`paused-limit`), and the chains whose
 * current Spec is one of them. What another computer builds waits for its limits, not for the ones of this one.
 */
export function waitingOnLimit(handle: Omit<SpecInboxHandle, 'project'>): LimitWaiting {
  const paused = new Set(railRows(handle.env, { facts: handle.facts, delivering: () => false, limitSpent: () => 'spent' }).filter(row => row.standing === 'paused-limit' && !handle.env.ownership?.elsewhere({ spec: row.id })).map(row => row.id))
  const chains = paused.size ? chainViews(handle.env).filter(chain => chain.current !== undefined && paused.has(chain.current)).length : 0
  return { rails: paused.size, chains }
}

/** What one Spec asks, whoever builds it. */
function askedBy(handle: SpecInboxHandle, record: SpecRecord, nowIso: string): InboxItem[] {
  const items: InboxItem[] = []
  if (record.state === 'stopped' && record.stop) {
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'stopped', String(record.id)), kind: 'stopped',
      detail: oneLine(record.stop.reason, 200), at: record.stop.at, version: `stopped:${record.stop.rule}:${record.stop.at}`,
      stop: { rule: record.stop.rule, reason: record.stop.reason },
    })
  }
  for (const amendment of pendingAmendments(record)) {
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'amendment', `${record.id}:${amendment.id}`), kind: 'amendment',
      detail: oneLine(amendment.reason, 200), at: amendment.at, version: `amendment:${amendment.id}`,
      amendment: { id: amendment.id, change: amendment.change, criterionId: amendment.criterionId, ...(amendment.after ? { text: amendment.after } : {}), reason: amendment.reason },
    })
  }
  const delivery = deliveryWaiting(handle, record)
  if (delivery) {
    const standing = readStoredVerification(handle.env.projectHome, record.id).standing
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'delivery', String(record.id)), kind: 'delivery',
      detail: null, at: record.updatedAt ?? nowIso, version: `delivery:${delivery.waits}:${standing?.candidateHash ?? ''}`,
      delivery,
    })
  }
  return items
}

/** The other computer that has it. Unless it is not in the account any more (`left`), what it asks is answered there. */
function holderOf({ env: { ownership } }: SpecInboxHandle, item: Buildable): { name: string; left: boolean } | null {
  const name = ownership?.elsewhere(item)
  return name ? { name, left: !!ownership!.abandoned?.(item) } : null
}
/** Nobody goes on with it. Told once for each computer that leaves it so. */
const abandonedBy = (projectId: string, id: string, computer: string) => ({ id: inboxItemId(projectId, 'abandoned', id), kind: 'abandoned' as const, detail: null, version: `abandoned:${computer}`, computer })

export function specInboxItems(handle: SpecInboxHandle, nowIso: string): InboxItem[] {
  const items: InboxItem[] = [], stopped = new Set<number>()
  /** The Specs of a computer that left that are told by themselves. */
  const told = new Set<number>()
  for (const record of listSpecRecords(handle.env.projectHome)) {
    let asked = askedBy(handle, record, nowIso)
    if (!asked.length && record.state !== 'building') continue
    const holder = holderOf(handle, { spec: record.id })
    if (holder && !holder.left) continue
    if (holder) {
      asked = asked.filter(item => item.kind !== 'delivery')
      if (!asked.length && record.state === 'building') asked = [{ ...base(handle, record), ...abandonedBy(handle.project.id, String(record.id), holder.name), at: record.updatedAt ?? nowIso }]
      if (asked.length) told.add(record.id)
    }
    if (record.state === 'stopped') stopped.add(record.id)
    items.push(...asked)
  }
  for (const chain of chainViews(handle.env)) {
    const heldBySpecrails = chain.standing === 'held' && !!chain.heldReason, underWay = chain.standing === 'working' || chain.standing === 'checks'
    if (chain.standing !== 'stopped' && !heldBySpecrails && !underWay) continue
    const holder = holderOf(handle, { chain: chain.id })
    if (holder && !holder.left) continue
    if (underWay) {
      // Going on with the Spec it is on brings the whole chain: with an item of its own, nothing is left to say.
      if (holder && !(chain.current && told.has(chain.current))) {
        items.push({
          ...abandonedBy(handle.project.id, chain.id, holder.name), projectId: handle.project.id, projectName: handle.project.name, title: chain.name, at: chain.updatedAt,
          action: 'open-chain', subjectId: chain.id, conversationId: chain.conversationId ?? null, ...(chain.current ? { specId: chain.current } : {}),
        })
      }
      continue
    }
    // A chain that waits on a stopped Spec adds nothing the Spec's own item does not say, except that others wait behind it.
    const behind = chain.total - chain.done - 1
    if (chain.standing === 'stopped' && (behind <= 0 || !chain.current || !stopped.has(chain.current))) continue
    const current = chain.members.find(member => member.id === chain.current)
    // What stopped its Spec is all that this one waits for: holding it or going on with it on this computer asks nothing new.
    const since = chain.standing === 'stopped' && current?.stop ? current.stop.at : chain.updatedAt
    items.push({
      id: inboxItemId(handle.project.id, 'chain', chain.id), projectId: handle.project.id, projectName: handle.project.name, kind: 'chain',
      title: chain.name, detail: oneLine(heldBySpecrails ? chain.heldReason : current?.title, 200), at: chain.updatedAt,
      version: `chain:${chain.standing}:${chain.current ?? ''}:${since}`, action: 'open-chain', subjectId: chain.id,
      conversationId: chain.conversationId ?? null, ...(chain.current ? { specId: chain.current } : {}),
      chain: { id: chain.id, name: chain.name, standing: heldBySpecrails ? 'held' : 'stopped', ...(chain.heldReason ? { heldReason: chain.heldReason } : {}), ...(chain.current ? { current: chain.current } : {}), done: chain.done, total: chain.total },
    })
  }
  return items
}
