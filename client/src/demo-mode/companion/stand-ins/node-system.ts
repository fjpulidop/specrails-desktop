/** `os` and `fs` for the server's code in the demo's page: a Mac with a home folder, and in it only what the page itself lays there (`guide.ts`). */
export const homedir = (): string => '/Users/demo'
export const tmpdir = (): string => '/tmp'
export const platform = (): string => 'darwin'
export const hostname = (): string => 'demo'
const none = (): never => { throw Object.assign(new Error('The demo has no such file'), { code: 'ENOENT' }) }
const files = new Map<string, string>()
/** What a folder holds, by name. */
const inside = (path: string): string[] => [...new Set([...files.keys()].flatMap(file => file.startsWith(`${path}/`) ? [file.slice(path.length + 1).split('/')[0]!] : []))]
export const writeFileSync = (path: string, text: string): void => { files.set(path, text) }
export const existsSync = (path: string): boolean => files.has(path) || inside(path).length > 0
export const readFileSync = (path: string): string => files.get(path) ?? none()
export function readdirSync(path: string, { withFileTypes = false }: { withFileTypes?: boolean } = {}): unknown[] {
  const names = inside(path)
  if (!names.length) return none()
  return withFileTypes ? names.map(name => ({ name, isDirectory: () => !files.has(`${path}/${name}`) })) : names
}
// What else the server's modules bring by name.
export { none as closeSync, none as fsyncSync, none as mkdirSync, none as openSync, none as realpathSync, none as renameSync, none as statSync, none as unlinkSync, none as utimesSync }
export const promises = { readFile: async () => none(), stat: async () => none(), open: async () => none() }
export default { homedir, tmpdir, platform, hostname, existsSync, promises, readFileSync, writeFileSync, statSync: none, lstatSync: none, realpathSync: none, readdirSync, openSync: none, mkdirSync: none, unlinkSync: none, readFile: none }
