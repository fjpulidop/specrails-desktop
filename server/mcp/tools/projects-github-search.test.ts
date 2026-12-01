import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb, setDesktopSetting, type DbInstance } from '../../desktop-db'
import { setAgentGithubPortForTests } from '../../modules/repository-access/adapters/runtime'
import type { GithubPort } from '../../modules/repository-access'
import { projectsTools } from './projects'
import { McpToolError } from './envelope'
import type { McpToolContext } from './types'

const tool = projectsTools()[0]
let db: DbInstance
const searches: Array<{ query: string; owners: readonly string[] | null; limit: number }> = []

function port(identity: Awaited<ReturnType<GithubPort['identity']>>): GithubPort {
  return {
    identity: async () => identity,
    visibility: async () => 'public',
    search: async (query, owners, limit) => {
      searches.push({ query, owners, limit })
      return [
        { fullName: 'acme/payments-api', description: 'Payments', visibility: 'private', url: 'https://github.com/acme/payments-api', updatedAt: null, archived: false },
        { fullName: 'stranger/payments', description: null, visibility: 'public', url: 'https://github.com/stranger/payments', updatedAt: null, archived: false },
      ]
    },
  }
}

beforeEach(() => { db = initDesktopDb(':memory:'); searches.length = 0 })
afterEach(() => { setAgentGithubPortForTests(null); db.close() })

describe('specrails_projects github_search', () => {
  const ctx = () => ({ desktopDb: db }) as unknown as McpToolContext

  it('[spec:agent-repository-access] searches only the person\'s account and organizations by default', async () => {
    setAgentGithubPortForTests(port({ login: 'jdoe', organizations: ['acme'] }))
    const result = await tool.handler(ctx(), { action: 'github_search', query: 'payments' }) as { scope: string; results: Array<{ fullName: string }>; note: string }
    expect(searches).toEqual([{ query: 'payments', owners: ['jdoe', 'acme'], limit: 10 }])
    expect(result.scope).toBe('own')
    expect(result.results.map((r) => r.fullName)).toEqual(['acme/payments-api'])
    expect(result.note).toContain('only the person\'s account and organizations')
  })

  it('searches all of GitHub when public repositories are on', async () => {
    setAgentGithubPortForTests(port({ login: 'jdoe', organizations: [] }))
    setDesktopSetting(db, 'agent_public_github_repos', 'true')
    const result = await tool.handler(ctx(), { action: 'github_search', query: 'payments' }) as { scope: string; results: unknown[] }
    expect(searches[0].owners).toBeNull()
    expect(result).toMatchObject({ scope: 'all' })
    expect(result.results).toHaveLength(2)
  })

  it('says GitHub is unavailable without a signed-in CLI, and needs a query', async () => {
    setAgentGithubPortForTests(port(null))
    await expect(tool.handler(ctx(), { action: 'github_search', query: 'x' })).rejects.toBeInstanceOf(McpToolError)
    await expect(tool.handler(ctx(), { action: 'github_search', query: 'x' })).rejects.toThrow('gh auth login')
    await expect(tool.handler(ctx(), { action: 'github_search' })).rejects.toThrow('requires query')
  })
})
