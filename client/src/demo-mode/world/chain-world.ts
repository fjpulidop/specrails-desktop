/**
 * The demo's chains: several saved Specs in order, launched at once and built one after another.
 *
 * What may be done to a chain and what it does next is the real domain (`spec-chain.ts`). Here it is
 * kept in memory, shown as the server shows it, and moved on whenever one of its Specs changes.
 */
import {
  adoptChain, atWork, chainListOrder, chainOfSpec, chainPlace, chainProgress, chainStep, changeChain, finishChain, holdChain, launchChain, memberFinished, newChain, personStartRefusal,
  SpecChainError, type ChainInput, type ChainMember, type SpecChain,
} from '../../../../server/modules/specs/domain/spec-chain'
import { archivedChain } from '../../../../server/modules/specs/domain/rail-archive'
import { planView } from '../../../../server/modules/specs/domain/intent-card'
import { discardSpec, setRule, SpecRecordError, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { buildWorld, DemoRefusal, takenReason } from './build-world'
import { chainItem, computers, specItem } from './computers'
import { broadcast } from './live'
import { projectWorld } from './project-world'
import { demoHash, keptYes, specWorld, summarize } from './spec-world'

const chains = new Map<string, SpecChain>()
/** The number of the last chain: that of one that is gone is not used again. */
let count = 0
/** Auto Check of whole plans, as the server runs it (`plan-auto-check-service.ts`). */
interface PlanWalk { state: 'running' | 'done' | 'stopped'; startedAt: string; total: number; done: number; current?: number; left: number[] }
const walks = new Map<string, PlanWalk>()
let pace = 1
let watching: (() => void) | undefined
let looking = false

const now = (): string => new Date().toISOString()
const load = (id: string): SpecChain => chains.get(id) ?? (() => { throw new SpecChainError('unknown-chain', `There is no chain ${id}`) })()
const member = (record: SpecRecord): ChainMember => ({
  id: record.id, title: record.title, state: record.state, ...(record.mode ? { mode: record.mode } : {}), ...(buildWorld.finished(record.id) ? { railFinished: true } : {}),
  ...(record.state === 'stopped' && record.stop?.rule === 'prClosed' ? { prClosed: true } : {}),
})
const recordsOf = (chain: SpecChain): SpecRecord[] => chain.specs.flatMap(id => specWorld.get(id) ?? [])
const membersOf = (chain: SpecChain): ChainMember[] => recordsOf(chain).map(member)
const find = (id: number): ChainMember | undefined => { const record = specWorld.get(id); return record && member(record) }
const taken = (id: number): string | undefined => chainOfSpec([...chains.values()], id)?.id
const branchOf = (chain: SpecChain): string => `feat/${chain.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `chain-${chain.id}`}`

/** Every Spec of a chain goes out in one pull request: its own, in the repository of the first. */
const pullRequestOf = (chain: SpecChain): string => `https://github.com/example/${projectWorld.repositoriesOf(recordsOf(chain)[0]!)[0]!.name}/pull/${139 + Number(chain.id.slice(1))}`

const intentsOf = (chain: SpecChain): number[] => recordsOf(chain).filter(record => record.state === 'intent').map(record => record.id)
function autoCheckOf(record: SpecRecord) {
  const run = record.state === 'intent' || record.state === 'saved' ? record.autoCheck : undefined
  if (!run) return {}
  const settled: Partial<Record<(typeof run.changes)[number]['kind'], number>> = {}
  for (const { kind } of run.changes) settled[kind] = (settled[kind] ?? 0) + 1
  return { autoCheck: { state: run.state, pass: run.pass, maxPasses: run.maxPasses, ...(run.reason ? { reason: run.reason } : {}), settled } }
}

/** What GET …/spec-chains answers of one: itself, how far it is, and each of its Specs. */
function view(chain: SpecChain) {
  const records = recordsOf(chain), members = records.map(member)
  const begun = records.some(record => record.state !== 'intent' && record.state !== 'saved')
  const prUrl = records.map(record => record.delivery?.prUrl).filter(Boolean).pop()
  // A plan: how all it still has to agree to stands together.
  const intents = chain.state === 'draft' ? records.filter(record => record.state === 'intent') : [], next = atWork(members), starts = records.find(({ id }) => id === next?.id)
  return {
    ...chain, ...chainProgress(chain, members), ...(begun ? { branch: branchOf(chain) } : {}), ...(prUrl ? { prUrl } : {}), builtBy: chain.engine ?? { provider: 'claude' }, ...(walks.has(chain.id) ? { autoCheck: walks.get(chain.id)! } : {}),
    ...(intents.length ? { intent: planView(intents, demoHash, starts && { starts }) } : {}), kept: keptYes.get(chain.id) ?? null,
    members: records.map((record, index) => {
      const { criteria } = summarize(record), standing = buildWorld.standing(record), waitsFor = chainPlace(chain, members, record.id)?.waitsFor
      return {
        ...members[index]!, ...(record.conversationId ? { conversationId: record.conversationId } : {}), criteria: { total: criteria.total, proven: criteria.proven },
        ...(record.state === 'stopped' && record.stop ? { stop: record.stop } : {}), finished: memberFinished(members[index]!), ...(waitsFor ? { waitsFor } : {}), ...(standing ? { standing } : {}), ...autoCheckOf(record),
      }
    }),
  }
}

const homeOf = (chain: SpecChain): string => projectWorld.homeOf(chain.specs[0]!)

function write(chain: SpecChain): SpecChain {
  chains.set(chain.id, chain)
  broadcast({ type: 'spec_chain_updated', projectId: homeOf(chain), chainId: chain.id, chain: view(chain) })
  return chain
}
function forget(id: string): void {
  const projectId = homeOf(load(id))
  chains.delete(id)
  broadcast({ type: 'spec_chain_updated', projectId, chainId: id, chain: null })
}

/** Each launched chain starts the Spec whose turn it is, or ends when none is left. One of a computer that left waits. */
function supervise(): void {
  for (const chain of [...chains.values()]) {
    const holder = computers.of(chainItem(chain.id)), step = chainStep(chain, membersOf(chain))
    if (holder && computers.hasLeft(holder)) continue
    if (step.kind === 'start') buildWorld.start(step.id, 'alone', undefined)
    else if (step.kind === 'done') write(finishChain(chain, now()))
  }
}
/** A Spec changed, or a chain was launched: a moment later the chains are looked at, once. */
function look(): void {
  if (looking) return
  looking = true
  window.setTimeout(() => { looking = false; supervise() }, pace * 900)
}

export const chainWorld = {
  reset(seed: readonly SpecChain[], options: { pace?: number } = {}): void {
    watching?.()
    chains.clear()
    walks.clear()
    for (const chain of seed) chains.set(chain.id, chain)
    count = seed.length
    pace = options.pace ?? 1
    watching = specWorld.onChange(record => { if (taken(record.id)) look() })
  },
  /** The branch and pull request a Spec shares with its chain. */
  shared(id: number): { chain: string; branch: string; prUrl: string } | undefined {
    const chain = chainOfSpec([...chains.values()], id)
    return chain && { chain: chain.id, branch: branchOf(chain), prUrl: pullRequestOf(chain) }
  },
  /** The Specs of a plan that are still Intents. */
  intentsOf: (id: string): number[] => intentsOf(load(id)),
  views: (projectId: string) => [...chains.values()].filter(chain => homeOf(chain) === projectId).map(view).sort(chainListOrder),
  view: (id: string) => view(load(id)),
  archived: (projectId: string) => [...chains.values()].filter(chain => homeOf(chain) === projectId).flatMap(chain => archivedChain(chain, recordsOf(chain)) ?? []),
  holds: (specId: number): boolean => taken(specId) !== undefined,
  /** Something around the chain moved: the screens read it again. */
  touch: (id: string): void => { if (chains.has(id)) write(load(id)) },
  ofConversation(conversationId: string) {
    const chain = [...chains.values()].find(item => item.conversationId === conversationId)
    return chain ? view(chain) : null
  },
  create: (input: ChainInput) => view(write(newChain(`K${count += 1}`, input, find, taken, now()))),
  change: (id: string, input: ChainInput) => view(write(changeChain(load(id), input, find, taken, now()))),
  launch(id: string, given: { rules?: Record<string, unknown>; engine?: unknown }) {
    const chain = given.engine === undefined ? load(id) : changeChain(load(id), { engine: given.engine }, find, taken, now())
    const launched = launchChain(chain, membersOf(chain), now())
    for (const record of recordsOf(chain)) {
      if (record.state !== 'saved') continue
      for (const [rule, value] of Object.entries(given.rules ?? {})) if (value !== null) specWorld.change(record.id, (current, at) => setRule(current, rule, value, at))
    }
    write(launched)
    look()
    return view(launched)
  },
  autoCheck(id: string, settle: (spec: number) => Promise<void>) {
    const total = intentsOf(load(id)).length, startedAt = now()
    if (!total) throw new SpecChainError('invalid-state', 'Every Spec of this plan is already saved.')
    if (walks.get(id)?.state === 'running') return view(load(id))
    const mine = (): PlanWalk | undefined => { const walk = walks.get(id); return chains.has(id) && walk?.startedAt === startedAt ? walk : undefined }
    const tell = (walk: PlanWalk): void => { walks.set(id, walk); write(load(id)) }
    tell({ state: 'running', startedAt, total, done: 0, left: [] })
    void (async () => {
      const seen = new Set<number>()
      for (;;) {
        const walk = mine()
        if (walk?.state !== 'running') return
        const spec = intentsOf(load(id)).find(item => !seen.has(item))
        if (spec === undefined) { const { current: _current, ...rest } = walk; tell({ ...rest, state: 'done', done: total, left: intentsOf(load(id)) }); return }
        tell({ ...walk, current: spec, done: seen.size })
        seen.add(spec)
        try { await settle(spec) } catch (error) { if (!(error instanceof SpecRecordError)) throw error }
        if (specWorld.get(spec)?.autoCheck?.reason === 'person' && mine()) { chainWorld.stopAutoCheck(id, () => undefined); return }
      }
    })()
    return view(load(id))
  },
  stopAutoCheck(id: string, stop: (spec: number) => void) {
    const walk = walks.get(id)
    if (walk?.state === 'running') {
      const { current, ...rest } = walk
      walks.set(id, { ...rest, state: 'stopped', left: intentsOf(load(id)) })
      if (current !== undefined) stop(current)
      write(load(id))
    }
    return view(load(id))
  },
  hold: (id: string) => view(write(holdChain(load(id), now()))),
  /** It changes hands with every Spec of it that the same computer has and is not over (`null`: it is this computer's now), and waits for the person. */
  pass(id: string, computer: string | null): void {
    const chain = load(id), item = chainItem(id), from = computers.of(item) ?? null
    if (from === computer) return
    const records = recordsOf(chain).filter(({ id: spec, state }) => state !== 'closed' && state !== 'discarded' && (computers.of(specItem(spec)) ?? null) === from)
    for (const record of records) buildWorld.pass(record.id, computer)
    computers.give(item, computer)
    write(chain.state === 'running' ? holdChain(chain, now(), takenReason(computers.name(from), records.filter(({ state }) => state === 'delivered').pop())) : chain)
  },
  /** The same as with a Spec (`buildWorld.apart`): each of its Specs is apart by itself. */
  apart(id: string, why: string): () => void {
    const chain = load(id), item = chainItem(id), holder = computers.of(item) ?? null
    computers.give(item, null)
    const alone = write(chain.state === 'running' ? holdChain(chain, now(), why) : chain)
    return () => {
      if (chains.get(id) !== alone) return
      computers.give(item, holder)
      write(chain)
    }
  },
  find: (id: string): SpecChain | undefined => chains.get(id),
  /** Its Specs that are not over. */
  leftOf: (id: string): number[] => recordsOf(load(id)).filter(({ state }) => state !== 'closed' && state !== 'discarded').map(({ id: spec }) => spec),
  /** The one a Spec goes in. */
  of: (spec: number): SpecChain | undefined => chainOfSpec([...chains.values()], spec),
  dissolve(id: string): void {
    if (load(id).state === 'running') throw new SpecChainError('invalid-state', 'This chain is running: hold it before dissolving it')
    forget(id)
  },
  discard(id: string): number[] {
    const given = recordsOf(load(id)).filter(record => record.state !== 'closed' && record.state !== 'discarded').map(record => record.id)
    forget(id)
    for (const specId of given) specWorld.change(specId, discardSpec)
    return given
  },
  /** The person starts a Spec by itself: refused when its chain keeps another order; when it was its turn, the chain runs from there. */
  mayStart(id: number): void {
    const chain = chainOfSpec([...chains.values()], id)
    const state = specWorld.get(id)?.state, refusal = chain && (state === 'saved' || state === 'intent') ? personStartRefusal(chain, membersOf(chain), id) : null
    if (refusal) throw new SpecRecordError('in-chain', refusal)
  },
  started(id: number): void {
    const chain = chainOfSpec([...chains.values()], id), adopted = chain && adoptChain(chain, membersOf(chain), now())
    if (!adopted) return
    computers.give(chainItem(adopted.id), computers.of(specItem(id)) ?? null)
    write(adopted)
  },
  merge(id: string) {
    const { standing, prUrl } = view(load(id))
    if (standing !== 'done' || !prUrl) return { state: 'none', reason: standing === 'done' ? 'no-pull-request' : 'chain-not-done', chain: id, pullRequests: [] }
    const state = recordsOf(load(id)).some(record => record.state === 'delivered') ? 'ready' : 'merged'
    return { state, chain: id, pullRequests: [{ url: prUrl, number: Number(prUrl.split('/').pop()), state, draft: false, headSha: demoHash(prUrl), base: 'main' }] }
  },
  confirmMerge(id: string) {
    const { state, pullRequests } = chainWorld.merge(id)
    if (state !== 'ready') throw new DemoRefusal('not-ready', 'The pull request cannot be merged yet.')
    const closed = buildWorld.mergedInChain(load(id).specs)
    write(load(id))
    return { merged: pullRequests.map(item => item.url), queued: [], closed, merge: chainWorld.merge(id) }
  },
}
