import { describe, expect, it } from 'vitest'
import { allowedSearchResults, clampSearchLimit, decideCloneAccess, githubTarget, ownedBy, searchOwners, type GithubSearchResult } from '../domain'

const me = { login: 'jdoe', organizations: ['acme', 'Acme-Labs'] }

describe('githubTarget', () => {
  it.each([
    ['https://github.com/acme/payments-api', 'acme', 'payments-api'],
    ['https://github.com/acme/payments-api.git', 'acme', 'payments-api'],
    ['git@github.com:acme/web.app.git', 'acme', 'web.app'],
    ['ssh://git@github.com/acme/api/', 'acme', 'api'],
    ['acme/api', 'acme', 'api'],
  ])('%s', (url, owner, repo) => {
    expect(githubTarget(url)).toEqual({ owner, repo })
  })

  it.each(['https://gitlab.com/acme/api', 'acme', 'https://github.com/acme/api/tree/main', 'https://github.com/-bad/api', 'https://github.com/acme/..', 42])('rejects %s', (url) => {
    expect(githubTarget(url)).toBeNull()
  })
})

describe('decideCloneAccess', () => {
  const target = { owner: 'someone', repo: 'lib' }

  it('allows anything when the setting is on', () => {
    expect(decideCloneAccess({ target, allowPublic: true, identity: null, visibility: 'unknown' })).toMatchObject({ allowed: true, basis: 'setting' })
  })

  it('allows the person\'s own account and organizations, case-insensitively', () => {
    expect(decideCloneAccess({ target: { owner: 'ACME', repo: 'x' }, allowPublic: false, identity: me, visibility: 'public' })).toMatchObject({ allowed: true, basis: 'owner' })
    expect(decideCloneAccess({ target: { owner: 'jdoe', repo: 'x' }, allowPublic: false, identity: me, visibility: 'public' })).toMatchObject({ allowed: true, basis: 'owner' })
  })

  it.each(['private', 'internal', 'not_found'] as const)('allows a %s repository of another owner', (visibility) => {
    expect(decideCloneAccess({ target, allowPublic: false, identity: me, visibility })).toMatchObject({ allowed: true, basis: 'not_public' })
  })

  it('refuses a public repository of another owner', () => {
    expect(decideCloneAccess({ target, allowPublic: false, identity: me, visibility: 'public' })).toMatchObject({ allowed: false, code: 'public_repository_blocked' })
  })

  it('refuses when nothing can be determined', () => {
    expect(decideCloneAccess({ target, allowPublic: false, identity: null, visibility: 'unknown' })).toMatchObject({ allowed: false, code: 'repository_access_unknown' })
  })

  it('refuses an invalid source even with the setting on', () => {
    expect(decideCloneAccess({ target: null, allowPublic: true, identity: me, visibility: 'public' })).toMatchObject({ allowed: false, code: 'invalid_repository' })
  })
})

describe('search scope', () => {
  it('covers the account and organizations while off, everything while on', () => {
    expect(searchOwners({ login: 'jdoe', organizations: ['acme', 'ACME'] }, false)).toEqual(['jdoe', 'acme'])
    expect(searchOwners(me, true)).toBeNull()
  })

  it('drops public results of other owners while off', () => {
    const row = (fullName: string, visibility: GithubSearchResult['visibility']): GithubSearchResult => ({ fullName, visibility, description: null, url: `https://github.com/${fullName}`, updatedAt: null, archived: false })
    const results = [row('acme/api', 'public'), row('other/lib', 'public'), row('other/private', 'private')]
    expect(allowedSearchResults(results, me, false).map((r) => r.fullName)).toEqual(['acme/api', 'other/private'])
    expect(allowedSearchResults(results, me, true)).toHaveLength(3)
  })

  it('knows ownership', () => {
    expect(ownedBy(me, 'acme-labs')).toBe(true)
    expect(ownedBy(null, 'acme')).toBe(false)
  })

  it('clamps the limit', () => {
    expect(clampSearchLimit(undefined)).toBe(10)
    expect(clampSearchLimit(0)).toBe(1)
    expect(clampSearchLimit(500)).toBe(30)
  })
})
