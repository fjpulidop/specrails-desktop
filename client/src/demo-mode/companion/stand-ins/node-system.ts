/** `os` and `fs` for the server's code in the demo's page: a Mac with a home folder and no files to read. */
export const homedir = (): string => '/Users/demo'
export const tmpdir = (): string => '/tmp'
export const platform = (): string => 'darwin'
export const hostname = (): string => 'demo'
const none = (): never => { throw Object.assign(new Error('The demo has no files'), { code: 'ENOENT' }) }
export const existsSync = (): boolean => false
export const promises = { readFile: async () => none(), stat: async () => none(), open: async () => none() }
export default { homedir, tmpdir, platform, hostname, existsSync, promises, readFileSync: none, writeFileSync: none, statSync: none, lstatSync: none, realpathSync: none, readdirSync: none, openSync: none, mkdirSync: none, unlinkSync: none, readFile: none }
