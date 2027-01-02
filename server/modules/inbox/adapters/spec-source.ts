import { pendingAmendments, type SpecRecord } from '../../specs/domain/spec-record'
import { askedOnce, unanswered, type IntentView, type PlanView } from '../../specs/domain/intent-card'
import type { Buildable } from '../../specs/domain/spec-ownership'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { onBoard } from '../../specs/runtime/spec-records'
import { chainViews, type ChainView } from '../../harness/runtime/chain-service'
import { summaryOf } from '../../harness/runtime/intent-shown'
import { restOf } from '../../harness/runtime/rest-asked'
import { waitsForThem, yesOn } from '../../harness/runtime/kept-agreements'
import type { BuildEnv } from '../../harness/runtime/build-service'
import { deliveryWaiting } from '../../harness/runtime/delivery-waiting'
import { railRows, type ConversationFactsReader } from '../../harness/runtime/rail-view'
import { isDelivering } from '../../harness/runtime/running-jobs'
import { isRail, readRailState } from '../../harness/runtime/rail-supervisor'
import { inboxItemId, oneLine, type InboxIntent, type InboxItem, type LimitWaiting } from '../domain'

/**
 * What the Specs of ONE project ask of the person, read from the harness's own
 * records and read models (nothing is decided here):
 *
 * - a Spec that stopped: the rule that stopped it and why;
 * - an amendment the agent asked for with the person present, still unanswered;
 * - an Intent that waits for the person's yes, or for an answer only they can
 *   give; a plan that is still to be agreed to is one item. Not while it is
 *   read or the agent of its mission is in a turn, nor when their yes is given
 *   and only waits for it to be read, nor once the mission was put
 *   away: like the mission itself, it asks where its mission is. When their yes
 *   waited and held no more, it says so. One from before Intents were read by
 *   themselves says nothing until it is read;
 * - a Spec, or a plan, they said yes to building and that could not start:
 *   until they start it or give it up;
 * - a Spec built with the person present whose last verification and review
 *   leave nothing between it and a delivery: publishing waits for their word.
 *   When the reviews ran out and findings still block, only the person can let
 *   it out as it is. Not while its agent is in a turn, still working, nor while
 *   it is going out;
 * - a chain that Specrails held (with its reason), or that waits on a Spec that
 *   stopped. A chain the person held themselves needs nobody;
 * - a plan that ended, once for all of it, for as long as something of it is not merged.
 *
 * A Spec whose card is in the trash keeps its record, with all that it asked: it asks nothing until it comes back, and its chain goes on without it.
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
  /** The mission is archived, deleted or on another computer: nothing is asked here for it. */
  isAway?(conversationId: string): boolean
  /** What the person types to sign in to an engine, or to git, given what it said. */
  signInCommand?(of: string, said: string): string | undefined
}

const base = (handle: SpecInboxHandle, record: SpecRecord) => ({
  projectId: handle.project.id, projectName: handle.project.name, title: record.title, conversationId: record.conversationId ?? null, specId: record.id,
  action: 'open-spec' as const, subjectId: String(record.id),
})

/**
 * What waits behind a spending limit that is used up, in one project: its rails as the
 * harness shows them while a limit is spent (`paused-limit`), and the chains whose
 * current Spec is one of them. What another computer builds waits for its limits, not for the ones of this one.
 */
export function waitingOnLimit(handle: SpecInboxHandle): LimitWaiting {
  const paused = new Set(railRows(handle.env, { facts: handle.facts, delivering: id => isDelivering(handle.project.id, id), limitSpent: () => 'spent' }).filter(row => row.standing === 'paused-limit' && !handle.env.ownership?.elsewhere({ spec: row.id })).map(row => row.id))
  const chains = paused.size ? chainViews(handle.env).filter(chain => chain.current !== undefined && paused.has(chain.current)).length : 0
  return { rails: paused.size, chains }
}

