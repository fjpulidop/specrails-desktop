import { describe, expect, it, vi } from 'vitest'
import { createRepositoryAccess } from '../application'
import { GithubUnavailableError, type GithubPort } from '../ports'

function port(overrides: Partial<GithubPort> = {}): GithubPort {
  return {
    identity: vi.fn(async () => ({ login: 'jdoe', organizations: ['acme'] })),
    visibility: vi.fn(async () => 'public' as const),
    search: vi.fn(async () => []),
    ...overrides,
  }
}

describe('createRepositoryAccess', () => {
  it('asks nothing when the setting is on', async () => {
    const github = port()
    const access = createRepositoryAccess({ github, allowPublic: () => true })
    await expect(access.checkClone('other/lib')).resolves.toMatchObject({ allowed: true, basis: 'setting' })
    expect(github.identity).not.toHaveBeenCalled()
    expect(github.visibility).not.toHaveBeenCalled()
  })

  it('skips the visibility lookup for the person\'s own organization', async () => {
    const github = port()
    await expect(createRepositoryAccess({ github, allowPublic: () => false }).checkClone('https://github.com/acme/api')).resolves.toMatchObject({ allowed: true, basis: 'owner' })
    expect(github.visibility).not.toHaveBeenCalled()
  })

  it('refuses another owner\'s public repository and allows a private one', async () => {
    const access = (visibility: 'public' | 'private') => createRepositoryAccess({ github: port({ visibility: async () => visibility }), allowPublic: () => false })
    await expect(access('public').checkClone('other/lib')).resolves.toMatchObject({ allowed: false, code: 'public_repository_blocked' })
    await expect(access('private').checkClone('other/lib')).resolves.toMatchObject({ allowed: true })
  })

  it('treats failing lookups as unknown and refuses', async () => {
    const github = port({ identity: async () => { throw new Error('boom') }, visibility: async () => { throw new Error('boom') } })
    await expect(createRepositoryAccess({ github, allowPublic: () => false }).checkClone('other/lib')).resolves.toMatchObject({ allowed: false, code: 'repository_access_unknown' })
  })

  it('reads the setting on every call', async () => {
    let allow = false
    const access = createRepositoryAccess({ github: port(), allowPublic: () => allow })
    await expect(access.checkClone('other/lib')).resolves.toMatchObject({ allowed: false })
    allow = true
    await expect(access.checkClone('other/lib')).resolves.toMatchObject({ allowed: true })
  })

  it('scopes the search to the account and organizations while off', async () => {
    const search = vi.fn(async () => [
      { fullName: 'acme/api', description: null, visibility: 'public' as const, url: 'https://github.com/acme/api', updatedAt: null, archived: false },
      { fullName: 'other/lib', description: null, visibility: 'public' as const, url: 'https://github.com/other/lib', updatedAt: null, archived: false },
    ])
    const result = await createRepositoryAccess({ github: port({ search }), allowPublic: () => false }).search(' payments ', 50)
    expect(search).toHaveBeenCalledWith('payments', ['jdoe', 'acme'], 30)
    expect(result).toMatchObject({ scope: 'own', owners: ['jdoe', 'acme'] })
    expect(result.results.map((r) => r.fullName)).toEqual(['acme/api'])
  })

  it('searches everything while on', async () => {
    const search = vi.fn(async () => [])
    await expect(createRepositoryAccess({ github: port({ search }), allowPublic: () => true }).search('x')).resolves.toMatchObject({ scope: 'all', owners: [] })
    expect(search).toHaveBeenCalledWith('x', null, 10)
  })

  it('says GitHub is unavailable without a signed-in CLI', async () => {
    const access = createRepositoryAccess({ github: port({ identity: async () => null }), allowPublic: () => false })
    await expect(access.search('x')).rejects.toBeInstanceOf(GithubUnavailableError)
    await expect(access.search('   ')).rejects.toThrow('requires a query')
  })
})
