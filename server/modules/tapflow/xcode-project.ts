/**
 * Xcode project files, the pure part. A `.xcodeproj` stores its project as `project.pbxproj` (a property list)
 * or, from Xcode 27, as `project.xcproj` (JSON with trailing commas; OpenSpec change `support-xcode-json-project`).
 *
 * - a merge that left conflict markers, found before `xcodebuild` reads the file and answers only "The project …
 *   is damaged and cannot be opened";
 * - what Specrails needs from a JSON project: its targets, their build settings and its `.xcconfig` files.
 */

/** The project file of a `.xcodeproj`, in the order Specrails reads them (both present: the property list). */
export const XCODE_PROJECT_FILES = ['project.pbxproj', 'project.xcproj'] as const
export const isJsonProjectFile = (file: string): boolean => file.endsWith('project.xcproj')

export interface XcodeJsonTarget { name: string; productType: string | null; buildSettings: Record<string, unknown> }
export interface XcodeJsonProject {
  targets: XcodeJsonTarget[]
  buildSettings: Record<string, unknown>
  /** Paths of the `.xcconfig` files in the project's file tree (group paths joined, as written). */
  xcconfigs: string[]
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Strict JSON from what Xcode writes: commas before `]` or `}` and comments removed, strings untouched. */
function strictJson(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === '"') {
      const start = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      out += text.slice(start, i + 1)
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else if (char === ',') {
      let next = i + 1
      while (next < text.length && /\s/.test(text[next]!)) next++
      if (text[next] !== ']' && text[next] !== '}') out += char
    } else out += char
  }
  return out
}

/** A project stored as `project.xcproj`, or null when the text is not one (unknown shape, damaged, conflict markers). */
export function readXcodeJsonProject(text: string): XcodeJsonProject | null {
  let parsed: unknown
  try { parsed = JSON.parse(strictJson(text)) } catch { return null }
  if (!record(parsed) || !Array.isArray(parsed.targets)) return null
  const targets = parsed.targets.filter(record).flatMap((target): XcodeJsonTarget[] => (typeof target.name === 'string'
    ? [{ name: target.name, productType: typeof target['product-type'] === 'string' ? target['product-type'] : null, buildSettings: record(target['build-settings']) ? target['build-settings'] : {} }]
    : []))
  const xcconfigs: string[] = []
  const walk = (entries: unknown, prefix: string, depth: number): void => {
    if (!Array.isArray(entries) || depth > 64) return
    for (const entry of entries) {
      if (!record(entry) || typeof entry.path !== 'string') continue
      const at = prefix ? `${prefix}/${entry.path}` : entry.path
      if (entry.path.endsWith('.xcconfig')) xcconfigs.push(at)
      walk(entry.children, at, depth + 1)
    }
  }
  walk(parsed.files, '', 0)
  return { targets, buildSettings: record(parsed['build-settings']) ? parsed['build-settings'] : {}, xcconfigs }
}

/** The app targets of a JSON project (`product-type: application`); [] when the text cannot be read. */
export function jsonApplicationTargets(text: string): string[] {
  return (readXcodeJsonProject(text)?.targets ?? []).filter((target) => target.productType === 'application').map((target) => target.name.trim())
}

/** Line numbers (1-based) of unresolved merge conflicts: each `<<<<<<<` that opens one. */
export function pbxprojConflictLines(text: string): number[] {
  const lines: number[] = []
  text.split('\n').forEach((line, index) => { if (line.startsWith('<<<<<<< ')) lines.push(index + 1) })
  return lines
}

/** The text with each conflict resolved to its first side: enough to read what the project is while it is conflicted. */
export function conflictFirstSide(text: string): string {
  const kept: string[] = []
  let side: 'none' | 'first' | 'second' = 'none'
  for (const line of text.split('\n')) {
    if (line.startsWith('<<<<<<< ')) side = 'first'
    else if (side !== 'none' && line.startsWith('=======')) side = 'second'
    else if (side !== 'none' && line.startsWith('>>>>>>> ')) side = 'none'
    else if (side !== 'second' && !(side === 'first' && line.startsWith('||||||| '))) kept.push(line)
  }
  return kept.join('\n')
}

/** What to tell the person (and the agent) about a damaged project file, or null when it reads fine. */
export function xcodeProjectProblem(file: string, text: string, lintError: string | null): string | null {
  const conflicts = pbxprojConflictLines(text)
  if (conflicts.length) {
    const at = conflicts.length > 5 ? `${conflicts.slice(0, 5).join(', ')}…` : conflicts.join(', ')
    // A JSON project has no sections of entries with IDs: files are listed by path under their group.
    const keep = isJsonProjectFile(file) ? 'Keep the entries of both sides' : 'Keep the entries of both sides inside each section (their IDs are unique)'
    return `${file} has ${conflicts.length === 1 ? 'an unresolved merge conflict' : `${conflicts.length} unresolved merge conflicts`} (line ${at}). ${keep}, delete the <<<<<<< ======= >>>>>>> lines, then build again.`
  }
  if (lintError) return `${file} is not a valid Xcode project file: ${lintError.trim().split('\n').slice(-1)[0]}`
  return null
}
