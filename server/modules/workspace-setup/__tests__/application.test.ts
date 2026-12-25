import { describe, expect, it, vi } from 'vitest'
import { createWorkspaceSetup, workspaceReadyNote } from '../application'
import { parseWorkspacePlan, type WorkspacePlan } from '../domain'
import { WorkspaceSetupError, type FolderFacts, type RegisteredRepository, type WorkspaceSetupPort } from '../ports'

function plan(value: unknown): WorkspacePlan {
  const parsed = parseWorkspacePlan(value)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.plan
}

function fakePort(state: {
  registered?: RegisteredRepository[]
  folders?: Record<string, FolderFacts>
  projects?: Record<string, string>
  blocked?: string[]
  failClone?: string
} = {}) {
  const folders: Record<string, FolderFacts> = { ...(state.folders ?? {}) }
  const port: WorkspaceSetupPort = {
    cloneRoot: () => '/home/me/repos',
    registeredRepositories: () => state.registered ?? [],
    projectName: (id) => state.projects?.[id] ?? null,
    folder: vi.fn(async (p: string) => folders[p] ?? { exists: false, isDirectory: false, origin: null }),
    checkClone: vi.fn(async (url: string) => state.blocked?.includes(url)
      ? { allowed: false as const, target: null, code: 'public_repository_blocked' as const, message: 'blocked' }
      : { allowed: true as const, target: { owner: 'acme', repo: 'x' }, basis: 'owner' as const }),
    clone: vi.fn(async (url: string, destination: string) => {
      if (url === state.failClone) throw new WorkspaceSetupError('clone_failed', 'Clone failed', 502)
      const [owner, repo] = url.split('/').slice(-2)
      folders[destination] = { exists: true, isDirectory: true, origin: { owner, repo } }
      return destination
    }),
    createRepository: vi.fn(async (destination: string) => {
      folders[destination] = { exists: true, isDirectory: true, origin: null }
      return destination
    }),
    createProject: vi.fn(async (input) => ({ projectId: 'new-project', repositoryIds: [input.path, ...input.repositories.map((r) => r.path)].map((_, i) => `repo-${i}`) })),
    addRepository: vi.fn(async (_projectId, input) => `added-${input.name}`),
    addSpecRepositories: vi.fn(async () => {}),
  }
  return port
}

const createPlan = plan({ project: { mode: 'create', name: 'Checkout' }, repositories: [{ url: 'acme/checkout-web' }, { url: 'acme/payments-api' }] })

describe('preview', () => {
  it('shows clones to the clone folder', async () => {
    const view = await createWorkspaceSetup(fakePort()).preview(createPlan)
    expect(view.canApply).toBe(true)
    expect(view.repositories.map((r) => r.action)).toEqual([
      { kind: 'clone', destination: '/home/me/repos/checkout-web' },
      { kind: 'clone', destination: '/home/me/repos/payments-api' },
    ])
  })

  it('reuses a registered checkout matched by its remote', async () => {
    const port = fakePort({
      registered: [{ projectId: 'other', repositoryId: 'r9', path: '/work/payments' }],
      folders: { '/work/payments': { exists: true, isDirectory: true, origin: { owner: 'ACME', repo: 'payments-api' } } },
    })
    const view = await createWorkspaceSetup(port).preview(createPlan)
    expect(view.repositories[1].action).toEqual({ kind: 'registered', path: '/work/payments' })
    expect(port.checkClone).toHaveBeenCalledTimes(1)
  })

  it('applies destination overrides and the selection', async () => {
    const view = await createWorkspaceSetup(fakePort()).preview(createPlan, { include: [0], destinations: { 0: '/elsewhere/web' }, projectName: 'Shop' })
    expect(view.project).toEqual({ mode: 'create', name: 'Shop' })
    expect(view.repositories[0]).toMatchObject({ selected: true, action: { kind: 'clone', destination: '/elsewhere/web' } })
    expect(view.repositories[1].selected).toBe(false)
  })

  it('cannot apply while a selected repository is blocked, but can without it', async () => {
    const setup = createWorkspaceSetup(fakePort({ blocked: ['acme/payments-api'] }))
    expect((await setup.preview(createPlan)).canApply).toBe(false)
    expect((await setup.preview(createPlan, { include: [0] })).canApply).toBe(true)
  })

  it('refuses to extend a project that does not exist', async () => {
    await expect(createWorkspaceSetup(fakePort()).preview(plan({ project: { mode: 'extend', projectId: 'nope' }, repositories: [{ url: 'acme/a' }] }))).rejects.toMatchObject({ code: 'project_not_found' })
  })
})

