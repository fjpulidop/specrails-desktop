import path from 'path'
import { execBounded } from './util/bounded-exec'

// Windows has no `which`; it's `where`. The lone holdout that hardcoded `which`
// here made gh tracker detection always report unavailable on Windows.
const WHICH_CMD = process.platform === 'win32' ? 'where' : 'which'

interface IssueTrackerInfo {
  available: boolean
  authenticated: boolean
  repo?: string
}

interface ProjectConfig {
  project: {
    name: string
    repo: string | null
  }
  issueTracker: {
    github: IssueTrackerInfo
    active: 'github' | null
    labelFilter: string
  }
}

// All probes here are async + bounded (util/bounded-exec): `gh auth status`
// is a network round-trip and `gh issue list` can take seconds; as execSync
// they froze every project's HTTP/WS traffic for their whole duration.
const COMMAND_TIMEOUT_MS = 5000

async function runCommand(cmd: string, cwd?: string): Promise<string | null> {
  try {
    return (await execBounded(cmd, [], { shell: true, timeoutMs: COMMAND_TIMEOUT_MS, cwd })).trim()
  } catch {
    return null
  }
}

async function detectGithub(): Promise<IssueTrackerInfo> {
  const ghPath = await runCommand(`${WHICH_CMD} gh`)
  if (!ghPath) return { available: false, authenticated: false }

  const authOutput = await runCommand('gh auth status')
  const authenticated = authOutput !== null

  return { available: true, authenticated }
}

// H19: `which gh` + `gh auth status` (a network round-trip, 0.3-2s)
// are project-independent but ran synchronously on every getConfig()
// call — once per project in the startup loadAll() and again on each
// GET /config | GET /issues — blocking the single event loop app-wide.
// Memoize with a short TTL (same pattern as setup-prerequisites.ts) so startup
// probes once and hot request paths reuse the cached result; auth/install
// changes surface after at most TTL.
// The probes are now async; concurrent callers share one in-flight probe.
let _trackerCache: { at: number; value: Promise<{ github: IssueTrackerInfo }> } | null = null
const TRACKER_CACHE_TTL_MS = 60_000

function detectTrackers(): Promise<{ github: IssueTrackerInfo }> {
  const now = Date.now()
  if (_trackerCache && now - _trackerCache.at < TRACKER_CACHE_TTL_MS) {
    return _trackerCache.value
  }
  const value = detectGithub().then((github) => ({ github }))
  _trackerCache = { at: now, value }
  return value
}

/** Test-only: clear the tracker-detection memo so each test re-probes. */
export function __resetTrackerDetectionCacheForTest(): void {
  _trackerCache = null
}

async function getGitRepoName(projectRoot?: string): Promise<string | null> {
  const output = await runCommand('git remote get-url origin', projectRoot)
  if (!output) return null

  // Parse both HTTPS and SSH remote URLs
  // https://github.com/owner/repo.git → owner/repo
  // git@github.com:owner/repo.git → owner/repo
  const httpsMatch = output.match(/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/)
  if (httpsMatch) return httpsMatch[1]

  const sshMatch = output.match(/github\.com:([^/]+\/[^/]+?)(?:\.git)?$/)
  if (sshMatch) return sshMatch[1]

  return null
}

function loadPersistedConfig(db: any): { active: 'github' | null; labelFilter: string } {
  try {
    const activeRow = db.prepare(`SELECT value FROM queue_state WHERE key = 'config.active_tracker'`).get() as { value: string } | undefined
    const labelRow = db.prepare(`SELECT value FROM queue_state WHERE key = 'config.label_filter'`).get() as { value: string } | undefined
    return {
      active: activeRow?.value === 'github' ? 'github' : null,
      labelFilter: labelRow?.value ?? '',
    }
  } catch {
    return { active: null, labelFilter: '' }
  }
}

/** Project name, GitHub repository and issue tracker of the project at `projectRoot`. */
export async function getConfig(
  projectRoot: string,
  db?: any,
  projectName?: string,
): Promise<ProjectConfig> {
  const [{ github }, repo] = await Promise.all([detectTrackers(), getGitRepoName(projectRoot)])

  const persisted = db ? loadPersistedConfig(db) : { active: null, labelFilter: '' }

  // Auto-detect active tracker if not persisted
  const active = persisted.active ?? (github.authenticated ? 'github' : null)

  return {
    project: {
      name: projectName ?? path.basename(projectRoot),
      repo: repo,
    },
    issueTracker: {
      github,
      active,
      labelFilter: persisted.labelFilter,
    },
  }
}

