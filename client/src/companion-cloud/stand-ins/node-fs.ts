/** `fs` for the server's stores: the files of `desk/files.ts`, which are only read. */
import { theDesk } from '../desk/desk'

const nothing = (path: string): never => { throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' }) }
const readOnly = (): never => { throw Object.assign(new Error('EROFS: nothing is written here'), { code: 'EROFS' }) }

export const existsSync = (path: string): boolean => theDesk().files.text(path) !== undefined || theDesk().files.names(path) !== undefined
export const readFileSync = (path: string): string => theDesk().files.text(path) ?? nothing(path)
export const readdirSync = (path: string): string[] => theDesk().files.names(path) ?? nothing(path)
export function statSync(path: string) {
  const text = theDesk().files.text(path), isFolder = theDesk().files.names(path) !== undefined
  if (text === undefined && !isFolder) nothing(path)
  return { isFile: () => !isFolder, isDirectory: () => isFolder, isSymbolicLink: () => false, size: text?.length ?? 0, mtimeMs: 0 }
}
/** A store makes sure of its folder before it reads it. */
export const mkdirSync = (): void => undefined
export const realpathSync = (path: string): string => path
// What the server's modules bring by name and nobody here calls: it would write.
export { readOnly as closeSync, readOnly as fsyncSync, readOnly as openSync, readOnly as renameSync, readOnly as unlinkSync, readOnly as utimesSync, readOnly as writeFileSync }
export const promises = { readFile: async (path: string) => readFileSync(path), stat: async (path: string) => statSync(path), readdir: async (path: string) => readdirSync(path), writeFile: async () => readOnly(), rename: async () => readOnly(), rm: async () => readOnly() }
export default {
  existsSync, readFileSync, readdirSync, statSync, lstatSync: statSync, mkdirSync, promises, realpathSync,
  writeFileSync: readOnly, renameSync: readOnly, rmSync: readOnly, unlinkSync: readOnly, openSync: readOnly, appendFileSync: readOnly, copyFileSync: readOnly, chmodSync: readOnly, readFile: readOnly,
}
