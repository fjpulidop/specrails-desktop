/** Patterns of names, as a shell or a search has them. Pure. */

/** What a shell makes of `*`, `?`, `[ab]` and `{a,b}` in one name. */
const GLOB_PARTS = /(?:[*?]|\[[^\]]*\])+|\{[^{}\s]*,[^{}\s]*\}|[\\^$.|+()[\]{}]/g
function globBody(pattern: string): string {
  // With many lists of names it is not worth telling them apart: each one is anything.
  const lists = pattern.split('{').length <= 6
  const body = pattern.replace(GLOB_PARTS, (part) => {
    if (part[0] === '{' && part.length > 1) return lists ? `(?:${part.slice(1, -1).split(',').map(globBody).join('|')})` : '.*'
    if (!/^[*?]|^\[.*\]/s.test(part)) return `\\${part}`
    // As many as it asks for, and any more if it has a `*`.
    const asked = part.replace(/\[[^\]]*\]/g, '?').replace(/\*/g, '').length
    return part.replace(/\[[^\]]*\]/g, '').includes('*') ? `.{${asked},}` : `.{${asked}}`
  })
  return body.replace(/(?:\.\*){2,}/g, '.*')
}

/** Whether a pattern opens into a path; its `*` goes across folders. Nothing that is longer than a path opens into one. */
export function opensInto(pattern: string, path: string, before = ''): boolean {
  return pattern.length <= 1024 && new RegExp(`^${before}${globBody(pattern)}$`, 'i').test(path)
}

/** The same with one name. As in a shell, one that begins with a wildcard does not open into a hidden one. */
function opensIntoName(pattern: string, name: string): boolean {
  return !(name.startsWith('.') && /^[*?]/.test(pattern)) && opensInto(pattern, name)
}

/** What a shell opens: folder by folder, with `**` for any number of them. */
export function globReaches(pattern: readonly string[], path: readonly string[]): boolean {
  const [first, ...rest] = pattern
  if (first === undefined) return path.length === 0
  // Several in a row are one.
  if (first === '**') return rest[0] === '**' ? globReaches(rest, path) : globReaches(rest, path) || (path.length > 0 && !path[0]!.startsWith('.') && globReaches(pattern, path.slice(1)))
  return path.length > 0 && opensIntoName(first, path[0]!) && globReaches(rest, path.slice(1))
}
