/**
 * Auto Check for a whole plan: every Intent of a chain, one after another, in its order.
 *
 * Each one is the Auto Check of a Spec (`auto-check-service.ts`), with the same limits and the
 * same report in its record. One that needs the person is left as it is and the next one goes
 * on. The person stopping it, here or in a Spec, ends the walk; so does a failure of Specrails,
 * which the next Intent would meet too. It never launches the chain.
 */
import { isAppClosing } from '../../../process-admission'
import { SpecChainError, type SpecChain } from '../../specs/domain/spec-chain'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { SpecRecordError, type SpecRecord } from '../../specs/domain/spec-record'
import { loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import { startAutoCheck, stopAutoCheck } from './auto-check-service'
import type { BuildEnv } from './build-service'
import { chainRecords, loadChain } from './chain-service'
import type { ReaderDeps } from './intent-service'
import { notePlanAutoCheck, planAutoCheckOf } from './plan-auto-check-runs'
import { SPECRAILS } from '../../specs/domain/spec-history'

interface Walk { stopped: boolean; current?: number; done: Promise<void> }
const walks = new Map<string, Walk>()
const keyOf = (env: BuildEnv, chainId: string): string => `${env.ticketStorePath}\n${chainId}`
const intentsOf = (env: BuildEnv, chain: SpecChain): number[] => chainRecords(env, chain).filter(({ record }) => record.state === 'intent').map(({ record }) => record.id)

interface PlanAutoCheckPorts {
  /** Who reads a Spec: the model of its own mission. */
  readerOf: (record: SpecRecord) => Omit<ReaderDeps, 'signal'>
  /** Every change written to a Spec. */
  onStep: (change: SpecChange) => void
  /** The walk moved on or ended: the chain is to be shown again. */
  onMove: (chain: SpecChain) => void
}

/** Starts it and answers at once; asked again while it runs, it goes on as it was. `done` never rejects. */
export function startPlanAutoCheck(env: BuildEnv, chainId: string, ports: PlanAutoCheckPorts): { chain: SpecChain; done: Promise<void> } {
  refuseElsewhere(env.ownership, { chain: chainId })
  const chain = loadChain(env, chainId), key = keyOf(env, chainId), current = walks.get(key)
  if (current) return { chain, done: current.done }
  const intents = intentsOf(env, chain)
  if (!intents.length) throw new SpecChainError('invalid-state', 'Every Spec of this plan is already saved.')
  const walk: Walk = { stopped: false, done: Promise.resolve() }
  walks.set(key, walk)
  notePlanAutoCheck(env, chainId, { state: 'running', startedAt: env.now?.() ?? new Date().toISOString(), total: intents.length, done: 0, left: [] })
  walk.done = walkPlan(env, chainId, ports, walk)
    .catch(error => { console.error(`[harness] auto-check of plan ${chainId} failed:`, error); settle(env, chainId, ports, 'failed') })
    .finally(() => { if (walks.get(key) === walk) walks.delete(key) })
  return { chain, done: walk.done }
}

async function walkPlan(env: BuildEnv, chainId: string, ports: PlanAutoCheckPorts, walk: Walk): Promise<void> {
  const seen = new Set<number>()
  while (!walk.stopped) {
    // Read again each time: the person may reorder the plan, or save, add or take out a step meanwhile.
    const chain = chainOrNone(env, chainId)
    if (!chain) { notePlanAutoCheck(env, chainId, undefined); return }
    const waiting = intentsOf(env, chain).filter(id => !seen.has(id)), id = waiting[0]
    if (id === undefined) break
    seen.add(id)
    walk.current = id
    const run = planAutoCheckOf(env, chainId)!
    notePlanAutoCheck(env, chainId, { ...run, current: id, done: seen.size - 1, total: seen.size - 1 + waiting.length })
    ports.onMove(chain)
    try {
      await startAutoCheck(SPECRAILS, env, id, ports.readerOf(loadSpec(env, id).record), ports.onStep).done
      if (isAppClosing()) return
      const ended = loadSpec(env, id).record.autoCheck
      if (ended?.state === 'stopped' && ended.reason === 'person') walk.stopped = true
      else if (ended?.state === 'failed') { settle(env, chainId, ports, 'failed'); return }
    } catch (error) {
      // It lacks something only the person can write: theirs, and on to the next.
      if (!(error instanceof SpecRecordError)) throw error
    }
  }
  settle(env, chainId, ports, walk.stopped ? 'stopped' : 'done')
}
function chainOrNone(env: BuildEnv, chainId: string): SpecChain | undefined {
  try { return loadChain(env, chainId) } catch (error) { if (error instanceof SpecChainError) return undefined; throw error }
}
function settle(env: BuildEnv, chainId: string, ports: PlanAutoCheckPorts, state: 'done' | 'stopped' | 'failed'): void {
  const chain = chainOrNone(env, chainId), run = planAutoCheckOf(env, chainId)
  if (!chain || !run) { notePlanAutoCheck(env, chainId, undefined); return }
  const { current: _current, ...rest } = run
  const left = intentsOf(env, chain)
  notePlanAutoCheck(env, chainId, { ...rest, state, done: state === 'done' ? run.total : run.done, left })
  ports.onMove(chain)
}

/** Stops it, with the Spec it is on. What was saved or settled stays. */
export async function stopPlanAutoCheck(env: BuildEnv, chainId: string): Promise<SpecChain> {
  const walk = walks.get(keyOf(env, chainId))
  if (walk) {
    walk.stopped = true
    if (walk.current !== undefined) await stopAutoCheck(env, walk.current, 'person')
    await walk.done
  }
  return loadChain(env, chainId)
}