/** What one Spec asks, whoever builds it. `chain`: the one it is a step of. */
function askedBy(handle: SpecInboxHandle, record: SpecRecord, chain: ChainView | undefined, nowIso: string): InboxItem[] {
  const items: InboxItem[] = []
  if (record.state === 'saved' && record.notStarted) {
    const { at, ...start } = record.notStarted
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'start', chain?.id ?? String(record.id)), kind: 'start', detail: oneLine(start.reason, 200), at, version: `start:${at}`, start,
      ...(chain ? { title: chain.name, action: 'open-chain' as const, subjectId: chain.id, conversationId: chain.conversationId ?? record.conversationId ?? null } : {}),
    })
  }
  if (record.state === 'stopped' && record.stop) {
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'stopped', String(record.id)), kind: 'stopped',
      detail: oneLine(record.stop.reason, 200), at: record.stop.at, version: `stopped:${record.stop.rule}:${record.stop.at}`,
      stop: { rule: record.stop.rule, reason: record.stop.reason, ...(record.stop.code ? { code: record.stop.code } : {}) },
    })
  }
  for (const amendment of pendingAmendments(record)) {
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'amendment', `${record.id}:${amendment.id}`), kind: 'amendment',
      detail: oneLine(amendment.reason, 200), at: amendment.at, version: `amendment:${amendment.id}`,
      amendment: { id: amendment.id, change: amendment.change, criterionId: amendment.criterionId, ...(amendment.after ? { text: amendment.after } : {}), reason: amendment.reason },
    })
  }
  // One of the Specs that wait for the same asks for all of them.
  const asks = isRail(record) ? readRailState(handle.env, record.id)?.asks : undefined
  if (asks) {
    const command = asks.why === 'signin' ? handle.signInCommand?.(asks.of, asks.said) : undefined
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'engine', asks.of), kind: 'engine', title: asks.of,
      detail: oneLine(asks.said, 200), at: asks.since, version: `engine:${asks.why}:${asks.since}`, action: 'retry-engine', engine: { of: asks.of, why: asks.why, ...(command ? { command } : {}) },
    })
  }
  const waiting = deliveryWaiting(handle.env, handle.facts, record, isDelivering(handle.project.id, record.id))
  if (waiting) {
    const { content, ...delivery } = waiting
    items.push({
      ...base(handle, record), id: inboxItemId(handle.project.id, 'delivery', String(record.id)), kind: 'delivery',
      detail: null, at: record.updatedAt ?? nowIso, version: `delivery:${delivery.waits}:${content}`,
      delivery,
    })
  }
  return items
}

const isWaiting = (stage: IntentView['stage'] | undefined): stage is InboxIntent['stage'] => stage === 'ready' || stage === 'asks' || stage === 'unread' || stage === 'failed'
/** The Intents that wait for the person: each plan as one, then the ones that are in none. */
function intentsWaiting(handle: SpecInboxHandle, records: readonly SpecRecord[], chains: readonly ChainView[], nowIso: string): InboxItem[] {
  const { env, project, facts, isAway } = handle, items: InboxItem[] = [], planned = new Set<number>()
  const add = (steps: readonly SpecRecord[], view: IntentView | PlanView | undefined, item: Pick<InboxItem, 'title' | 'action' | 'subjectId' | 'conversationId'>): void => {
    const { conversationId } = item, asking = steps.find(step => unanswered(step).length) ?? steps[0]!, [first] = unanswered(asking)
    if (!view || !isWaiting(view.stage) || steps.some(step => !step.reading || isAskedThere(handle, step.id))) return
    if (conversationId && (isAway?.(conversationId) || facts?.(conversationId, asking.createdAt)?.turnLive)) return
    // Their yes is given, and it goes on by itself once it can be read. Only a session is theirs to open, and an answer to give.
    const { kept, lapsed } = yesOn(env, item.action === 'open-chain' ? { chain: item.subjectId } : { spec: asking.id })
    if (!waitsForThem(kept, view.stage === 'asks')) return
    const more = steps.flatMap(step => { const rest = restOf(env, step); return rest && rest.state !== 'writing' ? [{ spec: step.id, state: rest.state }] : [] })[0]
    items.push({
      ...item, id: inboxItemId(project.id, 'intent', item.subjectId), projectId: project.id, projectName: project.name, kind: 'intent', specId: asking.id,
      detail: oneLine(first?.question, 200), at: steps.map(step => step.updatedAt ?? nowIso).sort().at(-1)!, version: `intent:${view.version}${lapsed ? `:${lapsed.at}` : ''}`,
      intent: { stage: view.stage, asks: askedOnce(steps, unanswered).length, ...(lapsed ? { lapsed } : {}), ...(view.stage === 'asks' && 'first' in view && view.first ? { starts: view.first.stage } : {}), ...(first ? { first: { question: asking.openQuestions.indexOf(first), asked: first.question, ...(first.options?.length ? { options: first.options.map(option => option.text) } : {}) } } : {}), ...(more ? { rest: more } : {}) },
    })
  }
  for (const chain of chains) {
    // Once it is under way, one that is still an Intent asks for them when its turn comes.
    if (chain.state === 'running' || chain.state === 'held') for (const { id } of chain.members) if (id !== chain.current) planned.add(id)
    if (!chain.intent) continue
    const ids = new Set(chain.members.map(member => member.id)), steps = records.filter(record => ids.has(record.id) && record.state === 'intent')
    for (const id of ids) planned.add(id)
    if (steps.length) add(steps, chain.intent, { title: chain.name, action: 'open-chain', subjectId: chain.id, conversationId: chain.conversationId ?? steps[0]!.conversationId ?? null })
  }
  for (const record of records) if (record.state === 'intent' && record.reading && !planned.has(record.id)) add([record], summaryOf(env, record).intent, base(handle, record))
  return items
}

