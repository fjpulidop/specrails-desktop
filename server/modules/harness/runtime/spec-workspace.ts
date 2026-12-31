/**
 * Where a Spec is being built, and what its verifications left: files in the
 * Spec's own folder under the project's home. Nothing of this is ever inside a
 * checkout.
 */
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { specRecordDir, specVerificationDir } from '../../specs/runtime/spec-record-store'
import { OVERLAY_MANIFEST, readOverlayManifest } from '../../../worktree-overlay'
import type { registerProof } from '../../specs/domain/spec-record'
import type { VerificationResult, VerificationStanding } from '../domain/verification'

/** One checkout per repository of the Spec: the worktree, the commit it started from and its branch. */
export interface SpecWorkspace { /** The checkouts were taken off the disk once the Spec was over; its branches stay, and building it again mounts them where its work was. */ released?: { at: string; setAside?: string[] }; /** Another computer took the Spec after these checkouts were cut: they may lack what it delivered, so nobody works in them until the Spec is started here again. */ left?: true; repositories: Array<{ id: string; name: string; path: string; baseSha: string; branch: string; baseBranch?: string; /** Paths Specrails itself put in the checkout: never part of a delivery. */ excludes?: string[]; /** What the project's setup and checks had left in it once they were measured on the unchanged code. */ byChecks?: LeftFile[]; /** What was written in it since then and is not the work (see left-apart). */ apart?: Array<{ path: string; at: string }> }>; /** When that start was asked for. */ createdAt: string }
/** A file as it was at a moment: with another size or another time, somebody wrote in it since. */
interface LeftFile { path: string; size: number; at: number }

/**
 * The paths of a checkout that are not the work: what Specrails put there for the work to run (linked
 * dependencies, copied environment files, an agent's local settings and what it carries of the person's
 * own setup). The list kept when the checkout was made, plus what the checkout's own record names now:
 * a turn may have carried more since. They are never delivered, never reviewed and never counted as content.
 */
export function checkoutExclusions(checkout: { path: string; excludes?: string[] }): string[] {
  const live = readOverlayManifest(path.join(checkout.path, OVERLAY_MANIFEST))?.paths ?? []
  const paths = new Set<string>()
  for (const entry of [...(checkout.excludes ?? []), ...live, OVERLAY_MANIFEST]) {
    if (typeof entry !== 'string') continue
    const normal = path.posix.normalize(entry.trim().replace(/\\/g, '/')).replace(/\/+$/, '')
    if (normal && normal !== '.' && normal !== '..' && !normal.startsWith('../') && !path.posix.isAbsolute(normal)) paths.add(normal)
  }
  return [...paths].sort()
}

/** Everything in a checkout that is not the work: those, and what was left apart from it while it was built. */
export const workExclusions = (checkout: SpecWorkspace['repositories'][number]): string[] => [...new Set([...checkoutExclusions(checkout), ...(checkout.apart ?? []).map(item => item.path)])].sort()

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try { fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file) }
  finally { fs.rmSync(temp, { force: true }) }
}
function readJson<T>(file: string): T | undefined {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T } catch { return undefined }
}

