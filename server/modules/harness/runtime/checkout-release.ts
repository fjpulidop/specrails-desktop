/**
 * A Spec that is over leaves its checkouts behind: closed (its delivery was accepted),
 * discarded, or with its card deleted for good. A day after it ended, when nothing else
 * still needs them, they are taken off the disk. What nobody committed goes first to a
 * branch of its own and the Spec's branch stays, so nothing of the work is lost: restoring
 * the Spec and building it again mounts them where its work was (see `mountAgain`).
 *
 * Still needed, and kept: a checkout another Spec that is not over works in, and the
 * checkout of a chain while any of its Specs is not over (the next one goes on in it).
 */
import path from 'path'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { chainOfSpec } from '../../specs/domain/spec-chain'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { readSpecWorkspace, writeSpecWorkspace, type SpecWorkspace } from './spec-workspace'

type Checkout = SpecWorkspace['repositories'][number]

/** How long a Spec has been over before its checkouts go: a discard taken back the same day finds everything as it was. */
export const CHECKOUT_GRACE_MS = 24 * 60 * 60 * 1000

export interface CheckoutReleasePorts {
  /** Moves what nobody committed in a checkout to a branch of its own; answers that branch, or nothing when there was nothing. */
  setAside(checkout: Checkout, label: string): Promise<string | undefined>
  /** What is still in a checkout besides what Specrails put there, once set aside: empty when nothing would be lost. */
  leftovers(checkout: Checkout): Promise<string[]>
  /** Stops what still runs in these checkouts of this Spec (processes it started, anything else working there, their ports). */
  stopProcesses(specId: number, paths: string[]): Promise<void>
  /** Takes a checkout off the disk. Its branch stays. */
  remove(checkout: Checkout): Promise<void>
  /** Which Specs have no card any more, on the board or among those that can still be restored. */
  deletedForGood(): (specId: number) => boolean
  now(): Date
  log?(message: string): void
}

interface ReleasedCheckouts { specId: number; paths: string[]; setAside: string[] }

const same = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

/** The Specs whose checkouts can go now: over for longer than `graceMs`, and nothing else needs what they hold. */
export function releasableSpecs(projectHome: string, now: Date, graceMs: number = CHECKOUT_GRACE_MS, deleted: (specId: number) => boolean = () => false): Array<{ record: SpecRecord; workspace: SpecWorkspace }> {
  const records = listSpecRecords(projectHome)
  const states = new Map(records.map(record => [record.id, record.state]))
  const over = (id: number): boolean => { const state = states.get(id); return state === 'closed' || state === 'discarded' || (state !== 'building' && deleted(id)) }
  const chains = listSpecChains(projectHome)
  const workspaces = new Map(records.map(record => [record.id, readSpecWorkspace(projectHome, record.id)]))
  const recent = (record: SpecRecord): boolean => !(now.getTime() - Date.parse(record.updatedAt) >= graceMs)
  // Every checkout a Spec still works in or will (its chain is not over), or that one over only lately still holds.
  const needed: string[] = []
  for (const record of records) {
    const workspace = workspaces.get(record.id)
    if (!workspace || workspace.released) continue
    const chain = chainOfSpec(chains, record.id)
    const chainGoesOn = !!chain && chain.specs.some(id => !over(id))
    if (!over(record.id) || chainGoesOn || recent(record)) needed.push(...workspace.repositories.map(repository => repository.path))
  }
  const out: Array<{ record: SpecRecord; workspace: SpecWorkspace }> = []
  for (const record of records) {
    const workspace = workspaces.get(record.id)
    if (!workspace || workspace.released || !over(record.id)) continue
    if (workspace.repositories.some(repository => needed.some(path => same(path, repository.path)))) continue
    out.push({ record, workspace })
  }
  return out
}

/**
 * Takes off the disk the checkouts of every Spec that has been over long enough. A checkout
 * that still holds something that could not be set aside stays, and is tried again next
 * time. Several Specs of a chain share one checkout: it goes once, when all of them are
 * over long enough, and each is marked.
 * Never throws: a failure costs only the disk space, until the next run.
 */
export async function releaseFinishedCheckouts(projectHome: string, ports: CheckoutReleasePorts, graceMs: number = CHECKOUT_GRACE_MS): Promise<ReleasedCheckouts[]> {
  const log = ports.log ?? (() => {})
  let candidates: ReturnType<typeof releasableSpecs>
  try { candidates = releasableSpecs(projectHome, ports.now(), graceMs, ports.deletedForGood()) } catch (error) { log(`the Specs could not be read: ${error instanceof Error ? error.message : String(error)}`); return [] }
  const gone = new Map<string, string[]>()
  const released: ReleasedCheckouts[] = []
  for (const { record, workspace } of candidates) {
    const setAside: string[] = []
    let complete = true
    for (const checkout of workspace.repositories) {
      const key = path.resolve(checkout.path)
      const already = gone.get(key)
      if (already) { setAside.push(...already); continue }
      try {
        await ports.stopProcesses(record.id, [checkout.path])
        const moved = await ports.setAside(checkout, `spec-${record.id}`)
        const left = await ports.leftovers(checkout)
        if (left.length) { complete = false; log(`Spec ${record.id}: ${checkout.path} still holds ${left.slice(0, 5).join(', ')}${left.length > 5 ? '…' : ''}; it stays`); continue }
        await ports.remove(checkout)
        const kept = moved ? [moved] : []
        gone.set(key, kept)
        setAside.push(...kept)
      } catch (error) {
        complete = false
        log(`Spec ${record.id}: ${checkout.path} could not be taken off the disk: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (!complete) continue
    writeSpecWorkspace(projectHome, record.id, { ...workspace, released: { at: ports.now().toISOString(), ...(setAside.length ? { setAside } : {}) } })
    released.push({ specId: record.id, paths: workspace.repositories.map(repository => repository.path), setAside })
  }
  return released
}

/** Runs the release a little after the project opens and then every few hours, until stopped. `also`: what else goes then. */
export function startCheckoutRelease(projectHome: string, ports: CheckoutReleasePorts, also: () => Promise<void> = async () => undefined, intervalMs: number = 6 * 60 * 60 * 1000): { stop(): void } {
  let running = false
  const run = (): void => {
    if (running) return
    running = true
    void releaseFinishedCheckouts(projectHome, ports).then(also).catch(error => ports.log?.(error instanceof Error ? error.message : String(error))).finally(() => { running = false })
  }
  const first = setTimeout(run, 30_000)
  const timer = setInterval(run, intervalMs)
  first.unref?.()
  timer.unref?.()
  return { stop: () => { clearTimeout(first); clearInterval(timer) } }
}
