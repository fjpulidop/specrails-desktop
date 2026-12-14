import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../../../../test-utils'

vi.mock('../../../../lib/api', () => ({ getApiBase: () => '/api/projects/p1' }))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { GlobalHelperRoutingSection, ProjectAgentHelpersSection } from '../AgentHelpersSettingsSection'

let calls: Array<{ url: string; init?: RequestInit }>
function respond(settings: unknown, ok = true) {
  calls = []
  global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    if (String(url).endsWith('/mission-connectors')) return { ok: true, json: async () => ({ providers: [{ connectors: [{ name: 'docs' }, { name: 'tracker' }, { name: 'specrails', lock: 'specrails-duplicate' }] }] }) } as Response
    if (!init?.method) return { ok: true, json: async () => settings } as Response
    return { ok, status: ok ? 200 : 500, json: async () => ({}) } as Response
  }) as typeof fetch
}

const patches = () => calls.filter((call) => call.init?.method === 'PATCH' || call.init?.method === 'PUT').map((call) => JSON.parse(String(call.init!.body)))

beforeEach(() => vi.clearAllMocks())

describe('ProjectAgentHelpersSection', () => {
  it('is collapsed and changes nothing by default (zero-config)', async () => {
    respond({ agentRoles: null, agentMcpServers: { mode: 'app' } })
    render(<ProjectAgentHelpersSection />)
    const toggle = await screen.findByTestId('agent-helpers-toggle', { timeout: 10_000 })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('agent-helpers-roles')).toBeNull()
    expect(patches()).toEqual([])
  })

  it('opens on its own when the project customised something, and saves a role off', async () => {
    respond({ agentRoles: { verifier: { model: 'balanced' } }, agentMcpServers: { mode: 'app' } })
    render(<ProjectAgentHelpersSection />)
    await screen.findByTestId('agent-helpers-roles', { timeout: 10_000 })
    fireEvent.click(screen.getByRole('switch', { name: 'Runner on' }))
    await waitFor(() => expect(patches()).toEqual([{ agentRoles: { verifier: { model: 'balanced' }, runner: { enabled: false } } }]), { timeout: 10_000 })
  })

  it('shows the scribe on from the start, says what it costs, and stores only that the project turned it off', async () => {
    respond({ agentRoles: { verifier: { model: 'balanced' } }, agentMcpServers: { mode: 'app' } })
    render(<ProjectAgentHelpersSection />)
    await screen.findByTestId('agent-helpers-roles', { timeout: 10_000 })
    const scribe = screen.getByRole('switch', { name: 'Scribe on' })
    expect(scribe).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('agent-helper-hint-scribe')).toHaveTextContent('On by default')
    expect(screen.getByTestId('agent-helper-hint-scribe')).toHaveTextContent('one derivation per pre-hand-off')
    fireEvent.click(scribe)
    await waitFor(() => expect(patches()).toEqual([{ agentRoles: { verifier: { model: 'balanced' }, scribe: { enabled: false } } }]), { timeout: 10_000 })
  })

  it('the scribe has its own switch for the review before the hand-off: off, stored only when on, unavailable with the scribe off', async () => {
    // The section starts folded while nothing is configured.
    const opened = async () => {
      const toggle = await screen.findByTestId('agent-helpers-toggle', { timeout: 10_000 })
      if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle)
      return screen.findByTestId('pre-hand-off-review-switch', { timeout: 10_000 })
    }
    respond({ agentRoles: null, agentMcpServers: { mode: 'app' } })
    const { unmount } = render(<ProjectAgentHelpersSection />)
    const review = await opened()
    expect(review).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('pre-hand-off-review-setting')).toHaveTextContent('Review before the hand-off')
    expect(screen.getByTestId('pre-hand-off-review-setting')).toHaveTextContent('does not always spare a correction round')
    fireEvent.click(review)
    await waitFor(() => expect(patches()).toEqual([{ agentRoles: { scribe: { review: true } } }]), { timeout: 10_000 })
    unmount()
    // Turning it off again leaves nothing stored for it; with the scribe off it cannot be turned on.
    respond({ agentRoles: { scribe: { review: true } }, agentMcpServers: { mode: 'app' } })
    const again = render(<ProjectAgentHelpersSection />)
    const on = await opened()
    expect(on).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(on)
    await waitFor(() => expect(patches().at(-1)).toEqual({ agentRoles: null }), { timeout: 10_000 })
    again.unmount()
    respond({ agentRoles: { scribe: { enabled: false } }, agentMcpServers: { mode: 'app' } })
    render(<ProjectAgentHelpersSection />)
    expect(await opened()).toBeDisabled()
  })

  it('turning the scribe on again stores nothing for it', async () => {
    respond({ agentRoles: { scribe: { enabled: false } }, agentMcpServers: { mode: 'app' } })
    render(<ProjectAgentHelpersSection />)
    const scribe = await screen.findByRole('switch', { name: 'Scribe on' }, { timeout: 10_000 })
    expect(scribe).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(scribe)
    await waitFor(() => expect(patches()).toEqual([{ agentRoles: null }]), { timeout: 10_000 })
  })

  it('narrows the MCP servers to the ones picked (Specrails\' own never listed)', async () => {
    respond({ agentRoles: null, agentMcpServers: { mode: 'only', names: [] } })
    render(<ProjectAgentHelpersSection />)
    const docs = await screen.findByTestId('agent-helpers-mcp-docs', { timeout: 10_000 })
    expect(screen.queryByTestId('agent-helpers-mcp-specrails')).toBeNull()
    fireEvent.click(docs)
    await waitFor(() => expect(patches()).toEqual([{ agentMcpServers: { mode: 'only', names: ['docs'] } }]), { timeout: 10_000 })
  })

  it('reverts and reports when saving fails', async () => {
    respond({ agentRoles: { builder: { effort: 'high' } }, agentMcpServers: { mode: 'app' } }, false)
    render(<ProjectAgentHelpersSection />)
    const runner = await screen.findByRole('switch', { name: 'Runner on' }, { timeout: 10_000 })
    fireEvent.click(runner)
    await waitFor(() => expect(toast.error).toHaveBeenCalled(), { timeout: 10_000 })
    expect(screen.getByRole('switch', { name: 'Runner on' })).toHaveAttribute('aria-checked', 'true')
  })
})

describe('GlobalHelperRoutingSection', () => {
  it('reads the app routing (inherit by default)', async () => {
    respond({ roleRouting: 'inherit' })
    render(<GlobalHelperRoutingSection />)
    expect(await screen.findByTestId('helper-routing-select', { timeout: 10_000 })).toHaveTextContent('Same as the mission (default)')
  })
})
