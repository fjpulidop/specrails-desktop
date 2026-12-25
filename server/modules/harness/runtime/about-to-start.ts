/**
 * What the person said yes to building, from that yes until the building starts or cannot. Fetching and cutting its
 * checkouts takes a while: if Specrails closed just then, it would stay saved with nobody building it and nobody saying so.
 */
import { noteNotStarted, type NotStartedWhy } from '../../specs/domain/intent-card'
import { SPECRAILS } from '../../specs/domain/spec-history'
import type { Buildable } from '../../specs/domain/spec-ownership'
import type { SpecMode } from '../../specs/domain/spec-record'
import { readSpecChain } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { readNotes, writeNotes } from './spec-workspace'

interface AboutToStart { item: Buildable; mode: SpecMode }
const NOTES = 'about-to-start'
const isIt = (a: Buildable, b: Buildable): boolean => 'spec' in a ? 'spec' in b && a.spec === b.spec : 'chain' in b && a.chain === b.chain

/** Does `work`, that writes their yes and starts it, with the item written down for as long as it takes. */
export async function aboutToStart<T>(projectHome: string, item: Buildable, mode: SpecMode, work: () => Promise<T>): Promise<T> {
  const others = (): AboutToStart[] => readNotes<AboutToStart>(projectHome, NOTES).filter(note => note?.item && !isIt(note.item, item))
  writeNotes(projectHome, NOTES, [...others(), { item, mode }])
  try { return await work() } finally { writeNotes(projectHome, NOTES, others()) }
}

const CLOSED: NotStartedWhy = { code: 'closed-before-start', reason: 'Specrails closed before it started.' }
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
