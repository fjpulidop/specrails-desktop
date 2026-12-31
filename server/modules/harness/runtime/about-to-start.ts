/**
 * What the person said yes to building, from that yes until the building starts or cannot. Fetching and cutting its
 * checkouts takes a while: whoever shows it says meanwhile that it is starting, and if Specrails closed just then it would
 * stay saved with nobody building it and nobody saying so.
 */
import { noteNotStarted, type NotStartedWhy } from '../../specs/domain/intent-card'
import { SPECRAILS } from '../../specs/domain/spec-history'
import { isSameItem, type Buildable } from '../../specs/domain/spec-ownership'
import type { SpecMode } from '../../specs/domain/spec-record'
import { readSpecChain } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { agreementKey } from './kept-agreements'
import { readNotes, writeNotes } from './spec-workspace'

interface AboutToStart { item: Buildable; mode: SpecMode }
const NOTES = 'about-to-start'
type Where = Pick<SpecRecordsEnv, 'ticketStorePath'>
const starting = new Map<string, SpecMode>()
/** How it is about to be built, while its building is being started. */
export const startingAs = (env: Where, item: Buildable): SpecMode | undefined => starting.get(agreementKey(env, item))

/** Does `work`, that writes their yes and starts it, with the item written down for as long as it takes. `first`: of a chain, the Spec it starts with. */
export async function aboutToStart<T>(env: Where & Pick<SpecRecordsEnv, 'projectHome'>, item: Buildable, mode: SpecMode, work: () => Promise<T>, first?: number): Promise<T> {
  const { projectHome } = env, keys = [item, ...('chain' in item && first !== undefined ? [{ spec: first }] : [])].map(each => agreementKey(env, each))
  const others = (): AboutToStart[] => readNotes<AboutToStart>(projectHome, NOTES).filter(note => note?.item && !isSameItem(note.item, item))
  writeNotes(projectHome, NOTES, [...others(), { item, mode }])
  for (const key of keys) starting.set(key, mode)
  try { return await work() } finally {
    for (const key of keys) starting.delete(key)
    writeNotes(projectHome, NOTES, others())
  }
}

/** Why it could not. `code`: for whoever tells it in the person's language. */
export function whyNotStarted(error: unknown): NotStartedWhy {
  const { code, details } = (error ?? {}) as { code?: unknown; details?: unknown }
  return { reason: error instanceof Error ? error.message : String(error), ...(typeof code === 'string' && code ? { code } : {}), ...(Array.isArray(details) && details.length ? { details: details.map(String) } : {}) }
}
export const CLOSED: NotStartedWhy = { code: 'closed-before-start', reason: 'Specrails closed before it started.' }
/** Once a project opens, before anybody looks at it: what was left there is still saved, and says why. */
export function tellClosedBeforeStart(env: SpecRecordsEnv): void {
  for (const { item, mode } of readNotes<AboutToStart>(env.projectHome, NOTES)) {
    try {
      const chain = 'chain' in item ? readSpecChain(env.projectHome, item.chain) : undefined
      // A plan that was launched goes on by itself.
      const ids = 'spec' in item ? [item.spec] : chain?.state === 'draft' ? chain.specs : []
      const left = ids.map(id => loadSpec(env, id).record).find(({ state }) => state === 'saved')
      if (left) changeSpec(SPECRAILS, env, left.id, (record, at) => noteNotStarted(record, mode, CLOSED, at))
    } catch (error) { console.warn('[harness] what Specrails closed before starting could not be told:', error instanceof Error ? error.message : error) }
  }
  writeNotes(env.projectHome, NOTES, [])
}