describe('apply', () => {
  it('clones then creates the project with the first repository as primary', async () => {
    const port = fakePort()
    const applied = await createWorkspaceSetup(port).apply(createPlan, {}, { 0: 'clone-id-0001' })
    expect(port.clone).toHaveBeenNthCalledWith(1, 'acme/checkout-web', '/home/me/repos/checkout-web', 'clone-id-0001')
    expect(port.createProject).toHaveBeenCalledWith({ name: 'Checkout', path: '/home/me/repos/checkout-web', repositories: [{ path: '/home/me/repos/payments-api', name: 'payments-api' }] })
    expect(applied).toMatchObject({ projectId: 'new-project', created: true, repositories: [{ repositoryId: 'repo-0', action: 'clone' }, { repositoryId: 'repo-1', action: 'clone' }] })
  })

  it('registers nothing when a clone fails, and a retry reuses the clone that worked', async () => {
    const port = fakePort({ failClone: 'acme/payments-api' })
    const setup = createWorkspaceSetup(port)
    await expect(setup.apply(createPlan, {})).rejects.toMatchObject({ code: 'clone_failed', message: expect.stringContaining('payments-api') })
    expect(port.createProject).not.toHaveBeenCalled()
    const view = await setup.preview(createPlan)
    expect(view.repositories[0].action).toEqual({ kind: 'existing_clone', path: '/home/me/repos/checkout-web' })
  })

  it('refuses a blocked selection before cloning anything', async () => {
    const port = fakePort({ blocked: ['acme/payments-api'] })
    await expect(createWorkspaceSetup(port).apply(createPlan, {})).rejects.toMatchObject({ code: 'public_repository_blocked', status: 409 })
    expect(port.clone).not.toHaveBeenCalled()
  })

  it('extends a project, skips members and scopes the spec', async () => {
    const port = fakePort({
      projects: { p1: 'Checkout' },
      registered: [{ projectId: 'p1', repositoryId: 'web', path: '/work/web' }],
      folders: { '/work/web': { exists: true, isDirectory: true, origin: { owner: 'acme', repo: 'checkout-web' } } },
    })
    const extend = plan({ project: { mode: 'extend', projectId: 'p1' }, specId: 7, repositories: [{ url: 'acme/checkout-web' }, { url: 'acme/payments-api' }] })
    const applied = await createWorkspaceSetup(port).apply(extend, {})
    expect(port.addRepository).toHaveBeenCalledTimes(1)
    expect(port.addRepository).toHaveBeenCalledWith('p1', { path: '/home/me/repos/payments-api', name: 'payments-api' })
    expect(port.addSpecRepositories).toHaveBeenCalledWith('p1', 7, ['web', 'added-payments-api'])
    expect(applied).toMatchObject({ projectId: 'p1', projectName: 'Checkout', created: false })
  })

  it('has nothing to do when every repository is already a member and no spec is named', async () => {
    const port = fakePort({
      projects: { p1: 'Checkout' },
      registered: [{ projectId: 'p1', repositoryId: 'web', path: '/work/web' }],
      folders: { '/work/web': { exists: true, isDirectory: true, origin: { owner: 'acme', repo: 'checkout-web' } } },
    })
    await expect(createWorkspaceSetup(port).apply(plan({ project: { mode: 'extend', projectId: 'p1' }, repositories: [{ url: 'acme/checkout-web' }] }), {})).rejects.toMatchObject({ code: 'nothing_to_do' })
  })

  it('creates a brand-new repository and a project around it', async () => {
    const port = fakePort()
    const fresh = plan({ project: { mode: 'create', name: 'Side project' }, repositories: [{ new: true, name: 'side-project' }] })
    const view = await createWorkspaceSetup(port).preview(fresh)
    expect(view.repositories[0]).toMatchObject({ create: true, action: { kind: 'new_repository', destination: '/home/me/repos/side-project' } })
    expect(port.checkClone).not.toHaveBeenCalled()
    const applied = await createWorkspaceSetup(port).apply(fresh, {})
    expect(port.createRepository).toHaveBeenCalledWith('/home/me/repos/side-project', 'side-project')
    expect(port.createProject).toHaveBeenCalledWith({ name: 'Side project', path: '/home/me/repos/side-project', repositories: [] })
    expect(applied.repositories[0].action).toBe('new_repository')
  })

  it('needs a selection', async () => {
    await expect(createWorkspaceSetup(fakePort()).apply(createPlan, { include: [] })).rejects.toMatchObject({ code: 'nothing_selected' })
  })
})

describe('workspaceReadyNote', () => {
  const web = { index: 0, name: 'web', path: '/r/web', repositoryId: 'r1', action: 'clone' as const }

  it('gives the agent what it needs to go on: the project, its repositories and the Spec that works in them', () => {
    expect(workspaceReadyNote({ projectId: 'p1', projectName: 'Shop', created: true, repositories: [web, { ...web, name: 'api', path: '/r/api', repositoryId: 'r2' }], specId: null }))
      .toContain('project "Shop" (projectId p1) was created with web (repositoryId r1, /r/web); api (repositoryId r2, /r/api).')
    expect(workspaceReadyNote({ projectId: 'p1', projectName: 'Shop', created: false, repositories: [web], specId: 7 }))
      .toContain('project "Shop" (projectId p1) now also has web (repositoryId r1, /r/web). Spec #7 works in them too.')
  })
})
