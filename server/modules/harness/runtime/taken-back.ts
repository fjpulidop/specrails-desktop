/**
 * The checkouts of a start that the person took back, until they are off the disk. They go as soon as nobody is in them:
 * at once, when the turn of the agent that passed on their words ends, or else once Specrails opens again. Nothing is
 * built in them meanwhile: a new start gets its own.
 *
 * Nothing of anybody's goes with them. What was not committed is set aside in a branch, a branch with commits of its own
 * stays, and so does a folder with something that is in no branch.
 */
import path from 'path'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { forgetSpecWorkspace, readSpecWorkspace, readTakenBack, writeTakenBack, type SpecWorkspace, type TakenBack } from './spec-workspace'

type Checkout = SpecWorkspace['repositories'][number]
/** `made`: something was committed there, or put away in a stash, wherever it is now. `loose`: some of it is in no branch, so it would go with the checkout. */
export interface Commits { made: boolean; loose: boolean }
export interface TakenBackPorts {
  /** Stops what was left running in these checkouts and, with the Spec, whatever its building had started. */
  stopProcesses: (id: number | undefined, paths: string[]) => Promise<void>
  /** Moves what nobody committed in a checkout to a branch of its own, and answers which. */
  setAside: (checkout: Checkout, label: string) => Promise<string | undefined>
  /** What a checkout holds besides what Specrails put there. */
  leftovers: (checkout: Checkout) => Promise<string[]>
  /** What was committed in it since a moment. */
  commits: (checkout: Checkout, since: string) => Promise<Commits>
  /** `remains`: a folder that is no checkout any more. */
  standing: (checkout: Checkout) => Promise<'checkout' | 'remains' | 'gone'>
  /** Takes it off the disk, or what is left of it, and its branch when that has nothing of its own. */
  remove: (checkout: Checkout) => Promise<void>
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
const same = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)
const isOf = (projectHome: string, id: number, at: string): boolean => !!readSpecWorkspace(projectHome, id)?.repositories.some(checkout => same(checkout.path, at))
/** Nobody is building it: it works nowhere, whatever is written of where it did. */
const isStill = ({ state }: Pick<SpecRecord, 'state'>): boolean => state === 'intent' || state === 'saved'

/** The checkouts a start of a Spec goes on in: none when what had cut them was taken back. */
export function workspaceToGoOn(projectHome: string, record: Pick<SpecRecord, 'id' | 'state'>): SpecWorkspace | undefined {
  const workspace = readSpecWorkspace(projectHome, record.id)
  return workspace && isStill(record) && readTakenBack(projectHome).some(item => isOf(projectHome, record.id, item.path)) ? undefined : workspace
}

const forget = (projectHome: string, at: string): void => writeTakenBack(projectHome, readTakenBack(projectHome).filter(item => !same(item.path, at)))
/** The start of this Spec is being taken back, so its checkouts wait to go. Those another Spec works in, as the ones of a chain do, stay as they are. `undo`: it was not taken back after all. */
export function noteTakenBack(projectHome: string, id: number): { checkouts: Checkout[]; undo: () => void } {
  const workspace = readSpecWorkspace(projectHome, id), others = listSpecRecords(projectHome).filter(record => record.id !== id)
  const checkouts = workspace?.repositories.filter(checkout => !others.some(other => isOf(projectHome, other.id, checkout.path))) ?? []
  if (checkouts.length) writeTakenBack(projectHome, [...readTakenBack(projectHome).filter(item => !checkouts.some(checkout => same(checkout.path, item.path))), ...checkouts.map(checkout => ({ ...checkout, spec: id, since: workspace!.createdAt }))])
  return { checkouts, undo: () => { for (const checkout of checkouts) forget(projectHome, checkout.path) } }
}

/** Sets aside what nobody committed in these checkouts. Answers the branches it is in. What cannot be moved stays where it is. */
export async function setAsideIn(id: number, checkouts: readonly Checkout[], ports: Pick<TakenBackPorts, 'setAside'>): Promise<string[]> {
  const branches: string[] = []
  for (const checkout of checkouts) {
    try { const branch = await ports.setAside(checkout, `spec-${id}`); if (branch) branches.push(branch) } catch (error) { console.warn(`[harness] what is in ${checkout.path} was not set aside:`, messageOf(error)) }
  }
  return branches
}

/** Takes off the disk what waits to go of a Spec; whatever cannot go now waits for the next time. Answers where what was in it is: the branches it was set aside in, and the folders that stay because of it. */
export async function clearTakenBack(projectHome: string, id: number, ports: TakenBackPorts): Promise<string[]> {
  const keptIn: string[] = []
  for (const item of readTakenBack(projectHome).filter(({ spec }) => spec === id)) {
    try {
      const records = listSpecRecords(projectHome), isBuilt = records.some(record => record.id === id && !isStill(record))
      // It was not taken back after all, closed in the middle of it, or somebody has got a new one in the same place since.
      if (records.some(record => (record.id !== id || isBuilt) && isOf(projectHome, record.id, item.path))) { forget(projectHome, item.path); continue }
      if (isOf(projectHome, id, item.path)) forgetSpecWorkspace(projectHome, id)
      const standing = await ports.standing(item)
      if (standing === 'checkout') {
        await ports.stopProcesses(isBuilt ? undefined : id, [item.path])
        keptIn.push(...await setAsideIn(id, [item], ports))
        if ((await ports.leftovers(item)).length || (await ports.commits(item, item.since)).loose) { keptIn.push(item.path); continue }
        writeTakenBack(projectHome, readTakenBack(projectHome).map((other): TakenBack => same(other.path, item.path) ? { ...other, going: true } : other))
      } else if (standing === 'remains' && !item.going) continue
      await ports.remove(item)
      forget(projectHome, item.path)
    } catch (error) { console.warn(`[harness] ${item.path} was not taken off the disk:`, messageOf(error)) }
  }
  return keptIn
}
