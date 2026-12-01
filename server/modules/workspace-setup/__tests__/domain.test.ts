import { describe, expect, it } from 'vitest'
import { defaultDestination, extractWorkspacePlanBlocks, parseWorkspacePlan, resolveRepositoryAction, safeFolderName, selectedIndexes, selectedProjectName, type PlanRepository, type RepositoryFacts } from '../domain'

const create = { project: { mode: 'create', name: 'Checkout' }, repositories: [{ url: 'https://github.com/acme/checkout-web', why: 'UI' }] }

describe('parseWorkspacePlan', () => {
  it('normalises a create plan and drops unknown keys', () => {
    const parsed = parseWorkspacePlan({ ...create, reason: '  Needs   both ', extra: true })
    expect(parsed).toEqual({ ok: true, plan: {
      version: 1, reason: 'Needs both', project: { mode: 'create', name: 'Checkout' }, specId: null,
      repositories: [{ url: 'https://github.com/acme/checkout-web', target: { owner: 'acme', repo: 'checkout-web' }, path: null, create: false, name: 'checkout-web', why: 'UI' }],
    } })
  })

  it('accepts extend with a spec and a local folder', () => {
    const parsed = parseWorkspacePlan({ project: { mode: 'extend', projectId: 'p1' }, specId: 4, repositories: [{ path: '/work/payments-api/' }] })
    expect(parsed.ok && parsed.plan).toMatchObject({ project: { mode: 'extend', projectId: 'p1' }, specId: 4, repositories: [{ path: '/work/payments-api/', name: 'payments-api', url: null }] })
  })

  it('deduplicates the same repository', () => {
    const parsed = parseWorkspacePlan({ project: { mode: 'create', name: 'X' }, repositories: [{ url: 'acme/api' }, { url: 'https://github.com/ACME/api.git' }] })
    expect(parsed.ok && parsed.plan.repositories).toHaveLength(1)
  })

  it.each([
    [null, 'JSON object'],
    [{ repositories: [] }, 'project is required'],
    [{ project: { mode: 'create' }, repositories: [{ url: 'acme/a' }] }, 'needs a name'],
    [{ project: { mode: 'extend' }, repositories: [{ url: 'acme/a' }] }, 'projectId'],
    [{ project: { mode: 'other' }, repositories: [{ url: 'acme/a' }] }, 'mode'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [] }, 'At least one'],
    [{ project: { mode: 'create', name: 'X' }, repositories: Array.from({ length: 11 }, (_, i) => ({ url: `acme/r${i}` })) }, 'At most'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [{ url: 'acme/a', path: '/a' }] }, 'exactly one'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [{ url: 'acme/a', new: true, name: 'a' }] }, 'exactly one'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [{ new: true }] }, 'needs a name'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [{ url: 'https://gitlab.com/a/b' }] }, 'only GitHub'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [{ path: 'relative/dir' }] }, 'absolute'],
    [{ project: { mode: 'create', name: 'X' }, repositories: [{ url: 'acme/a' }], specId: 3 }, 'only valid when extending'],
    [{ project: { mode: 'extend', projectId: 'p' }, repositories: [{ url: 'acme/a' }], specId: -1 }, 'positive'],
  ])('rejects %j', (value, message) => {
    const parsed = parseWorkspacePlan(value)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain(message)
  })
})

describe('helpers', () => {
  it('extracts every plan block in order', () => {
    const content = 'Text\n```workspace-plan\n{"a":1}\n```\nmore\n```workspace-plan\nnot json\n```'
    expect(extractWorkspacePlanBlocks(content)).toEqual([{ a: 1 }, null])
  })

  it('builds destinations with the root separator', () => {
    expect(defaultDestination('/Users/me/repos/', 'api')).toBe('/Users/me/repos/api')
    expect(defaultDestination('C:\\code', 'api')).toBe('C:\\code\\api')
  })

  it('makes safe folder names', () => {
    expect(safeFolderName('My Repo!')).toBe('My-Repo')
    expect(safeFolderName('..')).toBeNull()
  })

  it('applies the selection', () => {
    const parsed = parseWorkspacePlan({ project: { mode: 'create', name: 'X' }, repositories: [{ url: 'acme/a' }, { url: 'acme/b' }] })
    if (!parsed.ok) throw new Error(parsed.error)
    expect(selectedIndexes(parsed.plan, {})).toEqual([0, 1])
    expect(selectedIndexes(parsed.plan, { include: [1, 7] })).toEqual([1])
    expect(selectedProjectName(parsed.plan, { projectName: '  Y ' })).toBe('Y')
    expect(selectedProjectName(parsed.plan, { projectName: '' })).toBe('X')
  })
})

describe('resolveRepositoryAction', () => {
  const repo: PlanRepository = { url: 'acme/api', target: { owner: 'acme', repo: 'api' }, path: null, create: false, name: 'api', why: null }
  const facts = (over: Partial<RepositoryFacts>): RepositoryFacts => ({ member: null, registered: null, destination: { path: '/r/api', exists: false, origin: null }, local: null, access: { allowed: true, target: repo.target!, basis: 'owner' }, ...over })

  it('prefers an existing membership, then a registered checkout', () => {
    expect(resolveRepositoryAction(repo, facts({ member: { path: '/x', repositoryId: 'r1' } }))).toEqual({ kind: 'already_member', path: '/x', repositoryId: 'r1' })
    expect(resolveRepositoryAction(repo, facts({ registered: { path: '/y' } }))).toEqual({ kind: 'registered', path: '/y' })
  })

  it('reuses a clone of the same repository at the destination, refuses another folder', () => {
    expect(resolveRepositoryAction(repo, facts({ destination: { path: '/r/api', exists: true, origin: { owner: 'ACME', repo: 'API' } } }))).toEqual({ kind: 'existing_clone', path: '/r/api' })
    expect(resolveRepositoryAction(repo, facts({ destination: { path: '/r/api', exists: true, origin: null } }))).toMatchObject({ kind: 'blocked', reason: 'destination_exists' })
  })

  it('clones when allowed and blocks with the access reason otherwise', () => {
    expect(resolveRepositoryAction(repo, facts({}))).toEqual({ kind: 'clone', destination: '/r/api' })
    expect(resolveRepositoryAction(repo, facts({ access: { allowed: false, target: repo.target, code: 'public_repository_blocked', message: 'no' } }))).toEqual({ kind: 'blocked', reason: 'public_repository_blocked', message: 'no' })
    expect(resolveRepositoryAction(repo, facts({ destination: { path: 'relative', exists: false, origin: null } }))).toMatchObject({ kind: 'blocked', reason: 'invalid_destination' })
  })

  it('creates a new repository in a free destination only', () => {
    const fresh: PlanRepository = { ...repo, url: null, target: null, create: true, name: 'my-app' }
    expect(resolveRepositoryAction(fresh, facts({ access: null }))).toEqual({ kind: 'new_repository', destination: '/r/api' })
    expect(resolveRepositoryAction(fresh, facts({ access: null, destination: { path: '/r/api', exists: true, origin: null } }))).toMatchObject({ kind: 'blocked', reason: 'destination_exists' })
  })

  it('uses an existing local folder and blocks a missing one', () => {
    const local: PlanRepository = { ...repo, url: null, target: null, path: '/work/api' }
    expect(resolveRepositoryAction(local, facts({ local: { exists: true, isDirectory: true } }))).toEqual({ kind: 'local_folder', path: '/work/api' })
    expect(resolveRepositoryAction(local, facts({ local: { exists: false, isDirectory: false } }))).toMatchObject({ kind: 'blocked', reason: 'folder_missing' })
  })
})
