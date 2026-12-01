/**
 * Folders the app never registers, clones into or creates: system directories
 * (and, on Windows, the Windows and Program Files folders or a bare drive root).
 */
const DENIED_PATH_PREFIXES = [
  '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64',
  '/sys', '/proc', '/dev', '/boot', '/run',
]
// Windows: deny the Windows dir, Program Files variants, and any bare drive root.
const DENIED_WINDOWS_PREFIXES = [
  'c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata',
]

export function isPathSafe(resolvedPath: string): boolean {
  const slashed = resolvedPath.replace(/\\/g, '/')
  const normalized = slashed.endsWith('/') ? slashed : slashed + '/'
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
