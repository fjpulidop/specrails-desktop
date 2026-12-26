import { openPluginWindow } from '../../lib/plugin-windows'
vi.mock('../../lib/plugin-windows', () => ({ isPluginWindowRoute: () => false, openPluginWindow: vi.fn().mockResolvedValue(undefined) }))
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import PluginsPage from '../PluginsPage'

const registerHandler = vi.fn()
const unregisterHandler = vi.fn()

vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler,
    unregisterHandler,
  }),
}))

// The same list on every render, as the app gives it: the page reads again only when it changes.
const desktop = vi.hoisted(() => ({ projects: [] as unknown[] }))
vi.mock('../../../../hooks/useDesktop', () => ({
  projectProviders: (project: { provider: string; providers?: string[] }) =>
    project.providers && project.providers.length > 0 ? project.providers : [project.provider],
  useDesktop: () => desktop,
}))

vi.mock('../../../integrations/components/jira/JiraConnectWizard', () => ({
  JiraConnectWizard: ({ apiBase }: { apiBase?: string }) => (
    <div data-testid="jira-wizard">Jira wizard for {apiBase}</div>
  ),
}))

vi.mock('../../../integrations/components/jira/JiraConnectedCard', () => ({
  JiraConnectedCard: ({ apiBase, state }: { apiBase?: string; state: { connection?: { jiraProjectKey?: string } } }) => (
    <div data-testid="jira-connected-card">Jira connected {state.connection?.jiraProjectKey} for {apiBase}</div>
  ),
}))

function project(id: string, name: string, provider: string, providers: string[]) {
  return {
    id,
    slug: id,
    name,
    path: `/repo/${id}`,
    db_path: `/repo/${id}/jobs.sqlite`,
    provider,
    providers,
    added_at: '2026-01-01T00:00:00.000Z',
    last_seen_at: '2026-01-01T00:00:00.000Z',
  }
}

function headroomState(overrides: Record<string, unknown> = {}) {
  return {
    installed: false,
    installSource: null,
    version: null,
    executablePath: null,
    uvPath: null,
    port: 8787,
    phase: 'idle',
    activeProviders: { codex: false, claude: false },
    availableProviders: { codex: true, claude: true },
    detectedRoutes: { codex: false, claude: false },
    proxyRunning: false,
    proxyPid: null,
    learning: {
      enabled: false,
      baselineReady: false,
      baselineSamples: 0,
      updatedAt: null,
      lastIssue: null,
    },
    metrics: {
      updatedAt: null,
      proxyStatsAvailable: false,
      durableSavingsAvailable: false,
      outputSavingsAvailable: false,
      outputSavingsMethod: null,
      outputConfidence: null,
      providers: {
        codex: {
          provider: 'codex',
          label: 'Codex',
          active: false,
          available: true,
          detectedRoute: false,
          requests: 0,
          inputTokensSaved: 0,
          outputTokens: 0,
          outputTokensSaved: 0,
          outputSavingsPercent: 0,
          outputSavingsMethod: 'none',
          outputSavingsAllocated: false,
        },
        claude: {
          provider: 'claude',
          label: 'Claude',
          active: false,
          available: true,
          detectedRoute: false,
          requests: 0,
          inputTokensSaved: 0,
          outputTokens: 0,
          outputTokensSaved: 0,
          outputSavingsPercent: 0,
          outputSavingsMethod: 'none',
          outputSavingsAllocated: false,
        },
      },
      lastIssue: null,
    },
    lastIssue: null,
    updatedAt: null,
    ...overrides,
  }
}

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

