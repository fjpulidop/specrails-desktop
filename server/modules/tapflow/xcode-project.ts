/**
 * Xcode project files (`*.xcodeproj/project.pbxproj`), the pure part: a merge that left conflict markers, found
 * before `xcodebuild` reads the file and answers only "The project … is damaged and cannot be opened".
 */

/** Line numbers (1-based) of unresolved merge conflicts: each `<<<<<<<` that opens one. */
export function pbxprojConflictLines(text: string): number[] {
  const lines: number[] = []
  text.split('\n').forEach((line, index) => { if (line.startsWith('<<<<<<< ')) lines.push(index + 1) })
  return lines
}

/** What to tell the person (and the agent) about a damaged project file, or null when it reads fine. */
export function xcodeProjectProblem(file: string, text: string, lintError: string | null): string | null {
  const conflicts = pbxprojConflictLines(text)
  if (conflicts.length) {
    const at = conflicts.length > 5 ? `${conflicts.slice(0, 5).join(', ')}…` : conflicts.join(', ')
    return `${file} has ${conflicts.length === 1 ? 'an unresolved merge conflict' : `${conflicts.length} unresolved merge conflicts`} (line ${at}). Keep the entries of both sides inside each section (their IDs are unique), delete the <<<<<<< ======= >>>>>>> lines, then build again.`
  }
  if (lintError) return `${file} is not a valid Xcode project file: ${lintError.trim().split('\n').slice(-1)[0]}`
  return null
}
