import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
vi.mock('../../auth', () => ({ loadOrGenerateToken: () => 'catalog-test-token-no-filesystem-access' }))
import { z } from 'zod'
import { initDesktopDb, type DbInstance } from '../../desktop-db'
import type { ProjectRegistry, ProjectContext } from '../../project-registry'
import { MobileEventBus } from '../../mobile/mobile-event-bus'
import { buildToolSpecs } from './catalog'
import type { McpToolContext } from './types'
import { setActiveProject } from './types'

// A registry stub exposing one project so requireProject() resolves; apiCall is
// exercised against a mocked fetch so we cover every domain handler's switch
// branches without a live server.
function makeCtx(db: DbInstance, repoPath = '/tmp/p1'): McpToolContext {
  const project = { id: 'p1', slug: 'p1', name: 'P1', path: repoPath, provider: 'claude', providers: ['claude'] } as unknown as ProjectContext['project']
  const pc = { project } as ProjectContext
  const registry = {
    desktopDb: db,
    listContexts: () => [pc],
    listProjects: () => [project],
    getProjectRow: (id: string) => id === 'p1' ? project : undefined,
    getContext: (id: string) => (id === 'p1' ? pc : undefined),
    getContextByPath: (p: string) => (p === repoPath ? pc : undefined),
    removeProject: () => undefined,
  } as unknown as ProjectRegistry
  return { registry, desktopDb: db, broadcast: () => {}, eventBus: new MobileEventBus(), desktopPort: 4299 }
}

function actionOptions(spec: ReturnType<typeof buildToolSpecs>[number]): string[] {
  const field = spec.inputSchema.action as z.ZodTypeAny | undefined
  if (field && field instanceof z.ZodEnum) return field.options as string[]
  return []
}

