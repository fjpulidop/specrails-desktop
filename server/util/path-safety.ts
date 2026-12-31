import fs from 'fs'
import path from 'path'
import { resolveSpecrailsHome } from './specrails-home'

/**
 * Folders the app never registers, clones into or creates: system directories
 * (and, on Windows, the Windows and Program Files folders or a bare drive root),
 * and its own data folder, where its tokens and databases are.
 */
const DENIED_PATH_PREFIXES = [
  '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64',
  '/sys', '/proc', '/dev', '/boot', '/run',
]
// Windows: deny the Windows dir, Program Files variants, and any bare drive root.
const DENIED_WINDOWS_PREFIXES = [
  'c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata',
]

/** As it is written and where it really is: a folder to register comes with its links resolved. */
function isOwnDataFolder(slashed: string): boolean {
  const own = path.join(resolveSpecrailsHome(), '.specrails')
  let real = own
  try { real = fs.realpathSync(own) } catch { /* not there yet */ }
  return [own, real].some((folder) => folder.replace(/\\/g, '/').toLowerCase() === slashed.replace(/\/+$/, '').toLowerCase())
}

export function isPathSafe(resolvedPath: string): boolean {
  const slashed = resolvedPath.replace(/\\/g, '/')
  const normalized = slashed.endsWith('/') ? slashed : slashed + '/'
  if (isOwnDataFolder(slashed)) return false
  if (process.platform === 'win32') {
    const lower = normalized.toLowerCase()
    // Bare drive root (C:/) is never a valid project location.
    if (/^[a-z]:\/$/.test(lower)) return false
    return !DENIED_WINDOWS_PREFIXES.some(
      (prefix) => lower.startsWith(prefix + '/') || lower === prefix + '/'
    )
  }
  return !DENIED_PATH_PREFIXES.some(
    (prefix) => normalized.startsWith(prefix + '/') || normalized === prefix + '/'
  )
}
