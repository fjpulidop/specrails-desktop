/**
 * The files of a repository as they are in one of its commits, while the folder stays where it is: what a build will
 * start from is often not what the folder holds. What may not be read of the folder may not be read here either.
 */
import { execFile } from 'child_process'
import { gitInvocationEnv } from '../../../util/git-invocation'
import { MAX_FILE_BYTES, isDeniedRelPath } from './code-files'
import { gitExecEnv } from './file-provenance'

const MAX_MS = 10_000
const MAX_LIST_BYTES = 64 * 1024 * 1024
/** What Git says, or null when it says no. */
function gitBytes(root: string, args: readonly string[], maxBuffer: number): Promise<Buffer | null> {
  return new Promise(resolve => {
    execFile('git', [...args], { cwd: root, env: gitInvocationEnv(gitExecEnv(), args), encoding: 'buffer', maxBuffer, timeout: MAX_MS, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout))
  })
}

interface FileAt { rel: string; isDir: false; size: number | null; mtime: null; id: string }
/** The regular files of a commit. `rel`: only that file, or the ones of that folder. */
async function filesAt(root: string, commit: string, rel?: string): Promise<FileAt[] | null> {
  const said = await gitBytes(root, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '-l', commit, ...(rel ? ['--', rel] : [])], MAX_LIST_BYTES)
  // Each one is `<mode> blob <id> <size>\t<path>`. A link is only the text of where it leads.
  return said && said.toString('utf8').split('\0').flatMap(line => {
    const [, mode, id, size, file] = /^(\d+) blob ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/.exec(line) ?? []
    return file && mode !== '120000' && !isDeniedRelPath(file) ? [{ rel: file, isDir: false as const, size: Number(size), mtime: null, id: id! }] : []
  })
}

/** Its tree, as the one of a folder is listed. Null: Git cannot tell. */
export const treeAt = (root: string, commit: string): Promise<FileAt[] | null> => filesAt(root, commit)

/** The same with the folders that hold them, in the order in which a folder is listed. */
export function withFolders(files: readonly FileAt[]): Array<Omit<FileAt, 'isDir' | 'id'> & { isDir: boolean }> {
  const folders = new Set<string>()
  for (const { rel } of files) for (let end = rel.lastIndexOf('/'); end > 0 && !folders.has(rel.slice(0, end)); end = rel.lastIndexOf('/', end - 1)) folders.add(rel.slice(0, end))
  const { compare } = new Intl.Collator()
  return [...files, ...[...folders].map(rel => ({ rel, isDir: true, size: null, mtime: null }))].sort((one, other) => compare(one.rel, other.rel))
}

export async function hasAt(root: string, commit: string, rel: string): Promise<boolean> {
  // `./`: from the folder of the project, which may be inside its repository.
  return await gitBytes(root, ['cat-file', '-e', `${commit}:./${rel}`], 1024) !== null
}

export async function readAt(root: string, commit: string, rel: string): Promise<Buffer | 'not-found' | 'not-file' | 'too-large'> {
  const file = (await filesAt(root, commit, rel))?.find(each => each.rel === rel)
  if (!file) return await hasAt(root, commit, rel) ? 'not-file' : 'not-found'
  if (file.size! > MAX_FILE_BYTES) return 'too-large'
  return await gitBytes(root, ['cat-file', 'blob', file.id], MAX_FILE_BYTES + 1) ?? 'not-found'
}