describe('tool catalog smoke (all domains)', () => {
  let db: DbInstance
  let ctx: McpToolContext
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    ctx = makeCtx(db)
    setActiveProject('p1')
    fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, jobId: 'job-1', requestId: 'req-1' }),
    }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    setActiveProject(null)
  })

  it('routes workspace membership configuration through guarded project endpoints with the proper permission tier', async () => {
    const tool = buildToolSpecs().find(t => t.name === 'specrails_projects')!
    const tier = tool.tier as (args: Record<string, unknown>) => string
    expect(tier({ action: 'repositories' })).toBe('read')
    expect(tier({ action: 'repository_update' })).toBe('write')
    expect(tier({ action: 'repository_remove' })).toBe('destructive')
    await tool.handler(ctx, { action: 'repository_update', projectId: 'p1', repositoryId: 'primary-p1', workspacePaths: ['studio'] })
    const [url, init] = fetchMock.mock.calls.at(-1)! as unknown as [string, RequestInit]
    expect(url).toContain('/api/projects/p1/repositories/primary-p1')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({ workspacePaths: ['studio'] })
    expect(() => tool.handler(ctx, { action: 'repository_update', projectId: 'p1' })).toThrow('repositoryId')
  })

  it('forwards code workspaces on registration and standalone loop launches', async () => {
    const setup = buildToolSpecs().find(t => t.name === 'specrails_setup')!
    await setup.handler(ctx, { action: 'add_project', path: '/skills', workspacePaths: ['studio'], repositories: [{ path: '/api' }] })
    expect(JSON.parse(String((fetchMock.mock.calls.at(-1)! as unknown as [string, RequestInit])[1].body))).toMatchObject({ workspacePaths: ['studio'], repositories: [{ path: '/api' }] })
    const loop = buildToolSpecs().find(t => t.name === 'specrails_loops')!
    await loop.handler(ctx, { action: 'run', projectId: 'p1', loopId: 'loop-1', workspaceSelection: { 'primary-p1': ['/skills/studio'] } })
    expect(JSON.parse(String((fetchMock.mock.calls.at(-1)! as unknown as [string, RequestInit])[1].body))).toMatchObject({ workspaceSelection: { 'primary-p1': ['/skills/studio'] } })
  })

  it('every tool has a name, description and input schema', () => {
    for (const spec of buildToolSpecs()) {
      expect(spec.name).toMatch(/^specrails_/)
      expect(spec.description.length).toBeGreaterThan(10)
      expect(typeof spec.inputSchema).toBe('object')
    }
  })

  it('keeps Code Explorer tree payloads compact and accepts the file alias', async () => {
    const code = buildToolSpecs().find((spec) => spec.name === 'specrails_code')!
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        entries: [{ path: 'src/a.ts', kind: 'file', sizeBytes: 900, provenance: { rows: new Array(50).fill({}) } }],
        nextCursor: 'next-page',
      }),
    })
    const tree = await code.handler(ctx, { action: 'tree', filter: 'all' }) as { entries: unknown[]; nextCursor: string }
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('filter=all&limit=200'),
      expect.anything(),
    )
    expect(tree.entries).toEqual([{ path: 'src/a.ts', kind: 'file' }])
    expect(tree.nextCursor).toBe('next-page')

    await code.handler(ctx, { action: 'read_file', file: 'src/a.ts' })
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('path=src%2Fa.ts'),
      expect.anything(),
    )
  })

  it('every action of every domain tool dispatches (or validates) without crashing the framework', async () => {
    const genericArgs: Record<string, unknown> = {
      projectId: 'p1',
      id: '1',
      ticketId: 1,
      jobId: 'job-1',
      railIndex: 0,
      ticketIds: [1],
      name: 'thing',
      title: 'Thing',
      description: 'desc',
      idea: 'an idea',
      text: 'hello',
      instructions: 'do it',
      path: '/code/file.ts',
      ref: 'job-1',
      loopId: 'loop-1',
      templateId: 'tpl-1',
      conversationId: 'c1',
      agentId: 'custom-x',
      refineId: 'r1',
      profile: { name: 'p' },
      value: 'v',
      key: 'k',
      provider: 'claude',
      jobIds: ['a', 'b'],
      mode: 'implement',
      body: 'body',
      content: 'content',
    }

    let dispatched = 0
    for (const spec of buildToolSpecs()) {
      const opts = actionOptions(spec)
      if (opts.length === 0) continue
      for (const action of opts) {
        try {
          await spec.handler(ctx, { ...genericArgs, action })
          dispatched++
        } catch (err) {
          // A validation/parse throw is fine — the handler still executed its
          // branch. We only fail on a framework-level programming error.
          expect(err).toBeInstanceOf(Error)
        }
      }
    }
    // The mocked fetch should have been hit by the many read/write branches.
    expect(fetchMock).toHaveBeenCalled()
    expect(dispatched).toBeGreaterThan(20)
  })

  it('minimal args exercise each handler validation branch', async () => {
    for (const spec of buildToolSpecs()) {
      for (const action of actionOptions(spec)) {
        try {
          // Only action + projectId → many actions throw on missing required
          // params, exercising their validation branches.
          await spec.handler(ctx, { action, projectId: 'p1' })
        } catch (err) {
          expect(err).toBeInstanceOf(Error)
        }
      }
    }
  })

  it('unknown action throws a clear error', async () => {
    for (const spec of buildToolSpecs()) {
      if (actionOptions(spec).length === 0) continue
      await expect(async () => spec.handler(ctx, { action: '__nope__', projectId: 'p1' })).rejects.toThrow()
    }
  })

  it('async actions append a watch hint', async () => {
    const rails = buildToolSpecs().find((s) => s.name === 'specrails_rails')!
    const res = (await rails.handler(ctx, { action: 'launch', projectId: 'p1', railIndex: 0, mode: 'implement', ticketIds: [1] })) as { hint?: string }
    expect(res.hint).toMatch(/specrails_watch/)
  })

  it('offers only Implement as a built-in workflow: the freestyle mode left the enum and the loop id docs', () => {
    const rails = buildToolSpecs().find((s) => s.name === 'specrails_rails')!
    expect(rails.description).toContain('Implement is the only built-in workflow')
    expect(rails.description).toContain('builtin_loop_retired')
    expect(rails.description).not.toContain('Freestyle", use "freestyle"')
    const mode = rails.inputSchema.mode as z.ZodTypeAny
    expect(mode.safeParse('freestyle').success).toBe(false)
    expect(mode.safeParse('implement').success).toBe(true)
    expect(mode.safeParse('loop').success).toBe(true)
    expect((rails.inputSchema.loopId as z.ZodTypeAny).description).not.toContain('sdd-quick-openspec')
    const loops = buildToolSpecs().find((s) => s.name === 'specrails_loops')!
    expect(loops.description).toContain('factory:implement')
    expect(loops.description).not.toContain('factory:freestyle')
    expect(loops.description).not.toContain('factory:sdd-quick-openspec')
  })

  // Origin link (safe-pr-review-flow): a launch driven by the in-app agent tags
  // itself with the launching conversation so the PR-decision card fires there.
  describe('rails launch origin link', () => {
    const launchBody = (): Record<string, unknown> => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/rails/0/launch'))
      expect(call).toBeTruthy()
      return JSON.parse((call![1] as { body: string }).body)
    }

    it('includes originConversationId + originSurface=agent-chat when the ctx carries the id', async () => {
      const rails = buildToolSpecs().find((s) => s.name === 'specrails_rails')!
      await rails.handler({ ...ctx, originConversationId: 'conv-42' }, { action: 'launch', projectId: 'p1', railIndex: 0 })
      expect(launchBody()).toMatchObject({ originConversationId: 'conv-42', originSurface: 'agent-chat' })
    })

    it('omits both fields when the ctx has no id (external client / dashboard)', async () => {
      const rails = buildToolSpecs().find((s) => s.name === 'specrails_rails')!
      await rails.handler(ctx, { action: 'launch', projectId: 'p1', railIndex: 0 })
      const body = launchBody()
      expect(body).not.toHaveProperty('originConversationId')
      expect(body).not.toHaveProperty('originSurface')
    })

    it('omits both fields when the ctx id sanitized to null (malformed header)', async () => {
      const rails = buildToolSpecs().find((s) => s.name === 'specrails_rails')!
      await rails.handler({ ...ctx, originConversationId: null }, { action: 'launch', projectId: 'p1', railIndex: 0 })
      const body = launchBody()
      expect(body).not.toHaveProperty('originConversationId')
      expect(body).not.toHaveProperty('originSurface')
    })
  })
})