/** The other computer that has it. Unless it is not in the account any more (`left`), what it asks is answered there. */
function holderOf({ env: { ownership } }: SpecInboxHandle, item: Buildable): { name: string; left: boolean } | null {
  const name = ownership?.elsewhere(item)
  return name ? { name, left: !!ownership!.abandoned?.(item) } : null
}
const isAskedThere = (handle: SpecInboxHandle, spec: number): boolean => { const holder = holderOf(handle, { spec }); return !!holder && !holder.left }
/** Nobody goes on with it. Told once for each computer that leaves it so. */
const abandonedBy = (projectId: string, id: string, computer: string) => ({ id: inboxItemId(projectId, 'abandoned', id), kind: 'abandoned' as const, detail: null, version: `abandoned:${computer}`, computer })

export function specInboxItems(handle: SpecInboxHandle, nowIso: string): InboxItem[] {
  const records = listSpecRecords(handle.env.projectHome), here = onBoard(handle.env), chains = chainViews(handle.env)
  const items = intentsWaiting(handle, records.filter(record => record.state === 'intent').filter(here), chains, nowIso), stopped = new Set<number>()
  /** The Specs of a computer that left that are told by themselves. */
  const told = new Set<number>()
  for (const record of records) {
    let asked = askedBy(handle, record, chains.find(chain => chain.members.some(({ id }) => id === record.id)), nowIso)
    if (!asked.length && record.state !== 'building') continue
    const holder = holderOf(handle, { spec: record.id })
    if (holder && !holder.left) continue
    if (holder) {
      asked = asked.filter(item => item.kind !== 'delivery')
      if (!asked.length && record.state === 'building') asked = [{ ...base(handle, record), ...abandonedBy(handle.project.id, String(record.id), holder.name), at: record.updatedAt ?? nowIso }]
    }
    if (record.state === 'stopped') stopped.add(record.id)
    if (!asked.length || !here(record)) continue
    if (holder) told.add(record.id)
    items.push(...asked)
  }
  for (const chain of chains) {
    const heldBySpecrails = chain.standing === 'held' && !!chain.heldReason, underWay = chain.standing === 'working' || chain.standing === 'checks'
    const isUnmerged = chain.standing === 'done' && chain.members.some(member => member.state === 'delivered')
    if (chain.standing !== 'stopped' && !heldBySpecrails && !underWay && !isUnmerged) continue
    const holder = holderOf(handle, { chain: chain.id })
    if (holder && !holder.left) continue
    if (isUnmerged) {
      const at = chain.doneAt ?? chain.updatedAt
      items.push({
        id: inboxItemId(handle.project.id, 'finished', chain.id), projectId: handle.project.id, projectName: handle.project.name, kind: 'finished', title: chain.name, detail: null, at,
        version: `finished:${at}`, action: 'open-chain', subjectId: chain.id, conversationId: chain.conversationId ?? null, specId: chain.members.at(-1)!.id,
        chain: { id: chain.id, name: chain.name, standing: 'done', done: chain.done, total: chain.total },
      })
      continue
    }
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
      chain: { id: chain.id, name: chain.name, standing: heldBySpecrails ? 'held' : 'stopped', ...(chain.heldReason ? { heldReason: chain.heldReason } : {}), ...(chain.heldStart ? { heldStart: chain.heldStart } : {}), ...(chain.current ? { current: chain.current } : {}), done: chain.done, total: chain.total },
    })
  }
  return items
}