const workspaceFile = (projectHome: string, id: number): string => path.join(specRecordDir(projectHome, id), 'workspace.json')
export function readSpecWorkspace(projectHome: string, id: number): SpecWorkspace | undefined {
  const value = readJson<SpecWorkspace>(workspaceFile(projectHome, id))
  return value && Array.isArray(value.repositories) && value.repositories.length ? value : undefined
}
/** The checkouts a Spec is worked in now: none while they are as this computer left them when another one took it. */
export function checkoutsInUse(projectHome: string, id: number): SpecWorkspace | undefined {
  const workspace = readSpecWorkspace(projectHome, id)
  return workspace?.left ? undefined : workspace
}
export function writeSpecWorkspace(projectHome: string, id: number, workspace: SpecWorkspace): void { writeJson(workspaceFile(projectHome, id), workspace) }
const asItIs = (checkout: { path: string }, file: string): LeftFile => {
  try { const { size, mtimeMs } = fs.lstatSync(path.join(checkout.path, file)); return { path: file, size, at: mtimeMs } } catch { return { path: file, size: -1, at: 0 } }
}
/** More files than these are not remembered: then nobody can tell whose they are. */
const MAX_LEFT = 1000
/** The checks of a project run in the checkout its agent works in: what they leave there is written down, so that it is not taken for work. */
export async function noteLeftByChecks(projectHome: string, id: number, leftovers: (checkout: { path: string; excludes?: string[] }) => Promise<string[]>): Promise<void> {
  const left = new Map<string, LeftFile[]>()
  for (const checkout of checkoutsInUse(projectHome, id)?.repositories ?? []) {
    const files = await leftovers(checkout)
    if (files.length && files.length <= MAX_LEFT) left.set(checkout.path, files.map(file => asItIs(checkout, file)))
  }
  const workspace = checkoutsInUse(projectHome, id)
  if (workspace && left.size) writeSpecWorkspace(projectHome, id, { ...workspace, repositories: workspace.repositories.map(checkout => ({ ...checkout, byChecks: left.get(checkout.path) })) })
}
/** Whether a file of a checkout is still as the checks left it. */
export function isLeftByChecks(checkout: SpecWorkspace['repositories'][number], file: string): boolean {
  const left = checkout.byChecks?.find(({ path: noted }) => noted === file), is = asItIs(checkout, file)
  return !!left && left.size === is.size && left.at === is.at
}
/** `since`: when it was cut, for that Spec. `going`: it was being taken off the disk, so what is left of its folder is nobody's. */
export type TakenBack = SpecWorkspace['repositories'][number] & { spec: number; since: string; going?: true }
const notesFile = (projectHome: string, name: string): string => path.join(projectHome, `${name}.json`)
/** What is half done in a project, for whoever finishes it if Specrails closes in the middle. It is only of this computer. */
export function readNotes<T>(projectHome: string, name: string): T[] { const kept = readJson<T[]>(notesFile(projectHome, name)); return Array.isArray(kept) ? kept : [] }
export function writeNotes(projectHome: string, name: string, notes: readonly unknown[]): void { if (notes.length) writeJson(notesFile(projectHome, name), notes); else fs.rmSync(notesFile(projectHome, name), { force: true }) }
/** The checkouts of the starts that were taken back, while they are on the disk (see taken-back). */
export const readTakenBack = (projectHome: string): TakenBack[] => readNotes<TakenBack>(projectHome, 'taken-back').filter(item => typeof item?.path === 'string')
export const writeTakenBack = (projectHome: string, kept: readonly TakenBack[]): void => writeNotes(projectHome, 'taken-back', kept)
/** As if nobody had built it: neither its checkouts nor what was verified in them are remembered. */
export function forgetSpecWorkspace(projectHome: string, id: number): void {
  fs.rmSync(workspaceFile(projectHome, id), { force: true })
  fs.rmSync(specVerificationDir(projectHome, id), { recursive: true, force: true })
}

interface StoredVerification {
  /** Core's own state between calls: passed back as it came. */
  state?: unknown
  /** What the checks said on the unchanged code. */
  baseline?: unknown
  /** The checks that were run on it in a copy of its own, whatever came of it (see unchanged-code). */
  measuredApart?: string[]
  /** The last complete result, for the person and the agent to read again. */
  last?: VerificationResult
  standing?: VerificationStanding
  /** What the gate had ready when it last stopped for the person's word, and when: a yes of theirs is about that content. `trees`: the same, one per checkout. `told`: the remarks and what only they can give, by id, that went with it. */
  asked?: { candidateHash: string; at: string; trees?: Record<string, string>; told?: string[] }
  /** What the builder gave to show a criterion and is not registered yet, with the criterion as it read then (`of`). */
  given?: Array<{ proof: Parameters<typeof registerProof>[1]; of: string }>
}
export function readStoredVerification(projectHome: string, id: number): StoredVerification {
  const directory = specVerificationDir(projectHome, id)
  return { state: readJson(path.join(directory, 'state.json')), baseline: readJson(path.join(directory, 'baseline.json')), measuredApart: readJson(path.join(directory, 'measuredApart.json')), last: readJson(path.join(directory, 'last.json')), standing: readJson(path.join(directory, 'standing.json')), asked: readJson(path.join(directory, 'asked.json')), given: readJson(path.join(directory, 'given.json')) }
}
export function storeVerification(projectHome: string, id: number, stored: Partial<StoredVerification>): void {
  const directory = specVerificationDir(projectHome, id)
  for (const key of ['state', 'baseline', 'measuredApart', 'last', 'standing', 'asked', 'given'] as const) if (stored[key] !== undefined) writeJson(path.join(directory, `${key}.json`), stored[key])
}

const flakeFile = (projectHome: string): string => path.join(projectHome, 'verification-flaky-checks.json')
/** The project's record of checks that passed on a re-run: Core decides with it, Desktop keeps it. */
export function readFlakeHistory(projectHome: string): Record<string, unknown> { return readJson<Record<string, unknown>>(flakeFile(projectHome)) ?? {} }
export function mergeFlakeHistory(projectHome: string, changed: Record<string, unknown> | undefined): void {
  if (changed && Object.keys(changed).length) writeJson(flakeFile(projectHome), { ...readFlakeHistory(projectHome), ...changed })
}