describe('specrails_env tool', () => {
  let db: DbInstance
  let ctx: McpToolContext
  let tmpDir: string | null = null

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    ctx = makeCtx(db)
    setActiveProject('p1')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    setActiveProject(null)
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = null
  })

  const envSpec = () => buildToolSpecs().find((s) => s.name === 'specrails_env')!

  function mockSettingsFetch(initial: string[] = []) {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (String(url).endsWith('/settings') && method === 'GET') {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ worktreeEnvPassthrough: initial }),
        }
      }
      if (String(url).endsWith('/settings') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { worktreeEnvPassthrough?: string[] }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, settings: { worktreeEnvPassthrough: body.worktreeEnvPassthrough ?? [] } }),
        }
      }
      return { ok: false, status: 404, text: async () => JSON.stringify({ error: 'not found' }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('is registered with read actions and write actions at the correct tiers', () => {
    const spec = envSpec()
    expect(spec).toBeTruthy()
    expect(actionOptions(spec)).toEqual(['get', 'status', 'recheck', 'scan', 'set', 'auto_configure'])
    const tier = spec.tier as (a: Record<string, unknown>) => string
    expect(tier({ action: 'get' })).toBe('read')
    expect(tier({ action: 'status' })).toBe('read')
    expect(tier({ action: 'recheck' })).toBe('read')
    expect(tier({ action: 'scan' })).toBe('read')
    expect(tier({ action: 'set' })).toBe('write')
    expect(tier({ action: 'auto_configure' })).toBe('write')
  })

  it('get, status and recheck return names and states only, never values', async () => {
    const leaky = {
      loginShellRecovery: true, timeoutMs: 10000, checking: false,
      names: [{ name: 'NODE_AUTH_TOKEN', status: 'recovered', shell: '/bin/zsh', checkedAt: '2026-10-09T00:00:00.000Z', exitCode: 1, value: 'fixture-secret-mcp-value' }],
    }
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (String(url).endsWith('/settings')) return { ok: true, status: 200, text: async () => JSON.stringify({ worktreeEnvPassthrough: ['NODE_AUTH_TOKEN'] }) }
      if (String(url).endsWith('/env-passthrough/status') && method === 'GET') return { ok: true, status: 200, text: async () => JSON.stringify(leaky) }
      if (String(url).endsWith('/env-passthrough/recheck') && method === 'POST') return { ok: true, status: 200, text: async () => JSON.stringify(leaky) }
      return { ok: false, status: 404, text: async () => JSON.stringify({ error: 'not found' }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const expected = { name: 'NODE_AUTH_TOKEN', status: 'recovered', shell: '/bin/zsh', checkedAt: '2026-10-09T00:00:00.000Z', exitCode: 1 }

    const get = await envSpec().handler(ctx, { action: 'get', projectId: 'p1' })
    expect(get).toEqual({ names: ['NODE_AUTH_TOKEN'], agentEnvMode: 'inherit', statuses: [expected] })
    const status = await envSpec().handler(ctx, { action: 'status', projectId: 'p1' })
    expect(status).toEqual({ checking: false, loginShellRecovery: true, timeoutMs: 10000, statuses: [expected] })
    const recheck = await envSpec().handler(ctx, { action: 'recheck', projectId: 'p1' })
    expect(recheck).toEqual(status)
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/env-passthrough/recheck') && (init as RequestInit | undefined)?.method === 'POST')).toBe(true)
    for (const output of [get, status, recheck]) expect(JSON.stringify(output)).not.toContain('fixture-secret-mcp-value')
  })

  it('get reports the agent environment mode, and no action can change it', async () => {
    const fetchMock = vi.fn(async (url: string) => String(url).endsWith('/settings')
      ? { ok: true, status: 200, text: async () => JSON.stringify({ worktreeEnvPassthrough: [], agentEnvMode: 'minimal' }) }
      : { ok: false, status: 404, text: async () => JSON.stringify({ error: 'not found' }) })
    vi.stubGlobal('fetch', fetchMock)
    await expect(envSpec().handler(ctx, { action: 'get', projectId: 'p1' })).resolves.toMatchObject({ agentEnvMode: 'minimal' })
    await envSpec().handler(ctx, { action: 'set', projectId: 'p1', names: ['AWS_PROFILE'] }).catch(() => undefined)
    const bodies = fetchMock.mock.calls.map((call) => String(((call as unknown[])[1] as RequestInit | undefined)?.body ?? ''))
    expect(bodies.some((body) => body.includes('agentEnvMode'))).toBe(false)
  })

  it('get still answers names when the status route is unavailable', async () => {
    mockSettingsFetch(['AWS_PROFILE'])
    await expect(envSpec().handler(ctx, { action: 'get', projectId: 'p1' })).resolves.toEqual({ names: ['AWS_PROFILE'], agentEnvMode: 'inherit' })
  })

  it('set merges requested names with existing settings and writes names only', async () => {
    const fetchMock = mockSettingsFetch(['AWS_PROFILE'])

    const res = await envSpec().handler(ctx, {
      action: 'set',
      projectId: 'p1',
      names: ['NODE_AUTH_TOKEN', 'AWS_PROFILE', 'NODE_AUTH_TOKEN'],
    }) as { names: string[]; changed: string[] }

    expect(res.names).toEqual(['AWS_PROFILE', 'NODE_AUTH_TOKEN'])
    expect(res.changed).toEqual(['NODE_AUTH_TOKEN'])
    const patch = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/settings') && (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patch).toBeTruthy()
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({
      worktreeEnvPassthrough: ['AWS_PROFILE', 'NODE_AUTH_TOKEN'],
    })
    expect(JSON.stringify(patch)).not.toContain('secret')
  })

  it('auto_configure scans the repo and merges discovered package-token candidates', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-mcp-env-'))
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
      dependencies: { '@acme/design-system': '1.0.0' },
    }))
    ctx = makeCtx(db, tmpDir)
    const fetchMock = mockSettingsFetch(['AWS_PROFILE'])

    const res = await envSpec().handler(ctx, { action: 'auto_configure', projectId: 'p1' }) as {
      names: string[]
      changed: string[]
      scan: { candidates: Array<{ name: string }> }
    }

    expect(res.scan.candidates.map((c) => c.name)).toEqual(['NODE_AUTH_TOKEN', 'NPM_TOKEN'])
    expect(res.names).toEqual(['AWS_PROFILE', 'NODE_AUTH_TOKEN', 'NPM_TOKEN'])
    expect(res.changed).toEqual(['NODE_AUTH_TOKEN', 'NPM_TOKEN'])
    const patch = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/settings') && (init as RequestInit | undefined)?.method === 'PATCH')
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({
      worktreeEnvPassthrough: ['AWS_PROFILE', 'NODE_AUTH_TOKEN', 'NPM_TOKEN'],
    })
  })
})

