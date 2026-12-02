/**
 * The run's other directories (a multi-repository Intent's other worktrees), written
 * by the host next to Specrails' own state and read by the policy hook:
 * `<specrailsHome>/.specrails/run-dirs/<projectDir, URI-encoded>.json` (a JSON array
 * of absolute paths). Outside the worktree, so nothing of it is ever committed.
 */
export function runDirsFile(specrailsHome: string, projectDir: string): string {
  return `${specrailsHome.replace(/\/+$/, '')}/.specrails/run-dirs/${encodeURIComponent(projectDir)}.json`
}
