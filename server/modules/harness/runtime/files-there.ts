/**
 * Which files there are in a checkout, to be read at a glance by whoever starts to work on it: all of them, by folder, while they
 * are few. In a larger project, only the ones at its top and beside what was found while defining: the rest is looked for.
 */
import { execFileSync } from 'child_process'
import path from 'path'

const FEW = 200
/** In one folder. */
const MOST_NAMES = 60

export interface FilesThere { folders: string[]; count: number; isAll: boolean }
/** `near`: the places that were found, as paths of the checkout. Nothing where there is no list to give. */
export function filesThere(checkout: string, near: readonly string[] = []): FilesThere | undefined {
  let files: string[]
  try { files = execFileSync('git', ['ls-files', '-z'], { cwd: checkout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean) } catch { return undefined }
  if (!files.length) return undefined
  const isAll = files.length <= FEW, beside = new Set(['.', ...near.map(file => path.posix.dirname(file))]), names = new Map<string, Set<string>>()
  const add = (folder: string, name: string): void => { names.set(folder, (names.get(folder) ?? new Set()).add(name)) }
  for (const file of files) {
    const folder = path.posix.dirname(file)
    if (isAll || beside.has(folder)) add(folder, path.posix.basename(file))
    if (!isAll && folder !== '.') add('.', `${file.split('/')[0]}/`)
  }
  return { count: files.length, isAll, folders: [...names].map(([folder, all]) => `${folder === '.' ? 'at the top' : folder}: ${[...all].slice(0, MOST_NAMES).join(', ')}${all.size > MOST_NAMES ? ` and ${all.size - MOST_NAMES} more` : ''}`) }
}