describe('specrails_git tool', () => {
  let db: DbInstance
  let ctx: McpToolContext
  beforeEach(() => { db = initDesktopDb(':memory:'); ctx = makeCtx(db); setActiveProject('p1') })
  afterEach(() => { vi.unstubAllGlobals(); setActiveProject(null) })

  const gitSpec = () => buildToolSpecs().find((s) => s.name === 'specrails_git')!

  it('is registered as a READ-tier tool with a read-only action enum', () => {
    const spec = gitSpec()
    expect(spec).toBeTruthy()
    expect(spec.hintTier).toBe('read')
    expect(spec.tier).toBe('read') // constant, never ai-spawn/destructive
    const actions = actionOptions(spec)
    expect(actions).toEqual(expect.arrayContaining(['remote', 'gh_repo', 'gh_auth']))
    // No mutating action is exposed.
    for (const a of actions) expect(a).not.toMatch(/push|create|merge|commit|checkout|delete/)
  })

  it('handler GETs the diagnostic endpoint for the chosen action', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true, status: 200,
      text: async () => JSON.stringify({ action: 'remote', command: 'git remote -v', ok: true, exitCode: 0, stdout: 'origin ...', stderr: '' }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const r = await gitSpec().handler(ctx, { action: 'remote' }) as Record<string, unknown>
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/projects/p1/git/diagnostic?action=remote')
    expect(r).toMatchObject({ action: 'remote', ok: true })
  })

  it('adds a report-the-real-state hint when the command exited non-zero', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true, status: 200,
      text: async () => JSON.stringify({ action: 'gh_repo', ok: false, exitCode: 1, stdout: '', stderr: 'no git remotes found' }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const r = await gitSpec().handler(ctx, { action: 'gh_repo' }) as Record<string, unknown>
    expect(String(r.hint)).toContain('report the real state')
  })
})

