/**
 * What is written in the checkouts of a Spec and is nobody's work: the app that is being built runs from them for the
 * person to try it, and what it saves there would go out with the work, or make their yes one for something else. It
 * stays where it is, and out of what is verified, reviewed and delivered.
 *
 * Nothing in a file says who wrote it. It is not the agent's when it was written while the agent did nothing.
 */
import fs from 'fs'
import path from 'path'
import { changesBetween, snapshotTree } from './change-measure'
import { checkoutsInUse, workExclusions, writeSpecWorkspace, type SpecWorkspace } from './spec-workspace'

type Checkout = SpecWorkspace['repositories'][number]
/** The content of each checkout at a moment, as a tree. */
export interface ContentSeen { at: string; trees: Record<string, string> }
/** What is known of the agent that builds a Spec. */
export interface BuilderActs {
  /** What it did since a moment that may have written a file, oldest first: the path, the command or the tool. Undefined: nothing it ever did is known, so nothing can be told apart from it. */
  did(since: string): Array<{ at: string; what: string }> | undefined
  /** When those of its turns that ended since a moment did, oldest first. */
  turnsEnded(since: string): string[]
}

/** Undefined when the checkouts cannot be read. */
export function seeContent({ repositories }: SpecWorkspace): ContentSeen | undefined {
  const at = new Date().toISOString()
  try { return { at, trees: Object.fromEntries(repositories.map(checkout => [checkout.id, snapshotTree(checkout.path, workExclusions(checkout))])) } } catch { return undefined }
}
export const isSameContent = (seen: Record<string, string> | undefined, now: Record<string, string> | undefined): boolean => !!seen && !!now && Object.entries(now).every(([id, tree]) => seen[id] === tree)

/** More files than these are not what an app saves while somebody tries it. */
const MAX_FILES = 200
/** When it was last written, or put there. Undefined: it is not there any more, and nothing tells when it went. */
const writtenAt = (checkout: Checkout, file: string): string | undefined => { try { const { ctimeMs, mtimeMs } = fs.lstatSync(path.join(checkout.path, file)); return new Date(Math.max(ctimeMs, mtimeMs)).toISOString() } catch { return undefined } }
/** When it was last written; of one that is gone, when something last came to its folder or left it. */
const touchedAt = (checkout: Checkout, file: string): string => writtenAt(checkout, file) ?? (file === '.' ? new Date().toISOString() : touchedAt(checkout, path.posix.dirname(file)))
/** What is in the checkouts now, when all that is different since `seen` was there by `at`. Undefined: something came later, or nothing can tell. */
export function asItWasAt(workspace: SpecWorkspace, seen: ContentSeen, at: string): ContentSeen | undefined {
  const now = seeContent(workspace)
  try {
    return now && workspace.repositories.every(checkout => { const before = seen.trees[checkout.id]; return !!before && changesBetween(checkout.path, before, now.trees[checkout.id]).every(({ path: file }) => touchedAt(checkout, file) <= at) }) ? now : undefined
  } catch { return undefined }
}

/**
 * Leaves apart what was written since `seen` while the agent did nothing, and takes back as work what the agent wrote
 * since it was left apart. A file that the work has too stays in it: what the person tried is not what would go out,
 * so it has to be looked at again. Answers what stays out from now on.
 */
export function leaveApart(projectHome: string, id: number, agent: BuilderActs, seen?: ContentSeen): string[] {
  const workspace = checkoutsInUse(projectHome, id), since = [seen?.at, ...(workspace?.repositories ?? []).flatMap(checkout => (checkout.apart ?? []).map(item => item.at))].filter((at): at is string => !!at).sort()[0]
  const acts = workspace && since ? agent.did(since) : undefined
  if (!workspace || !since || !acts) return []
  const turns = agent.turnsEnded(since), left: string[] = []
  const wasIdle = (at: string, from: string): boolean => { const start = turns.filter(end => end > from && end <= at).at(-1) ?? from; return at > start && !acts.some(act => act.at >= start && act.at <= at) }
  const isIts = (checkout: Checkout, item: { path: string; at: string }): boolean => { const at = writtenAt(checkout, item.path); return !!at && acts.some(act => act.at > item.at && act.at <= at && act.what.includes(path.posix.basename(item.path))) }
  const repositories = workspace.repositories.map((checkout): Checkout => {
    const before = checkout.apart ?? [], apart = before.filter(item => !isIts(checkout, item)), tree = seen?.trees[checkout.id]
    const files = seen && tree ? writtenSince({ ...checkout, apart }, tree).filter(file => { const at = writtenAt(checkout, file); return !!at && wasIdle(at, seen.at) }) : [], out = files.length > MAX_FILES ? [] : files, now = new Date().toISOString()
    left.push(...out.map(file => workspace.repositories.length > 1 ? `${checkout.id}/${file}` : file))
    return out.length || apart.length !== before.length ? { ...checkout, apart: [...apart, ...out.map(file => ({ path: file, at: now }))] } : checkout
  })
  if (repositories.some((checkout, index) => checkout !== workspace.repositories[index])) writeSpecWorkspace(projectHome, id, { ...workspace, repositories })
  return left
}
/** What was written in a checkout since it had that tree, besides the files of the work. */
function writtenSince(checkout: Checkout, before: string): string[] {
  const now = snapshotTree(checkout.path, workExclusions(checkout))
  if (now === before) return []
  const work = new Set(changesBetween(checkout.path, 'HEAD', before).map(file => file.path))
  return changesBetween(checkout.path, before, now).map(file => file.path).filter(file => !work.has(file))
}