function installFetchMock(state = headroomState(), jiraConnections: Record<string, unknown> = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const parsedUrl = new URL(url, 'http://desktop.test')

    if (url.endsWith('/api/global-plugins/headroom')) {
      return json({ state })
    }
    const jiraMatch = /\/api\/projects\/([^/]+)\/jira\/connection$/.exec(url)
    if (jiraMatch) {
      return json(jiraConnections[jiraMatch[1]] ?? { connected: false })
    }
    if (parsedUrl.pathname.endsWith('/plugins')) {
      return json({
        plugins: [
          {
            name: 'serena',
            version: '0.1.0',
            description: 'Project-local semantic code navigation.',
            whatItDoes: [],
            requirements: [],
            status: 'not-installed',
          },
        ],
      })
    }
    if (parsedUrl.pathname.endsWith('/plugins/serena/preview-install')) {
      const provider = parsedUrl.searchParams.get('provider') ?? 'claude'
      return json({
        files: [{
          path: provider === 'kimi' ? '.kimi-code/mcp.json' : '.mcp.json',
          op: 'create',
          summary: 'Serena MCP config',
        }],
        requirements: [{ name: 'uvx', installed: true, executable: true, meetsMinimum: true }],
      })
    }

    return json({})
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function cardActionButton(title: string): HTMLElement {
  const titleEl = screen.getAllByText(title).find((candidate) => candidate.closest('article'))
  const card = titleEl?.closest('article')
  if (!card) throw new Error(`Plugin card not found: ${title}`)
  return within(card as HTMLElement).getByRole('button')
}

describe('PluginsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    desktop.projects = [
      project('proj-1', 'Specrails Desktop', 'claude', ['claude', 'codex', 'kimi']),
      project('proj-2', 'Codex Only', 'codex', ['codex']),
      project('proj-3', 'Kimi Only', 'kimi', ['kimi']),
      project('proj-4', 'Gemini Only', 'gemini', ['gemini']),
    ]
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders project catalog and filters the single Headroom global panel', async () => {
    installFetchMock()

    render(<PluginsPage />)

    await waitFor(() => expect(screen.getAllByText('Headroom AI').length).toBeGreaterThan(0))
    expect(screen.getByText('Available')).toBeInTheDocument()
    expect(screen.getByText('Applies across Specrails')).toBeInTheDocument()
    expect(screen.getByText('Project-local')).toBeInTheDocument()
    expect(screen.getAllByText('Jira').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Serena').length).toBeGreaterThan(0)

    expect(screen.getByRole('radiogroup', { name: 'Scope' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'All' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: /^global$/i }))
    expect(screen.getByRole('radio', { name: /^global$/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Applies across Specrails')).toBeInTheDocument()
    expect(screen.queryByText('Project-local')).not.toBeInTheDocument()
    expect(screen.getByText('Optimize Codex and Claude launches through Headroom AI.')).toBeInTheDocument()
    expect(screen.queryByText('Sync project Specs with a Jira board, status mapping, and completion comments.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: /^project$/i }))
    expect(screen.getByText('Project-local')).toBeInTheDocument()
    expect(screen.queryByText('Applies across Specrails')).not.toBeInTheDocument()
    expect(screen.getAllByText('Jira').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Serena').length).toBeGreaterThan(0)
    expect(screen.queryByText('Optimize Codex and Claude launches through Headroom AI.')).not.toBeInTheDocument()
  })

  it('shows Headroom issue guidance with a repair code', async () => {
    installFetchMock(headroomState({
      lastIssue: {
        code: 'UV_MISSING',
        title: 'Bundled uv was not found',
        guidance: 'Reinstall Specrails Desktop or run diagnostics to confirm the bundled runtime path.',
      },
    }))

    render(<PluginsPage />)

    fireEvent.click(await waitFor(() => cardActionButton('Headroom AI')))
    expect(await screen.findByText('Bundled uv was not found')).toBeInTheDocument()
    expect(screen.getByText('Reinstall Specrails Desktop or run diagnostics to confirm the bundled runtime path.')).toBeInTheDocument()
    expect(screen.getByText('Code: UV_MISSING')).toBeInTheDocument()
  })

  it('opens the Jira project wizard for the selected project api base', async () => {
    installFetchMock()

    render(<PluginsPage />)

    await waitFor(() => expect(cardActionButton('Jira')).toBeInTheDocument())
    fireEvent.click(cardActionButton('Jira'))
    fireEvent.click(await screen.findByRole('button', { name: /Specrails Desktop/ }))

    expect(await screen.findByTestId('jira-wizard')).toHaveTextContent('/api/projects/proj-1')
  })

  it('shows the applied Jira configuration for a project that is already connected', async () => {
    installFetchMock(headroomState(), {
      'proj-1': {
        connected: true,
        connection: {
          projectId: 'proj-1',
          baseUrl: 'https://acme.atlassian.net',
          deployment: 'cloud',
          apiVersion: '3',
          authScheme: 'basic',
          accountEmail: 'ops@example.com',
          jiraProjectKey: 'OPS',
          jiraProjectId: '10001',
          enabled: true,
          statusMap: { todo: 'To Do', on_review: 'In Review' },
          highWaterMs: null,
          discardStatus: 'Cancelled',
          hasToken: true,
        },
        outbox: { pending: 0, inflight: 0, done: 0, dead: 0 },
      },
    })

    render(<PluginsPage />)

    await waitFor(() => expect(cardActionButton('Jira')).toBeInTheDocument())
    fireEvent.click(cardActionButton('Jira'))
    fireEvent.click(await screen.findByRole('button', { name: /Specrails Desktop/ }))

    expect(await screen.findByTestId('jira-connected-card')).toHaveTextContent('Jira connected OPS for /api/projects/proj-1')
    expect(screen.queryByTestId('jira-wizard')).not.toBeInTheDocument()
  })

  it('says that Jira is connected as soon as its dialog closes', async () => {
    const connections: Record<string, unknown> = {}
    installFetchMock(headroomState(), connections)

    render(<PluginsPage />)

    expect(await screen.findByText('No installed plugins yet.')).toBeInTheDocument()
    fireEvent.click(await waitFor(() => cardActionButton('Jira')))
    connections['proj-1'] = { connected: true }
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByText('No installed plugins yet.')).not.toBeInTheDocument())
    expect(cardActionButton('Jira')).toHaveTextContent('Manage')
  })

  it('installs Serena for an explicit Claude, Codex, or Kimi provider', async () => {
    const fetchMock = installFetchMock()

    render(<PluginsPage />)

    await waitFor(() => expect(cardActionButton('Serena')).toBeInTheDocument())
    fireEvent.click(cardActionButton('Serena'))

    expect(await screen.findByRole('button', { name: /Codex Only/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Kimi Only/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Gemini Only/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Specrails Desktop/ }))

    expect(await screen.findByText('Serena for Specrails Desktop')).toBeInTheDocument()
    const provider = await screen.findByRole('combobox', { name: /AI provider/i })
    expect(within(provider).getByRole('option', { name: 'Kimi' })).toBeInTheDocument()
    fireEvent.change(provider, { target: { value: 'kimi' } })
    expect(await screen.findByText(/\.kimi-code\/mcp\.json/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Install$/i }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/plugins/serena/install'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ provider: 'kimi' }),
        }),
      )
    })
  })

  it('shows Headroom output token savings by provider', async () => {
    const state = headroomState({
      installed: true,
      installSource: 'system',
      version: '0.30.0',
      executablePath: '/Users/test/.local/bin/headroom',
      activeProviders: { codex: true, claude: false },
      detectedRoutes: { codex: true, claude: false },
      learning: {
        enabled: true,
        baselineReady: true,
        baselineSamples: 42,
        updatedAt: '2026-07-08T10:00:00.000Z',
        lastIssue: null,
      },
    }) as ReturnType<typeof headroomState>
    state.metrics.outputSavingsAvailable = true
    state.metrics.outputSavingsMethod = 'estimated'
    state.metrics.updatedAt = '2026-07-08T10:00:00.000Z'
    state.metrics.providers.codex = {
      ...state.metrics.providers.codex,
      active: true,
      detectedRoute: true,
      requests: 12,
      inputTokens: 250000,
      inputTokensSaved: 125000,
      outputTokens: 45000,
      outputTokensSaved: 8400,
      outputSavingsMethod: 'estimated',
      outputSavingsPercent: 18.5,
    }
    installFetchMock(state)

    render(<PluginsPage />)

    fireEvent.click(await screen.findByRole('button', { name: /Manage/i }))

    expect(await screen.findByText('Headroom token savings')).toBeInTheDocument()
    expect(screen.getByText('Input + output')).toBeInTheDocument()
    expect(screen.getByText('Codex')).toBeInTheDocument()
    expect(screen.getAllByText('Totals').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Input').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Output').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Processed').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Saved').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/250K tokens/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/125K tokens/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/45K tokens/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/8\.4K tokens/i).length).toBeGreaterThan(0)
    expect(screen.getByText('detected')).toBeInTheDocument()
    expect(screen.getByText('System')).toBeInTheDocument()
  })

  it('labels Headroom output savings as unmeasured when only input savings are available', async () => {
    const state = headroomState({
      installed: true,
      installSource: 'managed',
      version: '0.30.0',
      executablePath: '/Users/test/.specrails/tools/bin/headroom',
      activeProviders: { codex: true, claude: false },
      detectedRoutes: { codex: true, claude: false },
    }) as ReturnType<typeof headroomState>
    state.metrics.updatedAt = '2026-07-08T10:00:00.000Z'
    state.metrics.providers.codex = {
      ...state.metrics.providers.codex,
      active: true,
      detectedRoute: true,
      requests: 1013,
      inputTokensSaved: 1490172,
      outputTokens: 470898,
      outputTokensSaved: 0,
      outputSavingsMethod: 'none',
    }
    installFetchMock(state)

    render(<PluginsPage />)

    fireEvent.click(await screen.findByRole('button', { name: /Manage/i }))

    expect(await screen.findByText('Headroom token savings')).toBeInTheDocument()
    expect(screen.getByText('Input active')).toBeInTheDocument()
    expect(screen.getAllByText('Totals').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Input').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Output').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Processed').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Saved').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/1\.5M tokens/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/470\.9K tokens/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText('No data').length).toBeGreaterThan(0)
    expect(screen.queryByText('Output Tokens Saved')).not.toBeInTheDocument()
    expect(screen.queryByText('Output savings unavailable')).not.toBeInTheDocument()
    expect(screen.queryByText(/no savings reported/i)).not.toBeInTheDocument()
    expect(screen.queryByText('Learning')).not.toBeInTheDocument()
    expect(screen.queryByText('Waiting for output samples')).not.toBeInTheDocument()
    expect(screen.queryByText('Waiting for shaped responses')).not.toBeInTheDocument()
  })

  it('exposes Headroom uninstall behind confirmation', async () => {
    const fetchMock = installFetchMock(headroomState({
      installed: true,
      installSource: 'managed',
      version: '0.30.0',
      executablePath: '/Users/test/.specrails/tools/bin/headroom',
      activeProviders: { codex: true, claude: false },
    }))

    render(<PluginsPage />)

    fireEvent.click(await screen.findByRole('button', { name: /Manage/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Uninstall Headroom/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Uninstall$/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/global-plugins/headroom/uninstall'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })
it('opens the Plugins window and dismisses its modal only after success', async () => {
  installFetchMock()
  vi.mocked(openPluginWindow).mockResolvedValue(undefined)
  const dismiss = vi.fn()
  render(<PluginsPage onWindowOpened={dismiss} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Open in window' }))
  expect(openPluginWindow).toHaveBeenCalledOnce()
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
})

  it('renders Headroom provider routes as accessible switches', async () => {
    const state = headroomState({
      installed: true,
      installSource: 'managed',
      version: '0.30.0',
      executablePath: '/Users/test/.specrails/tools/bin/headroom',
      activeProviders: { codex: true, claude: false },
      detectedRoutes: { codex: true, claude: false },
    }) as ReturnType<typeof headroomState>
    installFetchMock(state)

    render(<PluginsPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Manage/i }))

    const codex = await screen.findByRole('switch', { name: 'codex' })
    expect(codex).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: 'claude' })).toHaveAttribute('aria-checked', 'false')
  })
})