describe('specrails_support tool', () => {
  let db: DbInstance
  let ctx: McpToolContext
  beforeEach(() => { db = initDesktopDb(':memory:'); ctx = makeCtx(db); setActiveProject('p1') })
  afterEach(() => { vi.unstubAllGlobals(); setActiveProject(null) })

  const supportSpec = () => buildToolSpecs().find((s) => s.name === 'specrails_support')!

  it('routes support triage away from spec creation and recognizes missing framework files', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      text: async () => {
        if (String(url).includes('/core-update/status')) {
          return JSON.stringify({ available: true, currentVersion: '4.8.0', latestVersion: null, updateAvailable: false })
        }
        if (String(url).includes('/setup/checkpoints')) {
          return JSON.stringify({ isInstalling: false, logLines: ['missing baseline agents'] })
        }
        return JSON.stringify({ ok: true })
      },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await supportSpec().handler(ctx, {
      action: 'triage',
      projectId: 'p1',
      question: 'The job failed because no agents or skills were found',
    }) as Record<string, unknown>

    expect(res).toMatchObject({
      mode: 'support-triage',
      doNotCreateSpec: true,
      topic: 'framework_install',
    })
    const diagnostics = res.localDiagnostics as { setupCheckpoints?: { skipped?: boolean; reason?: string } }
    expect(diagnostics.setupCheckpoints?.skipped).toBe(true)
    expect(diagnostics.setupCheckpoints?.reason).toContain('not a specrails-core health check')
    expect(String(res.recommendedNextSteps)).toContain('specrails-core')
    expect(String(res.recommendedNextSteps)).toContain('Settings → Updates')
    expect(String(res.recommendedNextSteps)).not.toContain('npx specrails-core')
    expect(String(res.availableRepairActions)).not.toContain('npx specrails-core')
    expect(String(res.availableRepairActions)).toContain('specrails_system(updates, op:"check") then op:"apply"')
    expect(String(res.availableRepairActions)).not.toContain('reassemble_project_workspace')
    expect(String(res.recommendedNextSteps)).toContain('Never recommend specrails_projects(provision)')
    expect(String(res.supportPrompt)).toContain('Do not create or propose a spec')
  })

  it('exposes only global core update as ai-spawn for core support', () => {
    const spec = supportSpec()
    const tier = spec.tier as (a: Record<string, unknown>) => string
    expect(tier({ action: 'triage' })).toBe('read')
    expect(tier({ action: 'core_update_status' })).toBe('read')
    expect(tier({ action: 'api_meta' })).toBe('read')
    expect(actionOptions(spec)).toContain('api_meta')
    expect(tier({ action: 'core_update_apply' })).toBe('ai-spawn')
    expect(actionOptions(spec)).not.toContain('reassemble_project_workspace')
  })
})

