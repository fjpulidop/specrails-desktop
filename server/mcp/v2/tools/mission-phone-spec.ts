/**
 * The Scribe pill on the phone: where the living spec of a mission's Intent stands, cut to what a
 * phone screen lists. It rides in the mission's own read (`intent.spec`), so the phone draws the
 * pill and decides about its Hand off control without one more call.
 *
 * Same facts as the Desktop pill (`SpecSyncStatus`): the last pre-hand-off's verdict and commands,
 * what the spec still misses, and whether a pre-hand-off the agent asked for is still running.
 */

type Row = Record<string, unknown>

const COMMANDS_MAX = 12
const FAILURES_MAX = 3
const NAMES_MAX = 8

const record = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {})
const list = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item)) : [])
const text = (value: unknown, max: number): string | null => (typeof value === 'string' && value ? value.slice(0, max) : null)
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * A pre-hand-off somebody asked for is running: the hand-off would only repeat the checks its
 * author has not finished. A checkpoint Specrails started by itself is only watching and never counts.
 */
export function requestedPreHandOffRunning(spec: unknown): boolean {
  const status = record(spec)
  if (status.checking !== true) return false
  const running = list(status.history)[0]
  return !!running && running.kind === 'pre-hand-off' && running.automatic !== true
}

/** The phone's view of a living spec; null when there is nothing to show (no scribe, nothing ran, nothing runs). */
export function phoneSpec(spec: unknown): Row | null {
  const status = record(spec)
  if (typeof status.state !== 'string') return null
  const checksRow = status.checks ? record(status.checks) : null
  if (status.enabled !== true && status.state === 'never' && !checksRow && status.checking !== true) return null
  const names = new Map(list(status.repositories).map((repository) => [String(repository.id), String(repository.name ?? repository.id)]))
  const several = names.size > 1
  const health = status.health ? record(status.health) : null
  const requirements = record(health?.requirements), decisions = record(health?.decisions), files = record(health?.files)
  const untested = list(requirements.untested), missing = list(decisions.missing)
  const unexplained = Array.isArray(files.unexplained) ? files.unexplained.filter((file): file is string => typeof file === 'string') : []
  const commands = list(checksRow?.commands)
  const failing = commands.filter((command) => command.ok !== true).length
  const review = status.review ? record(status.review) : null
  const issues = review && Array.isArray(review.issues) ? review.issues.filter((issue): issue is string => typeof issue === 'string') : []
  const unknownTags = count(requirements.unknownTags) ?? 0
  // What the pill counts as open: failing commands, plus what the spec still misses, plus the review's findings.
  const open = (checksRow && checksRow.verdict !== 'passed' ? Math.max(1, failing) : 0) + untested.length + missing.length + unexplained.length + unknownTags + issues.length
  return {
    state: status.state,
    checking: status.checking === true,
    // The phone holds its Hand off control while this is true (and offers to hand off anyway).
    held: requestedPreHandOffRunning(status),
    open,
    ...(text(status.syncedAt, 40) ? { syncedAt: text(status.syncedAt, 40) } : {}),
    ...(checksRow ? {
      checks: {
        verdict: checksRow.verdict === 'passed' || checksRow.verdict === 'blocked' ? checksRow.verdict : 'failed',
        // The files are still the ones it checked (null: not known).
        current: typeof checksRow.current === 'boolean' ? checksRow.current : null,
        ...(text(checksRow.at, 40) ? { at: text(checksRow.at, 40) } : {}),
        ...(text(checksRow.summary, 300) && checksRow.verdict === 'blocked' ? { summary: text(checksRow.summary, 300) } : {}),
        commands: commands.slice(0, COMMANDS_MAX).map((command) => ({
          command: text(command.command, 200) ?? '',
          ok: command.ok === true,
          ...(count(command.seconds) !== null ? { seconds: count(command.seconds) } : {}),
          ...(command.ok !== true && Array.isArray(command.failures) ? { failures: command.failures.filter((line): line is string => typeof line === 'string').slice(0, FAILURES_MAX).map((line) => line.slice(0, 300)) } : {}),
          ...(several && typeof command.repositoryId === 'string' && names.has(command.repositoryId) ? { repository: names.get(command.repositoryId) } : {}),
        })),
        ...(commands.length > COMMANDS_MAX ? { moreCommands: commands.length - COMMANDS_MAX } : {}),
        ...(Array.isArray(checksRow.uncovered) && checksRow.uncovered.length ? { uncovered: checksRow.uncovered.filter((id): id is string => typeof id === 'string').map((id) => names.get(id) ?? id).slice(0, NAMES_MAX) } : {}),
      },
    } : {}),
    ...(health ? {
      health: {
        decisions: { total: count(decisions.total) ?? 0, accounted: count(decisions.accounted) ?? 0, missing: missing.slice(0, NAMES_MAX).map((item) => ({ id: String(item.id ?? ''), text: text(item.text, 200) ?? '' })) },
        requirements: { touched: count(requirements.touched), tagged: count(requirements.tagged), untested: untested.slice(0, NAMES_MAX).map((item) => ({ id: String(item.id ?? ''), name: text(item.name, 160) ?? '' })), unknownTags },
        unexplained: unexplained.slice(0, NAMES_MAX).map((file) => file.slice(0, 200)),
        ...(unexplained.length > NAMES_MAX ? { moreUnexplained: unexplained.length - NAMES_MAX } : {}),
      },
    } : {}),
    ...(review ? { review: { approved: review.approved === true, score: count(review.score), issues: issues.slice(0, 5).map((issue) => issue.slice(0, 400)), ...(issues.length > 5 ? { moreIssues: issues.length - 5 } : {}) } } : {}),
  }
}
