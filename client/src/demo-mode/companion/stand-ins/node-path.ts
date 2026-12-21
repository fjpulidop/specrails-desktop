/** `path` for the server's code in the demo's page: its computer has POSIX paths. */
export const sep = '/'
export const isAbsolute = (path: string): boolean => path.startsWith('/')
export function normalize(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part) }
  return `${isAbsolute(path) ? '/' : ''}${out.join('/')}` || '.'
}
export const join = (...parts: string[]): string => normalize(parts.filter(Boolean).join('/'))
export const resolve = (...parts: string[]): string => parts.reduce((path, part) => isAbsolute(part) ? normalize(part) : join(path, part), '/')
export const basename = (path: string, suffix = ''): string => { const name = path.replace(/\/+$/, '').split('/').pop() ?? ''; return suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name }
export const dirname = (path: string): string => path.replace(/\/+$/, '').replace(/\/?[^/]*$/, '') || (isAbsolute(path) ? '/' : '.')
export const extname = (path: string): string => /[^.]\.[^.]*$/.test(basename(path)) ? `.${basename(path).split('.').pop()}` : ''
export const relative = (from: string, to: string): string => to.startsWith(`${from}/`) ? to.slice(from.length + 1) : to
const posix = { sep, isAbsolute, normalize, join, resolve, basename, dirname, extname, relative }
export default { ...posix, posix, win32: posix }
