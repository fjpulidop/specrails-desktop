import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { GithubIdentity, GithubSearchResult, GithubTarget, RepositoryVisibility } from '../domain'
import { GithubUnavailableError, type GithubPort } from '../ports'

const execFileAsync = promisify(execFile)

export type GhRunner = (args: string[]) => Promise<string>

/** `gh <args>` → stdout. Never prompts; GitHub output never reaches logs. */
export const runGh: GhRunner = async (args) => {
  const { stdout } = await execFileAsync('gh', args, {
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  })
  return String(stdout)
}

const IDENTITY_TTL_MS = 10 * 60_000
const FAILURE_TTL_MS = 60_000

function visibilityOf(value: unknown): RepositoryVisibility {
  const v = typeof value === 'string' ? value.toLowerCase() : ''
  return v === 'public' || v === 'private' || v === 'internal' ? v : 'unknown'
}

/** A gh failure that means "this repository is not visible to you" rather than "gh could not run". */
function isNotFound(error: unknown): boolean {
  const text = `${(error as { stderr?: unknown })?.stderr ?? ''} ${(error as Error)?.message ?? ''}`
  return /HTTP 404|Not Found/i.test(text)
}

export interface GithubCliPortDeps {
  run?: GhRunner
  fetchImpl?: typeof fetch
  now?: () => number
}

/**
 * GitHub through the person's own CLI (their credentials stay in gh), with an
 * anonymous REST fallback for visibility. Identity is cached for 10 minutes; a
 * failure for one minute, so a missing CLI is not retried on every call.
 */
export function createGithubCliPort(deps: GithubCliPortDeps = {}): GithubPort {
  const run = deps.run ?? runGh
  const fetchImpl = deps.fetchImpl ?? fetch
  const now = deps.now ?? Date.now
  let cached: { value: GithubIdentity | null; until: number } | null = null
  let inflight: Promise<GithubIdentity | null> | null = null

  async function readIdentity(): Promise<GithubIdentity | null> {
    try {
      const login = (await run(['api', 'user', '--jq', '.login'])).trim()
      if (!login) return null
      const orgs = (await run(['api', 'user/orgs', '--paginate', '--jq', '.[].login']).catch(() => ''))
        .split('\n').map((line) => line.trim()).filter(Boolean)
      return { login, organizations: orgs }
    } catch {
      return null
    }
  }

  return {
    identity() {
      if (cached && cached.until > now()) return Promise.resolve(cached.value)
      inflight ??= readIdentity().then((value) => {
        cached = { value, until: now() + (value ? IDENTITY_TTL_MS : FAILURE_TTL_MS) }
        return value
      }).finally(() => { inflight = null })
      return inflight
    },

    async visibility(target: GithubTarget) {
      const repoPath = `repos/${target.owner}/${target.repo}`
      try {
        return visibilityOf((await run(['api', repoPath, '--jq', '.visibility'])).trim())
      } catch (error) {
        if (isNotFound(error)) return 'not_found'
      }
      // No CLI (or signed out): ask anonymously. Anonymous requests only ever see public repositories.
      try {
        const res = await fetchImpl(`https://api.github.com/${repoPath}`, {
          headers: { accept: 'application/vnd.github+json', 'user-agent': 'specrails-desktop' },
          signal: AbortSignal.timeout(10_000),
        })
        if (res.status === 404) return 'not_found'
        if (!res.ok) return 'unknown'
        const body = await res.json() as { private?: unknown; visibility?: unknown }
        return body.private === false ? 'public' : visibilityOf(body.visibility)
      } catch {
        return 'unknown'
      }
    },

    async search(query, owners, limit) {
      const args = ['search', 'repos', query, '--limit', String(limit), '--json', 'fullName,description,visibility,url,updatedAt,isArchived']
      for (const owner of owners ?? []) args.push('--owner', owner)
      let stdout: string
      try { stdout = await run(args) } catch { throw new GithubUnavailableError() }
      const rows = JSON.parse(stdout || '[]') as Array<Record<string, unknown>>
      return rows.map((row): GithubSearchResult => ({
        fullName: String(row.fullName ?? ''),
        description: typeof row.description === 'string' && row.description ? row.description : null,
        visibility: visibilityOf(row.visibility),
        url: String(row.url ?? ''),
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null,
        archived: row.isArchived === true,
      })).filter((row) => row.fullName && row.url)
    },
  }
}
