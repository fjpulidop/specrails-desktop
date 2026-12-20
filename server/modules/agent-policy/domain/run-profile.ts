/**
 * How the session in a run directory is driven, written by the host next to
 * Specrails' own state: `<specrailsHome>/.specrails/run-profile/<projectDir,
 * URI-encoded>.json` = `{ "interactive": true }`. Interactive sessions (Intent)
 * are notified when a background command ends, so the hook steers foreground
 * busy-waiting there; headless runs (rails, loops) have no such channel and
 * never get the file.
 */
export function runProfileFile(specrailsHome: string, projectDir: string): string {
  return `${specrailsHome.replace(/\/+$/, '')}/.specrails/run-profile/${encodeURIComponent(projectDir)}.json`
}

interface RunProfile {
  interactive: boolean
}

/** Tolerant read of a run profile file's text (absent or junk = not interactive). */
export function parseRunProfile(raw: string | null): RunProfile {
  if (!raw) return { interactive: false }
  try {
    const value = JSON.parse(raw) as unknown
    return { interactive: !!value && typeof value === 'object' && (value as Record<string, unknown>).interactive === true }
  } catch {
    return { interactive: false }
  }
}