describe('specrails_code find + not-found hint', () => {
  let db: DbInstance
  let ctx: McpToolContext
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    ctx = makeCtx(db)
    setActiveProject('p1')
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    setActiveProject(null)
  })

  const code = () => buildToolSpecs().find((spec) => spec.name === 'specrails_code')!

  it('exposes find as a read-tier action', () => {
    expect(actionOptions(code())).toContain('find')
    expect((code().tier as (a: Record<string, unknown>) => string)({ action: 'find' })).toBe('read')
  })

  it('find forwards the query (path/file fallback, capped limit) and hints at read_file', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ query: 'LessonView.tsx', matches: [{ path: 'src/a/LessonView.tsx', match: 'suffix' }], total: 1 }),
    })
    const r = (await code().handler(ctx, { action: 'find', query: ' LessonView.tsx ', limit: 500 })) as Record<string, unknown>
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('/code/find?q=LessonView.tsx&limit=50'),
      expect.anything(),
    )
    expect(String(r.hint)).toContain('read_file')

    await code().handler(ctx, { action: 'find', path: 'components/detail/LessonView.tsx' })
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('/code/find?q=components%2Fdetail%2FLessonView.tsx&limit=20'),
      expect.anything(),
    )
    await expect(code().handler(ctx, { action: 'find' })).rejects.toThrow(/requires a "query"/)
  })

  it('find with no matches says so instead of pretending', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ query: 'nope', matches: [], total: 0 }),
    })
    const r = (await code().handler(ctx, { action: 'find', query: 'nope' })) as Record<string, unknown>
    expect(String(r.hint)).toContain('No file matches')
  })

  it('read_file / summary 404s point the caller at find with the bare file name', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ error: 'file not found' }),
    })
    await expect(code().handler(ctx, { action: 'read_file', path: 'components/detail/LessonView.tsx' })).rejects.toThrow(
      /find", query: "LessonView\.tsx"/,
    )
    await expect(code().handler(ctx, { action: 'summary', file: 'a\\b\\c.ts' })).rejects.toThrow(/query: "c\.ts"/)
  })

  it('a 404 that is not "file not found" (feature flag off) keeps the raw error', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404, text: async () => '' })
    await expect(code().handler(ctx, { action: 'read_file', path: 'x.ts' })).rejects.toThrow(/→ 404: null$/)
  })
})
